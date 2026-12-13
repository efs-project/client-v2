import { describe, expect, it, vi } from 'vitest';
import {
  attemptId,
  browserClaims,
  CLAIM_KEY,
  chainWentBack,
  claimedAlready,
  claimedBefore,
  claimIn,
  claimKey,
  claimMismatch,
  claimsChanged,
  memoryForgotten,
  refusedClear,
  seenClaim,
  seenTarget,
  stillSeen,
  type VoteClaim,
  withClaim,
} from './vote-claim.ts';

const KEY = claimKey(31337, '0xC0FFee', '0xAB', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8');
const CLAIM: VoteClaim = { v: 1, id: 'a1', at: 1, status: 'asked', choice: 2, floor: '101' };

/**
 * A Window with just localStorage (refusing writes when `full`) shared by every tab made from the
 * same `items`, and Web Locks unless `locks: false` (or `locks: 'throws'`: the request fails).
 */
function fakeTab(
  items = new Map<string, string>(),
  o: { full?: boolean; locks?: boolean | 'throws'; insecure?: true; writes?: 'throw' } = {},
) {
  const storage = {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => {
      if (o.full || o.writes) throw new DOMException('full', 'QuotaExceededError');
      items.set(k, v);
    },
    removeItem: (k: string) => {
      if (o.writes) throw new DOMException('refused', 'SecurityError');
      items.delete(k);
    },
  };
  const held: string[] = [];
  const locks = {
    async request<T>(name: string, _opts: unknown, fn: () => T): Promise<T> {
      if (o.locks === 'throws') throw new DOMException('no', 'SecurityError');
      held.push(name);
      return fn();
    },
  };
  const win = {
    localStorage: storage,
    isSecureContext: o.insecure !== true,
    navigator: o.locks === false ? {} : { locks },
  } as unknown as Window;
  return { claims: browserClaims(win), items, held };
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

describe('claimIn: fail closed', () => {
  it('none stored, or none for this key: none', () => {
    expect(claimIn(null, KEY)).toEqual({ kind: 'none' });
    expect(claimIn(JSON.stringify({ other: CLAIM }), KEY)).toEqual({ kind: 'none' });
  });
  it('a claim reads back as stored', () => {
    expect(claimIn(withClaim(null, KEY, CLAIM), KEY)).toEqual({ kind: 'held', claim: CLAIM });
    const sent = { ...CLAIM, status: 'sent', hash: '0x12' } as const;
    expect(claimIn(withClaim(null, KEY, sent), KEY)).toEqual({ kind: 'held', claim: sent });
    const retract = { ...CLAIM, choice: 'retract' } as const;
    expect(claimIn(withClaim(null, KEY, retract), KEY)).toEqual({ kind: 'held', claim: retract });
  });
  it('a value this page cannot parse is a claim, for every key', () => {
    for (const raw of ['{', '[]', '"x"', 'null'])
      expect(claimIn(raw, KEY)).toEqual({ kind: 'unreadable', raw });
    for (const bad of [
      { ...CLAIM, v: 2 },
      { ...CLAIM, id: '' },
      { ...CLAIM, status: 'done' },
      { ...CLAIM, choice: -1 },
      { ...CLAIM, floor: 'soon' },
      { ...CLAIM, hash: 5 },
      'yes',
    ]) {
      const raw = JSON.stringify({ [KEY]: bad });
      expect(claimIn(raw, KEY)).toEqual({ kind: 'unreadable', raw });
    }
  });
  it('clearing the last entry stores nothing; clearing an unreadable value clears it whole', () => {
    expect(withClaim(withClaim(null, KEY, CLAIM), KEY, undefined)).toBeNull();
    const two = withClaim(withClaim(null, KEY, CLAIM), 'other', CLAIM);
    expect(claimIn(withClaim(two, KEY, undefined), 'other').kind).toBe('held');
    expect(withClaim('{', KEY, undefined)).toBeNull();
    expect(() => withClaim('{', KEY, CLAIM)).toThrow();
  });
});

describe('browserClaims', () => {
  it('takes a claim once, under the lock; a second take (another tab, a reload) finds it held', async () => {
    const items = new Map<string, string>();
    const a = fakeTab(items);
    const b = fakeTab(items);
    expect(await a.claims.take(KEY, CLAIM)).toBe('taken');
    expect(await b.claims.take(KEY, { ...CLAIM, id: 'b1' })).toBe('held');
    expect(a.held).toEqual([CLAIM_KEY]);
    expect(b.held).toEqual([CLAIM_KEY]);
    expect(b.claims.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
    // Another account is not locked by it, and its entry leaves this one alone.
    const other = claimKey(31337, '0xc0ffee', '0xab', '0x02');
    expect(await b.claims.take(other, { ...CLAIM, id: 'b2' })).toBe('taken');
    expect(a.claims.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
  });
  it('no Web Locks, or a lock request that fails: nothing taken, marked or cleared (fail closed)', async () => {
    for (const locks of [false, 'throws'] as const) {
      const { claims, items } = fakeTab(new Map(), { locks });
      expect(await claims.take(KEY, CLAIM)).toBe('nolock');
      expect(items.has(CLAIM_KEY)).toBe(false);
      items.set(CLAIM_KEY, JSON.stringify({ [KEY]: CLAIM }));
      expect(await claims.mark(KEY, 'a1', { ...CLAIM, status: 'sent' })).toBe(false);
      expect(await claims.clear(KEY, 'a1')).toBe(false);
      expect(claims.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
    }
  });
  it('storage refusing the write: failed (nothing may be sent)', async () => {
    const { claims } = fakeTab(new Map(), { full: true });
    expect(await claims.take(KEY, CLAIM)).toBe('failed');
    expect(claims.read(KEY)).toEqual({ kind: 'none' });
  });
  it('an unreadable stored value is held, until the recovery clears it whole', async () => {
    const { claims, items } = fakeTab();
    items.set(CLAIM_KEY, 'not json');
    expect(claims.read(KEY)).toEqual({ kind: 'unreadable', raw: 'not json' });
    expect(await claims.take(KEY, CLAIM)).toBe('held');
    // An attempt's own clear can't remove what it can't read, nor can another unreadable value's.
    expect(await claims.clear(KEY, 'a1')).toBe(false);
    expect(await claims.clear(KEY, { raw: 'not json either' })).toBe(false);
    expect(await claims.clear(KEY, { raw: 'not json' })).toBe(true);
    expect(items.has(CLAIM_KEY)).toBe(false);
    expect(await claims.take(KEY, CLAIM)).toBe('taken');
  });
  it('mark and clear apply only to the attempt that still holds the entry', async () => {
    const { claims } = fakeTab();
    expect(await claims.mark(KEY, 'a1', { ...CLAIM, status: 'sent', hash: '0x12' })).toBe(false);
    expect(claims.read(KEY)).toEqual({ kind: 'none' });
    await claims.take(KEY, CLAIM);
    expect(await claims.mark(KEY, 'zz', { ...CLAIM, status: 'sent' })).toBe(false);
    expect(await claims.mark(KEY, 'a1', { ...CLAIM, status: 'sent', hash: '0x12' })).toBe(true);
    expect(claims.read(KEY)).toMatchObject({
      kind: 'held',
      claim: { id: 'a1', status: 'sent', hash: '0x12' },
    });
    expect(await claims.clear(KEY, 'zz')).toBe(false);
    expect(await claims.clear(KEY, 'a1')).toBe(true);
    expect(claims.read(KEY)).toEqual({ kind: 'none' });
  });
  it("tab A asks, the person recovers, tab B asks, then A's old rejection arrives: B's claim stands", async () => {
    const items = new Map<string, string>();
    const a = fakeTab(items);
    const b = fakeTab(items);
    const asked = { ...CLAIM, id: 'tab-a' };
    expect(await a.claims.take(KEY, asked)).toBe('taken');
    // The person's recovery clears the entry they were shown (A's).
    expect(await b.claims.clear(KEY, 'tab-a')).toBe(true);
    const newer = { ...CLAIM, id: 'tab-b', at: 2 };
    expect(await b.claims.take(KEY, newer)).toBe('taken');
    // A's wallet finally answers: refused (clear), or with a hash (mark). Neither touches B's.
    expect(await a.claims.clear(KEY, 'tab-a')).toBe(false);
    expect(await a.claims.mark(KEY, 'tab-a', { ...asked, status: 'sent', hash: '0x1' })).toBe(
      false,
    );
    expect(b.claims.read(KEY)).toEqual({ kind: 'held', claim: newer });
  });
  it('a storage event is about the claims for its key, or a cleared storage', () => {
    expect(claimsChanged({ key: CLAIM_KEY } as StorageEvent)).toBe(true);
    expect(claimsChanged({ key: null } as StorageEvent)).toBe(true);
    expect(claimsChanged({ key: 'efs-wallet' } as StorageEvent)).toBe(false);
  });
  it('no Web Locks because the page is not a secure context: insecure, told apart from an old browser', async () => {
    const plain = fakeTab(new Map(), { locks: false, insecure: true });
    expect(await plain.claims.take(KEY, CLAIM)).toBe('insecure');
    expect(plain.items.has(CLAIM_KEY)).toBe(false);
    expect(await fakeTab(new Map(), { locks: false }).claims.take(KEY, CLAIM)).toBe('nolock');
  });
});

describe('the recovery clears only the entry the person saw', () => {
  it('unchanged at confirm: the seen attempt is cleared', async () => {
    const { claims } = fakeTab();
    await claims.take(KEY, CLAIM);
    const seen = seenClaim(KEY, claims.read(KEY));
    expect(seen).toEqual({ key: KEY, id: 'a1', status: 'asked', hash: undefined });
    if (!seen) return;
    expect(stillSeen(seen, KEY, claims.read(KEY))).toBe(true);
    expect(await claims.clear(KEY, seenTarget(seen))).toBe(true);
    expect(claims.read(KEY)).toEqual({ kind: 'none' });
  });
  it("changed at confirm (another tab's newer claim): nothing is cleared, the newer claim stands", async () => {
    const items = new Map<string, string>();
    const a = fakeTab(items);
    const b = fakeTab(items);
    await a.claims.take(KEY, CLAIM);
    const seen = seenClaim(KEY, a.claims.read(KEY));
    if (!seen) throw new Error('nothing seen');
    // Meanwhile A's vote is resolved and B claims a newer one.
    await a.claims.clear(KEY, 'a1');
    const newer = { ...CLAIM, id: 'b1', at: 2 };
    await b.claims.take(KEY, newer);
    expect(stillSeen(seen, KEY, a.claims.read(KEY))).toBe(false);
    expect(await a.claims.clear(KEY, seenTarget(seen))).toBe(false);
    expect(b.claims.read(KEY)).toEqual({ kind: 'held', claim: newer });
  });
  it('changed at confirm (resolved): nothing seen any more', async () => {
    const { claims } = fakeTab();
    await claims.take(KEY, CLAIM);
    const seen = seenClaim(KEY, claims.read(KEY));
    if (!seen) throw new Error('nothing seen');
    await claims.clear(KEY, 'a1');
    expect(stillSeen(seen, KEY, claims.read(KEY))).toBe(false);
  });
  it('an unreadable value is seen as unreadable; a readable claim in its place is not it', () => {
    const seen = seenClaim(KEY, { kind: 'unreadable', raw: '{' });
    expect(seen).toEqual({ key: KEY, id: null, raw: '{' });
    if (!seen) return;
    expect(stillSeen(seen, KEY, { kind: 'unreadable', raw: '{' })).toBe(true);
    expect(stillSeen(seen, KEY, { kind: 'held', claim: CLAIM })).toBe(false);
    expect(stillSeen(seen, 'other', { kind: 'unreadable', raw: '{' })).toBe(false);
    expect(seenClaim(KEY, { kind: 'none' })).toBeUndefined();
  });
});

describe('claimedBefore: what was stored before another tab changed it', () => {
  it("from the event's oldValue, not the storage that already holds the new value", () => {
    const old = withClaim(null, KEY, CLAIM);
    expect(claimedBefore({ key: CLAIM_KEY, oldValue: old }, KEY)).toBe(true);
    expect(claimedBefore({ key: CLAIM_KEY, oldValue: null }, KEY)).toBe(false);
    expect(claimedBefore({ key: CLAIM_KEY, oldValue: withClaim(null, 'other', CLAIM) }, KEY)).toBe(
      false,
    );
    expect(claimedBefore({ key: CLAIM_KEY, oldValue: '{' }, KEY)).toBe(true);
    // Storage cleared whole: read again.
    expect(claimedBefore({ key: null, oldValue: null }, KEY)).toBe(true);
  });
});

describe('an unreadable value seen never clears a readable attempt put in its place', () => {
  it('the recovery of an unreadable value finds a readable claim there now: nothing cleared', async () => {
    const { claims, items } = fakeTab();
    items.set(CLAIM_KEY, 'not json');
    const seen = seenClaim(KEY, claims.read(KEY));
    if (!seen) throw new Error('nothing seen');
    items.set(CLAIM_KEY, JSON.stringify({ [KEY]: CLAIM }));
    expect(stillSeen(seen, KEY, claims.read(KEY))).toBe(false);
    expect(await claims.clear(KEY, seenTarget(seen))).toBe(false);
    expect(claims.read(KEY)).toEqual({ kind: 'held', claim: CLAIM });
  });
});

describe('two unreadable values are not the same attempt', () => {
  it('unreadable at open, another unreadable value at confirm: not seen, and nothing cleared', async () => {
    const items = new Map<string, string>();
    const a = fakeTab(items);
    const b = fakeTab(items);
    items.set(CLAIM_KEY, 'garbled at open');
    const seen = seenClaim(KEY, a.claims.read(KEY));
    if (!seen) throw new Error('nothing seen');
    // Meanwhile the stored bytes change, and are still unreadable (another tab, another build).
    items.set(CLAIM_KEY, JSON.stringify({ [KEY]: { ...CLAIM, v: 99 } }));
    expect(a.claims.read(KEY).kind).toBe('unreadable');
    expect(stillSeen(seen, KEY, a.claims.read(KEY))).toBe(false);
    expect(await a.claims.clear(KEY, seenTarget(seen))).toBe(false);
    expect(items.get(CLAIM_KEY)).toBe(JSON.stringify({ [KEY]: { ...CLAIM, v: 99 } }));
    // The identical bytes are the same entry: cleared whole.
    const again = seenClaim(KEY, b.claims.read(KEY));
    if (!again) throw new Error('nothing seen');
    expect(stillSeen(again, KEY, a.claims.read(KEY))).toBe(true);
    expect(await a.claims.clear(KEY, seenTarget(again))).toBe(true);
    expect(items.has(CLAIM_KEY)).toBe(false);
  });
});

describe('the recovery clears the attempt only as it was shown', () => {
  it('opened on X asked with no hash; X is then marked sent with a hash: not seen, clear refused, entry intact', async () => {
    const items = new Map<string, string>();
    const a = fakeTab(items);
    const b = fakeTab(items);
    await b.claims.take(KEY, CLAIM);
    const seen = seenClaim(KEY, a.claims.read(KEY));
    if (!seen) throw new Error('nothing seen');
    // The wallet answers in tab B: same attempt id, now sent, with its hash.
    const sent = { ...CLAIM, status: 'sent', hash: '0xabc' } as const;
    expect(await b.claims.mark(KEY, 'a1', sent)).toBe(true);
    expect(stillSeen(seen, KEY, a.claims.read(KEY))).toBe(false);
    expect(await a.claims.clear(KEY, seenTarget(seen))).toBe(false);
    expect(a.claims.read(KEY)).toEqual({ kind: 'held', claim: sent });
    // Seen again as it is now (the hash shown), the recovery may clear it.
    const now = seenClaim(KEY, a.claims.read(KEY));
    if (!now) throw new Error('nothing seen');
    expect(await a.claims.clear(KEY, seenTarget(now))).toBe(true);
    expect(a.claims.read(KEY)).toEqual({ kind: 'none' });
  });
  it('the automatic settlement (a matching read-back) still clears by attempt id alone', async () => {
    const { claims } = fakeTab();
    await claims.take(KEY, CLAIM);
    await claims.mark(KEY, 'a1', { ...CLAIM, status: 'sent', hash: '0xabc' });
    expect(await claims.clear(KEY, 'a1')).toBe(true);
  });
});

describe('claimMismatch: this tab holds its own attempt and another is stored', () => {
  it('another attempt or an unreadable value stored is a mismatch; the same attempt or none is not', () => {
    expect(claimMismatch('x1', { kind: 'held', claim: { ...CLAIM, id: 'y1' } })).toBe(true);
    expect(claimMismatch('x1', { kind: 'unreadable', raw: '{' })).toBe(true);
    expect(claimMismatch('x1', { kind: 'held', claim: { ...CLAIM, id: 'x1' } })).toBe(false);
    expect(claimMismatch('x1', { kind: 'none' })).toBe(false);
    // Nothing in memory here: a stored claim alone is recoverable as before.
    expect(claimMismatch(undefined, { kind: 'held', claim: CLAIM })).toBe(false);
    expect(claimMismatch(undefined, { kind: 'unreadable', raw: '{' })).toBe(false);
  });
});

describe("a recovery's clear refused: said, never silent, and the catch logged", () => {
  const seen = { key: KEY, id: CLAIM.id, status: CLAIM.status, hash: undefined } as const;
  it('a throwing Web Lock: not cleared, the lock catch logged, the entry still as seen: failed', async () => {
    const items = new Map<string, string>();
    await fakeTab(items).claims.take(KEY, CLAIM);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const tab = fakeTab(items, { locks: 'throws' });
    expect(await tab.claims.clear(KEY, seen)).toBe(false);
    expect(err.mock.calls[0]?.[0]).toMatch(/Web Lock request failed/);
    err.mockRestore();
    expect(refusedClear(seen, KEY, tab.claims.read(KEY))).toBe('failed');
  });
  it('a throwing storage write: not cleared, the storage catch logged, the entry still as seen: failed', async () => {
    const items = new Map<string, string>();
    await fakeTab(items).claims.take(KEY, CLAIM);
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const tab = fakeTab(items, { writes: 'throw' });
    expect(await tab.claims.clear(KEY, seen)).toBe(false);
    expect(err.mock.calls[0]?.[0]).toMatch(/storage refused/);
    err.mockRestore();
    expect(refusedClear(seen, KEY, tab.claims.read(KEY))).toBe('failed');
  });
  it('the entry changed meanwhile (resolved, or a newer claim): changed, nothing said', () => {
    expect(refusedClear(seen, KEY, { kind: 'none' })).toBe('changed');
    expect(refusedClear(seen, KEY, { kind: 'held', claim: { ...CLAIM, id: 'b2' } })).toBe(
      'changed',
    );
    expect(refusedClear(undefined, KEY, { kind: 'held', claim: CLAIM })).toBe('changed');
  });
});

describe("memoryForgotten: this tab's own attempt settled in another tab", () => {
  it('not sending and nothing stored for it now: dropped; sending, another attempt or unreadable stored: kept', () => {
    expect(memoryForgotten({ claim: 'x1' }, { kind: 'none' })).toBe(true);
    expect(memoryForgotten({ claim: 'x1', sending: true }, { kind: 'none' })).toBe(false);
    expect(memoryForgotten({ claim: 'x1' }, { kind: 'held', claim: { ...CLAIM, id: 'y1' } })).toBe(
      false,
    );
    expect(memoryForgotten({ claim: 'x1' }, { kind: 'held', claim: { ...CLAIM, id: 'x1' } })).toBe(
      false,
    );
    expect(memoryForgotten({ claim: 'x1' }, { kind: 'unreadable', raw: '{' })).toBe(false);
    expect(memoryForgotten({}, { kind: 'none' })).toBe(false);
  });
});

describe('claimedAlready: the early look before a network switch', () => {
  it('no store (a shared gateway) is no claim: the take that follows refuses', async () => {
    expect(claimedAlready(undefined, KEY)).toBe(false);
    const { claims } = fakeTab();
    expect(claimedAlready(claims, KEY)).toBe(false);
    await claims.take(KEY, CLAIM);
    expect(claimedAlready(claims, KEY)).toBe(true);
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
