// Hidden and system items: things kept out of the way of ordinary browsing (James, 2026-12-14:
// "anything tagged hidden is... hidden"; Windows-style system items are hidden too, but not by the
// person). Shape from Codex's 13:31 reply, accepted by the PM (planning Reviews/2026-12-12-pm-to-
// codex-work-handoff.md): two ordinary properties on the item itself, `efs:hidden` and
// `efs:system`, text/1 "true" or "false", each decided by the first author with a stance in the
// reader's Lens. The item is a file's subject, a shared folder's child place id, or a created
// directory's record id: never a name, mark or tag.
//
// Each flag is three-valued (on, off, unknown) with who decided. Flags load per PAGE with the
// listing, asynchronously, at that page's scope: its snapshot (the read's basis block) and the
// reader's Lens (one batched read per page in the SDK), never per row; rendering reads them
// synchronously (flagsAt) and they are shared by item only within one scope (Codex, 2026-12-14).
// That read is not in the pinned SDK yet, so the product has no source and every page reads
// NOT_READ: nothing is hidden, nothing is said to be incomplete (no read was made; this is not a
// verified "off"). A local demo can supply fixture flags (simulateFlags, called only by the dev
// launcher's injected module) and they are labelled simulated wherever they show.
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
 * What a page's flags are read for: the snapshot its rows were read at (the read's basis block
 * hash) and the reader's Lens there (its principals, in order). A bare ref does not say which
 * snapshot, Lens or row author it was read for; flags are shared by item only within one scope.
 */
export interface FlagScope {
  readonly snapshot: string;
  readonly lens: string;
}

/** A Lens as a scope key: its principals by content, in order (never the object). */
export const lensKey = (lens: { readonly principals: readonly string[] } | undefined): string =>
  lens ? lens.principals.map((p) => p.toLowerCase()).join(',') : '';

/** A read's scope from its basis and Lens; none when the read had no basis (nothing was read). */
export function scopeOf(
  basis: { readonly blockHash?: string } | undefined,
  lens: { readonly principals: readonly string[] } | undefined,
): FlagScope | undefined {
  const hash = basis?.blockHash;
  return hash ? { snapshot: hash.toLowerCase(), lens: lensKey(lens) } : undefined;
}

/**
 * The pages a listing's rows came from, in order: each page's scope and how many of the rows it
 * holds. "Keep looking" appends a page read at its own snapshot, so one listing can span several;
 * each page's flags are looked up at its own (never the newest page's for older rows).
 */
export type FlagPages = readonly {
  readonly scope: FlagScope | undefined;
  readonly count: number;
}[];

/** `before`'s pages with one more read of `count` rows at `scope` (a first page: no `before`). */
export function withFlagPage(
  before: FlagPages | undefined,
  scope: FlagScope | undefined,
  count: number,
): FlagPages {
  return [...(before ?? []), { scope, count }];
}

/**
 * One page's flags, for rendering: `flagsOf` answers synchronously from what was loaded. `read`:
 * 'none' when nothing is read (no source: the product today), 'pending' while the page's flags
 * load (hides nothing, says nothing), 'complete', or 'incomplete' (the lookup failed or stopped
 * short: its unknown flags hide nothing, and the listing says so once). `simulated`: fixture flags
 * from the local demo, said on screen.
 */
export interface PageFlags {
  readonly read: 'none' | 'pending' | 'complete' | 'incomplete';
  readonly simulated?: true;
  flagsOf(ref: OutOfTheWayRef): Flags;
}

export const NOT_READ: PageFlags = { read: 'none', flagsOf: () => NO_FLAGS };

/** What one load answered: flags by item (refKey); an item it left out is unknown if incomplete. */
export interface FlagRead {
  readonly read: 'complete' | 'incomplete';
  readonly simulated?: true;
  readonly flags: ReadonlyMap<string, Flags>;
}

/**
 * Loads one page's flags, asynchronously, with the page: every item of the page at once, at the
 * page's scope, never one row at a time. The SDK's batched page read (on its own re-pin) drops in
 * here, or primes the store with the flags its page read returned (primeFlags).
 */
export type FlagSource = (
  refs: readonly OutOfTheWayRef[],
  scope: FlagScope,
  signal?: AbortSignal,
) => Promise<FlagRead>;

const source = state<FlagSource | undefined>(undefined);
/** Bumped when a load lands: what rendered 'pending' renders again. */
const landed = state(0);

const UNKNOWN: Flag = { state: 'unknown' };
const UNKNOWN_FLAGS: Flags = { hidden: UNKNOWN, system: UNKNOWN };

/** A scope's loaded flags, by item, and whether any load at it was simulated. */
interface Loaded {
  readonly flags: Map<string, Flags>;
  simulated: boolean;
  incomplete: boolean;
}

/**
 * Loaded flags by scope. A switch toggle reads the same scope again (no reload); a page read at
 * another snapshot (navigating, a re-read) is another scope, so a stale page's flags are never
 * reused. Old scopes are dropped oldest first past SCOPES_KEPT: a cache bound, not a limit on
 * what shows (a dropped scope's page loads its flags again if it is drawn again).
 */
const loaded = new Map<string, Loaded>();
const inFlight = new Set<string>();
const SCOPES_KEPT = 256;

const scopeKey = (scope: FlagScope) => `${scope.lens}@${scope.snapshot}`;

function scopeEntry(scope: FlagScope): Loaded {
  const key = scopeKey(scope);
  let entry = loaded.get(key);
  if (entry) {
    // Most recently used last, so the oldest is first to go.
    loaded.delete(key);
  } else {
    entry = { flags: new Map(), simulated: false, incomplete: false };
  }
  loaded.set(key, entry);
  while (loaded.size > SCOPES_KEPT) {
    const oldest = loaded.keys().next().value;
    if (oldest === undefined) break;
    loaded.delete(oldest);
  }
  return entry;
}

/** Stores what a read answered for `refs` at `scope` (a load, or flags a page read carried). */
export function primeFlags(
  scope: FlagScope,
  refs: readonly OutOfTheWayRef[],
  answer: FlagRead,
): void {
  const entry = scopeEntry(scope);
  if (answer.simulated) entry.simulated = true;
  if (answer.read === 'incomplete') entry.incomplete = true;
  for (const ref of refs) {
    const key = refKey(ref);
    entry.flags.set(
      key,
      answer.flags.get(key) ?? (answer.read === 'complete' ? NO_FLAGS : UNKNOWN_FLAGS),
    );
  }
  for (const [key, flags] of answer.flags) entry.flags.set(key, flags);
  landed.set(landed.get() + 1);
}

function load(read: FlagSource, refs: readonly OutOfTheWayRef[], scope: FlagScope): void {
  const key = `${scopeKey(scope)}|${refs.map(refKey).sort().join(',')}`;
  if (inFlight.has(key)) return;
  inFlight.add(key);
  read(refs, scope)
    .then((answer) => primeFlags(scope, refs, answer))
    .catch((error: unknown) => {
      // Couldn't load: unknown, which hides nothing and is said once by the listing.
      console.error(error);
      primeFlags(scope, refs, { read: 'incomplete', flags: new Map() });
    })
    .finally(() => inFlight.delete(key));
}

/**
 * The seam, for rendering: the flags of `refs` at `scope`, synchronously, from what has loaded.
 * What hasn't loaded yet starts loading (once, for all of them) and reads 'pending' meanwhile.
 * NOT_READ with no source (the product until the SDK read lands) or no scope (nothing was read).
 * Reactive: drawn again when a load lands or a source arrives.
 */
export function flagsAt(refs: readonly OutOfTheWayRef[], scope: FlagScope | undefined): PageFlags {
  landed.get();
  const read = source.get();
  if (!read || !scope || refs.length === 0) return NOT_READ;
  const entry = loaded.get(scopeKey(scope));
  const missing = entry ? refs.filter((r) => !entry.flags.has(refKey(r))) : refs;
  if (missing.length > 0) load(read, missing, scope);
  const flagsOf = (ref: OutOfTheWayRef) => entry?.flags.get(refKey(ref)) ?? NO_FLAGS;
  return {
    read: missing.length > 0 ? 'pending' : entry?.incomplete ? 'incomplete' : 'complete',
    ...(entry?.simulated ? { simulated: true as const } : {}),
    flagsOf,
  };
}

/**
 * Supplies flags (the local demo's fixture; the SDK read later). Nothing in the app calls this:
 * the dev launcher's injected module does, so a product build has no source.
 */
export function simulateFlags(read: FlagSource | undefined): void {
  loaded.clear();
  source.set(read);
}

/**
 * Whether anything supplies flags (simulateFlags): the view menu's switches show only then, since
 * with no source they would change nothing. Reactive, like flagsAt.
 */
export const hasFlagSource = (): boolean => source.get() !== undefined;

/** A key for a ref: an object and a place with one id are different things. */
export function refKey(ref: OutOfTheWayRef): string {
  return `${ref.kind}:${ref.id.toLowerCase()}`;
}

/**
 * A fixture source: exact identities, as the local demo's seed made them, labelled simulated.
 * The same at every scope (the seed sets each flag once, before anyone opens the app).
 */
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
  return async (refs) => {
    const flags = new Map<string, Flags>();
    for (const ref of refs) {
      const f = map.get(refKey(ref));
      if (f) flags.set(refKey(ref), f);
    }
    return { read: 'complete', simulated: true, flags };
  };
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

/**
 * Flags for a listing's rows: each page's rows at that page's own scope, loaded once per page
 * (the seam's per-page contract), never per row. Rows beyond the pages given read NOT_READ.
 */
export function pageFlagsOf<T>(
  rows: readonly T[],
  refOf: (row: T) => OutOfTheWayRef | undefined,
  pages: FlagPages | undefined,
  read: (refs: readonly OutOfTheWayRef[], scope: FlagScope | undefined) => PageFlags = flagsAt,
): PageFlags {
  const parts: PageFlags[] = [];
  let at = 0;
  for (const page of pages ?? []) {
    const refs: OutOfTheWayRef[] = [];
    for (const row of rows.slice(at, at + page.count)) {
      const ref = refOf(row);
      if (ref) refs.push(ref);
    }
    at += page.count;
    if (refs.length > 0) parts.push(read(refs, page.scope));
  }
  return joinFlags(parts);
}

/** Several pages' flags as one: an item answers from the page that holds it (latest first). */
export function joinFlags(parts: readonly PageFlags[]): PageFlags {
  const read = parts.filter((p) => p.read !== 'none');
  if (read.length === 0) return NOT_READ;
  if (read.length === 1 && read[0]) return read[0];
  return {
    read: read.some((p) => p.read === 'pending')
      ? 'pending'
      : read.some((p) => p.read === 'incomplete')
        ? 'incomplete'
        : 'complete',
    ...(read.some((p) => p.simulated) ? { simulated: true as const } : {}),
    flagsOf: (ref) => {
      for (const p of [...read].reverse()) {
        const f = p.flagsOf(ref);
        if (f !== NO_FLAGS) return f;
      }
      return NO_FLAGS;
    },
  };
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
