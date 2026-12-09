import type { FolderRef } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import { createFolderNav, landedFromStart, parentKey, sameParent, viewPath } from './navigation.ts';

const folder = (n: string): FolderRef => ({
  kind: 'folder',
  directory: `0x${n.repeat(64)}` as `0x${string}`,
});
const ROOT = folder('0');

describe('viewPath: the path to the folder on screen, for a folder restore or move', () => {
  it('is the trail of names from the root; empty at the root', () => {
    const nav = createFolderNav();
    expect(viewPath(nav.path.get(), ROOT)).toEqual({ from: ROOT, segments: [] });
    nav.open({ folder: folder('a'), name: 'docs' });
    nav.open({ folder: folder('b'), name: 'notes' });
    expect(viewPath(nav.path.get(), ROOT)).toEqual({ from: ROOT, segments: ['docs', 'notes'] });
    nav.back(1);
    expect(viewPath(nav.path.get(), ROOT)).toEqual({ from: ROOT, segments: ['docs'] });
  });

  it('is unknown for a folder opened by its link, and anything opened below it', () => {
    const nav = createFolderNav();
    nav.resetTo({ folder: folder('a'), name: '' });
    expect(viewPath(nav.path.get(), ROOT)).toBeUndefined();
    nav.open({ folder: folder('b'), name: 'notes' });
    expect(viewPath(nav.path.get(), ROOT)).toBeUndefined();
    nav.back(0);
    expect(viewPath(nav.path.get(), ROOT)).toEqual({ from: ROOT, segments: [] });
  });
});

describe('arrive: the trail follows the URL when it changes', () => {
  it('back along the trail to a folder on it; a folder off it starts its own; the root ends it', () => {
    const nav = createFolderNav();
    nav.open({ folder: folder('a'), name: 'docs' });
    nav.open({ folder: folder('b'), name: 'notes' });
    nav.arrive(folder('b'));
    expect(nav.path.get().map((s) => s.name)).toEqual(['docs', 'notes']);
    nav.arrive(folder('A'));
    expect(nav.path.get().map((s) => s.name)).toEqual(['docs']);
    nav.arrive(folder('c'));
    expect(nav.path.get()).toEqual([{ folder: folder('c'), name: '' }]);
    nav.arrive(undefined);
    expect(nav.path.get()).toEqual([]);
  });
});

describe('goTo: a folder chosen in the tree', () => {
  it('sets the whole trail, and the URL arriving there changes nothing', () => {
    const nav = createFolderNav();
    const steps = [
      { folder: folder('a'), name: 'docs' },
      { folder: folder('b'), name: 'notes' },
    ];
    nav.goTo(steps);
    expect(nav.browsing.get()).toBe(true);
    expect(nav.path.get()).toEqual(steps);
    nav.arrive(folder('b'));
    expect(nav.path.get()).toEqual(steps);
  });
});

describe('base: a trail that starts at an address', () => {
  const home = { kind: 'home' as const, address: `0x${'ab'.repeat(20)}` as `0x${string}` };
  it('an address arrived at starts the trail there; folders below keep it; the root ends it', () => {
    const nav = createFolderNav();
    nav.open({ folder: folder('a'), name: 'docs' });
    nav.arriveHome(home);
    expect(nav.base.get()).toBe(home);
    expect(nav.path.get()).toEqual([]);
    expect(nav.browsing.get()).toBe(true);
    nav.open({ folder: folder('b'), name: 'photos' });
    expect(nav.base.get()).toBe(home);
    expect(viewPath(nav.path.get(), nav.base.get() ?? ROOT)).toEqual({
      from: home,
      segments: ['photos'],
    });
    nav.arrive(undefined);
    expect(nav.base.get()).toBeUndefined();
    expect(nav.path.get()).toEqual([]);
  });

  it('a path from an address sets both; a folder opened by its own link drops the address', () => {
    const nav = createFolderNav();
    nav.goTo([{ folder: folder('b'), name: 'photos' }], home);
    expect(nav.base.get()).toBe(home);
    nav.goTo([{ folder: folder('a'), name: 'docs' }]);
    expect(nav.base.get()).toBeUndefined();
    nav.goTo([], home);
    nav.arrive(folder('c'));
    expect(nav.base.get()).toBeUndefined();
    expect(nav.path.get()).toEqual([{ folder: folder('c'), name: '' }]);
  });

  it('every address opened or walked to stays in homes for the tab, leaving it or not', () => {
    const nav = createFolderNav();
    const other = { kind: 'home' as const, address: `0x${'cd'.repeat(20)}` as `0x${string}` };
    nav.arriveHome(home);
    nav.arrive(undefined);
    nav.goTo([{ folder: folder('b'), name: 'photos' }], other);
    nav.resetTo({ folder: folder('c'), name: '' });
    expect(nav.base.get()).toBeUndefined();
    expect(nav.homes.get().map((h) => h.address)).toEqual([home.address, other.address]);
    // Once each, whatever the case; a later read's owner replaces none or an older one, and an
    // address known only by its id never drops an owner a read saw.
    const owned = { ...home, owner: '0x01' as never };
    nav.rememberHome({ ...home, address: home.address.toUpperCase() as `0x${string}` });
    nav.rememberHome(owned);
    nav.rememberHome(home);
    expect(nav.homes.get()).toEqual([owned, other]);
    const moved = { ...home, owner: '0x02' as never };
    nav.rememberHome(moved);
    expect(nav.homes.get()[0]).toBe(moved);
  });

  it('the same place, by kind and id, whatever the case', () => {
    expect(sameParent(folder('a'), { ...folder('A') })).toBe(true);
    expect(sameParent(folder('a'), home)).toBe(false);
    const shouted = { ...home, address: home.address.toUpperCase() as `0x${string}` };
    expect(sameParent(home, shouted)).toBe(true);
    expect(parentKey(home)).toBe(`home:0x${'ab'.repeat(20)}`);
    expect(parentKey(folder('A'))).toBe(`0x${'a'.repeat(64)}`);
  });
});

describe("editOnOpen: the Overview's Edit README, until the Preview shows the file", () => {
  it('asks by the lowercase id, with the link it was made at, and ends', () => {
    const nav = createFolderNav();
    nav.editOnOpen(`0x${'AB'.repeat(32)}`, '~efs/o/folder');
    const ask = nav.editAsked.get();
    expect(ask).toEqual({ subject: `0x${'ab'.repeat(32)}`, from: '~efs/o/folder' });
    if (!ask) throw new Error('no ask');
    nav.endEditAsk(ask);
    expect(nav.editAsked.get()).toBeUndefined();
  });

  it('ending an earlier ask leaves a newer one', () => {
    const nav = createFolderNav();
    nav.editOnOpen(`0x${'ab'.repeat(32)}`, '~efs/o/a');
    const first = nav.editAsked.get();
    nav.editOnOpen(`0x${'cd'.repeat(32)}`, '~efs/o/b');
    if (!first) throw new Error('no ask');
    nav.endEditAsk(first);
    expect(nav.editAsked.get()?.subject).toBe(`0x${'cd'.repeat(32)}`);
  });
});

describe('rememberName and relist: the name a file was listed under, kept current', () => {
  const A = `0x${'aa'.repeat(32)}`;
  const B = `0x${'bb'.repeat(32)}`;
  it('remembers by lowercase id; a listing that shows it renamed updates it', () => {
    const nav = createFolderNav();
    nav.rememberName(A.toUpperCase().replace('0X', '0x'), 'a.txt');
    expect(nav.nameFor(A)).toBe('a.txt');
    nav.relist([{ subject: A, name: 'b.txt' }]);
    expect(nav.nameFor(A)).toBe('b.txt');
  });

  it('adds nothing new, and leaves a file listed twice in the page as it was opened', () => {
    const nav = createFolderNav();
    nav.rememberName(A, 'a.txt');
    nav.relist([
      { subject: B, name: 'b.txt' },
      { subject: A, name: 'one.txt' },
      { subject: A, name: 'two.txt' },
    ]);
    expect(nav.nameFor(B)).toBeUndefined();
    expect(nav.nameFor(A)).toBe('a.txt');
  });
});

describe('a file this tab just saved (PM review 3)', () => {
  const S = `0x${'12'.repeat(32)}`;
  it('is read, not taken: a run cut short leaves it for the next run, and its answer removes it', () => {
    const nav = createFolderNav();
    nav.rememberSaved('guide/new.txt', S);
    // The first run reads it, then is aborted before any answer: nothing removed.
    expect(nav.savedAt('guide/new.txt')).toBe(S);
    // The second run still opens by subject.
    expect(nav.savedAt('guide/new.txt')).toBe(S);
    nav.answeredSaved('guide/new.txt');
    expect(nav.savedAt('guide/new.txt')).toBeUndefined();
  });

  it('is dropped at the next navigation to any other link, kept while its own link is shown', () => {
    const nav = createFolderNav();
    nav.rememberSaved('guide/new.txt', S);
    nav.leftFor('guide/new.txt');
    expect(nav.savedAt('guide/new.txt')).toBe(S);
    nav.leftFor('guide/');
    expect(nav.savedAt('guide/new.txt')).toBeUndefined();
  });
});

describe('where a start link that is a name landed (PM 2026-12-09)', () => {
  it('counts only for the start link it came from, and is forgotten with the realm', () => {
    const nav = createFolderNav();
    nav.reachedStart({ from: '#/Guide', link: 'guide/' });
    expect(landedFromStart(nav.startAt.get(), '#/Guide', 'guide/')).toBe(true);
    expect(landedFromStart(nav.startAt.get(), '#/Guide', 'notes/')).toBe(false);
    // The operator's start link changed: where the old one landed is no start page.
    expect(landedFromStart(nav.startAt.get(), '#/humanode/', 'guide/')).toBe(false);
    expect(landedFromStart(nav.startAt.get(), undefined, 'guide/')).toBe(false);
    nav.reachedStart(undefined);
    expect(landedFromStart(nav.startAt.get(), '#/Guide', 'guide/')).toBe(false);
  });
});
