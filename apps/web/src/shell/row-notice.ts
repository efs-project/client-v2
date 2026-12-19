// A banner row's notice: an open confirm before a press, or a message after one. It is kept by the
// save's id, but a listing can change the row underneath it (a journal listing records no press
// answer, so a hold the person pressed into reads as not-through again; another tab can discard,
// stop or finish the save). A confirm opened for one state of the row must never outlive it: it
// stands in for one of the row's own controls, so a stale one leaves the row with neither
// (client issue 188, Codex's hold on pull 191).
//
// So the row draws only the notice that still fits it (rowNotice), and the warning, the primary
// action and the confirm are all read from that one answer.

import type { Hex } from '@efs/sdk';
import type { MessageId } from '../ui/i18n.ts';
import type { SaveAction, SaveOutcome } from './save-outcome.ts';

export type RowNotice =
  /** "Stop this save?": stands in for Stop. */
  | { readonly kind: 'confirm-abandon' }
  /** UNRESOLVED, or discarded, with the person's edit kept: "Stop this save and save your change again?" */
  | { readonly kind: 'confirm-stop-again' }
  /**
   * A damaged earlier record holds this save's nonce: the SDK's words, then Discard (issue 170).
   * Bound to that holder's plan: it stands in for the row's primary action.
   */
  | { readonly kind: 'confirm-discard'; readonly planId: Hex }
  /** "Review changes" would replace a different unsaved edit of the same file. */
  | { readonly kind: 'confirm-replace' }
  | { readonly kind: 'other-account' }
  | {
      readonly kind: 'message';
      readonly id: MessageId;
      readonly values?: Readonly<Record<string, string | number>>;
    };

/** What a row offers now, as it is drawn. */
export interface RowFacts {
  readonly outcome: SaveOutcome;
  /** The row's primary action (Continue, Send again, Discard, Review changes, …), if any. */
  readonly action: SaveAction | undefined;
  /** Stop is offered (nothing in flight, not finished). */
  readonly canStop: boolean;
  /** "Stop and save again" is offered (UNRESOLVED, or discarded, with the edit kept here). */
  readonly againDraft: boolean;
}

/**
 * The notice the row may draw: `notice` while the row still offers the press it confirms, else
 * undefined (the caller then forgets it). Messages and the other-account note confirm no press, so
 * they stand.
 * - Discard's confirm: while the row is held by that same holder's plan and offers Discard.
 * - Stop's: while Stop is offered.
 * - "Stop and save again"'s: while that press is offered.
 * - Replace's: while the row's press brings the edit back (Review changes, or Stop and save again).
 */
export function rowNotice(notice: RowNotice | undefined, row: RowFacts): RowNotice | undefined {
  if (notice === undefined) return undefined;
  switch (notice.kind) {
    case 'confirm-discard':
      return row.action === 'discard' &&
        row.outcome.kind === 'nonce-held' &&
        row.outcome.holder.planId.toLowerCase() === notice.planId.toLowerCase()
        ? notice
        : undefined;
    case 'confirm-abandon':
      return row.canStop ? notice : undefined;
    case 'confirm-stop-again':
      return row.againDraft ? notice : undefined;
    case 'confirm-replace':
      return row.action === 'reopen' || row.againDraft ? notice : undefined;
    case 'other-account':
    case 'message':
      return notice;
  }
}
