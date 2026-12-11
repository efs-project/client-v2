// A shared path's sub-folders, as the SDK's subFolders reader gives them under the reader's Lens
// (contracts docs/design/folder-marks.md, sections 5 and 6): what the listing and the tree show,
// and which of the person's own acts each row offers. Pure, so every rule is tested. The SDK
// decides every row (the Lens, the child check, the groups, the person's own raw head): nothing
// here reads a record or an id.

import { checkStableWord, foldWord } from '@efs/sdk/links';
import type { SubfolderGroup, SubfolderRow, SubfoldersCursor, SubfoldersPage } from '@efs/sdk/tags';

/**
 * Unpin (folder-marks.md 7.4) is built but held back: a RELEASE without the cascade (7.5) leaves
 * the walk's marks of the levels above standing over a folder that may be empty, so Unpin must
 * never reach a person until the SDK's cascade (folder marks, slice (d)) lands. Turn this on only
 * with that slice's re-vendor, and its review then says what the cascade releases.
 */
export const UNPIN_AVAILABLE = false;

/** Only the folders the person's view shows: the marked group (the default). */
export const VIEW_GROUPS: readonly SubfolderGroup[] = ['marked'];
/** Every folder registered here: shown, hidden by someone the person trusts, or shown by nobody. */
export const ALL_GROUPS: readonly SubfolderGroup[] = ['marked', 'hidden', 'unmarked'];

export type SubfoldersState =
  | { readonly phase: 'loading' }
  | {
      readonly phase: 'page';
      /** The groups this listing was read for (its cursor is valid only for them). */
      readonly all: boolean;
      readonly rows: readonly SubfolderRow[];
      /** Every part asked for has ended: a short or empty page with this false means "read on". */
      readonly finished: boolean;
      readonly next?: SubfoldersCursor;
      readonly more: 'idle' | 'loading' | 'failed';
      /**
       * The marked listing is not vouched complete by the chain's index (the reader's coverage),
       * or more pages remain: "there may be more folders" rather than a closed list.
       */
      readonly partial: boolean;
      /** The groups the reader can't list here (at the root: only the marked ones). */
      readonly notListed: readonly SubfolderGroup[];
    }
  /** The read didn't answer, or the SDK refused it: never shown as "no folders". */
  | { readonly phase: 'unknown'; readonly code?: string };

/** The listing after a page of subFolders (appended to `before`, a continued listing). */
export function fromSubfoldersPage(
  page: SubfoldersPage,
  all: boolean,
  before?: Extract<SubfoldersState, { phase: 'page' }>,
): SubfoldersState {
  if (page.status === 'NOT_LISTED') {
    return {
      phase: 'page',
      all,
      rows: before?.rows ?? [],
      finished: true,
      more: 'idle',
      partial: false,
      notListed: page.groups,
    };
  }
  if (page.status !== 'PRESENT') {
    if (before) return { ...before, more: 'failed' };
    return { phase: 'unknown', code: page.reason.code };
  }
  const rows = before ? [...before.rows, ...page.rows] : page.rows;
  return {
    phase: 'page',
    all,
    rows,
    finished: page.finished,
    ...(page.next && !page.finished ? { next: page.next } : {}),
    more: 'idle',
    partial: !page.finished || page.coverage.state !== 'COMPLETE',
    notListed: page.notListed?.groups ?? [],
  };
}

/** A row's word, for sorting: the reader's own order (the chain's is each author's first statement). */
const byWord = (a: SubfolderRow, b: SubfolderRow) =>
  a.word < b.word ? -1 : a.word > b.word ? 1 : 0;

/**
 * The rows by group, each sorted by word: the folders the view shows, and (only with "Show all")
 * the others. A child is in one group only (the SDK reads both parts as one snapshot).
 */
export function groupedRows(rows: readonly SubfolderRow[]): {
  readonly marked: readonly SubfolderRow[];
  readonly hidden: readonly SubfolderRow[];
  readonly unmarked: readonly SubfolderRow[];
} {
  const of = (g: SubfolderGroup) => rows.filter((r) => r.group === g).sort(byWord);
  return { marked: of('marked'), hidden: of('hidden'), unmarked: of('unmarked') };
}

/** What the person can do with one listed folder, from their own raw head there (row.mine). */
export interface MarkActs {
  /** Pin: show it here even when empty (planNewFolder, "show this folder here"). */
  readonly pin: boolean;
  /** Unpin: offered on the person's own pin; held back until the cascade (UNPIN_AVAILABLE). */
  readonly unpin: 'off' | 'held' | 'on';
  /** "Not this": hide it here for the person and anyone who trusts them first. */
  readonly notThis: boolean;
  /** Take back the person's own "not this" ("Show again"). */
  readonly unhide: boolean;
}

const NONE: MarkActs = { pin: false, unpin: 'off', notThis: false, unhide: false };

/**
 * The acts a row offers. Nothing without the person's own head (no account connected), and
 * nothing for a head the SDK doesn't know or a yes that isn't about this child (`unknown`,
 * `other`): the writers refuse those too.
 */
export function markActs(row: SubfolderRow, unpinAvailable = UNPIN_AVAILABLE): MarkActs {
  const mine = row.mine;
  if (!mine) return NONE;
  switch (mine.state) {
    case 'none':
    case 'released':
    case 'walk':
      return { pin: true, unpin: 'off', notThis: true, unhide: false };
    case 'pinned':
      return { pin: false, unpin: unpinAvailable ? 'on' : 'held', notThis: true, unhide: false };
    case 'notThis':
      return { pin: true, unpin: 'off', notThis: false, unhide: true };
    case 'other':
    case 'unknown':
      return NONE;
  }
}

/** How a listed folder is described: whose view shows it, or why it isn't shown. */
export type RowNote =
  | { readonly kind: 'pinnedByYou' }
  | { readonly kind: 'hiddenByYou' }
  | { readonly kind: 'shownBy'; readonly author: string; readonly pinned: boolean }
  | { readonly kind: 'hiddenBy'; readonly author: string }
  | { readonly kind: 'notInView' };

/** The note beside a row: the person's own say first, then the Lens author who decided it. */
export function rowNote(row: SubfolderRow, me: string | undefined): RowNote {
  const mine = (author: string | undefined) =>
    me !== undefined && author !== undefined && author.toLowerCase() === me.toLowerCase();
  if (row.group === 'marked') {
    if (row.mine?.state === 'pinned' && (row.author === undefined || mine(row.author)))
      return { kind: 'pinnedByYou' };
    return row.author
      ? { kind: 'shownBy', author: row.author, pinned: row.pinned === true }
      : { kind: 'notInView' };
  }
  if (row.group === 'hidden') {
    if (row.mine?.state === 'notThis' && (row.author === undefined || mine(row.author)))
      return { kind: 'hiddenByYou' };
    return row.author ? { kind: 'hiddenBy', author: row.author } : { kind: 'notInView' };
  }
  return { kind: 'notInView' };
}

/** The chain's word grammar (the SDK's checkWord), loaded with the tags module. */
export type CheckWord = (word: string) => { ok: true } | { ok: false; code: number; rule: string };

/** A new folder's name at a shared path, as the SDK will save it: one word, folded and checked. */
export type FolderWord =
  | { readonly kind: 'empty' }
  /** The grammar isn't loaded yet: nothing is said, and Review waits for it. */
  | { readonly kind: 'pending' }
  /** A word the chain refuses (a slash included: a folder is one word), with its rule. */
  | { readonly kind: 'bad'; readonly word: string; readonly code: number; readonly rule: string }
  /** A word that can't be written until the text rule is chosen (checkStableWord). */
  | { readonly kind: 'unstable'; readonly word: string }
  /** `folded`: the word saved differs from what was typed ("Saved as"). */
  | { readonly kind: 'ok'; readonly word: string; readonly folded: boolean };

export function folderWord(typed: string, check: CheckWord | undefined): FolderWord {
  if (typed === '') return { kind: 'empty' };
  if (!check) return { kind: 'pending' };
  const f = foldWord(typed);
  const word = f.ok ? f.word : typed;
  const c = check(word);
  if (!c.ok) return { kind: 'bad', word, code: c.code, rule: c.rule };
  if (!checkStableWord(word).ok) return { kind: 'unstable', word };
  return { kind: 'ok', word, folded: word !== typed };
}
