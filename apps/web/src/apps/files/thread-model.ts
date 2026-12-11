// A poll's comment thread as plain states (thread-source.ts says what a thread is). Pure apart from
// the injected source, so every rule is unit-tested on the source's own shapes.
//
// The rules (PM 2026-12-10, comments as scaffolding):
// - One ordered thread (pack note item 2): read in the reader's Lens with EVERYONE last, so the
//   listed authors' texts come first (the lens tier, read to its end before anything shows), then
//   everyone else's (the everyone tier, each row `fromEveryone`). Rows from both are shown newest
//   first by `entry` (one chain-wide binding ordinal; order, never a time). While the everyone
//   tier is still being read, a row older than the last one it gave waits below its frontier: a
//   stranger's newer text may still come before it.
// - A stranger's yes to a text the lens tier showed has the same `entry`: it is folded into that
//   text's first lens row (`strangers`, behind its "from everyone" mark), not a row of its own.
// - Read in pages: an explicit More while there is a `next`, and an explicit partial state
//   ("Showing N so far"). "No comments yet" only for a COMPLETE read with no rows; anything else
//   that isn't known says so. UNKNOWN says it couldn't be read (with Try again), never "none".
// - A failed More keeps the rows shown and says so; a cursor refused or gone stale reads from the
//   start (read-again.ts), once: a second refusal in a row says it couldn't be read. A cursor
//   lives only in this state: never stored, never in a link.
// - Paged, never endless: one load or press reads at most READ_ON_PAGES pages, then stops with
//   Keep looking (`next` kept); a page that hands back the cursor it was read from fails.
// - Rows are (author, text record) pairs: the same text by two listed authors is two comments.
// - A text whose authors weren't all read (authors PARTIAL) says so once, under its last row, with
//   "Show more": textAuthorsAt from the row's authorsNext adds the further authors as rows of that
//   text, keyed (id, author); a further authorsNext keeps the button, a failure says so.
// - Everyone's comments are shown by default (James's rules review). Where the poll's gate is
//   VERIFIED_HUMANS, verified authors carry a small "Verified" mark and a switch ("Verified humans
//   only", off by default) lists theirs only; elsewhere (a local chain's TEST gate) no marks and
//   no switch.

import type { Efs, Lens } from '@efs/sdk';
import type { LookupCursor, TextRow, TopicCursor } from '@efs/sdk/tags';
import { withEveryone } from '../../session/lens-everyone.ts';
import {
  NO_PROGRESS,
  READ_ON_PAGES,
  readsAgain,
  sameCursor,
  unfinishedNext,
} from './read-again.ts';
import type { ThreadReason, ThreadSource } from './thread-source.ts';

type Author = NonNullable<TextRow['author']>;

/**
 * A thread row: the SDK's row, and for a lens row the authors outside the Lens who said yes to
 * the same text (folded in from the everyone tier, in the order read).
 */
export interface ThreadRow extends TextRow {
  readonly strangers?: readonly Author[];
}

export type ThreadState =
  | { readonly phase: 'loading' }
  | { readonly phase: 'unknown'; readonly reason: ThreadReason }
  | {
      readonly phase: 'page';
      /** Every row read, newest first by entry (listedRows: those shown now). */
      readonly rows: readonly ThreadRow[];
      readonly next?: TopicCursor;
      /**
       * While the everyone tier is still being read: the entry of the last row it gave. A row
       * older than it waits (listedRows), since a stranger's newer text may still come first.
       */
      readonly frontier?: bigint;
      /** COMPLETE only when the first page alone read the whole thread and the index vouched. */
      readonly coverage: 'COMPLETE' | 'PARTIAL';
      /**
       * The last load or press spent its page budget (READ_ON_PAGES) before anything new to show:
       * its button says Keep looking, not More.
       */
      readonly unchecked?: true;
      readonly more:
        | { readonly status: 'idle' }
        | { readonly status: 'loading' }
        | { readonly status: 'failed'; readonly reason: ThreadReason };
    };

type Page = Extract<ThreadState, { phase: 'page' }>;

/** What a page read needs: the topic, the Lens it is read in, and its size. */
export interface ThreadQuery {
  readonly words: readonly string[];
  readonly lens: Lens;
  /** Texts a page (not rows; the SDK caps it). Undefined: the SDK's own default (20). */
  readonly limit?: number;
}

// S2: `view` is gone (MISUSE); the Lens decides. EVERYONE last, always: the reader's authors' texts,
// then everyone else's.
const opts = (q: ThreadQuery, signal: AbortSignal, cursor?: TopicCursor) => ({
  lens: withEveryone(q.lens),
  ...(cursor ? { cursor } : {}),
  ...(q.limit !== undefined ? { limit: q.limit } : {}),
  signal,
});

/** One read on, as far as the thread can show something new: see readOn. */
type ReadOn =
  | {
      readonly status: 'ok';
      readonly rows: readonly TextRow[];
      readonly next?: TopicCursor;
      readonly frontier?: bigint;
      readonly coverage: 'COMPLETE' | 'PARTIAL';
      /** The page budget ran out before a page gave something to show (Keep looking). */
      readonly unchecked?: true;
    }
  | { readonly status: 'failed'; readonly reason: ThreadReason };

/**
 * The coverage of a listing's last page. WORKAROUND, the client deciding coverage (rule 4), kept in
 * this one place: sdk-v2 issue "coverage is never COMPLETE across a cursor chain" (sent to the SDK
 * dev 2026-12-11). textsAt (topicItems' rule, read.js) says COMPLETE only for one call from the
 * origin, so a page read from a cursor is always PARTIAL, and under EVERYONE the everyone tier is
 * always read from one (the lens tier's last `next`). Until the SDK reports COMPLETE for a chain
 * that reached its end, the end of a listing reached from a cursor counts as COMPLETE (pack note
 * item 4: finished means no `next` after the everyone tier). A page read with no cursor keeps the
 * SDK's own answer (PARTIAL: INDEX_PARTIAL, or an author list cut). Delete this when the SDK
 * carries coverage across the chain: use `page.coverage`.
 */
export function endCoverage(
  page: { readonly coverage: 'COMPLETE' | 'PARTIAL' },
  fromCursor: boolean,
): 'COMPLETE' | 'PARTIAL' {
  return fromCursor ? 'COMPLETE' : page.coverage;
}

/**
 * Reads on from `cursor` (the start when undefined) until there is something to show: the lens
 * tier to its end, then everyone-tier pages until one gives a row, or the listing's end. An
 * everyone-tier page that ran out of its budget before a row (UNKNOWN UNFINISHED) or gave none
 * is read on from at once: neither is a failure, nor a place to stop. At most READ_ON_PAGES pages
 * a call: past them it stops with `next` kept (`unchecked`, Keep looking). A page whose `next` is
 * the cursor it was read from fails (NO_PROGRESS). Resolves undefined when `signal` aborted.
 * Throws as the source does.
 */
async function readOn(
  source: ThreadSource,
  efs: Efs,
  q: ThreadQuery,
  signal: AbortSignal,
  from?: TopicCursor,
): Promise<ReadOn | undefined> {
  const rows: TextRow[] = [];
  let cursor = from;
  for (let read = 0; read < READ_ON_PAGES; read++) {
    const page = await source.textsAt(efs, q.words, opts(q, signal, cursor));
    if (signal.aborted) return undefined;
    if (page.status !== 'PRESENT') {
      const onward = unfinishedNext<TopicCursor>(page.reason);
      if (onward === undefined) return { status: 'failed', reason: page.reason };
      if (sameCursor(onward, cursor)) return { status: 'failed', reason: NO_PROGRESS };
      cursor = onward;
      continue;
    }
    rows.push(...page.rows);
    // The listing is done when a page has no `next`.
    if (!page.next)
      return { status: 'ok', rows, coverage: endCoverage(page, cursor !== undefined) };
    if (sameCursor(page.next, cursor)) return { status: 'failed', reason: NO_PROGRESS };
    cursor = page.next;
    // The lens tier is read to its end before anything shows (its last page starts everyone's).
    if (page.tier === 'lens' || page.rows.length === 0) continue;
    const last = page.rows.at(-1);
    return {
      status: 'ok',
      rows,
      next: page.next,
      ...(last ? { frontier: last.entry } : {}),
      coverage: 'PARTIAL',
    };
  }
  // The budget is spent: what was read shows (lens-tier rows, if any), and Keep looking reads on
  // from where this stopped. No frontier of its own: the held one, if any, stays (continueThread).
  return {
    status: 'ok',
    rows,
    ...(cursor ? { next: cursor } : {}),
    coverage: 'PARTIAL',
    unchecked: true,
  };
}

/** The first page. Resolves undefined when `signal` aborted. Throws as the source does. */
export async function startThread(
  source: ThreadSource,
  efs: Efs,
  q: ThreadQuery,
  signal: AbortSignal,
): Promise<ThreadState | undefined> {
  const read = await readOn(source, efs, q, signal);
  if (!read) return undefined;
  if (read.status === 'failed') return { phase: 'unknown', reason: read.reason };
  return pageOf(mergeRows([], read.rows), read);
}

function pageOf(
  rows: readonly ThreadRow[],
  read: Extract<ReadOn, { status: 'ok' }>,
  held?: bigint,
): Page {
  const frontier = read.frontier ?? (read.unchecked ? held : undefined);
  return {
    phase: 'page',
    rows,
    ...(read.next ? { next: read.next } : {}),
    ...(read.next && frontier !== undefined ? { frontier } : {}),
    ...(read.unchecked && read.next ? { unchecked: true as const } : {}),
    // A read with more to come is never the whole thread, whatever it says; nor is one with a
    // text whose authors weren't all read.
    coverage: read.next || anyAuthorsPartial(rows) ? 'PARTIAL' : read.coverage,
    more: { status: 'idle' },
  };
}

/** A row whose text's authors weren't all read leaves the page's count unconfirmed. */
const anyAuthorsPartial = (rows: readonly TextRow[]): boolean =>
  rows.some((row) => row.authors === 'PARTIAL');

/**
 * "More" (or Keep looking): read on, the rows merged in (older comments, below). A failure keeps
 * the rows and says why; a cursor refused or gone stale reads from the start once, replacing the
 * rows (startThread never restarts: a second refusal in a row is UNKNOWN, with Try again).
 */
export async function continueThread(
  source: ThreadSource,
  efs: Efs,
  state: Page,
  q: ThreadQuery,
  signal: AbortSignal,
): Promise<ThreadState | undefined> {
  if (!state.next) return state;
  const read = await readOn(source, efs, q, signal, state.next);
  if (!read) return undefined;
  if (read.status === 'failed') {
    if (readsAgain(read.reason)) return startThread(source, efs, q, signal);
    return { ...state, more: { status: 'failed', reason: read.reason } };
  }
  // Past the SDK's de-duplication memory (dedup BOUNDED) a text may come again: mergeRows keeps
  // it from being listed twice either way.
  return pageOf(mergeRows(state.rows, read.rows), read, state.frontier);
}

/**
 * A row's key: its text record and its author. Two authors of one text share the id and entry, so
 * the id alone would merge them: the same text by two people is two rows, both shown. A row with
 * no author found (authors PARTIAL) keys on (id, unknown).
 */
export const rowKey = (row: Pick<TextRow, 'author' | 'id'>): string =>
  `${row.id.toLowerCase()}|${row.author?.toLowerCase() ?? '?'}`;

/**
 * The rows held with a read's rows merged in, newest first by entry (a stable sort: at one entry,
 * the lens tier's rows, then the order read).
 * - A row already held (the same text and author, if a read ever repeats one) isn't listed twice.
 * - A stranger's row (fromEveryone, with an author) for a text a lens row shows (the same entry)
 *   is folded into the first such lens row's `strangers`, once each.
 */
export function mergeRows(held: readonly ThreadRow[], read: readonly TextRow[]): ThreadRow[] {
  const out: ThreadRow[] = [...held];
  const seen = new Set(held.map(rowKey));
  const lensAt = new Map<bigint, number>();
  out.forEach((r, i) => {
    if (!r.fromEveryone && !lensAt.has(r.entry)) lensAt.set(r.entry, i);
  });
  for (const row of read) {
    const at = row.fromEveryone && row.author !== undefined ? lensAt.get(row.entry) : undefined;
    if (at !== undefined && row.author !== undefined) {
      const lens = out[at] as ThreadRow;
      const author = row.author.toLowerCase();
      const strangers = lens.strangers ?? [];
      if (!strangers.some((s) => s.toLowerCase() === author))
        out[at] = { ...lens, strangers: [...strangers, row.author] };
      continue;
    }
    const key = rowKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    if (!row.fromEveryone && !lensAt.has(row.entry)) lensAt.set(row.entry, out.length);
    out.push(row);
  }
  // Array.prototype.sort is stable: equal entries keep the order above.
  return out.sort((a, b) => (a.entry === b.entry ? 0 : a.entry > b.entry ? -1 : 1));
}

/**
 * The rows listed now: every row read, or, while the everyone tier is still being read, those
 * down to its frontier (an older row waits for More: a stranger's newer text may come first).
 */
export function listedRows(state: Page): readonly ThreadRow[] {
  const f = state.frontier;
  return f === undefined ? state.rows : state.rows.filter((r) => r.entry >= f);
}

/**
 * Whether a row counts as a verified human's: its author is, by the poll's marks. A row with no
 * author found (authors PARTIAL) never counts, so verified only hides it.
 */
export function verifiedRow(
  row: Pick<TextRow, 'author'>,
  verifiedAuthor: (author: NonNullable<TextRow['author']>) => boolean,
): boolean {
  return row.author !== undefined && verifiedAuthor(row.author);
}

/** Who the list shows: verified humans only, or everyone. */
export type ThreadFilter = 'verified' | 'everyone';

/**
 * The filter in effect: the person's choice (the switch), else everyone, on every gate (James's
 * rules review). Without marks (no VERIFIED_HUMANS source: a local chain) there is nothing to
 * filter by, so everyone whatever was chosen.
 */
export function filterInEffect(hasMarks: boolean, choice: ThreadFilter | undefined): ThreadFilter {
  if (!hasMarks) return 'everyone';
  return choice ?? 'everyone';
}

/**
 * The rows shown, in the read's order. Verified only: a row whose author's mark is "verified"
 * (an author not yet checked shows once it is). `hidden`: rows read but not shown.
 */
export function shownRows(
  rows: readonly TextRow[],
  filter: ThreadFilter,
  verified: (row: TextRow) => boolean,
): { readonly rows: readonly TextRow[]; readonly hidden: number } {
  if (filter === 'everyone') return { rows, hidden: 0 };
  const shown = rows.filter(verified);
  return { rows: shown, hidden: rows.length - shown.length };
}

/** The one line a thread shows about what it knows. Undefined while it is read. */
export type ThreadNotice =
  | { readonly id: 'files.thread.unknown' }
  | { readonly id: 'files.thread.empty' }
  | { readonly id: 'files.thread.partial'; readonly count: number }
  | { readonly id: 'files.thread.partialEnd'; readonly count: number }
  | { readonly id: 'files.thread.all'; readonly count: number };

/**
 * `shown`: how many rows the list shows now (after the filter). Empty only for COMPLETE with no
 * rows at all; a read with a `next` is "so far"; a read that ended without proving the whole
 * (PARTIAL, no `next`) says it may not be all.
 */
export function threadNotice(state: ThreadState, shown: number): ThreadNotice | undefined {
  if (state.phase === 'loading') return undefined;
  if (state.phase === 'unknown') return { id: 'files.thread.unknown' };
  if (state.next) return { id: 'files.thread.partial', count: shown };
  if (state.coverage !== 'COMPLETE') return { id: 'files.thread.partialEnd', count: shown };
  if (state.rows.length === 0) return { id: 'files.thread.empty' };
  return { id: 'files.thread.all', count: shown };
}

/**
 * The rows that carry the "posted by more people than shown" line: for each text whose authors
 * weren't all read (authors PARTIAL), its last row shown, so the line says it once per text.
 */
export function morePeopleRows(rows: readonly TextRow[]): ReadonlySet<string> {
  const last = new Map<string, string>();
  for (const row of rows)
    if (row.authors === 'PARTIAL') last.set(row.id.toLowerCase(), rowKey(row));
  return new Set(last.values());
}

/** "Show more" under a text posted by more people than shown: its read-on, per text. */
export type AuthorsMore =
  | { readonly status: 'loading' }
  | { readonly status: 'failed'; readonly reason: ThreadReason };

/** One read-on of a text's authors: who else says yes, and where to read on from, if anywhere. */
export type AuthorsPage =
  | {
      readonly status: 'ok';
      readonly authors: readonly Author[];
      readonly next?: LookupCursor;
    }
  | { readonly status: 'failed'; readonly reason: ThreadReason };

/**
 * Reads on a text's authors from its row's authorsNext (textAuthorsAt). Resolves undefined when
 * `signal` aborted, or for a row with nowhere to read on from. Throws as the source does.
 */
export async function readMoreAuthors(
  source: ThreadSource,
  efs: Efs,
  words: readonly string[],
  row: TextRow,
  signal: AbortSignal,
): Promise<AuthorsPage | undefined> {
  if (!row.authorsNext) return undefined;
  const page = await source.textAuthorsAt(efs, words, row.id, { cursor: row.authorsNext, signal });
  if (signal.aborted) return undefined;
  if (page.status === 'UNKNOWN' || page.status === 'INVALID')
    return { status: 'failed', reason: page.reason };
  // ABSENT_PROVEN never answers a text's authors; were it to, there is nobody more to show.
  if (page.status !== 'PRESENT') return { status: 'ok', authors: [] };
  return {
    status: 'ok',
    authors: page.rows,
    ...(!page.finished && page.next ? { next: page.next } : {}),
  };
}

/**
 * The rows with a text's further authors added: one row each, keyed (id, author), right after the
 * text's last row, never one already held. With a further `next` every row of the text keeps
 * authors PARTIAL and reads on from it (the button stays); without one the text's authors are all
 * read: PARTIAL goes, and a row with no author found gives way to the authors now read.
 */
export function addAuthors(
  rows: readonly ThreadRow[],
  id: TextRow['id'],
  page: Extract<AuthorsPage, { status: 'ok' }>,
): ThreadRow[] {
  const same = (r: TextRow) => r.id.toLowerCase() === id.toLowerCase();
  const last = rows.findLastIndex(same);
  const template = rows[last];
  if (!template) return [...rows];
  const { authors: _a, authorsNext: _n, strangers: _s, ...base } = template;
  const tail = page.next ? { authors: 'PARTIAL' as const, authorsNext: page.next } : {};
  const seen = new Set(rows.map(rowKey));
  const added: ThreadRow[] = [];
  for (const author of page.authors) {
    const r: ThreadRow = { ...base, author, ...tail };
    if (seen.has(rowKey(r))) continue;
    seen.add(rowKey(r));
    added.push(r);
  }
  const anyAuthor = added.length > 0 || rows.some((r) => same(r) && r.author !== undefined);
  const out: ThreadRow[] = [];
  rows.forEach((r, i) => {
    if (same(r)) {
      if (!(r.author === undefined && anyAuthor)) {
        const { authors: _x, authorsNext: _y, ...plain } = r;
        out.push({ ...plain, ...tail });
      }
    } else out.push(r);
    if (i === last) out.push(...added);
  });
  return out;
}

/** What the comment box says about the text typed so far, and whether it may go to review. */
export interface ComposerCheck {
  readonly bytes: number;
  readonly max: number;
  /** Why it can't go to review yet: nothing typed, or over the text Type's limit. */
  readonly problem?: 'empty' | 'tooLong';
}

export function composerCheck(
  text: string,
  rule: Pick<ThreadSource, 'TEXT_MAX_BYTES' | 'textBytes'>,
): ComposerCheck {
  const bytes = rule.textBytes(text);
  const max = rule.TEXT_MAX_BYTES;
  if (text.length === 0) return { bytes, max, problem: 'empty' };
  if (bytes > max) return { bytes, max, problem: 'tooLong' };
  return { bytes, max };
}
