// The discarded-attempt line as drawn (advisory.ts says what it means and when it shows): one
// sentence above a paying press, its explanation behind a help icon (quiet UI).

import { html, nothing } from '../ui/element.ts';
import { help } from '../ui/help.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import type { AdvisoryLine } from './advisory.ts';

/** The help that goes with each line: what the line means, behind the icon. */
const HELP: Readonly<Record<AdvisoryLine, MessageId>> = {
  'save.advisoryActive': 'save.advisoryActiveHelp',
  'save.advisoryUnread': 'save.advisoryUnreadHelp',
};

/**
 * The line as drawn: one sentence and a help icon, nothing when `line` is undefined. `id` names
 * the help (unique in the document, stable across renders); `footer` puts it in a dialog's footer,
 * on a line of its own above the buttons.
 */
export function advisoryNote(
  t: Translator['t'],
  line: AdvisoryLine | undefined,
  id: string,
  footer = false,
) {
  if (line === undefined) return nothing;
  const about = help(
    t,
    `efs-help-advisory-${id}`,
    t('save.advisoryAbout'),
    html`<p>${t(HELP[line])}</p>`,
  );
  return footer
    ? html`<div slot="footer" class="efs-advisory efs-review-fee" data-line=${line}>
        <span>${t(line)}</span>${about}
      </div>`
    : html`<div class="efs-advisory" data-line=${line}><span>${t(line)}</span>${about}</div>`;
}
