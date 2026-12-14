// Hidden and system items: things kept out of the way of ordinary browsing (James, 2026-12-14:
// "anything tagged hidden is... hidden"; Windows-style system items are hidden too, but not by the
// person). Shape from Codex's 13:31 reply, accepted by the PM (planning Reviews/2026-12-12-pm-to-
// codex-work-handoff.md): two ordinary properties on the item itself, `efs:hidden` and
// `efs:system`, text/1 "true" or "false", each decided by the first author with a stance in the
// reader's Lens. The item is a file's subject, a shared folder's child place id, or a created
// directory's record id: never a name, mark or tag.
//
// Each flag is three-valued (on, off, unknown) with who decided. Flags arrive per PAGE with the
// listing (one batched read per page of up to 32 items, in the SDK), never per row. That read is
// not in the pinned SDK yet, so the product's seam returns NOT_READ for every page: nothing is
// hidden, nothing is said to be incomplete (no read was made; this is not a verified "off"). A
// local demo can supply fixture flags (simulateFlags, called only by the dev launcher's injected
// module) and they are labelled simulated wherever they show.
//
// Rules here: unknown never hides; an item with both flags on needs both switches to show, is
// counted once and shows both reasons; filtering happens AFTER the Lens has selected each name's
// entry (the input is the selected page: nothing is promoted into a hidden row's place); display
// only, so every link still opens the item.

import type { FolderRow } from '@efs/sdk/files';
import { state } from '../../state/signals.ts';

/** Why an item is out of the way: someone hid it, or it is a system item. */
export type OutOfTheWay = 'hidden' | 'system';

export const OUT_OF_THE_WAY: readonly OutOfTheWay[] = ['hidden', 'system'];

/**
 * An item's identity, as its flags are keyed: an object (a file's subject, a created directory's
 * record id) or a place (a shared folder's child place id). Never its name.
 */
export type OutOfTheWayRef =
  | { readonly kind: 'object'; readonly id: string }
  | { readonly kind: 'place'; readonly id: string };

export type FlagState = 'on' | 'off' | 'unknown';

/** One flag: its state, and the author whose stance decided it (when one did). */
export interface Flag {
  readonly state: FlagState;
  readonly by?: string;
}

export interface Flags {
  readonly hidden: Flag;
  readonly system: Flag;
}

export const OFF: Flag = { state: 'off' };
export const NO_FLAGS: Flags = { hidden: OFF, system: OFF };

/**
 * One page's flags, as they arrive with the listing. `read`: 'none' when nothing was read (the
 * product today), 'complete', or 'incomplete' (the lookup failed or stopped short: its unknown
 * flags hide nothing, and the listing says so once). `simulated`: fixture flags from the local
 * demo, said on screen.
 */
export interface PageFlags {
  readonly read: 'none' | 'complete' | 'incomplete';
  readonly simulated?: true;
  flagsOf(ref: OutOfTheWayRef): Flags;
}

export const NOT_READ: PageFlags = { read: 'none', flagsOf: () => NO_FLAGS };

/** Reads one page's flags: given every item of the page at once, never one row at a time. */
export type FlagSource = (refs: readonly OutOfTheWayRef[]) => PageFlags;

const source = state<FlagSource | undefined>(undefined);

/**
 * The seam: one page's flags. NOT_READ until the SDK's batched read exists (see the header), or
 * the local demo's fixture when the dev launcher has supplied one. Reactive: a listing drawn
 * before a source arrives is drawn again.
 */
export function flagsForPage(refs: readonly OutOfTheWayRef[]): PageFlags {
  const read = source.get();
  return read ? read(refs) : NOT_READ;
}

/**
 * Supplies flags (the local demo's fixture; the SDK read later). Nothing in the app calls this:
 * the dev launcher's injected module does, so a product build has no source.
 */
export function simulateFlags(read: FlagSource | undefined): void {
  source.set(read);
}

/** A key for a ref: an object and a place with one id are different things. */
export function refKey(ref: OutOfTheWayRef): string {
  return `${ref.kind}:${ref.id.toLowerCase()}`;
}

/** A fixture source: exact identities, as the local demo's seed made them, labelled simulated. */
export function fixtureFlags(
  entries: readonly {
    readonly ref: OutOfTheWayRef;
    readonly hidden?: Flag;
    readonly system?: Flag;
  }[],
): FlagSource {
  const map = new Map<string, Flags>();
  for (const e of entries) {
    map.set(refKey(e.ref), { hidden: e.hidden ?? OFF, system: e.system ?? OFF });
  }
  const page: PageFlags = {
    read: 'complete',
    simulated: true,
    flagsOf: (ref) => map.get(refKey(ref)) ?? NO_FLAGS,
  };
  return () => page;
}

/** Which reasons the person shows (the view menu's two switches): both off by default. */
export interface ShowOutOfTheWay {
  readonly hidden: boolean;
  readonly system: boolean;
}

export const SHOW_NONE: ShowOutOfTheWay = { hidden: false, system: false };

/** A row as a listing shows it: with the reasons it is out of the way, when it is shown anyway. */
export interface Placed<T> {
  readonly row: T;
  readonly reasons: readonly OutOfTheWay[];
}

export interface SortedOut<T> {
  readonly shown: readonly Placed<T>[];
  /** Distinct rows left out (one per row, whatever its reasons). */
  readonly left: number;
  /** The switches that would show every row left out. */
  readonly needs: readonly OutOfTheWay[];
  /** A flag could not be read for some row (or the page's read fell short): say so once. */
  readonly incomplete: boolean;
}

/** The reasons a row's flags put it out of the way: only flags known to be on. */
export function reasonsOf(flags: Flags): OutOfTheWay[] {
  return OUT_OF_THE_WAY.filter((r) => flags[r].state === 'on');
}

/**
 * Splits a SELECTED page (one entry per name, as the Lens chose it) into the rows shown and the
 * count left out. A row is left out when a flag of it is on and that reason's switch is off (both
 * on: both switches needed), unless `keep` says so (the folders on the path to where the person
 * is, in the tree). Unknown never hides. A row with no identity is ordinary. Order is kept; no row
 * is ever added, so nothing takes a left-out row's place.
 */
export function sortOut<T>(
  rows: readonly T[],
  refOf: (row: T) => OutOfTheWayRef | undefined,
  show: ShowOutOfTheWay,
  page: PageFlags,
  keep?: (row: T) => boolean,
): SortedOut<T> {
  const shown: Placed<T>[] = [];
  const needs = new Set<OutOfTheWay>();
  let left = 0;
  let incomplete = page.read === 'incomplete';
  for (const row of rows) {
    const ref = refOf(row);
    const flags = ref ? page.flagsOf(ref) : NO_FLAGS;
    if (flags.hidden.state === 'unknown' || flags.system.state === 'unknown') incomplete = true;
    const reasons = reasonsOf(flags);
    if (reasons.every((r) => show[r]) || keep?.(row)) {
      shown.push({ row, reasons });
    } else {
      left++;
      for (const r of reasons) if (!show[r]) needs.add(r);
    }
  }
  return {
    shown,
    left,
    needs: OUT_OF_THE_WAY.filter((r) => needs.has(r)),
    incomplete,
  };
}

/** Flags for a page of rows, read once for all of them (the seam's per-page contract). */
export function pageFlagsOf<T>(
  rows: readonly T[],
  refOf: (row: T) => OutOfTheWayRef | undefined,
  read: (refs: readonly OutOfTheWayRef[]) => PageFlags = flagsForPage,
): PageFlags {
  const refs: OutOfTheWayRef[] = [];
  for (const row of rows) {
    const ref = refOf(row);
    if (ref) refs.push(ref);
  }
  return refs.length === 0 ? NOT_READ : read(refs);
}

/** The count line's message ids, by which switches the rows left out need. */
const LEFT = {
  hidden: { all: 'files.outOfTheWay.leftHidden', soFar: 'files.outOfTheWay.leftHiddenSoFar' },
  system: { all: 'files.outOfTheWay.leftSystem', soFar: 'files.outOfTheWay.leftSystemSoFar' },
  mixed: { all: 'files.outOfTheWay.left', soFar: 'files.outOfTheWay.leftSoFar' },
} as const;
type LeftId = (typeof LEFT)[keyof typeof LEFT][keyof (typeof LEFT)['mixed']];
const SHOW_WHAT = {
  hidden: 'files.outOfTheWay.showHidden',
  system: 'files.outOfTheWay.showSystem',
  mixed: 'files.outOfTheWay.showWhat',
} as const;

/**
 * The count line's words. One kind says which ("7 system items not shown", "2 hidden items not
 * shown"); "hidden or system" only for a mix (or an item that is both). On a page with more to
 * read: "… not shown so far". `what` is what Show shows, for its accessible name. Nothing when no
 * row was left out.
 */
export function leftWords(
  left: number,
  needs: readonly OutOfTheWay[],
  more: boolean,
):
  | {
      readonly id: LeftId;
      readonly count: number;
      readonly what: (typeof SHOW_WHAT)[keyof typeof SHOW_WHAT];
    }
  | undefined {
  if (left === 0) return undefined;
  const kind = needs.length === 1 && needs[0] ? needs[0] : 'mixed';
  return { id: LEFT[kind][more ? 'soFar' : 'all'], count: left, what: SHOW_WHAT[kind] };
}

/** A listing's empty wordings that would be untrue while rows are left out. */
const EMPTY = new Set(['files.list.empty', 'files.path.empty', 'files.home.empty']);

/**
 * The listing's line once rows left out are taken into account. A place whose only entries are
 * left out never says it is empty (the count line beside it says how many, and how to show them),
 * and beside a Folders group that shows folders it says no files are shown. Lines about the read
 * itself (partial, unknown) are kept.
 */
export function withOutOfTheWay<L extends { readonly id: string }>(
  line: L | undefined,
  shown: number,
  left: number,
):
  | L
  | { readonly id: 'files.list.allOutOfTheWay' }
  | { readonly id: 'files.list.noFilesShown' }
  | undefined {
  if (left === 0 || shown > 0) return line;
  if (line === undefined || EMPTY.has(line.id)) return { id: 'files.list.allOutOfTheWay' };
  if (line.id === 'files.list.noFiles') return { id: 'files.list.noFilesShown' };
  return line;
}

/** A listed entry's identity: what its row targets (a file's subject, a folder's directory). */
export function rowRef(row: { readonly target: FolderRow['target'] }): OutOfTheWayRef | undefined {
  const target = row.target;
  if (target?.kind === 'file') return { kind: 'object', id: target.subject };
  if (target?.kind === 'folder') return { kind: 'object', id: target.directory };
  return undefined;
}

/** A shared folder's identity, as the Folders group lists it: its child place id. */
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
 * A picker's folders (move / choose-folder dialogs): the place's folder rows, left out unless the
 * view menu's switch, or the picker's own "Show", is on for their reasons.
 */
export function pickerFolders<
  R extends { readonly kind: string; readonly target: FolderRow['target'] },
>(
  rows: readonly R[],
  show: ShowOutOfTheWay,
  revealed: ShowOutOfTheWay,
  page: PageFlags,
): SortedOut<R> {
  return sortOut(
    rows.filter((r) => r.kind === 'folder' && r.target?.kind === 'folder'),
    rowRef,
    { hidden: show.hidden || revealed.hidden, system: show.system || revealed.system },
    page,
  );
}

/**
 * Before a create or replace (new folder, new file, upload, rename, move into): the reasons an
 * item already at that name is out of the way, from the whole selected page (filtered or not), so
 * "System item already here" is said with Reveal. Empty when the name is free or ordinary. Never
 * says a place is empty or safe from a filtered screen.
 */
export function outOfTheWayNamed<T>(
  rows: readonly T[],
  nameOf: (row: T) => string,
  refOf: (row: T) => OutOfTheWayRef | undefined,
  page: PageFlags,
  name: string,
): readonly OutOfTheWay[] {
  const row = rows.find((r) => nameOf(r) === name);
  const ref = row === undefined ? undefined : refOf(row);
  return ref ? reasonsOf(page.flagsOf(ref)) : [];
}

/**
 * What one group leaves out, for a pane's single count line (the Data pane's Files view counts its
 * entries and its Folders group together).
 */
export interface LeftOut {
  readonly left: number;
  readonly needs: readonly OutOfTheWay[];
  readonly more: boolean;
  readonly simulated: boolean;
  readonly incomplete: boolean;
}

export const NOTHING_LEFT: LeftOut = {
  left: 0,
  needs: [],
  more: false,
  simulated: false,
  incomplete: false,
};

/** Two groups' counts as one line: rows added, switches joined, "so far" if either has more. */
export function joinLeft(a: LeftOut, b: LeftOut): LeftOut {
  return {
    left: a.left + b.left,
    needs: OUT_OF_THE_WAY.filter((r) => a.needs.includes(r) || b.needs.includes(r)),
    more: (a.left > 0 && a.more) || (b.left > 0 && b.more),
    simulated: a.simulated || b.simulated,
    incomplete: a.incomplete || b.incomplete,
  };
}
