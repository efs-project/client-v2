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
import { type Basis, sameBasis } from './poll-model.ts';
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
  /**
   * Nothing decides it here: the default. `unvoted`: the nearest poll for it has no votes yet and
   * its setting waits for one (polls.ts setsNothingYet: the look), so it is as if it weren't there.
   */
  | { readonly status: 'none'; readonly unvoted?: SettingSource }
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
  | {
      readonly status: 'poll';
      readonly source: SettingSource;
      /**
       * For a setting that inherits, what the places further up said (nearest first, "none" left
       * out): asked for only while every poll nearer has no votes (`unvotedSetsNothing`).
       */
      readonly above?: readonly SettingLookup[];
    };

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
 * Just before a vote on a poll offered as deciding a place's setting: does the place, read again
 * under the same reader and its full listed Lens (placeLens, the Lens the setting was found in),
 * still select that poll at that name, by the same entry author, naming the same file? `same`, or
 * `changed` (another author's entry selected now, another file, a masked or removed name, not a
 * file), or `unknown` (the read couldn't answer). Only `same` may send: the poll file itself stays
 * readable after its name moves on, so reopening the file alone can't tell (the SDK owner,
 * 2026-12-13 07:22, 12:54). An exactly opened ballot (no place) never asks this. `same` carries the
 * lookup's files-chain block: the open a send rests on must be at that very block (placeAndOpen).
 */
export async function placeStillSelects(
  efs: Efs,
  lookupEntry: LookupEntry,
  o: {
    readonly folder: ParentRef;
    readonly name: string;
    readonly author: string;
    readonly file: FileRef;
    readonly reader: string | undefined;
    readonly signal: AbortSignal;
  },
): Promise<PlaceCheck> {
  let found: Awaited<ReturnType<LookupEntry>>;
  try {
    found = await lookupEntry(
      efs,
      { folder: o.folder, name: o.name },
      { lens: placeLens(efs, o.folder, o.reader), signal: o.signal },
    );
  } catch (error) {
    if (o.signal.aborted) throw error;
    console.error(error);
    return UNKNOWN;
  }
  if (found.status === 'ABSENT_PROVEN' || found.status === 'MASKED') return CHANGED;
  if (found.status !== 'PRESENT') return UNKNOWN;
  const row = found.selected;
  if (row.kind !== 'file' || row.target?.kind !== 'file') return CHANGED;
  return String(row.author).toLowerCase() === o.author.toLowerCase() &&
    row.target.subject.toLowerCase() === o.file.subject.toLowerCase()
    ? { place: 'same', basis: found.basis }
    : CHANGED;
}

/**
 * Which place check a send needs: `exact` (no `decides`: an exactly opened ballot, voted on as it
 * is), the place to read again, or `unknown` when the poll is said to decide a place but the folder,
 * name, entry author or file isn't known here: never sent, review again (PM 2026-12-13).
 */
export function placeToCheck(o: {
  readonly decides: unknown;
  readonly file: FileRef | undefined;
  readonly folder: ParentRef | undefined;
  readonly name: string | undefined;
  readonly shownBy: string | undefined;
}):
  | 'exact'
  | 'unknown'
  | {
      readonly file: FileRef;
      readonly folder: ParentRef;
      readonly name: string;
      readonly author: string;
    } {
  if (o.decides === undefined) return 'exact';
  if (!o.file || !o.folder || !o.name || !o.shownBy) return 'unknown';
  return { file: o.file, folder: o.folder, name: o.name, author: o.shownBy };
}

/** What placeStillSelects found: `same` at a files-chain block, or not. */
export type PlaceCheck =
  | { readonly place: 'same'; readonly basis: Basis }
  | { readonly place: 'changed' | 'unknown' };
const CHANGED: PlaceCheck = { place: 'changed' };
const UNKNOWN: PlaceCheck = { place: 'unknown' };

/**
 * The two reads a vote on a place's setting rests on, tied together (Codex 2026-12-13 13:50, "One
 * named ballot at a time"): the place lookup (placeStillSelects) and the poll's fresh open are two
 * reads, and each may be honest at its own block while the name selected another poll in between.
 * `same` only when the lookup said same AND the open was made at that very files-chain block
 * (chain, height and hash; never a count-chain block: `fileBasis` is the open's own basis). On a
 * mismatch both reads are made once more; still apart: `changed`. An open with no files-chain block
 * (not opened) is `unknown`. Nothing is claimed or sent here: a caller sends only on `same`.
 */
export async function placeAndOpen<V>(
  read: { readonly place: () => Promise<PlaceCheck>; readonly open: () => Promise<V> },
  fileBasis: (fresh: V) => Basis | undefined,
): Promise<{ readonly place: 'same' | 'changed' | 'unknown'; readonly fresh: V }> {
  for (let round = 0; ; round += 1) {
    const place = await read.place();
    const fresh = await read.open();
    if (place.place !== 'same') return { place: place.place, fresh };
    const at = fileBasis(fresh);
    if (at === undefined) return { place: 'unknown', fresh };
    if (sameBasis(place.basis, at)) return { place: 'same', fresh };
    if (round >= 1) return { place: 'changed', fresh };
  }
}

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
          const said = found.filter((f) => f.status !== 'none');
          const [nearest, ...above] = said;
          if (!nearest) return [decides, { status: 'none' }];
          return [
            decides,
            nearest.status === 'poll' && above.length > 0 ? { ...nearest, above } : nearest,
          ];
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

  /** What one poll's count said (its file and author, at the place it is), never another's. */
  const outcomeOf = (key: SettingKey, source: SettingSource) => {
    const said = byPlace[key].get().get(source.at);
    return said?.poll === pollIdentity(source.file.subject, source.author) ? said : undefined;
  };

  /**
   * The polls that decide `key`, nearest first, as far as they need counting: a poll with no votes
   * whose setting waits for one (the look) is as if it weren't there, so the next one up is asked
   * (James 2026-12-13; nearest folder first, 2026-12-08). `decided`: the first that says anything.
   */
  const walk = (
    key: SettingKey,
    looked: Extract<SettingLookup, { status: 'poll' }>,
  ): {
    readonly counted: readonly SettingSource[];
    readonly decided: PlaceSetting;
  } => {
    const counted: SettingSource[] = [];
    let unvoted: SettingSource | undefined;
    for (const step of [looked, ...(looked.above ?? [])]) {
      if (step.status === 'unknown') return { counted, decided: { status: 'unknown' } };
      if (step.status !== 'poll') continue;
      counted.push(step.source);
      const here = outcomeOf(key, step.source);
      if (here?.outcome.phase === 'unvoted') {
        unvoted ??= step.source;
        continue;
      }
      return {
        counted,
        decided: {
          status: 'poll',
          source: step.source,
          outcome: here?.outcome,
          ...(here?.mine ? { mine: true as const } : {}),
        },
      };
    }
    return { counted, decided: { status: 'none', ...(unvoted ? { unvoted } : {}) } };
  };

  const settingFor = (place: string, key: SettingKey): PlaceSetting => {
    const f = found.get();
    const looked = f?.place === place ? f.settings?.[key] : undefined;
    if (!looked) return { status: 'reading' };
    if (looked.status !== 'poll') return looked;
    return walk(key, looked).decided;
  };

  const polls = computed<readonly PollSource[]>(() => {
    const f = found.get();
    if (!f?.settings) return [];
    return SETTING_POLLS.flatMap(({ decides }): PollSource[] => {
      const looked = f.settings?.[decides];
      if (looked?.status !== 'poll') return [];
      return walk(decides, looked).counted.map(({ name, author, file, lens, at, folder }) => ({
        efs: f.efs,
        place: at,
        folder,
        poll: { name, author, file, decides },
        lens,
      }));
    });
  });

  return { settingFor, polls, sinks };
}

/** Whether the place has a front page chosen by vote (a poll decides it), as far as is known. */
export function hasFrontPoll(settings: PlaceSettings | undefined, place: string): boolean {
  return settings?.settingFor(place, 'front-page').status === 'poll';
}
