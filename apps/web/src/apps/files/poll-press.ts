// A Vote or Take-back press, judged against what the button was drawn for (Issue 206, Codex's
// design accepted by the PM): never against object identity, and never against the latest read
// alone. Free of Lit, like poll-model.ts.
//
// - The handler keeps what was rendered with it: the ballot, the deployment, the account, its vote
//   then (a known "none" too), the gate's label and, for a vote, the choice's effect.
// - A read that landed between the draw and the press carries the press through to planning on
//   the poll shown now only if all of those still agree, with the gate still letting the account
//   vote (a take-back needs no eligibility). Others changing the tally alone changes nothing here.
// - Anything else is said, and the person presses again: nothing is queued for later.

import type { GateLabel, OpenedPoll } from '@efs/sdk/integrations/biomapper';
import {
  type Ballot,
  ballotOf,
  type PollView,
  sameBallot,
  voterFor,
  voterOffer,
} from './poll-model.ts';

/** What a Vote or Take-back button was drawn for, kept by its handler. */
export interface Pressed {
  readonly choice: number | 'retract';
  readonly ballot: Ballot;
  /** The deployment the poll was read through (deploymentKey); undefined when none was known. */
  readonly deployment: string | undefined;
  /** The account the button was drawn for, lowercase. */
  readonly voter: string;
  /** That account's vote as drawn: its choice, or null for a known "no vote". */
  readonly previous: number | null;
  readonly gate: GateLabel['label'];
  /** A vote's choice as drawn (choiceEffect): its caption and what it stands for. */
  readonly effect: string | undefined;
}

/** A deployment by what names it: its chain, realm and ledger. */
export function deploymentKey(
  d: { readonly chainId: number; readonly realmId: string; readonly ledger: string } | undefined,
): string | undefined {
  return d ? `${d.chainId}:${d.realmId.toLowerCase()}:${d.ledger.toLowerCase()}` : undefined;
}

/** A choice's caption and what it stands for (its target or value), as one comparable string. */
export function choiceEffect(poll: Pick<OpenedPoll, 'poll'>, index: number): string | undefined {
  const c = poll.poll.choices[index];
  if (!c) return undefined;
  return JSON.stringify(c, (_, v: unknown) => (typeof v === 'bigint' ? `${v}n` : v));
}

/** What a button drawn now for `choice` keeps. */
export function pressedOn(o: {
  readonly poll: OpenedPoll;
  readonly choice: number | 'retract';
  readonly deployment: string | undefined;
  readonly voter: string;
  readonly previous: number | null;
}): Pressed {
  return {
    choice: o.choice,
    ballot: ballotOf(o.poll),
    deployment: o.deployment,
    voter: o.voter.toLowerCase(),
    previous: o.previous,
    gate: o.poll.gate.label,
    effect: o.choice === 'retract' ? undefined : choiceEffect(o.poll, o.choice),
  };
}

/**
 * Whether a press still stands on the poll shown now: `carry` (plan on the poll shown now),
 * `changed` (what was pressed on isn't what is shown: the ballot, deployment, account, its vote,
 * the gate or the choice), `refresh` (the shown read has no vote for this account: refresh first),
 * or `not-eligible` (a vote the gate no longer lets this account make). A take-back keeps its own
 * rule: it needs a vote to take back, never an eligibility.
 */
export function pressStands(
  pressed: Pressed,
  now: {
    readonly view: PollView;
    readonly voter: string | undefined;
    readonly deployment: string | undefined;
  },
): 'carry' | 'changed' | 'refresh' | 'not-eligible' {
  const { view } = now;
  if (view.phase !== 'shown') return 'changed';
  if (!sameBallot(pressed.ballot, ballotOf(view.poll))) return 'changed';
  if (pressed.deployment === undefined || pressed.deployment !== now.deployment) return 'changed';
  if (!now.voter || now.voter.toLowerCase() !== pressed.voter) return 'changed';
  if (view.poll.gate.label !== pressed.gate) return 'changed';
  if (pressed.choice !== 'retract') {
    const effect = choiceEffect(view.poll, pressed.choice);
    if (effect === undefined || effect !== pressed.effect) return 'changed';
  }
  const mine = voterFor(view.result, now.voter);
  if (!mine) return 'refresh';
  const previous = mine.vote.voted ? mine.vote.choice : null;
  if (previous !== pressed.previous) return 'changed';
  if (pressed.choice === 'retract') return previous === null ? 'changed' : 'carry';
  return voterOffer(view.poll.gate, mine.eligibility).vote ? 'carry' : 'not-eligible';
}

/** Whether a plan's "before" is the vote the press was drawn with (a known "none" too). */
export function planStands(
  pressed: Pick<Pressed, 'previous'>,
  previous: { readonly index: number } | null,
): boolean {
  return (previous?.index ?? null) === pressed.previous;
}
