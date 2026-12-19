import { describe, expect, it } from 'vitest';
import { captionKey, choiceTells } from './poll-tell.ts';

const A = `0x${'a1'.repeat(32)}` as const;
const B = `0x${'b2'.repeat(32)}` as const;

describe('choiceTells (issue 120)', () => {
  it('distinct captions: no tell at all (quiet)', () => {
    expect(
      choiceTells([
        { label: 'Paper', target: A },
        { label: 'Dawn', target: B },
        { label: 'Night' },
      ]),
    ).toEqual([undefined, undefined, undefined]);
  });

  it('/1 same caption, two revisions: each its revision, shortened, the whole one kept', () => {
    expect(
      choiceTells([
        { label: 'Community', target: A },
        { label: 'Paper' },
        { label: 'Community', target: B },
      ]),
    ).toEqual([
      { by: 'value', short: { kind: 'id', text: '0xa1a1…a1a1' }, full: { kind: 'id', text: A } },
      undefined,
      { by: 'value', short: { kind: 'id', text: '0xb2b2…b2b2' }, full: { kind: 'id', text: B } },
    ]);
  });

  it('/2 same caption: each its exact value (text cut short, ids shortened)', () => {
    const long = 'A community look with a very long name indeed';
    const tells = choiceTells([
      { label: 'Community', value: { kind: 'text', text: long } },
      { label: 'Community', value: { kind: 'revision', id: A } },
      { label: 'Community', value: { kind: 'address', address: `0x${'cd'.repeat(20)}` as const } },
    ]);
    expect(tells.map((t) => (t?.by === 'value' ? t.short.text : t))).toEqual([
      'A community look with a …',
      '0xa1a1…a1a1',
      '0xcdcd…cdcd',
    ]);
    expect(tells[0]).toMatchObject({ full: { kind: 'text', text: long } });
  });

  it('shortened forms that read the same: the whole values instead', () => {
    const C = `0xa1a1${'00'.repeat(28)}a1a1`;
    const tells = choiceTells([
      { label: 'Community', target: A },
      { label: 'Community', target: C },
    ]);
    expect(tells.map((t) => (t?.by === 'value' ? t.short.text : t))).toEqual([A, C]);
  });

  it('no value, or the same value twice: their place in the list', () => {
    expect(
      choiceTells([{ label: 'Paper' }, { label: 'Community', target: A }, { label: 'Community' }]),
    ).toEqual([
      undefined,
      { by: 'position', position: 2, full: { kind: 'id', text: A } },
      { by: 'position', position: 3 },
    ]);
    expect(
      choiceTells([
        { label: 'Community', target: A },
        { label: 'Community', target: A.toUpperCase().replace('0X', '0x') },
      ]).map((t) => t?.by),
    ).toEqual(['position', 'position']);
    // A /2 revision and a /2 record with one id are two values, but read the same.
    expect(
      choiceTells([
        { label: 'Community', value: { kind: 'revision', id: A } },
        { label: 'Community', value: { kind: 'record', id: A } },
      ]).map((t) => t?.by),
    ).toEqual(['position', 'position']);
  });

  it('captions that read the same count as the same (case, spacing, compatibility, invisibles)', () => {
    const key = captionKey('Community');
    for (const look of [
      'community',
      ' Community ',
      'Ｃｏｍｍｕｎｉｔｙ',
      'Commu\u200Bnity',
      'Community\u200F',
    ])
      expect(captionKey(look)).toBe(key);
    expect(captionKey('Commons')).not.toBe(key);
  });
});
