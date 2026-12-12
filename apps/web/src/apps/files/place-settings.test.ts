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
  type SettingLookup,
  type SettingsLookUp,
} from './place-settings.ts';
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
    };
  }) as unknown as LookupEntry;
}

describe('a place’s settings, looked up by name (never from a listing)', () => {
  it('one lookup per setting poll, by its exact name, in the place Lens', async () => {
    const calls: unknown[][] = [];
    const found = await lookUpWith(entries({ [WIKI_POLL]: { author: '0xfront' } }, calls))(
      efs,
      FOLDER,
      '0xreader',
      signal,
    );
    expect(calls.map(([name]) => name).sort()).toEqual([VIEW_POLL, WIKI_POLL].sort());
    for (const [, o] of calls) {
      expect(o).toMatchObject({
        lens: { place: { reader: '0xreader', owner: '0xowner', base: 'site-default-list' } },
      });
    }
    expect(found.look).toEqual({ status: 'none' });
    expect(found['front-page']).toMatchObject({ status: 'poll', source: { name: WIKI_POLL } });
  });

  it('at a shared path, a poll is read in the Lens of the one author whose entry the place shows', async () => {
    const found = await lookUpWith(
      entries({ [VIEW_POLL]: { author: '0xlook' }, [WIKI_POLL]: { author: '0xfront' } }),
    )(efs, PATH, '0xreader', signal);
    expect(found.look).toMatchObject({ status: 'poll', source: { lens: { from: ['0xlook'] } } });
    expect(found['front-page']).toMatchObject({
      status: 'poll',
      source: { lens: { from: ['0xfront'] } },
    });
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
    expect(found.look).toEqual({ status: 'none' });
    expect(found['front-page']).toEqual({ status: 'unknown' });
  });
});

describe('the settings service: entering a place looks its settings up; settingFor answers', () => {
  const host = (reader: ReturnType<typeof state<unknown>>, saves = state<unknown[]>([])) =>
    ({ reader, saving: { readingAccount: state(undefined), saves } }) as unknown as AppHost;
  const pinned = { status: 'PINNED', pin: { status: 'VERIFIED' }, efs };
  const poll: SettingLookup = {
    status: 'poll',
    source: {
      name: WIKI_POLL,
      author: '0xfront' as never,
      file: { kind: 'file', subject: '0xwiki' } as never,
      lens: {} as never,
    },
  };

  it('reading until the lookup answers; the poll’s outcome once counted; again only on another place', async () => {
    const scope = createScope();
    const place = state<ParentRef | undefined>(PATH);
    let answer!: (v: Record<'look' | 'front-page', SettingLookup>) => void;
    const lookUp = vi.fn<SettingsLookUp>(
      () =>
        new Promise((done) => {
          answer = done;
        }),
    );
    const settings = createPlaceSettings({ host: host(state(pinned)), place, scope, lookUp });
    expect(settings.settingFor(parentKey(PATH), 'front-page')).toEqual({ status: 'reading' });
    await vi.waitFor(() => expect(lookUp).toHaveBeenCalledTimes(1));
    answer({ look: { status: 'none' }, 'front-page': poll });
    const key = parentKey(PATH);
    await vi.waitFor(() => expect(settings.settingFor(key, 'front-page').status).toBe('poll'));
    expect(settings.settingFor(key, 'look')).toEqual({ status: 'none' });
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

  it('away from every place (a file opened by its own link) and back: looked up again, answered', async () => {
    const scope = createScope();
    const place = state<ParentRef | undefined>(FOLDER);
    const lookUp = vi.fn<SettingsLookUp>(async () => ({
      look: poll,
      'front-page': { status: 'none' },
    }));
    const settings = createPlaceSettings({ host: host(state(pinned)), place, scope, lookUp });
    const key = parentKey(FOLDER);
    await vi.waitFor(() => expect(settings.settingFor(key, 'look').status).toBe('poll'));
    place.set(undefined);
    await new Promise((r) => setTimeout(r, 0));
    place.set(FOLDER);
    await vi.waitFor(() => expect(settings.settingFor(key, 'look').status).toBe('poll'));
    expect(settings.polls.get()).toHaveLength(1);
    scope.dispose();
  });

  it('a save that lands (a poll started here, say) looks the place up again, keeping the last answer meanwhile', async () => {
    const scope = createScope();
    const saves = state<unknown[]>([]);
    let answer: Record<'look' | 'front-page', SettingLookup> = {
      look: { status: 'none' },
      'front-page': { status: 'none' },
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
    answer = { look: { status: 'none' }, 'front-page': poll };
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
    const lookUp = vi.fn<SettingsLookUp>(async () => ({ look: poll, 'front-page': poll }));
    const settings = createPlaceSettings({
      host: host(state(pinned)),
      place: state<ParentRef | undefined>(PATH),
      scope,
      lookUp,
    });
    const key = parentKey(PATH);
    await vi.waitFor(() => expect(settings.settingFor(key, 'look').status).toBe('poll'));
    const won = { phase: 'won' as const, winner: { target: '0xevil', label: 'X', question: 'Q' } };
    // Another poll file at this place, and the same file shown by another author: ignored.
    decide(settings.sinks, key, pollIdentity('0xother', '0xfront'), 'look', won, true);
    decide(settings.sinks, key, pollIdentity('0xwiki', '0xsomeone'), 'front-page', won, true);
    await new Promise((r) => setTimeout(r, 0));
    expect(settings.settingFor(key, 'look')).toMatchObject({ status: 'poll', outcome: undefined });
    expect(settings.settingFor(key, 'front-page')).toMatchObject({
      status: 'poll',
      outcome: undefined,
    });
    // The place's own poll, by its identity: counted.
    decide(settings.sinks, key, pollIdentity('0xwiki', '0xfront'), 'look', won, false);
    await vi.waitFor(() =>
      expect(settings.settingFor(key, 'look')).toMatchObject({ outcome: won }),
    );
    scope.dispose();
  });
});
