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
import { feeLine, type SaveOutcome } from './save-outcome.ts';

/**
 * What the press did, from the SDK's DiscardResult:
 * - 'discarded': the record is discarded (or was already). `sequenceId` is the save that held it as
 *   a part, decided under the lock. Absent: no open owner was found, which is not proof that
 *   nothing was broadcast earlier; so an explicit retry, with the warning, and the SDK checks
 *   again at the send.
 * - 'refused': nothing changed (NOT_IN_JOURNAL, or INVALID: reconcile can read the attempt, or it
 *   is settled). Never "discarded": the row goes back to the ordinary hold, and the SDK decides at
 *   the send.
 * - 'busy': another call owns that save or holds the account's journal; nothing was marked, and
 *   Discard stays.
 */
export type DiscardAnswer =
  | { readonly status: 'discarded'; readonly sequenceId?: Hex }
  | { readonly status: 'refused' }
  | { readonly status: 'busy' };

export async function discardHolder(writer: EfsWriter, planId: Hex): Promise<DiscardAnswer> {
  const result = await writer.discardDamagedAttempt(planId);
  if (result.status === 'BUSY') return { status: 'busy' };
  if (result.status === 'REFUSED') return { status: 'refused' };
  return result.sequenceId
    ? { status: 'discarded', sequenceId: result.sequenceId }
    : { status: 'discarded' };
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
 * A nonce-held outcome after the person's Discard (client-answers.md, "NONCE_IN_FLIGHT with a
 * damaged holder, and what Continue does after its discard"), from the SDK's answer:
 * - discarded, and the result names this save (`sequenceId`, decided under the lock; the
 *   refusal's `nonceHolder.sequenceId` was only the guess before the press): this save's own part
 *   (a batch), so the save is abandon-only, as resume will answer (DISCARDED);
 * - discarded, naming another save or none (no open owner was found, which is not proof that
 *   nothing was broadcast earlier): this save's part was held back, not sent, so the person may
 *   send it now (`cleared`), an explicit retry under the advisory's line (advisory.ts); the SDK
 *   checks again at the send;
 * - refused: nothing changed, so the ordinary hold, with its usual words and press (no Discard,
 *   never "discarded"); the SDK decides at the send.
 */
export function afterDiscard(
  o: Extract<SaveOutcome, { kind: 'nonce-held' }>,
  sent: { readonly sequenceId?: string; readonly progress?: SequenceProgress },
  answer: Exclude<DiscardAnswer, { status: 'busy' }>,
): SaveOutcome {
  if (answer.status === 'refused') return heldPlain(o);
  const own =
    sent.sequenceId !== undefined &&
    answer.sequenceId?.toLowerCase() === sent.sequenceId.toLowerCase();
  return own
    ? {
        kind: 'discarded',
        committed: sent.progress?.committed ?? 0,
        total: sent.progress?.total ?? 1,
      }
    : { ...o, cleared: true };
}

/** The ordinary hold of a nonce-held outcome: no Discard, no after-discard words. */
export function heldPlain(o: Extract<SaveOutcome, { kind: 'nonce-held' }>): SaveOutcome {
  return { kind: 'nonce-held', committed: o.committed, total: o.total, holder: o.holder };
}

/**
 * A review's fee line before its "Prepare again", after a Discard made this save abandon-only (its
 * own part was discarded): a new save, and the discarded attempt may still go through
 * (save.secondFee). After another save's was discarded, the line above Send again is the
 * advisory's (advisory.ts), from the SDK, not one of this page's (client issue 188).
 */
export function reviewFeeLine(o: SaveOutcome | undefined): 'save.secondFee' | undefined {
  return o?.kind === 'discarded' ? feeLine(o, true)?.id : undefined;
}
