// A vote's claim in this browser (docs/design/writes.md, "A vote in flight"). Written BEFORE the
// wallet is asked to send a vote, so a second click, in this tab after a reload or in another tab
// of the same site, finds it and asks nothing: a vote whose wallet request is still open would
// otherwise be offered again, and both could be paid for.
//
// The one authority is an IndexedDB store on this origin (claim-db.ts): one record per key,
// `<count chainId>:<counter>:<poll id>:<voter>` (lowercase), so another account, poll or counter
// is never locked by it, and an unreadable record never touches another. Each record is the JSON
// of one entry: a format version, the attempt's id, asked or sent, the hash once the wallet answered
// one, the choice (or retract), the block read-back must reach, and when. The key holds the voter's
// address until the claim is cleared.
//
// Every take, mark and clear is ONE readwrite transaction that reads the record and writes only if
// it still is what the change expects, and its answer counts only once the transaction has
// completed (claim-db.ts writeIf). Only a take's `taken` may let a vote be sent. A take and a mark
// ask for strict durability: a claim reported taken must outlast a crash before the wallet answers.
// The transaction is finished before the wallet is asked; none is held open across a prompt.
//
// What a page SHOWS comes from a copy of the store in memory, read again when another tab says it
// changed something (a BroadcastChannel message that carries nothing: the store is read again), when
// the page comes back into view, on Check again, and after this tab's own writes. A missed message
// only leaves a tab showing a lock that has gone, or lets a press reach a take that answers `held`.
// Until the copy is first read, voting is locked; a store that can't be opened (no IndexedDB,
// refused, blocked by an older tab, or no answer in time) sends nothing, said plainly, and is read
// again by itself until it can be (CLAIM_RETRY_FIRST_MS).
//
// Each attempt carries its own id, and marking or clearing is conditional on the record still
// holding that id (a recovery: that attempt exactly as shown): a late answer from an abandoned
// wallet prompt never changes a newer claim (another tab's, or one made after the person's
// recovery).
//
// Cleared only by: the wallet's explicit answer that nothing was sent (NOT_SENT) or that it was
// mined and changed nothing (REVERTED); reconciliation (the vote read back by the existing read-back
// at or past the entry's block, which is after the page last saw the account's vote differ:
// poll-model.ts reflectsVote, never a matching tally or an equal earlier choice); or the person's
// deliberate recovery, after a warning. Never by a timer, and never silently retried. A value this
// page can't parse counts as a claim (fail closed) until that recovery.
//
// The guard covers this site's shared browser storage only: the tabs of one browser profile on one
// origin. Not separate private sessions opened independently (a Safari private tab), other
// profiles, other origins (another gateway or address), a cleared store, or another device. Never
// on a shared gateway origin (whose storage other sites share): there is no store, so no vote can
// be sent (poll.ts).
//
// No decision that can cause a send reads localStorage or sessionStorage across tabs: under a Web
// Lock, Firefox and WebKit hand the next tab a read that misses the last tab's write
// (tests/e2e/locks-storage.spec.ts). The claim's old localStorage key is removed once, unread.

import {
  type Change,
  CLAIM_DB,
  openClaimDb,
  readAllClaims,
  type Unavailable,
  type WriteResult,
  writeIf,
} from './claim-db.ts';

/** The claim's old localStorage key: removed once when the store is made, never read. */
const OLD_KEY = 'efs-vote-claim';
const VERSION = 1;

/**
 * A store that could not be used (refused, blocked, no answer in time, a read that never ended) is
 * read again by itself, first after CLAIM_RETRY_FIRST_MS, each wait twice the last, never longer
 * than CLAIM_RETRY_MOST_MS, for as long as it stays unusable (issue 138: a slow open in WebKit left
 * voting locked until Check again or a return to the tab). A read never decides a send, and voting
 * stays locked until one completes. One second first: a slow open has usually landed by then. At
 * most thirty seconds: a browser that refuses storage for good is asked twice a minute, not in a
 * tight loop. Not when there is no IndexedDB at all (`missing`): that never changes in a page.
 */
export const CLAIM_RETRY_FIRST_MS = 1000;
export const CLAIM_RETRY_MOST_MS = 30_000;

export interface VoteClaim {
  readonly v: typeof VERSION;
  /** This attempt's id: marks and clears apply only while the entry still holds it. */
  readonly id: string;
  /** When the wallet was about to be asked (ms since the epoch, this device's clock). */
  readonly at: number;
  readonly status: 'asked' | 'sent';
  /** The vote's transaction, once the wallet answered one. */
  readonly hash?: string;
  readonly choice: number | 'retract';
  /**
   * The first block read-back may count (decimal): after the last read in which the page saw the
   * account's vote still differ from `choice`. Evidence older than this proves nothing.
   */
  readonly floor: string;
  /**
   * The counted record this attempt took over, if it took over one, exactly as it was stored: the
   * newest thing this browser knew of the voter's vote. Kept by marks. When the attempt comes to
   * nothing (the wallet's NOT_SENT or REVERTED, a take abandoned before the wallet, or the person's
   * "Allow another vote") it is written back unchanged instead of deleting (cleared), so the browser
   * never forgets it and no field states a vote that never happened. Settling this attempt writes its
   * own fields, counted at the larger of this record's block and its own.
   */
  readonly after?: CountedClaim;
}

/**
 * A vote this browser saw counted (the settlement record, PM 2026-12-13): the attempt's record
 * after its read-back, with `counted`, a COUNT-chain block at which the vote is included (the
 * read-back's own basis; never the floor, never a head estimate). It locks nothing; a take must rest
 * on a read at or past that block (claimStore take). A build before it reads it as unreadable
 * (parseClaim there knows only asked and sent): it fails closed.
 */
export interface CountedClaim extends Omit<VoteClaim, 'status' | 'after'> {
  readonly status: 'counted';
  /** The count-chain block (decimal) at which this browser saw the vote included. */
  readonly counted: string;
}

/** Any record this build reads. */
export type StoredClaim = VoteClaim | CountedClaim;

export type ClaimState =
  | { readonly kind: 'none' }
  | { readonly kind: 'held'; readonly claim: VoteClaim }
  /** A vote seen counted: locks nothing; a take needs a read at or past its block. */
  | { readonly kind: 'counted'; readonly claim: CountedClaim }
  /**
   * Something is stored for it that this page can't read: a claim. `raw` is the record as read:
   * two unreadable values are the same only when it is identical.
   */
  | { readonly kind: 'unreadable'; readonly raw: string }
  /**
   * Not known: the store not read yet (`loading`), or it can't be used. Voting stays locked; a take
   * says why.
   */
  | { readonly kind: 'unknown'; readonly why: 'loading' | Unavailable };

export type { Unavailable } from './claim-db.ts';

/**
 * A take's answer. Only `taken` may send. `held`: a claim is there already (or unreadable).
 * `behind`: this browser saw a vote counted at a block above the read the take rests on (or the
 * read has no count basis): the person's node hasn't caught up; check again. `failed`: the
 * transaction aborted or erred (nothing was taken). `missing`, `blocked`, `timeout`: the store
 * couldn't be opened (no IndexedDB; an older tab holds it; no answer in time).
 */
export type TakeResult = 'taken' | 'held' | 'behind' | 'failed' | Exclude<Unavailable, 'failed'>;

/** What the person was shown of an attempt: its id, its status, and its hash if it had one. */
export interface Observed {
  readonly id: string;
  readonly status: StoredClaim['status'];
  readonly hash: string | undefined;
  /** A counted record's block, as shown. */
  readonly counted?: string | undefined;
}

/**
 * The entry the person saw when they opened the recovery: its key, and the attempt as shown (id,
 * status, hash), or (id null) the exact stored value this page couldn't read. Only that entry, as
 * it was shown, may be cleared at confirm.
 */
export type SeenClaim =
  | ({ readonly key: string } & Observed)
  | { readonly key: string; readonly id: null; readonly raw: string };

/**
 * Which entry a conditional clear may remove: an attempt id (the automatic clear: the wallet's
 * NOT_SENT or REVERTED, or a take abandoned before the wallet), an attempt exactly as the person was shown it (the recovery: a
 * hash or status added since is a change), or an exact unreadable value.
 */
export type ClearTarget = string | Observed | { readonly raw: string };

/** What the person is shown for `key`, as the recovery remembers it; undefined: nothing held. */
export function seenClaim(key: string, state: ClaimState): SeenClaim | undefined {
  if (state.kind === 'held')
    return { key, id: state.claim.id, status: state.claim.status, hash: state.claim.hash };
  if (state.kind === 'counted')
    return {
      key,
      id: state.claim.id,
      status: 'counted',
      hash: state.claim.hash,
      counted: state.claim.counted,
    };
  return state.kind === 'unreadable' ? { key, id: null, raw: state.raw } : undefined;
}

/** The clear that removes exactly the entry seen, as it was seen. */
export const seenTarget = (seen: SeenClaim): ClearTarget =>
  seen.id === null
    ? { raw: seen.raw }
    : { id: seen.id, status: seen.status, hash: seen.hash, counted: seen.counted };

/** Whether `state` is the entry `target` names: that attempt (as shown), or that exact value. */
function isTarget(target: ClearTarget, state: ClaimState): boolean {
  if (typeof target === 'string') return state.kind === 'held' && state.claim.id === target;
  if ('raw' in target) return state.kind === 'unreadable' && state.raw === target.raw;
  if (state.kind === 'counted')
    return (
      state.claim.id === target.id &&
      target.status === 'counted' &&
      state.claim.hash === target.hash &&
      state.claim.counted === target.counted
    );
  return (
    state.kind === 'held' &&
    state.claim.id === target.id &&
    state.claim.status === target.status &&
    state.claim.hash === target.hash
  );
}

/**
 * Whether `state` (read at confirm) is still the entry the person saw: the same attempt with the
 * same status and hash (the wallet's hash arriving since is a change: it may have been broadcast),
 * or the same unreadable value, byte for byte. Another tab's newer claim, or one resolved
 * meanwhile, is not.
 */
export function stillSeen(seen: SeenClaim, key: string, state: ClaimState): boolean {
  return key === seen.key && isTarget(seenTarget(seen), state);
}

/**
 * Whether this tab's own attempt in memory (`ours`, its attempt id) and what is stored disagree: a
 * different attempt stored, or an unreadable value. The recovery is not offered then: it would
 * clear a stored entry while this tab, still holding its own attempt, offers no vote.
 */
/**
 * Whether this tab's own attempt in memory no longer follows the stored record: it is not waiting on
 * the wallet any more, and its claim is gone (nothing stored: refused, or allowed again, in another
 * tab) or a vote is now recorded as counted there (read back in another tab, or a counted record put
 * back). Memory follows the store: a counted record drops the attempt; a gone one drops it once a
 * read at or past its block shows it overtaken (poll.ts #reconcile). Another attempt stored and still
 * held is not this: that is the mismatch (claimMismatch).
 */
export function memoryForgotten(
  ours: { readonly claim?: string | undefined; readonly sending?: boolean | undefined },
  state: ClaimState,
): boolean {
  return (
    ours.claim !== undefined &&
    ours.sending !== true &&
    (state.kind === 'none' || state.kind === 'counted')
  );
}

export function claimMismatch(ours: string | undefined, state: ClaimState): boolean {
  if (ours === undefined) return false;
  return state.kind === 'unreadable' || (state.kind === 'held' && state.claim.id !== ours);
}

/**
 * Why a deliberate recovery's clear didn't happen, from the entry as it stands after it: `failed`
 * when it is still exactly the one the person confirmed (the store refused: they are told, and may
 * try again; the vote stays locked meanwhile), else `changed` (another tab resolved it or claimed a
 * newer one: the new state is shown, nothing said).
 */
export function refusedClear(
  seen: SeenClaim | undefined,
  key: string | undefined,
  after: ClaimState,
): 'failed' | 'changed' {
  return seen !== undefined && key !== undefined && stillSeen(seen, key, after)
    ? 'failed'
    : 'changed';
}

/**
 * Whether a claim is shown for `key` (the early look before any network switch). No store at all
 * (a shared gateway) or a store not read yet is not a claim: the take that follows decides.
 */
export function claimedAlready(store: ClaimStore | undefined, key: string): boolean {
  if (store === undefined) return false;
  const kind = store.read(key).kind;
  return kind === 'held' || kind === 'unreadable';
}

/**
 * Whether the count chain's head is below the last block the page had seen before the vote was
 * asked (one before the claim's floor): the chain went back, which only a reset does. Proof only
 * on a network the site's config marks as a test network (poll.ts); never a reason to clear.
 */
export function chainWentBack(claim: Pick<VoteClaim, 'floor'>, head: bigint): boolean {
  return head < BigInt(claim.floor) - 1n;
}

/**
 * Whether the count chain's head is below the block at which this browser saw the vote counted:
 * only a reset does that (poll.ts treats it as a claim above the head on a test network: said, and
 * the person's recovery deletes it). Never a reason to clear by itself.
 */
export const countedAboveHead = (claim: CountedClaim, head: bigint): boolean =>
  head < BigInt(claim.counted);

export function claimKey(chainId: number, counter: string, pollId: string, voter: string): string {
  return `${chainId}:${counter.toLowerCase()}:${pollId.toLowerCase()}:${voter.toLowerCase()}`;
}

/** A fresh attempt id (random, from the platform's generator: available on any origin). */
export function attemptId(fill: (bytes: Uint8Array<ArrayBuffer>) => unknown): string {
  const bytes = new Uint8Array(12);
  fill(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function parseClaim(value: unknown): StoredClaim | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const c = value as Record<string, unknown>;
  const choiceOk =
    c.choice === 'retract' ||
    (typeof c.choice === 'number' && Number.isInteger(c.choice) && c.choice >= 0);
  if (
    c.v !== VERSION ||
    typeof c.id !== 'string' ||
    c.id === '' ||
    typeof c.at !== 'number' ||
    (c.status !== 'asked' && c.status !== 'sent' && c.status !== 'counted') ||
    (c.status === 'counted'
      ? typeof c.counted !== 'string' || !/^\d+$/.test(c.counted)
      : c.counted !== undefined) ||
    // `after` only on asked or sent, and only a readable counted record (this same parser).
    (c.after !== undefined &&
      (c.status === 'counted' || parseClaim(c.after)?.status !== 'counted')) ||
    (c.hash !== undefined && typeof c.hash !== 'string') ||
    !choiceOk ||
    typeof c.floor !== 'string' ||
    !/^\d+$/.test(c.floor)
  )
    return undefined;
  const base = {
    v: VERSION,
    id: c.id,
    at: c.at,
    ...(typeof c.hash === 'string' ? { hash: c.hash } : {}),
    choice: c.choice as number | 'retract',
    floor: c.floor,
  } as const;
  // A counted record is kept as it was read (its own key order, anything else it holds), so a record
  // taken over and written back is the same bytes (cleared).
  if (c.status === 'counted') return c as unknown as CountedClaim;
  return {
    ...base,
    status: c.status,
    ...(c.after !== undefined ? { after: parseClaim(c.after) as CountedClaim } : {}),
  };
}

/** One stored record (undefined: none), as a claim state. */
export function entryState(raw: string | undefined): ClaimState {
  if (raw === undefined) return { kind: 'none' };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return { kind: 'unreadable', raw };
  }
  const claim = parseClaim(value);
  if (!claim) return { kind: 'unreadable', raw };
  return claim.status === 'counted' ? { kind: 'counted', claim } : { kind: 'held', claim };
}

/** The record stored for a claim. */
export const entryRaw = (claim: StoredClaim): string => JSON.stringify(claim);

/**
 * Whether a take resting on a read at count block `basis` may take over `state` (in the take's own
 * transaction): nothing there, or a vote seen counted at a block the read has reached. `held` (a
 * claim, or an unreadable record) and `behind` (counted above the read, or no basis) refuse.
 */
export function mayTake(state: ClaimState, basis: bigint | undefined): 'take' | 'held' | 'behind' {
  if (state.kind === 'none') return 'take';
  if (state.kind !== 'counted') return 'held';
  return basis !== undefined && BigInt(state.claim.counted) <= basis ? 'take' : 'behind';
}

/**
 * What settling attempt `id` at count block `block` writes over `state`, or undefined: only the
 * record still holding that attempt becomes counted at `block`; that attempt's counted record keeps
 * the larger block; any other record is left alone.
 */
export function settled(state: ClaimState, id: string, block: bigint): CountedClaim | undefined {
  if (state.kind === 'held' && state.claim.id === id) {
    const { after, ...claim } = state.claim;
    const at = after !== undefined && BigInt(after.counted) > block ? BigInt(after.counted) : block;
    return { ...claim, status: 'counted', counted: at.toString() };
  }
  if (state.kind === 'counted' && state.claim.id === id && BigInt(state.claim.counted) < block)
    return { ...state.claim, counted: block.toString() };
  return undefined;
}

/**
 * Whether marking attempt `id` with `next` may replace `state`: only while the record holds that
 * attempt, and a hash is written once (Codex 2026-12-13): a late mark never replaces a stored hash
 * with another or with none. The same hash again is allowed.
 */
export function mayMark(state: ClaimState, id: string, next: VoteClaim): boolean {
  if (state.kind !== 'held' || state.claim.id !== id) return false;
  return state.claim.hash === undefined || next.hash === state.claim.hash;
}

/** What a take writes over `state`: the claim, carrying the counted record it replaces, whole. */
export function takenOver(state: ClaimState, claim: VoteClaim): VoteClaim {
  const { after: _, ...rest } = claim;
  return state.kind === 'counted' ? { ...rest, after: state.claim } : rest;
}

/** What a mark writes over `state` (mayMark passed): `next`, with the stored `after` kept as it is. */
export function marked(state: ClaimState, next: VoteClaim): VoteClaim {
  const { after: _, ...rest } = next;
  const after = state.kind === 'held' ? state.claim.after : undefined;
  return after === undefined ? rest : { ...rest, after };
}

/**
 * What a clear of `target` writes over `state`, or undefined (refused: not that entry). An attempt
 * that took over a counted record puts that record back, exactly as it was, whoever clears it: its
 * own automatic clear (the wallet's NOT_SENT or REVERTED, a take abandoned before the wallet) or the
 * person's "Allow another vote" (PM 2026-12-13, replacing rider e for this case). Deleted outright:
 * an attempt with nothing behind it, a counted record itself (the test-network reset recovery), and
 * an unreadable record.
 */
export function cleared(
  target: ClearTarget,
  state: ClaimState,
): { readonly next: string | undefined } | undefined {
  if (!isTarget(target, state)) return undefined;
  if (state.kind === 'held' && state.claim.after !== undefined)
    return { next: entryRaw(state.claim.after) };
  return { next: undefined };
}

/**
 * What the store holds, as the claims need it: every record (one readonly transaction), and one
 * conditional write (one readwrite transaction). claim-db.ts gives the browser's; tests give one in
 * memory.
 */
export interface ClaimBackend {
  readAll(): Promise<ReadonlyMap<string, string> | Unavailable>;
  writeIf(
    key: string,
    change: Change,
    durability: 'strict' | 'default',
  ): Promise<WriteResult | Unavailable>;
}

/** Tells this origin's other tabs the claims changed (nothing else), and hears them say so. */
export interface ClaimSignal {
  post(): void;
  listen(heard: () => void): void;
}

/** What was shown for a key just before the copy changed. */
export type ClaimsBefore = (key: string) => ClaimState;

export interface ClaimStore {
  /** What this page shows for `key`: from the copy in memory. Never decides a send. */
  read(key: string): ClaimState;
  /** Reads the store again into the copy (another tab's change, a return, Check again). */
  refresh(): Promise<void>;
  /**
   * Takes the claim before the wallet is asked, in one transaction: `taken` only once it has
   * completed with this attempt's record written. `basis` is the COUNT-chain block of the fresh
   * read the send just judged (undefined: it had none); a vote seen counted above it refuses
   * (`behind`). Only `taken` may send.
   */
  take(key: string, claim: VoteClaim, basis: bigint | undefined): Promise<TakeResult>;
  /**
   * Replaces the claim only while it still holds attempt `id`, and never changes a hash already
   * stored (mayMark); true once that has completed. A refused hash change is logged.
   */
  mark(key: string, id: string, next: VoteClaim): Promise<boolean>;
  /**
   * The vote read back as counted at count block `block`: attempt `id`'s record becomes counted
   * there, in one transaction (settled); true once that has completed.
   */
  settle(key: string, id: string, block: bigint): Promise<boolean>;
  /**
   * Removes the claim only while it is still `target`: attempt id `target`, that attempt exactly
   * as shown, or (`{ raw }`, the person's recovery of a value that can't be read) that exact
   * record. An attempt that took over a counted record puts that record back instead (cleared).
   * True once that has completed.
   */
  clear(key: string, target: ClearTarget): Promise<boolean>;
  /**
   * Calls `changed` whenever the copy is read again (after this tab's own write: `mine`; another
   * tab's message, a return, Check again, the store's own retry), with what it showed before,
   * until `signal` aborts. `recovered`: the store read itself (its retry, or another tab's message)
   * and is usable again after it couldn't be used (not after `loading`); nothing else has read the
   * poll since, so the listener reads it (issue 138). A refresh asked from outside (Check again, a
   * return) is never `recovered`: whoever asked reads the poll itself.
   */
  subscribe(
    changed: (before: ClaimsBefore, mine: boolean, recovered: boolean) => void,
    signal: AbortSignal,
  ): void;
}

/** The claims over `backend`, with `signal` between tabs. */
export function claimStore(backend: ClaimBackend, signal: ClaimSignal | undefined): ClaimStore {
  let copy: ReadonlyMap<string, string> | 'loading' | Unavailable = 'loading';
  let started = false;
  /** Which read is the latest begun: an older one finishing later is dropped. */
  let reads = 0;
  const listeners = new Set<(before: ClaimsBefore, mine: boolean, recovered: boolean) => void>();
  const stateIn = (c: typeof copy, key: string): ClaimState =>
    typeof c === 'string' ? { kind: 'unknown', why: c } : entryState(c.get(key));
  /** The next read by itself while the store can't be used (CLAIM_RETRY_FIRST_MS), and its wait. */
  let retry: ReturnType<typeof setTimeout> | undefined;
  let wait = CLAIM_RETRY_FIRST_MS;
  /** `byItself`: the store's own read (its retry, another tab's message), not one asked from outside. */
  const refresh = async (mine = false, byItself = false): Promise<void> => {
    started = true;
    // Any read replaces the one waiting (Check again, a return, another tab's message).
    clearTimeout(retry);
    retry = undefined;
    const read = ++reads;
    const got = await backend.readAll();
    if (read !== reads) return;
    const before = copy;
    copy = got;
    if (typeof got === 'string' && got !== 'missing') {
      retry = setTimeout(() => void refresh(false, true), wait);
      wait = Math.min(wait * 2, CLAIM_RETRY_MOST_MS);
    } else wait = CLAIM_RETRY_FIRST_MS;
    const recovered =
      byItself && typeof before === 'string' && before !== 'loading' && typeof got !== 'string';
    for (const l of [...listeners]) l((key) => stateIn(before, key), mine, recovered);
  };
  signal?.listen(() => void refresh(false, true));
  /** After this tab's write: the copy read again (told as this tab's own), and the others told. */
  const wrote = async (): Promise<void> => {
    signal?.post();
    await refresh(true);
  };
  /** One conditional write: `decide` gets the record as the transaction read it. */
  const write = async (
    key: string,
    decide: (state: ClaimState) => { readonly next: string | undefined } | undefined,
    durability: 'strict' | 'default',
  ): Promise<WriteResult | Unavailable> => {
    const r = await backend.writeIf(key, (raw) => decide(entryState(raw)), durability);
    if (r === 'done') await wrote();
    else if (r !== 'refused') console.error(`efs-vote-claim: the store refused the write (${r})`);
    // Refused: the record isn't what this tab showed: the copy is read again.
    if (r === 'refused') await refresh();
    return r;
  };
  return {
    read(key) {
      if (!started) void refresh();
      return stateIn(copy, key);
    },
    refresh: () => refresh(),
    async take(key, claim, basis) {
      // Why it was refused, as the transaction read it.
      let refused: 'held' | 'behind' = 'held';
      const r = await write(
        key,
        (s) => {
          const may = mayTake(s, basis);
          if (may === 'take') return { next: entryRaw(takenOver(s, claim)) };
          refused = may;
          return undefined;
        },
        'strict',
      );
      return r === 'done' ? 'taken' : r === 'refused' ? refused : r;
    },
    async mark(key, id, next) {
      let hashChange = false;
      const r = await write(
        key,
        (s) => {
          if (mayMark(s, id, next)) return { next: entryRaw(marked(s, next)) };
          hashChange = s.kind === 'held' && s.claim.id === id;
          return undefined;
        },
        'strict',
      );
      if (hashChange)
        console.error(`efs-vote-claim: attempt ${id} already has its hash; a late mark is refused`);
      return r === 'done';
    },
    async settle(key, id, block) {
      const r = await write(
        key,
        (s) => {
          const next = settled(s, id, block);
          return next ? { next: entryRaw(next) } : undefined;
        },
        'strict',
      );
      return r === 'done';
    },
    async clear(key, target) {
      return (await write(key, (s) => cleared(target, s), 'default')) === 'done';
    },
    subscribe(changed, until) {
      listeners.add(changed);
      until.addEventListener('abort', () => listeners.delete(changed), { once: true });
    },
  };
}

/** The browser's IndexedDB as a backend: opened lazily, and opened again after a failure. */
export function idbBackend(factory: IDBFactory | undefined): ClaimBackend {
  let db: Promise<IDBDatabase | Unavailable> | undefined;
  /** Drops `handle` (only if it is still the current one): the next use opens again. */
  const drop = (handle: Promise<IDBDatabase | Unavailable> | undefined) => {
    if (handle !== undefined && db === handle) db = undefined;
  };
  const open = async (): Promise<{
    readonly got: IDBDatabase | Unavailable;
    readonly handle: Promise<IDBDatabase | Unavailable>;
  }> => {
    if (db === undefined) {
      const opening: Promise<IDBDatabase | Unavailable> = openClaimDb(factory, {
        // Closed by a new version, or by the browser itself: never reused dead.
        onClosed: () => drop(opening),
      });
      db = opening;
    }
    const handle = db;
    const got = await handle;
    // Not opened: the next use tries again (nothing was taken meanwhile).
    if (typeof got === 'string') drop(handle);
    return { got, handle };
  };
  return {
    async readAll() {
      const { got, handle } = await open();
      if (typeof got === 'string') return got;
      const all = await readAllClaims(got, { onNoTransaction: () => drop(handle) });
      // A read that never ended: this connection is closed and not used again (the next read opens
      // anew), so a browser whose reads hang doesn't gather one open connection per retry. A take
      // on it either finishes its own transaction or can't start one (failed): nothing is sent.
      if (all === 'timeout') {
        drop(handle);
        got.close();
      }
      return all ?? 'failed';
    },
    async writeIf(key, change, durability) {
      const { got, handle } = await open();
      if (typeof got === 'string') return got;
      return writeIf(got, key, change, { durability, onNoTransaction: () => drop(handle) });
    },
  };
}

/** The claims in this window's IndexedDB. Never made on a shared gateway (poll.ts). */
export function browserClaims(win: Window): ClaimStore {
  // The old localStorage claim, from the build before this store: removed, never read (nothing
  // public ever wrote one; reading it would itself be the cross-tab read this store replaces).
  try {
    win.localStorage.removeItem(OLD_KEY);
  } catch {
    // Storage refused: nothing to remove, and nothing here reads it.
  }
  const Channel = (win as Window & { BroadcastChannel?: typeof BroadcastChannel }).BroadcastChannel;
  const channel = typeof Channel === 'function' ? new Channel(CLAIM_DB) : undefined;
  return claimStore(
    idbBackend(win.indexedDB),
    channel && {
      post: () => channel.postMessage(null),
      listen: (heard) => {
        channel.onmessage = () => heard();
      },
    },
  );
}
