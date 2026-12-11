// A place's polls: which of its entries are polls, in what order, and what each one decides. One
// function, pollsAt, answers it for everything that asks (the Governance pane's list, whether that
// pane is shown, and the view a folder's link opens on), so where polls live is decided here only.
//
// Today a place has at most one poll: its view poll (VIEW_POLL, poll-model.ts), whose winner is the
// folder's look (themes.md). The Governance pane is built around the list, never around "the poll".

import type { FileRef, FolderRow } from '@efs/sdk/files';
import { pollRow } from './poll-model.ts';

/** What a poll's winner changes: the folder's look (its view poll), or nothing (a plain poll). */
export type PollDecides = 'look';

/** One poll at a place: its entry, and what its winner decides, if anything. */
export interface PlacePoll {
  /** The entry's name at the place ("view.poll.json"). */
  readonly name: string;
  /** Whose entry the place shows at that name: the poll's asker. */
  readonly author: FolderRow['author'];
  readonly file: FileRef;
  /** Set for the view poll only: its winner is the folder's look. */
  readonly decides?: PollDecides;
}

/**
 * The polls at a place, from its own entries as the Files listing read them (the place Lens), in
 * the order shown: the view poll first. Empty: the place has no poll (Governance stays hidden).
 */
export function pollsAt(rows: readonly FolderRow[]): readonly PlacePoll[] {
  const view = pollRow(rows);
  if (view?.target?.kind !== 'file') return [];
  return [{ name: view.name, author: view.author, file: view.target, decides: 'look' }];
}
