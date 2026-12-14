import type { FolderRow } from '@efs/sdk/files';
import { afterEach, describe, expect, it } from 'vitest';
import { listingNotice, withFolders } from './folder-model.ts';
import {
  type Flag,
  fixtureFlags,
  flagsForPage,
  leftWords,
  NOT_READ,
  type OutOfTheWayRef,
  outOfTheWayNamed,
  type PageFlags,
  pageFlagsOf,
  pickerFolders,
  placeRef,
  reasonsOf,
  rowRef,
  SHOW_NONE,
  showOf,
  simulateFlags,
  sortOut,
  withOutOfTheWay,
} from './out-of-the-way.ts';

const id = (n: number) => `0x${n.toString(16).padStart(2, '0').repeat(32)}`;
const author = (n: number) => `0x${n.toString(16).padStart(2, '0').repeat(20)}`;
const folderRow = (name: string, n: number, by = 0xa0): FolderRow =>
  ({
    name,
    kind: 'folder',
    author: author(by),
    admission: BigInt(n),
    position: '0x',
    target: { kind: 'folder', directory: id(n) },
  }) as never;
const fileRow = (name: string, n: number, by = 0xa0): FolderRow =>
  ({
    name,
    kind: 'file',
    author: author(by),
    admission: BigInt(n),
    position: '0x',
    target: { kind: 'file', subject: id(n) },
  }) as never;

const ON: Flag = { state: 'on', by: author(0xa0) };
const UNKNOWN: Flag = { state: 'unknown' };
const obj = (n: number): OutOfTheWayRef => ({ kind: 'object', id: id(n) });

const themes = folderRow('themes', 1);
const frontPages = folderRow('front-pages', 2);
const notes = folderRow('notes', 3);
const tile = fileRow('tile.svg', 4);
const readme = fileRow('README.md', 5);
const both = fileRow('both.json', 6);
const rows = [themes, frontPages, notes, tile, readme, both];
// As the data will arrive: one page's flags at once, keyed by exact identity.
const page: PageFlags = fixtureFlags([
  { ref: obj(1), system: ON },
  { ref: obj(2), system: ON },
  { ref: obj(4), hidden: ON },
  { ref: obj(6), hidden: ON, system: ON },
])([]);
const names = (out: { shown: readonly { row: FolderRow }[] }) => out.shown.map((p) => p.row.name);

afterEach(() => simulateFlags(undefined));

describe('the seam', () => {
  it('reads nothing in a product build: no flags, nothing hidden, nothing said incomplete', () => {
    const flags = pageFlagsOf(rows, rowRef);
    expect(flags).toBe(NOT_READ);
    expect(flags.read).toBe('none');
    const out = sortOut(rows, rowRef, SHOW_NONE, flags);
    expect(names(out)).toEqual(rows.map((r) => r.name));
    expect(out.left).toBe(0);
    expect(out.incomplete).toBe(false);
  });

  it('asks once per page, with every item of it, never once per row', () => {
    const asked: (readonly OutOfTheWayRef[])[] = [];
    pageFlagsOf(rows, rowRef, (refs) => {
      asked.push(refs);
      return NOT_READ;
    });
    expect(asked).toHaveLength(1);
    expect(asked[0]).toHaveLength(rows.length);
  });

  it('asks nothing for a page with no items', () => {
    let asked = 0;
    pageFlagsOf([], rowRef, () => {
      asked++;
      return NOT_READ;
    });
    expect(asked).toBe(0);
  });

  it('uses a supplied source (the local demo fixture), labelled simulated', () => {
    simulateFlags(fixtureFlags([{ ref: obj(1), system: ON }]));
    const flags = flagsForPage([obj(1)]);
    expect(flags.simulated).toBe(true);
    expect(flags.flagsOf(obj(1)).system).toEqual(ON);
    simulateFlags(undefined);
    expect(flagsForPage([obj(1)])).toBe(NOT_READ);
  });

  it('keys by identity, never a name: two rows called themes differ', () => {
    const other = folderRow('themes', 7);
    expect(names(sortOut([themes, other], rowRef, SHOW_NONE, page))).toEqual(['themes']);
    expect(sortOut([themes, other], rowRef, SHOW_NONE, page).shown[0]?.row).toBe(other);
  });

  it('tells an object from a place with the same id, case-insensitively', () => {
    const p = fixtureFlags([{ ref: { kind: 'place', id: id(0xcd).toUpperCase() }, system: ON }])(
      [],
    );
    expect(reasonsOf(p.flagsOf(placeRef({ place: id(0xcd) })))).toEqual(['system']);
    expect(reasonsOf(p.flagsOf(obj(0xcd)))).toEqual([]);
  });

  it('gives an invalid row (no target) no identity: always shown', () => {
    const invalid = { ...themes, kind: 'invalid', target: null } as never as FolderRow;
    expect(rowRef(invalid)).toBeUndefined();
    expect(sortOut([invalid], rowRef, SHOW_NONE, page).shown).toHaveLength(1);
  });
});

describe('filtering and counts', () => {
  it('leaves both reasons out by default, counting each row once', () => {
    const out = sortOut(rows, rowRef, SHOW_NONE, page);
    expect(names(out)).toEqual(['notes', 'README.md']);
    // themes, front-pages, tile.svg, and both.json once (not twice).
    expect(out.left).toBe(4);
    expect(out.needs).toEqual(['hidden', 'system']);
  });

  it('shows hidden items with their reason when that switch is on', () => {
    const out = sortOut(rows, rowRef, { hidden: true, system: false }, page);
    expect(out.shown.map((p) => [p.row.name, p.reasons])).toEqual([
      ['notes', []],
      ['tile.svg', ['hidden']],
      ['README.md', []],
    ]);
    expect(out.left).toBe(3);
    expect(out.needs).toEqual(['system']);
  });

  it('needs both switches for an item with both flags, and shows both reasons', () => {
    expect(names(sortOut([both], rowRef, { hidden: true, system: false }, page))).toEqual([]);
    expect(names(sortOut([both], rowRef, { hidden: false, system: true }, page))).toEqual([]);
    const out = sortOut([both], rowRef, { hidden: true, system: true }, page);
    expect(out.shown.map((p) => p.reasons)).toEqual([['hidden', 'system']]);
    expect(out.left).toBe(0);
  });

  it('never hides on an unknown flag, and says the page is incomplete', () => {
    const p = fixtureFlags([
      { ref: obj(1), system: UNKNOWN },
      { ref: obj(4), hidden: UNKNOWN, system: ON },
    ])([]);
    const out = sortOut([themes, tile], rowRef, SHOW_NONE, p);
    expect(names(out)).toEqual(['themes']);
    // tile.svg's system flag is known to be on: it still applies.
    expect(out.left).toBe(1);
    expect(out.incomplete).toBe(true);
  });

  it('says a page whose read fell short is incomplete, hiding nothing on it', () => {
    const p: PageFlags = {
      read: 'incomplete',
      flagsOf: () => ({ hidden: UNKNOWN, system: UNKNOWN }),
    };
    const out = sortOut(rows, rowRef, SHOW_NONE, p);
    expect(out.shown).toHaveLength(rows.length);
    expect(out.incomplete).toBe(true);
  });

  it('filters after selection: never promotes another entry into a hidden row’s place', () => {
    // The Lens selected Editor A's themes (system). Editor B also has an entry called themes, lower
    // in the Lens: it is not in the selected page, and leaving A's out never brings B's in.
    const selected = [themes, notes];
    const lower = folderRow('themes', 9, 0xb0);
    const out = sortOut(selected, rowRef, SHOW_NONE, page);
    expect(names(out)).toEqual(['notes']);
    expect(out.shown.some((p) => p.row === lower)).toBe(false);
    expect(out.left).toBe(1);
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
    expect(leftWords(0, [], false)).toBeUndefined();
  });

  it('says which kind when there is one, and "hidden or system" only for a mix', () => {
    expect(leftWords(7, ['system'], false)).toEqual({
      id: 'files.outOfTheWay.leftSystem',
      count: 7,
      what: 'files.outOfTheWay.showSystem',
    });
    expect(leftWords(2, ['hidden'], false)).toEqual({
      id: 'files.outOfTheWay.leftHidden',
      count: 2,
      what: 'files.outOfTheWay.showHidden',
    });
    expect(leftWords(3, ['hidden', 'system'], false)).toEqual({
      id: 'files.outOfTheWay.left',
      count: 3,
      what: 'files.outOfTheWay.showWhat',
    });
  });

  it('says "so far" while there is more to read', () => {
    expect(leftWords(3, ['system'], true)?.id).toBe('files.outOfTheWay.leftSystemSoFar');
    expect(leftWords(3, ['hidden'], true)?.id).toBe('files.outOfTheWay.leftHiddenSoFar');
    expect(leftWords(3, ['hidden', 'system'], true)?.id).toBe('files.outOfTheWay.leftSoFar');
  });
});

describe('empty wording', () => {
  it('never says a place is empty when its only entries are left out', () => {
    const s = {
      phase: 'page' as const,
      folder: { kind: 'folder' as const, directory: id(0xee) as never },
      rows: [themes, frontPages],
      hidden: 0,
      filtered: 0,
      coverage: { state: 'COMPLETE' } as never,
      more: { status: 'idle' } as never,
    };
    const out = sortOut(s.rows, rowRef, SHOW_NONE, page);
    const line = withFolders(listingNotice(s as never), 'none');
    expect(withOutOfTheWay(line, out.shown.length, out.left)).toEqual({
      id: 'files.list.allOutOfTheWay',
    });
  });

  it('replaces an empty wording, and keeps it when something is still shown', () => {
    expect(withOutOfTheWay({ id: 'files.list.empty' }, 0, 1)).toEqual({
      id: 'files.list.allOutOfTheWay',
    });
    expect(withOutOfTheWay({ id: 'files.path.empty' }, 0, 2)).toEqual({
      id: 'files.list.allOutOfTheWay',
    });
    expect(withOutOfTheWay({ id: 'files.list.empty' }, 1, 1)).toEqual({ id: 'files.list.empty' });
  });

  it('beside a Folders group, says no files are shown (not that there are none)', () => {
    expect(withOutOfTheWay({ id: 'files.list.noFiles' }, 0, 2)).toEqual({
      id: 'files.list.noFilesShown',
    });
  });

  it('keeps a line about the read itself, and changes nothing when nothing was left out', () => {
    const partial = { id: 'files.list.partialEmpty' };
    expect(withOutOfTheWay(partial, 0, 1)).toBe(partial);
    expect(withOutOfTheWay({ id: 'files.list.empty' }, 0, 0)).toEqual({ id: 'files.list.empty' });
    expect(withOutOfTheWay(undefined, 0, 0)).toBeUndefined();
  });
});

describe('the tree', () => {
  const tree = [
    { name: 'themes', folder: { kind: 'folder', directory: id(1) } },
    { name: 'notes', folder: { kind: 'folder', directory: id(3) } },
  ];
  const ref = (f: (typeof tree)[number]) => ({ kind: 'object' as const, id: f.folder.directory });

  it('leaves a hidden or system folder out of the tree', () => {
    const out = sortOut(tree, ref, SHOW_NONE, page);
    expect(out.shown.map((p) => p.row.name)).toEqual(['notes']);
    expect(out.left).toBe(1);
  });

  it('shows the path to where you are, dimmed, when you are inside one', () => {
    const out = sortOut(tree, ref, SHOW_NONE, page, (f) => f.folder.directory === id(1));
    expect(out.shown.map((p) => [p.row.name, p.reasons])).toEqual([
      ['themes', ['system']],
      ['notes', []],
    ]);
    expect(out.left).toBe(0);
  });

  it('inherits nothing: a hidden folder opened by its link lists its contents normally', () => {
    const inside = [folderRow('a', 0x11), fileRow('b.txt', 0x12)];
    const out = sortOut(inside, rowRef, SHOW_NONE, page);
    expect(out.shown).toHaveLength(2);
    expect(out.left).toBe(0);
  });
});

describe('pickers', () => {
  it('lists only folders, leaving flagged ones out by default', () => {
    const out = pickerFolders(rows, SHOW_NONE, SHOW_NONE, page);
    expect(names(out)).toEqual(['notes']);
    expect(out.left).toBe(2);
  });

  it("follows the view menu's switches", () => {
    const out = pickerFolders(rows, { hidden: false, system: true }, SHOW_NONE, page);
    expect(out.shown.map((p) => [p.row.name, p.reasons])).toEqual([
      ['themes', ['system']],
      ['front-pages', ['system']],
      ['notes', []],
    ]);
  });

  it('follows its own Show, without the stored switch', () => {
    const out = pickerFolders(rows, SHOW_NONE, { hidden: false, system: true }, page);
    expect(out.shown).toHaveLength(3);
    expect(out.left).toBe(0);
  });
});

describe('already here, before a create or replace', () => {
  const named = (name: string) => outOfTheWayNamed(rows, (r) => r.name, rowRef, page, name);

  it('finds a left-out item at the name, from the whole page', () => {
    expect(named('themes')).toEqual(['system']);
    expect(named('tile.svg')).toEqual(['hidden']);
    expect(named('both.json')).toEqual(['hidden', 'system']);
  });

  it('says nothing for a free name or an ordinary item', () => {
    expect(named('new-folder')).toEqual([]);
    expect(named('notes')).toEqual([]);
  });

  it('says nothing when the flags were not read', () => {
    expect(outOfTheWayNamed(rows, (r) => r.name, rowRef, NOT_READ, 'themes')).toEqual([]);
  });
});
