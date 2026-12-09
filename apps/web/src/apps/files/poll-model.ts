// A folder's view poll (contracts-v2 docs/BIOMAPPER-VOTE.md): one person, one vote with
// Humanode's Biomapper, through the SDK's integration (@efs/sdk/integrations/biomapper, loaded only
// when a folder has a poll). This file is the pane's logic, free of Lit: which entry is the poll,
// what the gate's label says, and what a vote's review and outcome say. The SDK alone decides the
// label (openPoll), the counts and the winner (pollResult); nothing here recomputes them.
//
// - The poll is the folder's own file entry named VIEW_POLL (view-model.ts), read in the folder's
//   Lens (the same place Lens as its README): whoever curates the folder's default view publishes it.
// - The winner (most votes; a tie goes to the earliest tied choice; no votes, the first choice) is
//   the folder's view settings file (efs-view/1): the Overview applies its theme (view-model.ts).

import type { FolderRow } from '@efs/sdk/files';
import type {
  GateLabel,
  OpenedPoll,
  PollOpenResult,
  PollResult,
  VotePlanResult,
  VoteSendResult,
} from '@efs/sdk/integrations/biomapper';
import type { MessageId } from '../../ui/i18n.ts';

import { VIEW_POLL } from './view-model.ts';

export type BiomapperModule = typeof import('@efs/sdk/integrations/biomapper');
export const loadBiomapper = (): Promise<BiomapperModule> =>
  import('@efs/sdk/integrations/biomapper');

/** The folder's poll entry: its own file named VIEW_POLL (exactly), if any. */
export function pollRow(rows: readonly FolderRow[]): FolderRow | undefined {
  return rows.find((r) => r.kind === 'file' && r.target?.kind === 'file' && r.name === VIEW_POLL);
}

export type PollView =
  | { readonly phase: 'none' }
  | { readonly phase: 'reading' }
  /** Opened and counted (the result may still be UNKNOWN: the counts couldn't be read). */
  | { readonly phase: 'shown'; readonly poll: OpenedPoll; readonly result: PollResult }
  /** The entry is there but isn't a poll the SDK counts. */
  | { readonly phase: 'invalid' }
  | { readonly phase: 'other-chain' }
  /** Not opened: absent, hidden, conflicting or unreadable now. */
  | { readonly phase: 'unavailable'; readonly status: string };

/** The view for an open's result (a PRESENT one still needs its count: see `shown`). */
export function viewOfOpen(
  open: PollOpenResult,
): Exclude<PollView, { phase: 'shown' }> | undefined {
  switch (open.status) {
    case 'PRESENT':
      return undefined;
    case 'INVALID':
      return { phase: 'invalid' };
    case 'OTHER_CHAIN':
      return { phase: 'other-chain' };
    default:
      return { phase: 'unavailable', status: open.status };
  }
}

/**
 * What the page says about the gate, by the SDK's label only (PM rules, 2026-12-08):
 * VERIFIED_HUMANS names Biomapper; TEST is marked wherever the result or a vote button is; CUSTOM
 * counts but claims nothing about who voted; UNKNOWN has no mark at all.
 */
export interface GateCopy {
  /** The short mark beside the result and on each vote button; none for UNKNOWN. */
  readonly mark?: MessageId;
  readonly line: MessageId;
  readonly variant: 'success' | 'warning' | 'neutral';
  /** A Biomapper poll counting a generation that has ended. */
  readonly oldGeneration: boolean;
  /** UNKNOWN only: the SDK's reason code for the read that failed. */
  readonly reason?: string;
}

export function gateCopy(label: GateLabel): GateCopy {
  switch (label.label) {
    case 'VERIFIED_HUMANS':
      return {
        mark: 'files.poll.mark.verified',
        line: 'files.poll.gate.verified',
        variant: 'success',
        oldGeneration: !label.currentGeneration,
      };
    case 'TEST':
      return {
        mark: 'files.poll.mark.test',
        line: 'files.poll.gate.test',
        variant: 'warning',
        oldGeneration: false,
      };
    case 'CUSTOM':
      return {
        mark: 'files.poll.mark.custom',
        line: 'files.poll.gate.custom',
        variant: 'neutral',
        oldGeneration: false,
      };
    case 'UNKNOWN':
      return {
        line: 'files.poll.gate.unknown',
        variant: 'neutral',
        oldGeneration: false,
        reason: label.reason.code,
      };
  }
}

/** Why the winner is the one shown. */
export function decidedCopy(decidedBy: 'votes' | 'tie' | 'no-votes'): MessageId {
  return decidedBy === 'votes'
    ? 'files.poll.decided.votes'
    : decidedBy === 'tie'
      ? 'files.poll.decided.tie'
      : 'files.poll.decided.none';
}

/**
 * Wei as a number of coins for display. A vote costs tens of HMND, far inside a double's exact
 * range; this is never used for anything but showing.
 */
export function coins(wei: bigint): number {
  const whole = wei / 10n ** 18n;
  const rest = wei % 10n ** 18n;
  return Number(whole) + Number(rest) / 1e18;
}

/**
 * A cost as shown in the review (`:number maximumSignificantDigits=4`): its first four digits,
 * however small, so a cost that isn't zero never reads as 0 (a local chain's fee is a few
 * hundred-thousandths of a coin; it read "Costs about 0, at most 0", PM 2026-12-08). "at most"
 * rounds up, so the bound shown is never below the real one; "about" rounds to nearest.
 */
export function shownCoins(wei: bigint, round: 'nearest' | 'up'): number {
  if (wei <= 0n) return 0;
  const scale = 10n ** BigInt(Math.max(wei.toString().length - 4, 0));
  let kept = wei / scale;
  const rest = wei % scale;
  if (round === 'up' ? rest > 0n : rest * 2n >= scale) kept += 1n;
  return coins(kept * scale);
}

/** What a planned vote's review says it does, from the SDK's review (never its English text). */
export type ReviewWhat =
  | { readonly id: 'files.poll.review.vote'; readonly values: { readonly label: string } }
  | {
      readonly id: 'files.poll.review.change';
      readonly values: { readonly from: string; readonly label: string };
    }
  | { readonly id: 'files.poll.review.retract'; readonly values: { readonly from: string } };

export function reviewWhat(
  plan: Extract<VotePlanResult, { status: 'PLANNED' }>,
): ReviewWhat | undefined {
  const { review, plan: p } = plan;
  if (p.action === 'retract')
    return review.previous
      ? { id: 'files.poll.review.retract', values: { from: review.previous.label } }
      : undefined;
  if (!review.choice) return undefined;
  return review.previous
    ? {
        id: 'files.poll.review.change',
        values: { from: review.previous.label, label: review.choice.label },
      }
    : { id: 'files.poll.review.vote', values: { label: review.choice.label } };
}

/**
 * After a send: what to say, whether to read the poll again, and whether voting stays locked until
 * the person checks again. A vote isn't journaled, so SUBMITTED and AMBIGUOUS never allow another
 * send until a fresh read of the account's vote (LIMITATIONS: sending the same vote twice reverts
 * the second, and its fee is spent).
 */
export interface SendOutcome {
  readonly message: MessageId;
  readonly variant: 'success' | 'warning' | 'danger' | 'neutral';
  readonly reread: boolean;
  readonly locked: boolean;
}

export function sendOutcome(r: VoteSendResult, action: 'vote' | 'retract'): SendOutcome {
  switch (r.status) {
    case 'COMMITTED':
      return {
        message: action === 'vote' ? 'files.poll.done.vote' : 'files.poll.done.retract',
        variant: 'success',
        reread: true,
        locked: false,
      };
    case 'REVERTED':
      return { message: 'files.poll.reverted', variant: 'danger', reread: true, locked: false };
    case 'SUBMITTED':
      return { message: 'files.poll.submitted', variant: 'warning', reread: false, locked: true };
    case 'NOT_SENT':
      return { message: 'files.poll.notSent', variant: 'neutral', reread: false, locked: false };
    case 'AMBIGUOUS':
      return { message: 'files.poll.ambiguous', variant: 'warning', reread: false, locked: true };
  }
}
