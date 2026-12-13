import type { Efs, Lens } from '@efs/sdk';
import type { EfsWriter } from '@efs/sdk/actions';
import type { FolderRef } from '@efs/sdk/files';
import { describe, expect, it, vi } from 'vitest';
import { saveHold } from '../../shell/save-hold.ts';
import {
  type FolderPlanners,
  fileOf,
  folderHold,
  lensSource,
  nameRuleMessage,
  placesOf,
  planRequest,
  refusalMessage,
  renameStemEnd,
  withoutIndices,
} from './folder-requests.ts';

const DIR = `0x${'D1'.repeat(32)}`;
const folder = { kind: 'folder', directory: DIR } as FolderRef;
const efs = {} as Efs;
const WRITER = `0x${'77'.repeat(32)}`;
const writer = { principal: WRITER } as unknown as EfsWriter;
const lens = { principals: [`0x${'aa'.repeat(32)}`] } as unknown as Lens;
const signal = new AbortController().signal;

describe('lensSource: a request is planned through its own folder, never the one on screen', () => {
  const other = { kind: 'folder', directory: `0x${'E2'.repeat(32)}` } as FolderRef;
  const entry = { folder: other, name: 'a.txt' };
  it('a new entry, and every row operation, take the Lens of the folder they act in', () => {
    expect(lensSource({ kind: 'createFolder', folder, name: 'x' })).toEqual({
      from: 'folder',
      folder,
    });
    expect(
      lensSource({
        kind: 'createFile',
        folder,
        name: 'x',
        content: new Uint8Array(),
        mediaType: '',
      }),
    ).toEqual({ from: 'folder', folder });
    expect(lensSource({ kind: 'rename', from: entry, to: 'b.txt' })).toEqual({
      from: 'folder',
      folder: other,
    });
    expect(
      lensSource({ kind: 'move', moves: [{ from: entry, isFolder: false }], to: folder }),
    ).toEqual({ from: 'folder', folder: other });
    for (const kind of ['restore', 'unhide', 'hide'] as const)
      expect(lensSource({ kind, entries: [entry] })).toEqual({ from: 'folder', folder: other });
    expect(lensSource({ kind: 'remove', entries: [entry], hide: false })).toEqual({
      from: 'folder',
      folder: other,
    });
  });
  it("a version of the file shown uses its own Lens or the one it's seen through; a tag needs none", () => {
    expect(
      lensSource({
        kind: 'adopt',
        file: { subject: DIR } as never,
        revision: DIR as never,
        name: 'a.txt',
      }),
    ).toEqual({ from: 'shown' });
    expect(lensSource({ kind: 'tag', place: {} as never, targets: [], stance: 'tag' })).toEqual({
      from: 'none',
    });
    expect(lensSource({ kind: 'label', place: ['a'], lang: 'en', text: 'A' })).toEqual({
      from: 'none',
    });
  });
});

describe('placesOf', () => {
  it('a path folder save names no folder entry (held by its marks, from its review)', () => {
    expect(placesOf({ kind: 'newFolder', path: ['james'] })).toEqual([]);
    expect(placesOf({ kind: 'folderMark', path: ['james'], act: 'unmark' })).toEqual([]);
    expect(lensSource({ kind: 'newFolder', path: ['james'] })).toEqual({ from: 'none' });
  });

  it('lower-cases the folder id and keeps the name exactly', () => {
    expect(placesOf({ kind: 'createFolder', folder, name: 'Notes' })).toEqual([
      { folder: DIR.toLowerCase(), name: 'Notes' },
    ]);
  });
  it('a rename holds its old name and its new one', () => {
    expect(
      placesOf({ kind: 'rename', from: { folder, name: 'a.txt' }, to: 'b.txt' })?.map(
        (p) => p.name,
      ),
    ).toEqual(['a.txt', 'b.txt']);
  });
  it('an upload holds the name it creates', () => {
    expect(
      placesOf({
        kind: 'createFile',
        folder,
        name: 'pic.png',
        content: new Uint8Array(1),
        mediaType: 'image/png',
      }),
    ).toEqual([{ folder: DIR.toLowerCase(), name: 'pic.png' }]);
  });
  it('a move holds each old place and the same name at the new folder', () => {
    const to = { kind: 'folder', directory: `0x${'E2'.repeat(32)}` } as FolderRef;
    expect(
      placesOf({
        kind: 'move',
        moves: [
          { from: { folder, name: 'a.txt' }, isFolder: false },
          { from: { folder, name: 'b' }, isFolder: true },
        ],
        to,
      }),
    ).toEqual([
      { folder: DIR.toLowerCase(), name: 'a.txt' },
      { folder: to.directory.toLowerCase(), name: 'a.txt' },
      { folder: DIR.toLowerCase(), name: 'b' },
      { folder: to.directory.toLowerCase(), name: 'b' },
    ]);
  });
  it('a parent that is an address has no key yet: the places are undefined (held fail-closed)', () => {
    const home = { kind: 'home' as const, address: `0x${'ab'.repeat(20)}` as never };
    expect(placesOf({ kind: 'remove', entries: [{ folder: home, name: 'a' }], hide: false })).toBe(
      undefined,
    );
    expect(placesOf({ kind: 'createFolder', folder, name: 'x' })).toHaveLength(1);
  });
  it("an address's places use the key the caller read for it (the SDK's homeId), lower-cased", () => {
    const home = { kind: 'home' as const, address: `0x${'ab'.repeat(20)}` as never };
    const word = `0x${'00'.repeat(12)}${'AB'.repeat(20)}`;
    const keyOf = (p: { kind: string }) => (p.kind === 'home' ? word : undefined);
    expect(placesOf({ kind: 'createFolder', folder: home, name: 'Notes' }, keyOf)).toEqual([
      { folder: word.toLowerCase(), name: 'Notes' },
    ]);
    // A folder still keys by its record when the caller knows only addresses.
    expect(placesOf({ kind: 'hide', entries: [{ folder, name: 'spam' }] }, keyOf)).toEqual([
      { folder: DIR.toLowerCase(), name: 'spam' },
    ]);
    // An address whose key isn't read yet: held fail-closed, as before.
    expect(placesOf({ kind: 'hide', entries: [{ folder: home, name: 'spam' }] })).toBeUndefined();
  });
  it('remove and restore hold every entry they name', () => {
    const entries = [
      { folder, name: 'a' },
      { folder, name: 'b' },
    ];
    expect(placesOf({ kind: 'remove', entries, hide: false })).toHaveLength(2);
    expect(placesOf({ kind: 'restore', entries })).toHaveLength(2);
    // A tag is a statement at a tag (or an address), never a folder entry: it holds no name.
    expect(placesOf({ kind: 'tag', place: ['cars'], targets: [], stance: 'tag' })).toEqual([]);
    expect(placesOf({ kind: 'unhide', entries })).toEqual([
      { folder: folder.directory.toLowerCase(), name: 'a' },
      { folder: folder.directory.toLowerCase(), name: 'b' },
    ]);
  });
});

describe('planRequest', () => {
  const planners = () => ({
    planCreateFile: vi.fn(async () => ({ status: 'PLANNED' })),
    planCreateFolder: vi.fn(async () => ({ status: 'PLANNED' })),
    planEditFile: vi.fn(async () => ({ status: 'PLANNED' })),
    planMoveEntries: vi.fn(async () => ({ status: 'PLANNED' })),
    planRemoveEntries: vi.fn(async () => ({ status: 'PLANNED' })),
    planRestoreEntries: vi.fn(async () => ({ status: 'PLANNED' })),
    planUnhideEntries: vi.fn(async () => ({ status: 'PLANNED' })),
    planHideEntries: vi.fn(async () => ({ status: 'PLANNED' })),
    planAddLocation: vi.fn(async () => ({ status: 'PLANNED' })),
    planAdoptRevision: vi.fn(async () => ({ status: 'PLANNED' })),
    planLabel: vi.fn(async () => ({ status: 'PLANNED' })),
    planSame: vi.fn(async () => ({ status: 'PLANNED' }) as unknown),
    planBroader: vi.fn(async () => ({ status: 'PLANNED' })),
    planTag: vi.fn(async () => ({ status: 'PLANNED' })),
    planDeny: vi.fn(async () => ({ status: 'PLANNED' })),
    planUntag: vi.fn(async () => ({ status: 'PLANNED' })),
    planNewFolder: vi.fn(async () => ({ status: 'PLANNED' })),
    planFolderMark: vi.fn(async () => ({ status: 'PLANNED' })),
  });

  it("New folder at a path goes to planNewFolder with the folder's own words; its marks to planFolderMark; never planCreateFolder", async () => {
    const p = planners();
    const run = (r: Parameters<typeof planRequest>[3]) =>
      planRequest(p as unknown as FolderPlanners, efs, writer, r, lens, signal);
    await run({ kind: 'newFolder', path: ['james'] });
    await run({ kind: 'newFolder', path: ['humanode', 'x'] });
    await run({ kind: 'folderMark', path: ['james'], act: 'unmark' });
    await run({ kind: 'folderMark', path: ['humanode', 'x'], act: 'notThis' });
    expect(p.planNewFolder.mock.calls.map((c) => (c as unknown[])[2])).toEqual([
      { path: ['james'] },
      { path: ['humanode', 'x'] },
    ]);
    expect(p.planFolderMark.mock.calls.map((c) => (c as unknown[])[2])).toEqual([
      { path: ['james'], act: 'unmark' },
      { path: ['humanode', 'x'], act: 'notThis' },
    ]);
    expect(p.planCreateFolder).not.toHaveBeenCalled();
  });

  it('a planner Lens lists an author: the everyone token is left out; the token alone plans with the writer', async () => {
    const p = planners();
    const create = (viewLens: Lens) =>
      planRequest(
        p as unknown as FolderPlanners,
        efs,
        writer,
        { kind: 'createFolder', folder, name: 'x' },
        viewLens,
        signal,
      );
    const A = `0x${'aa'.repeat(32)}`;
    await create({ principals: [A, 'everyone'] } as unknown as Lens);
    await create({ principals: ['everyone'] } as unknown as Lens);
    const lenses = p.planCreateFolder.mock.calls.map(
      (c) => ((c as unknown[])[2] as { lens: Lens }).lens,
    );
    expect(lenses).toEqual([{ principals: [A] }, { principals: [WRITER] }]);
  });

  it('a tag goes to planTag, "Not this" to planDeny, Remove my tag to planUntag; no Lens decides it', async () => {
    const p = planners();
    const targets = [{ kind: 'file' as const, subject: `0x${'5a'.repeat(32)}` as never }];
    const place = ['cars', 'tesla'];
    const run = (stance: 'tag' | 'deny' | 'untag', number?: number) =>
      planRequest(
        p as unknown as FolderPlanners,
        efs,
        writer,
        { kind: 'tag', place, targets, stance, ...(number !== undefined ? { number } : {}) },
        lens,
        signal,
      );
    await run('tag');
    expect((p.planTag.mock.calls[0] as unknown[] | undefined)?.[2]).toEqual({
      topic: place,
      targets,
    });
    await run('deny');
    expect((p.planDeny.mock.calls[0] as unknown[] | undefined)?.[2]).toEqual({
      topic: place,
      targets,
    });
    await run('tag', 7);
    expect((p.planTag.mock.calls[1] as unknown[] | undefined)?.[2]).toEqual({
      topic: place,
      targets,
      number: 7,
    });
    // Remove my tag carries no number: it returns to saying nothing.
    await run('untag', 3);
    expect((p.planUntag.mock.calls[0] as unknown[] | undefined)?.[2]).toEqual({
      topic: place,
      targets,
    });
    expect(p.planRemoveEntries).not.toHaveBeenCalled();
  });

  it("Unblock releases the person's own blocks through planUnhideEntries, in the view's Lens", async () => {
    const p = planners();
    const entries = [{ folder, name: 'a' }];
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      { kind: 'unhide', entries },
      lens,
      signal,
    );
    expect((p.planUnhideEntries.mock.calls[0] as unknown[] | undefined)?.[2]).toEqual({
      entries,
      lens,
    });
    expect(p.planRestoreEntries).not.toHaveBeenCalled();
  });

  it('Name this tag: planLabel with the text, or with remove (never both); it holds no folder name', async () => {
    const p = planners();
    const place = ['photos', 'sunsets'];
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      { kind: 'label', place, lang: 'en', text: 'Sunset photos' },
      lens,
      signal,
    );
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      { kind: 'label', place, lang: 'en', remove: true },
      lens,
      signal,
    );
    const calls = p.planLabel.mock.calls as unknown as unknown[][];
    expect(calls[0]?.[2]).toEqual({ topic: place, lang: 'en', text: 'Sunset photos' });
    expect(calls[1]?.[2]).toEqual({ topic: place, lang: 'en', remove: true });
    expect(placesOf({ kind: 'label', place, lang: 'en', text: 'x' })).toEqual([]);
    expect(withoutIndices({ kind: 'label', place, lang: 'en', text: 'x' }, [0])).toBeUndefined();
  });

  it('"Same as…" and "Under…" plan the statement as picked; a plain removal only as stated', async () => {
    const p = planners();
    const place = ['cars', 'tesla'];
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      { kind: 'same', place, other: ['auto', 'tesla'] },
      lens,
      signal,
    );
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      { kind: 'broader', place, broader: ['vehicles'] },
      lens,
      signal,
    );
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      { kind: 'same', place, other: ['x'], remove: true },
      lens,
      signal,
    );
    const same = p.planSame.mock.calls as unknown as unknown[][];
    expect(same[0]?.[2]).toEqual({ topic: place, other: ['auto', 'tesla'] });
    expect(same[1]?.[2]).toEqual({ topic: place, other: ['x'], remove: true });
    expect(same).toHaveLength(2);
    expect((p.planBroader.mock.calls as unknown as unknown[][])[0]?.[2]).toEqual({
      topic: place,
      broader: ['vehicles'],
    });
    expect(placesOf({ kind: 'same', place, other: ['x'] })).toEqual([]);
  });

  it('a listed removal is planned once, exactly as it was said (no guessing the direction)', async () => {
    const p = planners();
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      { kind: 'same', place: ['auto', 'tesla'], other: ['cars', 'tesla'], remove: true },
      lens,
      signal,
    );
    expect(p.planSame).toHaveBeenCalledTimes(1);
    expect((p.planSame.mock.calls as unknown as unknown[][])[0]?.[2]).toEqual({
      topic: ['auto', 'tesla'],
      other: ['cars', 'tesla'],
      remove: true,
    });
  });

  it("Block hides someone else's entry through planHideEntries, in the view's Lens", async () => {
    const p = planners();
    const entries = [{ folder, name: 'spam' }];
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      { kind: 'hide', entries },
      lens,
      signal,
    );
    expect((p.planHideEntries.mock.calls[0] as unknown[] | undefined)?.[2]).toEqual({
      entries,
      lens,
    });
    expect(p.planRemoveEntries).not.toHaveBeenCalled();
    expect(p.planUnhideEntries).not.toHaveBeenCalled();
  });

  it("a rename is a move with only a new name, in the view's Lens", async () => {
    const p = planners();
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      {
        kind: 'rename',
        from: { folder, name: 'a.txt' },
        to: 'b.txt',
      },
      lens,
      signal,
    );
    expect(p.planMoveEntries).toHaveBeenCalledWith(
      efs,
      writer,
      { moves: [{ from: { folder, name: 'a.txt' }, to: { name: 'b.txt' } }], lens },
      { signal },
    );
  });

  it("an upload plans a new file with its bytes and media type, in the view's Lens", async () => {
    const p = planners();
    const content = new Uint8Array([1, 2, 3]);
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      { kind: 'createFile', folder, name: 'x.bin', content, mediaType: '' },
      lens,
      signal,
    );
    expect(p.planCreateFile).toHaveBeenCalledWith(
      efs,
      writer,
      { folder, name: 'x.bin', content, mediaType: '', lens },
      { signal },
    );
  });

  it('a new version (F1) plans an edit of the file from the revision on screen, in the Lens it was read in', async () => {
    const p = planners();
    const content = new Uint8Array([4, 5]);
    const file = { kind: 'file', subject: `0x${'F1'.repeat(32)}` } as const;
    const base = { kind: 'revision', recordId: `0x${'B0'.repeat(32)}` } as const;
    const readIn = { principals: ['x'] } as unknown as Lens;
    const request = {
      kind: 'newVersion',
      file,
      base,
      name: 'notes.pdf',
      content,
      mediaType: 'application/pdf',
      lens: readIn,
    } as const;
    await planRequest(p as unknown as FolderPlanners, efs, writer, request, lens, signal);
    expect(p.planEditFile).toHaveBeenCalledWith(
      efs,
      writer,
      { file, base, content, mediaType: 'application/pdf', lens: readIn },
      { signal },
    );
    // Without its own Lens: the dialog's. Linked: the https origin may be read for the check.
    const { lens: _drop, ...plain } = request;
    const linked = {
      ...plain,
      content: {
        kind: 'external',
        length: 2n,
        sha256: `0x${'00'.repeat(32)}`,
        locator: 'https://example.org/v2.pdf',
      },
    } as const;
    await planRequest(p as unknown as FolderPlanners, efs, writer, linked, lens, signal);
    expect(p.planEditFile).toHaveBeenLastCalledWith(
      efs,
      writer,
      { file, base, content: linked.content, mediaType: 'application/pdf', lens },
      { signal, allowOrigins: ['https://example.org'] },
    );
    // It names no folder entry; it is held by its file.
    expect(placesOf(request)).toEqual([]);
    expect(fileOf(request)).toBe(`0x${'f1'.repeat(32)}`);
    expect(fileOf({ kind: 'createFolder', folder, name: 'a' })).toBeUndefined();
  });

  it('choosing a version (gap 1) plans one bind of your HEAD, in the Lens the file was read in, held by the file', async () => {
    const p = planners();
    const file = { kind: 'file', subject: `0x${'A1'.repeat(32)}` } as const;
    const revision = `0x${'C0'.repeat(32)}` as const;
    const readIn = { principals: ['x'] } as unknown as Lens;
    const request = { kind: 'adopt', file, revision, name: 'notes.txt', lens: readIn } as const;
    await planRequest(p as unknown as FolderPlanners, efs, writer, request, lens, signal);
    expect(p.planAdoptRevision).toHaveBeenCalledWith(
      efs,
      writer,
      { file, revision, lens: readIn },
      { signal },
    );
    // Without its own Lens: the dialog's.
    const { lens: _drop, ...plain } = request;
    await planRequest(p as unknown as FolderPlanners, efs, writer, plain, lens, signal);
    expect(p.planAdoptRevision).toHaveBeenLastCalledWith(
      efs,
      writer,
      { file, revision, lens },
      { signal },
    );
    // It names no folder entry; it is held by its file, as an edit is (so the two never overlap).
    expect(placesOf(request)).toEqual([]);
    expect(fileOf(request)).toBe(`0x${'a1'.repeat(32)}`);
  });

  it('another location (F2) plans one record for the bytes on screen, with no Lens and no folder', async () => {
    const p = planners();
    const content = {
      kind: 'external',
      length: 18n,
      sha256: `0x${'ab'.repeat(32)}`,
      locator: 'ipfs://bafkreiaopnwjnxkmkwwnoiyxupo5xk43vaowd5e6pbgof4eao3yaftdn6y',
    } as const;
    const request = {
      kind: 'addLocation',
      file: { kind: 'file', subject: `0x${'F2'.repeat(32)}` },
      name: 'readme.txt',
      content,
      mediaType: 'text/plain',
    } as const;
    await planRequest(p as unknown as FolderPlanners, efs, writer, request, lens, signal);
    expect(p.planAddLocation).toHaveBeenCalledWith(
      efs,
      writer,
      { content, mediaType: 'text/plain' },
      { signal },
    );
    // A web address: that one origin may be read for the check; unchecked, none.
    const web = { ...request, content: { ...content, locator: 'https://mirror.example/r.txt' } };
    await planRequest(p as unknown as FolderPlanners, efs, writer, web, lens, signal);
    expect(p.planAddLocation).toHaveBeenLastCalledWith(
      efs,
      writer,
      { content: web.content, mediaType: 'text/plain' },
      { signal, allowOrigins: ['https://mirror.example'] },
    );
    const unchecked = { ...web, content: { ...web.content, verify: false } };
    await planRequest(p as unknown as FolderPlanners, efs, writer, unchecked, lens, signal);
    expect(p.planAddLocation).toHaveBeenLastCalledWith(
      efs,
      writer,
      { content: unchecked.content, mediaType: 'text/plain' },
      { signal },
    );
    // It holds no folder name and no file.
    expect(placesOf(request)).toEqual([]);
    expect(fileOf(request)).toBeUndefined();
  });

  it('a move is one plan for the whole selection; via goes with the folders only', async () => {
    const p = planners();
    const to = { kind: 'folder', directory: `0x${'E2'.repeat(32)}` } as FolderRef;
    const via = { from: folder, segments: ['team', 'plans'] };
    const a = { folder, name: 'a' };
    const b = { folder, name: 'b' };
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      {
        kind: 'move',
        moves: [
          { from: a, isFolder: false },
          { from: b, isFolder: true },
        ],
        to,
        via,
      },
      lens,
      signal,
    );
    expect(p.planMoveEntries).toHaveBeenCalledTimes(1);
    expect((p.planMoveEntries.mock.calls[0] as unknown[])[2]).toEqual({
      moves: [
        { from: a, to: { folder: to } },
        { from: b, to: { folder: to, via } },
      ],
      lens,
    });
  });

  it('remove releases unless asked to hide; hide is passed only when true', async () => {
    const p = planners();
    const entries = [{ folder, name: 'a' }];
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      { kind: 'remove', entries, hide: false },
      lens,
      signal,
    );
    expect((p.planRemoveEntries.mock.calls[0] as unknown[] | undefined)?.[2]).toEqual({
      entries,
      lens,
    });
    await planRequest(
      p as unknown as FolderPlanners,
      efs,
      writer,
      { kind: 'remove', entries, hide: true },
      lens,
      signal,
    );
    expect((p.planRemoveEntries.mock.calls[1] as unknown[] | undefined)?.[2]).toEqual({
      entries,
      hide: true,
      lens,
    });
  });
});

describe('withoutIndices: "Leave these out and review the rest"', () => {
  const entries = [
    { folder, name: 'a' },
    { folder, name: 'b' },
    { folder, name: 'c' },
  ];
  it('drops the refused items by their index, keeping the rest in order', () => {
    expect(withoutIndices({ kind: 'remove', entries, hide: false }, [0, 2])).toEqual({
      kind: 'remove',
      entries: [{ folder, name: 'b' }],
      hide: false,
    });
    const to = { kind: 'folder', directory: `0x${'E2'.repeat(32)}` } as FolderRef;
    const moves = entries.map((from) => ({ from, isFolder: false }));
    expect(withoutIndices({ kind: 'move', moves, to }, [1])).toEqual({
      kind: 'move',
      moves: [moves[0], moves[2]],
      to,
    });
  });
  it('drops refused tag targets, keeping the rest in order', () => {
    const targets = ['1', '2', '3'].map((n) => ({
      kind: 'file' as const,
      subject: `0x${n.repeat(64)}` as never,
    }));
    expect(withoutIndices({ kind: 'tag', place: ['cars'], targets, stance: 'tag' }, [1])).toEqual({
      kind: 'tag',
      place: ['cars'],
      targets: [targets[0], targets[2]],
      stance: 'tag',
    });
  });
  it('drops refused blocks too', () => {
    expect(withoutIndices({ kind: 'hide', entries }, [0])).toEqual({
      kind: 'hide',
      entries: [entries[1], entries[2]],
    });
  });
  it('drops refused unblocks too', () => {
    expect(withoutIndices({ kind: 'unhide', entries }, [1])).toEqual({
      kind: 'unhide',
      entries: [entries[0], entries[2]],
    });
  });
  it('nothing left, or a request that is not a selection: nothing to review', () => {
    expect(withoutIndices({ kind: 'remove', entries, hide: false }, [0, 1, 2])).toBeUndefined();
    expect(withoutIndices({ kind: 'createFolder', folder, name: 'x' }, [0])).toBeUndefined();
  });
});

describe('copy', () => {
  it('each refusal code has its own words; an unknown code is shown raw', () => {
    expect(refusalMessage('NAME_TAKEN_MINE')).toBe('files.name.takenMine');
    expect(refusalMessage('PATH_CHANGED')).toBe('files.refused.pathChanged');
    expect(refusalMessage('NOT_REMOVED')).toBe('files.refused.notRemoved');
    expect(refusalMessage('ALREADY_HIDDEN')).toBe('files.refused.alreadyHidden');
    // A tag's name: its own words, never a tag's.
    expect(refusalMessage('LABEL_UNCHANGED')).toBe('files.label.unchanged');
    expect(refusalMessage('LABEL_NOT_STATED')).toBe('files.label.notStated');
    expect(refusalMessage('JOIN_UNCHANGED')).toBe('files.join.unchanged');
    expect(refusalMessage('JOIN_NOT_STATED')).toBe('files.join.notStated');
    // The tag release's restore and unhide refusals.
    expect(refusalMessage('NEVER_BOUND')).toBe('files.refused.neverBound');
    expect(refusalMessage('HISTORY_UNKNOWN')).toBe('files.refused.historyUnknown');
    expect(refusalMessage('NOT_HIDDEN')).toBe('files.refused.notHidden');
    // The tag planners' refusals.
    expect(refusalMessage('TARGET_ABSENT')).toBe('files.refused.targetAbsent');
    expect(refusalMessage('UNCHANGED')).toBe('files.refused.tagUnchanged');
    expect(refusalMessage('NOT_STATED')).toBe('files.refused.notStated');
    expect(refusalMessage('SOMETHING_NEW')).toBe('files.refused.unknown');
    expect(refusalMessage('toString')).toBe('files.refused.unknown');
  });
  it('each checkName rule maps to a message', () => {
    expect(nameRuleMessage('dot-segment')).toBe('files.name.rule.dotSegment');
    expect(nameRuleMessage('too-long')).toBe('files.name.rule.tooLong');
    expect(nameRuleMessage('reserved-prefix')).toBe('files.name.rule.reserved');
    // files-name/3 (sdk-v2 59bb9fb): the twelve reserved characters.
    expect(nameRuleMessage('reserved-character')).toBe('files.name.rule.reservedCharacter');
  });
  it('the files-name/3 refusals say which characters, as the SDK checks them', async () => {
    const { checkName } = await import('@efs/sdk');
    const { loadTranslator } = await import('../../ui/i18n.ts');
    const { t } = await loadTranslator('en');
    const refusal = (name: string) => {
      const check = checkName(name);
      return check.status === 'INVALID' ? t(nameRuleMessage(check.rule)) : check.status;
    };
    const reserved = 'A name can\'t use # ? % / \\ < > " | : * or ;.';
    for (const name of ['Q&A #3.pdf', '50%.txt', 'what?.md', 'a:b', 'a\\b', 'a;b', 'a/b']) {
      expect(refusal(name)).toBe(reserved);
    }
    // files-name/3 as the chain has it (sdk-v2 fcf5779): "." and ".." alone are refused; a final
    // dot, white space at either end, bidi and invisibles are part of a name.
    for (const name of ['.', '..']) expect(refusal(name)).toBe('A name can\'t be "." or "..".');
    for (const name of [
      'a b',
      "it's (1) [x] {y} ^~ @$!=+, &",
      '.env',
      '-x',
      'con',
      'nul.txt',
      'inc.',
      ' lead',
      'trail ',
      'a\u202Eb',
      'a\u200Bb',
    ]) {
      expect(refusal(name)).toBe('VALID');
    }
  });
});

describe('folderHold: the send rule', () => {
  const A = `0x${'aa'.repeat(20)}`;
  const B = `0x${'bb'.repeat(20)}`;
  const places = [{ folder: DIR.toLowerCase(), name: 'x' }];
  const unsettledAt = (account: string, name: string) =>
    ({
      sequenceId: `0x${'01'.repeat(32)}`,
      account,
      state: 'PARTIAL',
      total: 2,
      committed: 1,
      effect: { kind: 'files.create', folder: DIR, name, file: '0x', revision: '0x' },
    }) as never;
  const base = {
    availability: { status: 'READY', account: A } as const,
    signer: A,
    unconfirmed: [],
    saves: [],
    places,
  };

  it("holds on the signer: a wallet switched to another account can never send A's plan", () => {
    // A has an unsettled save at x; the wallet now shows B; the plan was made for (and signs as) A.
    const r = folderHold(
      { ...base, availability: { status: 'READY', account: B }, saves: [unsettledAt(A, 'x')] },
      saveHold,
    );
    expect(r.hold).toEqual({ kind: 'account', signer: A, connected: B });
  });

  it('checks the unconfirmed pause first, before the wallet', () => {
    const r = folderHold(
      { ...base, availability: { status: 'NO_WALLET' }, unconfirmed: [{ places }] },
      saveHold,
    );
    expect(r.hold).toEqual({ kind: 'paused' });
    expect(folderHold({ ...base, unconfirmed: [{}] }, saveHold).hold).toEqual({ kind: 'paused' });
    // An unconfirmed edit of a file doesn't pause a folder save.
    expect(folderHold({ ...base, unconfirmed: [{ file: '0x01' }] }, saveHold).hold).toBeUndefined();
  });

  it('places that cannot be keyed are held fail-closed: by any unconfirmed or unsettled save', () => {
    const unknown = { ...base, places: undefined };
    expect(folderHold(unknown, saveHold).hold).toBeUndefined();
    expect(folderHold({ ...unknown, unconfirmed: [{ file: '0x01' }] }, saveHold).hold).toEqual({
      kind: 'paused',
    });
    expect(folderHold({ ...unknown, saves: [unsettledAt(A, 'y')] }, saveHold).hold).toEqual({
      kind: 'held',
    });
  });

  it('needs a READY wallet', () => {
    expect(folderHold({ ...base, availability: { status: 'NO_WALLET' } }, saveHold).hold).toEqual({
      kind: 'wallet',
    });
  });

  it('a new version is held by its file: an unconfirmed or unsettled save of that file, not another', () => {
    const F = `0x${'f1'.repeat(32)}`;
    const version = { ...base, places: [], file: F };
    const editOf = (account: string, file: string) =>
      ({
        sequenceId: `0x${'02'.repeat(32)}`,
        account,
        state: 'PARTIAL',
        total: 2,
        committed: 1,
        effect: { kind: 'files.edit', file, base: '0x', revision: '0x' },
      }) as never;
    expect(folderHold(version, saveHold).hold).toBeUndefined();
    expect(
      folderHold(
        { ...version, unconfirmed: [{ file: F.toUpperCase().replace('0X', '0x') }] },
        saveHold,
      ).hold,
    ).toEqual({ kind: 'paused' });
    expect(
      folderHold({ ...version, unconfirmed: [{ file: '0x01' }] }, saveHold).hold,
    ).toBeUndefined();
    expect(folderHold({ ...version, unconfirmed: [{}] }, saveHold).hold).toEqual({
      kind: 'paused',
    });
    expect(folderHold({ ...version, saves: [editOf(A, F)] }, saveHold).hold).toEqual({
      kind: 'held',
    });
    expect(folderHold({ ...version, saves: [editOf(A, '0x01')] }, saveHold).hold).toBeUndefined();
    expect(folderHold({ ...version, saves: [unsettledAt(A, 'x')] }, saveHold).hold).toBeUndefined();
  });

  it("holds per (folder, name) on the signer's saves only", () => {
    expect(folderHold({ ...base, saves: [unsettledAt(A, 'x')] }, saveHold).hold).toEqual({
      kind: 'held',
    });
    expect(folderHold({ ...base, saves: [unsettledAt(A, 'y')] }, saveHold).hold).toBeUndefined();
    expect(folderHold({ ...base, saves: [unsettledAt(B, 'x')] }, saveHold).hold).toBeUndefined();
  });
});

describe('renameStemEnd: what a Rename selects', () => {
  it('up to the last dot; all of a name with none, or whose only dot is first', () => {
    expect(renameStemEnd('draft.txt')).toBe(5);
    expect(renameStemEnd('notes.old.txt')).toBe(9);
    expect(renameStemEnd('README')).toBe(6);
    expect(renameStemEnd('.env')).toBe(4);
    expect(renameStemEnd('..env')).toBe(1);
    expect(renameStemEnd('trailing.')).toBe(8);
    expect(renameStemEnd('')).toBe(0);
  });
});
