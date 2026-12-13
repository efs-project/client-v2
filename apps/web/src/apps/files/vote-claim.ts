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
// refused, blocked by an older tab, or no answer in time) sends nothing, said plainly.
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
}

export type ClaimState =
  | { readonly kind: 'none' }
  | { readonly kind: 'held'; readonly claim: VoteClaim }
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
 * `failed`: the transaction aborted or erred (nothing was taken). `missing`, `blocked`, `timeout`:
 * the store couldn't be opened (no IndexedDB; an older tab holds it; no answer in time).
 */
export type TakeResult = 'taken' | 'held' | 'failed' | Exclude<Unavailable, 'failed'>;

/** What the person was shown of an attempt: its id, its status, and its hash if it had one. */
export interface Observed {
  readonly id: string;
  readonly status: VoteClaim['status'];
  readonly hash: string | undefined;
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
 * Which entry a conditional clear may remove: an attempt id (the automatic settlement, by a
 * matching receipt or read-back), an attempt exactly as the person was shown it (the recovery: a
 * hash or status added since is a change), or an exact unreadable value.
 */
export type ClearTarget = string | Observed | { readonly raw: string };

/** What the person is shown for `key`, as the recovery remembers it; undefined: nothing held. */
export function seenClaim(key: string, state: ClaimState): SeenClaim | undefined {
  if (state.kind === 'held')
    return { key, id: state.claim.id, status: state.claim.status, hash: state.claim.hash };
  return state.kind === 'unreadable' ? { key, id: null, raw: state.raw } : undefined;
}

/** The clear that removes exactly the entry seen, as it was seen. */
export const seenTarget = (seen: SeenClaim): ClearTarget =>
  seen.id === null ? { raw: seen.raw } : { id: seen.id, status: seen.status, hash: seen.hash };

/** Whether `state` is the entry `target` names: that attempt (as shown), or that exact value. */
function isTarget(target: ClearTarget, state: ClaimState): boolean {
  if (typeof target === 'string') return state.kind === 'held' && state.claim.id === target;
  if ('raw' in target) return state.kind === 'unreadable' && state.raw === target.raw;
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

export function claimKey(chainId: number, counter: string, pollId: string, voter: string): string {
  return `${chainId}:${counter.toLowerCase()}:${pollId.toLowerCase()}:${voter.toLowerCase()}`;
}

/** A fresh attempt id (random, from the platform's generator: available on any origin). */
export function attemptId(fill: (bytes: Uint8Array<ArrayBuffer>) => unknown): string {
  const bytes = new Uint8Array(12);
  fill(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

function parseClaim(value: unknown): VoteClaim | undefined {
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
    (c.status !== 'asked' && c.status !== 'sent') ||
    (c.hash !== undefined && typeof c.hash !== 'string') ||
    !choiceOk ||
    typeof c.floor !== 'string' ||
    !/^\d+$/.test(c.floor)
  )
    return undefined;
  return {
    v: VERSION,
    id: c.id,
    at: c.at,
    status: c.status,
    ...(typeof c.hash === 'string' ? { hash: c.hash } : {}),
    choice: c.choice as number | 'retract',
    floor: c.floor,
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
  return claim ? { kind: 'held', claim } : { kind: 'unreadable', raw };
}

/** The record stored for a claim. */
export const entryRaw = (claim: VoteClaim): string => JSON.stringify(claim);

/**
 * What the store holds, as the claims need it: every record (one readonly transaction), and one
 * conditional write (one readwrite transaction). claim-db.ts gives the browser's; tests give one in
 * memory.
 */
export interface ClaimBackend {
  readAll(): Promise<ReadonlyMap<string, string> | Unavailable>;
  writeIf(
    key: string,
    ok: (current: string | undefined) => boolean,
    next: string | undefined,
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
   * completed with this attempt's record written. Only `taken` may send.
   */
  take(key: string, claim: VoteClaim): Promise<TakeResult>;
  /** Replaces the claim only while it still holds attempt `id`; true once that has completed. */
  mark(key: string, id: string, next: VoteClaim): Promise<boolean>;
  /**
   * Removes the claim only while it is still `target`: attempt id `target`, that attempt exactly
   * as shown, or (`{ raw }`, the person's recovery of a value that can't be read) that exact
   * record. True once that has completed.
   */
  clear(key: string, target: ClearTarget): Promise<boolean>;
  /**
   * Calls `changed` whenever the copy is read again (after this tab's own write: `mine`; another
   * tab's message, a return, Check again), with what it showed before, until `signal` aborts.
   */
  subscribe(changed: (before: ClaimsBefore, mine: boolean) => void, signal: AbortSignal): void;
}

/** The claims over `backend`, with `signal` between tabs. */
export function claimStore(backend: ClaimBackend, signal: ClaimSignal | undefined): ClaimStore {
  let copy: ReadonlyMap<string, string> | 'loading' | Unavailable = 'loading';
  let started = false;
  /** Which read is the latest begun: an older one finishing later is dropped. */
  let reads = 0;
  const listeners = new Set<(before: ClaimsBefore, mine: boolean) => void>();
  const stateIn = (c: typeof copy, key: string): ClaimState =>
    typeof c === 'string' ? { kind: 'unknown', why: c } : entryState(c.get(key));
  const refresh = async (mine = false): Promise<void> => {
    started = true;
    const read = ++reads;
    const got = await backend.readAll();
    if (read !== reads) return;
    const before = copy;
    copy = got;
    for (const l of [...listeners]) l((key) => stateIn(before, key), mine);
  };
  signal?.listen(() => void refresh());
  /** After this tab's write: the copy read again (told as this tab's own), and the others told. */
  const wrote = async (): Promise<void> => {
    signal?.post();
    await refresh(true);
  };
  const write = async (
    key: string,
    ok: (state: ClaimState) => boolean,
    next: string | undefined,
    durability: 'strict' | 'default',
  ): Promise<WriteResult | Unavailable> => {
    const r = await backend.writeIf(key, (raw) => ok(entryState(raw)), next, durability);
    if (r === 'done') await wrote();
    else if (r !== 'refused') console.error(`efs-vote-claim: the store refused the write (${r})`);
    // Refused: the record isn't what this tab showed: the copy is read again.
    if (r === 'refused') await refresh();
    return r;
  };
  const holds = (id: string) => (s: ClaimState) => s.kind === 'held' && s.claim.id === id;
  return {
    read(key) {
      if (!started) void refresh();
      return stateIn(copy, key);
    },
    refresh: () => refresh(),
    async take(key, claim) {
      const r = await write(key, (s) => s.kind === 'none', entryRaw(claim), 'strict');
      return r === 'done' ? 'taken' : r === 'refused' ? 'held' : r;
    },
    async mark(key, id, next) {
      return (await write(key, holds(id), entryRaw(next), 'strict')) === 'done';
    },
    async clear(key, target) {
      return (await write(key, (s) => isTarget(target, s), undefined, 'default')) === 'done';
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
  const open = async (): Promise<IDBDatabase | Unavailable> => {
    db ??= openClaimDb(factory, {
      onClosed: () => {
        db = undefined;
      },
    });
    const got = await db;
    // Not opened: the next use tries again (nothing was taken meanwhile).
    if (typeof got === 'string') db = undefined;
    return got;
  };
  return {
    async readAll() {
      const d = await open();
      if (typeof d === 'string') return d;
      return (await readAllClaims(d)) ?? 'failed';
    },
    async writeIf(key, ok, next, durability) {
      const d = await open();
      if (typeof d === 'string') return d;
      return writeIf(d, key, ok, next, { durability });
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
