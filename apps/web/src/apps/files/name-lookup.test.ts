import type { Efs, Lens, Reason } from '@efs/sdk';
import type { FolderPage, OpenResult, PathResolution } from '@efs/sdk/files';
import { describe, expect, it, vi } from 'vitest';
import { lookUpName, type NameQuery, type NameReads } from './name-lookup.ts';

const efs = {} as Efs;
const lens = { principals: ['0x01'] } as unknown as Lens;
const guide = { kind: 'path', words: ['guide'] } as const;
const query: NameQuery = { from: guide, name: 'Intro.txt', sub: ['guide', 'intro.txt'], lens };
const reason = (code: string, retry = 'none') => ({ code, retry }) as unknown as Reason;
const FILE = { kind: 'file', subject: `0x${'11'.repeat(32)}` } as const;
const FOLDER = { kind: 'folder', directory: `0x${'22'.repeat(32)}` } as const;
const OPENED = { status: 'PRESENT' } as unknown as OpenResult;

function reads(answer: Partial<PathResolution>, page?: Partial<FolderPage>): NameReads {
  return {
    resolvePath: vi.fn(async () => answer as PathResolution),
    openFile: vi.fn(async () => OPENED),
    listFolder: vi.fn(async () => {
      if (!page) throw new Error('listFolder was not expected');
      return page as FolderPage;
    }),
  };
}

const run = (r: NameReads, q: NameQuery = query) =>
  lookUpName(r, efs, q, new AbortController().signal);

describe('lookUpName (PM 2026-12-09)', () => {
  it('looks the name up at its parent, case kept, in the Lens given', async () => {
    const r = reads({ status: 'PRESENT', target: FILE } as never);
    expect(await run(r)).toEqual({ kind: 'file', file: FILE, open: OPENED });
    expect(r.resolvePath).toHaveBeenCalledWith(
      efs,
      { from: guide, segments: ['Intro.txt'] },
      expect.objectContaining({ lens }),
    );
    expect(r.openFile).toHaveBeenCalledWith(efs, FILE, expect.objectContaining({ lens }));
  });

  it('answers a folder by name as that folder', async () => {
    expect(await run(reads({ status: 'PRESENT', target: FOLDER } as never))).toEqual({
      kind: 'folder',
      folder: FOLDER,
    });
  });

  it('opens the sub-path when nothing is named that, or it is hidden', async () => {
    expect(await run(reads({ status: 'ABSENT_PROVEN' } as never))).toEqual({
      kind: 'sub',
      words: ['guide', 'intro.txt'],
      why: 'absent',
    });
    expect(await run(reads({ status: 'MASKED' } as never))).toEqual({
      kind: 'sub',
      words: ['guide', 'intro.txt'],
      why: 'masked',
    });
  });

  it('says nothing is named that when the words make no sub-path', async () => {
    const { sub: _, ...noSub } = query;
    expect(await run(reads({ status: 'ABSENT_PROVEN' } as never), noSub)).toEqual({
      kind: 'none',
      why: 'absent',
    });
  });

  it('opens the sub-path under a parent path nobody registered, proven by the listing read (blocker 1)', async () => {
    const r = reads(
      { status: 'INVALID', reason: reason('NO_RECORD') } as never,
      { status: 'ABSENT_PROVEN' } as never,
    );
    expect(await run(r)).toEqual({ kind: 'sub', words: ['guide', 'intro.txt'], why: 'absent' });
    // The cheapest read that proves it: one row, no sizes (PM review 7).
    expect(r.listFolder).toHaveBeenCalledWith(
      efs,
      guide,
      expect.objectContaining({ lens, limit: 1 }),
    );
    expect(r.listFolder).not.toHaveBeenCalledWith(
      efs,
      guide,
      expect.objectContaining({ withSize: true }),
    );
  });

  it("gives the parent read's own reason when it is INVALID, and reads again when it lists after all", async () => {
    const refused = reason('NOT_A_FOLDER_RECORD');
    expect(
      await run(
        reads(
          { status: 'INVALID', reason: reason('NO_RECORD') } as never,
          { status: 'INVALID', reason: refused } as never,
        ),
      ),
    ).toEqual({ kind: 'invalid', reason: refused });
    const listed = await run(
      reads(
        { status: 'INVALID', reason: reason('NO_RECORD') } as never,
        { status: 'PRESENT' } as never,
      ),
    );
    expect(listed?.kind).toBe('unknown');
  });

  it('opens a file the app just saved by its subject, even while the name lookup lags (PM review 3)', async () => {
    // The lookup still answers not there: it must not be asked.
    const r = reads({ status: 'ABSENT_PROVEN' } as never);
    expect(await run(r, { ...query, known: FILE as never })).toEqual({
      kind: 'file',
      file: FILE,
      open: OPENED,
    });
    expect(r.resolvePath).not.toHaveBeenCalled();
    expect(r.openFile).toHaveBeenCalledWith(efs, FILE, expect.objectContaining({ lens }));
  });

  it('keeps Try again when the parent read proves nothing, and never falls through', async () => {
    const unknown = reason('RPC_UNAVAILABLE', 'transient');
    const r = reads(
      { status: 'INVALID', reason: reason('NO_RECORD') } as never,
      { status: 'UNKNOWN', reason: unknown } as never,
    );
    expect(await run(r)).toEqual({ kind: 'unknown', reason: unknown });
  });

  it('a read that cannot answer is unknown: never the sub-path', async () => {
    const unknown = reason('RPC_UNAVAILABLE', 'transient');
    const r = reads({ status: 'UNKNOWN', reason: unknown } as never);
    expect(await run(r)).toEqual({ kind: 'unknown', reason: unknown });
    expect(r.listFolder).not.toHaveBeenCalled();
  });

  it('keeps INVALID for any other reason, and at the root', async () => {
    const bad = reason('BAD_NAME');
    expect(await run(reads({ status: 'INVALID', reason: bad } as never))).toEqual({
      kind: 'invalid',
      reason: bad,
    });
    const root = { kind: 'folder', directory: FOLDER.directory } as never;
    const noRecord = reason('NO_RECORD');
    const r = reads({ status: 'INVALID', reason: noRecord } as never);
    expect(await run(r, { ...query, from: root })).toEqual({ kind: 'invalid', reason: noRecord });
    expect(r.listFolder).not.toHaveBeenCalled();
  });

  it('a file under a file is no path', async () => {
    expect(await run(reads({ status: 'NOT_A_FOLDER' } as never))).toEqual({
      kind: 'none',
      why: 'notFolder',
    });
  });

  it('answers nothing once aborted', async () => {
    const c = new AbortController();
    const r = reads({ status: 'PRESENT', target: FILE } as never);
    r.resolvePath = vi.fn(async () => {
      c.abort();
      return { status: 'PRESENT', target: FILE } as never;
    });
    expect(await lookUpName(r, efs, query, c.signal)).toBeUndefined();
    expect(r.openFile).not.toHaveBeenCalled();
  });
});
