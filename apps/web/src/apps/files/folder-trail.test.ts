import { readFileSync } from 'node:fs';
import { createEfs, type Efs, type Lens } from '@efs/sdk';
import {
  type EntryLookup,
  type FolderNamesResult,
  type FolderRef,
  lookupEntry,
  type ParentRef,
} from '@efs/sdk/files';
import { type RpcTranscript, replayFetch } from '@efs/sdk/testing';
import { describe, expect, it, vi } from 'vitest';
import {
  type DownReads,
  followsDown,
  rootSteps,
  type TrailReads,
  type TrailWalk,
  topSteps,
  walkTrail,
} from './folder-trail.ts';

const id = (c: string) => `0x${c.repeat(64)}`;
const ROOT = id('0');
const ME = id('e');
const SOMEONE = id('5');
const CREATOR = id('c');
const efs = {} as Efs;
const lens = { principals: [] } as unknown as Lens;
const folder = (c: string): FolderRef => ({ kind: 'folder', directory: id(c) as never });

type Row = {
  name?: {
    text: string;
    author: string;
    parent:
      | { kind: 'folder'; directory: string }
      | { kind: 'home'; address: string }
      | { kind: 'root' };
  };
  complete?: boolean;
  creator?: string | null;
};

/** folderNames answering from a table by folder id; anything else is UNKNOWN. */
function reads(table: Record<string, Row | 'unknown' | 'throw'>): TrailReads & { asked: string[] } {
  const asked: string[] = [];
  return {
    asked,
    async folderNames(_efs, folders) {
      const f = folders[0]?.folder ?? '';
      asked.push(f);
      const row = table[f];
      if (row === 'throw') throw new Error('network');
      if (!row || row === 'unknown') {
        return {
          kind: 'efs.folderNames',
          status: 'UNKNOWN',
          reason: { code: 'BEHIND', retry: 'transient' },
          evidence: { attempts: [], requests: 0 },
        } as unknown as FolderNamesResult;
      }
      return {
        kind: 'efs.folderNames',
        status: 'PRESENT',
        rows: [
          {
            folder: f,
            name: row.name ?? null,
            creator: row.creator === undefined ? CREATOR : row.creator,
            complete: row.complete ?? true,
          },
        ],
        evidence: { attempts: [], requests: 0 },
      } as unknown as FolderNamesResult;
    },
  };
}

const inFolder = (text: string, c: string, author = ME) => ({
  name: { text, author, parent: { kind: 'folder' as const, directory: id(c) } },
});
/** A name at the shared root (sdk-v2 eb9f626's RootRef): where every walk ends. */
const atRoot = (text: string, author = ME) => ({
  name: { text, author, parent: { kind: 'root' as const } },
});
const opts = (over: object = {}) => ({
  root: ROOT,
  reader: ME as never,
  lensFor: () => lens,
  signal: new AbortController().signal,
  ...over,
});
const names = (w: TrailWalk | undefined) => w?.folders.map((f) => f.name?.text ?? null);

describe('walkTrail: the path above a folder opened by its link', () => {
  it('reaches the root: topmost first, ending with the start; whose name and whether settled', async () => {
    const r = reads({
      [id('x')]: inFolder('Guides', 'a', SOMEONE),
      [id('a')]: { ...atRoot('Docs'), complete: false },
    });
    const levels: (string | null)[][] = [];
    const walk = await walkTrail(
      r,
      efs,
      folder('x'),
      opts({ onLevel: (w: TrailWalk) => levels.push(names(w) ?? []) }),
    );
    // A name at the SDK's shared root (RootRef): the walk ends there, as its own top, drawn with no
    // link while `#/` still opens the seeded Directory (PM, 2026-12-13).
    expect(walk?.top).toEqual({ kind: 'shared-root' });
    expect(names(walk)).toEqual(['Docs', 'Guides']);
    // The reader's own name needs no "named by"; another author's does. A partial scan isn't final.
    expect(walk?.folders[0]?.name).toEqual({ text: 'Docs', by: undefined, settled: false });
    expect(walk?.folders[1]?.name).toEqual({ text: 'Guides', by: SOMEONE, settled: true });
    // Each folder carries its creator, from the read.
    expect(walk?.folders[1]?.folder.owner).toBe(CREATOR);
    // The breadcrumb grows as each level is read.
    expect(levels).toEqual([['Guides']]);
    expect(r.asked).toEqual([id('x'), id('a')]);
  });

  it('with no reader, every name is someone else\'s ("named by")', async () => {
    const r = reads({ [id('x')]: atRoot('Guides', ME) });
    const walk = await walkTrail(r, efs, folder('x'), opts({ reader: undefined }));
    expect(walk?.folders[0]?.name?.by).toBe(ME);
  });

  it('ends at an address (a home)', async () => {
    const r = reads({
      [id('x')]: {
        name: {
          text: 'Photos',
          author: ME,
          parent: { kind: 'home', address: `0x${'AB'.repeat(20)}` },
        },
      },
    });
    const walk = await walkTrail(r, efs, folder('x'), opts());
    expect(walk?.top).toEqual({ kind: 'home', address: `0x${'ab'.repeat(20)}` });
    expect(names(walk)).toEqual(['Photos']);
  });

  it('a folder nobody names: shown by its id, and what is above it is not known (never "none")', async () => {
    const r = reads({ [id('x')]: inFolder('Guides', 'a'), [id('a')]: {} });
    const walk = await walkTrail(r, efs, folder('x'), opts());
    expect(walk?.top).toEqual({ kind: 'unknown' });
    expect(names(walk)).toEqual([null, 'Guides']);
    expect(walk?.folders[0]?.folder.directory).toBe(id('a'));
  });

  it('a loop: a name sits in a folder already on the path, the start included', async () => {
    const loop = await walkTrail(
      reads({
        [id('x')]: inFolder('A', 'a'),
        [id('a')]: inFolder('B', 'b'),
        [id('b')]: inFolder('C', 'a'),
      }),
      efs,
      folder('x'),
      opts(),
    );
    expect(loop?.top).toEqual({ kind: 'loop' });
    expect(names(loop)).toEqual(['C', 'B', 'A']);
    const back = await walkTrail(
      reads({ [id('x')]: inFolder('A', 'a'), [id('a')]: inFolder('B', 'x') }),
      efs,
      folder('x'),
      opts(),
    );
    expect(back?.top).toEqual({ kind: 'loop' });
  });

  it('stops at the cap: deeper is not known, and nothing past it is read', async () => {
    const table: Record<string, Row> = {};
    const chain = 'xabcdefghij'.split('');
    chain.forEach((c, i) => {
      table[id(c)] = inFolder(`F${i}`, chain[i + 1] ?? '1');
    });
    const r = reads(table);
    const walk = await walkTrail(r, efs, folder('x'), opts({ max: 3 }));
    expect(walk?.top).toEqual({ kind: 'unknown' });
    expect(walk?.folders).toHaveLength(3);
    expect(r.asked).toHaveLength(3);
  });

  it("a read that couldn't be made: failed with its reason, never a stop that looks like an answer", async () => {
    const unknown = await walkTrail(
      reads({ [id('x')]: inFolder('Guides', 'a'), [id('a')]: 'unknown' }),
      efs,
      folder('x'),
      opts(),
    );
    expect(unknown?.top).toMatchObject({ kind: 'failed', reason: { code: 'BEHIND' } });
    expect(names(unknown)).toEqual([null, 'Guides']);
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const thrown = await walkTrail(reads({ [id('x')]: 'throw' }), efs, folder('x'), opts());
    spy.mockRestore();
    expect(thrown?.top?.kind).toBe('failed');
    expect(names(thrown)).toEqual([null]);
  });

  it("a name in the root view's folder (the seeded Directory) ends the walk at the root too", async () => {
    const r = reads({ [id('x')]: inFolder('Guides', '0') });
    const walk = await walkTrail(r, efs, folder('x'), opts());
    expect(r.asked).toEqual([id('x')]);
    expect(walk?.top).toEqual({ kind: 'root' });
  });

  it('an aborted walk resolves with nothing', async () => {
    const run = new AbortController();
    const r = reads({ [id('x')]: inFolder('Guides', 'a'), [id('a')]: atRoot('Docs') });
    const slow: TrailReads = {
      async folderNames(e, f, o) {
        run.abort();
        return r.folderNames(e, f, o);
      },
    };
    expect(await walkTrail(slow, efs, folder('x'), opts({ signal: run.signal }))).toBeUndefined();
  });
});

describe('rootSteps and followsDown: a root trail only when the names lead back down', () => {
  const walk: TrailWalk = {
    folders: [
      { folder: folder('a'), name: { text: 'Docs', by: undefined, settled: true } },
      { folder: folder('x'), name: { text: 'Guides', by: SOMEONE as never, settled: true } },
    ],
    top: { kind: 'root' },
  };
  const root: FolderRef = { kind: 'folder', directory: ROOT as never, owner: CREATOR as never };

  /** lookupEntry answering by "parent/name" with the selected target's folder. */
  function down(
    table: Record<string, string | 'absent' | 'unknown'>,
  ): DownReads & { lenses: string[] } {
    const lenses: string[] = [];
    return {
      lenses,
      async lookupEntry(_efs, entry, o) {
        const parent = (entry.folder as FolderRef).directory;
        lenses.push(`${parent}|${(o.lens as unknown as { tag: string }).tag}`);
        const at = table[`${parent}/${entry.name}`];
        if (at === 'unknown')
          return {
            kind: 'efs.entry',
            status: 'UNKNOWN',
            reason: { code: 'BEHIND' },
          } as unknown as EntryLookup;
        if (!at || at === 'absent')
          return { kind: 'efs.entry', status: 'ABSENT_PROVEN' } as unknown as EntryLookup;
        return {
          kind: 'efs.entry',
          status: 'PRESENT',
          selected: { target: { kind: 'folder', directory: at } },
        } as unknown as EntryLookup;
      },
    };
  }
  const lensFor = (f: ParentRef) =>
    ({ tag: (f as FolderRef).directory.slice(2, 4) }) as unknown as Lens;
  const signal = new AbortController().signal;

  it('a walk that ended at the shared root is never steps from the root route (that opens another parent)', () => {
    expect(rootSteps({ ...walk, top: { kind: 'shared-root' } })).toBeUndefined();
    expect(topSteps({ ...walk, top: { kind: 'shared-root' } })).toBeUndefined();
  });

  it('rootSteps: the names from the root, only for a walk that reached it named at each level', () => {
    expect(rootSteps(walk)?.map((s) => s.name)).toEqual(['Docs', 'Guides']);
    expect(rootSteps({ ...walk, top: { kind: 'unknown' } })).toBeUndefined();
    expect(
      rootSteps({ folders: [{ folder: folder('x'), name: undefined }], top: { kind: 'root' } }),
    ).toBeUndefined();
  });

  it("follows: each name, in its folder's place Lens, selects the walked folder", async () => {
    const steps = rootSteps(walk) ?? [];
    const d = down({ [`${ROOT}/Docs`]: id('a'), [`${id('a')}/Guides`]: id('x') });
    expect(await followsDown(d, efs, root, steps, lensFor, signal)).toBe('follows');
    // Each lookup is in its own folder's Lens, as the tree lists it.
    expect(d.lenses).toEqual([`${ROOT}|00`, `${id('a')}|aa`]);
  });

  it("elsewhere: another author's Guides under Docs wins the Lens's choice (PM, 2026-11-27)", async () => {
    const steps = rootSteps(walk) ?? [];
    const d = down({ [`${ROOT}/Docs`]: id('a'), [`${id('a')}/Guides`]: id('9') });
    expect(await followsDown(d, efs, root, steps, lensFor, signal)).toBe('elsewhere');
    expect(
      await followsDown(down({ [`${ROOT}/Docs`]: 'absent' }), efs, root, steps, lensFor, signal),
    ).toBe('elsewhere');
  });

  it('topSteps: a walk that ended at an address follows down from it, never as a root trail', async () => {
    const address = `0x${'ab'.repeat(20)}`;
    const atHome: TrailWalk = { ...walk, top: { kind: 'home', address } };
    expect(rootSteps(atHome)).toBeUndefined();
    const steps = topSteps(atHome) ?? [];
    expect(steps.map((s) => s.name)).toEqual(['Docs', 'Guides']);
    expect(topSteps({ ...walk, top: { kind: 'loop' } })).toBeUndefined();
    const home = { kind: 'home' as const, address: address as never, owner: ME as never };
    const lookups: string[] = [];
    const d: DownReads = {
      async lookupEntry(_efs, entry, o) {
        const p = entry.folder;
        const at = p.kind === 'home' ? `home:${p.address}` : (p as FolderRef).directory;
        lookups.push(`${at}/${entry.name}|${(o.lens as unknown as { tag: string }).tag}`);
        const next = { [`home:${address}/Docs`]: id('a'), [`${id('a')}/Guides`]: id('x') }[
          `${at}/${entry.name}`
        ];
        return (next
          ? {
              kind: 'efs.entry',
              status: 'PRESENT',
              selected: { target: { kind: 'folder', directory: next } },
            }
          : { kind: 'efs.entry', status: 'ABSENT_PROVEN' }) as unknown as EntryLookup;
      },
    };
    const homeLens = (p: unknown) =>
      ((p as { kind: string }).kind === 'home'
        ? { tag: 'home' }
        : { tag: (p as FolderRef).directory.slice(2, 4) }) as unknown as Lens;
    expect(await followsDown(d, efs, home, steps, homeLens, signal)).toBe('follows');
    // The first name is looked up in the address, in its own place Lens.
    expect(lookups).toEqual([`home:${address}/Docs|home`, `${id('a')}/Guides|aa`]);
  });

  it("a lookup that couldn't be made is failed, not elsewhere", async () => {
    const steps = rootSteps(walk) ?? [];
    const d = down({ [`${ROOT}/Docs`]: 'unknown' });
    expect(await followsDown(d, efs, root, steps, lensFor, signal)).toEqual({
      failed: { code: 'BEHIND' },
    });
  });
});

describe("followsDown on the SDK's own answers (recorded by tools/dev/record-trail-reads.ts)", () => {
  const recorded = JSON.parse(
    readFileSync(
      new URL('../../../../../tests/e2e/transcripts/unit-trail-reads.json', import.meta.url),
      'utf8',
    ),
  ) as RpcTranscript & { readonly deployment: unknown };
  const at = (directory: string | undefined): FolderRef => {
    if (!directory) throw new Error('the recording names no such id');
    return { kind: 'folder', directory: directory as never };
  };
  const step = (folder: FolderRef) => ({
    folder,
    name: 'x',
    named: { text: 'x', by: undefined, settled: true },
  });

  it('a folder no record has at the block read is a lookup not made yet, never "elsewhere"; another Type is', async () => {
    const fetch = replayFetch(recorded);
    const real = createEfs({
      rpcs: ['https://rpc.example.net/'],
      deployment: recorded.deployment as never,
      fetch,
    });
    const reads: DownReads = { lookupEntry };
    const lensFor = () => real.lens.default;
    const signal = new AbortController().signal;
    // In the recorded order: the id nothing has, then a seed file's head revision.
    const nowhere = at(recorded.ids.nowhere);
    expect(await followsDown(reads, real, nowhere, [step(nowhere)], lensFor, signal)).toMatchObject(
      {
        failed: { code: 'NO_RECORD', retry: 'transient' },
      },
    );
    const revision = at(recorded.ids.revision);
    expect(await followsDown(reads, real, revision, [step(revision)], lensFor, signal)).toBe(
      'elsewhere',
    );
    expect(fetch.replay.misses).toEqual([]);
  });
});
