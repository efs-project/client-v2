// A folder's front page (polls.ts WIKI_POLL, `wiki.poll.json`): what the Wiki pane shows in its
// wiki page's place. Pure, so each rule is tested on its own (front-page.test.ts).
//
// - Only the place's own entry named `wiki.poll.json`, as its listing shows it (the place Lens:
//   the reader, the owner, then the site's default list; never a Lens a link suggested), and only
//   its outcome for this place: never another author's entry, a parent's, or another place's.
// - Its winner (the SDK's: most votes; no votes or a tie, the first choice) is a revision of a
//   Markdown file, read and formatted through the wiki page's own path (VERIFIED text only, the EFS
//   Markdown subset, sanitised links).
// - A poll that is invalid, unreadable, or counted where this site has no reader shows the wiki page,
//   and says the front-page poll couldn't be read. So does a winning page that can't be shown (with
//   its label). Nothing else ever stands in as the winner.
// - A winner that stands for no page (a text-only choice, sdk-v2 fcf5779) has no effect: the
//   wiki page, with no line, as with no poll.
// - Plain view shows the wiki page.

import type { ShownListing } from './folder-model.ts';
import type { PlaceOutcome } from './governance.ts';
import type { Block } from './markdown.ts';
import type { PlaceSetting } from './place-settings.ts';
import type { PollWinner } from './poll-model.ts';

/** The winning page's read, for one target (its revision's record id). */
export type PageRead =
  | { readonly target: string; readonly phase: 'reading' }
  | {
      readonly target: string;
      readonly phase: 'shown';
      readonly blocks: readonly Block[];
      readonly truncated: boolean;
      /** Its text, for "last seen" (last-seen.ts). */
      readonly text?: string;
    }
  /** Read, but not shown: not present, not verified text, too large, or unreadable now. */
  | { readonly target: string; readonly phase: 'not-shown' };

export type FrontPage =
  /** No front-page poll at this place: the wiki page, with no line. */
  | { readonly show: 'readme'; readonly why?: undefined }
  /** Plain view on: the wiki page, and a line saying the voted page is off on this device. */
  | { readonly show: 'readme'; readonly why: 'plain' }
  /** The poll couldn't be read: the wiki page, and a line saying so. */
  | { readonly show: 'readme'; readonly why: 'poll-unreadable' }
  /** The poll chose a page that can't be shown: the wiki page, and a line naming the choice. */
  | { readonly show: 'readme'; readonly why: 'page-unreadable'; readonly winner: PollWinner }
  /** The poll, or the page it chose, is being read. */
  | { readonly show: 'waiting' }
  /**
   * The page the poll chose, in the wiki page's place. `stale`: the poll's last read failed for now,
   * so this is the winner the chain last told us (poll-model.ts keepsLastWinner), with Try again.
   */
  | {
      readonly show: 'page';
      readonly winner: PollWinner;
      readonly blocks: readonly Block[];
      readonly truncated: boolean;
      readonly stale?: { readonly retry: () => void };
    };

export interface FrontPageInput {
  /** The folder on screen (navigation.ts parentKey). */
  readonly place: string;
  /** Whether its own listing shows a front-page poll entry (polls.ts settingRow). */
  readonly poll: boolean;
  /** What the Governance pane's front-page poll decided, for the place it decided it in. */
  readonly outcome: PlaceOutcome | undefined;
  /** Plain view is on for this folder (the person's local setting). */
  readonly plain: boolean;
  /** The last read of a winning page. */
  readonly page: PageRead | undefined;
}

/**
 * A setting poll's winner for the folder on screen (the look's and the front page's): only the
 * outcome decided at this place, and only a winner (a stale one too: the last read, kept).
 */
export function placeWinner(o: PlaceOutcome | undefined, place: string): PollWinner | undefined {
  return o?.place === place && o.outcome.phase === 'won' ? o.outcome.winner : undefined;
}

/** The winner whose page must be read now, if any: none in Plain view, or without a poll here. */
export function pageToRead(i: Omit<FrontPageInput, 'page'>): PollWinner | undefined {
  if (!i.poll || i.plain) return undefined;
  return placeWinner(i.outcome, i.place);
}

/**
 * While the place waits (its poll, or a new winner's page, being read), the page it last showed
 * there stays, its line too (PM 2026-12-10: no flash to the wiki page or a spinner between winners).
 * `last` is what the same place showed before; anything but waiting replaces it.
 */
export function holdLastPage(next: FrontPage, last: FrontPage | undefined): FrontPage {
  return next.show === 'waiting' && last?.show === 'page' ? last : next;
}

/** What the Wiki shows in the wiki page's place, and why. */
export function frontPage(i: FrontPageInput): FrontPage {
  if (!i.poll) return { show: 'readme' };
  if (i.plain) return { show: 'readme', why: 'plain' };
  const outcome = i.outcome?.place === i.place ? i.outcome.outcome : undefined;
  if (!outcome) return { show: 'waiting' };
  if (outcome.phase === 'failed') return { show: 'readme', why: 'poll-unreadable' };
  // The winner stands for no page (a text-only choice): as with no poll, the wiki page, no line.
  // (A front page with no votes is its first choice: 'unvoted' is only the look's.)
  if (outcome.phase === 'no-change' || outcome.phase === 'unvoted') return { show: 'readme' };
  const winner = outcome.winner;
  // A read for an earlier winner is no read of this one.
  const page = i.page?.target === winner.target ? i.page : undefined;
  if (!page || page.phase === 'reading') return { show: 'waiting' };
  if (page.phase === 'not-shown') return { show: 'readme', why: 'page-unreadable', winner };
  const shown = { show: 'page', winner, blocks: page.blocks, truncated: page.truncated } as const;
  return outcome.stale ? { ...shown, stale: outcome.stale } : shown;
}

/**
 * Whether the Wiki says the place couldn't be read: only once its read has failed (an SDK answer
 * other than a page, or no answer at all). While it is still being read (`loading`, or nothing
 * yet) there is no line: a failure said a moment before the page arrives is false.
 */
export function placeUnread(shown: ShownListing | undefined): boolean {
  return shown !== undefined && shown.phase !== 'page' && shown.phase !== 'loading';
}

/**
 * Whether this visit's reads say a place has no page for its Wiki to show (outside Plain view): its
 * front-page poll sets nothing (no votes, or a tie that changes nothing), or no poll chooses one
 * and its wiki page isn't there (never written, or masked, hidden or removed since; `wikiListed`
 * false, from every page read: wiki-page.ts). A page remembered from before is then not shown
 * again. Still being read, or unknown (`wikiListed` undefined): not gone.
 */
export function pageGone(o: {
  readonly plain: boolean;
  readonly front: PlaceSetting | undefined;
  readonly wikiListed: boolean | undefined;
}): boolean {
  if (o.plain) return false;
  if (o.front?.status === 'poll')
    return o.front.outcome?.phase === 'no-change' || o.front.outcome?.phase === 'unvoted';
  return o.front?.status === 'none' && o.wikiListed === false;
}
