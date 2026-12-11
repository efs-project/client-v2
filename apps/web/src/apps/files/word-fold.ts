// The word fold (efs/fold/1, sdk-v2 fcf5779): NFKC_Casefold plus the white-space step, its data in
// a chunk of its own. The SDK's synchronous folds (foldWord, checkStableWord, parseLink) throw
// MISUSE `FOLD_NOT_LOADED` on a word with a non-ASCII character until `loadWordFold()` has run;
// its reads and planners load it themselves (a failed load is FOLD_UNAVAILABLE). The client never
// folds: it awaits the load before asking the SDK to, and says so when the load failed.
//
// "Saved as" lives here, and only here: when the fold changes what was typed, the person sees
// what it becomes before saving (pack note item 7). A later "shown as" joins it.

import type { Reason } from '@efs/sdk';
import { loadWordFold } from '@efs/sdk/links';
import type { MessageId } from '../../ui/i18n.ts';

/** Whether a thrown error is the SDK's "fold not loaded yet" (a synchronous fold run too early). */
export function isFoldNotLoaded(error: unknown): boolean {
  const e = error as { name?: unknown; details?: { code?: unknown } } | null;
  return e?.name === 'EfsFault' && e.details?.code === 'FOLD_NOT_LOADED';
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

/** What a typed word or name is saved as, when the fold changes it ("saved as école"). */
export interface SavedAs {
  readonly typed: string;
  readonly saved: string;
}

/**
 * The words that change under the fold, each with what it becomes, in the order typed (each
 * once). `folded` is the SDK's fold of each typed word, in the same order. Empty: nothing changes,
 * so nothing is said.
 */
export function savedAs(typed: readonly string[], folded: readonly string[]): SavedAs[] {
  const out: SavedAs[] = [];
  const said = new Set<string>();
  typed.forEach((t, i) => {
    const saved = folded[i];
    if (saved === undefined || saved === t || said.has(t)) return;
    said.add(t);
    out.push({ typed: t, saved });
  });
  return out;
}

/** The message a "saved as" line is said with: its typed and saved forms as values. */
export const SAVED_AS_MESSAGE: MessageId = 'files.fold.savedAs';
/** The message for a fold that couldn't be loaded (FOLD_UNAVAILABLE). */
export const FOLD_UNAVAILABLE_MESSAGE: MessageId = 'files.fold.unavailable';
