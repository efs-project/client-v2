// A place's polls: which of its entries are polls, in what order, and what each one decides. One
// function, pollsAt, answers it for everything that asks (the Governance pane's list, whether that
// pane is shown, and the view a folder's link opens on), so where polls live is decided here only.
//
// The convention (a client convention, not a protocol rule; PM 2026-12-10): a poll is a file entry
// named `<something>.poll.json`. A few exact names are setting polls (SETTING_POLLS): the winner
// of one is one of the place's settings, the same way for each (the same file format, reader and
// Lens rule; a tie: the first tied choice). With no votes the front page is the first choice, and
// the look is nothing at all (James 2026-12-13: the folder keeps the app's look until someone
// votes). `view.poll.json` decides the folder's look (themes.md); `wiki.poll.json` its front page,
// the page the Wiki shows in place of the README; `featured.poll.json` the file listed first (with
// no votes, none).
// Every other is a plain poll: its question, choices, counts and vote, and it changes nothing.
// The place's Lens shows one entry per name, so two polls can never claim the same setting. The
// Governance pane is built around the list, never around "the poll".

import type { FileRef, FolderRow } from '@efs/sdk/files';
import type { MessageId } from '../../ui/i18n.ts';
import { VIEW_POLL } from './view-model.ts';

/** A poll file's name ends so; something must come before it. */
export const POLL_SUFFIX = '.poll.json';

/** The front-page poll: its winner (a revision of a Markdown file) is what the Wiki shows. */
export const WIKI_POLL = 'wiki.poll.json';

/**
 * The featured poll: its winner (a revision of one of the folder's files) puts that file first in
 * the folder's "As listed" order (featured.ts).
 */
export const FEATURED_POLL = 'featured.poll.json';

/**
 * What a setting poll's winner is: the folder's look (`theme`, its own key, never `efs/view`: a
 * look chooses colours, a View chooses data; planning Reviews/2026-12-12-voting-codex-reply.md),
 * its front page, or the file it lists first (`featured`).
 */
export type PollDecides = 'theme' | 'front-page' | 'featured';

/** One setting a poll can decide. A new one is a row here, and a consumer that reads its winner. */
export interface SettingPoll {
  readonly decides: PollDecides;
  /** The place's own file entry by exactly this name is the poll. */
  readonly name: string;
  /** What it sets, in a few words ("Sets the front page"): its Governance row. */
  readonly sets: MessageId;
  /** One plain sentence of what the winner does: the panel, under the question. */
  readonly does: MessageId;
  /** What a vote did, read back: the setting is now, or still, the leader. */
  readonly effect: { readonly now: MessageId; readonly still: MessageId };
  /**
   * Its one quiet line when it isn't shown in full: in the folder's own words ('folder', the
   * look's, as before), or naming its file as a plain poll's does ('named').
   */
  readonly notices: 'folder' | 'named';
  /**
   * The setting carries down a shared path: where no poll decides it at a place, the nearest
   * folder above with one does (James, 2026-12-08: nearest folder first for every setting that
   * inherits). The look does; the front page is the place's own.
   */
  readonly inherits?: true;
  /**
   * With no votes yet, the poll sets nothing: the place is as if it had no such poll, and a
   * setting that inherits is looked for further up (James 2026-12-13, the look: "If no theme is
   * voted then the folder defaults to the normal EFS user chosen theme"). Without it, the first
   * listed choice applies (the front page: a folder needs a page).
   */
  readonly unvotedSetsNothing?: true;
}

/**
 * Whether a poll deciding `decides` sets nothing for now: it is counted with no votes and its
 * setting waits for one (`unvotedSetsNothing`). A tie among voted choices still applies its first.
 */
export function setsNothingYet(
  decides: PollDecides | undefined,
  decidedBy: 'votes' | 'tie' | 'no-votes' | undefined,
): boolean {
  if (decides === undefined || decidedBy !== 'no-votes') return false;
  return SETTING_POLLS.some((s) => s.decides === decides && s.unvotedSetsNothing === true);
}

/** A plain poll's words: it sets nothing (it's a question), and its winner only leads. */
export const PLAIN_POLL = {
  sets: 'files.poll.sets.plain',
  does: 'files.poll.does.plain',
  effect: { now: 'files.poll.effect.plain.now', still: 'files.poll.effect.plain.still' },
} as const satisfies Pick<SettingPoll, 'sets' | 'does' | 'effect'>;

/** The setting polls, in the order Governance shows them (before the plain polls). */
export const SETTING_POLLS: readonly SettingPoll[] = [
  {
    decides: 'theme',
    name: VIEW_POLL,
    sets: 'files.poll.sets.look',
    does: 'files.poll.does.look',
    effect: { now: 'files.poll.effect.look.now', still: 'files.poll.effect.look.still' },
    notices: 'folder',
    inherits: true,
    unvotedSetsNothing: true,
  },
  {
    decides: 'front-page',
    name: WIKI_POLL,
    sets: 'files.poll.sets.frontPage',
    does: 'files.poll.does.frontPage',
    effect: { now: 'files.poll.effect.frontPage.now', still: 'files.poll.effect.frontPage.still' },
    notices: 'named',
  },
  {
    // The PM 2026-12-14: a setting poll like the other two (its vote takes their path). With no
    // votes it features nothing; a tie features its first tied choice.
    decides: 'featured',
    name: FEATURED_POLL,
    sets: 'files.poll.sets.featured',
    does: 'files.poll.does.featured',
    effect: { now: 'files.poll.effect.featured.now', still: 'files.poll.effect.featured.still' },
    notices: 'named',
    unvotedSetsNothing: true,
  },
];

/** A poll's words by what it decides (a plain poll's when undefined). */
export function pollWords(
  decides: PollDecides | undefined,
): Pick<SettingPoll, 'sets' | 'does' | 'effect'> {
  return decides === undefined ? PLAIN_POLL : settingPoll(decides);
}

/** A setting's row. */
export function settingPoll(decides: PollDecides): SettingPoll {
  const row = SETTING_POLLS.find((s) => s.decides === decides);
  if (!row) throw new Error(`no setting poll for ${decides}`);
  return row;
}

/**
 * A place's own file entry for a setting's poll (by its exact name), from the rows the listing
 * read in the place Lens: the one entry that may decide the setting there.
 */
export function settingRow(
  rows: readonly FolderRow[],
  decides: PollDecides,
): FolderRow | undefined {
  const name = settingPoll(decides).name;
  return rows.find((r) => r.kind === 'file' && r.target?.kind === 'file' && r.name === name);
}

/** One poll at a place: its entry, and what its winner decides, if anything. */
export interface PlacePoll {
  /** The entry's name at the place ("view.poll.json", "lunch.poll.json"). */
  readonly name: string;
  /** Whose entry the place shows at that name: the poll's asker. */
  readonly author: FolderRow['author'];
  readonly file: FileRef;
  /** Set for a setting poll only (SETTING_POLLS): the setting its winner is. */
  readonly decides?: PollDecides;
}

/** A plain poll's name as shown: its file name without `.poll.json` ("lunch"). */
export function pollStem(name: string): string {
  return name.endsWith(POLL_SUFFIX) ? name.slice(0, -POLL_SUFFIX.length) : name;
}

/**
 * The polls at a place, in the order shown: the setting polls first (in SETTING_POLLS' order),
 * then the plain polls by name (code point order, the same in every language). Empty: the place
 * has no poll (Governance stays hidden).
 *
 * `rows`: the place's own entries as the Files listing read them, in the place Lens (the read the
 * listing and the setting polls already use; nothing more is read here).
 */
export function pollsAt(rows: readonly FolderRow[]): readonly PlacePoll[] {
  // WHERE polls are looked for: the place's own entries. The PM may move them to a `governance/`
  // sub-folder later: then this line names that sub-folder's entries instead, and the filter,
  // order and every caller stay as they are. (Those entries aren't in the place's listing, so the
  // move also hands this function that sub-folder's listing, read in the same place Lens.)
  const listed = rows;
  const polls = listed.flatMap((r): PlacePoll[] => {
    if (
      r.kind !== 'file' ||
      r.target?.kind !== 'file' ||
      !r.name.endsWith(POLL_SUFFIX) ||
      r.name.length <= POLL_SUFFIX.length
    )
      return [];
    const setting = SETTING_POLLS.find((s) => s.name === r.name);
    return [
      {
        name: r.name,
        author: r.author,
        file: r.target,
        ...(setting ? { decides: setting.decides } : {}),
      },
    ];
  });
  // A setting poll ranks by its row in the table; every plain poll after them.
  const rank = (p: PlacePoll): number =>
    p.decides === undefined
      ? SETTING_POLLS.length
      : SETTING_POLLS.findIndex((s) => s.decides === p.decides);
  return polls.sort((a, b) =>
    rank(a) !== rank(b) ? rank(a) - rank(b) : a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
}
