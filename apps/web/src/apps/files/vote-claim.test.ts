import { describe, expect, it, vi } from 'vitest';
import type { Unavailable } from './claim-db.ts';
import {
  attemptId,
  type ClaimBackend,
  type ClaimsBefore,
  chainWentBack,
  claimedAlready,
  claimKey,
  claimMismatch,
  claimStore,
  entryRaw,
  entryState,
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
    async writeIf(key, ok, next) {
      if (o.down) return o.down;
      if (!ok(items.get(key))) return 'refused';
      if (o.writes === 'abort') return 'failed';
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
    expect(await a.take(KEY, CLAIM)).toBe('taken');
    expect(await b.take(KEY, { ...CLAIM, id: 'b1' })).toBe('held');
    expect(b.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
    // The loser's attempt is never stored.
    expect(origin.items.get(KEY)).toBe(entryRaw(CLAIM));
    // Another account is not locked by it, and its record leaves this one alone.
    const other = claimKey(31337, '0xc0ffee', '0xab', '0x02');
    expect(await b.take(other, { ...CLAIM, id: 'b2' })).toBe('taken');
    expect(a.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
  });
  it('an unreadable record locks its own key only', async () => {
    const origin = fakeOrigin();
    origin.items.set(KEY, '{');
    const a = await ready(origin.tab());
    const other = claimKey(31337, '0xc0ffee', '0xab', '0x02');
    expect(a.read(KEY)).toEqual({ kind: 'unreadable', raw: '{' });
    expect(a.read(other)).toEqual({ kind: 'none' });
    expect(await a.take(other, CLAIM)).toBe('taken');
  });
  it("a tab hears another tab's take (a message carrying nothing) and shows it", async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    const b = await ready(origin.tab());
    const heard: [ClaimsBefore, boolean][] = [];
    const mineToo: boolean[] = [];
    b.subscribe((before, mine) => heard.push([before, mine]), new AbortController().signal);
    a.subscribe((_, mine) => mineToo.push(mine), new AbortController().signal);
    await a.take(KEY, CLAIM);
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
      expect(await a.take(KEY, CLAIM)).toBe(down);
      expect(origin.items.has(KEY)).toBe(false);
    }
  });
  it('a write aborted after its condition passed: failed, nothing taken, marked or cleared', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    origin.o.writes = 'abort';
    expect(await a.take(KEY, CLAIM)).toBe('failed');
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
    expect(await a.take(KEY, CLAIM)).toBe('held');
    // An attempt's own clear can't remove what it can't read, nor can another unreadable value's.
    expect(await a.clear(KEY, 'a1')).toBe(false);
    expect(await a.clear(KEY, { raw: 'not json either' })).toBe(false);
    expect(await a.clear(KEY, { raw: 'not json' })).toBe(true);
    expect(origin.items.has(KEY)).toBe(false);
    expect(await a.take(KEY, CLAIM)).toBe('taken');
  });
  it('mark and clear apply only to the attempt that still holds the record', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    expect(await a.mark(KEY, 'a1', { ...CLAIM, status: 'sent', hash: '0x12' })).toBe(false);
    expect(a.read(KEY)).toEqual({ kind: 'none' });
    await a.take(KEY, CLAIM);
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
    expect(await a.take(KEY, asked)).toBe('taken');
    expect(await b.clear(KEY, 'tab-a')).toBe(true);
    const newer = { ...CLAIM, id: 'tab-b', at: 2 };
    expect(await b.take(KEY, newer)).toBe('taken');
    expect(await a.clear(KEY, 'tab-a')).toBe(false);
    expect(await a.mark(KEY, 'tab-a', { ...asked, status: 'sent', hash: '0x1' })).toBe(false);
    expect(b.read(KEY)).toEqual({ kind: 'held', claim: newer });
  });
});

describe('the recovery clears only the entry the person saw', () => {
  it('unchanged at confirm: the seen attempt is cleared', async () => {
    const a = await ready(fakeOrigin().tab());
    await a.take(KEY, CLAIM);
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
    await a.take(KEY, CLAIM);
    const seen = seenClaim(KEY, a.read(KEY));
    if (!seen) throw new Error('nothing seen');
    await a.clear(KEY, 'a1');
    const newer = { ...CLAIM, id: 'b1', at: 2 };
    await b.take(KEY, newer);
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
    await b.take(KEY, CLAIM);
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
    await a.take(KEY, CLAIM);
    await a.mark(KEY, 'a1', { ...CLAIM, status: 'sent', hash: '0xabc' });
    expect(await a.clear(KEY, 'a1')).toBe(true);
  });
});

describe('a refused recovery clear is said, not closed silently', () => {
  it('the store aborting the clear: not cleared, logged, and refusedClear says failed', async () => {
    const origin = fakeOrigin();
    const a = await ready(origin.tab());
    await a.take(KEY, CLAIM);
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
    await a.take(KEY, CLAIM);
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
