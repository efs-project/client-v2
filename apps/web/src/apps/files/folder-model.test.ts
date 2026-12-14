import type { Efs, Reason } from '@efs/sdk';
import type { FolderCoverage, FolderPage, FolderRef, FolderRow } from '@efs/sdk/files';
import { describe, expect, it, vi } from 'vitest';
import {
  continueListing,
  type FolderReads,
  type ListingState,
  listingNotice,
  newFolderPath,
  startListing,
  WIKI_PAGE,
  wikiRow,
  withFolders,
} from './folder-model.ts';

const efs = {} as Efs;
const folder: FolderRef = { kind: 'folder', directory: `0x${'d1'.repeat(32)}` as never };
const listed: FolderRef = { ...folder, owner: `0x${'0a'.repeat(32)}` as never };
const row = (name: string): FolderRow =>
  ({
    name,
    kind: 'file',
    author: listed.owner,
    admission: 1n,
    position: '0x',
    target: null,
  }) as never;
const cursor = { v: 1, query: '0x01', continuation: '0x02' } as never;
const reason = (code: string, retry: Reason['retry']): Reason => ({ code, retry }) as never;

const present = (
  rows: FolderRow[],
  coverage: FolderCoverage,
  o: { next?: unknown; hidden?: number; filtered?: number } = {},
): FolderPage =>
  ({
    kind: 'efs.folderPage',
    status: 'PRESENT',
    folder: listed,
    rows,
    skipped: { hidden: o.hidden ?? 0, filtered: o.filtered ?? 0 },
    coverage,
    ...(o.next ? { next: o.next } : {}),
    basis: {},
    evidence: {},
  }) as never;
const refused = (status: 'ABSENT_PROVEN' | 'UNKNOWN' | 'INVALID', r: Reason): FolderPage =>
  ({ kind: 'efs.folderPage', status, folder, reason: r, evidence: {} }) as never;

const readsOf = (...pages: FolderPage[]) => {
  const listFolder = vi.fn();
  for (const page of pages) listFolder.mockResolvedValueOnce(page);
  return { listFolder } satisfies FolderReads;
};
const signal = () => new AbortController().signal;
const pageOf = (s: ListingState | undefined) => {
  if (s?.phase !== 'page') throw new Error(`not a page: ${s?.phase}`);
  return s;
};

describe('startListing', () => {
  it('a COMPLETE scan with no rows is the only "empty"', async () => {
    const s = await startListing(
      readsOf(present([], { state: 'COMPLETE' })),
      efs,
      folder,
      {},
      signal(),
    );
    expect(listingNotice(s as ListingState)).toEqual({ id: 'files.list.empty' });
    // An address with nothing of its own says so as an address.
    const home = { kind: 'home' as const, address: `0x${'ab'.repeat(20)}` as never };
    expect(
      listingNotice({ ...(s as Extract<ListingState, { phase: 'page' }>), folder: home }),
    ).toEqual({ id: 'files.home.empty' });
  });

  it('a COMPLETE page whose rows were all filtered or blocked is never "empty"', async () => {
    for (const skipped of [{ filtered: 3 }, { hidden: 1 }]) {
      const s = await startListing(
        readsOf(present([], { state: 'COMPLETE' }, skipped)),
        efs,
        folder,
        {},
        signal(),
      );
      expect(listingNotice(s as ListingState)).toEqual({ id: 'files.list.nothingShown' });
    }
  });

  it('PARTIAL INDEX_PARTIAL never reads as empty, with or without rows', async () => {
    for (const rows of [[], [row('a.txt')]]) {
      const s = await startListing(
        readsOf(present(rows, { state: 'PARTIAL', why: 'INDEX_PARTIAL' })),
        efs,
        folder,
        {},
        signal(),
      );
      expect(listingNotice(s as ListingState)).toEqual({ id: 'files.list.indexPartial' });
    }
  });

  it('an empty PARTIAL page with a next says how far it looked, and offers Keep looking', async () => {
    const s = pageOf(
      await startListing(
        readsOf(
          present([], { state: 'PARTIAL', why: 'MORE_PAGES' }, { next: cursor, filtered: 50 }),
        ),
        efs,
        folder,
        { kinds: ['folder'] },
        signal(),
      ),
    );
    expect(s.next).toBe(cursor);
    expect(listingNotice(s)).toEqual({ id: 'files.list.partialEmpty', count: 50 });
  });

  it('a page whose coverage the index could not vouch for says so', async () => {
    const s = await startListing(
      readsOf(
        present([row('a.txt')], { state: 'UNKNOWN', reason: reason('INDEX_STALE', 'transient') }),
      ),
      efs,
      folder,
      {},
      signal(),
    );
    expect(listingNotice(s as ListingState)).toEqual({ id: 'files.list.coverageUnknown' });
  });

  it('ABSENT_PROVEN is "not there", UNKNOWN and INVALID keep their reasons; none is a page', async () => {
    const r = reason('NOT_YET_DECIDABLE', 'never');
    expect(
      await startListing(readsOf(refused('ABSENT_PROVEN', r)), efs, folder, {}, signal()),
    ).toEqual({
      phase: 'absent',
      reason: r,
    });
    const u = reason('RPC_UNAVAILABLE', 'transient');
    expect(await startListing(readsOf(refused('UNKNOWN', u)), efs, folder, {}, signal())).toEqual({
      phase: 'unknown',
      reason: u,
    });
    expect(
      (await startListing(readsOf(refused('INVALID', r)), efs, folder, {}, signal()))?.phase,
    ).toBe('invalid');
  });

  it('a shared path nobody registered is an empty page that takes writes, said as new (PM 2026-12-09)', async () => {
    const path = { kind: 'path', words: ['humanode', 'new'] } as const;
    const r = reason('NOT_YET_DECIDABLE', 'never');
    const s = await startListing(readsOf(refused('ABSENT_PROVEN', r)), efs, path, {}, signal());
    expect(s).toMatchObject({ phase: 'page', folder: path, rows: [], unregistered: true });
    expect(listingNotice(s as ListingState)).toEqual({ id: 'files.path.new' });
    // Only ABSENT_PROVEN: a read the network can't vouch for stays unknown.
    const u = reason('RPC_UNAVAILABLE', 'transient');
    expect(
      (await startListing(readsOf(refused('UNKNOWN', u)), efs, path, {}, signal()))?.phase,
    ).toBe('unknown');
  });

  it('asks for sizes, passes the lens and kinds, and keeps the folder the SDK read (owner, subject)', async () => {
    const reads = readsOf(present([row('a.txt')], { state: 'COMPLETE' }));
    const lens = { principals: [] } as never;
    const s = pageOf(await startListing(reads, efs, folder, { lens, kinds: ['file'] }, signal()));
    expect(reads.listFolder.mock.calls[0]?.[2]).toMatchObject({
      lens,
      kinds: ['file'],
      withSize: true,
    });
    expect(s.folder).toEqual(listed);
  });

  it('an aborted read shows nothing', async () => {
    const c = new AbortController();
    const reads = readsOf(present([], { state: 'COMPLETE' }));
    const pending = startListing(reads, efs, folder, {}, c.signal);
    c.abort();
    expect(await pending).toBeUndefined();
  });
});

describe('continueListing', () => {
  const first = async (reads: FolderReads) =>
    pageOf(await startListing(reads, efs, folder, {}, signal()));

  it('Keep looking appends rows and sums what was skipped', async () => {
    const reads = readsOf(
      present([row('a.txt')], { state: 'PARTIAL', why: 'MORE_PAGES' }, { next: cursor, hidden: 1 }),
      present([row('b.txt')], { state: 'PARTIAL', why: 'RESUMED' }, { hidden: 2, filtered: 3 }),
    );
    const s = pageOf(await continueListing(reads, efs, await first(reads), {}, signal()));
    expect(s.rows.map((r) => r.name)).toEqual(['a.txt', 'b.txt']);
    expect([s.hidden, s.filtered]).toEqual([3, 3]);
    expect(reads.listFolder.mock.calls[1]?.[2]).toMatchObject({ cursor });
    expect(listingNotice(s)).toBeUndefined();
  });

  it('a stale cursor lists again from the start, replacing the rows (never two bases mixed)', async () => {
    const reads = readsOf(
      present([row('a.txt')], { state: 'PARTIAL', why: 'MORE_PAGES' }, { next: cursor }),
      refused('UNKNOWN', reason('BASIS_STALE', 'after-replan')),
      present([row('a.txt'), row('c.txt')], { state: 'COMPLETE' }),
    );
    const s = pageOf(await continueListing(reads, efs, await first(reads), {}, signal()));
    expect(s.rows.map((r) => r.name)).toEqual(['a.txt', 'c.txt']);
    expect(reads.listFolder.mock.calls[2]?.[2]).not.toHaveProperty('cursor');
  });

  it('another failure keeps the rows shown and says why', async () => {
    const r = reason('RPC_UNAVAILABLE', 'transient');
    const reads = readsOf(
      present([row('a.txt')], { state: 'PARTIAL', why: 'MORE_PAGES' }, { next: cursor }),
      refused('UNKNOWN', r),
    );
    const s = pageOf(await continueListing(reads, efs, await first(reads), {}, signal()));
    expect(s.rows.map((x) => x.name)).toEqual(['a.txt']);
    expect(s.more).toEqual({ status: 'failed', reason: r });
    expect(s.next).toBe(cursor);
  });

  it('a weaker coverage on an earlier page is kept: the warning never disappears on Keep looking', async () => {
    const unvouched = reason('INDEX_STALE', 'transient');
    const reads = readsOf(
      present([row('a.txt')], { state: 'UNKNOWN', reason: unvouched }, { next: cursor }),
      present([row('b.txt')], { state: 'PARTIAL', why: 'RESUMED' }),
    );
    const s = pageOf(await continueListing(reads, efs, await first(reads), {}, signal()));
    expect(s.coverage).toEqual({ state: 'UNKNOWN', reason: unvouched });
    expect(listingNotice(s)).toEqual({ id: 'files.list.coverageUnknown' });
    const partial = readsOf(
      present([row('a.txt')], { state: 'PARTIAL', why: 'INDEX_PARTIAL' }, { next: cursor }),
      present([row('b.txt')], { state: 'PARTIAL', why: 'RESUMED' }),
    );
    const t = pageOf(await continueListing(partial, efs, await first(partial), {}, signal()));
    expect(listingNotice(t)).toEqual({ id: 'files.list.indexPartial' });
  });

  it('a resumed listing that ended with no rows at all is "none found", never "empty"', async () => {
    const reads = readsOf(
      present([], { state: 'PARTIAL', why: 'MORE_PAGES' }, { next: cursor, filtered: 4 }),
      present([], { state: 'PARTIAL', why: 'RESUMED' }, { filtered: 2 }),
    );
    const s = pageOf(await continueListing(reads, efs, await first(reads), {}, signal()));
    expect(listingNotice(s)).toEqual({ id: 'files.list.noneFound' });
  });
});

describe("wikiRow: the folder's wiki page, from the published rows (James, 2026-12-13)", () => {
  const file = (name: string): FolderRow =>
    ({ ...row(name), target: { kind: 'file', subject: `0x${'5'.repeat(64)}` } }) as never;
  const folderRow = (name: string): FolderRow =>
    ({ ...row(name), kind: 'folder', target: { kind: 'folder', directory: '0x1' } }) as never;
  const pick = (...rows: FolderRow[]) => wikiRow(rows)?.name;

  it('is wiki.md first, over a README', () => {
    expect(WIKI_PAGE).toBe('wiki.md');
    expect(pick(file('README.md'), file('wiki.md'))).toBe('wiki.md');
    expect(pick(file('readme.md'), file('Wiki.MD'))).toBe('Wiki.MD');
    expect(pick(file('WIKI.md'), file('wiki.md'))).toBe('wiki.md');
  });
  it('else README.md (exact, then any case), so a README folder keeps its page', () => {
    expect(pick(file('readme.md'), file('README.md'))).toBe('README.md');
    expect(pick(file('Readme.md'), file('a.txt'))).toBe('Readme.md');
  });
  it('else none: files only, and no other name', () => {
    expect(pick(folderRow('wiki.md'), file('notes.md'))).toBeUndefined();
    expect(pick(row('wiki.md'))).toBeUndefined();
    expect(pick()).toBeUndefined();
  });
});

describe('newFolderPath: the folder is the path', () => {
  it('the shared root is [], a shared path its words; any owned folder (the seeded Directory too) or an address none', () => {
    expect(newFolderPath({ kind: 'root' } as never)).toEqual([]);
    expect(newFolderPath({ kind: 'path', words: ['humanode'] })).toEqual(['humanode']);
    expect(
      newFolderPath({ kind: 'folder', directory: `0x${'d1'.repeat(32)}` as never }),
    ).toBeUndefined();
    expect(
      newFolderPath({ kind: 'home', address: `0x${'aa'.repeat(20)}` as never }),
    ).toBeUndefined();
  });
});

describe('withFolders: the empty line beside the Folders group', () => {
  const empty = { id: 'files.list.empty' } as const;
  const path = { id: 'files.path.empty' } as const;

  it('says "empty" only when no folders are shown either', () => {
    expect(withFolders(empty, 'none')).toEqual(empty);
    expect(withFolders(path, 'none')).toEqual(path);
  });

  it('says there are no files when folders are shown, or may be (their read failed)', () => {
    expect(withFolders(empty, 'some')).toEqual({ id: 'files.list.noFiles' });
    expect(withFolders(path, 'some')).toEqual({ id: 'files.list.noFiles' });
    expect(withFolders(empty, 'unknown')).toEqual({ id: 'files.list.noFiles' });
  });

  it('says nothing while the folders are still read, so the wording never changes after', () => {
    expect(withFolders(empty, 'pending')).toBeUndefined();
    expect(withFolders(path, 'pending')).toBeUndefined();
  });

  it('leaves every other line as it is, folders or not', () => {
    const others = [
      undefined,
      { id: 'files.home.empty' },
      { id: 'files.path.new' },
      { id: 'files.list.nothingShown' },
      { id: 'files.list.noneFound' },
      { id: 'files.list.coverageUnknown' },
      { id: 'files.list.partialEmpty', count: 2 },
    ] as const;
    for (const line of others) {
      for (const f of ['pending', 'none', 'some', 'unknown'] as const) {
        expect(withFolders(line, f)).toBe(line);
      }
    }
  });
});
