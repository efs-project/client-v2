import { describe, expect, it } from 'vitest';
import type { NavStep } from './navigation.ts';
import type { ObjectKind } from './object-kind.ts';
import type { LinkState } from './target.ts';
import { filesTitle, type TitleInput } from './title.ts';

const DIR = `0x${'ab'.repeat(32)}`;
const OTHER = `0x${'cd'.repeat(32)}`;
const FILE = `0x${'ef'.repeat(32)}`;
const folder = (directory: string) => ({ kind: 'folder', directory }) as NavStep['folder'];
const target = (subject: string): LinkState =>
  ({
    status: 'target',
    target: { kind: 'file', subject },
    canonical: `/${subject}`,
  }) as LinkState;
const base: TitleInput = {
  link: { status: 'none' },
  kind: { status: 'none' },
  path: [],
  walkedName: undefined,
  nameFor: () => undefined,
};

describe('the tab title: what the Files app shows, by the name it gives it', () => {
  it('none at the realm root, or while the link is still being read', () => {
    expect(filesTitle(base)).toBeUndefined();
    expect(filesTitle({ ...base, link: target(DIR), kind: { status: 'pending' } })).toBeUndefined();
  });

  it("a folder: its name on the trail, else the walk's, else its short id", () => {
    const kind = { status: 'folder', folder: folder(DIR) } as ObjectKind;
    const link = target(DIR);
    expect(filesTitle({ ...base, link, kind, path: [{ folder: folder(DIR), name: 'docs' }] })).toBe(
      'docs',
    );
    expect(
      filesTitle({
        ...base,
        link,
        kind,
        path: [{ folder: folder(DIR), name: '' }],
        walkedName: 'photos',
      }),
    ).toBe('photos');
    expect(filesTitle({ ...base, link, kind, path: [{ folder: folder(DIR), name: '' }] })).toMatch(
      /^0xabab/,
    );
    // The trail hasn't caught up with the link yet: no name rather than the wrong one.
    expect(
      filesTitle({ ...base, link, kind, path: [{ folder: folder(OTHER), name: 'old' }] }),
    ).toBeUndefined();
  });

  it('a file: the name it was listed under in this tab, else none', () => {
    const kind = { status: 'file', open: {}, lens: undefined } as unknown as ObjectKind;
    const link = target(FILE);
    expect(filesTitle({ ...base, link, kind })).toBeUndefined();
    expect(
      filesTitle({ ...base, link, kind, nameFor: (s) => (s === FILE ? 'kite.txt' : undefined) }),
    ).toBe('kite.txt');
  });

  it('a code point that acts instead of showing is shown in its bracket form', () => {
    const kind = { status: 'file', open: {}, lens: undefined } as unknown as ObjectKind;
    expect(
      filesTitle({
        ...base,
        link: target(FILE),
        kind,
        nameFor: () => 'invoice\u202Etxt.exe',
      }),
    ).toBe('invoice[U+202E]txt.exe');
    expect(
      filesTitle({
        ...base,
        link: { status: 'topic', segments: ['cars', 'gpj\u202Eexe'], canonical: '/cars/x' },
      }),
    ).toBe('cars/gpj[U+202E]exe');
  });

  it('a tag: its words; an address: its short form', () => {
    expect(
      filesTitle({
        ...base,
        link: { status: 'topic', segments: ['cars', 'tesla'], canonical: '/cars/tesla' },
      }),
    ).toBe('cars/tesla');
    expect(
      filesTitle({
        ...base,
        link: {
          status: 'home',
          address: '0x1234567890123456789012345678901234567890',
          names: [],
          canonical: '/0x1234567890123456789012345678901234567890',
        } as LinkState,
      }),
    ).toMatch(/^0x1234/);
  });

  it("a tag: each word's label where the reader's Lens gives one, plain", () => {
    expect(
      filesTitle({
        ...base,
        link: { status: 'topic', segments: ['clouds', 'cirrus'], canonical: '/clouds/cirrus' },
        named: (words) =>
          words.map((word) =>
            word === 'clouds'
              ? { word, name: 'Clouds \u2602\u202E', labelled: true }
              : { word, name: word, labelled: false },
          ),
      }),
    ).toBe('Clouds \u2602[U+202E]/cirrus');
  });
});
