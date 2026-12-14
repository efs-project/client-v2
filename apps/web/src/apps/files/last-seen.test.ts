// last-seen.ts: the record's key, its checks (a record this client didn't write as it is is never
// half-used), its size rule (a piece over the cap is left out, never cut) and its context rule (a
// record for another place, reader, Lens or deployment is replaced, never mixed).

import { describe, expect, it } from 'vitest';
import {
  deploymentId,
  LAST_SEEN_RECORD_MAX_BYTES,
  type LastSeenBase,
  type LastSeenLook,
  type LastSeenRecord,
  lookupKey,
  parseRecord,
  recordBytes,
  sameBase,
  withPart,
} from './last-seen.ts';

const NOW = Date.UTC(2026, 11, 14, 12);
const BASE: LastSeenBase = {
  deployment: deploymentId({ chainId: 1, realmId: '0xRealm', ledger: '0xLedger' }),
  lens: ['0xaa', '0xbb'],
  reader: '',
  place: 'path:humanode',
};
const LOOK: LastSeenLook = {
  poll: '0xpoll|0xaa',
  at: 'path:humanode',
  target: '0xrev',
  label: 'Humanode',
  theme: new Uint8Array([123, 125]),
  images: [{ names: 'themes/grid.svg', bytes: new Uint8Array([60, 115]) }],
  seenAt: NOW,
};

const stored = (over: Partial<LastSeenRecord> = {}): LastSeenRecord => ({
  v: 1,
  seenAt: NOW,
  ...BASE,
  ...over,
});

describe('lookupKey: where a record is found', () => {
  const at = {
    chainId: 3133773,
    core: '0xCORE',
    link: 'humanode/',
    reader: undefined,
    lens: ['0xAA'],
  };
  it('is the same for the same context, whatever the case of addresses', () => {
    expect(lookupKey(at)).toBe(lookupKey({ ...at, core: '0xcore', lens: ['0xaa'] }));
  });
  it('differs for every part: chain, ledger, link, reader and Lens', () => {
    const k = lookupKey(at);
    expect(lookupKey({ ...at, chainId: 1 })).not.toBe(k);
    expect(lookupKey({ ...at, core: '0xother' })).not.toBe(k);
    expect(lookupKey({ ...at, link: 'humanode/themes/' })).not.toBe(k);
    expect(lookupKey({ ...at, reader: '0xF39F' })).not.toBe(k);
    expect(lookupKey({ ...at, lens: ['0xbb'] })).not.toBe(k);
    expect(lookupKey({ ...at, lens: undefined })).not.toBe(k);
  });
});

describe('sameBase: a record is for exactly this context', () => {
  it('agrees only when deployment, reader, place and Lens (in order) all agree', () => {
    expect(sameBase(stored(), BASE)).toBe(true);
    expect(sameBase(stored(), { ...BASE, deployment: 'other' })).toBe(false);
    expect(sameBase(stored(), { ...BASE, reader: '0xf39f' })).toBe(false);
    expect(sameBase(stored(), { ...BASE, place: 'path:humanode/themes' })).toBe(false);
    expect(sameBase(stored(), { ...BASE, lens: ['0xbb', '0xaa'] })).toBe(false);
    expect(sameBase(stored(), { ...BASE, lens: ['0xaa'] })).toBe(false);
  });
});

describe('parseRecord: only what this client writes, whole', () => {
  it('keeps a record it wrote', () => {
    const r = stored({ look: LOOK });
    expect(parseRecord(r)).toEqual(r);
  });
  it('refuses a newer or unknown version, or not an object', () => {
    expect(parseRecord({ ...stored(), v: 2 })).toBeUndefined();
    expect(parseRecord('{"v":1}')).toBeUndefined();
    expect(parseRecord(null)).toBeUndefined();
    expect(parseRecord([stored()])).toBeUndefined();
  });
  it('refuses the whole record when any piece is wrong (never half-used)', () => {
    // A theme given as text (CSS, say) instead of the file's bytes.
    expect(parseRecord(stored({ look: { ...LOOK, theme: 'body{}' } as never }))).toBeUndefined();
    expect(
      parseRecord(stored({ look: { ...LOOK, images: [{ names: 'x', bytes: 'y' }] } as never })),
    ).toBeUndefined();
    // Anything this client doesn't write: an older build's poll counts, say.
    expect(parseRecord({ ...stored(), polls: {} })).toBeUndefined();
    expect(
      parseRecord(
        stored({
          wiki: { kind: 'front', target: '0x1', text: 'x', truncated: false, seenAt: NOW },
        }),
      ),
      'a front page names its poll',
    ).toBeUndefined();
    expect(parseRecord({ ...stored(), lens: '0xaa' })).toBeUndefined();
  });
  it('refuses a time from the future (a record written by hand)', () => {
    expect(parseRecord(stored({ seenAt: Date.now() + 86_400_000 }))).toBeUndefined();
  });
  it('refuses a record over the size cap', () => {
    const big = new Uint8Array(LAST_SEEN_RECORD_MAX_BYTES);
    expect(parseRecord(stored({ look: { ...LOOK, theme: big } }))).toBeUndefined();
  });
});

describe('withPart: one piece in, for one context, within the cap', () => {
  it('starts a record for the context, and adds pieces to it', () => {
    const one = withPart(undefined, BASE, { kind: 'look', look: LOOK }, NOW);
    expect(one).toMatchObject({ v: 1, ...BASE, look: LOOK });
    const wiki = {
      kind: 'readme',
      target: '0xf',
      text: 'hi',
      truncated: false,
      seenAt: NOW,
    } as const;
    const two = withPart(one, BASE, { kind: 'wiki', wiki }, NOW + 1);
    expect(two?.look).toEqual(LOOK);
    expect(two?.wiki).toEqual(wiki);
    expect(two?.seenAt).toBe(NOW + 1);
  });
  it('replaces a record for another context rather than mixing them', () => {
    const theirs = stored({ reader: '0xf39f', look: LOOK });
    const wiki = {
      kind: 'readme',
      target: '0xf',
      text: 'hi',
      truncated: false,
      seenAt: NOW,
    } as const;
    const mine = withPart(theirs, BASE, { kind: 'wiki', wiki }, NOW);
    expect(mine?.reader).toBe('');
    expect(mine?.look).toBeUndefined();
  });
  it('leaves out a piece that would take the record over the cap (never cut short), and the one it replaces', () => {
    const one = withPart(undefined, BASE, { kind: 'look', look: LOOK }, NOW);
    const text = 'x'.repeat(LAST_SEEN_RECORD_MAX_BYTES);
    const wiki = { kind: 'readme', target: '0xf', text, truncated: false, seenAt: NOW } as const;
    const small = { ...wiki, text: 'old' };
    const had = withPart(one, BASE, { kind: 'wiki', wiki: small }, NOW);
    const over = withPart(had, BASE, { kind: 'wiki', wiki }, NOW);
    // The fresh page is too large to keep, and the old one is not shown again either.
    expect(over?.wiki).toBeUndefined();
    expect(over?.look).toEqual(LOOK);
    // A new theme too large to keep: the old theme goes.
    const big = { ...LOOK, theme: new Uint8Array(LAST_SEEN_RECORD_MAX_BYTES) };
    expect(withPart(one, BASE, { kind: 'look', look: big }, NOW)?.look).toBeUndefined();
    const fits = withPart(one, BASE, { kind: 'wiki', wiki: { ...wiki, text: 'hello' } }, NOW);
    expect(fits?.wiki?.text).toBe('hello');
    expect(recordBytes(fits as LastSeenRecord)).toBeLessThan(LAST_SEEN_RECORD_MAX_BYTES);
  });
  it('drops a piece no longer there, and only from a record for this context', () => {
    const wiki = {
      kind: 'readme',
      target: '0xf',
      text: 'hi',
      truncated: false,
      seenAt: NOW,
    } as const;
    const one = stored({ look: LOOK, wiki });
    const dropped = withPart(one, BASE, { kind: 'drop', part: 'look' }, NOW);
    expect(dropped?.look).toBeUndefined();
    expect(dropped?.wiki).toEqual(wiki);
    expect(withPart(one, { ...BASE, place: 'x' }, { kind: 'drop', part: 'look' }, NOW)).toBe(
      undefined,
    );
    expect(withPart(stored(), BASE, { kind: 'drop', part: 'look' }, NOW)).toBeUndefined();
  });
});
