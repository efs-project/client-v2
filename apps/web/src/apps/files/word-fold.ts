// The word fold (efs/fold/1, sdk-v2 fcf5779): NFKC_Casefold plus the white-space step, its data in
// a chunk of its own (about 41 KB gzipped). The SDK's synchronous folds (foldWord,
// checkStableWord, parseLink) throw MISUSE `FOLD_NOT_LOADED` on a word with a non-ASCII character
// until `loadWordFold()` has run; its reads and planners load it themselves (a failed load is
// FOLD_UNAVAILABLE). The client never folds: it awaits the load before asking the SDK to, and says
// so when the load failed.
//
// The data is loaded on demand, never at start (PM 2026-12-11): an ASCII link, nearly every link,
// never pays for it. One helper covers every synchronous SDK call that can need it (foldWord,
// checkStableWord, parseLink, which throw FOLD_NOT_LOADED, and namedKeyForm, which returns it):
// `foldNow` for a caller that can't wait (the router: the load starts once, the caller shows a
// short loading step, and, because it read the fold's state signal, runs again once the load
// settles), `withFold` for one that can (typed input: load, then call again). The SDK keeps
// whether its fold is loaded in its own module; this mirrors that one fact where signals see it.
//
// "Saved as" and "shown as" live here, and only here: when the fold changes what was typed, the
// person sees what it becomes before saving (pack note item 7), and a save that keeps the typed
// spelling (sdk-v2 2b1535d, PM ruling B: the writer's "und" label on the word's page) says how the
// word will show, from the review's own `typed` and `typedLabels`. A word refused for a character
// names it (word N, the character isolated, its code point), from the fold's own answer or the
// SDK's TypedWordRefusal.

import type { Reason } from '@efs/sdk';
import { type FoldStep, foldWord, loadWordFold } from '@efs/sdk/links';
import type { TypedLabelReview } from '@efs/sdk/tags';
import { effectText } from '../../shell/effect-text.ts';
import { state } from '../../state/signals.ts';
import { html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { tRich } from '../../ui/rich.ts';
import { codeName, labelParts, wordParts } from '../../ui/visible-text.ts';
import { pathParts } from './topic-model.ts';

/**
 * Whether the SDK said "fold not loaded yet", by its code, never its message: thrown (foldWord,
 * checkStableWord, parseLink: MISUSE with `details.code`) or returned (namedKeyForm's
 * `{ ok: false, code }`).
 */
export function isFoldNotLoaded(thrownOrReturned: unknown): boolean {
  const e = thrownOrReturned as {
    name?: unknown;
    code?: unknown;
    ok?: unknown;
    details?: { code?: unknown };
  } | null;
  if (typeof e !== 'object' || e === null) return false;
  if (e.name === 'EfsFault') return e.details?.code === 'FOLD_NOT_LOADED';
  return e.ok === false && e.code === 'FOLD_NOT_LOADED';
}

/** A synchronous fold's answer now: its value, or that the fold's data is loading or failed. */
export type FoldNow<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'loading' }
  | { readonly status: 'failed' };

/**
 * One synchronous SDK call that may need the fold (foldWord, checkStableWord, parseLink,
 * namedKeyForm), for a caller that can't wait (the router): its value, or, when the fold isn't
 * loaded, the load started on demand (foldPending) and where it stands. Called inside a computed
 * or an effect, that runs again when the load settles. Any other throw is rethrown.
 */
export function foldNow<T>(call: () => T, load: () => Promise<void> = loadWordFold): FoldNow<T> {
  try {
    const value = call();
    if (!isFoldNotLoaded(value)) return { status: 'ok', value };
  } catch (error) {
    if (!isFoldNotLoaded(error)) throw error;
  }
  return { status: foldPending(load) };
}

/**
 * The same call for a caller that can wait (typed input before a save or a read): when the fold
 * isn't loaded it is loaded, and the call is made again. A failed load is FOLD_UNAVAILABLE.
 */
export async function withFold<T>(
  call: () => T,
  load: () => Promise<void> = loadWordFold,
): Promise<
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly reason: Reason }
> {
  const first = foldOnce(call);
  if (first.done) return { ok: true, value: first.value };
  const failed = await wordFoldReady(load);
  if (failed) return { ok: false, reason: failed };
  const again = foldOnce(call);
  // Loaded, yet still not: never loops; said as a failure.
  return again.done ? { ok: true, value: again.value } : { ok: false, reason: FOLD_UNAVAILABLE };
}

function foldOnce<T>(call: () => T): { done: true; value: T } | { done: false } {
  try {
    const value = call();
    return isFoldNotLoaded(value) ? { done: false } : { done: true, value };
  } catch (error) {
    if (isFoldNotLoaded(error)) return { done: false };
    throw error;
  }
}

/** The reason a failed load gives (the SDK's own code for it, transient: ask again). */
export const FOLD_UNAVAILABLE: Reason = {
  code: 'FOLD_UNAVAILABLE',
  retry: 'transient',
  detail: "the word rules (efs/fold/1) couldn't be loaded",
} as Reason;

/** The fold's data, loaded before typed input is folded: undefined once it is, else why not. */
export async function wordFoldReady(
  load: () => Promise<void> = loadWordFold,
): Promise<Reason | undefined> {
  try {
    await load();
    return undefined;
  } catch {
    return FOLD_UNAVAILABLE;
  }
}

type FoldStatus = 'idle' | 'loading' | 'loaded' | 'failed';

/** The on-demand load, as signals see it (see the header). Module state: no I/O until asked. */
const status = state<FoldStatus>('idle');
let started = false;

/**
 * For a synchronous caller whose fold threw FOLD_NOT_LOADED: starts the load once (after the
 * current read, so it can be called inside a computed) and says where it stands. It reads the
 * status signal, so a computed or effect that called it runs again when the load settles. A
 * failed load stays failed until the page is loaded again.
 */
export function foldPending(load: () => Promise<void> = loadWordFold): 'loading' | 'failed' {
  const now = status.get();
  if (now === 'failed') return 'failed';
  if (!started) {
    started = true;
    queueMicrotask(() => {
      status.set('loading');
      load().then(
        () => status.set('loaded'),
        () => status.set('failed'),
      );
    });
  }
  // Loaded, yet the fold said not loaded: never loops; said as a failure.
  return now === 'loaded' ? 'failed' : 'loading';
}

/**
 * Typed words as the SDK will save them: each folded by the SDK's foldWord (a word the fold
 * refuses stays as typed, for the grammar to name). Throws FOLD_NOT_LOADED as foldWord does: call
 * it through foldNow or withFold.
 */
export function foldTyped(typed: readonly string[], fold: FoldStep = foldWord): string[] {
  return typed.map((w) => {
    const f = fold(w);
    return f.ok ? f.word : w;
  });
}

/**
 * "Saved as" (pack note item 7), decided here and only here: the path as it will be saved when
 * the fold changed what was typed ("Saved as /école"), else undefined (nothing is said).
 */
export function savedAs(
  typed: readonly string[],
  folded: readonly string[],
): readonly string[] | undefined {
  return folded.some((w, i) => w !== typed[i]) ? folded : undefined;
}

/** The "saved as" line, shown before saving (role=status). */
export function savedAsLine(t: Translator['t'], folded: readonly string[]) {
  return html`<p class="efs-tag-folded" role="status">
    ${tRich(t, 'files.tag.savedAs', { path: pathParts(folded) })}
  </p>`;
}

/** The line for a fold that couldn't be loaded (FOLD_UNAVAILABLE): typed input can't be checked. */
export function foldUnavailableLine(t: Translator['t']) {
  return html`<p class="efs-fold-unavailable" role="alert">${t('files.fold.unavailableTyped')}</p>`;
}

/** A word refused for one character: which word (0-based), the character, and the rule. */
export interface CharRefusal {
  readonly word: number;
  readonly codePoint: number;
  readonly rule: string;
}

/**
 * The first typed word the fold refuses for a character it names (a bidi control, a tag
 * character), else undefined. The fold must be loaded (after foldTyped answered).
 */
export function refusedChar(
  typed: readonly string[],
  fold: FoldStep = foldWord,
): CharRefusal | undefined {
  for (const [word, w] of typed.entries()) {
    const f = fold(w);
    if (!f.ok && f.codePoint !== undefined) return { word, codePoint: f.codePoint, rule: f.rule };
  }
  return undefined;
}

/**
 * A word refusal the SDK threw (MISUSE with a TypedWordRefusal in `details`: a planner, or
 * wordPage's rejection) that names its character, else undefined. Read by its shape, never its
 * message.
 */
export function charRefusalOf(error: unknown): CharRefusal | undefined {
  const e = error as {
    name?: unknown;
    code?: unknown;
    details?: { index?: unknown; rule?: unknown; char?: { codePoint?: unknown } };
  } | null;
  if (typeof e !== 'object' || e === null || e.code !== 'MISUSE') return undefined;
  const d = e.details;
  const cp = d?.char?.codePoint;
  if (typeof d?.index !== 'number' || typeof cp !== 'number') return undefined;
  return { word: d.index, codePoint: cp, rule: typeof d.rule === 'string' ? d.rule : '' };
}

/**
 * "Word 2: U+202E is not allowed": the character isolated (a hidden one as its pill, a visible
 * one as itself with its code point), never applied (role=alert).
 */
export function charRefusalLine(t: Translator['t'], r: CharRefusal) {
  const char = wordParts(String.fromCodePoint(r.codePoint));
  const hidden = char.some((p) => typeof p !== 'string');
  return html`<p class="efs-tag-refused efs-char-refused" role="alert">
    ${
      hidden
        ? tRich(t, 'files.word.refusedHiddenChar', { n: r.word + 1, char })
        : tRich(t, 'files.word.refusedChar', { n: r.word + 1, char, code: codeName(r.codePoint) })
    }
  </p>`;
}

/**
 * What a save's review says about the words as typed (one place for "saved as" and "shown as"):
 * - each spelling the save keeps (a typed label it writes): "Keep “Music” as typed" (the effect's
 *   own words, shell/effect-text.ts), and "Saved as music, shown as Music"; a rewrite of your
 *   earlier spelling says so first: "This changes how music shows on all your tags, from “Musik”
 *   to “Music”" (`before`: your label there now, read for the review; null or absent: not known,
 *   and the sentence says only where it goes);
 * - a spelling already kept (`write: false`) says nothing of its own;
 * - "Saved as /music/école" for the path when a folded word has no line above.
 * `typed` is the review's own (present only when a word differs); `keepTyped` stays its default.
 */
export function reviewNamingLines(
  t: Translator['t'],
  words: readonly string[],
  typed: readonly string[] | undefined,
  kept: readonly TypedLabelReview[],
  before: ReadonlyMap<string, string | null> = new Map(),
) {
  const writes = kept.filter((k) => k.write);
  const said = new Set(writes.map((k) => k.word));
  const folded = typed ? savedAs(typed, words) : undefined;
  const pathLine = folded && words.some((w, i) => w !== typed?.[i] && !said.has(w));
  return html`${writes.map((k) => {
    const was = k.replaces ? before.get(k.word) : undefined;
    const keep = effectText(t, { code: 'tags.typed', args: { word: k.word } }, () => k.typed);
    return html`<div class="efs-tag-typed">
      ${
        k.replaces
          ? html`<p class="efs-tag-typed-replaces" role="status">
              ${
                typeof was === 'string'
                  ? tRich(t, 'files.tag.typedReplaces', {
                      word: wordParts(k.word),
                      before: labelParts(was),
                      typed: labelParts(k.typed),
                    })
                  : tRich(t, 'files.tag.typedReplacesTo', {
                      word: wordParts(k.word),
                      typed: labelParts(k.typed),
                    })
              }
            </p>`
          : nothing
      }
      ${keep ? html`<p class="efs-tag-typed-keep">${keep}</p>` : nothing}
      <p class="efs-quiet efs-tag-shown-as">
        ${tRich(t, 'files.tag.shownAs', { word: wordParts(k.word), typed: labelParts(k.typed) })}
      </p>
    </div>`;
  })}${pathLine && folded ? savedAsLine(t, folded) : nothing}`;
}
