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

/**
 * The most pages one automatic read-on (a list's first load, or one press of More or Keep
 * looking) reads before it stops and offers Keep looking with its `next` kept. Paged, not capped
 * (the SDK limits rule): each press reads this many more. Why 16: the longest seam the specs read
 * through (a lens tier's last page, then everyone's empty or UNFINISHED pages) is a few pages, and
 * 16 leaves room for a busier chain while a broken or hostile RPC can't spin a read forever.
 */
export const READ_ON_PAGES = 16;

/**
 * Whether a page's `next` is the cursor it was read from: the read made no progress (a broken or
 * hostile RPC), so reading on would repeat it forever. Compared by value: a cursor is plain data.
 */
export function sameCursor(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (a === undefined || b === undefined) return false;
  const text = (c: unknown) =>
    JSON.stringify(c, (_, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v));
  return text(a) === text(b);
}

/**
 * The reason a read that made no progress stops with: the client's own (shown as "couldn't be
 * read", with Try again), never the SDK's.
 */
export const NO_PROGRESS = {
  code: 'CLIENT_ERROR',
  retry: 'transient',
  detail: 'a page gave back the cursor it was read from',
} as const;
