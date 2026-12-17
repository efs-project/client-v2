import { afterEach, describe, expect, it, vi } from 'vitest';
import { OPEN_TIMEOUT_MS, READ_TIMEOUT_MS, type Unavailable } from './claim-db.ts';
import {
  attemptId,
  CLAIM_RETRY_FIRST_MS,
  CLAIM_RETRY_MOST_MS,
  type ClaimBackend,
  type ClaimsBefore,
  type CountedClaim,
  chainWentBack,
  claimedAlready,
  claimKey,
  claimMismatch,
  claimStore,
  cleared,
  countedAboveHead,
  entryRaw,
  entryState,
  idbBackend,
  mayMark,
  mayTake,
  memoryForgotten,
  refusedClear,
  seenClaim,
  seenTarget,
  stillSeen,
  type VoteClaim,
} from './vote-claim.ts';

const KEY = claimKey(31337, '0xC0FFee', '0xAB', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const CLAIM: VoteClaim = { v: 1, id: 'a1', at: 1, status: 'asked', choice: 2, floor: '101' };

/**
 * One origin's store in memory (one record per key), shared by every tab made from the same
 * `items`, as claim-db.ts gives it: each conditional write is atomic. `down` makes the store
 * unusable; `writes: 'abort'` aborts every write after its condition passed (nothing is written).
 */
function fakeOrigin() {
  const items = new Map<string, string>();
  const tabs: (() => void)[] = [];
  const o: { down?: Unavailable | undefined; writes?: 'abort' | undefined } = {};
  const backend: ClaimBackend = {
    async readAll() {
      return o.down ?? new Map(items);
    },
    async writeIf(key, change) {
      if (o.down) return o.down;
      const decided = change(items.get(key));
      if (decided === undefined) return 'refused';
      if (o.writes === 'abort') return 'failed';
      const { next } = decided;
      if (next === undefined) items.delete(key);
      else items.set(key, next);
      return 'done';
    },
  };
  /** A tab of this origin: its claims, and the changes it was told of. */
  const tab = () => {
    let heard = () => {};
    const claims = claimStore(backend, {
      post: () => {
        for (const t of tabs) t();
      },
      listen: (h) => {
        heard = h;
      },
    });
    tabs.push(() => heard());
    return claims;
  };
  return { items, o, tab };
}

/** A tab whose copy is read: what it shows is current. */
async function ready(claims: ReturnType<ReturnType<typeof fakeOrigin>['tab']>) {
  await claims.refresh();
  return claims;
}

describe('claimKey: count chain, counter, poll and voter, lowercase', () => {
  it('another account, poll or counter has another key', () => {
    expect(KEY).toBe('31337:0xc0ffee:0xab:0x70997970c51812dc3a010c7d01b50e0d17dc79c8');
    expect(claimKey(31337, '0xc0ffee', '0xab', '0x01')).not.toBe(KEY);
    expect(
      claimKey(5234, '0xc0ffee', '0xab', '0x70997970c51812dc3a010c7d01b50e0d17dc79c8'),
    ).not.toBe(KEY);
  });
  it('attempt ids are random hex', () => {
    const id = attemptId((b) => crypto.getRandomValues(b));
    expect(id).toMatch(/^[0-9a-f]{24}$/);
    expect(attemptId((b) => crypto.getRandomValues(b))).not.toBe(id);
    expect(attemptId((b) => b.fill(0xab))).toBe('ab'.repeat(12));
  });
});

describe('entryState: one record, fail closed', () => {
  it('none stored: none; a claim reads back as stored', () => {
    expect(entryState(undefined)).toEqual({ kind: 'none' });
    expect(entryState(entryRaw(CLAIM))).toEqual({ kind: 'held', claim: CLAIM });
    const sent = { ...CLAIM, status: 'sent', hash: '0x12' } as const;
    expect(entryState(entryRaw(sent))).toEqual({ kind: 'held', claim: sent });
    const retract = { ...CLAIM, choice: 'retract' } as const;
    expect(entryState(entryRaw(retract))).toEqual({ kind: 'held', claim: retract });
  });
  it('a record this page cannot parse is a claim, kept byte for byte', () => {
    for (const raw of ['{', '[]', '"x"', 'null'])
      expect(entryState(raw)).toEqual({ kind: 'unreadable', raw });
    for (const bad of [
      { ...CLAIM, v: 2 },
      { ...CLAIM, id: '' },
      { ...CLAIM, status: 'done' },
      { ...CLAIM, choice: -1 },
      { ...CLAIM, floor: 'soon' },
      { ...CLAIM, hash: 5 },
      'yes',
    ]) {
      const raw = JSON.stringify(bad);
      expect(entryState(raw)).toEqual({ kind: 'unreadable', raw });
    }
  });
});

describe('claimStore', () => {
  it('takes a claim once; a second take (another tab, a reload) finds it held', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    const b = await ready(origin.tab());
    expect(await a.take(KEY, CLAIM, undefined)).toBe('taken');
    expect(await b.take(KEY, { ...CLAIM, id: 'b1' }, undefined)).toBe('held');
    expect(b.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
    // The loser's attempt is never stored.
    expect(origin.items.get(KEY)).toBe(entryRaw(CLAIM));
    // Another account is not locked by it, and its record leaves this one alone.
    const other = claimKey(31337, '0xc0ffee', '0xab', '0x02');
    expect(await b.take(other, { ...CLAIM, id: 'b2' }, undefined)).toBe('taken');
    expect(a.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
  });
  it('an unreadable record locks its own key only', async () => {
    const origin = fakeOrigin();
    origin.items.set(KEY, '{');
    const a = await ready(origin.tab());
    const other = claimKey(31337, '0xc0ffee', '0xab', '0x02');
    expect(a.read(KEY)).toEqual({ kind: 'unreadable', raw: '{' });
    expect(a.read(other)).toEqual({ kind: 'none' });
    expect(await a.take(other, CLAIM, undefined)).toBe('taken');
  });
  it("a tab hears another tab's take (a message carrying nothing) and shows it", async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    const b = await ready(origin.tab());
    const heard: [ClaimsBefore, boolean][] = [];
    const mineToo: boolean[] = [];
    b.subscribe((before, mine) => heard.push([before, mine]), new AbortController().signal);
    a.subscribe((_, mine) => mineToo.push(mine), new AbortController().signal);
    await a.take(KEY, CLAIM, undefined);
    await vi.waitFor(() => expect(b.read(KEY)).toEqual({ kind: 'held', claim: CLAIM }));
    // What was shown before the change is passed along; it was another tab's write.
    expect(heard.at(-1)?.[0](KEY)).toEqual({ kind: 'none' });
    expect(heard.at(-1)?.[1]).toBe(false);
    // The tab that wrote hears its own write as its own.
    expect(mineToo).toEqual([true]);
  });
  it('before the copy is read: unknown (locked); the store down: unknown, and a take says why', async () => {
    const origin = fakeOrigin();
    const a = origin.tab();
    expect(a.read(KEY)).toEqual({ kind: 'unknown', why: 'loading' });
    expect(claimedAlready(a, KEY)).toBe(false);
    await vi.waitFor(() => expect(a.read(KEY)).toEqual({ kind: 'none' }));
    for (const down of ['missing', 'blocked', 'timeout', 'failed'] as const) {
      origin.o.down = down;
      await a.refresh();
      expect(a.read(KEY)).toEqual({ kind: 'unknown', why: down });
      expect(await a.take(KEY, CLAIM, undefined)).toBe(down);
      expect(origin.items.has(KEY)).toBe(false);
    }
  });
  it('a write aborted after its condition passed: failed, nothing taken, marked or cleared', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    origin.o.writes = 'abort';
    expect(await a.take(KEY, CLAIM, undefined)).toBe('failed');
    expect(origin.items.has(KEY)).toBe(false);
    origin.items.set(KEY, entryRaw(CLAIM));
    expect(await a.mark(KEY, 'a1', { ...CLAIM, status: 'sent' })).toBe(false);
    expect(await a.clear(KEY, 'a1')).toBe(false);
    expect(origin.items.get(KEY)).toBe(entryRaw(CLAIM));
    expect(error).toHaveBeenCalledWith('efs-vote-claim: the store refused the write (failed)');
    error.mockRestore();
  });
  it('an unreadable record is held, until the recovery clears that exact record', async () => {
    const origin = fakeOrigin();
    origin.items.set(KEY, 'not json');
    const a = await ready(origin.tab());
    expect(a.read(KEY)).toEqual({ kind: 'unreadable', raw: 'not json' });
    expect(await a.take(KEY, CLAIM, undefined)).toBe('held');
    // An attempt's own clear can't remove what it can't read, nor can another unreadable value's.
    expect(await a.clear(KEY, 'a1')).toBe(false);
    expect(await a.clear(KEY, { raw: 'not json either' })).toBe(false);
    expect(await a.clear(KEY, { raw: 'not json' })).toBe(true);
    expect(origin.items.has(KEY)).toBe(false);
    expect(await a.take(KEY, CLAIM, undefined)).toBe('taken');
  });
  it('mark and clear apply only to the attempt that still holds the record', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    expect(await a.mark(KEY, 'a1', { ...CLAIM, status: 'sent', hash: '0x12' })).toBe(false);
    expect(a.read(KEY)).toEqual({ kind: 'none' });
    await a.take(KEY, CLAIM, undefined);
    expect(await a.mark(KEY, 'zz', { ...CLAIM, status: 'sent' })).toBe(false);
    expect(await a.mark(KEY, 'a1', { ...CLAIM, status: 'sent', hash: '0x12' })).toBe(true);
    expect(a.read(KEY)).toMatchObject({
      kind: 'held',
      claim: { id: 'a1', status: 'sent', hash: '0x12' },
    });
    expect(await a.clear(KEY, 'zz')).toBe(false);
    expect(await a.clear(KEY, 'a1')).toBe(true);
    expect(a.read(KEY)).toEqual({ kind: 'none' });
  });
  it("tab A asks, the person recovers, tab B asks, then A's old rejection arrives: B's claim stands", async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    const b = await ready(origin.tab());
    const asked = { ...CLAIM, id: 'tab-a' };
    expect(await a.take(KEY, asked, undefined)).toBe('taken');
    expect(await b.clear(KEY, 'tab-a')).toBe(true);
    const newer = { ...CLAIM, id: 'tab-b', at: 2 };
    expect(await b.take(KEY, newer, undefined)).toBe('taken');
    expect(await a.clear(KEY, 'tab-a')).toBe(false);
    expect(await a.mark(KEY, 'tab-a', { ...asked, status: 'sent', hash: '0x1' })).toBe(false);
    expect(b.read(KEY)).toEqual({ kind: 'held', claim: newer });
  });
});

describe('the recovery clears only the entry the person saw', () => {
  it('unchanged at confirm: the seen attempt is cleared', async () => {
    const a = await ready(fakeOrigin().tab());
    await a.take(KEY, CLAIM, undefined);
    const seen = seenClaim(KEY, a.read(KEY));
    expect(seen).toEqual({ key: KEY, id: 'a1', status: 'asked', hash: undefined });
    if (!seen) return;
    expect(stillSeen(seen, KEY, a.read(KEY))).toBe(true);
    expect(await a.clear(KEY, seenTarget(seen))).toBe(true);
    expect(a.read(KEY)).toEqual({ kind: 'none' });
  });
  it("changed at confirm (another tab's newer claim): nothing is cleared, the newer claim stands", async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    const b = await ready(origin.tab());
    await a.take(KEY, CLAIM, undefined);
    const seen = seenClaim(KEY, a.read(KEY));
    if (!seen) throw new Error('nothing seen');
    await a.clear(KEY, 'a1');
    const newer = { ...CLAIM, id: 'b1', at: 2 };
    await b.take(KEY, newer, undefined);
    // Even before A has heard of it, its clear is decided by the record, not its copy.
    expect(await a.clear(KEY, seenTarget(seen))).toBe(false);
    expect(b.read(KEY)).toEqual({ kind: 'held', claim: newer });
    expect(stillSeen(seen, KEY, a.read(KEY))).toBe(false);
  });
  it('an unreadable value is seen as unreadable; a readable claim in its place is not it', () => {
    const seen = seenClaim(KEY, { kind: 'unreadable', raw: '{' });
    expect(seen).toEqual({ key: KEY, id: null, raw: '{' });
    if (!seen) return;
    expect(stillSeen(seen, KEY, { kind: 'unreadable', raw: '{' })).toBe(true);
    expect(stillSeen(seen, KEY, { kind: 'held', claim: CLAIM })).toBe(false);
    expect(stillSeen(seen, 'other', { kind: 'unreadable', raw: '{' })).toBe(false);
    expect(seenClaim(KEY, { kind: 'none' })).toBeUndefined();
    expect(seenClaim(KEY, { kind: 'unknown', why: 'loading' })).toBeUndefined();
  });
  it('two unreadable values are not the same entry; identical bytes are', async () => {
    const origin = fakeOrigin();
    origin.items.set(KEY, 'garbled at open');
    const a = await ready(origin.tab());
    const seen = seenClaim(KEY, a.read(KEY));
    if (!seen) throw new Error('nothing seen');
    origin.items.set(KEY, JSON.stringify({ ...CLAIM, v: 99 }));
    expect(await a.clear(KEY, seenTarget(seen))).toBe(false);
    expect(a.read(KEY).kind).toBe('unreadable');
    expect(stillSeen(seen, KEY, a.read(KEY))).toBe(false);
    const again = seenClaim(KEY, a.read(KEY));
    if (!again) throw new Error('nothing seen');
    expect(await a.clear(KEY, seenTarget(again))).toBe(true);
    expect(origin.items.has(KEY)).toBe(false);
  });
  it('opened on X asked with no hash; X then marked sent with a hash: clear refused, record intact', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    const b = await ready(origin.tab());
    await b.take(KEY, CLAIM, undefined);
    await a.refresh();
    const seen = seenClaim(KEY, a.read(KEY));
    if (!seen) throw new Error('nothing seen');
    const sent = { ...CLAIM, status: 'sent', hash: '0xabc' } as const;
    expect(await b.mark(KEY, 'a1', sent)).toBe(true);
    expect(await a.clear(KEY, seenTarget(seen))).toBe(false);
    expect(a.read(KEY)).toEqual({ kind: 'held', claim: sent });
    const now = seenClaim(KEY, a.read(KEY));
    if (!now) throw new Error('nothing seen');
    expect(await a.clear(KEY, seenTarget(now))).toBe(true);
  });
  it('the automatic settlement (a matching read-back) still clears by attempt id alone', async () => {
    const a = await ready(fakeOrigin().tab());
    await a.take(KEY, CLAIM, undefined);
    await a.mark(KEY, 'a1', { ...CLAIM, status: 'sent', hash: '0xabc' });
    expect(await a.clear(KEY, 'a1')).toBe(true);
  });
});

describe('a refused recovery clear is said, not closed silently', () => {
  it('the store aborting the clear: not cleared, logged, and refusedClear says failed', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    await a.take(KEY, CLAIM, undefined);
    const seen = seenClaim(KEY, a.read(KEY));
    if (!seen) throw new Error('nothing seen');
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    for (const fault of ['abort', 'down'] as const) {
      if (fault === 'abort') origin.o.writes = 'abort';
      else {
        origin.o.writes = undefined;
        origin.o.down = 'failed';
      }
      expect(await a.clear(KEY, seenTarget(seen))).toBe(false);
      expect(origin.items.get(KEY)).toBe(entryRaw(CLAIM));
      expect(error).toHaveBeenLastCalledWith(
        'efs-vote-claim: the store refused the write (failed)',
      );
      expect(refusedClear(seen, KEY, entryState(origin.items.get(KEY)))).toBe('failed');
    }
    error.mockRestore();
  });
  it('the entry changed meanwhile: changed (the new state is shown, nothing said)', () => {
    const seen = seenClaim(KEY, { kind: 'held', claim: CLAIM });
    expect(refusedClear(seen, KEY, { kind: 'none' })).toBe('changed');
    expect(refusedClear(seen, KEY, { kind: 'held', claim: { ...CLAIM, id: 'b1' } })).toBe(
      'changed',
    );
    expect(refusedClear(undefined, KEY, { kind: 'held', claim: CLAIM })).toBe('changed');
  });
});

describe('claimMismatch: this tab holds its own attempt and another is stored', () => {
  it('another attempt or an unreadable value stored is a mismatch; the same attempt or none is not', () => {
    expect(claimMismatch('x1', { kind: 'held', claim: { ...CLAIM, id: 'y1' } })).toBe(true);
    expect(claimMismatch('x1', { kind: 'unreadable', raw: '{' })).toBe(true);
    expect(claimMismatch('x1', { kind: 'held', claim: { ...CLAIM, id: 'x1' } })).toBe(false);
    expect(claimMismatch('x1', { kind: 'none' })).toBe(false);
    expect(claimMismatch(undefined, { kind: 'held', claim: CLAIM })).toBe(false);
    expect(claimMismatch(undefined, { kind: 'unreadable', raw: '{' })).toBe(false);
  });
});

describe('claimedAlready: the early look before a network switch', () => {
  it('no store (a shared gateway) is no claim: the take that follows refuses', async () => {
    expect(claimedAlready(undefined, KEY)).toBe(false);
    const a = await ready(fakeOrigin().tab());
    expect(claimedAlready(a, KEY)).toBe(false);
    await a.take(KEY, CLAIM, undefined);
    expect(claimedAlready(a, KEY)).toBe(true);
  });
});

describe('chainWentBack: the head below a block already seen before the vote was asked', () => {
  it('floor 101 (the page had seen block 100): head 100 or more is not a reset; 99 is', () => {
    expect(chainWentBack(CLAIM, 100n)).toBe(false);
    expect(chainWentBack(CLAIM, 150n)).toBe(false);
    expect(chainWentBack(CLAIM, 99n)).toBe(true);
    expect(chainWentBack(CLAIM, 3n)).toBe(true);
  });
});

describe('the settlement record: counted(N)', () => {
  const counted = (n: string, id = 'a1'): CountedClaim => ({
    ...CLAIM,
    id,
    status: 'counted',
    counted: n,
  });
  it('parses; a counted record without a decimal block, or a claim with one, is unreadable', () => {
    expect(entryState(entryRaw(counted('120')))).toEqual({
      kind: 'counted',
      claim: counted('120'),
    });
    for (const bad of [
      { ...CLAIM, status: 'counted' },
      { ...CLAIM, status: 'counted', counted: 120 },
      { ...CLAIM, status: 'counted', counted: '0x78' },
      { ...CLAIM, counted: '120' },
    ]) {
      const raw = JSON.stringify(bad);
      expect(entryState(raw)).toEqual({ kind: 'unreadable', raw });
    }
  });
  it("an older build's parser (asked or sent only) reads a counted record as unreadable", () => {
    // parseClaim before this change, verbatim in its condition: status must be asked or sent.
    const old = (raw: string) => {
      const c = JSON.parse(raw) as { status?: unknown };
      return c.status === 'asked' || c.status === 'sent' ? 'held' : 'unreadable';
    };
    expect(old(entryRaw(counted('120')))).toBe('unreadable');
  });
  it('mayTake: none or counted at or below the basis take; above it, or no basis, is behind', () => {
    expect(mayTake({ kind: 'none' }, undefined)).toBe('take');
    expect(mayTake({ kind: 'counted', claim: counted('120') }, 120n)).toBe('take');
    expect(mayTake({ kind: 'counted', claim: counted('120') }, 119n)).toBe('behind');
    expect(mayTake({ kind: 'counted', claim: counted('120') }, undefined)).toBe('behind');
    expect(mayTake({ kind: 'held', claim: CLAIM }, 10_000n)).toBe('held');
    expect(mayTake({ kind: 'unreadable', raw: '{' }, 10_000n)).toBe('held');
    expect(mayTake({ kind: 'unknown', why: 'loading' }, 10_000n)).toBe('held');
  });
  it('settle: only the attempt still held becomes counted; another is left alone; larger N kept', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    expect(await a.settle(KEY, 'a1', 120n)).toBe(false);
    expect(origin.items.has(KEY)).toBe(false);
    await a.take(KEY, CLAIM, undefined);
    expect(await a.settle(KEY, 'zz', 120n)).toBe(false);
    expect(a.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
    expect(await a.settle(KEY, 'a1', 120n)).toBe(true);
    expect(a.read(KEY)).toEqual({ kind: 'counted', claim: counted('120') });
    // A later read-back at a smaller block never lowers it; a larger one raises it.
    expect(await a.settle(KEY, 'a1', 110n)).toBe(false);
    expect(a.read(KEY)).toEqual({ kind: 'counted', claim: counted('120') });
    expect(await a.settle(KEY, 'a1', 130n)).toBe(true);
    expect(a.read(KEY)).toEqual({ kind: 'counted', claim: counted('130') });
    // A counted record is no claim: never "already claimed", never a mismatch.
    expect(claimedAlready(a, KEY)).toBe(false);
    expect(claimMismatch('a1', a.read(KEY))).toBe(false);
    expect(claimMismatch('other', a.read(KEY))).toBe(false);
    // An attempt's automatic clear (NOT_SENT, REVERTED) never removes it.
    expect(await a.clear(KEY, 'a1')).toBe(false);
  });
  it('the race: B read below N, A settles, B takes: behind, nothing written', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    const b = await ready(origin.tab());
    await a.take(KEY, CLAIM, 100n);
    await a.settle(KEY, 'a1', 120n);
    const mine = { ...CLAIM, id: 'b1', choice: 1 };
    expect(await b.take(KEY, mine, 119n)).toBe('behind');
    expect(await b.take(KEY, mine, undefined)).toBe('behind');
    expect(entryState(origin.items.get(KEY))).toEqual({ kind: 'counted', claim: counted('120') });
    // At or past N: taken over (a real change of vote).
    expect(await b.take(KEY, mine, 120n)).toBe('taken');
    expect(b.read(KEY)).toEqual({ kind: 'held', claim: { ...mine, after: counted('120') } });
  });
  it('the recovery removes a counted record exactly as it was shown', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    await a.take(KEY, CLAIM, undefined);
    await a.settle(KEY, 'a1', 120n);
    const seen = seenClaim(KEY, a.read(KEY));
    expect(seen).toMatchObject({ id: 'a1', status: 'counted', counted: '120' });
    if (!seen) throw new Error('seen');
    await a.settle(KEY, 'a1', 121n);
    expect(stillSeen(seen, KEY, a.read(KEY))).toBe(false);
    expect(await a.clear(KEY, seenTarget(seen))).toBe(false);
    const now = seenClaim(KEY, a.read(KEY));
    if (!now) throw new Error('now');
    expect(await a.clear(KEY, seenTarget(now))).toBe(true);
    expect(origin.items.has(KEY)).toBe(false);
  });
  it('countedAboveHead: the head below the counted block (a reset)', () => {
    expect(countedAboveHead(counted('120'), 119n)).toBe(true);
    expect(countedAboveHead(counted('120'), 120n)).toBe(false);
  });
});

describe('mark: a hash is written once per attempt (Codex 2026-12-13)', () => {
  const sent = (hash?: string): VoteClaim => ({
    ...CLAIM,
    status: 'sent',
    ...(hash ? { hash } : {}),
  });
  it('a hash, then a late mark with none: refused, logged, the hash kept', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await a.take(KEY, CLAIM, undefined);
    expect(await a.mark(KEY, 'a1', sent('0x12'))).toBe(true);
    expect(await a.mark(KEY, 'a1', sent())).toBe(false);
    expect(a.read(KEY)).toEqual({ kind: 'held', claim: sent('0x12') });
    expect(error).toHaveBeenCalledWith(
      'efs-vote-claim: attempt a1 already has its hash; a late mark is refused',
    );
    error.mockRestore();
  });
  it('a hash, then a different hash: refused, the first kept', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await a.take(KEY, CLAIM, undefined);
    await a.mark(KEY, 'a1', sent('0x12'));
    expect(await a.mark(KEY, 'a1', sent('0x34'))).toBe(false);
    expect(a.read(KEY)).toEqual({ kind: 'held', claim: sent('0x12') });
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });
  it('the same hash again: allowed (idempotent)', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    await a.take(KEY, CLAIM, undefined);
    await a.mark(KEY, 'a1', sent('0x12'));
    expect(await a.mark(KEY, 'a1', sent('0x12'))).toBe(true);
    expect(a.read(KEY)).toEqual({ kind: 'held', claim: sent('0x12') });
  });
  it('no hash, then a hash: allowed', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    await a.take(KEY, CLAIM, undefined);
    expect(await a.mark(KEY, 'a1', sent())).toBe(true);
    expect(await a.mark(KEY, 'a1', sent('0x12'))).toBe(true);
    expect(a.read(KEY)).toEqual({ kind: 'held', claim: sent('0x12') });
  });
  it('mayMark: another attempt, or a counted record, is never marked', () => {
    expect(mayMark({ kind: 'held', claim: { ...CLAIM, id: 'zz' } }, 'a1', sent('0x1'))).toBe(false);
    expect(
      mayMark(
        { kind: 'counted', claim: { ...CLAIM, status: 'counted', counted: '5' } },
        'a1',
        sent(),
      ),
    ).toBe(false);
  });
});

describe('idbBackend: a dead handle is never reused (WebKit drops IndexedDB connections)', () => {
  /**
   * A factory whose every open succeeds with a new database over `items`. `dead = true` makes that
   * connection's transactions throw, as a closed connection's do; `onclose` is the browser's own
   * close.
   */
  function dyingFactory(items: Map<string, string>) {
    const dbs: { dead: boolean; onclose: (() => void) | null }[] = [];
    const factory = {
      open() {
        const db = {
          dead: false,
          onclose: null as (() => void) | null,
          onversionchange: null,
          objectStoreNames: { contains: () => true },
          close() {},
          transaction() {
            if (db.dead) throw new DOMException('closed', 'InvalidStateError');
            const tx = {
              oncomplete: null as (() => void) | null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                getAllKeys: () => ({ result: [...items.keys()] }),
                getAll: () => ({ result: [...items.values()] }),
              }),
            };
            queueMicrotask(() => tx.oncomplete?.());
            return tx;
          },
        };
        dbs.push(db);
        const req = { result: db, onsuccess: null as (() => void) | null };
        queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };
    return { factory: factory as unknown as IDBFactory, dbs };
  }
  it('a transaction that cannot be made: failed now; Check again opens again and reads', async () => {
    const items = new Map([[KEY, entryRaw(CLAIM)]]);
    const { factory, dbs } = dyingFactory(items);
    const claims = claimStore(idbBackend(factory), undefined);
    await claims.refresh();
    expect(claims.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
    (dbs[0] as { dead: boolean }).dead = true;
    await claims.refresh();
    expect(claims.read(KEY)).toEqual({ kind: 'unknown', why: 'failed' });
    // Check again: a new connection, not the dead one.
    await claims.refresh();
    expect(dbs).toHaveLength(2);
    expect(claims.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
  });
  it('closed by the browser: the next use opens again', async () => {
    const items = new Map([[KEY, entryRaw(CLAIM)]]);
    const { factory, dbs } = dyingFactory(items);
    const claims = claimStore(idbBackend(factory), undefined);
    await claims.refresh();
    const first = dbs[0] as { dead: boolean; onclose: (() => void) | null };
    first.dead = true;
    first.onclose?.();
    await claims.refresh();
    expect(dbs).toHaveLength(2);
    expect(claims.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
  });
});

describe('a take over a counted record carries it whole (`after`): put back exactly, never forgotten', () => {
  /** A counted record as a build writes it: its id, choice, hash, floor and block are its own. */
  const N: CountedClaim = {
    v: 1,
    id: 'n1',
    at: 7,
    status: 'counted',
    choice: 2,
    floor: '101',
    hash: '0xaaa',
    counted: '120',
  };
  const N_RAW = entryRaw(N);
  const Y: VoteClaim = { v: 1, id: 'y1', at: 9, status: 'asked', choice: 1, floor: '130' };
  /** N stored, then Y taken over it at basis 125. */
  async function overCounted() {
    const origin = fakeOrigin();
    origin.items.set(KEY, N_RAW);
    const a = await ready(origin.tab());
    expect(await a.take(KEY, Y, 125n)).toBe('taken');
    expect(a.read(KEY)).toEqual({ kind: 'held', claim: { ...Y, after: N } });
    return { origin, a };
  }
  it('parses `after` only as a readable counted record, only on asked or sent', () => {
    const raw = entryRaw({ ...Y, after: N });
    expect(entryState(raw)).toEqual({ kind: 'held', claim: { ...Y, after: N } });
    for (const bad of [
      { ...Y, after: '120' },
      { ...Y, after: 120 },
      { ...Y, after: { ...N, counted: '0x78' } },
      { ...Y, after: { ...N, status: 'sent' } },
      { ...Y, after: { ...N, id: '' } },
      { ...Y, after: { ...Y, status: 'asked' } },
      { ...N, after: N },
    ]) {
      const r = JSON.stringify(bad);
      expect(entryState(r)).toEqual({ kind: 'unreadable', raw: r });
    }
  });
  it("NOT_SENT (the attempt's own clear): N back, the same bytes; a take below N is behind, at N taken", async () => {
    const { origin, a } = await overCounted();
    expect(await a.clear(KEY, 'y1')).toBe(true);
    expect(origin.items.get(KEY)).toBe(N_RAW);
    expect(a.read(KEY)).toEqual({ kind: 'counted', claim: N });
    const b = await ready(origin.tab());
    expect(await b.take(KEY, { ...CLAIM, id: 'b1' }, 119n)).toBe('behind');
    expect(await b.take(KEY, { ...CLAIM, id: 'b1' }, 120n)).toBe('taken');
  });
  it('a counted record read with its own key order and extra fields is put back as those bytes', async () => {
    const origin = fakeOrigin();
    const odd = JSON.stringify({
      counted: '120',
      status: 'counted',
      floor: '101',
      choice: 2,
      at: 7,
      id: 'n1',
      v: 1,
      note: 'kept',
    });
    origin.items.set(KEY, odd);
    const a = await ready(origin.tab());
    expect(await a.take(KEY, Y, 125n)).toBe('taken');
    expect(await a.clear(KEY, 'y1')).toBe(true);
    expect(origin.items.get(KEY)).toBe(odd);
  });
  it("REVERTED after Y's hash was marked: N back unchanged (never Y's hash); the mark kept `after`", async () => {
    const { origin, a } = await overCounted();
    // The page marks with its own copy of the claim, which has no `after`: the stored one stays.
    expect(await a.mark(KEY, 'y1', { ...Y, status: 'sent', hash: '0x9' })).toBe(true);
    expect(a.read(KEY)).toEqual({
      kind: 'held',
      claim: { ...Y, status: 'sent', hash: '0x9', after: N },
    });
    expect(await a.clear(KEY, 'y1')).toBe(true);
    expect(origin.items.get(KEY)).toBe(N_RAW);
    const b = await ready(origin.tab());
    expect(await b.take(KEY, { ...CLAIM, id: 'b1' }, 119n)).toBe('behind');
  });
  it("Y settles at M >= N: Y's own fields, counted(M); below N (kept safe): counted at N's block", async () => {
    const { a } = await overCounted();
    expect(await a.settle(KEY, 'y1', 140n)).toBe(true);
    expect(a.read(KEY)).toEqual({
      kind: 'counted',
      claim: { ...Y, status: 'counted', counted: '140' },
    });
    const again = await overCounted();
    expect(await again.a.settle(KEY, 'y1', 110n)).toBe(true);
    expect(again.a.read(KEY)).toEqual({
      kind: 'counted',
      claim: { ...Y, status: 'counted', counted: '120' },
    });
    // The same id still keeps the larger block.
    expect(await again.a.settle(KEY, 'y1', 115n)).toBe(false);
    expect(await again.a.settle(KEY, 'y1', 150n)).toBe(true);
    expect(again.a.read(KEY)).toMatchObject({ kind: 'counted', claim: { counted: '150' } });
  });
  it('Allow another vote on Y (the person): N back too; below N behind; at or above N taken once', async () => {
    const { origin, a } = await overCounted();
    const seen = seenClaim(KEY, a.read(KEY));
    if (!seen) throw new Error('seen');
    // The recovery's compare matches the record as shown, `after` inside it.
    expect(stillSeen(seen, KEY, a.read(KEY))).toBe(true);
    expect(await a.clear(KEY, seenTarget(seen))).toBe(true);
    expect(origin.items.get(KEY)).toBe(N_RAW);
    // Counted locks nothing: Vote is offered, as the dialog promised.
    expect(claimedAlready(a, KEY)).toBe(false);
    const b = await ready(origin.tab());
    expect(await b.take(KEY, { ...CLAIM, id: 'b1' }, 119n)).toBe('behind');
    expect(await b.take(KEY, { ...CLAIM, id: 'b1' }, 121n)).toBe('taken');
    expect(await b.take(KEY, { ...CLAIM, id: 'b2' }, 121n)).toBe('held');
  });
  it('deleted outright: an attempt with nothing behind it, a counted record itself, an unreadable one', () => {
    expect(cleared('zz', { kind: 'held', claim: { ...Y, after: N } })).toBeUndefined();
    expect(cleared('y1', { kind: 'held', claim: Y })).toEqual({ next: undefined });
    const shownY = seenClaim(KEY, { kind: 'held', claim: Y });
    if (!shownY) throw new Error('shownY');
    expect(cleared(seenTarget(shownY), { kind: 'held', claim: Y })).toEqual({ next: undefined });
    const shownN = seenClaim(KEY, { kind: 'counted', claim: N });
    if (!shownN) throw new Error('shownN');
    expect(cleared(seenTarget(shownN), { kind: 'counted', claim: N })).toEqual({ next: undefined });
    expect(cleared('n1', { kind: 'counted', claim: N })).toBeUndefined();
    expect(cleared({ raw: '{' }, { kind: 'unreadable', raw: '{' })).toEqual({ next: undefined });
  });
});

describe("memoryForgotten: this tab's own attempt, when the stored record has moved on", () => {
  const counted: CountedClaim = { ...CLAIM, id: 'x1', status: 'counted', counted: '9' };
  it('not sending, and nothing stored or a counted record: dropped', () => {
    expect(memoryForgotten({ claim: 'x1' }, { kind: 'none' })).toBe(true);
    expect(memoryForgotten({ claim: 'x1' }, { kind: 'counted', claim: counted })).toBe(true);
    expect(
      memoryForgotten({ claim: 'x1' }, { kind: 'counted', claim: { ...counted, id: 'n1' } }),
    ).toBe(true);
  });
  it('still sending, its own or another attempt held, unreadable or not known: kept', () => {
    expect(memoryForgotten({ claim: 'x1', sending: true }, { kind: 'none' })).toBe(false);
    expect(memoryForgotten({ claim: 'x1' }, { kind: 'held', claim: { ...CLAIM, id: 'y1' } })).toBe(
      false,
    );
    expect(memoryForgotten({ claim: 'x1' }, { kind: 'held', claim: { ...CLAIM, id: 'x1' } })).toBe(
      false,
    );
    expect(memoryForgotten({ claim: 'x1' }, { kind: 'unreadable', raw: '{' })).toBe(false);
    expect(memoryForgotten({ claim: 'x1' }, { kind: 'unknown', why: 'loading' })).toBe(false);
    expect(memoryForgotten({}, { kind: 'none' })).toBe(false);
  });
});

describe('a store that could not be used is read again by itself; voting stays locked until then (issue 138)', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  /**
   * A factory over `items` whose n-th open answers as `plan[n]` says, and every later one at once:
   * `late` answers only after `lateMs`; `hang` opens a database whose transactions never end.
   */
  function plannedFactory(items: Map<string, string>, plan: ('late' | 'hang')[], lateMs = 0) {
    let opens = 0;
    const closed: number[] = [];
    const factory = {
      open() {
        const n = opens++;
        const how = plan[n];
        const db = {
          onclose: null,
          onversionchange: null,
          objectStoreNames: { contains: () => true },
          close: () => closed.push(n),
          transaction() {
            const tx = {
              oncomplete: null as (() => void) | null,
              onerror: null,
              onabort: null,
              abort() {},
              objectStore: () => ({
                getAllKeys: () => ({ result: [...items.keys()] }),
                getAll: () => ({ result: [...items.values()] }),
              }),
            };
            if (how !== 'hang') queueMicrotask(() => tx.oncomplete?.());
            return tx;
          },
        };
        const req = {
          result: db,
          onupgradeneeded: null,
          onblocked: null,
          onerror: null,
          onsuccess: null as (() => void) | null,
        };
        if (how === 'late') setTimeout(() => req.onsuccess?.(), lateMs);
        else queueMicrotask(() => req.onsuccess?.());
        return req;
      },
    };
    return { factory: factory as unknown as IDBFactory, opens: () => opens, closed };
  }
  /** A backend that is down (`o.down`) or reads `items`, counting its reads. */
  function countingBackend(items: Map<string, string>) {
    const o: { down?: Unavailable | undefined; reads: number } = { reads: 0 };
    const backend: ClaimBackend = {
      async readAll() {
        o.reads++;
        return o.down ?? new Map(items);
      },
      async writeIf() {
        return o.down ?? 'refused';
      },
    };
    return { backend, o };
  }

  it('an open that answers after the time limit: locked and said (timeout), then read again by itself', async () => {
    vi.useFakeTimers();
    const items = new Map([[KEY, entryRaw(CLAIM)]]);
    const { factory, opens, closed } = plannedFactory(items, ['late'], OPEN_TIMEOUT_MS + 500);
    const claims = claimStore(idbBackend(factory), undefined);
    const told: boolean[] = [];
    claims.subscribe((_before, mine) => told.push(mine), new AbortController().signal);
    expect(claims.read(KEY)).toEqual({ kind: 'unknown', why: 'loading' });
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
    expect(claims.read(KEY)).toEqual({ kind: 'unknown', why: 'timeout' });
    // The late open lands: closed, never used; the copy is still unknown (voting locked).
    await vi.advanceTimersByTimeAsync(500);
    expect(closed).toEqual([0]);
    expect(claims.read(KEY)).toEqual({ kind: 'unknown', why: 'timeout' });
    // Read again by itself, with no Check again and no return to the tab.
    await vi.advanceTimersByTimeAsync(CLAIM_RETRY_FIRST_MS - 500);
    expect(opens()).toBe(2);
    expect(claims.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
    expect(told).toEqual([false, false]);
  });

  it('a read whose transaction never ends: not `loading` for good; timeout, then read again on a new connection', async () => {
    vi.useFakeTimers();
    const items = new Map<string, string>();
    const { factory, opens, closed } = plannedFactory(items, ['hang']);
    const claims = claimStore(idbBackend(factory), undefined);
    expect(claims.read(KEY)).toEqual({ kind: 'unknown', why: 'loading' });
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1);
    expect(claims.read(KEY)).toEqual({ kind: 'unknown', why: 'loading' });
    await vi.advanceTimersByTimeAsync(1);
    expect(claims.read(KEY)).toEqual({ kind: 'unknown', why: 'timeout' });
    // The connection the read gave up on is closed, not left open (one more per retry otherwise).
    expect(closed).toEqual([0]);
    await vi.advanceTimersByTimeAsync(CLAIM_RETRY_FIRST_MS);
    // The connection whose transaction never ended is not reused.
    expect(opens()).toBe(2);
    expect(claims.read(KEY)).toEqual({ kind: 'none' });
  });

  it('still down: read again with a growing wait (at most the stated one), and no take while unknown', async () => {
    vi.useFakeTimers();
    const items = new Map<string, string>();
    const { backend, o } = countingBackend(items);
    o.down = 'failed';
    const claims = claimStore(backend, undefined);
    await claims.refresh();
    expect(o.reads).toBe(1);
    expect(await claims.take(KEY, CLAIM, undefined)).toBe('failed');
    let wait = CLAIM_RETRY_FIRST_MS;
    for (let n = 2; n <= 10; n++) {
      await vi.advanceTimersByTimeAsync(wait - 1);
      expect(o.reads).toBe(n - 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(o.reads).toBe(n);
      expect(claims.read(KEY)).toEqual({ kind: 'unknown', why: 'failed' });
      wait = Math.min(wait * 2, CLAIM_RETRY_MOST_MS);
    }
    expect(wait).toBe(CLAIM_RETRY_MOST_MS);
    // Usable again: the next read finds it, and then nothing more is read by itself.
    o.down = undefined;
    await vi.advanceTimersByTimeAsync(wait);
    expect(claims.read(KEY)).toEqual({ kind: 'none' });
    const reads = o.reads;
    await vi.advanceTimersByTimeAsync(10 * CLAIM_RETRY_MOST_MS);
    expect(o.reads).toBe(reads);
  });

  it('Check again while a read waits: the waiting one is dropped (one read, not two)', async () => {
    vi.useFakeTimers();
    const { backend, o } = countingBackend(new Map());
    o.down = 'timeout';
    const claims = claimStore(backend, undefined);
    await claims.refresh();
    await vi.advanceTimersByTimeAsync(CLAIM_RETRY_FIRST_MS / 2);
    await claims.refresh();
    expect(o.reads).toBe(2);
    await vi.advanceTimersByTimeAsync(CLAIM_RETRY_FIRST_MS / 2);
    expect(o.reads).toBe(2);
  });

  it('`recovered` only when the store read itself (retry, another tab) and is usable again after it could not be used', async () => {
    vi.useFakeTimers();
    const { backend, o } = countingBackend(new Map());
    let heard = () => {};
    const claims = claimStore(backend, { post: () => {}, listen: (h) => (heard = h) });
    const told: [boolean, boolean][] = [];
    claims.subscribe(
      (_b, mine, recovered) => told.push([mine, recovered]),
      new AbortController().signal,
    );
    // The first read (after `loading`): the poll's own read is current.
    await claims.refresh();
    // Down, then its own retry still down: not recovered.
    o.down = 'timeout';
    await claims.refresh();
    await vi.advanceTimersByTimeAsync(CLAIM_RETRY_FIRST_MS);
    // Its own retry finds it usable: recovered (the listener reads the poll).
    o.down = undefined;
    await vi.advanceTimersByTimeAsync(2 * CLAIM_RETRY_FIRST_MS);
    expect(told).toEqual([
      [false, false],
      [false, false],
      [false, false],
      [false, true],
    ]);
    // Down; Check again (or a return) finds it usable: not recovered (it reads the poll itself).
    told.length = 0;
    o.down = 'failed';
    await claims.refresh();
    o.down = undefined;
    await claims.refresh();
    // Down; another tab's message finds it usable: recovered. Usable to usable: not.
    o.down = 'blocked';
    await claims.refresh();
    o.down = undefined;
    heard();
    await vi.advanceTimersByTimeAsync(0);
    heard();
    await vi.advanceTimersByTimeAsync(0);
    expect(told).toEqual([
      [false, false],
      [false, false],
      [false, false],
      [false, true],
      [false, false],
    ]);
  });

  it('no IndexedDB at all (missing): never read again by itself', async () => {
    vi.useFakeTimers();
    const { backend, o } = countingBackend(new Map());
    o.down = 'missing';
    const claims = claimStore(backend, undefined);
    await claims.refresh();
    await vi.advanceTimersByTimeAsync(10 * CLAIM_RETRY_MOST_MS);
    expect(o.reads).toBe(1);
    expect(claims.read(KEY)).toEqual({ kind: 'unknown', why: 'missing' });
  });
});
