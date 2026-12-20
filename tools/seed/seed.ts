// `pnpm seed:network`: seeds a seed's content (tools/seed/content/*, content.ts) on a network, as
// two curators, exactly once (engine.ts). The same content and engine run `pnpm demo:arcade` on the
// local dev chain.
//
//   pnpm seed:network --deployment efs-deployment.json --rpc URL --plan [--address-a 0x… --address-b 0x…]
//       Lists every save with its gas and cost at the node's current price, each curator's total,
//       what each must hold and has, and sends nothing. Needs no key (the addresses, or the keys,
//       say whose balances to read). Gas comes from a rehearsal's gas reference (below).
//   pnpm seed:network --deployment … --rpc URL --key-file-a PATH --key-file-b PATH [--i-understand-this-is-a-live-network]
//       Sends. Keys: a mode 600 file each (documented place ~/.config/efs/seed-a.key, seed-b.key),
//       or EFS_SEED_KEY_A / EFS_SEED_KEY_B; never on the command line. An RPC that is not loopback
//       needs --i-understand-this-is-a-live-network, and never takes the public anvil keys.
//   pnpm seed:network --deployment … --rpc URL --demo-keys [--plan] [--i-understand-this-is-a-live-network]
//       Test networks only (this machine, or a chain serve:network marks as a test network):
//       makes up two throwaway curator keys in ~/.config/efs/demo/ (seed-a.key, seed-b.key, mode
//       600, created once, never printed; --demo-key-dir to put them elsewhere) and uses them. The
//       plan prints their addresses and what each must hold, so they can be funded.
//   Options:
//     --rpc URL                 or the EFS_SEED_RPC variable (keeps a provider key out of the history)
//     --content DIR             default tools/seed/content/arcade
//     --state DIR               progress and the two journals; default ~/.config/efs/seed/<chain>-<realm>-<content>
//     --gas-reference FILE      default <content>/gas-reference.json; one measured on other content is refused
//     --write-gas-reference FILE   after a complete, fully measured run (a rehearsal), write the reference
//     --symbol NAME             the native coin's symbol in the plan (default by chain: eHMND, SepETH, ETH)
//     --head NAME               the chain's head in the printed links (default: its short name in
//                               serve:network's presets, else the chain number)
//     --without-read-set-guard  no longer sends: a chain whose verified pin has no native read-set
//                               guard (describe().capabilities bit 0 off) is an interrupted deploy,
//                               since no finished edition ships without it, and the seed stops on
//                               it in every mode, saying so. A deployment document whose
//                               activation.capabilities contradicts the chain is refused too
//     --finality-timeout-min N  how long a step that landed may take to be final before the run stops,
//                               saying so (default 10; a step is done only when final, and the next one
//                               is planned only then)
//     --count-rpc URL           or EFS_SEED_COUNT_RPC: the chain a Biomapper poll step is counted on
//                               (Humanode mainnet, 5234), read-only: nothing is ever sent there, a
//                               vote step is refused, and the counter, gate and BiomapperLog are the
//                               SDK's pins for that chain, checked to hold their pinned code (and the
//                               generation read from the pinned log) before the poll file is written
//                               (--plan prints the same checks). A poll step with `countedOn` needs
//                               exactly that chain here, on every run from the first. With a live
//                               files chain, a count RPC on this machine or an anvil/Hardhat node is
//                               refused.
//     --ipfs-gateway URL        (repeatable) an IPFS gateway, an https origin only, that external
//                               (ipfs://) steps are read back through: every one before anything is
//                               sent, and each again before it is published; each must serve exactly
//                               its bytes, or nothing is sent for it. A pack with an external step is
//                               refused without one (there is no way to skip the check)
//     --source-repo NAME=DIR    (repeatable) where this machine has the repo NAME (owner/name, as a
//                               pack's sourced external step names it: efs-project/content) checked
//                               out. A sourced step's bytes are read from DIR as the blob at the
//                               step's commit (never HEAD or the working tree; nothing is fetched)
//                               and held to its length, sha256, media checks and IPFS root, when the
//                               pack is loaded and again before the first send of every run. A pack
//                               with a sourced step is refused without its repo, and a commit DIR
//                               doesn't have is refused: fetch it there yourself (source.ts)
//
// Re-running is always safe: what is done is skipped, a save that may have been sent is settled
// from the journal first, what the chain already has is proven and recorded, and nothing is sent
// twice (engine.ts). Each run that may send first copies the state folder aside, into
// <state>.backups/<UTC time>/.
import {
  chmodSync,
  copyFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';
import type { Journal } from '@efs/sdk/actions';
import { PRESETS } from '../serve/network-site.ts';
import { chainCheck, pickPrice } from './chain-check.ts';
import { baseFolderOf, CURATORS, type CuratorKey, loadSeed, type Seed } from './content.ts';
import { type CuratorSetup, rpcTo, runSeed, SeedStop } from './engine.ts';
import { demoKeyFiles, publicDevAddresses, readKey } from './keys.ts';
import {
  type CountPins,
  checkCountPins,
  countedOnRefusal,
  countedPollRefusal,
  countPins,
  describePinCheck,
  filesChainCountRefusal,
  generationRefusal,
  pinCheckRefusal,
  readCountGeneration,
} from './poll/count-pins.ts';
import {
  fileProgress,
  loadProgress,
  memoryProgress,
  PROGRESS_SCHEMA,
  type Progress,
  type StepRecord,
} from './progress.ts';
import { gitSources, sourceRepos } from './source.ts';
import { localWallet } from './wallet.ts';

export const LIVE_FLAG = 'i-understand-this-is-a-live-network';
/**
 * Once sent on a deployment with no native read-set guard (FIX 1). Since 2026-12-13 (PM and Codex)
 * it overrides nothing: still parsed, so an old command line is told why instead of "unknown option".
 */
export const NO_GUARD_FLAG = 'without-read-set-guard';
/** What is lost without the read-set guard, in plain words. */
export const NO_GUARD_LOSS =
  "Without the read-set guard, the ledger checks only what a save writes, not what it was decided from: a save planned while the node lies about the chain's head (or lags behind it) can still land, on a chain it never saw, so a record could be sent twice.";

/** The pin's answer as the guard decision reads it (the SDK's PinResult, narrowed). */
export type GuardPin =
  | { status: 'VERIFIED'; basis: { blockNumber: bigint }; live: { capabilities: number } }
  | {
      status: 'MISMATCH';
      basis: { blockNumber: bigint };
      mismatches: readonly { what: string; expected: string; actual: string }[];
    }
  | { status: 'UNKNOWN'; reason: { code?: string; retry?: string; detail?: string } };

/**
 * Whether the seed's saves are guarded, decided before anything is planned (sdk-v2 3d5a39b): from
 * the Realm's capabilities as describe() gives them at a VERIFIED pin, never from the deployment
 * document, which is only an expectation the pin checks. Anything but `guarded` stops the run, in
 * every mode (--plan too) and whatever the flag; `code` is the exit code.
 */
export type GuardDecision = { kind: 'guarded' } | { kind: 'refused'; message: string; code: 1 | 2 };

const guardWord = (caps: number) => ((caps & 1) === 1 ? 'on' : 'off');
const isCapabilities = (what: string) => what === 'capabilities' || what.endsWith('.capabilities');

export function guardDecision(o: {
  /** The document's activation.capabilities, as written (undefined: it states none). */
  readonly documentCapabilities: unknown;
  readonly pin: GuardPin;
  readonly chainId: number;
}): GuardDecision {
  const { pin, chainId } = o;
  const doc = o.documentCapabilities;
  const disagree = (docText: string, chainCaps: string, block: bigint): GuardDecision => {
    const d = Number(docText);
    const a = Number(chainCaps);
    return {
      kind: 'refused',
      code: 2,
      message: `The deployment document and the chain disagree about the read-set guard: the document's activation.capabilities is ${docText} (native read-set guard ${Number.isSafeInteger(d) ? guardWord(d) : 'unreadable'}), but describe() on chain ${chainId} at block ${block} gives capabilities ${chainCaps} (native read-set guard ${Number.isSafeInteger(a) ? guardWord(a) : 'unreadable'}). Nothing was sent. Use the chain's own deployment document; --${NO_GUARD_FLAG} does not override a document that contradicts the chain.`,
    };
  };
  if (pin.status === 'UNKNOWN') {
    const r = pin.reason;
    return {
      kind: 'refused',
      code: 1,
      message: `The deployment couldn't be verified on chain ${chainId} (${r.code ?? 'UNKNOWN'}${r.retry ? `, retry ${r.retry}` : ''}${r.detail ? `: ${r.detail}` : ''}), so whether it has the read-set guard is not known. Nothing was sent.`,
    };
  }
  const block = pin.basis.blockNumber;
  if (pin.status === 'MISMATCH') {
    const caps = pin.mismatches.find((m) => isCapabilities(m.what));
    if (caps) return disagree(caps.expected, caps.actual, block);
    return {
      kind: 'refused',
      code: 2,
      message: `The deployment document does not match chain ${chainId} at block ${block}: ${pin.mismatches.map((m) => `${m.what} (document ${m.expected}, chain ${m.actual})`).join('; ')}. Nothing was sent. Use the chain's own deployment document.`,
    };
  }
  const live = pin.live.capabilities;
  // The pin compares a stated expectation already; this keeps the decision from ever resting on one
  // the pin did not see.
  if (typeof doc === 'number' && (doc & 1) !== (live & 1))
    return disagree(String(doc), String(live), block);
  if ((live & 1) === 1) return { kind: 'guarded' };
  // No finished edition ships without the guard (contracts-v2: a deploy's genesis activation has
  // capabilities 0, its second activation sets 1): b0 off is an interrupted deploy (PM and Codex,
  // 2026-12-13), never a chain to publish to, so no flag sends on it.
  const docSays =
    doc === undefined
      ? 'the deployment document states no activation.capabilities'
      : `the deployment document agrees: activation.capabilities ${String(doc)}`;
  return {
    kind: 'refused',
    code: 2,
    message: `This chain has no native read-set guard: describe() on chain ${chainId} at block ${block} gives capabilities ${live}, capability b0 off (${docSays}). No finished EFS edition ships without the guard: a deploy's genesis activation has capabilities 0 and its second activation sets 1, so b0 off means an interrupted deploy, not a chain to publish to. ${NO_GUARD_LOSS} Nothing was sent. Finish the deploy (its second activation) and use its deployment document. --${NO_GUARD_FLAG} no longer overrides this, because no finished edition is without the guard.`,
  };
}

/**
 * Copies the state folder aside before a run that may send (FIX 1, PM 2026-12-11): into
 * `<state>.backups/<UTC time>/`, folders mode 700 and files mode 600, so a run that goes wrong can
 * be looked at as it was. The state folder holds progress.json and the two journals (signed
 * transactions, never a key); keys are refused inside it. Returns where it went, or undefined
 * when there is no state folder yet.
 */
export function backUpState(state: string, now = new Date()): string | undefined {
  if (!existsSync(state)) return undefined;
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const root = `${resolve(state)}.backups`;
  if (existsSync(root) && lstatSync(root).isSymbolicLink())
    throw new Error(`Refusing a linked backup directory: ${root}`);
  mkdirSync(root, { recursive: true, mode: 0o700 });
  chmodSync(root, 0o700);
  const to = join(root, stamp);
  const copy = (from: string, into: string) => {
    mkdirSync(into, { mode: 0o700 });
    chmodSync(into, 0o700);
    for (const e of readdirSync(from, { withFileTypes: true })) {
      const a = join(from, e.name);
      const b = join(into, e.name);
      const path = relative(state, a).split(sep).join('/');
      if (e.isDirectory() && /^journal-[ab](?:\/(?:attempts|sequences))?$/.test(path)) copy(a, b);
      else if (
        e.isFile() &&
        (path === 'progress.json' ||
          /^journal-[ab]\/(?:attempts|sequences)\/0x[0-9a-f]{64}\.json$/.test(path))
      ) {
        copyFileSync(a, b);
        chmodSync(b, 0o600);
      }
    }
  };
  copy(state, to);
  return to;
}

// Resolve aliases even when a demo directory or key has not been created yet.
function canonical(path: string): string {
  const p = resolve(path);
  if (lstatSync(p, { throwIfNoEntry: false })) return realpathSync.native(p);
  if (dirname(p) === p) throw new Error(`Cannot resolve ${path}`);
  return join(canonical(dirname(p)), basename(p));
}

function inside(path: string, dir: string) {
  const within = (r: string) => r !== '..' && !r.startsWith(`..${sep}`) && !isAbsolute(r);
  return (
    within(relative(resolve(dir), resolve(path))) ||
    within(relative(canonical(dir), canonical(path)))
  );
}

/** Reconciliation writes to this in-memory copy only. Even fileJournal reads create folders. */
async function planJournal(dir: string): Promise<Journal> {
  const { memoryJournal, decodeJournalRecord, decodeSequenceRecord } = await import(
    '@efs/sdk/actions'
  );
  const journal = memoryJournal();
  const checkDir = (folder: string) => {
    const stat = lstatSync(folder, { throwIfNoEntry: false });
    if (!stat) return false;
    if (!stat.isDirectory()) throw new SeedStop(`Not a local journal directory: ${folder}`);
    return true;
  };
  if (!checkDir(dir)) return journal;
  checkDir(join(dir, 'locks'));
  for (const kind of ['attempts', 'sequences'] as const) {
    const folder = join(dir, kind);
    if (!checkDir(folder)) continue;
    for (const name of readdirSync(folder)) {
      if (!/^0x[0-9a-f]{64}\.json$/.test(name)) continue;
      const path = join(folder, name);
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.nlink !== 1)
        throw new SeedStop(`Linked or invalid journal record: ${path}`);
      const text = readFileSync(path, 'utf8');
      if (kind === 'attempts') await journal.put(decodeJournalRecord(text));
      else await journal.putSequence(decodeSequenceRecord(text));
    }
  }
  return journal;
}
export const GAS_SCHEMA = 'efs-seed-gas/1';
const DEFAULT_CONTENT = resolve(import.meta.dirname, 'content', 'arcade');

/** The coin and serve:network's preset, by chain. */
const CHAINS: Readonly<Record<number, { readonly symbol: string; readonly network: string }>> = {
  14853: { symbol: 'eHMND', network: 'humanode-testnet5' },
  11155111: { symbol: 'SepETH', network: 'sepolia' },
};

/** The chains marked as test networks (serve:network's presets): where --demo-keys may be used. */
export const TEST_CHAIN_IDS: ReadonlySet<number> = new Set(
  Object.values(PRESETS)
    .filter((p) => p.testnet)
    .map((p) => p.chainId),
);

/** A rehearsal's measured gas, per step: what --plan prices. */
export interface GasReference {
  readonly schema: typeof GAS_SCHEMA;
  readonly content: string;
  /**
   * The chain it was measured on, and how that chain was made (from its deployment document): a
   * fixture chain carries sample files and registrations the release deployer does not write, and
   * that earlier state moves a step's gas by whole fresh storage slots (2026-12-13).
   */
  readonly measuredOn: {
    readonly chainId: number;
    readonly feeSchedule?: string;
    /** The deployment document's evidenceGrade: "local-fixture", "local-rehearsal", … */
    readonly deployment?: string;
    readonly releaseDigest?: string;
    /** Whether the deployment wrote sample files before the run (a fixture chain does). */
    readonly sampleFiles?: boolean;
  };
  readonly steps: Readonly<
    Record<
      string,
      {
        readonly by: CuratorKey;
        readonly parts: number;
        readonly txs: readonly { gasUsed: string; gasLimit: string }[];
      }
    >
  >;
}

/**
 * The gas reference a plan prices with (PM 2026-12-10): the pack's own, and for a step it inherits
 * through `extends`, the base pack's figure, when that step is the same in both (as rendered: same
 * text, same names). The pack's own figure wins where both have one; a step with neither has none.
 */
export function packReference(o: {
  readonly seed: Seed;
  readonly own: GasReference | undefined;
  readonly base?: { readonly seed: Seed; readonly reference: GasReference | undefined } | undefined;
}): { readonly reference: GasReference | undefined; readonly fromBase: readonly string[] } {
  const baseRef = o.base?.reference;
  if (!o.base || !baseRef) return { reference: o.own, fromBase: [] };
  const baseSteps = new Map(o.base.seed.steps.map((s) => [s.id, JSON.stringify(s)]));
  const steps: Record<string, GasReference['steps'][string]> = {};
  const fromBase: string[] = [];
  for (const s of o.seed.steps) {
    const own = o.own?.steps[s.id];
    if (own) steps[s.id] = own;
    else if (baseRef.steps[s.id] && baseSteps.get(s.id) === JSON.stringify(s)) {
      steps[s.id] = baseRef.steps[s.id] as GasReference['steps'][string];
      fromBase.push(s.id);
    }
  }
  if (!o.own && fromBase.length === 0) return { reference: undefined, fromBase };
  return {
    reference: { ...(o.own ?? baseRef), steps },
    fromBase,
  };
}

/** True for an RPC on this machine. */
export function isLoopback(url: URL): boolean {
  const h = url.hostname.replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '::1' || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/** The RPC as safe to print: origin only off loopback (a provider's path usually carries a key). */
export const shownRpc = (url: URL) =>
  isLoopback(url) ? `${url.origin}${url.pathname}` : url.origin;

/**
 * A count RPC on this machine, or a local node anywhere, while the files chain is a live network
 * (PM 2026-12-09): refused, since a local chain's made-up generation would become the real poll's
 * scope. On a local files chain (a rehearsal, a test) a local count chain is what's wanted.
 */
export function countRpcRefusal(o: {
  readonly filesLoopback: boolean;
  readonly countUrl: URL;
  /** The count node's web3_clientVersion, if it answered. */
  readonly clientVersion: string | undefined;
  /** Where the count RPC came from, for the message. */
  readonly from: string;
}): string | undefined {
  if (o.filesLoopback) return undefined;
  if (isLoopback(o.countUrl))
    return `${o.from} ${shownRpc(o.countUrl)} is this machine, but the files chain is a live network: the poll would be scoped to a local chain's generation. Nothing was sent.`;
  if (o.clientVersion && /anvil|hardhat/i.test(o.clientVersion))
    return `${o.from} ${shownRpc(o.countUrl)} answers as a local node (${o.clientVersion}), but the files chain is a live network: the poll would be scoped to its made-up generation. Nothing was sent.`;
  return undefined;
}

/**
 * A gas reference measured on other content is refused, never used (PM 2026-12-13): its figures
 * would price the wrong steps. `from` says where it came from: --gas-reference, the pack's own
 * default (<content>/gas-reference.json), or the default of the pack this one extends.
 */
export function referenceRefusal(o: {
  readonly path: string;
  readonly reference: GasReference | undefined;
  /** The content digest of the pack the reference must have been measured on. */
  readonly digest: string;
  readonly from: 'given' | 'pack' | 'base';
}): string | undefined {
  if (!o.reference || o.reference.content === o.digest) return undefined;
  const which = {
    given: `The gas reference ${o.path} (--gas-reference)`,
    pack: `The pack's gas reference ${o.path}`,
    base: `The gas reference ${o.path} of the pack this one extends`,
  }[o.from];
  return `${which} was measured on other content (or other names): it says ${o.reference.content}, the pack is ${o.digest}. Refused: its figures would price other steps. Re-record it with a rehearsal (--write-gas-reference). Nothing was sent.`;
}

/** wei → "1,234.5678 SYM" (four decimals, rounded up so a shown need is never short). */
export function coins(wei: bigint, symbol: string): string {
  const unit = 10n ** 18n;
  const scaled = (wei * 10_000n + unit - 1n) / unit;
  const whole = scaled / 10_000n;
  const frac = (scaled % 10_000n).toString().padStart(4, '0');
  return `${whole.toLocaleString('en-US')}.${frac} ${symbol}`;
}

/**
 * The plan: per step its gas and cost, and per curator the total and what must be held when the
 * largest of its remaining sends goes out (everything before it spent, plus that send's full limit).
 */
export function costPlan(
  seed: Seed,
  done: Readonly<Record<string, StepRecord>>,
  reference: GasReference | undefined,
  price: bigint,
): {
  readonly rows: readonly {
    id: string;
    do: string;
    by: CuratorKey;
    state: 'saved' | 'to send' | 'started';
    parts?: number;
    gas?: bigint;
    cost?: bigint;
  }[];
  readonly total: Readonly<Record<CuratorKey, bigint>>;
  readonly hold: Readonly<Record<CuratorKey, bigint>>;
  readonly unknown: readonly string[];
  /** Each curator's steps to send with no figure: its spends and must-hold leave them out. */
  readonly unknownBy: Readonly<Record<CuratorKey, readonly string[]>>;
} {
  const total = { a: 0n, b: 0n };
  const hold = { a: 0n, b: 0n };
  const unknown: string[] = [];
  const unknownBy: Record<CuratorKey, string[]> = { a: [], b: [] };
  const rows = seed.steps.map((s) => {
    const r = done[s.id];
    if (r?.state === 'done') return { id: s.id, do: s.do, by: s.by, state: 'saved' as const };
    const ref = reference?.steps[s.id];
    if (!ref) {
      unknown.push(s.id);
      unknownBy[s.by].push(s.id);
      return {
        id: s.id,
        do: s.do,
        by: s.by,
        state: r ? ('started' as const) : ('to send' as const),
      };
    }
    let gas = 0n;
    for (const tx of ref.txs) {
      const used = BigInt(tx.gasUsed);
      const need = total[s.by] + BigInt(tx.gasLimit) * price;
      if (need > hold[s.by]) hold[s.by] = need;
      total[s.by] += used * price;
      gas += used;
    }
    return {
      id: s.id,
      do: s.do,
      by: s.by,
      state: r ? ('started' as const) : ('to send' as const),
      parts: ref.parts,
      gas,
      cost: gas * price,
    };
  });
  for (const k of CURATORS) if (total[k] > hold[k]) hold[k] = total[k];
  return { rows, total, hold, unknown, unknownBy };
}

/**
 * What to fund, for the whole pack (saved steps included, from the gas reference): each curator's
 * share of the writes (every step but votes) and that plus a 25% margin, and each vote apart with
 * its transactions (on a TEST gate the voter's own allow, then the first vote). The poll
 * contracts' deployment is not a seed step and is not in it.
 */
export function fundingTable(
  seed: Seed,
  reference: GasReference | undefined,
  price: bigint,
): {
  readonly writes: Readonly<Record<CuratorKey, bigint>>;
  readonly withMargin: Readonly<Record<CuratorKey, bigint>>;
  readonly votes: readonly { id: string; by: CuratorKey; txs: number; gas: bigint; cost: bigint }[];
  readonly unknown: readonly string[];
  readonly unknownBy: Readonly<Record<CuratorKey, readonly string[]>>;
} {
  const writes = { a: 0n, b: 0n };
  const unknownBy: Record<CuratorKey, string[]> = { a: [], b: [] };
  const votes: { id: string; by: CuratorKey; txs: number; gas: bigint; cost: bigint }[] = [];
  const unknown: string[] = [];
  for (const s of seed.steps) {
    const ref = reference?.steps[s.id];
    if (!ref) {
      unknown.push(s.id);
      unknownBy[s.by].push(s.id);
      continue;
    }
    const gas = ref.txs.reduce((n, t) => n + BigInt(t.gasUsed), 0n);
    if (s.do === 'vote')
      votes.push({ id: s.id, by: s.by, txs: ref.txs.length, gas, cost: gas * price });
    else writes[s.by] += gas * price;
  }
  // Rounded up, so a shown need is never short.
  const margin = (wei: bigint) => (wei * 5n + 3n) / 4n;
  return {
    writes,
    withMargin: { a: margin(writes.a), b: margin(writes.b) },
    votes,
    unknown,
    unknownBy,
  };
}

/** ", not counting x, y (no figure)" for figures that leave steps out; "" when none do. */
export const notCounting = (ids: readonly string[]) =>
  ids.length ? `, not counting ${ids.join(', ')} (no figure)` : '';

/**
 * The plan's summary lines (PM 2026-12-10): each curator's spends and must-hold, the total, and
 * what to fund. A figure that leaves out unpriced steps says so on its own line.
 */
export function summaryLines(o: {
  readonly names: Readonly<Record<CuratorKey, string>>;
  readonly accounts: Readonly<Record<CuratorKey, string>>;
  readonly balances: Readonly<Record<CuratorKey, bigint>>;
  readonly cost: ReturnType<typeof costPlan>;
  readonly fund: ReturnType<typeof fundingTable>;
  readonly symbol: string;
}): { readonly curators: readonly string[]; readonly fund: readonly string[] } {
  const { cost, fund, symbol } = o;
  const c = (wei: bigint) => coins(wei, symbol);
  const curators = CURATORS.map((k) => {
    const left = notCounting(cost.unknownBy[k]);
    const short =
      cost.hold[k] > o.balances[k]
        ? `  SHORT by ${cost.unknownBy[k].length ? 'at least ' : ''}${c(cost.hold[k] - o.balances[k])}`
        : '';
    return `  Curator ${k.toUpperCase()} (${o.names[k]}) ${o.accounts[k]}: spends ${c(cost.total[k])}; must hold ${c(cost.hold[k])}${left}; has ${c(o.balances[k])}${short}`;
  });
  curators.push(`  Total: ${c(cost.total.a + cost.total.b)}${notCounting(cost.unknown)}`);
  const lines = CURATORS.map(
    (k) =>
      `  Curator ${k.toUpperCase()} (${o.names[k]}): writes ${c(fund.writes[k])}; with a 25% margin ${c(fund.withMargin[k])}${notCounting(fund.unknownBy[k])}`,
  );
  for (const v of fund.votes)
    lines.push(
      `  Voter ${v.by.toUpperCase()} (${v.id}): ${v.txs === 2 ? 'TEST-gate allow (sent by the voter) + first vote' : `${v.txs} tx`}, ${v.gas.toLocaleString('en-US')} gas  ${c(v.cost)}`,
    );
  return { curators, fund: lines };
}

/**
 * Before sending (PM 2026-12-10): a curator holding less than its priced must-hold is refused.
 * With unpriced steps that figure is a lower bound, and the refusal says so.
 */
export function fundingRefusal(o: {
  readonly curator: CuratorKey;
  readonly account: string;
  readonly balance: bigint;
  readonly hold: bigint;
  readonly unpriced: readonly string[];
  readonly symbol: string;
}): string | undefined {
  if (o.balance >= o.hold) return undefined;
  const least = o.unpriced.length
    ? ` at least ${coins(o.hold, o.symbol)} (that leaves out ${o.unpriced.join(', ')}, which ${o.unpriced.length === 1 ? 'has' : 'have'} no figure)`
    : ` ${coins(o.hold, o.symbol)}`;
  return `Curator ${o.curator} (${o.account}) holds ${coins(o.balance, o.symbol)} but needs${least}. Nothing was sent. (--plan shows every figure.)`;
}

/**
 * The command line's options. There is none for a count chain's pins: the counter, gate and
 * BiomapperLog always come from the SDK (countPins), or from a test calling the engine directly.
 */
export const SEED_OPTIONS = {
  deployment: { type: 'string' },
  rpc: { type: 'string' },
  content: { type: 'string', default: DEFAULT_CONTENT },
  state: { type: 'string' },
  plan: { type: 'boolean', default: false },
  'gas-reference': { type: 'string' },
  'write-gas-reference': { type: 'string' },
  'key-file-a': { type: 'string' },
  'key-file-b': { type: 'string' },
  'address-a': { type: 'string' },
  'address-b': { type: 'string' },
  'demo-keys': { type: 'boolean', default: false },
  'demo-key-dir': { type: 'string' },
  symbol: { type: 'string' },
  head: { type: 'string' },
  'count-rpc': { type: 'string' },
  'ipfs-gateway': { type: 'string', multiple: true },
  'source-repo': { type: 'string', multiple: true },
  'finality-timeout-min': { type: 'string', default: '10' },
  [LIVE_FLAG]: { type: 'boolean', default: false },
  [NO_GUARD_FLAG]: { type: 'boolean', default: false },
} as const;

const stop = (message: string, code = 2): never => {
  console.error(message);
  process.exit(code);
};

/**
 * What a test may put into a run that the command line never can: a wrapper around each curator's
 * journal and around the progress record (a test stops the process at one of their writes), and a
 * count chain's pins (tools/seed/poll/count-pins.ts: never from the command line or a pack).
 */
export interface CliHooks {
  readonly journal?: (curator: CuratorKey, journal: Journal) => Journal;
  readonly progress?: (progress: Progress) => Progress;
  readonly countPins?: CountPins;
  /** The gap between the start check's reads again (default 1.5 s). */
  readonly chainCheckGapMs?: number;
  /** How long a save still in flight is settled before the run stops (default 10 minutes). */
  readonly settleTimeoutMs?: number;
}

/** `pnpm seed:network`, with these arguments. */
export async function runCli(
  argv: readonly string[] = process.argv.slice(2),
  hooks: CliHooks = {},
): Promise<void> {
  const { values } = parseArgs({ options: SEED_OPTIONS, args: [...argv] });
  if (!values.deployment) stop('--deployment <efs-deployment.json> is required');
  const deploymentText = readFileSync(values.deployment as string, 'utf8');
  const deployment = JSON.parse(deploymentText) as Record<string, unknown> & {
    chainId: number;
    realmId: string;
    chain?: { feeSchedule?: string; baseFee?: { fixed?: string } };
    genesis?: { blockNumber?: number; blockHash?: string };
    activation?: { capabilities?: number };
    evidenceGrade?: string;
    releaseDigest?: string;
    seed?: { sampleFiles?: boolean };
  };
  // A path word with a non-ASCII character is folded as the seed is read: load the fold first.
  await (await import('@efs/sdk')).loadWordFold();
  // A sourced external step's repo is the operator's to name, never the pack's (source.ts).
  let sources: ReturnType<typeof gitSources>;
  try {
    sources = gitSources(sourceRepos(values['source-repo'] ?? []));
  } catch (e) {
    return stop(`${(e as Error).message}. Nothing was fetched or sent.`);
  }
  const seed = loadSeed(values.content, undefined, { sources });
  // What the seed takes but a reader may not open (an external file over the reader's default cap).
  for (const warning of seed.warnings) console.warn(`Warning: ${warning}`);
  const referencePath = values['gas-reference'] ?? join(values.content, 'gas-reference.json');
  const readReference = (path: string) =>
    existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as GasReference) : undefined;
  if (values['gas-reference'] && !existsSync(referencePath))
    stop(`--gas-reference ${referencePath}: no such file. Nothing was sent.`);
  let ownReference = readReference(referencePath);
  const ownRefusal = referenceRefusal({
    path: referencePath,
    reference: ownReference,
    digest: seed.digest,
    from: values['gas-reference'] ? 'given' : 'pack',
  });
  // Checked before anything is fetched. A rehearsal that re-records the reference sets a stale one
  // aside instead (it prices nothing from it), so the advice in the refusal can be followed.
  const rehearsing = Boolean(values['write-gas-reference']);
  if (ownRefusal && !rehearsing) stop(ownRefusal);
  if (ownRefusal) {
    console.log(
      `${referencePath}: measured on other content, not used; this rehearsal re-records it.`,
    );
    ownReference = undefined;
  }
  // A step the pack inherits takes its figure from the reference of the pack it comes from.
  const baseFolder = baseFolderOf(values.content);
  const baseReferencePath = baseFolder && join(baseFolder, 'gas-reference.json');
  let base = baseFolder
    ? {
        seed: loadSeed(baseFolder, undefined, { sources }),
        reference: readReference(baseReferencePath as string),
      }
    : undefined;
  const baseRefusal =
    base &&
    referenceRefusal({
      path: baseReferencePath as string,
      reference: base.reference,
      digest: base.seed.digest,
      from: 'base',
    });
  if (baseRefusal && !rehearsing) stop(baseRefusal);
  if (baseRefusal && base) {
    console.log(`${baseReferencePath}: measured on other content, not used in this rehearsal.`);
    base = { ...base, reference: undefined };
  }
  const rpcText = values.rpc ?? process.env.EFS_SEED_RPC;
  if (!rpcText) stop('--rpc URL (or the EFS_SEED_RPC variable) is required');
  let url: URL;
  try {
    url = new URL(rpcText as string);
  } catch {
    return stop('--rpc is not a URL');
  }
  if (!['http:', 'https:'].includes(url.protocol)) stop('--rpc must be http or https');
  if (url.username || url.password)
    stop('--rpc carries credentials before the host: not supported. Nothing was fetched or sent.');
  const loopback = isLoopback(url);
  const finalityMinutes = Number(values['finality-timeout-min']);
  if (!(finalityMinutes > 0)) stop('--finality-timeout-min is a number of minutes, above 0');
  const rpc = rpcTo(url.href);
  const chainId = Number(BigInt((await rpc('eth_chainId')) as string));
  if (chainId !== deployment.chainId)
    stop(
      `${shownRpc(url)} is chain ${chainId}, but the deployment document is for chain ${deployment.chainId}. Nothing was sent.`,
    );
  // The read-set guard (capability b0, FIX 1), from the chain at a verified pin (sdk-v2 3d5a39b): a
  // document that contradicts the chain is refused here, never as a step the SDK can't plan.
  const guard = await (async () => {
    const { createEfs } = await import('@efs/sdk');
    let efs: ReturnType<typeof createEfs>;
    try {
      efs = createEfs({ rpcs: [url.href], deployment: deployment as never });
    } catch (e) {
      return stop(`${(e as Error).message}. Nothing was sent.`);
    }
    const pin = (await efs.at('latest')) as GuardPin;
    return guardDecision({
      documentCapabilities: deployment.activation?.capabilities,
      pin,
      chainId,
    });
  })();
  if (guard.kind === 'refused') stop(guard.message, guard.code);
  const chain = CHAINS[chainId];
  const symbol = values.symbol ?? chain?.symbol ?? 'ETH';

  // The count chain, read-only (a Biomapper poll counted on Humanode mainnet): its id from the node.
  const countText = values['count-rpc'] ?? process.env.EFS_SEED_COUNT_RPC;
  let count: { url: URL; chainId: number } | undefined;
  if (countText) {
    let cu: URL;
    try {
      cu = new URL(countText);
    } catch {
      return stop('--count-rpc is not a URL');
    }
    if (!['http:', 'https:'].includes(cu.protocol)) stop('--count-rpc must be http or https');
    if (cu.username || cu.password)
      stop(
        '--count-rpc carries credentials before the host: not supported. Nothing was fetched or sent.',
      );
    const from = values['count-rpc'] ? '--count-rpc' : 'EFS_SEED_COUNT_RPC';
    const countRpc = rpcTo(cu.href);
    let countId: number;
    try {
      const answer = await countRpc('eth_chainId');
      if (typeof answer !== 'string' || !/^0x[0-9a-f]+$/i.test(answer))
        throw new Error(`eth_chainId answered ${JSON.stringify(answer)}`);
      countId = Number(BigInt(answer));
    } catch (e) {
      return stop(
        `${from} ${shownRpc(cu)} could not be read (${(e as Error).message}). Nothing was sent.`,
      );
    }
    const clientVersion = await countRpc('web3_clientVersion').then(
      (v) => (typeof v === 'string' ? v : undefined),
      () => undefined,
    );
    const local = countRpcRefusal({ filesLoopback: loopback, countUrl: cu, clientVersion, from });
    if (local) stop(local);
    if (countId === chainId)
      stop(`${filesChainCountRefusal(seed.steps, chainId)}. Nothing was sent.`);
    count = { url: cu, chainId: countId };
  }
  // A poll step that names its count chain refuses any other (or none), before anything is sent;
  // --plan prints the same refusal.
  const wrongCountChain = countedOnRefusal(seed.steps, chainId, count?.chainId);
  if (wrongCountChain && !values.plan) stop(`${wrongCountChain}. Nothing was sent.`);

  const state =
    values.state ??
    join(
      homedir(),
      '.config',
      'efs',
      'seed',
      `${chainId}-${deployment.realmId.slice(2, 12)}-${basename(resolve(values.content))}`,
    );
  const outsideState = (what: string, path: string) => {
    if (inside(path, state) || inside(path, `${resolve(state)}.backups`))
      stop(
        `${what} ${path} is inside the state folder ${state} or its backups: keys never go there. Nothing was sent.`,
      );
  };

  // Throwaway demo keys: test networks only, created when missing, never printed.
  const testnet = loopback || TEST_CHAIN_IDS.has(chainId);
  let keyFiles: Record<CuratorKey, string | undefined> = {
    a: values['key-file-a'],
    b: values['key-file-b'],
  };
  if (values['demo-keys']) {
    if (!testnet)
      stop(
        `--demo-keys is for test networks only, and chain ${chainId} is not one (known test networks: ${[...TEST_CHAIN_IDS].join(', ')}, or this machine). Nothing was written or sent.`,
      );
    if (
      values['key-file-a'] ||
      values['key-file-b'] ||
      process.env.EFS_SEED_KEY_A ||
      process.env.EFS_SEED_KEY_B
    )
      stop('--demo-keys uses its own two keys: leave out --key-file-a/-b and EFS_SEED_KEY_A/_B.');
    const dir = values['demo-key-dir'] ?? join(homedir(), '.config', 'efs', 'demo');
    outsideState('--demo-key-dir', dir);
    for (const k of CURATORS) outsideState('--demo-key-dir', resolve(dir, `seed-${k}.key`));
    const demo = await demoKeyFiles(resolve(dir));
    keyFiles = demo.files;
    console.log(
      `Demo keys (test networks only): ${dir}${demo.created.length ? ` (created now: ${demo.created.map((k) => `seed-${k}.key`).join(', ')})` : ''}. Keys are never printed.`,
    );
  }
  // Keys never live in the state folder (it is copied aside on every run, FIX 1).
  for (const [what, path] of [
    ['--key-file-a', keyFiles.a],
    ['--key-file-b', keyFiles.b],
  ] as const)
    if (path) outsideState(what, path);
  // Who: the keys when given (always, to send), else the addresses (plan only).
  const keys: Partial<Record<CuratorKey, `0x${string}`>> = {};
  const accounts = {} as Record<CuratorKey, string>;
  const { privateKeyToAccount } = await import('viem/accounts');
  const wantKeys =
    !values.plan || values['demo-keys'] || values['key-file-a'] || process.env.EFS_SEED_KEY_A;
  for (const k of CURATORS) {
    if (wantKeys) {
      try {
        keys[k] = readKey(k, keyFiles[k], values['demo-keys'] ? {} : process.env);
      } catch (e) {
        stop((e as Error).message);
      }
      accounts[k] = privateKeyToAccount(keys[k] as `0x${string}`).address.toLowerCase();
    } else {
      const a = values[`address-${k}`];
      if (!a || !/^0x[0-9a-fA-F]{40}$/.test(a))
        stop(`--plan without keys needs --address-${k} 0x… (whose balance to read)`);
      accounts[k] = (a as string).toLowerCase();
    }
  }
  if (accounts.a === accounts.b) stop('The two curators must be different accounts.');
  if (!loopback) {
    const pub = await publicDevAddresses();
    for (const k of CURATORS)
      if (pub.has(accounts[k]))
        stop(
          `Curator ${k} is a public anvil account (its key is printed by every anvil node): refused on ${shownRpc(url)}. Nothing was sent.`,
        );
  }

  const progressPath = join(state, 'progress.json');
  if (!values.plan) {
    const copied = backUpState(state);
    if (copied) console.log(`State copied aside (folders 700, files 600): ${copied}`);
  }
  const { reference, fromBase } = packReference({ seed, own: ownReference, base });
  if (reference && reference.measuredOn.feeSchedule !== deployment.chain?.feeSchedule)
    console.warn(
      `The gas reference was measured on a ${reference.measuredOn.feeSchedule} chain; this deployment is ${deployment.chain?.feeSchedule}.`,
    );

  // Done steps must be on this chain (FIX 4): a reset is confirmed only by the deployment's genesis
  // block hash, an RPC error is read again, and a missing receipt says the node is behind.
  const binding = { chainId, realmId: deployment.realmId, accounts };
  const { steps: done } = loadProgress(state, binding);
  // An attempted signature is not a chain witness: it may never have
  // reached the node. Leave it to journal reconciliation and expiry.
  const lastTx = Object.values(done)
    .flatMap((r) => (r.state === 'done' ? r.txs : []))
    .filter((tx) => tx.ok === true)
    .at(-1);
  const notOnChain = await chainCheck({
    rpc,
    genesis: deployment.genesis,
    lastTx: lastTx?.hash,
    progressPath,
    ...(hooks.chainCheckGapMs !== undefined ? { gapMs: hooks.chainCheckGapMs } : {}),
  });
  if (notOnChain) stop(notOnChain);

  // The node's price, or the deployment document's fixed base fee if that is higher: a need is
  // never understated. Read on every run: Humanode's fee is not constant.
  const fixed = deployment.chain?.baseFee?.fixed ? BigInt(deployment.chain.baseFee.fixed) : 0n;
  const { price, line: priceLine } = await (async () => {
    const gasPrice = BigInt((await rpc('eth_gasPrice')) as string);
    const block = (await rpc('eth_getBlockByNumber', ['latest', false])) as {
      baseFeePerGas?: string;
    };
    const baseFee = block.baseFeePerGas ? BigInt(block.baseFeePerGas) : 0n;
    return pickPrice({ gasPrice, baseFee, fixed });
  })();
  const balances = Object.fromEntries(
    await Promise.all(
      CURATORS.map(
        async (k) =>
          [k, BigInt((await rpc('eth_getBalance', [accounts[k], 'latest'])) as string)] as const,
      ),
    ),
  ) as Record<CuratorKey, bigint>;
  // THE CHAIN IS THE RECORD (FIX 7): before anything is priced, a read-only pass walks the steps as
  // far as the chain already has them, proving each is this seed's (engine.ts chainHas), and stops
  // at the first that would send. It signs and sends nothing, and writes nothing: the run proves it
  // all again. A step on chain that is not this seed's stops here, with both facts.
  const known = await (async (): Promise<Record<string, StepRecord>> => {
    // A refused topology can't run even the engine's read-only pass. For --plan show
    // the refusal in printCountCheck and price from the existing record only.
    if (values.plan && (wrongCountChain || (count && seed.steps.some((s) => s.do === 'vote'))))
      return done;
    const overlay = memoryProgress();
    for (const [id, r] of Object.entries(done)) overlay.put(id, r);
    const refuse = async () => {
      throw new Error('the read-only pass sends nothing');
    };
    const watcher = async (k: CuratorKey): Promise<CuratorSetup> => {
      const dir = join(state, `journal-${k}`);
      return {
        account: accounts[k],
        authorizer: {
          kind: 'local',
          profile: 'direct',
          account: { address: accounts[k] as `0x${string}`, signTransaction: refuse },
        },
        journal: await planJournal(dir),
        sent: () => {},
        wallet: { request: refuse },
      };
    };
    const lines: string[] = [];
    let from: string | undefined;
    try {
      from = (
        await runSeed({
          rpcUrl: url.href,
          deployment,
          seed,
          curators: { a: await watcher('a'), b: await watcher('b') },
          progress: overlay,
          readOnly: true,
          log: (l) => lines.push(l),
          finalityTimeoutMs: finalityMinutes * 60_000,
          ...(values['ipfs-gateway'] ? { ipfsGateways: values['ipfs-gateway'] } : {}),
          sources,
          ...(count ? { countChain: { rpcUrl: count.url.href, chainId: count.chainId } } : {}),
          ...(hooks.countPins ? { countPins: hooks.countPins } : {}),
        })
      ).sendsFrom;
    } catch (e) {
      if (e instanceof SeedStop) stop(`Stopped before sending anything: ${e.message}`, 1);
      throw e;
    }
    const proven = lines.filter((l) => /already on chain|settl/.test(l));
    if (proven.length) {
      console.log('Read from the chain first (nothing sent):');
      for (const l of proven) console.log(`  ${l}`);
    }
    console.log(
      from
        ? `To send: from step ${from} on (${seed.steps.length - seed.steps.findIndex((x) => x.id === from)} of ${seed.steps.length} steps).`
        : `Nothing to send: the chain has every step of this seed.`,
    );
    return overlay.all();
  })();
  const cost = costPlan(seed, known, reference, price);

  const printPlan = () => {
    console.log(
      `Seed: ${values.content} (${seed.steps.length} steps; curators "${seed.names.a}" and "${seed.names.b}")`,
    );
    console.log(`Network: chain ${chainId} at ${shownRpc(url)}; price ${priceLine}`);
    console.log(
      `Gas: ${
        !reference
          ? 'no gas reference: run a rehearsal on a local chain with --write-gas-reference first'
          : [
              ownReference ? `measured in a rehearsal (${referencePath})` : undefined,
              fromBase.length
                ? `${fromBase.length} inherited step${fromBase.length === 1 ? '' : 's'} from ${baseReferencePath}`
                : undefined,
            ]
              .filter(Boolean)
              .join('; ')
      }`,
    );
    console.log('');
    for (const r of cost.rows) {
      const fig =
        r.gas === undefined
          ? r.state === 'saved'
            ? ''
            : 'no figure'
          : `${r.gas.toLocaleString('en-US')} gas  ${coins(r.cost ?? 0n, symbol)}`;
      console.log(
        `  ${r.state.padEnd(8)} ${r.by.toUpperCase()}  ${`${r.do} ${r.id}`.padEnd(34)} ${r.parts ? `${r.parts} tx  ` : ''}${fig}`,
      );
    }
    const summary = summaryLines({
      names: seed.names,
      accounts,
      balances,
      cost,
      fund: fundingTable(seed, reference, price),
      symbol,
    });
    console.log('');
    for (const line of summary.curators) console.log(line);
    console.log('');
    console.log(
      'To fund (the whole pack, saved steps included; the poll contracts are deployed apart and are not in it):',
    );
    for (const line of summary.fund) console.log(line);
  };

  // The count chain, checked as the poll step will check it (the same functions), before anything
  // is sent.
  const printCountCheck = async () => {
    if (wrongCountChain) {
      console.log('');
      console.log(`REFUSED: ${wrongCountChain}. No step would be sent.`);
    }
    if (!count) return;
    const counted = seed.steps.filter((s) => s.do === 'poll');
    console.log('');
    console.log(
      `Polls counted on chain ${count.chainId} (read-only, ${shownRpc(count.url)}): ${counted.map((s) => s.id).join(', ') || 'none in this seed'}`,
    );
    const votes = seed.steps.filter((s) => s.do === 'vote').map((s) => s.id);
    if (votes.length)
      console.log(
        `  REFUSED: vote steps (${votes.join(', ')}): nothing is sent to the count chain, so no step would be sent`,
      );
    if (counted.length === 0) return;
    const pins = hooks.countPins ?? (await countPins(count.chainId));
    const crpc = rpcTo(count.url.href);
    const check = pins ? await checkCountPins(crpc, pins).catch((e: Error) => e) : undefined;
    if (pins && check && !(check instanceof Error))
      for (const line of describePinCheck(pins, check)) console.log(`  ${line}`);
    let g: Awaited<ReturnType<typeof readCountGeneration>> | undefined;
    if (pins && check && !(check instanceof Error) && check.ok) {
      const { createEfs } = await import('@efs/sdk');
      const bio = await import('@efs/sdk/integrations/biomapper');
      g = await readCountGeneration(
        createEfs({ rpcs: [url.href], deployment: deployment as never }),
        bio.createCountReader({ chainId: count.chainId, rpcs: [count.url.href] }),
        check.at,
      ).catch((e: Error) => ({ ok: false as const, why: `it couldn't be read (${e.message})` }));
      if (g.ok)
        console.log(
          `  Generation ${g.generation} (read at the count chain's finalized block ${g.block}) from the log ${g.log}: the poll's scope is ${g.scope}. The poll step reads it again, at the finalized block then, when it runs, and logs it before it sends.`,
        );
    }
    for (const step of counted) {
      const refusal =
        countedPollRefusal(step, count.chainId, pins) ??
        (check instanceof Error
          ? `step ${step.id}: couldn't read the pinned contracts on chain ${count.chainId} at --count-rpc (${check.message})`
          : undefined) ??
        (pins && check && !(check instanceof Error)
          ? pinCheckRefusal(step, pins, check)
          : undefined) ??
        (pins && g ? generationRefusal(step, pins, g) : undefined);
      console.log(
        refusal
          ? `  REFUSED: ${refusal}. The poll step will stop there, and send nothing.`
          : `  ${step.id}: the pins hold and the generation was read: the poll step can write its poll file.`,
      );
    }
  };

  if (values.plan) {
    printPlan();
    await printCountCheck();
    console.log('\nPlan only: nothing was sent.');
    return;
  }

  if (!loopback && !values[LIVE_FLAG])
    stop(
      `${shownRpc(url)} is not this machine: sending would write to a live network. Nothing was sent. Rehearse on a local chain first; --plan shows the cost; to send for real, pass --${LIVE_FLAG}.`,
    );
  console.log(`Funding check at ${priceLine}.`);
  for (const k of CURATORS) {
    const refused = fundingRefusal({
      curator: k,
      account: accounts[k],
      balance: balances[k],
      hold: cost.hold[k],
      unpriced: cost.unknownBy[k],
      symbol,
    });
    if (refused) stop(`${refused} (Priced at ${priceLine}.)`);
  }

  printPlan();
  await printCountCheck();
  console.log(`\nSending. State: ${state}`);
  const { fileJournal } = await import('@efs/sdk/node');
  const wrapJournal = (k: CuratorKey, j: Journal) => (hooks.journal ? hooks.journal(k, j) : j);
  const wrapProgress = (p: Progress) => (hooks.progress ? hooks.progress(p) : p);
  const { keccak256 } = await import('viem');
  const progress = wrapProgress(fileProgress(state, binding));
  const curators = Object.fromEntries(
    CURATORS.map((k) => {
      const acct = privateKeyToAccount(keys[k] as `0x${string}`);
      const listeners: ((tx: { hash: string; gasLimit: bigint }) => void)[] = [];
      const setup: CuratorSetup = {
        account: accounts[k],
        authorizer: {
          kind: 'local',
          profile: 'direct',
          account: {
            address: acct.address,
            async signTransaction(tx) {
              const signed = await acct.signTransaction(tx);
              const hash = keccak256(signed);
              for (const l of listeners) l({ hash, gasLimit: tx.gas });
              return signed;
            },
          },
        },
        journal: wrapJournal(k, fileJournal(join(state, `journal-${k}`))),
        sent: (l) => listeners.push(l),
        wallet: localWallet(rpc, acct as never, chainId),
      };
      return [k, setup];
    }),
  ) as Record<CuratorKey, CuratorSetup>;

  let result: Awaited<ReturnType<typeof runSeed>>;
  try {
    result = await runSeed({
      rpcUrl: url.href,
      deployment,
      seed,
      curators,
      progress,
      log: (l) => console.log(l),
      localChain: loopback,
      finalityTimeoutMs: finalityMinutes * 60_000,
      ...(values['ipfs-gateway'] ? { ipfsGateways: values['ipfs-gateway'] } : {}),
      sources,
      ...(hooks.settleTimeoutMs !== undefined ? { settleTimeoutMs: hooks.settleTimeoutMs } : {}),
      ...(count ? { countChain: { rpcUrl: count.url.href, chainId: count.chainId } } : {}),
      ...(hooks.countPins ? { countPins: hooks.countPins } : {}),
    });
  } catch (e) {
    if (e instanceof SeedStop) stop(`Stopped: ${e.message}`, 1);
    throw e;
  }

  const preset = chain ? PRESETS[chain.network as keyof typeof PRESETS] : undefined;
  const head =
    values.head ?? (preset && 'shortName' in preset ? preset.shortName : String(chainId));
  const { link } = await import('@efs/sdk');
  console.log('\nSeeded. Open on a site for this network (append to its address):');
  for (const s of seed.steps) {
    const o = result.outputs.get(s.id);
    if (o?.kind === 'folder')
      console.log(
        `  ${s.id}: #${head}/${
          o.ref.kind === 'root'
            ? ''
            : o.ref.kind === 'path'
              ? link({ kind: 'place', place: { kind: 'path', words: o.ref.words } })
              : link({ kind: 'object', subject: o.ref.directory as never })
        }`,
      );
  }

  if (values['write-gas-reference']) {
    const all = progress.all();
    const incomplete = seed.steps.filter((s) => {
      const r = all[s.id];
      return !(r?.state === 'done' && r.measured && r.txs.every((t) => t.gasUsed));
    });
    if (incomplete.length)
      stop(
        `Not writing a gas reference: ${incomplete.map((s) => s.id).join(', ')} were not measured in this run (already saved, or settled after a restart). Rehearse from a fresh chain and state.`,
        1,
      );
    const ref: GasReference = {
      schema: GAS_SCHEMA,
      content: seed.digest,
      measuredOn: {
        chainId,
        ...(deployment.chain?.feeSchedule ? { feeSchedule: deployment.chain.feeSchedule } : {}),
        ...(deployment.evidenceGrade ? { deployment: deployment.evidenceGrade } : {}),
        ...(deployment.releaseDigest ? { releaseDigest: deployment.releaseDigest } : {}),
        ...(deployment.seed ? { sampleFiles: deployment.seed.sampleFiles !== false } : {}),
      },
      steps: Object.fromEntries(
        seed.steps.map((s) => {
          const r = all[s.id] as Extract<StepRecord, { state: 'done' }>;
          return [
            s.id,
            {
              by: s.by,
              parts: r.parts,
              txs: r.txs.map((t) => ({ gasUsed: t.gasUsed as string, gasLimit: t.gasLimit })),
            },
          ];
        }),
      ),
    };
    writeFileSync(values['write-gas-reference'], `${JSON.stringify(ref, null, 2)}\n`);
    console.log(`Gas reference written: ${values['write-gas-reference']}`);
  }
  void PROGRESS_SCHEMA;
}

if (import.meta.main) {
  runCli().catch((error: unknown) => {
    console.error(error instanceof Error ? (error.stack ?? error.message) : error);
    process.exit(1);
  });
}
