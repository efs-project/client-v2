// A place's polls: which of its entries are polls, in what order, and what each one decides. One
// function, pollsAt, answers it for everything that asks (the Governance pane's list, whether that
// pane is shown, and the view a folder's link opens on), so where polls live is decided here only.
//
// The convention (a client convention, not a protocol rule; PM 2026-12-10): a poll is a file entry
// named `<something>.poll.json`. The one named exactly VIEW_POLL (`view.poll.json`) is the view
// poll: its winner is the folder's look (themes.md). Every other is a plain poll: its question,
// choices, counts and vote, and it changes nothing. The Governance pane is built around the list,
// never around "the poll".

import type { FileRef, FolderRow } from '@efs/sdk/files';
import { VIEW_POLL } from './view-model.ts';

/** A poll file's name ends so; something must come before it. */
export const POLL_SUFFIX = '.poll.json';

/** What a poll's winner changes: the folder's look (its view poll), or nothing (a plain poll). */
export type PollDecides = 'look';

/** One poll at a place: its entry, and what its winner decides, if anything. */
export interface PlacePoll {
  /** The entry's name at the place ("view.poll.json", "lunch.poll.json"). */
  readonly name: string;
  /** Whose entry the place shows at that name: the poll's asker. */
  readonly author: FolderRow['author'];
  readonly file: FileRef;
  /** Set for the view poll only: its winner is the folder's look. */
  readonly decides?: PollDecides;
}

/** A plain poll's name as shown: its file name without `.poll.json` ("lunch"). */
export function pollStem(name: string): string {
  return name.endsWith(POLL_SUFFIX) ? name.slice(0, -POLL_SUFFIX.length) : name;
}

/**
 * The polls at a place, in the order shown: the view poll first, then the others by name (code
 * point order, the same in every language). Empty: the place has no poll (Governance stays hidden).
 *
 * `rows`: the place's own entries as the Files listing read them, in the place Lens (the read the
 * listing and the view poll already use; nothing more is read here).
 */
export function pollsAt(rows: readonly FolderRow[]): readonly PlacePoll[] {
  // WHERE polls are looked for: the place's own entries. The PM may move them to a `governance/`
  // sub-folder later: then this line names that sub-folder's entries instead, and the filter,
  // order and every caller stay as they are. (Those entries aren't in the place's listing, so the
  // move also hands this function that sub-folder's listing, read in the same place Lens.)
  const listed = rows;
  const polls = listed.flatMap((r): PlacePoll[] =>
    r.kind === 'file' &&
    r.target?.kind === 'file' &&
    r.name.endsWith(POLL_SUFFIX) &&
    r.name.length > POLL_SUFFIX.length
      ? [
          {
            name: r.name,
            author: r.author,
            file: r.target,
            ...(r.name === VIEW_POLL ? { decides: 'look' as const } : {}),
          },
        ]
      : [],
  );
  return polls.sort((a, b) =>
    a.decides !== b.decides
      ? a.decides === 'look'
        ? -1
        : 1
      : a.name < b.name
        ? -1
        : a.name > b.name
          ? 1
          : 0,
  );
}
