import { describe, expect, it } from 'vitest';
import {
  formatRealmRoute,
  formatRoute,
  formatSharedRoute,
  LEGACY_FIRST_WORDS,
  MAX_ROUTE_CHARS,
  parseRoute,
  sameRoute,
} from './route.ts';

const at = (hash: string) => parseRoute(new URL(`https://x.test/${hash}`));
const LEDGER = `0x${'aB'.repeat(20)}`;
const ROOT = { kind: 'realm', head: undefined, link: '' };

describe('parseRoute', () => {
  it('reads no route, a bare slash and in-page anchors as the default chain root', () => {
    expect(at('')).toEqual(ROOT);
    expect(at('#')).toEqual(ROOT);
    expect(at('#/')).toEqual(ROOT);
    expect(at('#efs-main')).toEqual(ROOT);
  });

  it('reads a head-less link on the default chain, passing the SDK link through untouched', () => {
    expect(at('#/~efs/o/0xabc?lenses=0x1,0x2')).toEqual({
      kind: 'realm',
      head: undefined,
      link: '~efs/o/0xabc?lenses=0x1,0x2',
    });
    expect(at('#/photos/')).toEqual({ kind: 'realm', head: undefined, link: 'photos/' });
  });

  it('reads a chain head by short name or chain number', () => {
    expect(at('#sep/~efs/v/0x01')).toEqual({ kind: 'realm', head: 'sep', link: '~efs/v/0x01' });
    expect(at('#zksync-era/')).toEqual({ kind: 'realm', head: 'zksync-era', link: '' });
    expect(at('#31337/files/')).toEqual({ kind: 'realm', head: '31337', link: 'files/' });
  });

  it('refuses a head that is neither a short name nor a chain number', () => {
    for (const hash of ['#Sep/x', '#0/x', '#01/x', '#sep.eth/x', '#99999999999999999/x', '#-a/x'])
      expect(at(hash).kind, hash).toBe('malformed');
  });

  it('reads app routes under ~efs/app, handing the app the rest untouched', () => {
    expect(at('#/~efs/app/files/some%20dir/a.txt')).toEqual({
      kind: 'app',
      app: 'files',
      rest: 'some%20dir/a.txt',
    });
    expect(at('#/~efs/app/settings/')).toEqual({ kind: 'app', app: 'settings', rest: '' });
    expect(at('#/~efs/app/settings')).toEqual({ kind: 'app', app: 'settings', rest: '' });
    expect(at('#/~efs/app/x/').kind).toBe('malformed');
    expect(at('#/~efs/app/Files/').kind).toBe('malformed');
    expect(at('#/~efs/app/alice.eth/').kind).toBe('malformed');
  });

  it('reads the old realm form as narrowly as the old router did', () => {
    expect(at('#/r/sepolia/~efs/o/0xabc?lens=0x1')).toEqual({
      kind: 'legacy-realm',
      realm: { kind: 'alias', id: 'sepolia' },
      link: '~efs/o/0xabc?lens=0x1',
    });
    expect(at(`#/r/eip155:31337/${LEDGER}/~efs/v/0x01`)).toEqual({
      kind: 'legacy-realm',
      realm: { kind: 'full', chainId: 31337, ledger: LEDGER.toLowerCase() },
      link: '~efs/v/0x01',
    });
    // What the old router refused is a topic now, not a guess at an old link.
    expect(at('#/r/Sepolia/x')).toEqual({ kind: 'realm', head: undefined, link: 'r/Sepolia/x' });
    expect(at('#/r')).toEqual({ kind: 'realm', head: undefined, link: 'r' });
    expect(at('#/r/eip155:0/0x1/x').kind).toBe('realm');
    // With a head it is always a link.
    expect(at('#sep/r/sepolia/x')).toEqual({ kind: 'realm', head: 'sep', link: 'r/sepolia/x' });
  });

  it('reads the old app form as narrowly as the old router did', () => {
    expect(at('#/files')).toEqual({ kind: 'legacy-app', app: 'files', rest: '' });
    expect(at('#/files/a/b')).toEqual({ kind: 'legacy-app', app: 'files', rest: 'a/b' });
    expect(at('#/files?lenses=0x1').kind).toBe('realm');
    expect(at('#/filesystem/').kind).toBe('realm');
  });

  it('pins the shadowed first words: a new app id must not join them unnoticed', () => {
    expect(LEGACY_FIRST_WORDS).toEqual(['files', 'r']);
    for (const word of LEGACY_FIRST_WORDS) expect(at(`#/${word}/x/`).kind).toMatch(/^legacy-/);
  });

  it('refuses an over-long route visibly instead of truncating it', () => {
    expect(at(`#sep/${'a'.repeat(MAX_ROUTE_CHARS)}`)).toMatchObject({ kind: 'too-long' });
    expect(at(`#sep/~efs/o/0x1?lenses=${'0x'.padEnd(66, 'a').concat(',').repeat(64)}`).kind).toBe(
      'realm',
    );
  });
});

describe('formatRoute / formatRealmRoute / formatSharedRoute', () => {
  const sep = { head: 'sep', isDefault: false } as const;
  const home = { head: 'sep', isDefault: true } as const;

  it('round-trips app routes', () => {
    expect(formatRoute('files')).toBe('#/~efs/app/files/');
    expect(at(formatRoute('files', 'a/b'))).toEqual({ kind: 'app', app: 'files', rest: 'a/b' });
  });

  it('leaves the head out on the default chain, unless the link would read as an old form', () => {
    expect(formatRealmRoute(home, '~efs/o/0x1')).toBe('#/~efs/o/0x1');
    expect(formatRealmRoute(home)).toBe('#/');
    expect(formatRealmRoute(sep, '~efs/o/0x1')).toBe('#sep/~efs/o/0x1');
    for (const link of ['files/', 'files', 'r/sepolia/x', 'r?lenses=0x1']) {
      expect(formatRealmRoute(home, link)).toBe(`#sep/${link}`);
      expect(at(formatRealmRoute(home, link))).toEqual({ kind: 'realm', head: 'sep', link });
    }
    expect(formatRealmRoute(home, 'filesystem/')).toBe('#/filesystem/');
  });

  it('always writes the head into a shared link', () => {
    expect(formatSharedRoute(home, '~efs/o/0x1')).toBe('#sep/~efs/o/0x1');
    expect(formatSharedRoute({ head: '31337', isDefault: true })).toBe('#31337/');
  });
});

describe('sameRoute', () => {
  it('is the same route only when every field is', () => {
    for (const hash of [
      '#/a',
      '#sec/a',
      '#/~efs/app/files/x',
      '#/files/x',
      '#/r/mainnet/a',
      `#/r/eip155:1/${LEDGER}/a`,
      '#!bad/a',
      '#a',
    ])
      expect(sameRoute(at(hash), at(hash))).toBe(true);
    expect(sameRoute(at('#/a'), at('#/b'))).toBe(false);
    expect(sameRoute(at('#/a'), at('#sec/a'))).toBe(false);
    expect(sameRoute(at('#sec/a'), at('#xyz/a'))).toBe(false);
    expect(sameRoute(at('#/~efs/app/files/x'), at('#/~efs/app/files/y'))).toBe(false);
    expect(sameRoute(at('#/r/mainnet/a'), at('#/r/sepolia/a'))).toBe(false);
    expect(sameRoute(at(`#/r/eip155:1/${LEDGER}/a`), at(`#/r/eip155:2/${LEDGER}/a`))).toBe(false);
    // An in-page anchor is the root, never the link it was on.
    expect(sameRoute(at('#/a'), at('#an-anchor'))).toBe(false);
  });
});
