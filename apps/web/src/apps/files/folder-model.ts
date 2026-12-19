// A folder's listing, page by page, as plain states. Pure apart from the injected SDK reads, so
// every rule below is unit-tested on the SDK's own result shapes.
//
// The rules (docs/design/file-operations.md, "A listing never reads as empty when it isn't known"):
// - "This folder is empty" only for a COMPLETE scan with no rows. A fresh scan that found nothing it
//   can vouch for is UNKNOWN from the SDK, never PRESENT and empty.
// - PARTIAL is never "that's all": INDEX_PARTIAL says the index hasn't caught up; a page with a
//   `next` offers "Keep looking"; an empty PARTIAL page with a `next` says how far it looked.
// - ABSENT_PROVEN is "this folder isn't there", never "empty".
// - A cursor gone stale (UNKNOWN, retry after-replan) lists again from the start, replacing the rows
//   so two bases are never mixed; any other failure while continuing keeps the rows shown.

import type { Efs, Lens, Reason } from '@efs/sdk';
import type {
  EntryKind,
  FolderCoverage,
  FolderCursor,
  FolderPage,
  FolderRow,
  ParentRef,
  RootRef,
} from '@efs/sdk/files';
import { ownerOf } from './navigation.ts';
import { type FlagPages, scopeOf, withFlagPage } from './out-of-the-way.ts';
import type { PlaceLink } from './topic.ts';

/**
 * The realm's shared root (`/`): the SDK's fixed, ownerless parent of top-level names and child
 * marks (sdk-v2 eb9f626), not a Directory record. The deployment's seeded Directory
 * (`deployment.root.directoryRecordId`) is an ordinary folder, opened by its own link.
 */
export const SHARED_ROOT: RootRef = Object.freeze({ kind: 'root' }) as RootRef;

/** The realm's shared root: the start of every walk. `efs` is kept for the call sites' shape. */
export function rootFolder(_efs?: Efs): RootRef {
  return SHARED_ROOT;
}

/**
 * Where New folder makes a path folder (the folder is the path): a shared path's own words, or the
 * shared root's ([]). Undefined inside an owned folder object (the deployment's seeded Directory
 * included: an ordinary folder now) or at an address: the app no longer makes owned folders, and an
 * address has no words.
 */
export function newFolderPath(folder: ParentRef): readonly string[] | undefined {
  if (folder.kind === 'path') return folder.words;
  if (folder.kind === 'root') return [];
  return undefined;
}

/**
 * The Lens a folder is listed through: the SDK's place Lens (the connected account, then the
 * folder's owner, then the default). The client never splices principals itself.
 */
export function placeLens(efs: Efs, folder: ParentRef, reader: string | undefined): Lens {
  const owner = ownerOf(folder);
  return efs.lens.place({
    ...(reader ? { reader: reader as never } : {}),
    ...(owner ? { owner } : {}),
    base: efs.lens.default,
  });
}

/**
 * The tag or address shown in Files when it isn't shown as a folder: a tag that is also a shared
 * path (its words) is a folder here, with its README, poll and look (PM 2026-12-09).
 */
export function notFolder(place: PlaceLink | undefined): PlaceLink | undefined {
  return place?.status === 'topic' && place.words ? undefined : place;
}

/** The name "Write the wiki page" gives the page it starts (James, 2026-12-13). */
export const WIKI_PAGE = 'wiki.md';

/**
 * The folder's wiki page among `rows` (no read; wiki-page.ts says when they answer): wiki.md, else a
 * wiki.md in any case, else README.md, else a readme.md in any case (so a folder written with a
 * README, the published library's included, keeps its page). Files only. A front-page poll
 * overrides whichever it is (front-page.ts).
 */
export function wikiRow(rows: readonly FolderRow[]): FolderRow | undefined {
  const files = rows.filter((r) => r.kind === 'file' && r.target?.kind === 'file');
  // The exact spelling first, then the same name in any case.
  const named = (exact: string) =>
    files.find((r) => r.name === exact) ??
    files.find((r) => r.name.toLowerCase() === exact.toLowerCase());
  return named(WIKI_PAGE) ?? named('README.md');
}

/**
 * The Lens any poll at a place is read in (its file and what its choices name), by the same rule
 * as the look: at a shared path or the shared root (ownerless, anyone's names), the one author
 * whose entry the place shows at the poll's name, so a view naming a relative image never shows
 * another author's file of the same name; in a folder or a home, the place's Lens.
 */
export function pollLens(
  efs: Efs,
  folder: ParentRef,
  author: FolderRow['author'] | undefined,
  reader: string | undefined,
): Lens {
  return (folder.kind === 'path' || folder.kind === 'root') && author
    ? efs.lens.from([author])
    : placeLens(efs, folder, reader);
}

/** The SDK read the listing needs, injected so tests can replay recorded results. */
export interface FolderReads {
  listFolder(
    efs: Efs,
    folder: ParentRef,
    o?: {
      lens?: Lens;
      kinds?: readonly EntryKind[];
      cursor?: FolderCursor;
      withSize?: boolean;
      signal?: AbortSignal;
    },
  ): Promise<FolderPage>;
}

export interface ListingOptions {
  readonly lens?: Lens;
  readonly kinds?: readonly EntryKind[];
}

export type ListingState =
  | { readonly phase: 'loading' }
  | {
      readonly phase: 'page';
      /** The listed folder, with its subject and owner as the SDK read them. */
      /** The place listed: a folder, or an address (a home) listed like one. */
      readonly folder: ParentRef;
      readonly rows: readonly FolderRow[];
      /** The kinds listed (the Files filter); undefined: every kind. */
      readonly kinds?: readonly EntryKind[];
      /** Totals over every page read so far. */
      readonly hidden: number;
      readonly filtered: number;
      readonly coverage: FolderCoverage;
      readonly next?: FolderCursor;
      /** The state of "Keep looking": a failed continuation keeps the rows and says why. */
      readonly more:
        | { readonly status: 'idle' }
        | { readonly status: 'loading' }
        | { readonly status: 'failed'; readonly reason: Reason };
      /**
       * A shared path nobody has named anything at yet (listFolder: ABSENT_PROVEN, not registered
       * on chain): listed as an empty page, so the first write there shows like any other.
       */
      readonly unregistered?: true;
      /**
       * Each page's snapshot and Lens, and how many rows it holds: hidden and system flags are
       * looked up per page at its own (out-of-the-way.ts). None when nothing was read.
       */
      readonly flagPages?: FlagPages;
    }
  | { readonly phase: 'absent'; readonly reason: Reason }
  | { readonly phase: 'unknown'; readonly reason: Reason }
  | { readonly phase: 'invalid'; readonly reason: Reason };

type Page = Extract<ListingState, { phase: 'page' }>;

/** The listing as the panes see it: also when its read failed outright (not an SDK answer). */
export type ShownListing = ListingState | { readonly phase: 'load-failed' };

/** How little a coverage vouches for: an unvouched or index-partial page taints the whole listing. */
const weakness = (c: FolderCoverage): number =>
  c.state === 'UNKNOWN' ? 3 : c.state === 'PARTIAL' ? (c.why === 'INDEX_PARTIAL' ? 2 : 1) : 0;

/** The listing's coverage after another page: never stronger than any page read so far. */
export function weakest(before: FolderCoverage, page: FolderCoverage): FolderCoverage {
  return weakness(before) > weakness(page) ? before : page;
}

function fromPage(page: FolderPage, o: ListingOptions, before?: Page): ListingState {
  if (page.status !== 'PRESENT') {
    const phase =
      page.status === 'ABSENT_PROVEN'
        ? 'absent'
        : page.status === 'INVALID'
          ? 'invalid'
          : 'unknown';
    return { phase, reason: page.reason };
  }
  return {
    phase: 'page',
    folder: page.folder,
    rows: before ? [...before.rows, ...page.rows] : page.rows,
    ...(o.kinds ? { kinds: o.kinds } : {}),
    hidden: (before?.hidden ?? 0) + page.skipped.hidden,
    filtered: (before?.filtered ?? 0) + page.skipped.filtered,
    coverage: before ? weakest(before.coverage, page.coverage) : page.coverage,
    ...(page.next ? { next: page.next } : {}),
    more: { status: 'idle' },
    flagPages: withFlagPage(before?.flagPages, scopeOf(page.basis, o.lens), page.rows.length),
  };
}

const opts = (o: ListingOptions, signal: AbortSignal, cursor?: FolderCursor) => ({
  ...(o.lens ? { lens: o.lens } : {}),
  ...(o.kinds ? { kinds: o.kinds } : {}),
  ...(cursor ? { cursor } : {}),
  withSize: true,
  signal,
});

/** The first page of `folder`. Resolves undefined when `signal` aborted (nothing to show). */
export async function startListing(
  reads: FolderReads,
  efs: Efs,
  folder: ParentRef,
  o: ListingOptions,
  signal: AbortSignal,
): Promise<ListingState | undefined> {
  const page = await reads.listFolder(efs, folder, opts(o, signal));
  if (signal.aborted) return undefined;
  if (folder.kind === 'path' && page.status === 'ABSENT_PROVEN') return unregisteredPath(folder);
  return fromPage(page, o);
}

/** A shared path not registered on chain: proven empty for everyone, and open to a first write. */
export function unregisteredPath(path: Extract<ParentRef, { kind: 'path' }>): Page {
  return {
    phase: 'page',
    folder: path,
    rows: [],
    hidden: 0,
    filtered: 0,
    coverage: { state: 'COMPLETE' },
    more: { status: 'idle' },
    unregistered: true,
  };
}

/**
 * "Keep looking": the next page appended to `state`. A stale cursor lists again from the start
 * (rows replaced, never mixed across bases); another failure keeps the rows and reports it.
 */
export async function continueListing(
  reads: FolderReads,
  efs: Efs,
  state: Page,
  o: ListingOptions,
  signal: AbortSignal,
): Promise<ListingState | undefined> {
  if (!state.next) return state;
  const page = await reads.listFolder(efs, state.folder, opts(o, signal, state.next));
  if (signal.aborted) return undefined;
  if (page.status === 'PRESENT') return fromPage(page, o, state);
  if (page.status === 'UNKNOWN' && page.reason.retry === 'after-replan') {
    return startListing(reads, efs, state.folder, o, signal);
  }
  return { ...state, more: { status: 'failed', reason: page.reason } };
}

/**
 * The line a listing shows about what it knows, or undefined when the rows speak for themselves.
 * The ids are en.json messages; `count` is the number of rows read so far.
 */
export type ListingNotice =
  | { readonly id: 'files.list.empty' }
  | { readonly id: 'files.home.empty' }
  | { readonly id: 'files.path.empty' }
  | { readonly id: 'files.path.new' }
  | { readonly id: 'files.list.nothingShown' }
  | { readonly id: 'files.list.noneFound' }
  | { readonly id: 'files.list.partialEmpty'; readonly count: number }
  | { readonly id: 'files.list.indexPartial' }
  | { readonly id: 'files.list.coverageUnknown' };

/**
 * What the place's Folders group (subfolders.ts) knows, beside the listing: still reading, no
 * group shown, folders shown, or couldn't be read (its own line says so).
 */
export type FoldersShown = 'pending' | 'none' | 'some' | 'unknown';

/** The listing's line, once the Folders group beside it is taken into account. */
export type ListingLine = ListingNotice | { readonly id: 'files.list.noFiles' };

/**
 * The empty line beside the Folders group (PM 2026-12-14): a place with no files but folders
 * shown says there are no files, never "This folder is empty." above its folders. Empty is said
 * only once the group is known to show nothing; while it is still reading, nothing is said, so the
 * line never changes from one wording to the other. A group that couldn't be read may hold
 * folders: no files is all that is known.
 */
export function withFolders(
  line: ListingNotice | undefined,
  folders: FoldersShown,
): ListingLine | undefined {
  if (line?.id !== 'files.list.empty' && line?.id !== 'files.path.empty') return line;
  if (folders === 'pending') return undefined;
  return folders === 'none' ? line : { id: 'files.list.noFiles' };
}

export function listingNotice(state: ListingState): ListingNotice | undefined {
  if (state.phase !== 'page') return undefined;
  if (state.unregistered && state.rows.length === 0) return { id: 'files.path.new' };
  const { coverage, rows } = state;
  if (coverage.state === 'UNKNOWN') return { id: 'files.list.coverageUnknown' };
  if (coverage.state === 'PARTIAL' && coverage.why === 'INDEX_PARTIAL') {
    return { id: 'files.list.indexPartial' };
  }
  if (rows.length > 0) return undefined;
  if (coverage.state === 'COMPLETE') {
    // Empty only when nothing was left out: a filter or a block hid what's there.
    // An address with nothing of its own (in this Lens) says so as an address, never "folder".
    if (state.filtered + state.hidden !== 0) return { id: 'files.list.nothingShown' };
    if (state.folder.kind === 'home') return { id: 'files.home.empty' };
    // A shared path: what's named here in your view (others may have named more).
    return state.folder.kind === 'path' ? { id: 'files.path.empty' } : { id: 'files.list.empty' };
  }
  // PARTIAL with no rows: more to read, or a resumed listing that ended without proving the whole.
  return state.next
    ? { id: 'files.list.partialEmpty', count: rows.length + state.hidden + state.filtered }
    : { id: 'files.list.noneFound' };
}
