// A poll's tally as the panel draws it (poll-choices.ts), free of Lit and of the SDK: one mark per
// vote, the leader's marks in the accent, the person's own mark ringed, the number and the percent
// in words beside it; past MARKS_UP_TO votes for any choice, every choice is a proportional bar.
// The counts and the winner are the SDK's (pollResult); nothing here recomputes who leads. The one
// rule shown in words (a tie goes to the earliest tied choice; no votes, the first choice) is the
// SDK's `decidedBy`, said in one line by tieLine.

import type { PollValue } from '@efs/sdk/integrations/biomapper';
import type { MessageId } from '../../ui/i18n.ts';
import { choiceTells, type Tell } from './poll-tell.ts';
import { type PollDecides, setsNothingYet } from './polls.ts';

/** Past this many votes for one choice, marks give way to bars for the whole poll. */
export const MARKS_UP_TO = 40;

/** One choice as the panel draws it. */
export interface TallyChoice {
  readonly index: number;
  readonly label: string;
  /** The revision the choice stands for, if it names one (its label links to it). */
  readonly target?: string;
  /** A /2 choice's exact value (the setting it stands for), as the SDK opened it. */
  readonly value?: PollValue;
  /**
   * What tells it apart from another choice with the same caption (poll-tell.ts): only for such a
   * choice, so a poll whose captions are distinct shows nothing more.
   */
  readonly tell?: Tell;
  readonly count: number;
  /** Rounded percent of all votes (0 with none). */
  readonly percent: number;
  /** The SDK's winner: exactly one choice, never two (a tie goes to the earliest). */
  readonly leading: boolean;
  /** The person's own vote is for this choice. */
  readonly yours: boolean;
  /**
   * Marks drawn since the counts last drawn for this poll (they grow in): the marks from `from`
   * on. Undefined when nothing new is drawn.
   */
  readonly grewFrom?: number;
}

export interface Tally {
  readonly choices: readonly TallyChoice[];
  readonly total: number;
  /** 'marks' while every choice has MARKS_UP_TO votes or fewer; else 'bars'. */
  readonly look: 'marks' | 'bars';
}

/** What a tally is made from: the SDK's poll choices, counts, winner, and the person's vote. */
export interface TallyInput {
  readonly choices: readonly {
    readonly label: string;
    readonly target?: string;
    readonly value?: PollValue;
  }[];
  readonly counts: readonly bigint[];
  readonly winner: number;
  readonly mine?: number;
  /** The counts last drawn for the same poll, if any: what grew since. */
  readonly before?: readonly number[];
}

export function tallyOf(input: TallyInput): Tally {
  const counts = input.choices.map((_, i) => Number(input.counts[i] ?? 0n));
  const total = counts.reduce((a, b) => a + b, 0);
  const tells = choiceTells(input.choices);
  const choices = input.choices.map((c, i): TallyChoice => {
    const count = counts[i] ?? 0;
    const was = input.before?.[i];
    const tell = tells[i];
    return {
      index: i,
      label: c.label,
      ...(c.target !== undefined ? { target: c.target } : {}),
      ...(c.value !== undefined ? { value: c.value } : {}),
      ...(tell ? { tell } : {}),
      count,
      percent: total > 0 ? Math.round((100 * count) / total) : 0,
      leading: i === input.winner,
      yours: i === input.mine,
      ...(was !== undefined && count > was ? { grewFrom: was } : {}),
    };
  });
  return { choices, total, look: counts.some((n) => n > MARKS_UP_TO) ? 'bars' : 'marks' };
}

/**
 * The one line that says why the leader leads when votes don't decide it alone: a tie (the
 * earliest tied choice) or no votes (the first choice). A setting poll's leader applies; a plain
 * poll's only leads. Nothing when the most votes decide it: "Leading" says so. A look poll with no
 * votes applies nothing (polls.ts setsNothingYet): the folder keeps the app's look, said so.
 */
export function tieLine(
  decidedBy: 'votes' | 'tie' | 'no-votes',
  label: string,
  decides: PollDecides | undefined,
): { readonly id: MessageId; readonly values: { readonly label: string } } | undefined {
  if (decidedBy === 'votes') return undefined;
  if (setsNothingYet(decides, decidedBy))
    return { id: 'files.poll.noVotes.look', values: { label } };
  const setting = decides !== undefined;
  const id: MessageId =
    decidedBy === 'tie'
      ? setting
        ? 'files.poll.tied.applies'
        : 'files.poll.tied.leads'
      : setting
        ? 'files.poll.noVotes.applies'
        : 'files.poll.noVotes.leads';
  return { id, values: { label } };
}

/**
 * What a vote did, said after it is counted and read back: the leader now, by whether it changed
 * (`before`: the leader when the vote was sent). A setting poll names its setting ("The front page
 * is now …"); a plain poll says who leads.
 */
export function effectLine(
  effect: { readonly now: MessageId; readonly still: MessageId },
  before: number,
  after: { readonly index: number; readonly label: string },
): { readonly id: MessageId; readonly values: { readonly label: string } } {
  return { id: before === after.index ? effect.still : effect.now, values: { label: after.label } };
}
