// A vote's claim in this browser (`efs-vote-claim` in localStorage; docs/design/writes.md, "A vote
// in flight"). Written BEFORE the wallet is asked to send a vote, so a second click, in this tab
// after a reload or in another tab of the same site, finds it and asks nothing: a vote whose wallet
// request is still open would otherwise be offered again, and both could be paid for.
//
// One JSON map, keyed by `<count chainId>:<counter>:<poll id>:<voter>` (lowercase), so another
// account, poll or counter is never locked by it. Each entry holds only what reconciliation needs
// (PM 2026-12-13): a format version, the attempt's id, asked or sent, the hash once the wallet
// answered one, the choice (or retract), the block read-back must reach, and when. The key holds
// the voter's address until the claim is cleared.
//
// Every write (take, mark, clear) is made under the Web Locks API's `efs-vote-claim` lock, so no
// tab's read-modify-write drops another vote's entry. A browser without it, or whose lock request
// fails, takes no claim, so sends no vote (fail closed: SDK owner review, 2026-12-13). Each attempt
// carries its own id, and marking or clearing is conditional on the entry still holding that id: a
// late answer from an abandoned wallet prompt never changes a newer claim (another tab's, or one
// made after the person's recovery).
//
// Cleared only by: the wallet's explicit answer that nothing was sent (NOT_SENT) or that it was
// mined and changed nothing (REVERTED); reconciliation (the vote read back by the existing read-back
// at or past the entry's block, which is after the page last saw the account's vote differ:
// poll-model.ts reflectsVote, never a matching tally or an equal earlier choice); or the person's
// deliberate recovery, after a warning. Never by a timer, and never silently retried. A value this
// page can't parse counts as a claim (fail closed) until that recovery.
//
// Never on a shared gateway origin (whose storage other sites share): there is no store, so no
// vote can be sent (poll.ts). It cannot see other browsers or devices.

export const CLAIM_KEY = 'efs-vote-claim';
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
   * Something is stored for it, or for the whole map, that this page can't read: a claim. `raw` is
   * the whole stored value as read: two unreadable values are the same only when it is identical.
   */
  | { readonly kind: 'unreadable'; readonly raw: string };

/** Why a claim couldn't be taken (nothing is sent): storage refused, or no Web Locks. */
/**
 * `insecure`: no Web Locks because the page is not a secure context (plain http on a host other
 * than this computer: browsers give Web Locks only to https and localhost), not an old browser.
 */
export type TakeResult = 'taken' | 'held' | 'failed' | 'nolock' | 'insecure';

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
  if (state.kind === 'none') return undefined;
  return state.kind === 'held'
    ? { key, id: state.claim.id, status: state.claim.status, hash: state.claim.hash }
    : { key, id: null, raw: state.raw };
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
 * when it is still exactly the one the person confirmed (the lock or storage refused: they are
 * told, and may try again; the vote stays locked meanwhile), else `changed` (another tab resolved
 * it or claimed a newer one: the new state is shown, nothing said).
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
 * Whether this tab's own attempt in memory is settled elsewhere: not waiting on the wallet any
 * more, and nothing is stored for it now (another tab read it back, or it was refused or
 * recovered there). A different attempt stored is not this: that is the mismatch (claimMismatch).
 */
export function memoryForgotten(
  ours: { readonly claim?: string | undefined; readonly sending?: boolean | undefined },
  state: ClaimState,
): boolean {
  return ours.claim !== undefined && ours.sending !== true && state.kind === 'none';
}

/**
 * Whether a claim is already held for `key` (the early look before any network switch). No store
 * at all (a shared gateway) is not a claim: the take that follows says it can't be taken.
 */
export function claimedAlready(store: ClaimStore | undefined, key: string): boolean {
  return store !== undefined && store.read(key).kind !== 'none';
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

/** The map as stored; undefined when it isn't one this page can read. */
function parseMap(raw: string | null): Record<string, unknown> | undefined {
  if (raw === null) return {};
  try {
    const map = JSON.parse(raw) as unknown;
    return typeof map === 'object' && map !== null && !Array.isArray(map)
      ? (map as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

/** The claim for `key` in a stored value. */
export function claimIn(raw: string | null, key: string): ClaimState {
  const map = parseMap(raw);
  // A map that parses came from a non-null value (null parses as the empty map).
  if (!map) return { kind: 'unreadable', raw: raw ?? '' };
  if (!Object.hasOwn(map, key)) return { kind: 'none' };
  const claim = parseClaim(map[key]);
  return claim ? { kind: 'held', claim } : { kind: 'unreadable', raw: raw ?? '' };
}

/**
 * The stored value with `key` set to `claim` (or removed: undefined), every other entry kept.
 * Null: nothing left to store. Removing from a value that can't be read removes it whole (only the
 * person's recovery does that: it can't be read, so no entry in it can be kept).
 */
export function withClaim(
  raw: string | null,
  key: string,
  claim: VoteClaim | undefined,
): string | null {
  const map = parseMap(raw);
  if (!map) {
    if (claim === undefined) return null;
    throw new Error('efs-vote-claim: the stored value is unreadable');
  }
  const next = { ...map };
  if (claim === undefined) delete next[key];
  else next[key] = claim;
  return Object.keys(next).length === 0 ? null : JSON.stringify(next);
}

export interface ClaimStore {
  read(key: string): ClaimState;
  /**
   * Takes the claim before the wallet is asked, under the lock: `taken` (stored and read back),
   * `held` (one is there already, or unreadable), `failed` (storage refused it), `insecure` (no
   * lock: the page is not a secure context) or `nolock` (no Web Locks, or the lock request
   * failed). Only `taken` may send.
   */
  take(key: string, claim: VoteClaim): Promise<TakeResult>;
  /** Replaces the claim, under the lock, only while it still holds attempt `id`. */
  mark(key: string, id: string, next: VoteClaim): Promise<boolean>;
  /**
   * Removes the claim, under the lock, only while it is still `target`: attempt id `target`, or
   * (`{ raw }`, the person's recovery of a value that can't be read) that exact stored value,
   * removed whole.
   */
  clear(key: string, target: ClearTarget): Promise<boolean>;
}

/**
 * Whether `key` was claimed just before a `storage` event: storage already holds the new value when
 * it fires, so this reads the event's oldValue. A cleared storage (key null) counts as claimed
 * before, so a page reads again (a read is harmless; a missed unlock is not).
 */
export function claimedBefore(event: Pick<StorageEvent, 'key' | 'oldValue'>, key: string): boolean {
  return event.key === CLAIM_KEY ? claimIn(event.oldValue, key).kind !== 'none' : true;
}

/** Whether a `storage` event (another tab's change) is about the claims. */
export const claimsChanged = (event: StorageEvent): boolean =>
  event.key === CLAIM_KEY || event.key === null;

/** The claims in this window's localStorage. Never made on a shared gateway (poll.ts). */
export function browserClaims(win: Window): ClaimStore {
  const storage = (): Storage => win.localStorage;
  const set = (raw: string | null) => {
    if (raw === null) storage().removeItem(CLAIM_KEY);
    else storage().setItem(CLAIM_KEY, raw);
  };
  /** `fn` under the lock; undefined when there is no lock to hold (nothing is written then). */
  const locked = async <T>(fn: () => T): Promise<{ readonly value: T } | undefined> => {
    const locks = win.navigator.locks;
    if (!locks) return undefined;
    try {
      return { value: await locks.request(CLAIM_KEY, { mode: 'exclusive' }, () => fn()) };
    } catch (error) {
      console.error('efs-vote-claim: the Web Lock request failed; nothing was written', error);
      return undefined;
    }
  };
  /** Rewrites `key`'s entry if `ok(state)`; false on refusal or storage failure. */
  const rewrite = (
    key: string,
    ok: (state: ClaimState) => boolean,
    next: VoteClaim | undefined,
  ): boolean => {
    try {
      const raw = storage().getItem(CLAIM_KEY);
      if (!ok(claimIn(raw, key))) return false;
      set(withClaim(raw, key, next));
      return true;
    } catch (error) {
      console.error('efs-vote-claim: storage refused the read or write; nothing changed', error);
      return false;
    }
  };
  const holds = (id: string) => (s: ClaimState) => s.kind === 'held' && s.claim.id === id;
  return {
    read(key) {
      try {
        return claimIn(storage().getItem(CLAIM_KEY), key);
      } catch {
        // Storage can't be read at all: nothing can have been claimed here (take fails too).
        return { kind: 'none' };
      }
    },
    async take(key, claim) {
      const got = await locked((): TakeResult => {
        let raw: string | null;
        try {
          raw = storage().getItem(CLAIM_KEY);
        } catch {
          return 'failed';
        }
        if (claimIn(raw, key).kind !== 'none') return 'held';
        try {
          set(withClaim(raw, key, claim));
          return holds(claim.id)(claimIn(storage().getItem(CLAIM_KEY), key)) ? 'taken' : 'failed';
        } catch {
          return 'failed';
        }
      });
      return got?.value ?? (win.isSecureContext === false ? 'insecure' : 'nolock');
    },
    async mark(key, id, next) {
      return (await locked(() => rewrite(key, holds(id), next)))?.value ?? false;
    },
    async clear(key, target) {
      return (
        (await locked(() => rewrite(key, (s) => isTarget(target, s), undefined)))?.value ?? false
      );
    },
  };
}
