// A folder's featured file (the featured poll, polls.ts FEATURED_POLL): the file its vote puts first
// in the folder's "As listed" order. Pure, so each rule is tested on its own (featured.test.ts);
// the one read it needs (which file a winning revision belongs to) is the listing's.
//
// - Only the setting as the place's settings read it (place-settings.ts): the place's own entry by
//   that exact name, in the place Lens (the reader, the owner, then the site's list; at a shared
//   path, the one author whose entry the place shows). A poll whose publisher is outside that view
//   is not found there and features nothing. Never the listing's rows, a parent's or a link's Lens.
// - Only a winner by votes. A tie is the SDK's first tied choice, as for every setting poll. No
//   votes, a winner that stands for no revision, a poll that failed or is still read: nothing, and
//   nothing is said.
// - By FILE (PM 2026-12-14): the winner is a revision; what is featured is the file that revision
//   belongs to, as its current row in the list, so a card with a newer version stays featured.
// - Only among the rows read so far: a listing with more pages puts the featured file first once
//   the page holding it is read; until then nothing moves (the same as the sorts, which sort the
//   rows read so far). A hidden or system file left out of the list is not brought back.
// - The person's own sort wins: the order changes in "As listed" only.
// - Never from "last seen": the place's settings are read on each visit and kept for none, so an
//   order shown from that cache claims no vote it has not read again (as the Wiki's front page).

import type { FolderRow } from '@efs/sdk/files';
import type { PlaceSetting } from './place-settings.ts';
import type { SortOrder } from './sort.ts';

/** The winning revision to feature, if the poll features one now. */
export function featuredRevision(setting: PlaceSetting | undefined): string | undefined {
  if (setting?.status !== 'poll') return undefined;
  const outcome = setting.outcome;
  if (outcome?.phase !== 'won' || outcome.winner.decidedBy === 'no-votes') return undefined;
  return outcome.winner.target.toLowerCase();
}

/**
 * Which file a revision belongs to: known from a listed row whose HEAD is that revision, else
 * from a read (`read`: the file subject; null when it is no file's revision, or couldn't be read;
 * undefined while unread).
 */
export function featuredFile(
  rows: readonly FolderRow[],
  revision: string,
  read: string | null | undefined,
): string | undefined {
  const byHead = rows.find(
    (r) => r.target?.kind === 'file' && r.head?.record.toLowerCase() === revision,
  );
  if (byHead?.target?.kind === 'file') return byHead.target.subject.toLowerCase();
  return read ? read.toLowerCase() : undefined;
}

/** The row showing `file` among `rows`: a file row, by its subject. */
export function featuredRow(
  rows: readonly FolderRow[],
  file: string | undefined,
): FolderRow | undefined {
  if (!file) return undefined;
  return rows.find(
    (r) =>
      r.kind === 'file' && r.target?.kind === 'file' && r.target.subject.toLowerCase() === file,
  );
}

/**
 * `rows` with `featured` first, in "As listed" only (any other order is the person's own, and
 * wins). The rest keep the SDK's order. A new array; `rows` is untouched.
 */
export function withFeaturedFirst(
  rows: readonly FolderRow[],
  featured: FolderRow | undefined,
  order: SortOrder,
): readonly FolderRow[] {
  if (order !== 'listed' || !featured || !rows.includes(featured)) return rows;
  return [featured, ...rows.filter((r) => r !== featured)];
}
