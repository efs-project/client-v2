// How a paged read under a Lens goes on (pack note items 3 and 4). A cursor is the SDK's, held
// only in memory for the read that made it: never stored, never put in a link.

import type { EveryoneUnfinished, Reason } from '@efs/sdk';

/**
 * Whether a page's refusal means "read again from the start, with no cursor": the cursor was
 * refused (CURSOR_REFUSED: another read's, another client's, or one from before a reload), the
 * basis it was pinned to is gone (BASIS_STALE), or the SDK asks for a fresh plan (after-replan).
 */
export function readsAgain(reason: { readonly code: string; readonly retry?: string }): boolean {
  return (
    reason.code === 'CURSOR_REFUSED' ||
    reason.code === 'BASIS_STALE' ||
    reason.retry === 'after-replan'
  );
}

/**
 * Where an everyone-tier read that ran out of its budget before finding a row reads on from
 * (UNKNOWN UNFINISHED with `next`): not a failure, just not there yet. Undefined for any other
 * reason.
 */
export function unfinishedNext<C>(
  reason: Reason | EveryoneUnfinished<C> | { readonly code: string },
): C | undefined {
  return reason.code === 'UNFINISHED' && 'next' in reason ? (reason.next as C) : undefined;
}
