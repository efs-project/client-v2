// Data types (James, 2026-12-12: "files, folders, polls, etc are all just types of data"): what an
// entry at a place is, and how it draws. The Data pane (the middle pane, `files` in the address and
// stored layouts) knows nothing about files: it lists a place's entries of every kind, asks the
// active Data View (data-views.ts) which to show and how to lay them out, and asks each entry's
// TYPE to draw it, as a row there and in the Selected item pane. A type is one descriptor here:
// how an entry is recognised, its icon and kind word, its row, its Selected item, its create
// actions, and its home View. Small on purpose: no plugin loading, no config files.
//
// A type draws through the context it is handed (the Data pane's standard row, the general file
// Preview, a place's reads), so it never reaches into the listing or the Preview.

import type { Efs, Lens } from '@efs/sdk';
import type { FileRef, FolderRow, ParentRef } from '@efs/sdk/files';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { html, nothing } from '../../ui/element.ts';
import type { MessageId } from '../../ui/i18n.ts';
import { freeParts, labelParts } from '../../ui/visible-text.ts';
import type { AppIcon } from '../../ui/wa/icon-ids.ts';
import { PollCounts } from './poll-counts.ts';
import type { SettingOutcome } from './poll-model.ts';
import { POLL_SUFFIX, type PollDecides, SETTING_POLLS } from './polls.ts';
import type { ThreadSourceLoader } from './thread-source.ts';

/** A type's id. */
export type DataTypeId = string;

/** One entry at a place, with the type that recognised it. */
export interface DataEntry {
  readonly row: FolderRow;
  readonly type: DataType;
}

/** What makes something new here: each type offers its own (the View's create menu lists them). */
export interface CreateAction {
  /** The Data pane performs it by this id: 'folder', 'text', 'upload', 'poll'. */
  readonly id: string;
  readonly label: MessageId;
  readonly icon: AppIcon;
}

/**
 * What the rows of one place share, created once per place listed (a new place, or a new reader
 * session, starts afresh; the old one's scope is disposed): one count read for all of a folder's
 * polls, say. A type asks by a key of its own; the first ask creates it, every later one at the
 * same place gets the same object.
 */
export interface PlaceServices {
  service<T>(key: string, create: (scope: OwnerScope) => T): T;
}

/** What a type draws a row with, in the Data pane. */
export interface RowContext {
  readonly host: AppHost;
  /** The reader session, once it is open. */
  readonly efs: Efs | undefined;
  /** The place the row is listed at, and its key (navigation.ts parentKey). */
  readonly folder: ParentRef;
  readonly place: string;
  /** The Lens an entry by `author` is read in at this place (pollLens); undefined: no session. */
  lensFor(author: string): Lens | undefined;
  /** Selects the entry: opens it in the Selected item pane, in the View in use. */
  select(): void;
  /** What the place's rows share (PlaceServices). */
  readonly services: PlaceServices;
  /**
   * The Data pane's standard row for an entry: its open link (a file's or a folder's), name, kind
   * word, size, and the person's own actions (select, rename, move, remove, tag).
   */
  standard(entry: DataEntry): unknown;
  /** The entry is the Selected item. */
  readonly selected: boolean;
  /** The View's layout the row is drawn in. */
  readonly layout: 'rows' | 'cards' | 'grid';
}

/** What a type draws its Selected item with: the place it is listed at and that place's reads. */
export interface SelectedContext {
  readonly host: AppHost;
  readonly efs: Efs;
  /** The place the entry is listed at, and its key (navigation.ts parentKey). */
  readonly folder: ParentRef;
  readonly place: string;
  /** The Lens an entry by `author` is read in at this place (pollLens at a shared path). */
  lensFor(author: string): Lens;
  /** How the app names a principal (its name beside a short address). */
  nameOf(principal: string): string;
  /** The general Preview, already mounted: it reads and shows the route's link. */
  preview(): unknown;
  /** Where comment threads are read and planned (thread-source.ts). */
  readonly threads: ThreadSourceLoader | undefined;
  /**
   * Brings the Wiki pane forward and focuses its front page's line (slice 2: a front-page poll's
   * "The front page is now …" goes there, never away). Absent: the line is plain words.
   */
  showWiki?(): void;
  /** What the place's rows share (PlaceServices): a poll's panel and its row, one read. */
  readonly services: PlaceServices;
}

/**
 * An entry's thumbnail: an image file in EFS (its bytes read and verified like any file's, after
 * the row is drawn, into a box of reserved size; SVG only ever as an image, never inline), or an
 * icon.
 */
export type Thumbnail =
  | { readonly kind: 'icon'; readonly icon: AppIcon }
  | { readonly kind: 'image'; readonly file: FileRef; readonly name: string };

/** What a type finds a thumbnail with, beyond the entry's own row. */
export interface ThumbnailContext {
  /** What the place's rows share (a poll's counts, for its leader): absent outside a listing. */
  readonly services?: PlaceServices;
  /** A folder's thumbnail property (an image file), once properties are read (slice 3). */
  folderThumbnail?(entry: DataEntry): FileRef | undefined;
  /** A poll's leading choice, when its choices are pictures (or looks): its picture (slice 2). */
  pollPicture?(entry: DataEntry): FileRef | undefined;
}

/**
 * An item's title, as its rows and the Selected item's heading show it: a poll's is its question, a
 * file's its name. `pending` while the type still reads it: the caller reserves its line (never the
 * name first and the title a moment later). `kind` says which rule draws it (ui/visible-text.ts): a
 * name (labelParts) or a person's free text, such as a poll's question (freeParts).
 */
export type ItemTitle =
  | { readonly status: 'ready'; readonly text: string; readonly kind: 'name' | 'text' }
  | { readonly status: 'pending' };

/** What a type finds an entry's title with, beyond its row. */
export interface TitleContext {
  /** What the place's rows share (a poll's read, for its question): absent outside a listing. */
  readonly services?: PlaceServices;
}

/** A ready title as shown: by its kind's rule (a name's or free text's), never guessed. */
export const titleParts = (title: { readonly text: string; readonly kind: 'name' | 'text' }) =>
  title.kind === 'text' ? freeParts(title.text) : labelParts(title.text);

/** The entry's own name as its title: every type's until it has a better one. */
export const nameTitle = (entry: DataEntry): ItemTitle => ({
  status: 'ready',
  text: entry.row.name,
  kind: 'name',
});

export interface DataType {
  readonly id: DataTypeId;
  /** Its kind word ("Poll"), beside its name in a row. */
  readonly label: MessageId;
  readonly icon: AppIcon;
  /** Whether an entry is of this type, from its row alone (types are asked in order). */
  recognises(row: FolderRow): boolean;
  /** The View whose entries these are: every other View leaves them out by default. None: Files. */
  readonly home?: string;
  /**
   * The entry's title (a poll's question, a file's name): in its row and the Selected item's
   * heading. Synchronous: `pending` while it is read.
   */
  title(entry: DataEntry, ctx: TitleContext): ItemTitle;
  /** Draws an entry as a row in the Data pane. */
  row(entry: DataEntry, ctx: RowContext): unknown;
  /** Draws an entry in the Selected item pane. */
  selected(entry: DataEntry, ctx: SelectedContext): unknown;
  /**
   * It draws its Selected item itself (not the general Preview): a link to one waits for its entry
   * to be listed instead of opening the Preview meanwhile.
   */
  readonly ownSelected?: true;
  /** Its thumbnail: in Data rows, the Selected item's heading, beside a folder's name. */
  thumbnail(entry: DataEntry, ctx: ThumbnailContext): Thumbnail;
  /** What it offers to make, in the create menu of a View it is shown in. */
  readonly creates: readonly CreateAction[];
}

const iconOf = (type: DataType): Thumbnail => ({ kind: 'icon', icon: type.icon });

/** The icon of what a setting poll sets. */
const SETS_ICON: Readonly<Record<PollDecides, AppIcon>> = {
  theme: 'palette',
  'front-page': 'house',
  featured: 'arrow-up',
};

/**
 * A poll: a file named `<something>.poll.json` (polls.ts; a client convention). Its home is
 * Governance. Slice 1 draws the standard row and today's poll; slice 2 draws its own.
 */
export const POLL_TYPE: DataType = {
  id: 'poll',
  label: 'files.kind.poll',
  icon: 'check-to-slot',
  home: 'governance',
  ownSelected: true,
  recognises: (row) =>
    row.kind === 'file' &&
    row.target?.kind === 'file' &&
    row.name.endsWith(POLL_SUFFIX) &&
    row.name.length > POLL_SUFFIX.length,
  // Its question, from the place's one count read (poll-counts.ts), the row's own; a held line
  // while it is read. Its name where nothing lists it (no services) or the poll can't be opened.
  title: (entry, ctx) => {
    const file = entry.row.target;
    if (!ctx.services || file?.kind !== 'file') return nameTitle(entry);
    const counts = ctx.services.service('poll-counts', (scope) => new PollCounts(scope));
    const question = counts.questionOf(file.subject);
    if (question !== undefined) return { status: 'ready', text: question, kind: 'text' };
    return counts.failed(file.subject) ? nameTitle(entry) : { status: 'pending' };
  },
  // Its own row (poll-row.ts): the question, what it sets and the votes, the leader, who can vote
  // and your vote, read through the place's one count read for all its polls (poll-counts.ts).
  row: (entry, ctx) => {
    const { row } = entry;
    if (row.target?.kind !== 'file') return ctx.standard(entry);
    const decides = SETTING_POLLS.find((s) => s.name === row.name)?.decides;
    const counts = ctx.services.service('poll-counts', (scope) => new PollCounts(scope));
    return html`<li class="efs-entry efs-poll-entry" data-kind="poll">
      <efs-files-poll-row
        .host=${ctx.host}
        .efs=${ctx.efs}
        .counts=${counts}
        .file=${row.target}
        .lens=${ctx.lensFor(row.author)}
        .name=${row.name}
        .decides=${decides}
        .selected=${ctx.selected}
        .onSelect=${() => ctx.select()}
      ></efs-files-poll-row>
    </li>`;
  },
  // The panel shows the outcome and never feeds a folder setting (PM 2026-12-12): the place's own
  // setting reader does.
  selected: (entry, ctx) => {
    const { row } = entry;
    if (row.target?.kind !== 'file') return nothing;
    const decides = SETTING_POLLS.find((s) => s.name === row.name)?.decides;
    const counts = ctx.services.service('poll-counts', (scope) => new PollCounts(scope));
    return html`<efs-files-poll
      .host=${ctx.host}
      .counts=${counts}
      .efs=${ctx.efs}
      .file=${row.target}
      .lens=${ctx.lensFor(row.author)}
      .name=${row.name}
      .nameOf=${ctx.nameOf}
      .shownBy=${row.author}
      .decides=${decides}
      .folder=${ctx.folder}
      .threads=${ctx.threads}
      .showWiki=${ctx.showWiki ? () => ctx.showWiki?.() : undefined}
      data-decides=${decides ?? nothing}
    ></efs-files-poll>`;
  },
  // The leading choice's picture when its choices are pictures or looks, else what it sets.
  thumbnail: (entry, ctx) => {
    const file = ctx.pollPicture?.(entry);
    if (file) return { kind: 'image', file, name: entry.row.name };
    const decides = SETTING_POLLS.find((s) => s.name === entry.row.name)?.decides;
    return { kind: 'icon', icon: decides ? SETS_ICON[decides] : 'check-to-slot' };
  },
  creates: [{ id: 'poll', label: 'files.pollStart.action', icon: 'check-to-slot' }],
};

/** A folder: opened in the Data pane; never the Selected item (the Preview says it is a folder). */
export const FOLDER_TYPE: DataType = {
  id: 'folder',
  label: 'files.kind.folder',
  icon: 'folder',
  recognises: (row) => row.kind === 'folder' && row.target?.kind === 'folder',
  title: nameTitle,
  row: (entry, ctx) => ctx.standard(entry),
  selected: (_entry, ctx) => ctx.preview(),
  // Its thumbnail property (an image file), else the folder icon.
  thumbnail: (entry, ctx) => {
    const file = ctx.folderThumbnail?.(entry);
    return file ? { kind: 'image', file, name: entry.row.name } : iconOf(FOLDER_TYPE);
  },
  creates: [{ id: 'folder', label: 'files.new.folder', icon: 'folder-plus' }],
};

const extensionIn =
  (extensions: readonly string[]) =>
  (row: FolderRow): boolean => {
    if (row.kind !== 'file' || row.target?.kind !== 'file') return false;
    const dot = row.name.lastIndexOf('.');
    return dot > 0 && extensions.includes(row.name.slice(dot + 1).toLowerCase());
  };

/** A file type: previewed by its content; an image is its own thumbnail, any other its icon. */
function fileType(
  id: DataTypeId,
  label: MessageId,
  icon: AppIcon,
  recognises: (row: FolderRow) => boolean,
  creates: readonly CreateAction[],
  ownThumbnail = false,
): DataType {
  const type: DataType = {
    id,
    label,
    icon,
    recognises,
    title: nameTitle,
    row: (entry, ctx) => ctx.standard(entry),
    selected: (_entry, ctx) => ctx.preview(),
    thumbnail: (entry) =>
      ownThumbnail && entry.row.target?.kind === 'file'
        ? { kind: 'image', file: entry.row.target, name: entry.row.name }
        : iconOf(type),
    creates,
  };
  return type;
}

const UPLOAD: CreateAction = { id: 'upload', label: 'files.new.upload', icon: 'upload' };
/** A YouTube watch link, saved as a text/uri-list file (docs/design/video-links.md). */
const VIDEO_LINK: CreateAction = { id: 'videoLink', label: 'files.new.videoLink', icon: 'film' };

/**
 * Images, audio and video, by the name's extension (a row has no content type; the Preview sniffs
 * the bytes before it shows anything). Their home is Files; the Media View lays them out as tiles.
 */
export const IMAGE_TYPE = fileType(
  'image',
  'files.kind.image',
  'image',
  extensionIn(['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg']),
  [UPLOAD],
  true,
);
export const AUDIO_TYPE = fileType(
  'audio',
  'files.kind.audio',
  'music',
  extensionIn(['mp3', 'ogg', 'oga', 'opus', 'wav', 'flac', 'm4a', 'aac']),
  [UPLOAD],
);
export const VIDEO_TYPE = fileType(
  'video',
  'files.kind.video',
  'film',
  extensionIn(['mp4', 'webm', 'ogv', 'mov', 'm4v']),
  // No "Add a video link" here: Media lists by the name's extension, and a link has none, so one
  // added from Media would land only in Files. Files offers it (FILE_TYPE).
  [UPLOAD],
);

/** A file: any other file entry. */
export const FILE_TYPE = fileType(
  'file',
  'files.kind.file',
  'file',
  (row) => row.kind === 'file' && row.target?.kind === 'file',
  [
    { id: 'text', label: 'files.new.textFile', icon: 'file' },
    { id: 'readme', label: 'files.overview.readmeWrite', icon: 'file' },
    UPLOAD,
    VIDEO_LINK,
  ],
);

/** Anything else (an `other` or `invalid` entry): shown, never opened as something it isn't. */
export const OTHER_TYPE: DataType = {
  id: 'other',
  label: 'files.kind.other',
  icon: 'circle-info',
  recognises: () => true,
  title: nameTitle,
  row: (entry, ctx) => ctx.standard(entry),
  selected: (_entry, ctx) => ctx.preview(),
  thumbnail: () => iconOf(OTHER_TYPE),
  creates: [],
};

/** The types, asked in this order: the most specific first, OTHER_TYPE last (it takes anything). */
export const DATA_TYPES: readonly DataType[] = [
  POLL_TYPE,
  FOLDER_TYPE,
  IMAGE_TYPE,
  AUDIO_TYPE,
  VIDEO_TYPE,
  FILE_TYPE,
  OTHER_TYPE,
];

/** The type of an entry: the first that recognises it. */
export function typeOf(row: FolderRow, types: readonly DataType[] = DATA_TYPES): DataType {
  return types.find((t) => t.recognises(row)) ?? OTHER_TYPE;
}

/** The type a file entry by this name would be (a link that names an entry not yet listed). */
export function typeOfName(name: string, types: readonly DataType[] = DATA_TYPES): DataType {
  return typeOf({ kind: 'file', name, target: { kind: 'file' } } as unknown as FolderRow, types);
}

/** A place's rows as entries, in the listing's order. */
export function entriesOf(
  rows: readonly FolderRow[],
  types: readonly DataType[] = DATA_TYPES,
): readonly DataEntry[] {
  return rows.map((row) => ({ row, type: typeOf(row, types) }));
}
