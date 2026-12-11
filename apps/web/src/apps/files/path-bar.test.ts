import { link } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import { typedLink } from './path-bar.ts';

const SUBJECT = `0x${'ab'.repeat(32)}` as const;
const OBJECT = link({ kind: 'object', subject: SUBJECT });
const HREF = 'https://efs.example/app/#/humanode/';
const sep = { head: 'sep', isDefault: false } as const;
const mine = { head: 'sep', isDefault: true } as const;

describe('typedLink', () => {
  it('opens a bare link on the network in view, headless on the default one', () => {
    expect(typedLink('humanode/docs/', sep, HREF)).toEqual({
      kind: 'go',
      route: '#sep/humanode/docs/',
    });
    expect(typedLink(`  ${OBJECT} `, mine, HREF)).toEqual({ kind: 'go', route: `#/${OBJECT}` });
    // No network in view: the reader's default.
    expect(typedLink('humanode/', undefined, HREF)).toEqual({ kind: 'go', route: '#/humanode/' });
  });

  it('opens a fragment as written, with its own head', () => {
    expect(typedLink(`#11155111/${OBJECT}`, mine, HREF)).toEqual({
      kind: 'go',
      route: `#11155111/${OBJECT}`,
    });
    expect(typedLink('#/', sep, HREF)).toEqual({ kind: 'go', route: '#/' });
    expect(typedLink('#/~efs/app/files/', sep, HREF)).toEqual({
      kind: 'go',
      route: '#/~efs/app/files/',
    });
  });

  it("opens a copied link by its fragment, as the browser's address would hold it", () => {
    expect(typedLink(`https://other.example/x/#sep/${OBJECT}`, mine, HREF)).toEqual({
      kind: 'go',
      route: `#sep/${OBJECT}`,
    });
    expect(typedLink('http://127.0.0.1:6390/#/a b/', mine, HREF)).toEqual({
      kind: 'go',
      route: '#/a%20b/',
    });
  });

  it("refuses what the SDK's parser or the router refuses, and an address with no route", () => {
    for (const bad of [
      '~efs/o/nope',
      '~efs/zz',
      'a//b',
      '%ZZ',
      'efs://whitepapers',
      '#Sep!/x',
      '#efs-main',
      'https://efs.example/',
      'https://',
    ]) {
      expect(typedLink(bad, mine, HREF), bad).toEqual({ kind: 'invalid', why: 'not-link' });
    }
    expect(typedLink('   ', mine, HREF)).toEqual({ kind: 'invalid', why: 'empty' });
    expect(typedLink(`humanode/${'a'.repeat(9000)}`, mine, HREF)).toEqual({
      kind: 'invalid',
      why: 'too-long',
    });
  });
});
