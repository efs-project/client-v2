// Runs a seed (content.ts) through the SDK's own planners, one step at a time, exactly once.
//
// Nothing here builds an action or computes an id: planCreateFolder, planCreateFile,
// planLinkEntries, planTag, planEditFile and planAdoptRevision plan every save, and the writer's
// runSequence sends it through a durable journal. On top of that, a progress record (progress.ts)
// says which steps are done, so a re-run after any failure:
//   - skips a step that is done (its outputs, such as a new folder's id, come from the record);
//   - for a step that was started, settles the save it started from the journal (reconcile, then
//     resume only a sequence that is PARTIAL or NOT_STARTED) and never plans it again while a save
//     for it may still land;
//   - plans a started step again only when its journal holds no open save: nothing was sent, or
//     the save landed and became final in the moment before the record was written. The second
//     case is caught by the planners themselves (the name is taken, or the version is already
//     yours), and stops the run instead of sending.
//
// A poll step publishes its poll file the same way (planCreateFile). A vote step is one plain call
// outside the EFS write path (the SDK's planVote and sendVote, not journaled): it is exactly-once
// because planVote reads the curator's vote first and answers UNCHANGED when it is already there.
import type { Authorizer } from '@efs/sdk/actions';
import type { CuratorKey, Seed, Step } from './content.ts';
import { allowInTestGate, type Eip1193Like, ensurePollContracts } from './poll/contracts.ts';
import {
  type CountPins,
  checkCountPins,
  countedOnRefusal,
  countedPollRefusal,
  countPins,
  describePinCheck,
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
}

/** A TEST-gate poll's scope: any 32 bytes; the TestGate lets accounts in per scope. */
export const TEST_SCOPE = `0x${'0'.repeat(63)}1`;

export interface RunResult {
  readonly outputs: ReadonlyMap<string, StepOut>;
  readonly accounts: Readonly<Record<CuratorKey, string>>;
}

type Planned = {
  readonly status: string;
  readonly parts?: readonly unknown[];
  readonly review?: Record<string, unknown>;
  readonly refused?: readonly { readonly code: string }[];
  readonly refusals?: readonly { readonly code: string }[];
  readonly reason?: unknown;
  readonly basis?: { readonly blockNumber: bigint; readonly blockHash: string };
};

/** The codes that say a step's effect is already on chain: what a lost record looks like. */
const ALREADY_THERE = new Set(['NAME_TAKEN_MINE', 'ALREADY_TAGGED', 'UNCHANGED']);

export class SeedStop extends Error {}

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
        : `path /${v.ref.words.join('/')}/`
      : v.kind;

/** A stop reason as text: ": CODE (detail)", or nothing. */
const why = (r: unknown): string => {
  const x = r as { code?: string; detail?: unknown; message?: string } | undefined;
  if (!x?.code) return '';
  const detail = typeof x.detail === 'string' ? x.detail : (x.message ?? '');
  return `: ${x.code}${detail ? ` (${detail})` : ''}`;
};

/** Runs every step not yet done. Throws SeedStop with what to do when a step can't go on. */
export async function runSeed(o: RunOptions): Promise<RunResult> {
  const log = o.log ?? (() => {});
  const [{ createEfs }, { createWriter }, files, tags, bio] = await Promise.all([
    import('@efs/sdk'),
    import('@efs/sdk/actions'),
    import('@efs/sdk/files'),
    import('@efs/sdk/tags'),
    import('@efs/sdk/integrations/biomapper'),
  ]);
  type FileRef = import('@efs/sdk/files').FileRef;
  type ParentRef = import('@efs/sdk/files').ParentRef;
  const efs = createEfs({ rpcs: [o.rpcUrl], deployment: o.deployment as never });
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
  if (readOnlyCount) {
    const votes = o.seed.steps.filter((s) => s.do === 'vote').map((s) => s.id);
    if (votes.length)
      throw new SeedStop(
        `the count chain ${o.countChain?.chainId} is read-only here: the seed holds no wallet for it, so it sends no votes (${votes.join(', ')}). ${nothingSent()}`,
      );
  }

  const writers = {} as Record<CuratorKey, Awaited<ReturnType<typeof createWriter>>>;
  const capture = {} as Record<CuratorKey, TxRecord[]>;
  for (const key of ['a', 'b'] as const) {
    const c = o.curators[key];
    writers[key] = await createWriter(efs, { authorizer: c.authorizer, journal: c.journal });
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

  /**
   * A Biomapper poll counted on a read-only count chain (PM 2026-12-09): the SDK's pins for that
   * chain, each holding its pinned code (checked at one block there; else nothing is sent), and the
   * generation read there, then the poll file, like any other.
   */
  const planCountedPoll = async (
    step: Extract<Step, { do: 'poll' }>,
    chainId: number,
    w: (typeof writers)[CuratorKey],
    lens: import('@efs/sdk').Lens,
  ): Promise<Planned> => {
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
        counter: pins.counter.address as never,
        gate: pins.gate.address as never,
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
  };

  const plan = async (step: Step): Promise<Planned> => {
    const w = writers[step.by];
    const me = account(step.by);
    const lens = efs.lens.mineFirst(me as never);
    const text = (s: string) => new TextEncoder().encode(s);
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
          folder: out(step.in, 'folder').ref as ParentRef,
          name: step.name,
          content: text(step.text),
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
          content: text(step.text),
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
      case 'vote':
      case 'path':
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
      case 'poll': {
        const f = review.file as { subject: string };
        return { kind: 'file', subject: f.subject, revision: String(review.revision) };
      }
      case 'edit':
        return { kind: 'edit', subject: String(review.file), revision: String(review.revision) };
      case 'path':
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
    const allow: TxRecord[] = [];
    if (poll.gate.label === 'TEST' && poll.poll.count.kind === 'counter') {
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
      // Read on the chain the poll is counted on: final there.
      await finalAt(label, planned.basis, countRpc);
      const v: StepOut = { kind: 'vote' };
      put(step.id, { state: 'done', digest, out: v, parts: 0, txs: [], measured: true });
      log(`${label}: already this curator's vote (nothing to send)`);
      return;
    }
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
    key: CuratorKey,
    sequenceId: string,
    label: string,
    first?: Progressed,
  ): Promise<Settled> => {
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
          `save ${sequenceId} is still ${p.state} (${p.committed} of ${p.total} parts). Nothing more was sent. Run again later: the run settles it before anything else.`,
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
   * A save of this curator's that its journal holds open and no saved step accounts for: the save the
   * started step sent before the run stopped (a COMPLETE save stays open until it is final).
   */
  const openSaveOf = async (step: Step, label: string): Promise<string | undefined> => {
    const known = new Set(
      Object.values(o.progress.all())
        .map((r) => r.sequenceId)
        .filter(Boolean),
    );
    const open = (await writers[step.by].pendingSequences()).filter(
      (p) => !known.has(p.sequenceId),
    );
    if (open.length > 1)
      throw new SeedStop(
        `${label}: curator ${step.by}'s journal holds ${open.length} open saves; expected at most one. ${nothingSent()}`,
      );
    return open[0]?.sequenceId;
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
    let rec = first;
    let refusals = 0;
    for (;;) {
      if (rec?.state === 'started') {
        const sequenceId = rec.sequenceId ?? (await openSaveOf(step, label));
        if (sequenceId) {
          log(`${label}: settling the save started earlier`);
          rec = { ...rec, sequenceId };
          put(step.id, rec);
          const end = await settle(step.by, sequenceId, label);
          if (end.kind === 'landed') {
            finish(step, digest, outputsOf(rec, end.p, label), rec, rec.txs ?? [], false);
            log(`${label}: saved (settled)`);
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

      const planned = await plan(step);
      if (planned.status === 'UNCHANGED' && step.do === 'adopt') {
        await finalAt(label, planned.basis);
        const v: StepOut = { kind: 'adopt' };
        put(step.id, { state: 'done', digest, out: v, parts: 0, txs: [], measured: true });
        remember(step, v);
        log(`${label}: already this curator's version (nothing to send)`);
        return;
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
        const already = rec?.state === 'started' && codes.some((c) => ALREADY_THERE.has(c));
        throw new SeedStop(
          already
            ? `${label}: was started earlier and the chain says it is already there (${codes.join(', ')}), but not as its record says. ${nothingSent()} Check it on chain before marking it done.`
            : `${label}: could not be planned (${planned.status}${codes.length ? `: ${codes.join(', ')}` : ''}${planned.reason ? `: ${JSON.stringify(planned.reason)}` : ''}). Nothing was sent for it.`,
        );
      }
      const v = outOf(step, planned.review);
      const parts = Number(planned.review.parts ?? planned.parts.length);
      // A step planned again keeps its recorded outputs until the new plan's save lands (FIX 3a).
      const started: StartedRecord =
        rec?.state === 'started'
          ? { ...withoutSave(rec), planned: v, parts }
          : { state: 'started', digest, out: v, parts, txs: [] };
      rec = started;
      put(step.id, started);
      const earlier = started.txs ?? [];
      capture[step.by].length = 0;
      log(`${label}: sending ${parts} part${parts === 1 ? '' : 's'}`);
      let sequenceId: string | undefined;
      const progressOf = (p: { sequenceId: string }) => {
        if (sequenceId) return;
        sequenceId = p.sequenceId;
        put(step.id, { ...started, sequenceId, txs: [...earlier, ...capture[step.by]] });
      };
      const result = (await w.runSequence(planned.parts as never, {
        batch: 'never',
        settleMs: 120_000,
        onProgress: (p) => progressOf(p),
      })) as Progressed;
      progressOf(result);
      if (result.state !== 'COMPLETE')
        log(`  the save answered ${result.state}${why(result.reason)}`);
      const txs = [...earlier, ...capture[step.by]];
      const sent: StartedRecord = { ...started, sequenceId: result.sequenceId, txs };
      rec = sent;
      put(step.id, sent);
      const end = await settle(step.by, result.sequenceId, label, result);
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
      const measured = await measure(txs);
      finish(step, digest, made, sent, measured, earlier.length === 0);
      const used = measured.reduce((n, t) => n + BigInt(t.gasUsed ?? 0), 0n);
      log(`${label}: saved (${measured.length} tx, ${used.toLocaleString('en-US')} gas)`);
      return;
    }
  };

  for (const [i, step] of o.seed.steps.entries()) {
    const label = `[${i + 1}/${o.seed.steps.length}] ${step.id} (${step.do}, curator ${step.by})`;
    const digest = o.progress.stepDigest(step);
    const rec: StepRecord | undefined = o.progress.get(step.id);
    if (rec && rec.digest !== digest && rec.state === 'done')
      throw new SeedStop(
        `${label}: this step is already saved, but its content changed since. A saved step can't be changed by re-running; give it a new id (and a new step) instead.`,
      );
    if (rec?.state === 'done') {
      remember(step, rec.out);
      log(`${label}: already saved`);
      continue;
    }
    if (step.do === 'vote') {
      await vote(step, label, digest);
      continue;
    }
    if (step.do === 'path') {
      // A shared path is a place, not a record: nothing to send. Its first entry registers it.
      const v: StepOut = { kind: 'folder', ref: { kind: 'path', words: step.words } };
      put(step.id, { state: 'done', digest, out: v, parts: 0, txs: [], measured: true });
      remember(step, v);
      log(`${label}: the shared path /${step.words.join('/')}/ (nothing to send)`);
      continue;
    }
    await saveStep(step, label, digest, rec);
  }
  return { outputs, accounts: { a: account('a'), b: account('b') } };
}
