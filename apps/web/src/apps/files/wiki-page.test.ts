import type { Efs, Reason } from '@efs/sdk';
import type { FolderCoverage, FolderPage, FolderRow, PathRef } from '@efs/sdk/files';
import { describe, expect, it, vi } from 'vitest';
import { createScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { state } from '../../state/signals.ts';
import type { FolderReads, ListingState } from './folder-model.ts';
import { parentKey } from './navigation.ts';
import { createWikiPages, findWikiPage, wikiFromListing, wikiOf } from './wiki-page.ts';

type Page = Extract<ListingState, { phase: 'page' }>;

const efs = {
  lens: { default: 'site-default-list', place: (o: unknown) => ({ place: o }) },
} as unknown as Efs;
const PATH: PathRef = { kind: 'path', words: ['games'] };
const lens = { place: 'the place Lens' } as never;
const cursor = (n: number) => ({ v: 1, query: '0x01', continuation: `0x0${n}` }) as never;
const file = (name: string): FolderRow =>
  ({
    name,
    kind: 'file',
    author: '0xa',
    admission: 1n,
    position: '0x',
    target: { kind: 'file', subject: `0x${name}` },
  }) as never;
const folder = (name: string): FolderRow =>
  ({ ...file(name), kind: 'folder', target: { kind: 'folder', directory: '0x1' } }) as never;
const COMPLETE: FolderCoverage = { state: 'COMPLETE' };
const MORE: FolderCoverage = { state: 'PARTIAL', why: 'MORE_PAGES' } as never;

const page = (
  rows: FolderRow[],
  o: { coverage?: FolderCoverage; next?: unknown; kinds?: Page['kinds'] } = {},
): Page => ({
  phase: 'page',
  folder: PATH,
  rows,
  hidden: 0,
  filtered: 0,
  coverage: o.coverage ?? COMPLETE,
  more: { status: 'idle' },
  ...(o.next ? { next: o.next as never } : {}),
  ...(o.kinds ? { kinds: o.kinds } : {}),
});
const sdkPage = (rows: FolderRow[], coverage = COMPLETE, next?: unknown): FolderPage =>
  ({
    kind: 'efs.folderPage',
    status: 'PRESENT',
    folder: PATH,
    rows,
    skipped: { hidden: 0, filtered: 0 },
    coverage,
    ...(next ? { next } : {}),
    basis: {},
    evidence: {},
  }) as never;
const refused = (code: string, retry: Reason['retry']): FolderPage =>
  ({
    kind: 'efs.folderPage',
    status: 'UNKNOWN',
    folder: PATH,
    reason: { code, retry },
    evidence: {},
  }) as never;
const readsOf = (...pages: FolderPage[]) => {
  const listFolder = vi.fn<FolderReads['listFolder']>();
  for (const p of pages) listFolder.mockResolvedValueOnce(p);
  return { listFolder } satisfies FolderReads;
};
const signal = () => new AbortController().signal;
const name = (w: ReturnType<typeof wikiFromListing>) =>
  w?.status === 'found' ? w.row.name : w?.status;

describe('wikiFromListing: what the listing’s rows say alone (issue 119)', () => {
  it('every page of an unfiltered (or files) listing read: its wiki page, by the one rule', () => {
    expect(name(wikiFromListing(page([folder('docs'), file('README.md')])))).toBe('README.md');
    expect(name(wikiFromListing(page([file('readme.md'), file('Wiki.md')])))).toBe('Wiki.md');
    expect(name(wikiFromListing(page([file('README.md')], { kinds: ['file'] })))).toBe('README.md');
  });
  it('a Files filter that leaves files out says nothing: never "none"', () => {
    expect(wikiFromListing(page([folder('docs')], { kinds: ['folder'] }))).toBeUndefined();
    expect(wikiFromListing(page([], { kinds: ['folder'] }))).toBeUndefined();
    expect(wikiFromListing(page([], { kinds: ['other', 'invalid'] }))).toBeUndefined();
  });
  it('a page not read yet: only an exact wiki.md answers (nothing later comes first)', () => {
    expect(
      name(wikiFromListing(page([file('wiki.md')], { coverage: MORE, next: cursor(2) }))),
    ).toBe('wiki.md');
    // A wiki.md in any case, or a README, could lose to one on a later page.
    for (const n of ['README.md', 'WIKI.md', 'readme.md'])
      expect(wikiFromListing(page([file(n)], { coverage: MORE, next: cursor(2) }))).toBeUndefined();
    expect(wikiFromListing(page([], { coverage: MORE, next: cursor(2) }))).toBeUndefined();
  });
  it('none only from a complete scan; a whole listing that can’t vouch for itself is unknown', () => {
    expect(wikiFromListing(page([file('notes.md')]))).toEqual({ status: 'none' });
    expect(wikiFromListing(page([]))).toEqual({ status: 'none' });
    expect(
      wikiFromListing(page([], { coverage: { state: 'PARTIAL', why: 'RESUMED' } as never })),
    ).toEqual({ status: 'unknown' });
    expect(wikiFromListing(page([], { coverage: { state: 'UNKNOWN' } as never }))).toEqual({
      status: 'unknown',
    });
  });
});

describe('findWikiPage: the place read as Files lists it with no filter, until it answers', () => {
  it('Files filtered to folders: read from the start, every kind, in the place Lens (the unfiltered listing’s own read)', async () => {
    const reads = readsOf(sdkPage([folder('docs'), file('README.md')]));
    const found = await findWikiPage(
      reads,
      efs,
      PATH,
      lens,
      signal(),
      page([folder('docs')], { kinds: ['folder'] }),
    );
    expect(name(found)).toBe('README.md');
    expect(reads.listFolder).toHaveBeenCalledTimes(1);
    const [, at, o] = reads.listFolder.mock.calls[0] ?? [];
    expect(at).toBe(PATH);
    expect(o).toMatchObject({ lens, withSize: true });
    expect(o).not.toHaveProperty('kinds');
    expect(o).not.toHaveProperty('cursor');
  });

  it('a wiki page beyond page one: read on from the listing’s own pages, never page one again', async () => {
    const reads = readsOf(sdkPage([file('WIKI.md')], COMPLETE));
    const from = page([file('README.md'), file('a.txt')], { coverage: MORE, next: cursor(2) });
    const found = await findWikiPage(reads, efs, PATH, lens, signal(), from);
    // wiki.md in any case comes before README.md, wherever it is listed.
    expect(name(found)).toBe('WIKI.md');
    expect(reads.listFolder).toHaveBeenCalledTimes(1);
    expect(reads.listFolder.mock.calls[0]?.[2]).toMatchObject({ cursor: cursor(2) });
  });

  it('a page beyond one with no wiki.md: the README on page one, once every page is read', async () => {
    const reads = readsOf(
      sdkPage([file('a.txt')], MORE, cursor(2)),
      sdkPage([file('README.md')], MORE, cursor(3)),
      sdkPage([file('b.txt')], COMPLETE),
    );
    const found = await findWikiPage(reads, efs, PATH, lens, signal());
    expect(name(found)).toBe('README.md');
    expect(reads.listFolder).toHaveBeenCalledTimes(3);
  });

  it('a genuinely empty folder: none', async () => {
    expect(await findWikiPage(readsOf(sdkPage([])), efs, PATH, lens, signal())).toEqual({
      status: 'none',
    });
  });

  it('a read that fails, first or later: unknown, never none', async () => {
    expect(
      await findWikiPage(
        readsOf(refused('RPC_UNAVAILABLE', 'transient')),
        efs,
        PATH,
        lens,
        signal(),
      ),
    ).toEqual({ status: 'unknown' });
    const later = readsOf(
      sdkPage([file('a.txt')], MORE, cursor(2)),
      refused('RPC_UNAVAILABLE', 'transient'),
    );
    expect(await findWikiPage(later, efs, PATH, lens, signal())).toEqual({ status: 'unknown' });
  });

  it('aborted: no answer', async () => {
    const run = new AbortController();
    run.abort();
    expect(await findWikiPage(readsOf(sdkPage([])), efs, PATH, lens, run.signal)).toBeUndefined();
  });
});

describe('the wiki-page service: the Files filter and pages never change the answer', () => {
  const pinned = { status: 'PINNED', pin: { status: 'VERIFIED' }, efs };
  const host = () =>
    ({
      reader: state(pinned),
      saving: { readingAccount: state(undefined), saves: state([]) },
    }) as unknown as AppHost;
  const key = parentKey(PATH);

  it('All → Folders → All: the README throughout, never "none", the folders-only rows never asked', async () => {
    const scope = createScope();
    const folderPage = state<Page | undefined>(page([folder('docs'), file('README.md')]));
    let answer!: (p: FolderPage) => void;
    const listFolder = vi.fn<FolderReads['listFolder']>(
      () =>
        new Promise((done) => {
          answer = done;
        }),
    );
    const pages = createWikiPages({
      host: host(),
      folderPage,
      scope,
      reads: async () => ({ listFolder }),
    });
    const seen: string[] = [];
    const look = () => {
      const w = pages.wikiAt(key);
      seen.push(w.status === 'found' ? w.row.name : w.status);
      return w;
    };
    expect(name(look())).toBe('README.md');
    await new Promise((r) => setTimeout(r, 0));
    expect(listFolder).not.toHaveBeenCalled();
    // Folders: the listing's rows have no files; the place is read again, unfiltered.
    folderPage.set(page([folder('docs')], { kinds: ['folder'] }));
    expect(name(look())).toBe('README.md');
    await vi.waitFor(() => expect(listFolder).toHaveBeenCalledTimes(1));
    expect(listFolder.mock.calls[0]?.[2]).not.toHaveProperty('kinds');
    expect(name(look())).toBe('README.md');
    answer(sdkPage([folder('docs'), file('README.md')]));
    await new Promise((r) => setTimeout(r, 0));
    expect(name(look())).toBe('README.md');
    // All again: the rows answer, with no read.
    folderPage.set(page([folder('docs'), file('README.md')]));
    expect(name(look())).toBe('README.md');
    await new Promise((r) => setTimeout(r, 0));
    expect(listFolder).toHaveBeenCalledTimes(1);
    expect(seen.every((s) => s === 'README.md')).toBe(true);
    scope.dispose();
  });

  it('a place first seen through a filter: reading until the read answers, then its answer', async () => {
    const scope = createScope();
    const folderPage = state<Page | undefined>(page([], { kinds: ['folder'] }));
    let answer!: (p: FolderPage) => void;
    const listFolder = vi.fn<FolderReads['listFolder']>(
      () =>
        new Promise((done) => {
          answer = done;
        }),
    );
    const pages = createWikiPages({
      host: host(),
      folderPage,
      scope,
      reads: async () => ({ listFolder }),
    });
    expect(pages.wikiAt(key)).toEqual({ status: 'reading' });
    await vi.waitFor(() => expect(listFolder).toHaveBeenCalledTimes(1));
    answer(sdkPage([]));
    await vi.waitFor(() => expect(pages.wikiAt(key)).toEqual({ status: 'none' }));
    // wikiOf: the service's answer for the listing's place.
    expect(wikiOf(pages, page([], { kinds: ['folder'] }))).toEqual({ status: 'none' });
    // Another place is not this one's answer.
    expect(pages.wikiAt('elsewhere')).toEqual({ status: 'reading' });
    scope.dispose();
  });

  it('a read that throws: unknown', async () => {
    const scope = createScope();
    const folderPage = state<Page | undefined>(page([], { kinds: ['folder'] }));
    const listFolder = vi.fn<FolderReads['listFolder']>(async () => {
      throw new Error('down');
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const pages = createWikiPages({
      host: host(),
      folderPage,
      scope,
      reads: async () => ({ listFolder }),
    });
    await vi.waitFor(() => expect(pages.wikiAt(key)).toEqual({ status: 'unknown' }));
    error.mockRestore();
    scope.dispose();
  });
});
