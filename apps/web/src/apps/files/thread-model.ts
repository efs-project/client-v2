// A poll's comment thread as plain states (thread-source.ts says what a thread is). Pure apart from
// the injected source, so every rule is unit-tested on the source's own shapes.
//
// The rules (PM 2026-12-10, comments as scaffolding):
// - Newest first, in the order the read returns (the chain's admission order): never a time.
// - Read in pages: an explicit More while there is a `next`, and an explicit partial state
//   ("Showing N so far"). "No comments yet" only for a COMPLETE read with no rows; anything else
//   that isn't known says so. UNKNOWN says it couldn't be read (with Try again), never "none".
// - A failed More keeps the rows shown and says so; a cursor gone stale reads from the start.
// - Rows are (author, text record) pairs: the same text by two authors is two comments.
// - A text whose authors weren't all read (authors PARTIAL) says so once, under its last row, with
//   "Show more": textAuthorsAt from the row's authorsNext adds the further authors as rows of that
//   text, keyed (id, author); a further authorsNext keeps the button, a failure says so.
// - Everyone's comments are shown by default (James's rules review). Where the poll's gate is
//   VERIFIED_HUMANS, verified authors carry a small "Verified" mark and a switch ("Verified humans
//   only", off by default) lists theirs only; elsewhere (a local chain's TEST gate) no marks and
//   no switch.

import type { Efs, Lens } from '@efs/sdk';
import type { LookupCursor, TextRow, TextsPage, TopicCursor } from '@efs/sdk/tags';
import { withEveryone } from '../../session/lens-everyone.ts';
import type { ThreadReason, ThreadSource } from './thread-source.ts';

export type ThreadState =
  | { readonly phase: 'loading' }
  | { readonly phase: 'unknown'; readonly reason: ThreadReason }
  | {
      readonly phase: 'page';
      readonly rows: readonly TextRow[];
      readonly next?: TopicCursor;
      /** COMPLETE only when the first page alone read the whole thread and the index vouched. */
      readonly coverage: 'COMPLETE' | 'PARTIAL';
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

/** The first page. Resolves undefined when `signal` aborted. Throws as the source does. */
export async function startThread(
  source: ThreadSource,
  efs: Efs,
  q: ThreadQuery,
  signal: AbortSignal,
): Promise<ThreadState | undefined> {
  const page = await source.textsAt(efs, q.words, opts(q, signal));
  if (signal.aborted) return undefined;
  if (page.status !== 'PRESENT') return { phase: 'unknown', reason: page.reason };
  const next = nextOf(page);
  return {
    phase: 'page',
    rows: page.rows,
    ...(next ? { next } : {}),
    // A first page with more to come is never the whole thread, whatever it says; nor is one
    // with a text whose authors weren't all read.
    coverage: next || !page.finished || anyAuthorsPartial(page.rows) ? 'PARTIAL' : page.coverage,
    more: { status: 'idle' },
  };
}

type Present = Extract<TextsPage, { status: 'PRESENT' }>;

/** Where More reads from: offered only while the chain hasn't said the listing ended. */
function nextOf(page: Present): TopicCursor | undefined {
  return page.finished ? undefined : page.next;
}

/** A row whose text's authors weren't all read leaves the page's count unconfirmed. */
const anyAuthorsPartial = (rows: readonly TextRow[]): boolean =>
  rows.some((row) => row.authors === 'PARTIAL');

/**
 * "More": the next page appended (older comments, below). A failure keeps the rows and says why;
 * a stale cursor (retry after-replan) reads from the start, replacing the rows.
 */
export async function continueThread(
  source: ThreadSource,
  efs: Efs,
  state: Page,
  q: ThreadQuery,
  signal: AbortSignal,
): Promise<ThreadState | undefined> {
  if (!state.next) return state;
  const page = await source.textsAt(efs, q.words, opts(q, signal, state.next));
  if (signal.aborted) return undefined;
  if (page.status !== 'PRESENT') {
    if (page.reason.retry === 'after-replan') return startThread(source, efs, q, signal);
    return { ...state, more: { status: 'failed', reason: page.reason } };
  }
  const next = nextOf(page);
  return {
    phase: 'page',
    // Past the SDK's de-duplication memory (dedup BOUNDED) a text may come again: the on-screen
    // guard keeps it from being listed twice either way.
    rows: appendRows(state.rows, page.rows),
    ...(next ? { next } : {}),
    // A page reached from a cursor never proves the whole thread.
    coverage: 'PARTIAL',
    more: { status: 'idle' },
  };
}

/**
 * A row's key: its text record and its author. Two authors of one text share the id and entry, so
 * the id alone would merge them: the same text by two people is two rows, both shown. A row with
 * no author found (authors PARTIAL) keys on (id, unknown).
 */
export const rowKey = (row: Pick<TextRow, 'author' | 'id'>): string =>
  `${row.id.toLowerCase()}|${row.author?.toLowerCase() ?? '?'}`;

/**
 * The next page after the rows held. A row already held (the same text and author, if a page
 * boundary ever repeats one) isn't listed twice: it is the same row, and a repeated key would
 * break the list. Distinct authors of one text are distinct keys, so none is dropped.
 */
export function appendRows(held: readonly TextRow[], page: readonly TextRow[]): TextRow[] {
  const seen = new Set(held.map(rowKey));
  const out = [...held];
  for (const row of page) {
    const key = rowKey(row);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(row);
  }
  return out;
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
      readonly authors: readonly NonNullable<TextRow['author']>[];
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
  rows: readonly TextRow[],
  id: TextRow['id'],
  page: Extract<AuthorsPage, { status: 'ok' }>,
): TextRow[] {
  const same = (r: TextRow) => r.id.toLowerCase() === id.toLowerCase();
  const last = rows.findLastIndex(same);
  const template = rows[last];
  if (!template) return [...rows];
  const { authors: _a, authorsNext: _n, ...base } = template;
  const tail = page.next ? { authors: 'PARTIAL' as const, authorsNext: page.next } : {};
  const seen = new Set(rows.map(rowKey));
  const added: TextRow[] = [];
  for (const author of page.authors) {
    const r: TextRow = { ...base, author, ...tail };
    if (seen.has(rowKey(r))) continue;
    seen.add(rowKey(r));
    added.push(r);
  }
  const anyAuthor = added.length > 0 || rows.some((r) => same(r) && r.author !== undefined);
  const out: TextRow[] = [];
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
