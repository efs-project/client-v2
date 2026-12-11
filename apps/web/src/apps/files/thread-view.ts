// A comment's body as the thread shows it (thread.ts): its text as plain text, through a Lit child
// binding (escaped, never parsed as markup), in a translate="no", dir="auto" element; or, when its
// record couldn't be read, a line saying so (never dropped).

import { html } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import type { TextRow } from './thread-source.ts';

export function commentBody(row: Pick<TextRow, 'text' | 'unreadable'>, t: Translator['t']) {
  return row.text !== undefined && !row.unreadable
    ? html`<p class="efs-comment-text" translate="no" dir="auto">${row.text}</p>`
    : html`<p class="efs-quiet efs-comment-unreadable">${t('files.thread.unreadable')}</p>`;
}
