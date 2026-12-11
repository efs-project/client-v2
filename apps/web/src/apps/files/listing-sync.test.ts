import type { SequenceProgress } from '@efs/sdk/actions';
import type { FolderRow } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import {
  moveOf,
  pendingCreates,
  showsEffect,
  touchesFolder,
  touchesListing,
} from './listing-sync.ts';

const DIR = `0x${'d1'.repeat(32)}`;
const OTHER = `0x${'d2'.repeat(32)}`;
const ME = `0x${'0a'.repeat(32)}`;
const YOU = `0x${'0b'.repeat(32)}`;
const row = (name: string, author = ME) => ({ name, author }) as unknown as FolderRow;
const create = (name: string, folder = DIR) =>
  ({ kind: 'files.createFolder', folder, name, directory: '0x', subject: '0x' }) as never;
const remove = (name: string) =>
  ({ kind: 'files.remove', hide: false, entries: [{ folder: DIR, name, target: '0x' }] }) as never;
const move = (name: string, toFolder: string, toName: string) =>
  ({ kind: 'files.move', moves: [{ folder: DIR, name, toFolder, toName, target: '0x' }] }) as never;

describe('touchesFolder', () => {
  it('names the folder at either end of a move, case-insensitively', () => {
    expect(touchesFolder(create('a', DIR.toUpperCase()), DIR)).toBe(true);
    expect(touchesFolder(create('a', OTHER), DIR)).toBe(false);
    expect(touchesFolder(move('a', OTHER, 'b'), OTHER)).toBe(true);
    expect(touchesFolder({ kind: 'files.edit' } as never, DIR)).toBe(false);
    expect(touchesFolder(undefined, DIR)).toBe(false);
  });
  it('an Unblock and a block name their folder (the SDK records them since 13a733d)', () => {
    const unhide = { kind: 'files.unhide', entries: [{ folder: DIR, name: 'x' }] } as never;
    const hide = { kind: 'files.hide', entries: [{ folder: OTHER, name: 'x' }] } as never;
    expect(touchesFolder(unhide, DIR)).toBe(true);
    expect(touchesFolder(hide, DIR)).toBe(false);
    expect(touchesFolder(hide, OTHER)).toBe(true);
    // A block shows once nothing is listed at the name.
    expect(showsEffect(hide, OTHER, [row('x', YOU)], ME)).toBe(false);
    expect(showsEffect(hide, OTHER, [], ME)).toBe(true);
  });
});

describe('a new version of a listed file (B1: its row showed the old size until a reload)', () => {
  const FILE = `0x${'f1'.repeat(32)}`;
  const REV = `0x${'e1'.repeat(32)}`;
  const OLD = `0x${'e0'.repeat(32)}`;
  const edit = { kind: 'files.edit', file: FILE.toUpperCase(), revision: REV } as never;
  const fileRow = (author: string, head: string) =>
    ({
      name: 'README.md',
      author,
      target: { kind: 'file', subject: FILE },
      head: { record: head, revision: 2n },
    }) as unknown as FolderRow;
  it('lists again when the edited file is listed here, not otherwise', () => {
    expect(touchesListing(edit, DIR, [fileRow(ME, OLD)])).toBe(true);
    expect(touchesListing(edit, DIR, [row('other')])).toBe(false);
    expect(touchesListing(create('a'), DIR, [])).toBe(true);
  });
  it("shows once my entry has the new HEAD; another author's entry is not waited for", () => {
    expect(showsEffect(edit, DIR, [fileRow(ME, OLD)], ME)).toBe(false);
    expect(showsEffect(edit, DIR, [fileRow(ME, REV)], ME)).toBe(true);
    expect(showsEffect(edit, DIR, [fileRow(YOU, OLD)], ME)).toBe(true);
    expect(showsEffect(edit, DIR, [], ME)).toBe(true);
  });
  it('a version chosen (gap 1) is waited for and listed again the same way', () => {
    const adopt = { kind: 'files.adopt', file: FILE, revision: REV } as never;
    expect(touchesListing(adopt, DIR, [fileRow(ME, OLD)])).toBe(true);
    expect(touchesListing(adopt, DIR, [row('other')])).toBe(false);
    expect(showsEffect(adopt, DIR, [fileRow(ME, OLD)], ME)).toBe(false);
    expect(showsEffect(adopt, DIR, [fileRow(ME, REV)], ME)).toBe(true);
    expect(showsEffect(adopt, DIR, [fileRow(YOU, OLD)], ME)).toBe(true);
  });
});

describe('showsEffect: did the endpoint answer from after the save?', () => {
  it('a create shows once my entry is listed', () => {
    expect(showsEffect(create('new'), DIR, [], ME)).toBe(false);
    expect(showsEffect(create('new'), DIR, [row('new', YOU)], ME)).toBe(false);
    expect(showsEffect(create('new'), DIR, [row('new')], ME)).toBe(true);
  });
  it("a removal shows once my entry is gone (someone else's may show through)", () => {
    expect(showsEffect(remove('x'), DIR, [row('x')], ME)).toBe(false);
    expect(showsEffect(remove('x'), DIR, [row('x', YOU)], ME)).toBe(true);
    expect(showsEffect(remove('x'), DIR, [], ME)).toBe(true);
  });
  it("a rename in place shows once the new name is mine and the old one isn't", () => {
    const rename = move('a', DIR, 'b');
    expect(showsEffect(rename, DIR, [row('a')], ME)).toBe(false);
    expect(showsEffect(rename, DIR, [row('a'), row('b')], ME)).toBe(false);
    expect(showsEffect(rename, DIR, [row('b')], ME)).toBe(true);
  });
  it('effects elsewhere, or of an unknown kind, have nothing to wait for here', () => {
    expect(showsEffect(create('new', OTHER), DIR, [], ME)).toBe(true);
    expect(showsEffect({ kind: 'files.somethingNew' } as never, DIR, [], ME)).toBe(true);
  });
});

describe('pendingCreates', () => {
  const p = (effect: unknown, state = 'IN_FLIGHT') =>
    ({ sequenceId: `0x${'01'.repeat(32)}`, state, effect }) as unknown as SequenceProgress;
  const unsettled = (x: SequenceProgress) => x.state !== 'COMPLETE';
  it('lists names still being created here, once each, until the listing shows them', () => {
    const saves = [
      p(create('a')),
      p(create('a')),
      p(create('b', OTHER)),
      p(create('c'), 'COMPLETE'),
    ];
    expect(pendingCreates(saves, DIR, [], unsettled)).toEqual([{ name: 'a', kind: 'folder' }]);
    expect(pendingCreates(saves, DIR, [row('a')], unsettled)).toEqual([]);
  });
});

describe('moveOf', () => {
  const FILE = `0x${'f1'.repeat(32)}`;
  const moves = (...m: [string, string, string, string, string][]) =>
    ({
      kind: 'files.move',
      moves: m.map(([folder, name, toFolder, toName, target]) => ({
        folder,
        name,
        toFolder,
        toName,
        target,
      })),
    }) as never;
  it("finds the file's own move out of the folder, case-insensitively, among others", () => {
    const e = moves(
      [DIR, 'a.txt', OTHER, 'a.txt', `0x${'f2'.repeat(32)}`],
      [DIR.toUpperCase(), 'pm.md', DIR, 'new.md', FILE.toUpperCase()],
    );
    expect(moveOf(e, FILE, DIR)).toEqual({ name: 'pm.md', toFolder: DIR, toName: 'new.md' });
  });
  it('is nothing for another folder, another file, or a save that moves nothing', () => {
    expect(moveOf(moves([OTHER, 'pm.md', DIR, 'new.md', FILE]), FILE, DIR)).toBeUndefined();
    expect(moveOf(moves([DIR, 'pm.md', DIR, 'new.md', OTHER]), FILE, DIR)).toBeUndefined();
    expect(moveOf(remove('pm.md'), FILE, DIR)).toBeUndefined();
    expect(moveOf(undefined, FILE, DIR)).toBeUndefined();
  });
});
