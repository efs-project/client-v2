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
import { feeLine, type SaveOutcome, shownOutcome } from './save-outcome.ts';
import { isBusy } from './saves-state.ts';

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
 *   send it now (`cleared`), an explicit retry with the fee warning; the SDK checks again at the
 *   send;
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
 * A review's fee line before its paying press, after a Discard: "Prepare again" once this save's
 * own part was discarded (abandon-only; a new save, and the discarded attempt may still go
 * through: save.secondFee), or Send again once another save's was, or one with no open owner found
 * (it may still land and take the same ledger, principal and EFS nonce, and this send then
 * reverts with its fee spent: save.discardRaceFee). feeLine decides the words, for the banner's
 * rows too.
 */
export function reviewFeeLine(
  o: SaveOutcome | undefined,
): 'save.secondFee' | 'save.discardRaceFee' | undefined {
  if (!o || (o.kind !== 'discarded' && !(o.kind === 'nonce-held' && o.cleared))) return undefined;
  return feeLine(o, true)?.id;
}

/**
 * This tab's Discard press on a held save (Codex, PR 187): the refusal it answered, and the SDK's
 * answer. The journal-only listing that follows doesn't rebuild NONCE_IN_FLIGHT, so the row keeps
 * this until the save moves on.
 */
export interface DiscardMark {
  /** The row the press was made on: Discard offered, the holder named. */
  readonly held: Extract<SaveOutcome, { kind: 'nonce-held' }>;
  /** The save as it was listed then; a listing in another state or further on supersedes the mark. */
  readonly state: SequenceProgress['state'];
  readonly committed: number;
  /** Absent: answered BUSY, nothing changed, Discard is still offered. */
  readonly answer?: Exclude<DiscardAnswer, { status: 'busy' }>;
}

/** Discard marks by the asking save's id (lowercase). */
export type DiscardMarks = ReadonlyMap<string, DiscardMark>;

/** `marks` with this press's answer for the save `p`, held as `held` says. */
export function markDiscard(
  marks: DiscardMarks,
  p: SequenceProgress,
  held: Extract<SaveOutcome, { kind: 'nonce-held' }>,
  answer: DiscardAnswer,
): DiscardMarks {
  const mark: DiscardMark = {
    held,
    state: p.state,
    committed: p.committed,
    ...(answer.status === 'busy' ? {} : { answer }),
  };
  return new Map([...marks, [p.sequenceId.toLowerCase(), mark]]);
}

/**
 * `marks` after a press on the save `id` was answered `answer`: an answer that moved the save
 * supersedes its mark; BUSY (another call owns it, nothing changed) or no answer at all (a throw)
 * keeps it, with its precise fee line.
 */
export function afterPress(marks: DiscardMarks, id: Hex, answer: unknown): DiscardMarks {
  return answer === undefined || isBusy(answer) ? marks : unmarkDiscard(marks, id);
}

/** `marks` without the save `id`'s: an answer that moved its save supersedes it. */
export function unmarkDiscard(marks: DiscardMarks, id: Hex): DiscardMarks {
  const key = id.toLowerCase();
  if (!marks.has(key)) return marks;
  return new Map([...marks].filter(([k]) => k !== key));
}

/**
 * The outcome a save's row shows (the banner's row selection): the SDK's progress, with this
 * tab's Discard mark laid on it. The mark holds while the listing says nothing newer: the same
 * state and parts, and no answer of its own (a terminal or abandon-only save, a newer refusal, or
 * another part sent, wins).
 */
export function rowOutcome(
  p: SequenceProgress,
  later: ReadonlySet<string> | undefined,
  marks: DiscardMarks,
): SaveOutcome {
  const shown = shownOutcome(p, later);
  const mark = marks.get(p.sequenceId.toLowerCase());
  if (!mark || p.state !== mark.state || p.committed !== mark.committed) return shown;
  const held =
    shown.kind === 'nonce-held'
      ? shown.lost && shown.holder.planId.toLowerCase() === mark.held.holder.planId.toLowerCase()
        ? shown
        : undefined
      : p.reason === undefined
        ? mark.held
        : undefined;
  if (!held) return shown;
  return mark.answer
    ? afterDiscard(held, { sequenceId: p.sequenceId, progress: p }, mark.answer)
    : held;
}
