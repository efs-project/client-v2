import type { FolderRef } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import type { ListingState } from './folder-model.ts';
import { touchesFolder } from './listing-sync.ts';
import {
  chainKey,
  homeKey,
  linkedKey,
  type PathNode,
  pathForest,
  pathKey,
  ROOT_PLACE_KEY,
  trailKeys,
  treeKey,
  treeView,
} from './tree-model.ts';

const folder = (n: string): FolderRef => ({
  kind: 'folder',
  directory: `0x${n.repeat(64)}` as `0x${string}`,
});
const folderRow = (name: string, target = folder('f')) =>
  ({ name, kind: 'folder', author: '0x', target }) as never;
const fileRow = (name: string) =>
  ({ name, kind: 'file', author: '0x', target: { kind: 'file', subject: '0x' } }) as never;
const page = (rows: unknown[], coverage: object, extra: object = {}): ListingState =>
  ({
    phase: 'page',
    folder: folder('a'),
    rows,
    hidden: 0,
    filtered: 0,
    coverage,
    more: { status: 'idle' },
    ...extra,
  }) as unknown as ListingState;
const COMPLETE = { state: 'COMPLETE' };

describe('treeView: a node says what it knows, never an empty node that may not be', () => {
  it('not read yet: it loads when opened (lazy)', () => {
    expect(treeView(undefined)).toEqual({ folders: [], tail: { kind: 'none' }, lazy: true });
    expect(treeView({ phase: 'loading' })).toMatchObject({ tail: { kind: 'loading' } });
  });
  it('lists folders only; a complete read with none is a leaf', () => {
    const v = treeView(page([folderRow('docs'), fileRow('a.txt')], COMPLETE));
    expect(v.folders.map((f) => f.name)).toEqual(['docs']);
    expect(v.tail).toEqual({ kind: 'none' });
    expect(treeView(page([fileRow('a.txt')], COMPLETE))).toEqual({
      folders: [],
      tail: { kind: 'none' },
      lazy: false,
      leaf: true,
    });
  });
  it('more to read says "more"; a failed continuation offers it again', () => {
    const next = { next: { v: 1 } };
    expect(treeView(page([], { state: 'PARTIAL', why: 'MORE_PAGES' }, next)).tail).toEqual({
      kind: 'more',
      loading: false,
    });
    expect(
      treeView(
        page([], { state: 'PARTIAL', why: 'MORE_PAGES' }, { ...next, more: { status: 'failed' } }),
      ).tail,
    ).toEqual({ kind: 'more-failed' });
  });
  it("a read the network can't vouch for says so, rows or not", () => {
    expect(treeView(page([], { state: 'PARTIAL', why: 'INDEX_PARTIAL' })).tail).toEqual({
      kind: 'partial',
    });
    expect(treeView(page([folderRow('x')], { state: 'UNKNOWN' })).tail).toEqual({
      kind: 'partial',
    });
    expect(treeView(page([], { state: 'PARTIAL', why: 'RESUMED' })).leaf).toBeUndefined();
  });
  it('a node that could not be listed offers Try again (UNKNOWN) or says why', () => {
    expect(treeView({ phase: 'unknown', reason: {} } as never).tail).toEqual({
      kind: 'failed',
      code: 'UNKNOWN',
    });
    expect(treeView({ phase: 'absent', reason: {} } as never).tail).toEqual({
      kind: 'failed',
      code: 'ABSENT_PROVEN',
    });
  });
});

describe('treeKey and trailKeys', () => {
  it('a node is keyed by the names from the root; the root is ""', () => {
    expect(treeKey([])).toBe('');
    expect(treeKey(['a', 'b'])).not.toBe(treeKey(['a/b']));
  });
  it("the trail's ancestors and itself, from the root", () => {
    const steps = [
      { folder: folder('a'), name: 'docs' },
      { folder: folder('b'), name: 'notes' },
    ];
    expect(trailKeys(steps)).toEqual([treeKey([]), treeKey(['docs']), treeKey(['docs', 'notes'])]);
  });
  it("a trail from an address starts at the address's own node, beside the root's", () => {
    const address = `0x${'ab'.repeat(20)}`;
    const own = homeKey(address);
    const steps = [{ folder: folder('a'), name: 'docs' }];
    expect(trailKeys([], { kind: 'home', address })).toEqual([own]);
    expect(trailKeys(steps, { kind: 'home', address })).toEqual([own, own + treeKey(['docs'])]);
    expect(homeKey(address.toUpperCase())).toBe(own);
    expect(own.startsWith('/')).toBe(false);
    expect(own).not.toBe(linkedKey(address));
    // A folder opened by its own link starts at its own node, whatever the address before it.
    expect(trailKeys([{ folder: folder('a'), name: '' }], { kind: 'home', address })).toEqual([
      linkedKey(folder('a').directory),
    ]);
  });
  it('a trail from a folder opened by its link starts at its own node, never at a root key', () => {
    const a = folder('a');
    const own = linkedKey(a.directory);
    expect(trailKeys([{ folder: a, name: '' }])).toEqual([own]);
    expect(
      trailKeys([
        { folder: a, name: '' },
        { folder: folder('b'), name: 'notes' },
      ]),
    ).toEqual([own, own + treeKey(['notes'])]);
    // Never the same key as a folder under the root, and the id's case doesn't matter.
    expect(own.startsWith('/')).toBe(false);
    expect(own).not.toBe('');
    expect(linkedKey(a.directory.toUpperCase())).toBe(own);
    // A name missing past the start: no keys.
    expect(
      trailKeys([
        { folder: a, name: 'x' },
        { folder: folder('b'), name: '' },
      ]),
    ).toBeUndefined();
  });
});

describe('chainKey: a node is matched to a save by the id the effect names', () => {
  const address = `0x${'ab'.repeat(20)}`;
  const padded = `0x${'0'.repeat(24)}${'ab'.repeat(20)}`;
  it("an address's node matches a create at the address by its padded id, never the bare address", () => {
    const create = {
      kind: 'files.createFolder',
      folder: padded,
      name: 'drafts',
      directory: `0x${'d'.repeat(64)}`,
    };
    const home = { kind: 'home', address: address.toUpperCase() };
    expect(chainKey(home, new Map([[address, padded]]))).toBe(padded);
    expect(touchesFolder(create as never, chainKey(home, new Map([[address, padded]])) ?? '')).toBe(
      true,
    );
    // The bare address (what the tree compared before) never matches.
    expect(touchesFolder(create as never, address)).toBe(false);
    // Not yet known: no key, so nothing is matched by accident.
    expect(chainKey(home, new Map())).toBeUndefined();
  });
  it("a folder's node is its record id, whatever the case; a shared path has none", () => {
    expect(chainKey({ kind: 'folder', directory: `0x${'A'.repeat(64)}` }, new Map())).toBe(
      `0x${'a'.repeat(64)}`,
    );
    expect(chainKey({ kind: 'path' }, new Map())).toBeUndefined();
  });
});

describe('pathForest: the shared paths opened in this tab', () => {
  const p = (...words: string[]) => ({ kind: 'path', words }) as const;
  it('nests each under the nearest opened path above it, in the order opened', () => {
    const forest = pathForest([
      p('humanode'),
      p('cars', 'tesla'),
      p('humanode', 'themes', 'dark'),
      p('humanode', 'getting-started'),
      p('humanode', 'themes'),
    ]);
    const shape = (nodes: readonly PathNode[]): unknown =>
      nodes.map((n) => [n.words.join('/'), shape(n.children)]);
    expect(shape(forest)).toEqual([
      [
        'humanode',
        [
          ['getting-started', []],
          ['themes', [['dark', []]]],
        ],
      ],
      ['cars/tesla', []],
    ]);
  });
  it('keys a path apart from every folder key', () => {
    expect(pathKey(['humanode', 'themes'])).toBe('path:humanode/themes');
  });
});

describe('the shared root as saves name it', () => {
  it("chainKey gives the SDK's ROOT_PLACE for the shared root", async () => {
    const { ROOT_PLACE } = await import('@efs/sdk/tags');
    expect(ROOT_PLACE_KEY).toBe(ROOT_PLACE.toLowerCase());
    expect(chainKey({ kind: 'root' }, new Map())).toBe(ROOT_PLACE.toLowerCase());
  });
});
