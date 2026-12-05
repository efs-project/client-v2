// "Earlier revisions" in the Preview: the revision shown, then the one it was edited from, and so on
// (the SDK's revisionHistory), read only when the person opens the section.
//
// - One parent chain, the one the shown revision names: other people's versions are in Versions.
// - The first page starts at the shown revision, which is left out of the rows; a later page
//   starts at the page's `next`, an older revision not yet listed.
// - Nobody is named: a revision record doesn't say who saved it.

import type { Reason } from '@efs/sdk';
import type { HistoryCoverage, OpenedFile, RevisionHistory, RevisionRef } from '@efs/sdk/files';
import type { MessageId } from '../../ui/i18n.ts';

export type HistoryState =
  | { readonly phase: 'closed' }
  | { readonly phase: 'loading' }
  /** The shown revision's history couldn't be read: try again. */
  | { readonly phase: 'unknown'; readonly reason?: Reason }
  | {
      readonly phase: 'read';
      /** Older than the shown revision, newest first. */
      readonly rows: readonly OpenedFile[];
      readonly coverage: HistoryCoverage;
      readonly next?: RevisionRef;
      /** Load older failed; what was read stays. */
      readonly more?: 'failed';
    };

/** The first page, from the shown revision (left out of the rows). */
export function firstPage(result: RevisionHistory): HistoryState {
  if (result.status !== 'PRESENT')
    return { phase: 'unknown', ...(result.reason ? { reason: result.reason } : {}) };
  return {
    phase: 'read',
    rows: result.revisions.slice(1),
    coverage: result.coverage,
    ...(result.next ? { next: result.next } : {}),
  };
}

/** Load older: the page from `before.next`, appended; a failed read keeps what was read. */
export function morePage(
  before: Extract<HistoryState, { phase: 'read' }>,
  result: RevisionHistory,
): HistoryState {
  if (result.status !== 'PRESENT') return { ...before, more: 'failed' };
  const { more: _, next: __, ...rest } = before;
  return {
    ...rest,
    rows: [...before.rows, ...result.revisions],
    coverage: result.coverage,
    ...(result.next ? { next: result.next } : {}),
  };
}

/** The line under the rows: the start of the chain, or why older revisions aren't listed. */
export function historyEnd(s: Extract<HistoryState, { phase: 'read' }>): MessageId | undefined {
  if (s.coverage.state === 'COMPLETE')
    return s.rows.length === 0 ? 'files.history.first' : 'files.history.end';
  return s.coverage.why === 'UNREADABLE' ? 'files.history.unreadable' : undefined;
}

export function historyBehind(s: HistoryState): boolean {
  return s.phase === 'unknown' && s.reason?.code === 'BEHIND';
}
