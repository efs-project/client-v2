// Hidden and system items: things kept out of the way of ordinary browsing (James, 2026-12-14:
// "anything tagged hidden is... hidden"; Windows-style system items are hidden too, but not by the
// person). Both reasons behave the same here: left out of ordinary listings unless the person turns
// that reason on (the view menu, saved on this device), and never silently: a listing that leaves
// rows out says how many, with the switch beside it. Display only: every link still opens one, and
// the Data pane's raw views show everything.
//
// The seam is `isOutOfTheWay`. Which items are hidden or system is decided on chain, in a shape
// Codex is still deciding, so today it says nothing about any row. It must never read a tag, a
// property or a name itself, and never guess from a name. What it expects (no call per row, now or
// later): the reason arrives WITH the listing (a field on the listed row) or from a fixed number of
// reads per place and Lens (one set of out-of-the-way entries per place), so the answer for a row
// is a synchronous lookup of the row's identity below.

import type { FolderRow } from '@efs/sdk/files';

/** Why an item is out of the way: the person hid it, or it is a system item. */
export type OutOfTheWay = 'hidden' | 'system';

export const OUT_OF_THE_WAY: readonly OutOfTheWay[] = ['hidden', 'system'];

/**
 * A listed item's identity, as the seam looks it up: an object (a file by its subject, an object
 * folder by its directory, as its row targets them) or a place (a path folder by its topic id, as
 * the Folders group lists it). Never its name.
 */
export type OutOfTheWayRef =
  | { readonly kind: 'object'; readonly id: string }
  | { readonly kind: 'place'; readonly id: string };

/** Says why a row is out of the way, or undefined for an ordinary row. */
export type Classify = (row: OutOfTheWayRef) => OutOfTheWay | undefined;

/**
 * The seam: undefined for every row until the data shape lands (see the header). Tests and the
 * components take a `Classify` in its place; nothing in the product passes another.
 */
export const isOutOfTheWay: Classify = () => undefined;

/** Which reasons the person shows (the view menu's two switches): both off by default. */
export interface ShowOutOfTheWay {
  readonly hidden: boolean;
  readonly system: boolean;
}

export const SHOW_NONE: ShowOutOfTheWay = { hidden: false, system: false };

/** How many rows a listing left out, by reason. */
export interface LeftOut {
  readonly hidden: number;
  readonly system: number;
}

export const NONE_LEFT: LeftOut = { hidden: 0, system: 0 };

/** A row as a listing shows it: with its reason when it is out of the way but shown. */
export interface Placed<T> {
  readonly row: T;
  readonly reason?: OutOfTheWay;
}

export interface SortedOut<T> {
  readonly shown: readonly Placed<T>[];
  readonly left: LeftOut;
}

/**
 * Splits rows into those shown and the count left out, by reason. A row is shown when it is
 * ordinary, when its reason is switched on, or when `keep` says so (the folders on the path to
 * where the person is, in the tree). A shown row keeps its reason, so it is drawn dimmed with a
 * badge. A row with no identity (`refOf` undefined) is ordinary. Order is kept.
 */
export function sortOut<T>(
  rows: readonly T[],
  refOf: (row: T) => OutOfTheWayRef | undefined,
  show: ShowOutOfTheWay,
  classify: Classify = isOutOfTheWay,
  keep?: (row: T) => boolean,
): SortedOut<T> {
  const shown: Placed<T>[] = [];
  let hidden = 0;
  let system = 0;
  for (const row of rows) {
    const ref = refOf(row);
    const reason = ref ? classify(ref) : undefined;
    if (!reason) {
      shown.push({ row });
    } else if (show[reason] || keep?.(row)) {
      shown.push({ row, reason });
    } else if (reason === 'hidden') {
      hidden++;
    } else {
      system++;
    }
  }
  return { shown, left: { hidden, system } };
}

/** Adds two counts (a listing's pages, or its files and its folders). */
export function addLeft(a: LeftOut, b: LeftOut): LeftOut {
  return { hidden: a.hidden + b.hidden, system: a.system + b.system };
}

export const leftCount = (left: LeftOut): number => left.hidden + left.system;

/**
 * The count line's parts, in a fixed order: one per reason with rows left out ("2 hidden items ·
 * Show"). Empty when nothing was left out.
 */
export function leftLine(left: LeftOut): readonly { reason: OutOfTheWay; count: number }[] {
  return OUT_OF_THE_WAY.filter((r) => left[r] > 0).map((reason) => ({
    reason,
    count: left[reason],
  }));
}

/** A listing's empty wordings that would be untrue while rows are left out of the way. */
const EMPTY = new Set(['files.list.empty', 'files.path.empty', 'files.home.empty']);

/**
 * The listing's line once out-of-the-way rows are taken into account. A place whose only entries
 * are out of the way never says it is empty: "Nothing here is shown" (the count line beside it says
 * how many, and how to show them), or, beside a Folders group that shows folders, "No files shown".
 * `shown` is the number of rows still drawn after leaving them out. Lines that are about the read
 * itself (partial, unknown) are kept.
 */
export function withOutOfTheWay<L extends { readonly id: string }>(
  line: L | undefined,
  shown: number,
  left: LeftOut,
):
  | L
  | { readonly id: 'files.list.allOutOfTheWay' }
  | { readonly id: 'files.list.noFilesShown' }
  | undefined {
  if (leftCount(left) === 0 || shown > 0) return line;
  if (line === undefined || EMPTY.has(line.id)) return { id: 'files.list.allOutOfTheWay' };
  if (line.id === 'files.list.noFiles') return { id: 'files.list.noFilesShown' };
  return line;
}

/**
 * The tree's folders under one node: out-of-the-way ones are left out unless switched on, except
 * the one on the path to where the person is (`onPath`), which is shown, dimmed, so the tree still
 * reaches the place on screen. Opened by its link, a hidden folder lists its own contents normally:
 * nothing is inherited from a hidden parent.
 */
export function treeFolders<T>(
  folders: readonly T[],
  refOf: (f: T) => OutOfTheWayRef | undefined,
  show: ShowOutOfTheWay,
  onPath: (f: T) => boolean,
  classify: Classify = isOutOfTheWay,
): SortedOut<T> {
  return sortOut(folders, refOf, show, classify, onPath);
}

/** A key for a ref, for tests and keyed lookups (a set read once per place). */
export function refKey(ref: OutOfTheWayRef): string {
  return `${ref.kind}:${ref.id.toLowerCase()}`;
}

/**
 * A `Classify` from a fixed set of refs, as the data will arrive (one set per place and Lens, or
 * fields on the listed rows): a lookup, never a read.
 */
export function classifyFrom(entries: Iterable<readonly [OutOfTheWayRef, OutOfTheWay]>): Classify {
  const map = new Map<string, OutOfTheWay>();
  for (const [ref, reason] of entries) map.set(refKey(ref), reason);
  return (ref) => map.get(refKey(ref));
}

/** A listed entry's identity: what its row targets (a file's subject, a folder's directory). */
export function rowRef(row: { readonly target: FolderRow['target'] }): OutOfTheWayRef | undefined {
  const target = row.target;
  if (target?.kind === 'file') return { kind: 'object', id: target.subject };
  if (target?.kind === 'folder') return { kind: 'object', id: target.directory };
  return undefined;
}

/** A path folder's identity, as the Folders group lists it: its place (topic) id. */
export const placeRef = (row: { readonly place: string }): OutOfTheWayRef => ({
  kind: 'place',
  id: row.place,
});

/** The two switches as stored with the folder view (settings, on this device). */
export const showOf = (view: {
  readonly showHidden: boolean;
  readonly showSystem: boolean;
}): ShowOutOfTheWay => ({ hidden: view.showHidden, system: view.showSystem });

/**
 * A picker's folders (move / choose-folder dialogs): the place's folder rows, out-of-the-way ones
 * left out unless the view menu's switch, or the picker's own "Show", is on for their reason.
 */
export function pickerFolders<
  R extends { readonly kind: string; readonly target: FolderRow['target'] },
>(
  rows: readonly R[],
  show: ShowOutOfTheWay,
  revealed: ShowOutOfTheWay = SHOW_NONE,
  classify: Classify = isOutOfTheWay,
): SortedOut<R> {
  return sortOut(
    rows.filter((r) => r.kind === 'folder' && r.target?.kind === 'folder'),
    rowRef,
    { hidden: show.hidden || revealed.hidden, system: show.system || revealed.system },
    classify,
  );
}
