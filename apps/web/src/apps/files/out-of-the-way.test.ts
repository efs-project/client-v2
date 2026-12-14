import type { FolderRow } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import { listingNotice, withFolders } from './folder-model.ts';
import {
  addLeft,
  type Classify,
  classifyFrom,
  isOutOfTheWay,
  leftCount,
  leftLine,
  NONE_LEFT,
  pickerFolders,
  placeRef,
  rowRef,
  SHOW_NONE,
  showOf,
  sortOut,
  treeFolders,
  withOutOfTheWay,
} from './out-of-the-way.ts';

const id = (n: number) => `0x${n.toString(16).padStart(2, '0').repeat(32)}`;
const folderRow = (name: string, n: number): FolderRow =>
  ({
    name,
    kind: 'folder',
    author: id(0xa0),
    admission: BigInt(n),
    position: '0x',
    target: { kind: 'folder', directory: id(n) },
  }) as never;
const fileRow = (name: string, n: number): FolderRow =>
  ({
    name,
    kind: 'file',
    author: id(0xa0),
    admission: BigInt(n),
    position: '0x',
    target: { kind: 'file', subject: id(n) },
  }) as never;

// A stub, as the data will arrive: one set per place, looked up by the row's identity.
const themes = folderRow('themes', 1);
const frontPages = folderRow('front-pages', 2);
const notes = folderRow('notes', 3);
const tile = fileRow('tile.png', 4);
const readme = fileRow('README.md', 5);
const stub: Classify = classifyFrom([
  [{ kind: 'object', id: id(1) }, 'system'],
  [{ kind: 'object', id: id(2) }, 'system'],
  [{ kind: 'object', id: id(4) }, 'hidden'],
]);
const rows = [themes, frontPages, notes, tile, readme];

describe('the seam', () => {
  it('says nothing about any row today', () => {
    for (const row of rows) {
      const ref = rowRef(row);
      expect(ref && isOutOfTheWay(ref)).toBeUndefined();
    }
    expect(isOutOfTheWay(placeRef({ place: id(9) }))).toBeUndefined();
  });

  it('leaves every row in, and counts none, with the product seam', () => {
    const out = sortOut(rows, rowRef, SHOW_NONE);
    expect(out.shown.map((p) => p.row)).toEqual(rows);
    expect(out.shown.every((p) => p.reason === undefined)).toBe(true);
    expect(out.left).toEqual(NONE_LEFT);
  });

  it('never looks at a name: two rows with one name differ by identity', () => {
    const other = folderRow('themes', 7);
    const out = sortOut([themes, other], rowRef, SHOW_NONE, stub);
    expect(out.shown.map((p) => p.row)).toEqual([other]);
  });

  it('keys an object by its id, case-insensitively, and a place by its topic id', () => {
    const c = classifyFrom([
      [{ kind: 'object', id: id(0xab).toUpperCase().replace('0X', '0x') }, 'hidden'],
      [{ kind: 'place', id: id(0xcd) }, 'system'],
    ]);
    expect(c({ kind: 'object', id: id(0xab) })).toBe('hidden');
    expect(c(placeRef({ place: id(0xcd) }))).toBe('system');
    // An object and a place with the same id are different things.
    expect(c({ kind: 'object', id: id(0xcd) })).toBeUndefined();
  });

  it('gives an invalid row (no target) no identity: always shown', () => {
    const invalid = { ...themes, kind: 'invalid', target: null } as never as FolderRow;
    expect(rowRef(invalid)).toBeUndefined();
    expect(sortOut([invalid], rowRef, SHOW_NONE, () => 'hidden').shown).toHaveLength(1);
  });
});

describe('filtering and counts', () => {
  it('leaves both reasons out by default and counts each', () => {
    const out = sortOut(rows, rowRef, SHOW_NONE, stub);
    expect(out.shown.map((p) => p.row.name)).toEqual(['notes', 'README.md']);
    expect(out.left).toEqual({ hidden: 1, system: 2 });
    expect(leftCount(out.left)).toBe(3);
  });

  it('shows hidden items, dimmed with their reason, when that switch is on', () => {
    const out = sortOut(rows, rowRef, { hidden: true, system: false }, stub);
    expect(out.shown.map((p) => [p.row.name, p.reason])).toEqual([
      ['notes', undefined],
      ['tile.png', 'hidden'],
      ['README.md', undefined],
    ]);
    expect(out.left).toEqual({ hidden: 0, system: 2 });
  });

  it('shows system items when that switch is on, keeping the listed order', () => {
    const out = sortOut(rows, rowRef, { hidden: false, system: true }, stub);
    expect(out.shown.map((p) => [p.row.name, p.reason])).toEqual([
      ['themes', 'system'],
      ['front-pages', 'system'],
      ['notes', undefined],
      ['README.md', undefined],
    ]);
    expect(out.left).toEqual({ hidden: 1, system: 0 });
  });

  it('shows everything with both switches on, and counts nothing', () => {
    const out = sortOut(rows, rowRef, { hidden: true, system: true }, stub);
    expect(out.shown).toHaveLength(rows.length);
    expect(out.left).toEqual(NONE_LEFT);
  });

  it('adds counts across pages', () => {
    expect(addLeft({ hidden: 1, system: 2 }, { hidden: 3, system: 0 })).toEqual({
      hidden: 4,
      system: 2,
    });
  });

  it('reads the two switches from the stored folder view', () => {
    expect(showOf({ showHidden: true, showSystem: false })).toEqual({
      hidden: true,
      system: false,
    });
  });
});

describe('the count line', () => {
  it('says nothing when nothing is left out', () => {
    expect(leftLine(NONE_LEFT)).toEqual([]);
  });

  it('names each reason left out, hidden first', () => {
    expect(leftLine({ hidden: 2, system: 1 })).toEqual([
      { reason: 'hidden', count: 2 },
      { reason: 'system', count: 1 },
    ]);
    expect(leftLine({ hidden: 0, system: 3 })).toEqual([{ reason: 'system', count: 3 }]);
  });
});

describe('empty wording', () => {
  const page = (n: number) => ({
    phase: 'page' as const,
    folder: { kind: 'folder' as const, directory: id(0xee) as never },
    rows: rows.slice(0, n),
    hidden: 0,
    filtered: 0,
    coverage: { state: 'COMPLETE' } as never,
    more: { status: 'idle' } as never,
  });

  it('never says a place is empty when its only entries are out of the way', () => {
    const s = page(2); // themes, front-pages: both system
    const out = sortOut(s.rows, rowRef, SHOW_NONE, stub);
    const line = withFolders(listingNotice(s as never), 'none');
    expect(line).toBeUndefined(); // the place has rows, so no empty line of its own
    expect(withOutOfTheWay(line, out.shown.length, out.left)).toEqual({
      id: 'files.list.allOutOfTheWay',
    });
  });

  it('replaces an empty wording, and keeps it when something is still shown', () => {
    expect(withOutOfTheWay({ id: 'files.list.empty' }, 0, { hidden: 1, system: 0 })).toEqual({
      id: 'files.list.allOutOfTheWay',
    });
    expect(withOutOfTheWay({ id: 'files.path.empty' }, 0, { hidden: 0, system: 1 })).toEqual({
      id: 'files.list.allOutOfTheWay',
    });
    expect(withOutOfTheWay({ id: 'files.list.empty' }, 1, { hidden: 1, system: 0 })).toEqual({
      id: 'files.list.empty',
    });
  });

  it('beside a Folders group, says no files are shown (not that there are none)', () => {
    expect(withOutOfTheWay({ id: 'files.list.noFiles' }, 0, { hidden: 2, system: 0 })).toEqual({
      id: 'files.list.noFilesShown',
    });
  });

  it('keeps a line about the read itself', () => {
    const partial = { id: 'files.list.partialEmpty' };
    expect(withOutOfTheWay(partial, 0, { hidden: 1, system: 0 })).toBe(partial);
  });

  it('changes nothing when nothing was left out', () => {
    expect(withOutOfTheWay({ id: 'files.list.empty' }, 0, NONE_LEFT)).toEqual({
      id: 'files.list.empty',
    });
    expect(withOutOfTheWay(undefined, 0, NONE_LEFT)).toBeUndefined();
  });
});

describe('the tree', () => {
  const tree = [
    { name: 'themes', folder: { kind: 'folder', directory: id(1) } },
    { name: 'notes', folder: { kind: 'folder', directory: id(3) } },
  ];
  const ref = (f: (typeof tree)[number]) => ({ kind: 'object' as const, id: f.folder.directory });

  it('leaves a hidden or system folder out of the tree', () => {
    const out = treeFolders(tree, ref, SHOW_NONE, () => false, stub);
    expect(out.shown.map((p) => p.row.name)).toEqual(['notes']);
    expect(out.left).toEqual({ hidden: 0, system: 1 });
  });

  it('shows the path to where you are, dimmed, when you are inside one', () => {
    const out = treeFolders(tree, ref, SHOW_NONE, (f) => f.folder.directory === id(1), stub);
    expect(out.shown.map((p) => [p.row.name, p.reason])).toEqual([
      ['themes', 'system'],
      ['notes', undefined],
    ]);
    expect(out.left).toEqual(NONE_LEFT);
  });

  it('inherits nothing: a hidden folder opened by its link lists its own contents normally', () => {
    // Its children are classified on their own (none of them is marked here).
    const inside = [folderRow('a', 0x11), fileRow('b.txt', 0x12)];
    const out = sortOut(inside, rowRef, SHOW_NONE, stub);
    expect(out.shown).toHaveLength(2);
    expect(out.left).toEqual(NONE_LEFT);
  });
});

describe('pickers', () => {
  it('lists only folders, leaving out-of-the-way ones out by default', () => {
    const out = pickerFolders(rows, SHOW_NONE, SHOW_NONE, stub);
    expect(out.shown.map((p) => p.row.name)).toEqual(['notes']);
    expect(out.left).toEqual({ hidden: 0, system: 2 });
  });

  it("follows the view menu's switches", () => {
    const out = pickerFolders(rows, { hidden: false, system: true }, SHOW_NONE, stub);
    expect(out.shown.map((p) => [p.row.name, p.reason])).toEqual([
      ['themes', 'system'],
      ['front-pages', 'system'],
      ['notes', undefined],
    ]);
  });

  it('follows its own Show, without the stored switch', () => {
    const out = pickerFolders(rows, SHOW_NONE, { hidden: false, system: true }, stub);
    expect(out.shown).toHaveLength(3);
    expect(out.left).toEqual(NONE_LEFT);
  });
});
