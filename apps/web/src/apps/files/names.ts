// Names for what a tag lists, from the SDK and never invented (spec §3.7, tags-0.1 §5.5):
//
// - A file in a tag: its tagger's own name for it (their home or a folder they made), else its
//   creator's, else the first Lens author's (`fileNames`). A row with no name shows its short id,
//   never "no name": a null name from a read that wasn't complete isn't proven absent.
// - A tag's shown name (PM ruling, typed names, sdk-v2 2b1535d): each segment as the SDK's
//   topicName gives it, never a reader of our own: a label in the reader's languages, else the
//   writer's own typed spelling ("Music" for music, the "und" label), else the word (`source`
//   "label", "typed" or "word"). A label or typed form is text (labelParts, direction isolated
//   like a file name); a word is shown as words are (wordParts). Names are never read from
//   everyone: the Lens's listed authors only. The stored words stay reachable: a link holds them,
//   and where a shown name differs the words are said beside it (a title or a words line).
// Reads are batched (fileNames takes at most 32 files a call) and run one after another.

import type { Efs, Lens } from '@efs/sdk';
import type { FileNameRow, SegmentName, TopicRow } from '@efs/sdk/tags';
import { withoutEveryone } from '../../session/lens-everyone.ts';
import { labelParts, type VisibleParts, wordParts } from '../../ui/visible-text.ts';

const loadTags = async () => import('@efs/sdk/tags');

/** fileNames' own bound: at most this many files a call. */
const NAMES_PER_CALL = 32;

/** A thing's name as read: the SDK's row, or null when the read failed (nothing decided). */
export type NameRead = FileNameRow | null;

/**
 * A row's name key: the thing and its tagger (the row's Lens decider, if any). A name read for one
 * tagger's row is never shown on another's: the tagger's own entry is the first choice, so the
 * same file can be named differently in two rows.
 */
export function nameKey(row: Pick<TopicRow, 'thing' | 'decider'>): string {
  const tagger = row.decider.kind === 'lens' ? row.decider.author.toLowerCase() : '';
  return `${row.thing.toLowerCase()}|${tagger}`;
}

/**
 * Names for the rows not in `known` yet, by nameKey. The row's Lens decider is its tagger; public
 * and Raw rows have none. `byTagger` false: no tagger is passed, so a name is the creator's, else
 * the first author's in `lens` (a list read in a Lens the link brought: the link chose its taggers,
 * so their names for a file aren't read; namesOfList).
 */
export async function readFileNames(
  efs: Efs,
  rows: readonly TopicRow[],
  known: ReadonlyMap<string, NameRead>,
  lens: Lens | undefined,
  signal: AbortSignal,
  byTagger = true,
): Promise<Map<string, NameRead>> {
  const out = new Map<string, NameRead>();
  const wanted = new Map<string, TopicRow>();
  for (const row of rows) {
    const key = nameKey(row);
    if (!known.has(key) && !wanted.has(key)) wanted.set(key, row);
  }
  if (wanted.size === 0) return out;
  const { fileNames } = await loadTags();
  const list = [...wanted.entries()];
  for (let i = 0; i < list.length; i += NAMES_PER_CALL) {
    const batch = list.slice(i, i + NAMES_PER_CALL);
    const answer = await fileNames(
      efs,
      batch.map(([, row]) => ({
        file: row.thing,
        ...(byTagger && row.decider.kind === 'lens' ? { tagger: row.decider.author } : {}),
      })),
      { ...(lens ? { lens } : {}), signal },
    ).catch(() => undefined);
    if (signal.aborted) return out;
    // One answer row per input, in order (checked by file): a mismatch names nothing.
    batch.forEach(([key, row], at) => {
      const r = answer?.status === 'PRESENT' ? answer.rows[at] : undefined;
      out.set(key, r && r.file.toLowerCase() === row.thing.toLowerCase() ? r : null);
    });
  }
  return out;
}

/** What a row shows for its thing: its name when one was found, else undefined (its short id). */
export function nameOf(
  names: ReadonlyMap<string, NameRead>,
  row: Pick<TopicRow, 'thing' | 'decider'>,
): string | undefined {
  return names.get(nameKey(row))?.name?.text;
}

/** The reader's languages for labels, most preferred first (BCP 47, lowercased, at most 8). */
export function readerLangs(locale: string): string[] {
  const all = [locale, ...(typeof navigator !== 'undefined' ? navigator.languages : []), 'en'].map(
    (l) => l.toLowerCase(),
  );
  return [...new Set(all.filter((l) => /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(l)))].slice(0, 8);
}

/**
 * The connected person's own name for a tag in `lang` (labelOf in a Lens of just them): its text,
 * null when they have none (proven), undefined when it couldn't be read.
 */
export async function readMyLabel(
  efs: Efs,
  words: readonly string[],
  reader: string,
  lang: string,
  signal: AbortSignal,
): Promise<string | null | undefined> {
  const { labelOf } = await loadTags();
  const lens = efs.lens.from([reader as never]);
  const answer = await labelOf(efs, words, { lens, langs: [lang], signal }).catch(() => undefined);
  if (answer?.status === 'PRESENT') return answer.label.text;
  return answer?.status === 'ABSENT_PROVEN' ? null : undefined;
}

/**
 * Each topic's words (topicPath), read once per id and one after another (replays keep one order):
 * null where they couldn't be read.
 */
export async function readWords(
  efs: Efs,
  topicPath: typeof import('@efs/sdk/tags').topicPath,
  ids: readonly string[],
  signal: AbortSignal,
): Promise<Map<string, readonly string[] | null>> {
  const found = new Map<string, readonly string[] | null>();
  for (const raw of ids) {
    const id = raw.toLowerCase();
    if (found.has(id)) continue;
    const path = await topicPath(efs, raw as never, { signal }).catch(() => undefined);
    if (signal.aborted) break;
    found.set(id, path?.status === 'PRESENT' ? path.words : null);
  }
  return found;
}

/** A language's name in the reader's own language ("English"), else its tag ("en"). */
export function languageName(lang: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: 'language' }).of(lang) ?? lang;
  } catch {
    return lang;
  }
}

/** A tag's words as names: each segment's label, or the word itself. */
export async function readTopicName(
  efs: Efs,
  words: readonly string[],
  lens: Lens | undefined,
  langs: readonly string[],
  signal: AbortSignal,
): Promise<readonly SegmentName[] | undefined> {
  const { topicName } = await loadTags();
  const answer = await topicName(efs, words, {
    langs,
    ...(lens ? { lens } : {}),
    signal,
  }).catch(() => undefined);
  return answer?.status === 'PRESENT' ? answer.segments : undefined;
}

/**
 * The Lens a tag's name is read in: the given one (else the client's default) without the
 * everyone token, since names are never read from everyone. Undefined when it lists nobody (the
 * token alone): the words are the names, and nothing is read.
 */
export function namesLens(efs: Efs, lens: Lens | undefined): Lens | undefined {
  return withoutEveryone(lens ?? efs.lens.default);
}

/** A tag path's key in a map of shown names: its words, joined. */
export const pathKey = (words: readonly string[]): string => words.join('/');

/**
 * Each path's segments as named (topicName), read once per path and one after another (replays
 * keep one order): null where they couldn't be read (the words show). Nothing is read without a
 * Lens that lists someone.
 */
export async function readShownNames(
  efs: Efs,
  paths: readonly (readonly string[])[],
  known: ReadonlyMap<string, readonly SegmentName[] | null>,
  lens: Lens | undefined,
  langs: readonly string[],
  signal: AbortSignal,
): Promise<Map<string, readonly SegmentName[] | null>> {
  const out = new Map<string, readonly SegmentName[] | null>();
  if (!lens) return out;
  for (const words of paths) {
    const key = pathKey(words);
    if (known.has(key) || out.has(key) || words.length === 0) continue;
    const segments = await readTopicName(efs, words, lens, langs, signal);
    if (signal.aborted) return out;
    out.set(key, segments && segments.length === words.length ? segments : null);
  }
  return out;
}

/** Whether any segment shows a name that isn't its word (then the words are said beside it). */
export function nameDiffers(segments: readonly SegmentName[] | null | undefined): boolean {
  return segments?.some((x) => x.source !== 'word' && x.name !== x.word) ?? false;
}

/**
 * A tag path as shown: "/" and each segment, a label or typed form as text (labelParts: a name's
 * spaces, joiners and marks are its own), a word as words are (wordParts). Undefined when the
 * segments don't match the words (the caller shows the words).
 */
export function shownParts(
  segments: readonly SegmentName[] | null | undefined,
  words: readonly string[],
): VisibleParts | undefined {
  if (!segments || segments.length !== words.length) return undefined;
  return segments.flatMap((x) => [
    '/',
    ...(x.source === 'word' ? wordParts(x.name) : labelParts(x.name)),
  ]);
}
