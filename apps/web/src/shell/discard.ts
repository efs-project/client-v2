// Discard a damaged record (sdk-v2 issue 77, client issue 170). A save refused with
// NONCE_IN_FLIGHT whose holder's record is damaged past recovery (`nonceHolder.damaged`) can't go
// until that record is discarded: writer.discardDamagedAttempt(holder.planId). Only the person's
// press calls it, after the SDK's own words (DISCARD_WORDS, en.json `save.discardWords`, pinned to
// the SDK's constant by discard.test.ts): the earlier save may have landed or may still go through;
// discarding stops local tracking, not the transaction. It never sends and never asks the wallet.

import type { Hex } from '@efs/sdk';
import type { EfsWriter, SequenceProgress } from '@efs/sdk/actions';
import { html, nothing } from '../ui/element.ts';
import type { Translator } from '../ui/i18n.ts';
import { holderShape, type SaveOutcome } from './save-outcome.ts';

/**
 * What the press did: 'cleared' once the record is discarded (or the SDK found nothing in flight
 * to discard: the hold is gone either way, and the next send asks the SDK again); 'busy' while
 * another call owns that save or holds the account's journal (nothing was marked: Discard stays).
 */
export type DiscardAnswer = 'cleared' | 'busy';

export async function discardHolder(writer: EfsWriter, planId: Hex): Promise<DiscardAnswer> {
  const result = await writer.discardDamagedAttempt(planId);
  return result.status === 'BUSY' ? 'busy' : 'cleared';
}

/** A Discard control's state, held by the surface that shows it. */
export interface DiscardShown {
  /** The confirm (the SDK's words, Discard, Keep it) is open. */
  readonly asking: boolean;
  /** The discard is running. */
  readonly working: boolean;
  /** The last press met BUSY: said once, and Discard stays. */
  readonly busy: boolean;
}

export const DISCARD_IDLE: DiscardShown = { asking: false, working: false, busy: false };

/** The confirm: the SDK's own words, then Discard (the press that discards) and Keep it. */
export function discardConfirm(
  t: Translator['t'],
  shown: DiscardShown,
  on: { readonly keep: () => void; readonly discard: () => void },
  disabled = false,
) {
  return html`<div class="wa-stack wa-gap-xs efs-discard-confirm">
    <p>${t('save.discardWords')}</p>
    <div class="wa-cluster wa-gap-xs">
      <wa-button
        size="s"
        variant="danger"
        class="efs-discard-yes"
        ?loading=${shown.working}
        ?disabled=${disabled}
        @click=${on.discard}
        >${t('saves.discard')}</wa-button
      >
      <wa-button
        size="s"
        appearance="outlined"
        class="efs-discard-keep"
        ?disabled=${shown.working}
        @click=${on.keep}
        >${t('saves.abandonNo')}</wa-button
      >
    </div>
  </div>`;
}

/** Discard, which opens the confirm. */
export function discardButton(t: Translator['t'], ask: () => void, disabled = false) {
  return html`<wa-button
    size="s"
    appearance="outlined"
    class="efs-discard"
    ?disabled=${disabled}
    @click=${ask}
    >${t('saves.discard')}</wa-button
  >`;
}

/** BUSY on the last Discard: the record wasn't marked, and Discard stays. */
export function discardBusy(t: Translator['t'], shown: DiscardShown) {
  return shown.busy
    ? html`<p role="alert" class="efs-discard-busy">${t('save.busyElsewhere')}</p>`
    : nothing;
}

/**
 * Discard, then its confirm with the SDK's own words before the press that discards, in one
 * place (a review). `disabled` while another press of the same surface runs.
 */
export function discardControl(
  t: Translator['t'],
  shown: DiscardShown,
  on: { readonly ask: () => void; readonly keep: () => void; readonly discard: () => void },
  disabled = false,
) {
  return shown.asking
    ? discardConfirm(t, shown, on, disabled)
    : html`${discardBusy(t, shown)}${discardButton(t, on.ask, disabled)}`;
}

/**
 * A nonce-held outcome once its holder was discarded (client-answers.md, "NONCE_IN_FLIGHT with a
 * damaged holder, and what Continue does after its discard"): this save's own part (a batch)
 * leaves the save abandon-only, as resume will answer (DISCARDED); another save's or a single
 * send's leaves this save's part never sent, so it may be sent now (`cleared`).
 */
export function afterDiscard(
  o: Extract<SaveOutcome, { kind: 'nonce-held' }>,
  sent: { readonly sequenceId?: string; readonly progress?: SequenceProgress },
): SaveOutcome {
  return sent.sequenceId !== undefined && holderShape(o, sent.sequenceId) === 'own'
    ? {
        kind: 'discarded',
        committed: sent.progress?.committed ?? 0,
        total: sent.progress?.total ?? 1,
      }
    : { ...o, cleared: true };
}
