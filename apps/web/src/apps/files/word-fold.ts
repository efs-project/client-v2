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
// "Saved as" lives here, and only here: when the fold changes what was typed, the person sees
// what it becomes before saving (pack note item 7). A later "shown as" joins it.

import type { Reason } from '@efs/sdk';
import { type FoldStep, foldWord, loadWordFold } from '@efs/sdk/links';
import { state } from '../../state/signals.ts';
import { html } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { tRich } from '../../ui/rich.ts';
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
