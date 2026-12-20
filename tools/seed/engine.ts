// Runs a seed (content.ts) through the SDK's own planners, one step at a time, exactly once.
//
// Nothing here builds an action or computes an id: planCreateFolder, planCreateFile,
// planLinkEntries, planTag, planEditFile, planAdoptRevision and planMoveEntries plan every save, and the writer's
// runSequence sends it through a durable journal. On top of that, a progress record (progress.ts)
// says which steps are done, so a re-run after any failure:
//   - skips a step that is done (its outputs, such as a new folder's id, come from the record);
//   - for a step that was started, settles the save it started from the journal (reconcile, then
//     resume only a sequence that is PARTIAL or NOT_STARTED) and never plans it again while a save
//     for it may still land;
//   - plans a started step again only when its journal holds no open save: nothing was sent, or
//     the save landed and became final in the moment before the record was written.
//   - THE CHAIN IS THE RECORD (FIX 7, PM 2026-12-11): when the planner says this curator already
//     has what a step makes (NAME_TAKEN_MINE, UNCHANGED, an edit's BASE_CHANGED), the seed proves
//     it is this step's product, read through the SDK at a final block (each kind's proof is in
//     `chainHas`), records the chain's ids and goes on. With no proof it stops with the chain's
//     fact and the step's side by side, and sends nothing: never a second identical revision. This
//     holds with progress.json and the journals gone.
//   - before a file, external, poll or link step sends, the curator's removed names in its folder
//     are read (files.listRemoved, once per folder and curator per run): a name the curator once
//     held there and has since moved or removed stops the step, unsent, for a person to decide
//     (refuseRemovedName). One rule, no exception: a file a later move step of the pack has
//     already moved is proven at its later place first, and never reaches the read.
//   - a read-only pass (RunOptions.readOnly) walks the steps the same way and sends nothing: the
//     command line runs it before its funding check, so only the steps still to send are priced.
//
// An external step (an IPFS picture) is planCreateFile with the SDK's external content, always
// with its read-back check (verify: true): the address is read through the run's IPFS gateways
// and must serve exactly the step's length and sha256, or the step stops (LOCATION_UNVERIFIED) and
// nothing is sent for it. There is no way to turn that off. Every external step in the pack is
// also read back once before the run's first send (checkExternals), so a pack whose gateways are
// missing or don't serve a picture sends nothing. A fresh plan is sent only when its review is
// exactly the step (externalReviewProblem), and on a re-run a file already at the name is this
// step's only at the same address, length, sha256 and media type (chainHas). An external step whose
// bytes come from a git repo (content.ts `source`) is proven locally first, before anything else
// the run does: every one, from its repo at its commit (RunOptions.sources, sourcedProblems).
//
// A poll step publishes its poll file the same way (planCreateFile). A vote step is one plain call
// outside the EFS write path (the SDK's planVote and sendVote, not journaled): it is exactly-once
// because planVote reads the curator's vote first and answers UNCHANGED when it is already there.
import { createHash } from 'node:crypto';
import type { Authorizer } from '@efs/sdk/actions';
import {
  type CuratorKey,
  contentBytes,
  type Seed,
  type SourceReader,
  type Step,
  sourcedProblems,
} from './content.ts';
import { checkGatewayOrigins } from './gateway-origins.ts';
import {
  allowInTestGate,
  type Eip1193Like,
  ensurePollContracts,
  pollContracts,
} from './poll/contracts.ts';
import {
  type CountPins,
  checkCountPins,
  countedOnRefusal,
  countedPollRefusal,
  countPins,
  describePinCheck,
  finalizedBlock,
  generationRefusal,
  pinCheckRefusal,
  readCountGeneration,
} from './poll/count-pins.ts';
import type { Progress, StepOut, StepRecord, TxRecord } from './progress.ts';

/**
 * For a local anvil that mines only when something is sent (the demos' fixture chain): makes the
 * blocks finality needs (anvil's "finalized" is 64 blocks behind its head), at the same timestamp,
 * so the chain's clock doesn't run ahead. Local chains only (RunOptions.finalityNudge).
 */
export const anvilFinality =
  (...rpcs: readonly Rpc[]) =>
  async (): Promise<void> => {
    for (const r of rpcs) await r('anvil_mine', ['0x41', '0x0']);
  };

/** One JSON-RPC call. */
export type Rpc = (method: string, params?: readonly unknown[]) => Promise<unknown>;

export function rpcTo(url: string): Rpc {
  let id = 0;
  return async (method, params = []) => {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    const body = (await response.json()) as { result?: unknown; error?: { message: string } };
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
    return body.result;
  };
}

/** Unix seconds as "YYYY-MM-DD HH:MM UTC", rounded up to the minute (a rerun before it is too early). */
export const utcMinute = (seconds: bigint): string =>
  `${new Date(Number(((seconds + 59n) / 60n) * 60n) * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;

/** A curator as the engine needs it: an account, how it signs, and its journal. */
export interface CuratorSetup {
  readonly account: string;
  readonly authorizer: Authorizer;
  readonly journal: import('@efs/sdk/actions').Journal;
  /** Every transaction this curator's signer sends is reported here (hash and gas limit). */
  readonly sent: (listener: (tx: { hash: string; gasLimit: bigint }) => void) => void;
  /** The same account as an EIP-1193 wallet, for plain calls (votes; on a local chain, deploys). */
  readonly wallet: Eip1193Like;
}

export interface RunOptions {
  readonly rpcUrl: string;
  readonly deployment: Record<string, unknown>;
  readonly seed: Seed;
  readonly curators: Readonly<Record<CuratorKey, CuratorSetup>>;
  readonly progress: Progress;
  readonly log?: (line: string) => void;
  /** How long to keep settling a save that is still in flight before stopping (default 10 minutes). */
  readonly settleTimeoutMs?: number;
  /** How often a settle reads the ledger again while a save is in flight (default 5 s). */
  readonly settlePollMs?: number;
  /**
   * How long a step that landed may take to become final before the run stops, saying so (default 10
   * minutes). A step is done only when final, and the next one is planned only after that (FIX 2):
   * Humanode's node answers "finalized" from its finality gadget, 2 to 3 blocks (12 to 18 s) behind
   * the head (Testnet 5, measured 2026-12-11), so 10 minutes is a stalled gadget, not a slow one.
   */
  readonly finalityTimeoutMs?: number;
  /** How often the wait for finality reads the chain again (default 3 s). */
  readonly finalityPollMs?: number;
  /**
   * A local chain that makes blocks only when something is sent (anvil, as the local demos run it):
   * called on each read while waiting for finality, to make the blocks finality needs. Never for a
   * real network.
   */
  readonly finalityNudge?: () => Promise<void>;
  /**
   * A local chain: a poll step may deploy the poll contracts it needs (GatedPoll, the TestGate) at
   * their listed addresses. Never on a real network.
   */
  readonly localChain?: boolean;
  /**
   * Polls counted on another chain (James 2026-12-08: the library on one chain, its votes counted
   * on Humanode mainnet): every poll step is counted on this chain.
   * - With `wallets` (the rehearsal on two local chains): its contracts go there and every vote is
   *   sent there, by each curator's wallet on it. A Biomapper gate is refused in this mode.
   * - Without (read-only, the real count chain; PM 2026-12-09): nothing is ever sent to it. A poll
   *   step must use the Biomapper gate, counts through the SDK's pins for this chain (checked
   *   before the poll file is written), and reads the generation there; a vote step is refused
   *   before anything is sent.
   */
  readonly countChain?: {
    readonly rpcUrl: string;
    readonly chainId: number;
    readonly wallets?: Readonly<Record<CuratorKey, Eip1193Like>>;
  };
  /**
   * The pins a read-only count chain is checked against: the SDK's for its chain (countPins),
   * unless a test passes its own. Never from a content pack or the command line.
   */
  readonly countPins?: CountPins;
  /**
   * Send nothing (FIX 7): walk the steps as far as the chain already has them, proving each, and
   * stop at the first that would send. `progress` should be a copy (memoryProgress): what this
   * pass records is what the command line prices from, and the real run proves it all again.
   */
  readonly readOnly?: boolean;
  /**
   * The IPFS gateways (origins only, https, e.g. https://gateway.example) an external step's
   * address is read back through: before the run sends anything, and by the planner at its step.
   * The seed names none of its own. A seed with an external step and none given is refused before
   * anything is sent. Checked by gateway-origins.ts checkGatewayOrigins (runGatewayOrigins): the
   * run reads through exactly these, normalized to origins, never through any other.
   */
  readonly ipfsGateways?: readonly string[];
  /**
   * The local dev instance's opt-in (tools/dev/arcade.ts seedPack, Codex on pull 221): with
   * `localChain: true`, `ipfsGateways` may also be http on this computer (a local Kubo,
   * http://127.0.0.1:8080), by the client's own Settings rule; http on any other host is still
   * refused. Without `localChain: true` the run is refused before anything is read: a loopback RPC
   * alone (seed.ts sets `localChain` for one) never opens it. seed.ts never sets this (PM
   * 2026-12-20): every other run is https only.
   */
  readonly allowDevLoopbackHttp?: true;
  /**
   * Reads a sourced external step's blob from the operator's local checkout of its repo, at its
   * commit (source.ts gitSources). Every sourced step is proven with it before anything else this
   * run does, sent or read (sourcedProblems); a seed with a sourced step and none given is refused.
   */
  readonly sources?: SourceReader;
}

type ExternalStep = Extract<Step, { do: 'external' }>;
/** One location a read-back tried (the SDK's LocationAttempt): what it answered, and why. */
export interface ReadAttempt {
  readonly location: string;
  readonly outcome: string;
  /** "HTTP 429", "timeout", "no data for N ms", or fetch's own message. */
  readonly detail?: string;
}
/** What checkExternals needs from the SDK's checkRetrieval: the status of one read-back. */
export type ReadBack = (
  step: ExternalStep,
) => Promise<{ status: string; reason?: unknown; attempts?: readonly ReadAttempt[] }>;

/**
 * Each attempt of a read-back in a message, so a failure says what each location answered:
 * " [https://gw/ipfs/…: FAILED (HTTP 429); …]". Nothing when there were none.
 */
export function attemptsText(attempts: readonly ReadAttempt[] | undefined): string {
  if (!attempts?.length) return '';
  return ` [${attempts
    .map((a) => `${a.location}: ${a.outcome}${a.detail ? ` (${a.detail})` : ''}`)
    .join('; ')}]`;
}

/**
 * Each IPFS gateway as an origin, or why it can't be one: https, no path (the SDK adds /ipfs/),
 * no credentials, query or fragment (gateway-origins.ts, the seed's https-only rule).
 */
export function gatewayOrigins(list: readonly string[]): string[] {
  const r = checkGatewayOrigins(list, { loopbackHttp: false });
  if (r.status === 'REFUSED') throw new SeedStop(`${r.problem} Nothing was sent.`);
  return [...r.origins];
}

/**
 * The origins a run reads its IPFS gateways through, or SeedStop before anything is read: https
 * only (gatewayOrigins), unless `allowDevLoopbackHttp` on a local chain, when http on this
 * computer is taken too. The opt-in on any other run is refused.
 */
export function runGatewayOrigins(
  o: Pick<RunOptions, 'ipfsGateways' | 'localChain' | 'allowDevLoopbackHttp'>,
): string[] {
  const given = o.ipfsGateways ?? [];
  if (o.allowDevLoopbackHttp !== true) return gatewayOrigins(given);
  if (o.localChain !== true)
    throw new SeedStop(
      'allowDevLoopbackHttp (an http IPFS gateway on this computer) is only for the local dev chain (localChain: true), and this run is not on one: give https gateways, without the opt-in. Nothing was sent.',
    );
  const r = checkGatewayOrigins(given, { loopbackHttp: true });
  if (r.status === 'REFUSED') throw new SeedStop(`${r.problem} Nothing was sent.`);
  return [...r.origins];
}

/** A ReadBack through the SDK's checkRetrieval, with the gateways `efs` was created with. */
export const readBackThrough =
  <E>(
    checkRetrieval: (
      efs: E,
      input: { locator: string; length: bigint; sha256: `0x${string}` },
    ) => Promise<{ status: string; reason?: unknown; attempts?: readonly ReadAttempt[] }>,
    efs: E,
  ): ReadBack =>
  (step) =>
    checkRetrieval(efs, {
      locator: step.locator,
      length: BigInt(step.length),
      sha256: step.sha256 as `0x${string}`,
    });

/**
 * Reads every external step's address back before the run's first send (the SDK's
 * checkRetrieval, through the run's gateways). Throws SeedStop naming each step that isn't served
 * exactly: no gateway at all, or a read that isn't VERIFIED. The planner checks each again at its
 * step, and a failure there stops that step (LOCATION_UNVERIFIED).
 */
export async function checkExternals(
  steps: readonly Step[],
  gateways: readonly string[],
  readBack: ReadBack,
): Promise<void> {
  const ext = steps.filter((s): s is ExternalStep => s.do === 'external');
  if (ext.length === 0) return;
  if (gateways.length === 0)
    throw new SeedStop(
      `${ext.length} external step(s) (${ext.map((s) => s.id).join(', ')}) are read back through an IPFS gateway before they are published, and this run has none (--ipfs-gateway). Nothing was sent.`,
    );
  const bad: string[] = [];
  for (const step of ext) {
    const r = await readBack(step);
    if (r.status !== 'VERIFIED')
      bad.push(`${step.id}: ${r.status}${why(r.reason)}${attemptsText(r.attempts)}`);
  }
  if (bad.length)
    throw new SeedStop(
      `the IPFS gateways (${gateways.join(', ')}) do not serve exactly these bytes for ${bad.length} of ${ext.length} external step(s) (${bad.join('; ')}). Nothing was sent.`,
    );
}

/**
 * Why a fresh plan for an external step isn't exactly what the step asked for, or undefined:
 * checked before it is sent. The author (the curator's writer), the folder and the name, an
 * external layout at the canonical locator, the size, sha256 and media type, and one part.
 */
export function externalReviewProblem(
  step: ExternalStep,
  review: Record<string, unknown>,
  parts: number,
  want: { readonly author: string; readonly folder: unknown },
): string | undefined {
  const lower = (v: unknown) => String(v ?? '').toLowerCase();
  const same = (a: unknown, b: unknown) =>
    JSON.stringify(a, (_, v) => (typeof v === 'string' ? v.toLowerCase() : v)) ===
    JSON.stringify(b, (_, v) => (typeof v === 'string' ? v.toLowerCase() : v));
  const checks: [string, boolean][] = [
    ['author', lower(review.author) === lower(want.author)],
    ['folder', same(review.folder, want.folder)],
    ['name', review.name === step.name],
    ['layout', review.layout === 'external'],
    ['locator', review.locator === step.locator],
    ['size', review.size === BigInt(step.length)],
    ['sha256', lower(review.sha256) === lower(step.sha256)],
    ['mediaType', review.mediaType === step.mediaType],
    ['parts', review.parts === 1 && parts === 1],
  ];
  const wrong = checks.filter(([, ok]) => !ok).map(([k]) => k);
  return wrong.length ? `the plan differs from the step in: ${wrong.join(', ')}` : undefined;
}

/** A TEST-gate poll's scope: any 32 bytes; the TestGate lets accounts in per scope. */
export const TEST_SCOPE = `0x${'0'.repeat(63)}1`;

export interface RunResult {
  readonly outputs: ReadonlyMap<string, StepOut>;
  readonly accounts: Readonly<Record<CuratorKey, string>>;
  /** A read-only pass: the first step it would have sent (the rest after it are to send too). */
  readonly sendsFrom?: string;
}

type Planned = {
  readonly status: string;
  readonly pollDigest?: string;
  readonly parts?: readonly unknown[];
  readonly review?: Record<string, unknown>;
  readonly refused?: readonly { readonly code: string }[];
  readonly refusals?: readonly { readonly code: string }[];
  /** A folder plan's refusal (planNewFolder): UNCHANGED when the mark is already there. */
  readonly code?: string;
  readonly reason?: unknown;
  readonly basis?: { readonly blockNumber: bigint; readonly blockHash: string };
};

export class SeedStop extends Error {}

type ProofBlock = NonNullable<Planned['basis']>;

/** Walk the planner's own HEAD, not a later file lookup. Each SDK revision read
 * has its own basis. Neither an unreadable parent nor a budget limit is absence. */
export async function adoptedPast(
  label: string,
  previous: unknown,
  revision: string,
  open: (id: string) => Promise<{ status: string; file?: { parent?: string }; basis?: ProofBlock }>,
  confirm: (at: ProofBlock) => Promise<void>,
): Promise<boolean> {
  if (previous === null) return false;
  if (typeof previous !== 'string')
    throw new SeedStop(`${label}: missing adoption HEAD. Nothing more was sent.`);
  let id = previous;
  for (let depth = 0; depth < 1_000; depth++) {
    const r = await open(id);
    if (r.status !== 'PRESENT' || !r.file || !r.basis)
      throw new SeedStop(
        `${label}: cannot verify revision ${id} (${r.status}). Nothing more was sent. Run again later.`,
      );
    await confirm(r.basis);
    if (r.file.parent === revision) return true;
    if (!r.file.parent) return false;
    id = r.file.parent;
  }
  throw new SeedStop(`${label}: cannot verify more than 1,000 revisions. Nothing more was sent.`);
}

/** A read-only pass reached a step that would send (RunOptions.readOnly). */
class WouldSend extends Error {}

const sha256Of = (bytes: Uint8Array) => `0x${createHash('sha256').update(bytes).digest('hex')}`;

/** How many times one run plans a step again after the ledger refused its plan (a stale read). */
const MAX_REFUSALS = 2;

type StartedRecord = Extract<StepRecord, { state: 'started' }>;

/** A save's progress as the seed reads it (the SDK's SequenceProgress). */
type Progressed = {
  readonly sequenceId: string;
  readonly state: string;
  readonly committed: number;
  readonly total: number;
  readonly final?: boolean;
  readonly reason?: unknown;
  readonly effect?: unknown;
};

type Settled =
  | { readonly kind: 'landed'; readonly p: Progressed }
  | { readonly kind: 'refused'; readonly why: string };

/** A started record with no save in it: what is left after its save was refused and abandoned. */
const withoutSave = (r: StartedRecord): StartedRecord => {
  const { sequenceId: _s, planned: _p, ...rest } = r;
  return rest;
};

/** A step's outputs in a message. */
const describeOut = (v: StepOut): string =>
  v.kind === 'file' || v.kind === 'edit'
    ? `${v.kind} ${v.subject} revision ${v.revision}`
    : v.kind === 'folder'
      ? v.ref.kind === 'folder'
        ? `folder ${v.ref.directory}`
        : v.ref.kind === 'root'
          ? 'the shared root /'
          : `path /${v.ref.words.join('/')}/`
      : v.kind;

/** A stop reason as text: ": CODE (detail)", or nothing. */
const why = (r: unknown): string => {
  const x = r as { code?: string; detail?: unknown; message?: string } | undefined;
  if (!x?.code) return '';
  const detail = typeof x.detail === 'string' ? x.detail : (x.message ?? '');
  return `: ${x.code}${detail ? ` (${detail})` : ''}`;
};

/**
 * What every writer the seed creates is set to (PM and Codex, 2026-12-13): it guards every
 * publication. The seed starts only on a chain whose verified pin has the read-set guard (seed.ts
 * guardDecision), and "always" holds each step to that: a later pin without capability b0 makes
 * the step's plan refuse (NOT_VERIFIED_DEPLOYMENT) instead of sending it unguarded, as "auto" would.
 * While b0 is on, "always" and "auto" plan the same bytes.
 */
export const SEED_WRITER = { guard: 'always' } as const;

/** Runs every step not yet done. Throws SeedStop with what to do when a step can't go on. */
export async function runSeed(o: RunOptions): Promise<RunResult> {
  const log = o.log ?? (() => {});
  // FIRST, before the SDK is loaded, any read and any send, on every run and every resume: every
  // sourced external step in the pack, done or not, is read again from its repo at its commit and
  // held to its declared length, sha256, media checks and IPFS root (Codex, PM 2026-12-20). All of
  // them, never lazily at its step: a bad last one stops the run before the first one sends. A
  // Seed was proven when it was loaded; this proves the bytes are still the step's now.
  const unproven = sourcedProblems(o.seed.steps, o.sources);
  if (unproven.length)
    throw new SeedStop(
      `${unproven.length} sourced external step(s) are not proven from their repos: ${unproven.join('; ')}. Nothing was sent.`,
    );
  const [{ createEfs }, { createWriter }, files, tags, bio] = await Promise.all([
    import('@efs/sdk'),
    import('@efs/sdk/actions'),
    import('@efs/sdk/files'),
    import('@efs/sdk/tags'),
    import('@efs/sdk/integrations/biomapper'),
  ]);
  type FileRef = import('@efs/sdk/files').FileRef;
  type ParentRef = import('@efs/sdk/files').ParentRef;
  const ipfs = runGatewayOrigins(o);
  // Given gateways, ipfs:// is the one scheme the seed's reads may fetch, through those only.
  const efs = createEfs({
    rpcs: [o.rpcUrl],
    deployment: o.deployment as never,
    ...(ipfs.length ? { gateways: { ipfs, allowSchemes: ['ipfs'] } } : {}),
  });
  const rpc = rpcTo(o.rpcUrl);
  // Where polls are counted and votes are sent: the files chain, or the count chain if given.
  const countRpc = o.countChain ? rpcTo(o.countChain.rpcUrl) : rpc;
  const countReader = o.countChain
    ? bio.createCountReader({ chainId: o.countChain.chainId, rpcs: [o.countChain.rpcUrl] })
    : undefined;
  // A count chain with no wallets is read-only: nothing is sent to it, ever.
  const readOnlyCount = o.countChain !== undefined && o.countChain.wallets === undefined;
  const countWallet = (k: CuratorKey): Eip1193Like => {
    if (!o.countChain) return o.curators[k].wallet;
    const w = o.countChain.wallets?.[k];
    if (!w) throw new SeedStop(`no wallet on chain ${o.countChain.chainId}: nothing is sent there`);
    return w;
  };
  // Whether a step of this run has started sending: a stop after that can't say "Nothing was sent".
  let sentThisRun = false;
  const put = (id: string, r: StepRecord) => {
    if (r.state === 'started') sentThisRun = true;
    o.progress.put(id, r);
  };
  const nothingSent = () =>
    sentThisRun
      ? 'This step sent nothing; the steps before it in this run are saved.'
      : 'Nothing was sent.';

  // A poll step that names its count chain refuses any other, before anything is sent.
  const wrongChain = countedOnRefusal(o.seed.steps, efs.deployment.chainId, o.countChain?.chainId);
  if (wrongChain) throw new SeedStop(`${wrongChain}. ${nothingSent()}`);
  if (o.countChain && o.countPins && o.countPins.chainId !== o.countChain.chainId)
    throw new SeedStop(
      `the pins given are for chain ${o.countPins.chainId}, not the count chain ${o.countChain.chainId}. ${nothingSent()}`,
    );
  // Every external step in the pack is read back before the first send (Codex, 2026-12-14).
  await checkExternals(o.seed.steps, ipfs, readBackThrough(files.checkRetrieval, efs));
  if (readOnlyCount) {
    const votes = o.seed.steps.filter((s) => s.do === 'vote').map((s) => s.id);
    if (votes.length)
      throw new SeedStop(
        `the count chain ${o.countChain?.chainId} is read-only here: the seed holds no wallet for it, so it sends no votes (${votes.join(', ')}). ${nothingSent()}`,
      );
  }

  const writers = {} as Record<CuratorKey, Awaited<ReturnType<typeof createWriter>>>;
  const capture = {} as Record<CuratorKey, TxRecord[]>;
  let onFirstSequence: ((p: { sequenceId: string }) => void) | undefined;
  for (const key of ['a', 'b'] as const) {
    const c = o.curators[key];
    // Persist the step → sequence link before the SDK's very first journal
    // write. A crash between them leaves a missing journal, never a guessed link.
    writers[key] = await createWriter(efs, {
      ...SEED_WRITER,
      authorizer: c.authorizer,
      journal: {
        ...c.journal,
        putSequence: async (record) => {
          onFirstSequence?.(record);
          await c.journal.putSequence(record);
        },
      },
    });
    capture[key] = [];
    c.sent((tx) => capture[key].push({ hash: tx.hash, gasLimit: tx.gasLimit.toString() }));
  }
  const account = (k: CuratorKey) => o.curators[k].account.toLowerCase();
  const outputs = new Map<string, StepOut>();
  const stepOf = new Map(o.seed.steps.map((s) => [s.id, s]));
  const out = <K extends StepOut['kind']>(id: string, kind: K): Extract<StepOut, { kind: K }> => {
    const v = outputs.get(id);
    if (!v || v.kind !== kind) throw new Error(`seed: step ${id} has no ${kind} output`);
    return v as Extract<StepOut, { kind: K }>;
  };
  /** A file step's file, and the newest revision the seed made of it so far. */
  const latest = new Map<string, string>();
  const fileRef = (id: string): FileRef => ({
    kind: 'file',
    subject: out(id, 'file').subject as never,
  });
  const revisionOf = (id: string): { file: string; revision: string } => {
    const v = outputs.get(id);
    if (v?.kind === 'file' || v?.kind === 'edit') return { file: v.subject, revision: v.revision };
    throw new Error(`seed: step ${id} has no revision`);
  };
  type MoveStep = Extract<Step, { do: 'move' }>;
  /**
   * Where a move step's entry is before it: the file step's folder and name, then each earlier
   * move of the same file in the pack (content.ts checks the pack never puts two of a curator's
   * files at one name).
   */
  const placeBefore = (step: MoveStep): { in: string; name: string } => {
    const file = stepOf.get(step.file);
    if (file?.do !== 'file') throw new Error(`seed: step ${step.file} is not a file`);
    let at = { in: file.in, name: file.name };
    for (const s of o.seed.steps) {
      if (s === step) break;
      if (s.do === 'move' && s.file === step.file) at = { in: s.to ?? at.in, name: s.name };
    }
    return at;
  };
  /**
   * Where the pack's move steps leave a file step's entry, when any moves it: its last
   * move's folder and name. Undefined when no step moves it.
   */
  const laterPlace = (id: string): { in: string; name: string; by: string } | undefined => {
    const moves = o.seed.steps.filter((s): s is MoveStep => s.do === 'move' && s.file === id);
    const last = moves[moves.length - 1];
    return last
      ? { ...placeBefore(last), ...(last.to ? { in: last.to } : {}), name: last.name, by: last.id }
      : undefined;
  };
  /** A move step's entry: where it is before the step, and where the step puts it. */
  const movePlaces = (step: MoveStep) => {
    const from = placeBefore(step);
    return {
      from: { folder: out(from.in, 'folder').ref as ParentRef, name: from.name },
      to: { folder: out(step.to ?? from.in, 'folder').ref as ParentRef, name: step.name },
    };
  };

  /**
   * A name the curator once held in a folder and has since removed (RELEASED) or hidden (MASKED):
   * the SDK's removed-entries read (files.listRemoved), every page of it. Read once per folder and
   * curator in this run, and kept only for the run: a later run reads the chain again.
   */
  const removedReads = new Map<string, Promise<Map<string, 'RELEASED' | 'MASKED'>>>();
  const removedNames = (by: CuratorKey, folderId: string, label: string) => {
    const folder = out(folderId, 'folder').ref as ParentRef;
    const key = `${by}\n${JSON.stringify(folder)}`;
    let read = removedReads.get(key);
    if (!read) {
      read = (async () => {
        const names = new Map<string, 'RELEASED' | 'MASKED'>();
        let cursor: import('@efs/sdk/files').RemovedCursor | undefined;
        // Every page, until the listing has no next one (the SDK's page size; no cap here).
        for (;;) {
          const page = await files.listRemoved(
            efs,
            { folder, author: writers[by].principal as never },
            cursor ? { cursor } : {},
          );
          // No such folder: nothing was ever removed from it.
          if (page.status === 'ABSENT_PROVEN') return names;
          if (page.status !== 'PRESENT')
            throw new SeedStop(
              `${label}: couldn't read whether curator ${by} removed an entry from this folder (${page.status}${why(page.reason)}). Nothing was sent for it.`,
            );
          // A hide with no earlier bind of its own hid someone else's entry: never this curator's name.
          for (const row of page.rows)
            if (row.last !== 'NEVER_BOUND') names.set(row.name, row.state);
          if (!page.next) return names;
          cursor = page.next;
        }
      })();
      removedReads.set(key, read);
    }
    return read;
  };
  /**
   * A step that publishes a name stops, unsent, when its curator once held that name in that folder
   * and has since moved or removed it (a rename made by a later pack, a removal by hand): publishing
   * it again would undo that, and a person decides. No exception: a file this pack moves later is
   * proven at its later place before this (laterPlace) and never gets here; one that isn't proven
   * there (its destination folder step comes after it, only its first move is done, or its entry
   * was removed by hand) would be a second file, so it stops too.
   */
  const refuseRemovedName = async (step: Step, label: string): Promise<void> => {
    if (step.do !== 'file' && step.do !== 'external' && step.do !== 'poll' && step.do !== 'link')
      return;
    const state = (await removedNames(step.by, step.in, label)).get(step.name);
    if (state)
      throw new SeedStop(
        `${label}: curator ${step.by} once had ${step.name} in this folder and has since moved or removed it (${state === 'MASKED' ? 'MASKED: removed with hide' : 'RELEASED'}). Publishing it there again would undo that: a person decides. Nothing was sent for it.`,
      );
  };

  /**
   * A Biomapper poll counted on a read-only count chain (PM 2026-12-09): the SDK's pins for that
   * chain, each holding its pinned code (checked at one block there; else nothing is sent), and the
   * generation read there, then the poll file, like any other.
   */
  const countedPollBytes = async (step: Extract<Step, { do: 'poll' }>, chainId: number) => {
    const refuse = (r: string | undefined) => {
      if (r) throw new SeedStop(`${r}. ${nothingSent()}`);
    };
    // A count chain that can't be reached, or answers nonsense, stops plainly.
    const reading = async <T>(what: string, read: () => Promise<T>): Promise<T> => {
      try {
        return await read();
      } catch (e) {
        if (e instanceof SeedStop) throw e;
        throw new SeedStop(
          `step ${step.id}: couldn't read ${what} on chain ${chainId} at --count-rpc (${(e as Error).message}). ${nothingSent()}`,
        );
      }
    };
    const pins = o.countPins ?? (await countPins(chainId));
    refuse(countedPollRefusal(step, chainId, pins));
    if (!pins) throw new Error('unreachable');
    // The pins and the generation at the count chain's finalized block (FIX 6), the same one.
    const check = await reading('the pinned contracts', () => checkCountPins(countRpc, pins));
    for (const line of describePinCheck(pins, check)) log(line);
    refuse(pinCheckRefusal(step, pins, check));
    if (!countReader) throw new SeedStop(`no reader for chain ${chainId}. ${nothingSent()}`);
    const g = await reading("Biomapper's generation", () =>
      readCountGeneration(efs, countReader, check.at),
    );
    refuse(generationRefusal(step, pins, g));
    if (!g.ok) throw new Error('unreachable');
    const scope = g.scope;
    log(
      `  generation ${g.generation} (read at the count chain's finalized block ${g.block}), scope ${scope}`,
    );
    return bio.encodePoll({
      format: bio.POLL_FORMAT,
      question: step.question,
      choices: step.choices.map((c) => ({
        label: c.label,
        target: revisionOf(c.target).revision as never,
      })),
      count: {
        kind: 'counter',
        chainId,
        counter: pins.counter.address as never,
        gate: pins.gate.address as never,
        scope: scope as never,
      },
    });
  };

  const planCountedPoll = async (
    step: Extract<Step, { do: 'poll' }>,
    chainId: number,
    w: (typeof writers)[CuratorKey],
    lens: import('@efs/sdk').Lens,
  ): Promise<Planned> => {
    const bytes = await countedPollBytes(step, chainId);
    const planned = await files.planCreateFile(efs, w, {
      folder: out(step.in, 'folder').ref as ParentRef,
      name: step.name,
      content: bytes,
      mediaType: 'application/json',
      lens,
    });
    return { ...planned, pollDigest: sha256Of(bytes) } as Planned;
  };

  /**
   * `at`: plan a file step at another place, the one a later move step of the pack puts it
   * (laterPlace), only to prove it from the chain: such a plan is never sent.
   */
  const plan = async (step: Step, at?: { in: string; name: string }): Promise<Planned> => {
    const w = writers[step.by];
    const me = account(step.by);
    const lens = efs.lens.mineFirst(me as never);
    switch (step.do) {
      case 'folder':
        return files.planCreateFolder(efs, w, {
          folder: (step.in === undefined
            ? { kind: 'home', address: me }
            : out(step.in, 'folder').ref) as ParentRef,
          name: step.name,
          lens,
        }) as Promise<Planned>;
      case 'file':
        return files.planCreateFile(efs, w, {
          folder: out(at?.in ?? step.in, 'folder').ref as ParentRef,
          name: at?.name ?? step.name,
          content: contentBytes(step),
          mediaType: step.mediaType,
          lens,
        }) as Promise<Planned>;
      case 'external':
        // verify: true, always (the SDK's default, said here so it's never left to one).
        return files.planCreateFile(efs, w, {
          folder: out(step.in, 'folder').ref as ParentRef,
          name: step.name,
          content: {
            kind: 'external',
            length: BigInt(step.length),
            sha256: step.sha256 as `0x${string}`,
            locator: step.locator,
            verify: true,
          },
          mediaType: step.mediaType,
          lens,
        }) as Promise<Planned>;
      case 'link': {
        const from = account(stepOf.get(step.target)?.by ?? step.by);
        return files.planLinkEntries(efs, w, {
          entries: [
            {
              folder: out(step.in, 'folder').ref as ParentRef,
              name: step.name,
              target: fileRef(step.target),
            },
          ],
          lens: efs.lens.mineFirst(me as never, efs.lens.from([from as never])),
        }) as Promise<Planned>;
      }
      case 'tag':
        return tags.planTag(efs, w, {
          topic: [...step.topic],
          targets: step.targets.map(
            (t) => ({ kind: 'file', subject: out(t, 'file').subject }) as never,
          ),
        }) as Promise<Planned>;
      case 'edit': {
        const target = fileRef(step.file);
        const base = latest.get(step.file) ?? out(step.file, 'file').revision;
        return files.planEditFile(efs, w, {
          file: target,
          base: { kind: 'revision', recordId: base as never, file: target.subject },
          content: contentBytes(step),
          mediaType: step.mediaType,
          lens,
        }) as Promise<Planned>;
      }
      case 'adopt': {
        const { file, revision } = revisionOf(step.revision);
        const from = account(stepOf.get(step.revision)?.by ?? step.by);
        return files.planAdoptRevision(efs, w, {
          file: { kind: 'file', subject: file as never },
          revision: revision as never,
          lens: efs.lens.mineFirst(me as never, efs.lens.from([from as never])),
        }) as Promise<Planned>;
      }
      case 'poll': {
        const chainId = o.countChain?.chainId ?? efs.deployment.chainId;
        if (readOnlyCount) return planCountedPoll(step, chainId, w, lens);
        if (o.countChain && step.gate === 'biomapper')
          throw new SeedStop(
            `step ${step.id}: a Biomapper-gated poll counted on another chain isn't seeded yet (its generation is read where it is counted). ${nothingSent()}`,
          );
        const where = await ensurePollContracts(
          countRpc,
          step.gate,
          chainId,
          o.localChain ? { wallet: countWallet(step.by), from: me } : undefined,
          log,
        );
        let scope = TEST_SCOPE;
        if (step.gate === 'biomapper') {
          const g = await bio.currentGeneration(efs);
          if (g.status !== 'PRESENT')
            throw new SeedStop(
              `step ${step.id}: Biomapper's current generation could not be read (${g.status}). ${nothingSent()}`,
            );
          scope = bio.scopeOfGeneration(g.generation);
        }
        const bytes = bio.encodePoll({
          format: bio.POLL_FORMAT,
          question: step.question,
          choices: step.choices.map((c) => ({
            label: c.label,
            target: revisionOf(c.target).revision as never,
          })),
          count: {
            kind: 'counter',
            chainId,
            counter: where.counter as never,
            gate: where.gate as never,
            scope: scope as never,
          },
        });
        return files.planCreateFile(efs, w, {
          folder: out(step.in, 'folder').ref as ParentRef,
          name: step.name,
          content: bytes,
          mediaType: 'application/json',
          lens,
        }) as Promise<Planned>;
      }
      case 'mark':
        return tags.planNewFolder(efs, w, { path: [...step.words] }) as Promise<Planned>;
      case 'move': {
        const { from, to } = movePlaces(step);
        return files.planMoveEntries(efs, w, {
          moves: [
            {
              from,
              to: { ...(step.to === undefined ? {} : { folder: to.folder }), name: to.name },
            },
          ],
          lens,
        }) as Promise<Planned>;
      }
      case 'vote':
      case 'path':
      case 'root':
        throw new Error(`seed: a ${step.do} step is not planned as a save`);
    }
  };

  /** What a planned step will have made, from its review: recorded before anything is sent. */
  const outOf = (step: Step, review: Record<string, unknown>): StepOut => {
    switch (step.do) {
      case 'folder': {
        const created = review.created as { kind: 'folder'; directory: string; owner?: string };
        return { kind: 'folder', ref: created };
      }
      case 'file':
      case 'external':
      case 'poll': {
        const f = review.file as { subject: string };
        return { kind: 'file', subject: f.subject, revision: String(review.revision) };
      }
      case 'edit':
        return { kind: 'edit', subject: String(review.file), revision: String(review.revision) };
      case 'path':
      case 'root':
        throw new Error('seed: a path step is not planned as a save');
      default:
        return { kind: step.do };
    }
  };

  /**
   * A vote: the curator's vote in the poll, as one plain call. On a TEST gate the curator first lets
   * itself in (anyone may; its own transaction, recorded with the vote's so a plan prices both).
   * Nothing is sent when the vote is already this one.
   */
  const vote = async (step: Extract<Step, { do: 'vote' }>, label: string, digest: string) => {
    const me = account(step.by);
    const wallet = countWallet(step.by);
    const pollStep = stepOf.get(step.poll);
    const author = account(pollStep?.by ?? step.by);
    const opened = await bio.openPoll(efs, fileRef(step.poll), {
      lens: efs.lens.from([author as never]),
      ...(countReader ? { counts: [countReader] } : {}),
    });
    if (opened.status !== 'PRESENT')
      throw new SeedStop(
        `${label}: the poll could not be opened (${opened.status}${'why' in opened ? `: ${opened.why}` : ''}). ${nothingSent()}`,
      );
    const poll = opened.poll;
    if (
      !pollStep ||
      poll.file.revision !== out(step.poll, 'file').revision ||
      poll.author.toLowerCase() !== writers[pollStep.by].principal.toLowerCase()
    )
      throw new SeedStop(
        `${label}: unexpected poll revision or author. Nothing more was sent. Check the poll before continuing.`,
      );
    const interrupted = o.progress.get(step.id)?.state === 'started';
    const allow: TxRecord[] = [];
    if (
      !interrupted &&
      !o.readOnly &&
      poll.gate.label === 'TEST' &&
      poll.poll.count.kind === 'counter'
    ) {
      // Plain transactions have no SDK journal. Mark intent before even the
      // first allow so a crash never authorizes another pending transaction.
      put(step.id, { state: 'started', digest, out: { kind: 'vote' }, parts: 2, txs: [] });
      const sentAllow = await allowInTestGate(countRpc, wallet, me, poll.poll.count.scope, me);
      if (sentAllow) {
        allow.push(sentAllow);
        log(`  let ${me} vote through the TEST gate`);
      }
    }
    const counted = countReader ? { count: countReader } : {};
    const planned = await bio.planVote(
      efs,
      { account: me as never, poll, choice: step.choice },
      counted,
    );
    if (planned.status === 'UNCHANGED') {
      // UNCHANGED comes from an estimate at the head, not a receipt. The vote
      // may already be final even if that unrelated head never finalizes.
      const since = Date.now();
      for (;;) {
        const at = await finalizedBlock(countRpc);
        const result = await bio.pollResult(efs, poll, {
          ...counted,
          voter: me as never,
          basis: {
            chainId: planned.basis.chainId,
            blockNumber: at.number,
            blockHash: at.hash as `0x${string}`,
            timestamp: at.timestamp,
            executionSet: '0x',
            endpoint: 'count-rpc',
          },
        });
        if (result.status !== 'PRESENT' || result.voter?.account !== me)
          throw new SeedStop(
            `${label}: could not verify this curator's vote at finalized block ${at.number}. Nothing more was sent. Run again later.`,
          );
        const vote = result.voter.vote;
        if (vote.voted && vote.choice === step.choice) {
          await finalAt(label, result.basis, countRpc);
          break;
        }
        // A pending transaction can already make the node's estimate say
        // SameChoice. It is not evidence of a finalized vote.
        if (interrupted)
          throw new SeedStop(
            `${label}: the earlier vote is not final. Nothing more was sent. Wait for finality and retry; unresolved transactions need operator review.`,
          );
        if (Date.now() - since > finalityMs)
          throw new SeedStop(
            `${label}: this curator's choice is not final after ${minutes(finalityMs)}. Nothing more was sent. Run again later.`,
          );
        await o.finalityNudge?.();
        await new Promise((r) => setTimeout(r, finalityPollMs));
      }
      const v: StepOut = { kind: 'vote' };
      put(step.id, { state: 'done', digest, out: v, parts: 0, txs: [], measured: true });
      log(`${label}: already this curator's vote (nothing to send)`);
      return;
    }
    if (interrupted)
      throw new SeedStop(
        `${label}: an earlier allow or vote may still be pending. Nothing more was sent. Wait for finality and retry; unresolved transactions need operator review.`,
      );
    if (o.readOnly) throw new WouldSend();
    if (planned.status !== 'PLANNED')
      throw new SeedStop(
        `${label}: could not be planned (${planned.status}${'reason' in planned ? why(planned.reason) : ''}). ${nothingSent()}`,
      );
    put(step.id, {
      state: 'started',
      digest,
      out: { kind: 'vote' },
      parts: allow.length + 1,
      txs: allow,
    });
    log(`${label}: ${planned.review.text}`);
    const sent = await bio.sendVote(efs, wallet as never, planned.plan, counted);
    if (sent.status !== 'COMMITTED')
      throw new SeedStop(
        `${label}: the vote answered ${sent.status}${'reason' in sent ? why(sent.reason) : ''}${'txHash' in sent ? ` (${sent.txHash})` : ''}. Run again: it reads the vote first and sends nothing if it landed.`,
      );
    await finalAt(label, await receiptBlock(sent.txHash, countRpc), countRpc);
    const txs = await measure(
      [...allow, { hash: sent.txHash, gasLimit: planned.plan.gas.toString() }],
      countRpc,
    );
    put(step.id, {
      state: 'done',
      digest,
      out: { kind: 'vote' },
      parts: txs.length,
      txs,
      measured: true,
    });
    const used = txs.reduce((n, t) => n + BigInt(t.gasUsed ?? 0), 0n);
    log(`${label}: voted (${txs.length} tx, ${used.toLocaleString('en-US')} gas)`);
  };

  const remember = (step: Step, v: StepOut) => {
    outputs.set(step.id, v);
    if (v.kind === 'file' || v.kind === 'edit')
      latest.set(step.do === 'edit' ? step.file : step.id, v.revision);
  };

  const finalityMs = o.finalityTimeoutMs ?? 10 * 60_000;
  const finalityPollMs = o.finalityPollMs ?? 3_000;
  const minutes = (ms: number) => `${Math.round((ms / 60_000) * 10) / 10} min`;
  /** The named stop when a landed step is not final in time (FIX 2): nothing is lost, nothing more sent. */
  const notFinal = (label: string) =>
    `${label} LANDED (its save is complete), but it is not final after ${minutes(finalityMs)}: the node's "finalized" block has not reached it. Nothing is lost and nothing more was sent. Run again later: the run waits for it to be final before anything else.`;

  /**
   * Waits until `at` (the block a chain read proved a step by) is final: the node's "finalized" block
   * is at or past it, and the block at its height is still that one. A read at a final block can't
   * be undone. Stops by name when finality doesn't come in time, or when that block was reorged out
   * (a rerun proves the step again).
   */
  const finalAt = async (
    label: string,
    at: { readonly blockNumber: bigint; readonly blockHash: string } | undefined,
    on: Rpc = rpc,
  ): Promise<void> => {
    if (!at) throw new Error(`seed: ${label}: no block to wait on`);
    const since = Date.now();
    for (;;) {
      const fin = (await on('eth_getBlockByNumber', ['finalized', false])) as {
        number?: string;
      } | null;
      if (fin?.number && BigInt(fin.number) >= at.blockNumber) {
        const b = (await on('eth_getBlockByNumber', [
          `0x${at.blockNumber.toString(16)}`,
          false,
        ])) as { hash?: string } | null;
        if (b?.hash?.toLowerCase() === at.blockHash.toLowerCase()) return;
        throw new SeedStop(
          `${label}: the block it was read at (${at.blockNumber}, ${at.blockHash}) is no longer the chain's. Nothing more was sent. Run again: it reads the chain again.`,
        );
      }
      if (Date.now() - since > finalityMs) throw new SeedStop(notFinal(label));
      await o.finalityNudge?.();
      await new Promise((r) => setTimeout(r, finalityPollMs));
    }
  };

  /** The block a mined transaction is in. */
  const receiptBlock = async (hash: string, on: Rpc) => {
    const r = (await on('eth_getTransactionReceipt', [hash])) as {
      blockNumber?: string;
      blockHash?: string;
    } | null;
    if (!r?.blockNumber || !r.blockHash)
      throw new SeedStop(`no receipt for ${hash} yet: run again`);
    return { blockNumber: BigInt(r.blockNumber), blockHash: r.blockHash };
  };

  /**
   * Settles a save: reconcile until it is no longer in flight, resuming one that stopped part-way.
   * - "landed": the save is COMPLETE (its progress says what it made).
   * - "refused": the ledger refuses it as it was planned (STALE: a read the plan stood on is no longer
   *   the chain's, e.g. E_CAS or E_READSET_STALE), and nothing of it landed. It is abandoned (nothing
   *   more of it is ever sent) and the caller plans the step again from the planner, which reads the
   *   chain again: the step's entry is then found (it landed) or planned afresh. Resuming would only
   *   send the same refused actions again, on every run (FIX 3c).
   * Anything else stops the run with what to do.
   */
  const settle = async (
    step: Step,
    record: StartedRecord,
    sequenceId: string,
    label: string,
    first?: Progressed,
  ): Promise<Settled> => {
    const key = step.by;
    const w = writers[key];
    const until = Date.now() + (o.settleTimeoutMs ?? 10 * 60_000);
    let resumed = false;
    let completeSince: number | undefined;
    let p: Progressed | undefined = first;
    for (;;) {
      p ??= (await w.reconcileSequence(sequenceId as never)) as Progressed;
      if (p.state === 'COMPLETE') {
        // Landed: done only once every part's admission is at a finalized block (FIX 2).
        if (p.final) return { kind: 'landed', p };
        completeSince ??= Date.now();
        if (Date.now() - completeSince > finalityMs) throw new SeedStop(notFinal(label));
        await o.finalityNudge?.();
        await new Promise((r) => setTimeout(r, finalityPollMs));
        p = undefined;
        continue;
      }
      completeSince = undefined;
      if (p.state === 'ABANDONED') {
        if (p.committed === 0) return { kind: 'refused', why: 'abandoned with nothing landed' };
        throw new SeedStop(
          `save ${sequenceId} was abandoned with ${p.committed} of ${p.total} parts landed. Nothing more was sent; this needs a person to look at it.`,
        );
      }
      const code = (p.reason as { code?: string } | undefined)?.code;
      if ((p.state === 'NOT_STARTED' || p.state === 'PARTIAL') && code === 'STALE') {
        if (p.committed > 0)
          throw new SeedStop(
            `save ${sequenceId} is refused as planned${why(p.reason)} after ${p.committed} of ${p.total} parts landed. Nothing more was sent; this needs a person to look at it.`,
          );
        const a = (await w.abandon(sequenceId as never)) as Progressed;
        if (a.state === 'ABANDONED')
          return { kind: 'refused', why: why(p.reason).replace(/^: /, '') || 'STALE' };
        p = a; // COMPLETE after all (settled above), or a part still in flight: settle it first
        if (a.state === 'COMPLETE') continue;
      } else if ((p.state === 'PARTIAL' || p.state === 'NOT_STARTED') && !resumed) {
        // Already landed history is settled above. Resume reuses the original
        // bytes, so check today's pinned code and generation before signing.
        if (step.do === 'poll' && readOnlyCount && o.countChain) {
          const fresh = await countedPollBytes(step, o.countChain.chainId);
          if (!record.pollDigest || record.pollDigest !== sha256Of(fresh))
            throw new SeedStop(
              `${label}: the finalized generation or poll bytes changed, or the original scope is missing. Nothing more was sent. This save needs operator review.`,
            );
        }
        log(
          `  resuming save ${sequenceId.slice(0, 10)}… (${p.committed} of ${p.total} parts landed)`,
        );
        resumed = true;
        p = (await w.resume(sequenceId as never, {
          batch: 'never',
          settleMs: 120_000,
        })) as Progressed;
        continue;
      }
      if (Date.now() > until)
        throw new SeedStop(
          `save ${sequenceId} is still ${p.state} (${p.committed} of ${p.total} parts). Nothing more was sent. ${await whenGivenUp(key, sequenceId)}`,
        );
      if (p.state !== 'IN_FLIGHT' && resumed)
        throw new SeedStop(
          `save ${sequenceId} stopped ${p.state} after resuming (${p.committed} of ${p.total})${why(p.reason)}. Nothing more was sent; run again to continue it.`,
        );
      await new Promise((r) => setTimeout(r, o.settlePollMs ?? 5_000));
      p = undefined;
    }
  };

  /**
   * When a rerun can finish a save still in flight: a part signed and perhaps never sent is given up
   * (nothing of it can land) only once its plan's deadline is past at a final block. The deadline is
   * chain time, unix seconds, printed in UTC. Without one in the journal, "later".
   */
  const whenGivenUp = async (key: CuratorKey, sequenceId: string): Promise<string> => {
    const rec = await o.curators[key].journal.getSequence(sequenceId as never);
    const deadlines = (rec?.parts ?? [])
      .filter((part) => part.planId !== undefined && !part.committed && part.deadline !== undefined)
      .map((part) => part.deadline as bigint);
    if (deadlines.length === 0) return 'Run again later: the run settles it before anything else.';
    const last = deadlines.reduce((a, b) => (b > a ? b : a));
    return `This save can be given up after ${utcMinute(last)} (its plan's deadline, chain time), once a final block is past it; run again then. Nothing of it can land after that, and the run plans the step again.`;
  };

  /**
   * What a landed save made, among the step's recorded outputs: the newer plan's or the first one's,
   * whichever the save's own effect names (a file's subject, an edit's revision, a folder's record).
   */
  const outputsOf = (rec: StartedRecord, p: Progressed, label: string): StepOut => {
    const candidates = [rec.planned, rec.out].filter((c): c is StepOut => c !== undefined);
    const e = p.effect as
      | { kind: string; file?: string; revision?: string; directory?: string }
      | undefined;
    const lower = (x: string | undefined) => x?.toLowerCase();
    const named =
      e?.kind === 'files.create'
        ? (c: StepOut) => c.kind === 'file' && c.subject === lower(e.file)
        : e?.kind === 'files.edit'
          ? (c: StepOut) => c.kind === 'edit' && c.revision === lower(e.revision)
          : e?.kind === 'files.createFolder'
            ? (c: StepOut) =>
                c.kind === 'folder' &&
                c.ref.kind === 'folder' &&
                c.ref.directory === lower(e.directory)
            : undefined;
    if (!named) return candidates[0] as StepOut;
    const hit = candidates.find(named);
    if (!hit)
      throw new SeedStop(
        `${label}: its save landed and made ${e?.file ?? e?.revision ?? e?.directory}, which is none of the step's recorded outputs (${candidates.map(describeOut).join('; ')}). Nothing more was sent; this needs a person to look at it.`,
      );
    return hit;
  };

  /**
   * The planner refused the step as already there (NAME_TAKEN_MINE), and the entry it found bound is one
   * the step's record names (FIX 3b): the step landed, and these are its outputs. Undefined otherwise.
   */
  const landedAs = (step: Step, rec: StepRecord, planned: Planned): StepOut | undefined => {
    if (rec.state !== 'started') return undefined;
    const taken = (planned.refused ?? []).find((r) => r.code === 'NAME_TAKEN_MINE') as
      | { existing?: { target?: { kind: string; subject?: string; directory?: string } } }
      | undefined;
    const target = taken?.existing?.target;
    if (!target) return undefined;
    if (step.do === 'link')
      return target.kind === 'file' && target.subject === fileRef(step.target).subject
        ? { kind: 'link' }
        : undefined;
    const candidates = [rec.out, rec.planned].filter((c): c is StepOut => c !== undefined);
    return candidates.find((c) =>
      c.kind === 'file'
        ? target.kind === 'file' && target.subject === c.subject
        : c.kind === 'folder' && c.ref.kind === 'folder'
          ? target.kind === 'folder' && target.directory === c.ref.directory
          : false,
    );
  };

  /**
   * THE CHAIN IS THE RECORD (FIX 7): the planner refused `step` because this curator already has
   * what it makes. Proves, through the SDK's reads, that what is there IS this step's product, and
   * returns the outputs to record (the chain's ids). Each kind's proof:
   *   - folder: NAME_TAKEN_MINE, and this curator's entry at the name is a folder (an empty folder
   *     is all a folder step makes);
   *   - file: NAME_TAKEN_MINE names a file; its first revision (walked from HEAD by parents) was
   *     published by this curator and holds the step's bytes (sha256);
   *   - poll: as a file, and its first revision's bytes are the step's poll file (question,
   *     choices and their target revisions, chain, counter and gate), with the scope it has on
   *     chain (a TEST gate's must be the test scope);
   *   - edit: BASE_CHANGED, and walking down from HEAD, the revision whose parent is the step's
   *     base was published by this curator and holds the edit's bytes;
   *   - link: NAME_TAKEN_MINE names the step's target file;
   *   - tag: every target UNCHANGED (this curator's statement there already has this number);
   *   - adopt: UNCHANGED (this curator's HEAD is that revision), in saveStep; vote: UNCHANGED
   *     (planVote read the vote), in vote; path: nothing to prove (a place, never sent).
   * Undefined when the refusal says nothing is there; a SeedStop with both facts when what is there
   * is not this step's.
   */
  const chainHas = async (
    step: Step,
    planned: Planned,
    label: string,
    proofs: ProofBlock[],
  ): Promise<StepOut | undefined> => {
    const me = account(step.by);
    const mine = writers[step.by].principal.toLowerCase();
    const lens = efs.lens.mineFirst(me as never);
    const refusals = (planned.refused ?? planned.refusals ?? []) as readonly {
      code: string;
      existing?: { target?: { kind: string; subject?: string; directory?: string } };
    }[];
    const differs = (chain: string, ours: string) =>
      new SeedStop(
        `${label}: the chain already has this curator's ${step.do} there, but it is not this step's. On chain: ${chain}. This step: ${ours}. ${nothingSent()} Look at it on chain: a person decides (rename or remove the one there, or give the step a new name).`,
      );
    const open = async (
      target:
        | { kind: 'file'; subject: string }
        | { kind: 'revision'; recordId: string; file: string },
    ) => {
      const r = await files.openFile(efs, target as never, { lens });
      if (r.status !== 'PRESENT')
        throw new SeedStop(
          `${label}: the chain says this curator already has it, but ${target.kind === 'file' ? `file ${target.subject}` : `revision ${target.recordId}`} could not be opened (${r.status}${r.reason ? why(r.reason) : ''}). ${nothingSent()} Run again: it reads the chain again.`,
        );
      proofs.push(r.basis);
      return r.file;
    };
    /** The file's revisions, from HEAD down to its first, by parents. */
    const revisionsOf = async (subject: string) => {
      const chain = [await open({ kind: 'file', subject })];
      for (let r = chain[0]; r?.parent; ) {
        r = await open({ kind: 'revision', recordId: r.parent, file: subject });
        chain.push(r);
      }
      return chain;
    };
    const bytesOf = async (f: Awaited<ReturnType<typeof open>>) => {
      const b = f.inline ?? (await files.readBytes(efs, f)).bytes;
      if (!b)
        throw new SeedStop(
          `${label}: the chain says this curator already has it, but revision ${f.revision}'s bytes could not be read. ${nothingSent()} Run again.`,
        );
      return b;
    };
    const taken = refusals.find((r) => r.code === 'NAME_TAKEN_MINE')?.existing?.target;
    switch (step.do) {
      case 'folder': {
        if (!taken) return undefined;
        if (taken.kind !== 'folder' || !taken.directory)
          throw differs(`a ${taken.kind} at the name ${step.name}`, `a folder ${step.name}`);
        return { kind: 'folder', ref: { kind: 'folder', directory: taken.directory, owner: mine } };
      }
      case 'file':
      case 'external':
      case 'poll': {
        if (!taken) return undefined;
        if (taken.kind !== 'file' || !taken.subject)
          throw differs(`a ${taken.kind} at the name ${step.name}`, `a file ${step.name}`);
        const revs = await revisionsOf(taken.subject);
        const first = revs[revs.length - 1] as (typeof revs)[number];
        if (first.revisionPublisher.toLowerCase() !== mine)
          throw differs(
            `file ${taken.subject}, first published by ${first.revisionPublisher}`,
            `a file first published by this curator (${mine})`,
          );
        let want: string;
        if (step.do === 'file') want = sha256Of(contentBytes(step));
        else if (step.do === 'external') {
          // The same address, length, sha256 and media type: an on-chain copy under the same
          // name, or a file at another CID, is not this step.
          const at = first.locations.map((l) => l.uri);
          if (
            first.layout !== 'external' ||
            !at.includes(step.locator) ||
            first.size !== BigInt(step.length) ||
            first.mediaType !== step.mediaType
          )
            throw differs(
              `file ${taken.subject}, first revision ${first.revision}: ${first.layout} ${first.size} bytes${at.length ? ` at ${at.join(', ')}` : ''}, ${first.mediaType ?? 'no media type'}`,
              `${step.locator}, ${step.length} bytes, ${step.mediaType}`,
            );
          want = step.sha256.toLowerCase();
        } else {
          const parsed = bio.parsePoll(await bytesOf(first));
          if (!parsed.ok)
            throw differs(
              `file ${taken.subject}, not a poll (${parsed.why})`,
              `the poll ${step.name}`,
            );
          const chainId = o.countChain?.chainId ?? efs.deployment.chainId;
          const where = readOnlyCount
            ? await (async () => {
                const pins = o.countPins ?? (await countPins(chainId));
                return { counter: pins?.counter.address ?? '', gate: pins?.gate.address ?? '' };
              })()
            : pollContracts(step.gate, chainId);
          const onChain = parsed.poll.count as { scope?: string };
          const scope = step.gate === 'test' ? TEST_SCOPE : (onChain.scope ?? '');
          want = sha256Of(
            bio.encodePoll({
              format: bio.POLL_FORMAT,
              question: step.question,
              choices: step.choices.map((c) => ({
                label: c.label,
                target: revisionOf(c.target).revision as never,
              })),
              count: {
                kind: 'counter',
                chainId,
                counter: where.counter as never,
                gate: where.gate as never,
                scope: scope as never,
              },
            }),
          );
        }
        if (first.sha256.toLowerCase() !== want)
          throw differs(
            `file ${taken.subject}, first revision ${first.revision} with content sha256 ${first.sha256}`,
            `content sha256 ${want}`,
          );
        return { kind: 'file', subject: taken.subject, revision: first.revision };
      }
      case 'link': {
        if (!taken) return undefined;
        const target = fileRef(step.target).subject;
        if (taken.kind !== 'file' || taken.subject !== target)
          throw differs(
            `${step.name} names ${taken.kind} ${taken.subject ?? taken.directory}`,
            `${step.name} names file ${target} (step ${step.target})`,
          );
        return { kind: 'link' };
      }
      case 'tag': {
        const unchanged = refusals.filter((r) => r.code === 'UNCHANGED').length;
        if (unchanged === 0) return undefined;
        if (unchanged !== step.targets.length || refusals.length !== unchanged)
          throw differs(
            `${refusals.map((r) => r.code).join(', ')} for its ${step.targets.length} targets`,
            `every target tagged ${step.topic.join('/')}`,
          );
        return { kind: 'tag' };
      }
      case 'edit': {
        if (planned.status !== 'BASE_CHANGED') return undefined;
        const head = (planned as { head?: { recordId: string } | null }).head;
        const subject = out(step.file, 'file').subject;
        const base = latest.get(step.file) ?? out(step.file, 'file').revision;
        if (!head)
          throw differs(`file ${subject} has no version of this curator's`, `an edit of ${base}`);
        const revs = await revisionsOf(subject);
        const child = revs.find((r) => r.parent === base);
        if (!child)
          throw differs(
            `file ${subject}'s versions under this curator (${revs.map((r) => r.revision).join(' <- ')}) hold no edit of ${base}`,
            `an edit of ${base}`,
          );
        const want = sha256Of(contentBytes(step));
        if (child.revisionPublisher.toLowerCase() !== mine || child.sha256.toLowerCase() !== want)
          throw differs(
            `the edit of ${base} is revision ${child.revision}, by ${child.revisionPublisher}, content sha256 ${child.sha256}`,
            `an edit by this curator (${mine}) with content sha256 ${want}`,
          );
        return { kind: 'edit', subject, revision: child.revision };
      }
      case 'move': {
        // Done on chain: the planner refuses the move because this curator's entry is no longer at
        // the old name (ENTRY_ABSENT, or NOT_YOURS: another author's shows there now) and the new
        // name already holds this curator's entry for this very file. Nothing else proves it.
        if (!taken) return undefined;
        const subject = fileRef(step.file).subject;
        const { from, to } = movePlaces(step);
        if (taken.kind !== 'file' || taken.subject !== subject)
          throw differs(
            `${to.name} holds this curator's ${taken.kind} ${taken.subject ?? taken.directory}`,
            `${to.name} for file ${subject} (step ${step.file}), moved from ${from.name}`,
          );
        const codes = refusals.map((r) => r.code);
        const gone = codes.some((c) => c === 'ENTRY_ABSENT' || c === 'NOT_YOURS');
        if (!gone)
          throw new SeedStop(
            `${label}: both ${from.name} and ${to.name} hold this curator's file ${subject}, so it is not renamed: the old name still lists it. ${nothingSent()} A person decides (remove the entry at ${from.name}).`,
          );
        if (codes.some((c) => !['NAME_TAKEN_MINE', 'ENTRY_ABSENT', 'NOT_YOURS'].includes(c)))
          return undefined;
        return { kind: 'move' };
      }
      default:
        return undefined;
    }
  };

  /**
   * After a move's save lands: reads the chain back, under this curator's Lens alone, and stops
   * unless the old name no longer lists for this curator, the new name lists the same file object
   * (its subject), and the file's versions are what they were before the send (its HEAD for this
   * curator and every revision below it, by parents). A thread of comments belongs to a poll and
   * is named after its file name; a move step takes no poll (content.ts), so a file's comments
   * are not in play. Reads only through the SDK, at the run's own RPC.
   */
  const versionsOf = async (step: MoveStep): Promise<string[]> => {
    const lens = efs.lens.from([account(step.by) as never]);
    const subject = fileRef(step.file).subject;
    const chain: string[] = [];
    let target: unknown = { kind: 'file', subject };
    for (;;) {
      const r = await files.openFile(efs, target as never, { lens });
      if (r.status !== 'PRESENT') return [...chain, `(${r.status})`];
      chain.push(String(r.file.revision));
      if (!r.file.parent) return chain;
      target = { kind: 'revision', recordId: r.file.parent, file: subject };
    }
  };
  const readBackMove = async (step: MoveStep, label: string, before?: readonly string[]) => {
    const lens = efs.lens.from([account(step.by) as never]);
    const subject = fileRef(step.file).subject;
    const { from, to } = movePlaces(step);
    const rowsAt = async (folder: ParentRef) => {
      const all = await files.listFolderAll(efs, folder as never, { lens });
      if (all.status !== 'PRESENT')
        throw new SeedStop(
          `${label}: its save landed, but the folder could not be read back (${all.status}). Nothing more was sent. Run again: it proves the move from the chain.`,
        );
      // This curator's rows only: the Lens is this curator alone, and the author says so again.
      const mine = writers[step.by].principal.toLowerCase();
      return (
        all.rows as readonly {
          name: string;
          author: string;
          target: { kind: string; subject?: string; directory?: string } | null;
        }[]
      ).filter((r) => r.author.toLowerCase() === mine);
    };
    const problems: string[] = [];
    const old = (await rowsAt(from.folder)).find((r) => r.name === from.name);
    if (old) problems.push(`${from.name} still lists for this curator`);
    const now = (await rowsAt(to.folder)).find((r) => r.name === to.name);
    if (now?.target?.kind !== 'file' || now.target.subject !== subject)
      problems.push(
        `${to.name} lists ${now ? `${now.target?.kind} ${now.target?.subject}` : 'nothing'}, not file ${subject}`,
      );
    const after = await versionsOf(step);
    if (before && after.join(' <- ') !== before.join(' <- '))
      problems.push(`its versions were ${before.join(' <- ')} and are now ${after.join(' <- ')}`);
    if (problems.length)
      throw new SeedStop(
        `${label}: its save landed, but it does not read back as a rename: ${problems.join('; ')}. Nothing more was sent; a person looks at it.`,
      );
    log(
      `${label}: read back: ${from.name} no longer lists for this curator, ${to.name} is file ${subject}, ${after.length} version${after.length === 1 ? '' : 's'}${before ? ' as before' : ''}`,
    );
  };

  /**
   * An adopt step the planner would send, whose effect a later step of this seed has already moved
   * past (FIX 7: the chain is the record). The seed runs its steps in order, each final before the
   * next, so a curator's version that is a later revision of the same file, where a later adopt
   * step of this curator takes that file forward, means this step landed and was overtaken. Adopting
   * it again would move the curator's version back, then forward again: two sends that were never
   * needed. A pack's adopt of an older revision with no later adopt (a revert) is always sent.
   */
  const movedPast = async (
    step: Extract<Step, { do: 'adopt' }>,
    planned: Planned,
    label: string,
  ): Promise<boolean> => {
    const fileStep = (id: string) => {
      const s = stepOf.get(id);
      return s?.do === 'edit' ? s.file : id;
    };
    const at = o.seed.steps.indexOf(step);
    const later = o.seed.steps
      .slice(at + 1)
      .some(
        (s) =>
          s.do === 'adopt' && s.by === step.by && fileStep(s.revision) === fileStep(step.revision),
      );
    if (!later) return false;
    const { file, revision } = revisionOf(step.revision);
    const mine = efs.lens.from([account(step.by) as never]);
    return adoptedPast(
      label,
      planned.review?.previous,
      revision,
      (id) =>
        files.openFile(efs, { kind: 'revision', recordId: id, file } as never, { lens: mine }),
      (at) => finalAt(label, at),
    );
  };

  /** The step's transactions with their receipts (gas used), where the node has them. */
  const measure = async (txs: readonly TxRecord[], on: Rpc = rpc): Promise<TxRecord[]> =>
    Promise.all(
      txs.map(async (tx) => {
        const r = (await on('eth_getTransactionReceipt', [tx.hash]).catch(() => null)) as {
          gasUsed?: string;
          effectiveGasPrice?: string;
          status?: string;
        } | null;
        return r?.gasUsed
          ? {
              ...tx,
              gasUsed: BigInt(r.gasUsed).toString(),
              ...(r.effectiveGasPrice ? { gasPrice: BigInt(r.effectiveGasPrice).toString() } : {}),
              ...(r.status ? { ok: r.status === '0x1' } : {}),
            }
          : tx;
      }),
    );

  /**
   * A step's transactions in its log line: how many, the gas they used, and, plainly, how many have
   * no receipt yet (their gas is unknown, never counted as 0).
   */
  const gasLine = (txs: readonly TxRecord[]): string => {
    const used = txs.reduce((n, t) => n + BigInt(t.gasUsed ?? 0), 0n);
    const unknown = txs.filter((t) => t.gasUsed === undefined).length;
    return `${txs.length} tx, ${used.toLocaleString('en-US')} gas${unknown ? `, gas unknown for ${unknown} (no receipt read)` : ''}`;
  };

  /** Marks a step done with what it made. */
  const finish = (
    step: Step,
    digest: string,
    v: StepOut,
    rec: StartedRecord,
    txs: readonly TxRecord[],
    measured: boolean,
  ) => {
    put(step.id, {
      state: 'done',
      digest,
      out: v,
      ...(rec.sequenceId ? { sequenceId: rec.sequenceId } : {}),
      parts: rec.parts,
      txs,
      measured,
    });
    remember(step, v);
  };

  /** A save step, from wherever its record left it, until it is done. */
  const saveStep = async (
    step: Step,
    label: string,
    digest: string,
    first: StepRecord | undefined,
  ): Promise<void> => {
    const w = writers[step.by];
    const journal = o.curators[step.by].journal;
    let rec = first;
    let refusals = 0;
    for (;;) {
      // A record naming a save its journal no longer holds (the journal was lost): the chain decides.
      if (
        rec?.state === 'started' &&
        rec.sequenceId &&
        !(await journal.getSequence(rec.sequenceId as never))
      ) {
        log(
          `${label}: its journal no longer holds save ${rec.sequenceId}: reading the chain instead`,
        );
        rec = withoutSave(rec);
        if (!o.readOnly) put(step.id, rec);
      }
      if (rec?.state === 'started' && o.readOnly) {
        const id = rec.sequenceId;
        if (id) {
          const p = (await w.reconcileSequence(id as never)) as Progressed;
          if (p.state !== 'COMPLETE' || !p.final) throw new WouldSend();
          finish(
            step,
            digest,
            outputsOf({ ...rec, sequenceId: id }, p, label),
            rec,
            rec.txs ?? [],
            false,
          );
          return;
        }
      } else if (rec?.state === 'started') {
        const sequenceId = rec.sequenceId;
        if (sequenceId) {
          log(`${label}: settling the save started earlier`);
          rec = { ...rec, sequenceId };
          put(step.id, rec);
          // Settling may resume the save and send its parts now: those are this step's too.
          capture[step.by].length = 0;
          const end = await settle(step, rec, sequenceId, label);
          if (end.kind === 'landed') {
            const resumed = [...capture[step.by]];
            const made = outputsOf(rec, end.p, label);
            if (step.do === 'move') await readBackMove(step, label);
            const txs = [...(rec.txs ?? []), ...(await measure(resumed))];
            finish(step, digest, made, rec, txs, false);
            log(
              `${label}: saved (settled${resumed.length ? `; sent on resuming: ${gasLine(txs.slice(txs.length - resumed.length))}` : ''})`,
            );
            return;
          }
          log(
            `${label}: the save started earlier is refused as planned (${end.why}), and nothing of it landed: planning it again`,
          );
          rec = withoutSave(rec);
          put(step.id, rec);
        } else
          log(`${label}: started earlier, but its journal holds no open save: planning it again`);
      }

      let planned: Planned;
      try {
        planned = await plan(step);
      } catch (e) {
        // A read-only pass can't deploy a local chain's poll contracts: that step would send.
        if (o.readOnly && !(e instanceof SeedStop)) throw new WouldSend();
        throw e;
      }
      // A file a later step of the pack moves (THE CHAIN IS THE RECORD, FIX 7): once that move is
      // done, the file's own name is free for this curator, and planning it there would make a
      // second file. So, before any send, its later place is read: this curator's file there,
      // proven this step's (first published by this curator, with these bytes), is this step's.
      const later =
        step.do === 'file' && rec?.state !== 'started' ? laterPlace(step.id) : undefined;
      // A destination folder step after this file step has no output yet: nothing to read there.
      if (later && outputs.has(later.in) && planned.status === 'PLANNED') {
        const there = await plan(step, later);
        if (there.status === 'REFUSED') {
          const proofs: ProofBlock[] = [];
          const proven = await chainHas(step, there, label, proofs);
          if (proven) {
            for (const at of proofs.reverse()) await finalAt(label, at);
            await finalAt(label, there.basis);
            const base: StartedRecord = {
              state: 'started',
              digest,
              out: proven,
              parts: 0,
              txs: [],
            };
            finish(step, digest, proven, base, [], false);
            log(
              `${label}: already on chain at ${later.name}, where step ${later.by} moves it, proven this step's (${describeOut(proven)}): saved, nothing sent`,
            );
            return;
          }
        }
      }
      if (planned.status === 'UNCHANGED' && step.do === 'adopt') {
        await finalAt(label, planned.basis);
        const v: StepOut = { kind: 'adopt' };
        put(step.id, { state: 'done', digest, out: v, parts: 0, txs: [], measured: true });
        remember(step, v);
        log(`${label}: already this curator's version (nothing to send)`);
        return;
      }
      if (planned.status === 'REFUSED' && step.do === 'mark' && planned.code === 'UNCHANGED') {
        // The curator already shows this folder there (pinned, and the levels above): nothing to write.
        await finalAt(label, planned.basis);
        const v: StepOut = { kind: 'mark' };
        const sent = rec?.state === 'started' ? (rec.txs ?? []) : [];
        put(step.id, {
          state: 'done',
          digest,
          out: v,
          parts: 0,
          txs: sent,
          measured: sent.length === 0,
        });
        remember(step, v);
        log(`${label}: already shown by this curator (nothing to send)`);
        return;
      }
      if (
        planned.status === 'PLANNED' &&
        step.do === 'adopt' &&
        (await movedPast(step, planned, label))
      ) {
        await finalAt(label, planned.basis);
        const v: StepOut = { kind: 'adopt' };
        put(step.id, { state: 'done', digest, out: v, parts: 0, txs: [], measured: false });
        remember(step, v);
        log(
          `${label}: already on chain, moved past: this curator's version is a later one of the same file, which a later step of this seed adopts (nothing to send)`,
        );
        return;
      }
      if (planned.status === 'LOCATION_UNVERIFIED') {
        // Never planned again without the check: the step stops, and nothing is sent for it.
        const check = (
          planned as {
            check?: { status?: string; reason?: unknown; attempts?: readonly ReadAttempt[] };
          }
        ).check;
        throw new SeedStop(
          `${label}: its address did not read back as these bytes (${check?.status ?? 'no check'}${why(check?.reason)}${attemptsText(check?.attempts)}). Nothing was sent for it.`,
        );
      }
      if (
        step.do === 'external' &&
        planned.status === 'PLANNED' &&
        planned.parts &&
        planned.review
      ) {
        const bad = externalReviewProblem(step, planned.review, planned.parts.length, {
          author: writers[step.by].principal,
          folder: out(step.in, 'folder').ref,
        });
        if (bad) throw new SeedStop(`${label}: ${bad}. Nothing was sent for it.`);
      }
      if (planned.status !== 'PLANNED' || !planned.parts || !planned.review) {
        const codes = (planned.refused ?? planned.refusals ?? []).map((r) => r.code);
        const landed = rec ? landedAs(step, rec, planned) : undefined;
        if (landed && rec?.state === 'started') {
          await finalAt(label, planned.basis);
          finish(step, digest, landed, rec, rec.txs ?? [], false);
          log(`${label}: already on chain as its record says (${codes.join(', ')}): saved`);
          return;
        }
        // THE CHAIN IS THE RECORD (FIX 7): prove what is there is this step's, at a final block.
        const proofs: ProofBlock[] = [];
        const proven = await chainHas(step, planned, label, proofs);
        if (proven) {
          for (const at of proofs.reverse()) await finalAt(label, at);
          await finalAt(label, planned.basis);
          const base: StartedRecord =
            rec?.state === 'started'
              ? withoutSave(rec)
              : { state: 'started', digest, out: proven, parts: 0, txs: [] };
          finish(step, digest, proven, base, base.txs ?? [], false);
          if (step.do === 'move') {
            const { from, to } = movePlaces(step);
            log(
              `${label}: already renamed, nothing to send: ${from.name} is no longer this curator's, and ${to.name} is this file (${codes.join(', ')})`,
            );
          } else
            log(
              `${label}: already on chain (${codes.join(', ') || planned.status}), proven this step's (${describeOut(proven)}): saved`,
            );
          return;
        }
        throw new SeedStop(
          `${label}: could not be planned (${planned.status}${codes.length ? `: ${codes.join(', ')}` : ''}${planned.reason ? `: ${JSON.stringify(planned.reason)}` : ''}). Nothing was sent for it.`,
        );
      }
      // Only a plan that would send reads the curator's removed names (a proven step reads none).
      await refuseRemovedName(step, label);
      if (o.readOnly) throw new WouldSend();
      const v = outOf(step, planned.review);
      const parts = Number(planned.review.parts ?? planned.parts.length);
      // A step planned again keeps its recorded outputs until the new plan's save lands (FIX 3a).
      if (rec?.state === 'started' && planned.pollDigest && rec.pollDigest !== planned.pollDigest)
        throw new SeedStop(
          `${label}: counted poll generation changed or is unknown. Nothing more was sent. This save needs operator review.`,
        );
      const started: StartedRecord = {
        ...(rec?.state === 'started'
          ? { ...withoutSave(rec), planned: v, parts }
          : { state: 'started' as const, digest, out: v, parts, txs: [] }),
        ...(planned.pollDigest ? { pollDigest: planned.pollDigest } : {}),
      };
      rec = started;
      put(step.id, started);
      // A move's file versions before it is sent, to read back after (readBackMove).
      const before = step.do === 'move' ? await versionsOf(step) : undefined;
      const earlier = started.txs ?? [];
      capture[step.by].length = 0;
      log(`${label}: sending ${parts} part${parts === 1 ? '' : 's'}`);
      let sequenceId: string | undefined;
      const progressOf = (p: { sequenceId: string }) => {
        if (sequenceId) return;
        sequenceId = p.sequenceId;
        put(step.id, { ...started, sequenceId, txs: [...earlier, ...capture[step.by]] });
      };
      onFirstSequence = progressOf;
      const result = (await w.runSequence(planned.parts as never, {
        batch: 'never',
        settleMs: 120_000,
        onProgress: (p) => progressOf(p),
      })) as Progressed;
      onFirstSequence = undefined;
      progressOf(result);
      if (result.state !== 'COMPLETE')
        log(`  the save answered ${result.state}${why(result.reason)}`);
      const sent: StartedRecord = {
        ...started,
        sequenceId: result.sequenceId,
        txs: [...earlier, ...capture[step.by]],
      };
      rec = sent;
      put(step.id, sent);
      const end = await settle(step, sent, result.sequenceId, label, result);
      // Read the sends AFTER settling: a save that answered NOT_STARTED (PIN_NOT_HELD, say) or
      // PARTIAL is resumed inside settle(), and what the resume sends is this step's too. Taken
      // before settle(), a step that landed on its resume was recorded and logged as 0 tx, 0 gas.
      const txs = [...earlier, ...capture[step.by]];
      if (end.kind === 'refused') {
        refusals++;
        if (refusals > MAX_REFUSALS)
          throw new SeedStop(
            `${label}: the ledger refused it as planned ${refusals} times in this run (${end.why}). Nothing of it landed. Run again later: the run plans it again from the chain.`,
          );
        log(
          `${label}: refused as planned (${end.why}), and nothing of it landed: planning it again`,
        );
        rec = withoutSave(sent);
        put(step.id, rec);
        continue;
      }
      const made = outputsOf(sent, end.p, label);
      if (step.do === 'move') await readBackMove(step, label, before);
      const measured = await measure(txs);
      finish(
        step,
        digest,
        made,
        { ...sent, txs },
        measured,
        earlier.length === 0 && measured.every((t) => t.gasUsed !== undefined),
      );
      log(`${label}: saved (${gasLine(measured)})`);
      return;
    }
  };

  // A writer lock binds only account and deployment. Before any signing, bind
  // outstanding saves to THIS pack's unchanged started steps as well.
  for (const step of o.seed.steps) {
    const rec = o.progress.get(step.id);
    if (rec && rec.digest !== o.progress.stepDigest(step))
      throw new SeedStop(
        `${step.id}: this step's content changed since it was started. Check the original pack and state before continuing. Nothing was sent.`,
      );
  }
  for (const key of ['a', 'b'] as const) {
    for (const pending of await writers[key].pendingSequences()) {
      const matches = o.seed.steps.filter((s) => {
        const rec = o.progress.get(s.id);
        return s.by === key && rec?.state === 'started' && rec.sequenceId === pending.sequenceId;
      });
      if (matches.length === 1) continue;
      const p = await writers[key].reconcileSequence(pending.sequenceId);
      if (p.state === 'COMPLETE' && p.final) continue;
      throw new SeedStop(
        `Curator ${key}: unmatched save ${pending.sequenceId} (${p.state}). Nothing was sent. Restore the matching progress record and pack, or have the operator review this journal.`,
      );
    }
  }

  for (const [i, step] of o.seed.steps.entries()) {
    const label = `[${i + 1}/${o.seed.steps.length}] ${step.id} (${step.do}, curator ${step.by})`;
    try {
      await runStep(step, label);
    } catch (e) {
      if (e instanceof WouldSend)
        return { outputs, accounts: { a: account('a'), b: account('b') }, sendsFrom: step.id };
      throw e;
    }
  }
  return { outputs, accounts: { a: account('a'), b: account('b') } };

  async function runStep(step: Step, label: string): Promise<void> {
    const digest = o.progress.stepDigest(step);
    const rec: StepRecord | undefined = o.progress.get(step.id);
    if (rec?.state === 'done') {
      remember(step, rec.out);
      log(`${label}: already saved`);
      return;
    }
    if (step.do === 'vote') {
      await vote(step, label, digest);
      return;
    }
    if (step.do === 'path') {
      // A shared path is a place, not a record: nothing to send. Its first entry registers it.
      const v: StepOut = { kind: 'folder', ref: { kind: 'path', words: step.words } };
      put(step.id, { state: 'done', digest, out: v, parts: 0, txs: [], measured: true });
      remember(step, v);
      log(`${label}: the shared path /${step.words.join('/')}/ (nothing to send)`);
      return;
    }
    if (step.do === 'root') {
      // The shared root is the fixed, ownerless parent of top-level names: nothing to send.
      const v: StepOut = { kind: 'folder', ref: { kind: 'root' } };
      put(step.id, { state: 'done', digest, out: v, parts: 0, txs: [], measured: true });
      remember(step, v);
      log(`${label}: the shared root / (nothing to send)`);
      return;
    }
    await saveStep(step, label, digest, rec);
  }
}
