// The folder's settings (its front page and its look; later its name and thumbnail), for the place
// the browser is at. They load on ENTERING the place, by point lookups: one per setting, the
// setting poll's exact name at the place, in the place Lens. Never by finding poll files in a
// listing, so a setting is right whatever the Data pane shows: a filter on, the poll on a later
// page, Governance never opened. The Wiki and the theme ask `settingFor(place, key)` and nothing
// else: they never read the listing or a DataType for a setting.
//
// After the SDK re-vendor, `lookUpSettings` (one function's body) becomes the SDK's own settings
// read. Until then the poll a setting names is counted by the hidden setting reader (entry.ts),
// whose sources are `polls` here, and its outcome lands in `sinks`.

import type { Efs, Lens } from '@efs/sdk';
import type { FileRef, FolderRow, ParentRef } from '@efs/sdk/files';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, state } from '../../state/signals.ts';
import { placeLens, pollLens } from './folder-model.ts';
import type { PlaceOutcome, PollSource, SettingSinks } from './governance.ts';
import { pollIdentity, settingSinks } from './governance.ts';
import { parentKey } from './navigation.ts';
import { readerOf } from './object-kind.ts';
import type { SettingOutcome } from './poll-model.ts';
import { type PollDecides, SETTING_POLLS } from './polls.ts';

/** A setting a place can have. */
export type SettingKey = PollDecides;

/**
 * The entry that decides a setting at a place: a setting poll, the Lens it is read in, and where
 * it is (the place itself, or for a setting that inherits, the nearest folder above with one).
 */
export interface SettingSource {
  /** The place the poll is at (navigation.ts parentKey). */
  readonly at: string;
  /** That place, as the SDK names it: what the poll names (a theme's images) is read from here. */
  readonly folder: ParentRef;
  readonly name: string;
  readonly author: FolderRow['author'];
  readonly file: FileRef;
  readonly lens: Lens;
}

/** A setting at a place, as its consumers see it. */
export type PlaceSetting =
  /** Not answered yet for this place (just entered it, or no reader). */
  | { readonly status: 'reading' }
  /** Nothing decides it here: the default. */
  | { readonly status: 'none' }
  /** The lookup couldn't answer (for now): the default is shown, and said so by its consumer. */
  | { readonly status: 'unknown' }
  /**
   * A poll decides it. `outcome`: what its count says, undefined while that is read; `mine`: read
   * right after this person's own vote.
   */
  | {
      readonly status: 'poll';
      readonly source: SettingSource;
      readonly outcome: SettingOutcome | undefined;
      readonly mine?: true;
    };

/** One lookup's answer for a setting at a place. */
export type SettingLookup =
  | { readonly status: 'none' }
  | { readonly status: 'unknown' }
  | { readonly status: 'poll'; readonly source: SettingSource };

export interface PlaceSettings {
  /** The setting `key` at `place` (navigation.ts parentKey). Reactive: read inside a computed or effect. */
  settingFor(place: string, key: SettingKey): PlaceSetting;
  /** The setting polls at the place on screen, for the hidden reader that counts them (today). */
  readonly polls: ReadonlySignal<readonly PollSource[]>;
  /** Where each setting poll's outcome goes (governance.ts decide). */
  readonly sinks: SettingSinks;
}

/** The lookups behind the service, injected so tests can answer them. */
export type SettingsLookUp = (
  efs: Efs,
  folder: ParentRef,
  reader: string | undefined,
  signal: AbortSignal,
) => Promise<Readonly<Record<SettingKey, SettingLookup>>>;

/** The SDK's one-name lookup (`@efs/sdk/files` lookupEntry), injected so tests can answer it. */
export type LookupEntry = typeof import('@efs/sdk/files').lookupEntry;

/**
 * Today's body: each setting poll's exact name looked up at the place, in the place Lens (one
 * `lookupEntry` each, in parallel). A shared path nobody registered has no entries: none.
 *
 * The poll, and everything it names (a theme), is read in its Lens (folder-model.ts pollLens): at
 * a shared path, where anyone may name a `view.poll.json`, only the one author whose entry the
 * place shows at that name, so a poll and what it names never come from two authors (PM
 * 2026-12-09); in a folder or a home, the place's Lens. Never one a link's suggested Lens put there.
 */
export const lookUpSettings: SettingsLookUp = async (efs, folder, reader, signal) =>
  lookUpWith((await import('@efs/sdk/files')).lookupEntry)(efs, folder, reader, signal);

/**
 * The places a setting is looked up at, nearest first: the place itself, then, for a setting that
 * inherits (polls.ts `inherits`), each shared path above it up to its first word. A folder or a
 * home opened by its own link has no path above it that this read can name: the place only.
 */
export function placesUp(folder: ParentRef, inherits: boolean): readonly ParentRef[] {
  if (!inherits || folder.kind !== 'path') return [folder];
  const out: ParentRef[] = [];
  for (let n = folder.words.length; n >= 1; n--)
    out.push({ kind: 'path', words: folder.words.slice(0, n) });
  return out;
}

/** `lookUpSettings` with the SDK's lookup given (tests). */
export const lookUpWith =
  (lookupEntry: LookupEntry): SettingsLookUp =>
  async (efs, folder, reader, signal) => {
    const one = async (at: ParentRef, name: string): Promise<SettingLookup> => {
      const lens = placeLens(efs, at, reader);
      try {
        const found = await lookupEntry(efs, { folder: at, name }, { lens, signal });
        if (found.status === 'ABSENT_PROVEN' || found.status === 'MASKED')
          return { status: 'none' };
        if (found.status !== 'PRESENT') {
          // A shared path nobody named anything at: nothing decides anything there.
          const unregistered =
            found.status === 'INVALID' && at.kind === 'path' && found.reason.code === 'NO_RECORD';
          return { status: unregistered ? 'none' : 'unknown' };
        }
        const row = found.selected;
        if (row.kind !== 'file' || row.target?.kind !== 'file') return { status: 'none' };
        return {
          status: 'poll',
          source: {
            at: parentKey(at),
            folder: at,
            name,
            author: row.author,
            file: row.target,
            lens: pollLens(efs, at, row.author, reader),
          },
        };
      } catch (error) {
        if (signal.aborted) throw error;
        console.error(error);
        return { status: 'unknown' };
      }
    };
    // Every lookup at once, in a fixed order (one batch: the place and each place above it for a
    // setting that inherits); the nearest that says anything but "none" decides.
    const answers = await Promise.all(
      SETTING_POLLS.map(
        async ({ decides, name, inherits }): Promise<[SettingKey, SettingLookup]> => {
          const found = await Promise.all(
            placesUp(folder, inherits === true).map((at) => one(at, name)),
          );
          return [decides, found.find((f) => f.status !== 'none') ?? { status: 'none' }];
        },
      ),
    );
    return Object.fromEntries(answers) as Record<SettingKey, SettingLookup>;
  };

/**
 * The settings service for the File Browser: created once, it looks a place's settings up each
 * time the browser enters a place (`place`), and again when the reader or the session changes.
 */
export function createPlaceSettings(o: {
  readonly host: AppHost;
  readonly place: ReadonlySignal<ParentRef | undefined>;
  readonly scope: OwnerScope;
  readonly lookUp?: SettingsLookUp;
}): PlaceSettings {
  const lookUp = o.lookUp ?? lookUpSettings;
  const sinks = settingSinks();
  const found = state<
    | {
        readonly place: string;
        readonly folder: ParentRef;
        readonly efs: Efs;
        readonly settings?: Readonly<Record<SettingKey, SettingLookup>>;
      }
    | undefined
  >(undefined);
  let loaded: string | undefined;
  let run: AbortController | undefined;
  // Saves that have landed (every part committed, or final): a save may start, rename, remove or
  // replace a setting's poll here, so the place is looked up again once one lands. Saves are few;
  // a lookup is a few point reads.
  const landed = computed(() =>
    o.host.saving.saves
      .get()
      .filter((p) => p.final || (p.total > 0 && p.committed === p.total))
      .map((p) => `${p.sequenceId}:${p.final ? 'f' : 'c'}`)
      .join(' '),
  );
  effect(o.scope, () => {
    const efs = verifiedEfs(o.host.reader.get());
    const folder = o.place.get();
    const reader = readerOf(o.host);
    const place = folder ? parentKey(folder) : undefined;
    const key = efs && place ? `${place}|${reader ?? ''}|${landed.get()}` : undefined;
    // The same place again (the listing re-read, a page turned): nothing is looked up again.
    if (key === loaded && efs === found.get()?.efs) return;
    // The same place after a save: what it found stays shown until the new answer (no flash).
    const again =
      loaded !== undefined &&
      key?.startsWith(`${place}|${reader ?? ''}|`) === true &&
      loaded.startsWith(`${place}|${reader ?? ''}|`);
    loaded = key;
    run?.abort();
    if (!efs || !folder || !place) {
      queueMicrotask(() => found.set(undefined));
      return;
    }
    const mine = new AbortController();
    run = mine;
    queueMicrotask(() => {
      if (mine.signal.aborted) return;
      if (!again) found.set({ place, folder, efs });
      lookUp(efs, folder, reader, mine.signal)
        .then((settings) => {
          if (!mine.signal.aborted) found.set({ place, folder, efs, settings });
        })
        .catch((error: unknown) => {
          if (mine.signal.aborted) return;
          console.error(error);
          const unknown = Object.fromEntries(
            SETTING_POLLS.map((s) => [s.decides, { status: 'unknown' }]),
          ) as Record<SettingKey, SettingLookup>;
          found.set({ place, folder, efs, settings: unknown });
        });
    });
  });
  o.scope.signal.addEventListener('abort', () => run?.abort());

  // Each setting's sink holds one place's outcome at a time (the last poll to decide). Kept here
  // by place, so a poll deciding for another place (one selected by its own link, say) never takes
  // this place's outcome away while the counted poll has nothing new to say.
  const byPlace = Object.fromEntries(
    SETTING_POLLS.map(({ decides }) => [
      decides,
      state<ReadonlyMap<string, PlaceOutcome>>(new Map()),
    ]),
  ) as unknown as Record<SettingKey, ReturnType<typeof state<ReadonlyMap<string, PlaceOutcome>>>>;
  for (const { decides } of SETTING_POLLS) {
    let last: PlaceOutcome | undefined;
    effect(o.scope, () => {
      const now = sinks[decides].get();
      const was = last;
      last = now;
      const kept = new Map(byPlace[decides].get());
      if (now) kept.set(now.place, now);
      else if (was) kept.delete(was.place);
      else return;
      byPlace[decides].set(kept);
    });
  }

  const settingFor = (place: string, key: SettingKey): PlaceSetting => {
    const f = found.get();
    const looked = f?.place === place ? f.settings?.[key] : undefined;
    if (!looked) return { status: 'reading' };
    if (looked.status !== 'poll') return looked;
    // Only what this place's own setting poll said (its file and author, at the place it is),
    // never another's.
    const said = byPlace[key].get().get(looked.source.at);
    const here =
      said?.poll === pollIdentity(looked.source.file.subject, looked.source.author)
        ? said
        : undefined;
    return {
      status: 'poll',
      source: looked.source,
      outcome: here?.outcome,
      ...(here?.mine ? { mine: true as const } : {}),
    };
  };

  const polls = computed<readonly PollSource[]>(() => {
    const f = found.get();
    if (!f?.settings) return [];
    return SETTING_POLLS.flatMap(({ decides }): PollSource[] => {
      const looked = f.settings?.[decides];
      if (looked?.status !== 'poll') return [];
      const { name, author, file, lens, at, folder } = looked.source;
      return [
        {
          efs: f.efs,
          place: at,
          folder,
          poll: { name, author, file, decides },
          lens,
        },
      ];
    });
  });

  return { settingFor, polls, sinks };
}

/** Whether the place has a front page chosen by vote (a poll decides it), as far as is known. */
export function hasFrontPoll(settings: PlaceSettings | undefined, place: string): boolean {
  return settings?.settingFor(place, 'front-page').status === 'poll';
}
