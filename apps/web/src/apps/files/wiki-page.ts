// The folder's wiki page, found whatever the Files pane lists (issue 119): its kind filter and
// how many of its pages are read change what it shows, never whether the folder has a page.
//
// - The rule is wikiRow's (folder-model.ts): wiki.md, else README.md, each exact, then in any case;
//   files only. Read in the place Lens, as the listing is, so the folder, the Lens, the read basis
//   and what is hidden are the listing's own.
// - The listing's rows answer when they can, with no read: an exact wiki.md on any page read, or
//   every page of a listing of every kind (or of files) read. Otherwise the place is read as Files
//   lists it with no filter (the very reads an unfiltered listing makes), page by page, from the
//   pages the listing already read when it has no filter, until it answers.
// - None only once a complete scan has read every page. Still reading, a page not read yet, or a
//   scan that can't vouch for the whole is not none: the Wiki never offers to write a page there,
//   and never drops a page it remembers as gone.
// - A place's answer stays while that place is read again (a filter changed, a save landed): no
//   flash. A front-page poll still decides over it (front-page.ts).

import type { Efs, Lens } from '@efs/sdk';
import type { FolderRow, ParentRef } from '@efs/sdk/files';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, state } from '../../state/signals.ts';
import {
  continueListing,
  type FolderReads,
  type ListingState,
  placeLens,
  startListing,
  WIKI_PAGE,
  wikiRow,
} from './folder-model.ts';
import { parentKey } from './navigation.ts';
import { readerOf } from './object-kind.ts';

type Page = Extract<ListingState, { phase: 'page' }>;

/** The folder's wiki page, as far as the reads so far say. */
export type WikiPage =
  /** Not answered yet: being read. */
  | { readonly status: 'reading' }
  | { readonly status: 'found'; readonly row: FolderRow }
  /** Every page read, from a complete scan: no wiki page here. */
  | { readonly status: 'none' }
  /** The reads couldn't answer (failed, or couldn't vouch for the whole): not known. */
  | { readonly status: 'unknown' };

const subjectOf = (row: FolderRow) =>
  row.target?.kind === 'file' ? row.target.subject.toLowerCase() : undefined;

const READING: WikiPage = { status: 'reading' };
const NONE: WikiPage = { status: 'none' };
const UNKNOWN: WikiPage = { status: 'unknown' };

/** What the listing's rows say alone, or undefined when they can't (a filter, a page not read). */
export function wikiFromListing(s: Page): WikiPage | undefined {
  if (s.kinds && !s.kinds.includes('file')) return undefined;
  const row = wikiRow(s.rows);
  // An exact wiki.md comes first whatever the later pages hold.
  if (row?.name === WIKI_PAGE) return { status: 'found', row };
  if (s.next) return undefined;
  if (row) return { status: 'found', row };
  return s.coverage.state === 'COMPLETE' ? NONE : UNKNOWN;
}

/**
 * The place's wiki page, read as Files lists it with no filter, in `lens`: from `from` (the
 * listing's own pages, when it has no filter) or from the start, page by page until it answers.
 * Undefined when `signal` aborted.
 */
export async function findWikiPage(
  reads: FolderReads,
  efs: Efs,
  folder: ParentRef,
  lens: Lens,
  signal: AbortSignal,
  from?: Page,
): Promise<WikiPage | undefined> {
  const o = { lens };
  let s: ListingState | undefined =
    from && !from.kinds
      ? { ...from, more: { status: 'idle' } }
      : await startListing(reads, efs, folder, o, signal);
  for (;;) {
    if (!s || signal.aborted) return undefined;
    if (s.phase !== 'page') return UNKNOWN;
    const said = wikiFromListing(s);
    if (said) return said;
    if (s.more.status === 'failed') return UNKNOWN;
    s = await continueListing(reads, efs, s, o, signal);
  }
}

const loadReads = async (): Promise<FolderReads> => {
  const { listFolder } = await import('@efs/sdk/files');
  return { listFolder };
};

export interface WikiPages {
  /** The wiki page at `place` (navigation.ts parentKey). Reactive: read inside a computed or effect. */
  wikiAt(place: string): WikiPage;
}

/** The wiki page of the listing's place: the service's answer, else what its rows say alone. */
export function wikiOf(pages: WikiPages | undefined, s: Page): WikiPage {
  return pages?.wikiAt(parentKey(s.folder)) ?? wikiFromListing(s) ?? READING;
}

/**
 * The wiki-page service for the File Browser: follows the folder on screen (`folderPage`), and
 * reads the place itself only while its listing can't answer.
 */
export function createWikiPages(o: {
  readonly host: AppHost;
  readonly folderPage: ReadonlySignal<Page | undefined>;
  readonly scope: OwnerScope;
  readonly reads?: () => Promise<FolderReads>;
}): WikiPages {
  const load = o.reads ?? loadReads;
  type Found = { readonly place: string; readonly reader: string; readonly wiki: WikiPage };
  const found = state<Found | undefined>(undefined);
  let shown: Found | undefined;
  /** The same answer again (the listing re-read, its rows new objects) changes nothing. */
  const same = (a: Found | undefined, b: Found) =>
    a?.place === b.place &&
    a.reader === b.reader &&
    a.wiki.status === b.wiki.status &&
    (a.wiki.status !== 'found' ||
      (b.wiki.status === 'found' &&
        a.wiki.row.name === b.wiki.row.name &&
        a.wiki.row.author === b.wiki.row.author &&
        subjectOf(a.wiki.row) === subjectOf(b.wiki.row)));
  const set = (f: Found) => {
    if (same(shown, f)) return;
    shown = f;
    queueMicrotask(() => found.set(f));
  };
  // Saves that have landed (as place-settings.ts): one may write, rename or remove the wiki page.
  const landed = computed(() =>
    o.host.saving.saves
      .get()
      .filter((p) => p.final || (p.total > 0 && p.committed === p.total))
      .map((p) => `${p.sequenceId}:${p.final ? 'f' : 'c'}`)
      .join(' '),
  );
  let walked: { readonly key: string; readonly efs: Efs } | undefined;
  let run: AbortController | undefined;
  const stop = () => {
    run?.abort();
    run = undefined;
    walked = undefined;
  };
  effect(o.scope, () => {
    const efs = verifiedEfs(o.host.reader.get());
    const s = o.folderPage.get();
    const reader = readerOf(o.host) ?? '';
    if (!efs || !s) {
      stop();
      return;
    }
    const place = parentKey(s.folder);
    const said = wikiFromListing(s);
    if (said) {
      stop();
      set({ place, reader, wiki: said });
      return;
    }
    const key = `${place}|${reader}|${landed.get()}`;
    if (walked?.key === key && walked.efs === efs) return;
    run?.abort();
    walked = { key, efs };
    const mine = new AbortController();
    run = mine;
    // Another place (or reader): not known yet. The same one read again: its answer stays.
    if (shown?.place !== place || shown.reader !== reader) set({ place, reader, wiki: READING });
    const lens = placeLens(efs, s.folder, readerOf(o.host));
    load()
      .then((reads) => findWikiPage(reads, efs, s.folder, lens, mine.signal, s))
      .then((wiki) => {
        if (wiki && !mine.signal.aborted) set({ place, reader, wiki });
      })
      .catch((error: unknown) => {
        if (mine.signal.aborted) return;
        console.error(error);
        set({ place, reader, wiki: UNKNOWN });
      });
  });
  o.scope.signal.addEventListener('abort', () => run?.abort());
  return {
    wikiAt(place) {
      // What the listing on screen says alone, at once; else the last answer for the place.
      const s = o.folderPage.get();
      const said = s && parentKey(s.folder) === place ? wikiFromListing(s) : undefined;
      if (said) return said;
      const f = found.get();
      return f?.place === place && f.reader === (readerOf(o.host) ?? '') ? f.wiki : READING;
    },
  };
}
