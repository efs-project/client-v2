// The save guard, said where a save would be sent (shell/save-guard.ts): the reason beside a
// disabled Send (or Upload to Swarm), and the same words inside the button, so the control itself
// carries them (a wa-button's inner button can't be described by an id outside its shadow root).

import type { AppHost } from '../../shell/apps.ts';
import { html, nothing } from '../../ui/element.ts';
import { help } from '../../ui/help.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';

/**
 * True where the SDK's journal says it can't coordinate saves across tabs: nothing is sent. The one
 * place that decides for the reviews' Send; the SDK's JOURNAL_NOT_EXCLUSIVE answer maps to the same
 * outcome and words (save-outcome.ts, no-cross-context), and save-guard.ts refuses the send itself.
 */
export function saveRefused(host: AppHost): boolean {
  return host.saving.crossContext.get() === false;
}

/** The reason, shown beside the control it disables. `where` keeps its help's id unique. */
export function guardNote(refused: boolean, t: Translator['t'], where: string) {
  return refused
    ? html`<wa-callout variant="warning" size="small" class="efs-save-guard">
        <span slot="icon">${appIcon('triangle-exclamation')}</span>
        <p>
          <span class="efs-save-guard-reason">${t('save.noCrossContext')}</span>${help(
            t,
            `efs-help-save-guard-${where}`,
            t('save.noCrossContextAbout'),
            html`<p>${t('save.noCrossContextHelp')}</p>`,
          )}
        </p>
      </wa-callout>`
    : nothing;
}

/** The same reason inside the disabled button, after its visible word (WCAG 2.5.3). */
export function guardReason(refused: boolean, t: Translator['t']) {
  return refused
    ? html`<span class="wa-visually-hidden"> ${t('save.noCrossContext')}</span>`
    : nothing;
}
