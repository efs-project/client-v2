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
import type { FolderRow, ParentRef } from '@efs/sdk/files';
import type { AppHost } from '../../shell/apps.ts';
import { html, nothing } from '../../ui/element.ts';
import type { MessageId } from '../../ui/i18n.ts';
import type { AppIcon } from '../../ui/wa/icon-ids.ts';
import type { SettingOutcome } from './poll-model.ts';
import { POLL_SUFFIX, SETTING_POLLS } from './polls.ts';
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

/** What a type draws a row with, in the Data pane. */
export interface RowContext {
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
  /** Hands on what a setting poll decided here (the look, the front page: SettingSinks). */
  decided(decides: string, outcome: SettingOutcome | undefined, mine: boolean): void;
  /** Where comment threads are read and planned (thread-source.ts). */
  readonly threads: ThreadSourceLoader | undefined;
}

export interface DataType {
  readonly id: DataTypeId;
  /** Its kind word ("Poll"), beside its name in a row. */
  readonly label: MessageId;
  readonly icon: AppIcon;
  /** Whether an entry is of this type, from its row alone (types are asked in order). */
  recognises(row: FolderRow): boolean;
  /** The View whose entries these are: every other View leaves them out by default. None: Files. */
  readonly home?: string;
  /** Draws an entry as a row in the Data pane. */
  row(entry: DataEntry, ctx: RowContext): unknown;
  /** Draws an entry in the Selected item pane. */
  selected(entry: DataEntry, ctx: SelectedContext): unknown;
  /** What it offers to make, in the create menu of a View it is shown in. */
  readonly creates: readonly CreateAction[];
}

/**
 * A poll: a file named `<something>.poll.json` (polls.ts; a client convention). Its home is
 * Governance. Slice 1 draws the standard row and today's poll; slice 2 draws its own.
 */
export const POLL_TYPE: DataType = {
  id: 'poll',
  label: 'files.kind.poll',
  icon: 'check-to-slot',
  home: 'governance',
  recognises: (row) =>
    row.kind === 'file' &&
    row.target?.kind === 'file' &&
    row.name.endsWith(POLL_SUFFIX) &&
    row.name.length > POLL_SUFFIX.length,
  row: (entry, ctx) => ctx.standard(entry),
  selected: (entry, ctx) => {
    const { row } = entry;
    if (row.target?.kind !== 'file') return nothing;
    const decides = SETTING_POLLS.find((s) => s.name === row.name)?.decides;
    return html`<efs-files-poll
      .host=${ctx.host}
      .efs=${ctx.efs}
      .file=${row.target}
      .lens=${ctx.lensFor(row.author)}
      .name=${row.name}
      .nameOf=${ctx.nameOf}
      .shownBy=${row.author}
      .decides=${decides}
      .folder=${ctx.folder}
      .threads=${ctx.threads}
      data-decides=${decides ?? nothing}
      .onOutcome=${
        decides !== undefined
          ? (next: SettingOutcome | undefined, mine: boolean) => ctx.decided(decides, next, mine)
          : undefined
      }
    ></efs-files-poll>`;
  },
  creates: [{ id: 'poll', label: 'files.pollStart.action', icon: 'check-to-slot' }],
};

/** A folder: opened in the Data pane; never the Selected item (the Preview says it is a folder). */
export const FOLDER_TYPE: DataType = {
  id: 'folder',
  label: 'files.kind.folder',
  icon: 'folder',
  recognises: (row) => row.kind === 'folder' && row.target?.kind === 'folder',
  row: (entry, ctx) => ctx.standard(entry),
  selected: (_entry, ctx) => ctx.preview(),
  creates: [{ id: 'folder', label: 'files.new.folder', icon: 'folder-plus' }],
};

/** A file: any other file entry, previewed by its content (the Preview sniffs before it shows). */
export const FILE_TYPE: DataType = {
  id: 'file',
  label: 'files.kind.file',
  icon: 'file',
  recognises: (row) => row.kind === 'file' && row.target?.kind === 'file',
  row: (entry, ctx) => ctx.standard(entry),
  selected: (_entry, ctx) => ctx.preview(),
  creates: [
    { id: 'text', label: 'files.new.textFile', icon: 'file' },
    { id: 'upload', label: 'files.new.upload', icon: 'upload' },
  ],
};

/** Anything else (an `other` or `invalid` entry): shown, never opened as something it isn't. */
export const OTHER_TYPE: DataType = {
  id: 'other',
  label: 'files.kind.other',
  icon: 'circle-info',
  recognises: () => true,
  row: (entry, ctx) => ctx.standard(entry),
  selected: (_entry, ctx) => ctx.preview(),
  creates: [],
};

/** The types, asked in this order: the most specific first, OTHER_TYPE last (it takes anything). */
export const DATA_TYPES: readonly DataType[] = [POLL_TYPE, FOLDER_TYPE, FILE_TYPE, OTHER_TYPE];

/** The type of an entry: the first that recognises it. */
export function typeOf(row: FolderRow, types: readonly DataType[] = DATA_TYPES): DataType {
  return types.find((t) => t.recognises(row)) ?? OTHER_TYPE;
}

/** A place's rows as entries, in the listing's order. */
export function entriesOf(
  rows: readonly FolderRow[],
  types: readonly DataType[] = DATA_TYPES,
): readonly DataEntry[] {
  return rows.map((row) => ({ row, type: typeOf(row, types) }));
}
