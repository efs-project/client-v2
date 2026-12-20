// The discarded-attempt line as drawn (advisory.ts says what it means and when it shows): one
// sentence above a paying press, its explanation behind a help icon (quiet UI). The help also holds
// "Hide this warning", one per attempt it may hide (advisory-hide.ts), after the words the SDK asks
// to be said before that press.

import type { Hex } from '@efs/sdk';
import type { DiscardedAttempt } from '@efs/sdk/actions';
import { html, nothing } from '../ui/element.ts';
import { help } from '../ui/help.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import type { AdvisoryLine } from './advisory.ts';

/** The help that goes with each line: what the line means, behind the icon. */
const HELP: Readonly<Record<AdvisoryLine, MessageId>> = {
  'save.advisoryActive': 'save.advisoryActiveHelp',
  'save.advisoryUnread': 'save.advisoryUnreadHelp',
};

/** The hide, as the surface showing the line holds it (a review, a dialog, a banner row). */
export interface HideControl {
  /** The attempts a hide is offered for now (hideOffers of the advisory the line is drawn from). */
  readonly offers: readonly DiscardedAttempt[];
  /**
   * The line's account is the connected one, READY on this network (hideAllowed). Otherwise the
   * help offers no hide at all (never a Connect): only what the last press met, if anything.
   */
  readonly allowed: boolean;
  /** A hide is running: every hide button waits. */
  readonly working: boolean;
  /**
   * The last press's answer (busy, refused, the wallet changed), about one attempt: said only while
   * the line still shows that attempt as one a hide is for, so it never outlives its state.
   */
  readonly said?: { readonly planId: Hex; readonly id: MessageId } | undefined;
  /** For the discard time of each attempt, when there are several. */
  readonly locale: string;
  hide(planId: Hex): void;
}

const same = (a: Hex, b: Hex) => a.toLowerCase() === b.toLowerCase();

/**
 * What the help says about the last press, if anything: only while the line still offers that
 * attempt, so an answer never outlives the state it was given for. The drift words ("hiding needs
 * this account connected") only while a hide is not allowed: a reconnect takes them away with the
 * drift (PM, pull 193).
 */
export function hideSaying(hide: HideControl): HideControl['said'] {
  const said = hide.said;
  if (said === undefined || !hide.offers.some((o) => same(o.planId, said.planId))) return undefined;
  if (said.id === 'save.hideDrifted' && hide.allowed) return undefined;
  return said;
}

/** The help's hide part: the words, then one button per attempt, then what the last press met. */
function hidePart(t: Translator['t'], hide: HideControl | undefined) {
  if (hide === undefined || hide.offers.length === 0) return nothing;
  // With seconds: two discards (each its own press) never read alike.
  const when = new Intl.DateTimeFormat(hide.locale, { dateStyle: 'medium', timeStyle: 'medium' });
  const saying = hideSaying(hide);
  // On one line: :empty hides it when there is nothing to say.
  const status = html`<p class="efs-advisory-hide-said" role="status">${saying ? t(saying.id) : nothing}</p>`;
  if (!hide.allowed) return status;
  return html`<p>${t('save.hideWords')}</p>
    <div class="efs-advisory-hides wa-stack wa-gap-xs">
      ${hide.offers.map(
        (o) => html`<wa-button
          size="s"
          appearance="outlined"
          class="efs-advisory-hide"
          data-plan=${o.planId.toLowerCase()}
          ?loading=${hide.working}
          ?disabled=${hide.working}
          @click=${() => hide.hide(o.planId)}
          >${
            hide.offers.length === 1
              ? t('save.hideOne')
              : t('save.hideAt', { at: when.format(o.discardedAt) })
          }</wa-button
        >`,
      )}
    </div>
    ${status}`;
}

/**
 * Focus after a hide was done: on the next hide still offered in the line's help (another attempt
 * still shows, so the line and its open help stay), else on `press`, the surface's own press (the
 * line and its help are gone with the warning).
 */
export function focusAfterHide(
  scope: ParentNode | null | undefined,
  press: HTMLElement | null | undefined,
): void {
  const next = scope?.querySelector<HTMLElement>('.efs-advisory wa-button.efs-advisory-hide');
  (next ?? press)?.focus();
}

/**
 * The line as drawn: one sentence and a help icon, nothing when `line` is undefined. `id` names
 * the help (unique in the document, stable across renders); `footer` puts it in a dialog's footer,
 * on a line of its own above the buttons. `hide`: the hides its help offers (none when absent).
 */
export function advisoryNote(
  t: Translator['t'],
  line: AdvisoryLine | undefined,
  id: string,
  footer = false,
  hide?: HideControl,
) {
  if (line === undefined) return nothing;
  const about = help(
    t,
    `efs-help-advisory-${id}`,
    t('save.advisoryAbout'),
    html`<p>${t(HELP[line])}</p>
      ${hidePart(t, hide)}`,
  );
  return footer
    ? html`<div slot="footer" class="efs-advisory efs-review-fee" data-line=${line}>
        <span>${t(line)}</span>${about}
      </div>`
    : html`<div class="efs-advisory" data-line=${line}><span>${t(line)}</span>${about}</div>`;
}
