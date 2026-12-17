// Data Views (James, 2026-12-12: "Views determine what is shown"): the row of View buttons over the
// Data pane (the middle pane). A View picks which of a place's entries show and lays them out; each
// entry's type (data-types.ts) draws it. A View reads nothing of its own: it filters the entries
// the Data pane already read. Each View is one descriptor here, and nothing about the built-in ones
// is hard-wired in the pane, so a folder's config can add one later.
//
// Every type has a home View (DataType.home; none means Files). A View that picks "the types with
// no other home" (Files) leaves the others' types out, unless the person asks for one there
// (`also`: Files' kind filter, "Polls", off by default), when it is listed as the file it is.
//
// The View rides the address's `;view` slot (docs/design/links.md); Files, the default, writes
// nothing. Pure: tested on its own.

import type { MessageId } from '../../ui/i18n.ts';
import type { AppIcon } from '../../ui/wa/icon-ids.ts';
import { DATA_TYPES, type DataEntry, type DataType, type DataTypeId } from './data-types.ts';

/** A View's id: the `;view` it writes in the address (an id the SDK's link grammar accepts). */
export type DataViewId = string;

/** How a View lays its entries out: a list, cards (rows with more lines), or a grid of tiles. */
export type DataLayout = 'rows' | 'cards' | 'grid';

export interface DataViewSpec {
  readonly id: DataViewId;
  /** Its button's label. */
  readonly label: MessageId;
  readonly icon: AppIcon;
  /**
   * Which entries it shows: of these types, or 'unhomed', the types whose home is no other View
   * (Files). Either way it never shows a type homed elsewhere, unless the person asked (`also`).
   */
  readonly picks: { readonly types: readonly DataTypeId[] } | 'unhomed';
  /** A narrower choice within those. */
  narrow?(entry: DataEntry): boolean;
  /**
   * What it lists: the place's own entries (the default), or what people have tagged at the place
   * (Tagged: a shared path's tag list, offered only where the place has one).
   */
  readonly source?: 'entries' | 'tagged';
  readonly layout: DataLayout;
  /** What it says with no entry to show. */
  readonly empty: MessageId;
  /**
   * Which of its types' create actions it offers (data-types.ts CreateAction ids), in this order;
   * none: every create of the types it picks.
   */
  readonly creates?: readonly string[];
  /**
   * Its tiles show the pictures themselves, read by themselves only while it is showing (James,
   * 2026-12-14: "unless someone clicks it then we don't download the files"). The Media View
   * alone; every other View draws plain type icons and reads no picture.
   */
  readonly pictures?: true;
}

/**
 * Whether a View's tiles read and show pictures: the one place that decides it. True for the
 * Media View's grid only; the Files View (list or icons) and every other View read no picture.
 */
export function loadsPictures(view: Pick<DataViewSpec, 'pictures' | 'layout'>): boolean {
  return view.pictures === true && view.layout === 'grid';
}

/** Files: the place's folders and files (every type without another home). The default. */
export const FILES_VIEW: DataViewSpec = {
  id: 'files',
  label: 'files.views.files',
  icon: 'folder',
  picks: 'unhomed',
  layout: 'rows',
  empty: 'files.views.files.empty',
  creates: ['folder', 'text', 'readme', 'upload', 'videoLink'],
};

/** Governance: the place's polls. */
export const GOVERNANCE_VIEW: DataViewSpec = {
  id: 'governance',
  label: 'files.views.governance',
  icon: 'check-to-slot',
  picks: { types: ['poll'] },
  layout: 'cards',
  empty: 'files.views.governance.empty',
};

/** Media: the image, audio and video types, as tiles (their home is Files: listed there too). */
export const MEDIA_VIEW: DataViewSpec = {
  id: 'media',
  label: 'files.views.media',
  icon: 'photo-film',
  picks: { types: ['image', 'audio', 'video'] },
  layout: 'grid',
  empty: 'files.views.media.empty',
  creates: ['upload', 'videoLink'],
  pictures: true,
};

/** Tagged: what people have tagged at a shared path (its tag list, as it was below Files). */
export const TAGGED_VIEW: DataViewSpec = {
  id: 'tagged',
  label: 'files.views.tagged',
  icon: 'tag',
  picks: { types: [] },
  source: 'tagged',
  layout: 'rows',
  empty: 'files.views.tagged.empty',
  creates: [],
};

/** The built-in Views, in button order; the first is the default. */
export const DATA_VIEWS: readonly DataViewSpec[] = [
  FILES_VIEW,
  GOVERNANCE_VIEW,
  MEDIA_VIEW,
  TAGGED_VIEW,
];

/** The home View of a type: its own, else the first View that picks the unhomed (Files). */
export function homeOf(type: DataType, views: readonly DataViewSpec[] = DATA_VIEWS): DataViewId {
  return type.home ?? views.find((v) => v.picks === 'unhomed')?.id ?? FILES_VIEW.id;
}

/** Whether a View picks a type, before the person's own additions. */
function picks(view: DataViewSpec, type: DataType, views: readonly DataViewSpec[]): boolean {
  if (view.picks === 'unhomed') return homeOf(type, views) === view.id;
  return view.picks.types.includes(type.id);
}

/**
 * The entries a View shows, in the listing's order: the types it picks (and its `narrow`), plus a
 * type homed elsewhere that the person asked for here (`also`).
 */
export function visibleEntries(
  view: DataViewSpec,
  entries: readonly DataEntry[],
  also: ReadonlySet<DataTypeId> = new Set(),
  views: readonly DataViewSpec[] = DATA_VIEWS,
): readonly DataEntry[] {
  return entries.filter(
    (e) => (picks(view, e.type, views) || also.has(e.type.id)) && (view.narrow?.(e) ?? true),
  );
}

/** The types homed in another View that this View can show on request (Files' "Polls"). */
export function homedElsewhere(
  view: DataViewSpec,
  types: readonly DataType[] = DATA_TYPES,
  views: readonly DataViewSpec[] = DATA_VIEWS,
): readonly DataType[] {
  if (view.picks !== 'unhomed') return [];
  return types.filter((t) => homeOf(t, views) !== view.id && t.home !== undefined);
}

/** The create actions a View offers: of the types it picks, in its own order when it names one. */
export function createsOf(
  view: DataViewSpec,
  types: readonly DataType[] = DATA_TYPES,
  views: readonly DataViewSpec[] = DATA_VIEWS,
): readonly DataType['creates'][number][] {
  // Each action once (every media type offers Upload), at its first place.
  const all = types
    .filter((t) => picks(view, t, views))
    .flatMap((t) => t.creates)
    .filter((c, i, list) => list.findIndex((d) => d.id === c.id) === i);
  if (!view.creates) return all;
  // An action no type offers is the View's own ("Write a README" in Files).
  if (view.creates.length === 0) return [];
  return view.creates.flatMap((id) => all.filter((c) => c.id === id));
}

/**
 * The View an address's `;view` names. Files for none. Older links named panes: `;governance` is
 * the Governance View; the old pane names (`overview`, `wiki`, `files`, `preview`) and anything
 * unknown open Files.
 */
export function viewFromAddress(
  view: string | undefined,
  views: readonly DataViewSpec[] = DATA_VIEWS,
): DataViewSpec {
  const found = view === undefined ? undefined : views.find((v) => v.id === view);
  return found ?? views[0] ?? FILES_VIEW;
}

/** The `;view` a View writes in the address: none for the default (the first). */
export function viewInAddress(
  view: DataViewSpec,
  views: readonly DataViewSpec[] = DATA_VIEWS,
): DataViewId | undefined {
  return view.id === (views[0] ?? FILES_VIEW).id ? undefined : view.id;
}
