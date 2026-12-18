// Whose view the person reads (docs/design/lens-editor.md): the rules behind the header's view
// control and its editor, pure so each is unit-tested. A Lens is an ordered list of accounts: their
// names, joins, hides and files, first in the list winning where two disagree.
//
// Which list is the view, first that applies:
//   1. a link that carries a Lens (`@…/`): the sender's, for that link only, never stored;
//   2. the person's own list (Settings record, per network: `overrides[id].lens`);
//   3. this site's view: its lens list (efs.config.json `lensList`), then the deployment's own;
//   4. the deployment's own default Lens.
// 2 to 4 are the SDK's default Lens (session/reader.ts withLensList builds it), so every read that
// falls back to the default reads the person's list. Connected, "you" come first in every place
// read (folder-model.ts placeLens, topic.ts tagLens, object-kind.ts readLens): unchanged here.
//
// Nothing from the SDK, not even its types: this is startup code, and the names come from the one
// lookup (platform/account-names.ts, through shell/principal-display.ts authorLabel) where they're shown.
//
// An empty list means everyone (James: a blank list is everyone, newest file wins). The SDK can't
// read that yet: everyone isn't a Lens principal, and its reads refuse an empty Lens (MISUSE "a
// Lens names at least one principal"). So an empty list is never saved (the editor says why, and
// Reset goes back to this site's view), and one found stored counts as no choice (ownList).

export type ViewSource = 'link' | 'yours' | 'site' | 'deployment';

/** Which list the view on screen is (see above): link > yours > site > deployment. */
export function viewSource(o: {
  /** The link's own Lens, when it carries one. */
  readonly link?: readonly string[] | undefined;
  /** The person's own list (Settings), when they chose one (an empty one isn't: ownList). */
  readonly mine?: readonly string[] | undefined;
  /** This site's lens list (efs.config.json), when it has one. */
  readonly site?: readonly string[] | undefined;
}): ViewSource {
  if (o.link) return 'link';
  if (ownList(o.mine)) return 'yours';
  if (o.site?.length) return 'site';
  return 'deployment';
}

/**
 * The person's own list as the SDK's default Lens takes it: undefined for none, and for an empty
 * one, which would mean everyone, a view the SDK can't read yet (see above).
 */
export function ownList(mine: readonly string[] | undefined): readonly string[] | undefined {
  return mine && mine.length > 0 ? mine : undefined;
}

/** How many accounts the person's list may hold (platform/settings/model.ts, beside the list). */
export { lensCap } from '../platform/settings/model.ts';

export type AddCheck =
  | { readonly status: 'OK'; readonly list: readonly string[] }
  /** Already in the list (by principal, case aside). */
  | { readonly status: 'DUPLICATE' }
  /** The list holds `cap` already. */
  | { readonly status: 'FULL'; readonly cap: number };

/** `list` with `principal` added last, or why not. */
export function addTo(list: readonly string[], principal: string, cap: number): AddCheck {
  const p = principal.toLowerCase();
  if (list.some((q) => q.toLowerCase() === p)) return { status: 'DUPLICATE' };
  if (list.length >= cap) return { status: 'FULL', cap };
  return { status: 'OK', list: [...list, p] };
}

/** `list` without `principal` (case aside). */
export function removeFrom(list: readonly string[], principal: string): string[] {
  const p = principal.toLowerCase();
  return list.filter((q) => q.toLowerCase() !== p);
}

/**
 * `list` with `principal` put back at `at` (clamped), for Undo after a remove: the account returns
 * to the place it left. FULL and DUPLICATE as addTo.
 */
export function insertAt(
  list: readonly string[],
  principal: string,
  at: number,
  cap: number,
): AddCheck {
  const check = addTo(list, principal, cap);
  if (check.status !== 'OK') return check;
  return { status: 'OK', list: moveTo(check.list, check.list.length - 1, at) };
}

/** `list` with the entry at `from` moved to `to` (clamped); the same order for a no-op. */
export function moveTo(list: readonly string[], from: number, to: number): string[] {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const at = Math.max(0, Math.min(out.length - 1, to));
  const [moved] = out.splice(from, 1);
  out.splice(at, 0, moved as string);
  return out;
}

/** Whether two lists are the same accounts in the same order (case aside). */
export function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((p, i) => p.toLowerCase() === b[i]?.toLowerCase());
}

/** A typed address, as the add field takes it: 0x and 40 hex. Names come later. */
export const ADDRESS_INPUT = /^0x[0-9a-fA-F]{40}$/;

/**
 * What the chip names, in read order (PM 2026-12-11): connected, "you" first (as every read puts
 * you first), then the list without you, so you are never named twice; else the list. `you` says
 * whether the chip starts with "You" (a message, never your name), counted like any name.
 */
export function chipNames(
  list: readonly string[],
  you: string | undefined,
): { readonly you: boolean; readonly names: readonly string[] } {
  return you ? { you: true, names: removeFrom(list, you) } : { you: false, names: [...list] };
}

/**
 * How many of the chip's names fit in `room` (px), names first, then "+N" for the rest: as many
 * whole names as fit with their separators and the count after them, and always at least the
 * first (cut with an ellipsis where even it doesn't fit). `name(i)` is name i's width, `gap` a
 * separator's, `more(n)` the width of "+n". 0 only for no names.
 */
export function namesThatFit(o: {
  readonly count: number;
  readonly room: number;
  readonly name: (i: number) => number;
  readonly gap: number;
  readonly more: (n: number) => number;
}): number {
  if (o.count === 0) return 0;
  let used = 0;
  let fit = 0;
  for (let i = 0; i < o.count; i++) {
    const width = used + (i > 0 ? o.gap : 0) + o.name(i);
    const rest = o.count - (i + 1);
    // "+N" follows the last name shown with its own space (`more` measures it), no separator.
    if (width + (rest > 0 ? o.more(rest) : 0) > o.room) break;
    used = width;
    fit = i + 1;
  }
  return Math.max(1, fit);
}

/**
 * The saved list's indexes as the view editor shows them: every account but the connected one,
 * which its fixed "You" row stands for (shown once; the saved list keeps it, unchanged).
 */
export function shownIndexes(list: readonly string[], you: string | undefined): number[] {
  return list.flatMap((p, i) => (you !== undefined && p === you ? [] : [i]));
}

/**
 * The number the editor shows for the saved account at `shownAt` (0-based among the shown): after
 * the fixed rows, which are read first: You while connected, then each place's owner.
 */
export function shownNumber(shownAt: number, connected: boolean): number {
  return (connected ? 2 : 1) + shownAt + 1;
}
