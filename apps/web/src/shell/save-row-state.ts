// What a place in a listing says about the saves touching it, and how loudly the page says a
// save's news. The saves banner scrolls away with the page (PM, 2026-12-04), so a save that needs
// the person must say so where they are: on its row, and out loud.
//
// The row's words are the banner's for the same state (no new vocabulary): "Saving" while it goes,
// "Checking" while the network decides whether it went out, and when it needs the person, the
// banner's "Partially saved (1 of 2)" if parts of it are on chain, else "Not saved". Of all the
// unsettled saves at one place, the worst state wins, not the newest: one failed save beside one
// in flight reads "Not saved".

import type { SequenceProgress } from '@efs/sdk/actions';
import type { MessageId } from '../ui/i18n.ts';
import { type TwinContent, twinStanding } from './save-hold.ts';
import { type SaveOutcome, saveOutcome } from './save-outcome.ts';

/** How much a save asks of the person, least first. */
export type SaveLevel =
  /** Settled: saved, confirming, or stopped by the person. Rows show nothing. */
  | 'done'
  /** Going, or waiting its turn: nothing to do. */
  | 'saving'
  /** The network decides whether it went out: nothing to do yet, but it may not have. */
  | 'checking'
  /** It stopped, and only the person can finish, send again or let it go. */
  | 'needs';

const RANK: Readonly<Record<SaveLevel, number>> = { done: 0, saving: 1, checking: 2, needs: 3 };

/** A save's level. Exhaustive: a kind a new outcome adds fails to compile until it is placed. */
export function saveLevel(o: SaveOutcome): SaveLevel {
  switch (o.kind) {
    case 'saved':
    case 'confirming':
    case 'abandoned':
      return 'done';
    case 'checking':
    // "This is already being saved. Waiting for it to confirm."
    case 'held':
      return 'saving';
    // The banner warns while these settle by themselves.
    case 'wallet-lost':
    case 'undone-checking':
    case 'funds-late':
    // Failed on chain (a reverted receipt): settles by itself to "didn't go through" (EXPIRED).
    case 'reverted':
      return 'checking';
    case 'partial':
    case 'declined':
    case 'undone':
    case 'expired':
    case 'not-through':
    case 'refused':
    case 'changed':
    case 'stale':
    case 'wallet-mismatch':
    case 'too-large':
    case 'gas-cap':
    case 'funds':
    case 'fee-schedule':
    case 'busy':
    case 'no-journal':
    case 'no-cross-context':
    case 'not-sent':
    case 'stalled':
    case 'nothing-new':
    case 'resplit':
    case 'damaged':
    // Needs the person's review (UNRESOLVED), or abandon-only (DISCARDED): never settles alone.
    case 'unresolved':
    case 'discarded':
    // Waits for an earlier save, and never goes by itself: the person sends it again.
    case 'nonce-held':
    // Nothing was sent for this step: the person reviews the warning and sends again, or prepares
    // a different plan.
    case 'advisory-changed':
    case 'plan-id-taken':
      return 'needs';
  }
}

/**
 * Whether the page says this outcome assertively: it needs the person, or it may not have gone
 * out. Progress and success are said politely.
 */
export function sayUrgently(o: SaveOutcome): boolean {
  const level = saveLevel(o);
  return level === 'needs' || level === 'checking';
}

/** What a row shows for the saves touching its place. */
export interface RowSave {
  readonly level: Exclude<SaveLevel, 'done'>;
  /** The save that set the level: Show takes the person to its row in the banner. */
  readonly sequenceId: SequenceProgress['sequenceId'];
  /** The row's words, and their values. */
  readonly id: MessageId;
  readonly values: Readonly<Record<string, number>>;
}

/** A row only asks whether a held save's twin has settled: that never turns on content. */
const NO_CONTENT: TwinContent = { mine: undefined, of: () => undefined };

/**
 * The worst state among `saves` (all touching one place), or undefined when none is unsettled.
 * On a tie the first listed wins. `listed` is every save the banner lists: a save held back by
 * an earlier one of the same bytes needs the person once that one has settled (the banner then
 * offers to send it), as the banner decides it (twinStanding).
 */
export function rowSave(
  saves: Iterable<SequenceProgress>,
  listed?: readonly SequenceProgress[],
): RowSave | undefined {
  let worst: RowSave | undefined;
  for (const p of saves) {
    const outcome = saveOutcome(p);
    const level =
      outcome.kind === 'held' && twinStanding(outcome.twin, listed, NO_CONTENT) === 'settled'
        ? 'needs'
        : saveLevel(outcome);
    if (level === 'done' || (worst && RANK[worst.level] >= RANK[level])) continue;
    worst = { level, sequenceId: p.sequenceId, ...wordsOf(level, outcome, p) };
  }
  return worst;
}

function wordsOf(
  level: RowSave['level'],
  outcome: SaveOutcome,
  p: SequenceProgress,
): Pick<RowSave, 'id' | 'values'> {
  switch (level) {
    case 'saving':
      return { id: 'files.pending', values: {} };
    case 'checking':
      // A reverted receipt failed already: said as such, never "checking".
      return outcome.kind === 'reverted'
        ? { id: 'files.pending.failed', values: {} }
        : { id: 'files.pending.checking', values: {} };
    // A race lost to another save leaves its parts on chain, but "your edit wasn't saved".
    case 'needs':
      return p.committed > 0 && outcome.kind !== 'changed'
        ? { id: 'save.partial', values: { committed: p.committed, total: p.total } }
        : { id: 'files.pending.failed', values: {} };
  }
}

/**
 * Asks the shell to take the person to a save's row in the banner (bubbles, composed). The detail
 * is the save's sequence id.
 */
export const SHOW_SAVE_EVENT = 'efs-show-save';
