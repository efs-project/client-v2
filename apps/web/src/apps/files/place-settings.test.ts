import type { Efs } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { describe, expect, it, vi } from 'vitest';
import { createScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { state } from '../../state/signals.ts';
import { decide, pollIdentity } from './governance.ts';
import { parentKey } from './navigation.ts';
import {
  createPlaceSettings,
  type LookupEntry,
  lookUpWith,
  type PlaceCheck,
  placeAndOpen,
  placeStillSelects,
  placesUp,
  placeToCheck,
  type SettingLookup,
  type SettingsLookUp,
} from './place-settings.ts';
import type { Basis } from './poll-model.ts';
import { WIKI_POLL } from './polls.ts';
import { VIEW_POLL } from './view-model.ts';

const efs = {
  lens: {
    default: 'site-default-list',
    from: (principals: readonly string[]) => ({ from: principals }),
    place: (o: unknown) => ({ place: o }),
  },
} as unknown as Efs;
const PATH: ParentRef = { kind: 'path', words: ['humanode'] };
const FOLDER = { kind: 'folder', directory: '0xd', owner: '0xowner' } as unknown as ParentRef;
const signal = new AbortController().signal;

/** lookupEntry, answering by name: a present file entry by `author`, or a status. */
function entries(
  at: Readonly<Record<string, { author: string } | 'ABSENT_PROVEN' | 'MASKED' | 'UNKNOWN'>>,
  calls: unknown[][] = [],
): LookupEntry {
  return (async (_efs: Efs, entry: { name: string }, o: unknown) => {
    calls.push([entry.name, o]);
    const a = at[entry.name] ?? 'ABSENT_PROVEN';
    if (typeof a === 'string') return { kind: 'efs.entry', status: a, entry };
    return {
      kind: 'efs.entry',
      status: 'PRESENT',
      entry,
      selected: {
        name: entry.name,
        kind: 'file',
        author: a.author,
        target: { kind: 'file', subject: `0x${entry.name}` },
      },
      basis: LOOKUP_BASIS,
    };
  }) as unknown as LookupEntry;
}
const LOOKUP_BASIS = { chainId: 31337, blockNumber: 7n, blockHash: '0xb7' };

describe('a place’s settings, looked up by name (never from a listing)', () => {
  it('one lookup per setting poll, by its exact name, in the place Lens', async () => {
    const calls: unknown[][] = [];
    const found = await lookUpWith(entries({ [WIKI_POLL]: { author: '0xfront' } }, calls))(
      efs,
      FOLDER,
      '0xreader',
      signal,
    );
    expect(calls.map(([name]) => name).sort()).toEqual(
      [VIEW_POLL, WIKI_POLL, 'featured.poll.json'].sort(),
    );
    for (const [, o] of calls) {
      expect(o).toMatchObject({
        lens: { place: { reader: '0xreader', owner: '0xowner', base: 'site-default-list' } },
      });
    }
    expect(found.theme).toEqual({ status: 'none' });
    expect(found.featured).toEqual({ status: 'none' });
    expect(found['front-page']).toMatchObject({ status: 'poll', source: { name: WIKI_POLL } });
  });

  it('at a shared path, a poll is read in the Lens of the one author whose entry the place shows', async () => {
    const found = await lookUpWith(
      entries({ [VIEW_POLL]: { author: '0xlook' }, [WIKI_POLL]: { author: '0xfront' } }),
    )(efs, PATH, '0xreader', signal);
    expect(found.theme).toMatchObject({ status: 'poll', source: { lens: { from: ['0xlook'] } } });
    expect(found['front-page']).toMatchObject({
      status: 'poll',
      source: { lens: { from: ['0xfront'] } },
    });
  });

  it("at the shared root (ownerless, like a path), the one author whose entry it shows: never another author's same-named file", async () => {
    const found = await lookUpWith(entries({ [VIEW_POLL]: { author: '0xlook' } }))(
      efs,
      { kind: 'root' },
      '0xreader',
      signal,
    );
    expect(found.theme).toMatchObject({ status: 'poll', source: { lens: { from: ['0xlook'] } } });
  });

  it('in a folder, the place Lens (the reader, the owner, then the site’s default list)', async () => {
    const found = await lookUpWith(entries({ [WIKI_POLL]: { author: '0xfront' } }))(
      efs,
      FOLDER,
      '0xreader',
      signal,
    );
    expect(found['front-page']).toMatchObject({
      source: {
        lens: { place: { reader: '0xreader', owner: '0xowner', base: 'site-default-list' } },
      },
    });
  });

  it('hidden is none; a lookup that can’t answer is unknown, never none', async () => {
    const found = await lookUpWith(entries({ [VIEW_POLL]: 'MASKED', [WIKI_POLL]: 'UNKNOWN' }))(
      efs,
      PATH,
      undefined,
      signal,
    );
    expect(found.theme).toEqual({ status: 'none' });
    expect(found['front-page']).toEqual({ status: 'unknown' });
  });
  it('the theme inherits: the place and each shared path above it, all at once, the nearest deciding', async () => {
    const deep: ParentRef = { kind: 'path', words: ['humanode', 'library', 'notes'] };
    const asked: string[] = [];
    const lookupEntry = (async (_efs: Efs, e: { folder: ParentRef; name: string }) => {
      const at = e.folder.kind === 'path' ? e.folder.words.join('/') : '?';
      asked.push(`${e.name}@${at}`);
      // A theme poll at the root word and one level down; none at the place itself.
      if (e.name === VIEW_POLL && (at === 'humanode' || at === 'humanode/library'))
        return {
          kind: 'efs.entry',
          status: 'PRESENT',
          entry: e,
          selected: {
            name: e.name,
            kind: 'file',
            author: `0x${at}`,
            target: { kind: 'file', subject: '0xt' },
          },
        };
      return { kind: 'efs.entry', status: 'ABSENT_PROVEN', entry: e };
    }) as unknown as LookupEntry;
    const found = await lookUpWith(lookupEntry)(efs, deep, undefined, signal);
    expect(found.theme).toMatchObject({
      status: 'poll',
      source: {
        at: parentKey({ kind: 'path', words: ['humanode', 'library'] }),
        author: '0xhumanode/library',
      },
      // The polls further up, nearest first, for when every nearer one has no votes yet.
      above: [{ status: 'poll', source: { author: '0xhumanode' } }],
    });
    expect(asked.filter((a) => a.startsWith(VIEW_POLL)).sort()).toEqual(
      [
        `${VIEW_POLL}@humanode`,
        `${VIEW_POLL}@humanode/library`,
        `${VIEW_POLL}@humanode/library/notes`,
      ].sort(),
    );
    // The front page does not inherit: the place only.
    expect(asked.filter((a) => a.startsWith(WIKI_POLL))).toEqual([
      `${WIKI_POLL}@humanode/library/notes`,
    ]);
  });

  it('a nearer place that can’t answer is unknown, never a farther poll', async () => {
    const deep: ParentRef = { kind: 'path', words: ['humanode', 'library'] };
    const lookupEntry = (async (_efs: Efs, e: { folder: ParentRef; name: string }) => {
      const at = e.folder.kind === 'path' ? e.folder.words.join('/') : '?';
      if (e.name === VIEW_POLL && at === 'humanode/library')
        return { kind: 'efs.entry', status: 'UNKNOWN', entry: e };
      if (e.name === VIEW_POLL && at === 'humanode')
        return {
          kind: 'efs.entry',
          status: 'PRESENT',
          entry: e,
          selected: {
            name: e.name,
            kind: 'file',
            author: '0xroot',
            target: { kind: 'file', subject: '0xt' },
          },
        };
      return { kind: 'efs.entry', status: 'ABSENT_PROVEN', entry: e };
    }) as unknown as LookupEntry;
    const found = await lookUpWith(lookupEntry)(efs, deep, undefined, signal);
    expect(found.theme).toEqual({ status: 'unknown' });
  });

  it('a folder opened by its own link: the place only', () => {
    expect(placesUp(FOLDER, true)).toEqual([FOLDER]);
    expect(placesUp(PATH, false)).toEqual([PATH]);
    expect(placesUp({ kind: 'path', words: ['a', 'b'] }, true)).toEqual([
      { kind: 'path', words: ['a', 'b'] },
      { kind: 'path', words: ['a'] },
    ]);
  });
});

describe('the settings service: entering a place looks its settings up; settingFor answers', () => {
  const host = (reader: ReturnType<typeof state<unknown>>, saves = state<unknown[]>([])) =>
    ({ reader, saving: { readingAccount: state(undefined), saves } }) as unknown as AppHost;
  const pinned = { status: 'PINNED', pin: { status: 'VERIFIED' }, efs };
  const poll: SettingLookup = {
    status: 'poll',
    source: {
      at: parentKey(PATH),
      folder: PATH,
      name: WIKI_POLL,
      author: '0xfront' as never,
      file: { kind: 'file', subject: '0xwiki' } as never,
      lens: {} as never,
    },
  };

  it('reading until the lookup answers; the poll’s outcome once counted; again only on another place', async () => {
    const scope = createScope();
    const place = state<ParentRef | undefined>(PATH);
    let answer!: (v: Record<'theme' | 'front-page' | 'featured', SettingLookup>) => void;
    const lookUp = vi.fn<SettingsLookUp>(
      () =>
        new Promise((done) => {
          answer = done;
        }),
    );
    const settings = createPlaceSettings({ host: host(state(pinned)), place, scope, lookUp });
    expect(settings.settingFor(parentKey(PATH), 'front-page')).toEqual({ status: 'reading' });
    await vi.waitFor(() => expect(lookUp).toHaveBeenCalledTimes(1));
    answer({ theme: { status: 'none' }, 'front-page': poll, featured: { status: 'none' } });
    const key = parentKey(PATH);
    await vi.waitFor(() => expect(settings.settingFor(key, 'front-page').status).toBe('poll'));
    expect(settings.settingFor(key, 'theme')).toEqual({ status: 'none' });
    // The hidden reader counts the poll it found; its outcome comes back through the sinks.
    expect(settings.polls.get().map((p) => p.poll.name)).toEqual([WIKI_POLL]);
    const won = { phase: 'won' as const, winner: { target: '0xpage', label: 'A', question: 'Q' } };
    decide(settings.sinks, key, pollIdentity('0xwiki', '0xfront'), 'front-page', won, true);
    await vi.waitFor(() =>
      expect(settings.settingFor(key, 'front-page')).toMatchObject({ outcome: won, mine: true }),
    );
    // An outcome for another place is no outcome here, and doesn't take this place's away.
    decide(
      settings.sinks,
      'elsewhere',
      pollIdentity('0xwiki', '0xfront'),
      'front-page',
      { ...won, winner: { ...won.winner, label: 'B' } },
      false,
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(settings.settingFor(key, 'front-page')).toMatchObject({ outcome: won });
    expect(settings.settingFor('elsewhere', 'front-page')).toEqual({ status: 'reading' });
    // The same place again (a listing re-read hands a new folder object): no second lookup.
    place.set({ kind: 'path', words: ['humanode'] });
    await new Promise((r) => setTimeout(r, 0));
    expect(lookUp).toHaveBeenCalledTimes(1);
    // Another place: looked up afresh, reading meanwhile.
    place.set({ kind: 'path', words: ['other'] });
    await vi.waitFor(() => expect(lookUp).toHaveBeenCalledTimes(2));
    expect(settings.settingFor(key, 'front-page')).toEqual({ status: 'reading' });
    scope.dispose();
  });

  it('a look poll with no votes is as if it weren’t there: none here, and the next poll up is counted and decides', async () => {
    const scope = createScope();
    const place = state<ParentRef | undefined>(PATH);
    const source = (at: string, author: string, subject: string) => ({
      at,
      folder: PATH,
      name: VIEW_POLL,
      author: author as never,
      file: { kind: 'file', subject } as never,
      lens: {} as never,
    });
    const near = source(parentKey(PATH), '0xnear', '0xv1');
    const far = source('far', '0xfar', '0xv2');
    const lookUp = vi.fn<SettingsLookUp>(async () => ({
      theme: { status: 'poll', source: near, above: [{ status: 'poll', source: far }] },
      'front-page': { status: 'none' },
      featured: { status: 'none' },
    }));
    const settings = createPlaceSettings({ host: host(state(pinned)), place, scope, lookUp });
    const key = parentKey(PATH);
    await vi.waitFor(() => expect(settings.settingFor(key, 'theme').status).toBe('poll'));
    // Only the nearest is counted until it says it has no votes.
    expect(settings.polls.get().map((p) => p.place)).toEqual([key]);
    decide(
      settings.sinks,
      key,
      pollIdentity('0xv1', '0xnear'),
      'theme',
      { phase: 'unvoted', question: 'Which look?' },
      false,
    );
    await vi.waitFor(() => expect(settings.polls.get().map((p) => p.place)).toEqual([key, 'far']));
    // The one above is being counted: reading, from it.
    expect(settings.settingFor(key, 'theme')).toMatchObject({
      status: 'poll',
      source: { at: 'far' },
      outcome: undefined,
    });
    // It has no votes either: nothing decides the look here, and the line can say why.
    decide(
      settings.sinks,
      'far',
      pollIdentity('0xv2', '0xfar'),
      'theme',
      { phase: 'unvoted', question: 'Up there?' },
      false,
    );
    await vi.waitFor(() =>
      expect(settings.settingFor(key, 'theme')).toEqual({ status: 'none', unvoted: near }),
    );
    // A vote up there: its look applies here (nearest first carries on upward).
    const won = {
      phase: 'won' as const,
      winner: {
        target: '0xpaper',
        label: 'Paper',
        question: 'Up there?',
        decidedBy: 'votes' as const,
      },
    };
    decide(settings.sinks, 'far', pollIdentity('0xv2', '0xfar'), 'theme', won, false);
    await vi.waitFor(() =>
      expect(settings.settingFor(key, 'theme')).toMatchObject({
        status: 'poll',
        source: { at: 'far' },
        outcome: won,
      }),
    );
    // The first vote here: this folder's own poll decides again, and only it is counted.
    const mine = { ...won, winner: { ...won.winner, target: '0xdawn', label: 'Dawn' } };
    decide(settings.sinks, key, pollIdentity('0xv1', '0xnear'), 'theme', mine, true);
    await vi.waitFor(() =>
      expect(settings.settingFor(key, 'theme')).toMatchObject({
        status: 'poll',
        source: { at: key },
        outcome: mine,
        mine: true,
      }),
    );
    expect(settings.polls.get().map((p) => p.place)).toEqual([key]);
    scope.dispose();
  });

  it('away from every place (a file opened by its own link) and back: looked up again, answered', async () => {
    const scope = createScope();
    const place = state<ParentRef | undefined>(FOLDER);
    const lookUp = vi.fn<SettingsLookUp>(async () => ({
      theme: poll,
      'front-page': { status: 'none' },
      featured: { status: 'none' },
    }));
    const settings = createPlaceSettings({ host: host(state(pinned)), place, scope, lookUp });
    const key = parentKey(FOLDER);
    await vi.waitFor(() => expect(settings.settingFor(key, 'theme').status).toBe('poll'));
    place.set(undefined);
    await new Promise((r) => setTimeout(r, 0));
    place.set(FOLDER);
    await vi.waitFor(() => expect(settings.settingFor(key, 'theme').status).toBe('poll'));
    expect(settings.polls.get()).toHaveLength(1);
    scope.dispose();
  });

  it('a save that lands (a poll started here, say) looks the place up again, keeping the last answer meanwhile', async () => {
    const scope = createScope();
    const saves = state<unknown[]>([]);
    let answer: Record<'theme' | 'front-page' | 'featured', SettingLookup> = {
      theme: { status: 'none' },
      'front-page': { status: 'none' },
      featured: { status: 'none' },
    };
    const lookUp = vi.fn<SettingsLookUp>(async () => answer);
    const settings = createPlaceSettings({
      host: host(state(pinned), saves),
      place: state<ParentRef | undefined>(PATH),
      scope,
      lookUp,
    });
    const key = parentKey(PATH);
    await vi.waitFor(() => expect(settings.settingFor(key, 'front-page').status).toBe('none'));
    answer = { theme: { status: 'none' }, 'front-page': poll, featured: { status: 'none' } };
    // Sent, not landed: nothing yet.
    saves.set([{ sequenceId: 's1', final: false, total: 1, committed: 0 }]);
    await new Promise((r) => setTimeout(r, 0));
    expect(lookUp).toHaveBeenCalledTimes(1);
    saves.set([{ sequenceId: 's1', final: false, total: 1, committed: 1 }]);
    expect(settings.settingFor(key, 'front-page').status).toBe('none');
    await vi.waitFor(() => expect(settings.settingFor(key, 'front-page').status).toBe('poll'));
    expect(lookUp).toHaveBeenCalledTimes(2);
    scope.dispose();
  });

  it('a selected poll that is not the place’s setting poll (another file, or another author’s entry) never changes the look or the front page', async () => {
    const scope = createScope();
    const lookUp = vi.fn<SettingsLookUp>(async () => ({
      theme: poll,
      'front-page': poll,
      featured: { status: 'none' },
    }));
    const settings = createPlaceSettings({
      host: host(state(pinned)),
      place: state<ParentRef | undefined>(PATH),
      scope,
      lookUp,
    });
    const key = parentKey(PATH);
    await vi.waitFor(() => expect(settings.settingFor(key, 'theme').status).toBe('poll'));
    const won = { phase: 'won' as const, winner: { target: '0xevil', label: 'X', question: 'Q' } };
    // Another poll file at this place, and the same file shown by another author: ignored.
    decide(settings.sinks, key, pollIdentity('0xother', '0xfront'), 'theme', won, true);
    decide(settings.sinks, key, pollIdentity('0xwiki', '0xsomeone'), 'front-page', won, true);
    await new Promise((r) => setTimeout(r, 0));
    expect(settings.settingFor(key, 'theme')).toMatchObject({ status: 'poll', outcome: undefined });
    expect(settings.settingFor(key, 'front-page')).toMatchObject({
      status: 'poll',
      outcome: undefined,
    });
    // The place's own poll, by its identity: counted.
    decide(settings.sinks, key, pollIdentity('0xwiki', '0xfront'), 'theme', won, false);
    await vi.waitFor(() =>
      expect(settings.settingFor(key, 'theme')).toMatchObject({ outcome: won }),
    );
    scope.dispose();
  });
});

describe('placeStillSelects: before a vote on a place setting, the place read again', () => {
  const FILE = { kind: 'file', subject: '0xview.poll.json' } as never;
  const ask = (lookup: LookupEntry, author = '0xA', calls: unknown[][] = []) =>
    placeStillSelects(efs, lookup, {
      folder: PATH,
      name: 'view.poll.json',
      author,
      file: FILE,
      reader: '0xreader',
      signal,
    }).then((r) => [r, calls] as const);
  it('the same author and file at the name: same; read in the place Lens with the reader', async () => {
    const calls: unknown[][] = [];
    const [r] = await ask(entries({ 'view.poll.json': { author: '0xA' } }, calls), '0xa', calls);
    // With the lookup's files-chain block, for the open to be compared against (placeAndOpen).
    expect(r).toEqual({ place: 'same', basis: LOOKUP_BASIS });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toBe('view.poll.json');
  });
  it("another author's entry selected now (identical bytes or not): changed", async () => {
    const [r] = await ask(entries({ 'view.poll.json': { author: '0xB' } }));
    expect(r).toEqual({ place: 'changed' });
  });
  it('the name masked or gone while the old file stays readable: changed', async () => {
    expect((await ask(entries({ 'view.poll.json': 'MASKED' })))[0]).toEqual({ place: 'changed' });
    expect((await ask(entries({ 'view.poll.json': 'ABSENT_PROVEN' })))[0]).toEqual({
      place: 'changed',
    });
  });
  it("the read can't answer: unknown (never same)", async () => {
    expect((await ask(entries({ 'view.poll.json': 'UNKNOWN' })))[0]).toEqual({ place: 'unknown' });
    const throws = (async () => {
      throw new Error('rpc down');
    }) as unknown as LookupEntry;
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await ask(throws))[0]).toEqual({ place: 'unknown' });
    err.mockRestore();
  });
  it('another file at the name, by the same author: changed', async () => {
    const other = (async (_e: Efs, entry: { name: string }) => ({
      kind: 'efs.entry',
      status: 'PRESENT',
      entry,
      selected: {
        name: entry.name,
        kind: 'file',
        author: '0xA',
        target: { kind: 'file', subject: '0xother' },
      },
    })) as unknown as LookupEntry;
    expect((await ask(other))[0]).toEqual({ place: 'changed' });
  });
});

describe('placeAndOpen: the place lookup and the fresh open tied to one files-chain block (Codex 13:50)', () => {
  // Codex's control (shots/core-cut-1213.IiDCzlxA/place-turn-3xya6N/facts.json): A's File F was
  // reviewed; at 84 the name still selected A's F (a new revision), at 85 B's G, at 86 still B's G
  // while A put the reviewed revision back on F. A lookup at 84 and an open at 86 each look fine.
  const at = (n: number, hash: string) =>
    ({ chainId: 14853, blockNumber: BigInt(n), blockHash: hash }) as unknown as Basis;
  const B84 = at(84, '0x9b5e3647e7834268ea5ddfa0f55e71d24f03e70f46e7f16781595bb3a4587973');
  const B86 = at(86, '0xef0e76db70d19763ac6a10952e69ffe77faa8b1d6e344d1cde0bb951f3191e58');
  type Open = { readonly phase: 'shown'; readonly file: typeof B84 } | { readonly phase: 'gone' };
  const fileOf = (v: Open) => (v.phase === 'shown' ? v.file : undefined);
  const reads = (places: PlaceCheck[], opens: Open[]) => {
    const calls = { place: 0, open: 0 };
    return {
      calls,
      read: {
        place: async () => places[calls.place++] as PlaceCheck,
        open: async () => opens[calls.open++] as Open,
      },
    };
  };
  it("Codex's sequence: lookup same at 84, open at 86: both read once more; the name selects B's G at 86: changed", async () => {
    const { calls, read } = reads(
      [{ place: 'same', basis: B84 }, { place: 'changed' }],
      [
        { phase: 'shown', file: B86 },
        { phase: 'shown', file: B86 },
      ],
    );
    expect((await placeAndOpen(read, fileOf)).place).toBe('changed');
    expect(calls).toEqual({ place: 2, open: 2 });
  });
  it('the two reads at one block (chain, height and hash): same, read once', async () => {
    const { calls, read } = reads([{ place: 'same', basis: B86 }], [{ phase: 'shown', file: B86 }]);
    const r = await placeAndOpen(read, fileOf);
    expect(r).toEqual({ place: 'same', fresh: { phase: 'shown', file: B86 } });
    expect(calls).toEqual({ place: 1, open: 1 });
  });
  it('apart, then together on the second round: same', async () => {
    const { read } = reads(
      [
        { place: 'same', basis: B84 },
        { place: 'same', basis: B86 },
      ],
      [
        { phase: 'shown', file: B86 },
        { phase: 'shown', file: B86 },
      ],
    );
    expect((await placeAndOpen(read, fileOf)).place).toBe('same');
  });
  it('apart twice: changed (never a third read); the same height with another hash is apart', async () => {
    const reorg = { ...B86, blockHash: '0x01' } as Basis;
    const { calls, read } = reads(
      [
        { place: 'same', basis: reorg },
        { place: 'same', basis: reorg },
      ],
      [
        { phase: 'shown', file: B86 },
        { phase: 'shown', file: B86 },
        { phase: 'shown', file: B86 },
      ],
    );
    expect((await placeAndOpen(read, fileOf)).place).toBe('changed');
    expect(calls).toEqual({ place: 2, open: 2 });
  });
  it('a lookup that is not same is final; an open with no files-chain block is unknown', async () => {
    expect(
      (
        await placeAndOpen(
          reads([{ place: 'unknown' }], [{ phase: 'shown', file: B86 }]).read,
          fileOf,
        )
      ).place,
    ).toBe('unknown');
    expect(
      (await placeAndOpen(reads([{ place: 'same', basis: B86 }], [{ phase: 'gone' }]).read, fileOf))
        .place,
    ).toBe('unknown');
  });
});

describe('placeToCheck: a poll said to decide a place is never sent without its place known', () => {
  const FILE = { kind: 'file', subject: '0xpoll' } as never;
  const full = {
    decides: 'look',
    file: FILE,
    folder: PATH,
    name: 'view.poll.json',
    shownBy: '0xA',
  };
  it('no decides: exact (voted on as opened)', () => {
    expect(placeToCheck({ ...full, decides: undefined })).toBe('exact');
    expect(
      placeToCheck({
        decides: undefined,
        file: FILE,
        folder: undefined,
        name: undefined,
        shownBy: undefined,
      }),
    ).toBe('exact');
  });
  it('decides, with folder, name, entry author or file missing: unknown (no send)', () => {
    for (const key of ['file', 'folder', 'name', 'shownBy'] as const)
      expect(placeToCheck({ ...full, [key]: undefined })).toBe('unknown');
    expect(placeToCheck({ ...full, name: '' })).toBe('unknown');
  });
  it('decides with all four: the place to read again, by that entry author', () => {
    expect(placeToCheck(full)).toEqual({
      file: FILE,
      folder: PATH,
      name: 'view.poll.json',
      author: '0xA',
    });
  });
});
