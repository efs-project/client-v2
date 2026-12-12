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

export interface DataView {
  readonly id: DataViewId;
  /** Its button's label. */
  readonly label: MessageId;
  readonly icon: AppIcon;
  /**
   * Which entries it shows: of these types, or 'unhomed', the types whose home is no other View
   * (Files). Either way it never shows a type homed elsewhere, unless the person asked (`also`).
   */
  readonly picks: { readonly types: readonly DataTypeId[] } | 'unhomed';
  /** A narrower choice within those (Media: files whose names say image, audio or video). */
  narrow?(entry: DataEntry): boolean;
  readonly layout: DataLayout;
  /** What it says with no entry to show. */
  readonly empty: MessageId;
  /**
   * Which of its types' create actions it offers (data-types.ts CreateAction ids), in this order;
   * none: every create of the types it picks.
   */
  readonly creates?: readonly string[];
}

const MEDIA_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'gif',
  'webp',
  'avif',
  'svg',
  'mp3',
  'ogg',
  'oga',
  'opus',
  'wav',
  'flac',
  'm4a',
  'aac',
  'mp4',
  'webm',
  'ogv',
  'mov',
  'm4v',
]);

/** Whether a name says image, audio or video (a row has no content type; the Preview sniffs). */
export function mediaName(name: string): boolean {
  const dot = name.lastIndexOf('.');
  return dot > 0 && MEDIA_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

/** Files: the place's folders and files (every type without another home). The default. */
export const FILES_VIEW: DataView = {
  id: 'files',
  label: 'files.views.files',
  icon: 'folder',
  picks: 'unhomed',
  layout: 'rows',
  empty: 'files.views.files.empty',
};

/** Governance: the place's polls. */
export const GOVERNANCE_VIEW: DataView = {
  id: 'governance',
  label: 'files.views.governance',
  icon: 'check-to-slot',
  picks: { types: ['poll'] },
  layout: 'cards',
  empty: 'files.views.governance.empty',
};

/** Media: images, audio and video, as tiles (they are files: Files lists them too). */
export const MEDIA_VIEW: DataView = {
  id: 'media',
  label: 'files.views.media',
  icon: 'photo-film',
  picks: { types: ['file'] },
  narrow: (entry) => mediaName(entry.row.name),
  layout: 'grid',
  empty: 'files.views.media.empty',
  creates: ['upload'],
};

/** The built-in Views, in button order; the first is the default. */
export const DATA_VIEWS: readonly DataView[] = [FILES_VIEW, GOVERNANCE_VIEW, MEDIA_VIEW];

/** The home View of a type: its own, else the first View that picks the unhomed (Files). */
export function homeOf(type: DataType, views: readonly DataView[] = DATA_VIEWS): DataViewId {
  return type.home ?? views.find((v) => v.picks === 'unhomed')?.id ?? FILES_VIEW.id;
}

/** Whether a View picks a type, before the person's own additions. */
function picks(view: DataView, type: DataType, views: readonly DataView[]): boolean {
  if (view.picks === 'unhomed') return homeOf(type, views) === view.id;
  return view.picks.types.includes(type.id);
}

/**
 * The entries a View shows, in the listing's order: the types it picks (and its `narrow`), plus a
 * type homed elsewhere that the person asked for here (`also`).
 */
export function visibleEntries(
  view: DataView,
  entries: readonly DataEntry[],
  also: ReadonlySet<DataTypeId> = new Set(),
  views: readonly DataView[] = DATA_VIEWS,
): readonly DataEntry[] {
  return entries.filter(
    (e) => (picks(view, e.type, views) || also.has(e.type.id)) && (view.narrow?.(e) ?? true),
  );
}

/** The types homed in another View that this View can show on request (Files' "Polls"). */
export function homedElsewhere(
  view: DataView,
  types: readonly DataType[] = DATA_TYPES,
  views: readonly DataView[] = DATA_VIEWS,
): readonly DataType[] {
  if (view.picks !== 'unhomed') return [];
  return types.filter((t) => homeOf(t, views) !== view.id && t.home !== undefined);
}

/** The create actions a View offers: of the types it picks, in its own order when it names one. */
export function createsOf(
  view: DataView,
  types: readonly DataType[] = DATA_TYPES,
  views: readonly DataView[] = DATA_VIEWS,
): readonly DataType['creates'][number][] {
  const all = types.filter((t) => picks(view, t, views)).flatMap((t) => t.creates);
  if (!view.creates) return all;
  return view.creates.flatMap((id) => all.filter((c) => c.id === id));
}

/**
 * The View an address's `;view` names. Files for none. Older links named panes: `;governance` is
 * the Governance View; the old pane names (`overview`, `wiki`, `files`, `preview`) and anything
 * unknown open Files.
 */
export function viewFromAddress(
  view: string | undefined,
  views: readonly DataView[] = DATA_VIEWS,
): DataView {
  const found = view === undefined ? undefined : views.find((v) => v.id === view);
  return found ?? views[0] ?? FILES_VIEW;
}

/** The `;view` a View writes in the address: none for the default (the first). */
export function viewInAddress(
  view: DataView,
  views: readonly DataView[] = DATA_VIEWS,
): DataViewId | undefined {
  return view.id === (views[0] ?? FILES_VIEW).id ? undefined : view.id;
}
