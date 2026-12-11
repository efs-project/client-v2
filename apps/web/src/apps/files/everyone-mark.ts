// The "from everyone" mark (PM ruling, pack note item 1): a quiet line on a row read from the
// everyone tier (`fromEveryone`: by an author outside the reader's Lens). One wording, one look,
// wherever such a row shows (comments, a word's places, the files view once it reads everyone).
// Nothing else changes for such a row: no warning tone, nothing hidden, no extra press.

import { html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';

/** The mark itself, beside the author. */
export function fromEveryoneMark(t: Translator['t']) {
  return html`<span class="efs-quiet efs-from-everyone">${t('files.mark.fromEveryone')}</span>`;
}

/**
 * Under a link's Lens, a row one of its authors decided who isn't in the reader's own view: said
 * in the lens control's words ("this link's view"), never as someone the reader trusts.
 */
export function fromLinkViewMark(t: Translator['t']) {
  return html`<span class="efs-quiet efs-from-link-view">${t('files.mark.fromLinkView')}</span>`;
}

/**
 * A row whose listed author's text strangers also said yes to (folded in, thread-model.ts): the
 * listed author stays unmarked, and the strangers are behind the mark ("and 2 more from
 * everyone"), named when it is opened. `nameOf` names an author as the row's author is named.
 */
export function strangersMark(
  strangers: readonly string[] | undefined,
  nameOf: (principal: string) => string,
  t: Translator['t'],
) {
  if (!strangers || strangers.length === 0) return nothing;
  return html`<details class="efs-quiet efs-from-everyone efs-strangers">
    <summary>${t('files.mark.alsoFromEveryone', { count: strangers.length })}</summary>
    <ul class="efs-strangers-list" role="list">
      ${strangers.map((s) => html`<li translate="no" dir="auto">${nameOf(s)}</li>`)}
    </ul>
  </details>`;
}
