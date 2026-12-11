// Pieces of the thread's view (thread.ts), kept apart so unit tests can read their templates.

import type { TextRow } from '@efs/sdk/tags';
import { html } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import type { CommentThread } from './thread-source.ts';

/**
 * A comment's body: its text as plain text, through a Lit child binding (escaped, never parsed as
 * markup), in a translate="no", dir="auto" element; or, when its record couldn't be read, a line
 * saying so (never dropped).
 */
export function commentBody(row: Pick<TextRow, 'text' | 'unreadable'>, t: Translator['t']) {
  return row.text !== undefined && !row.unreadable
    ? html`<p class="efs-comment-text" translate="no" dir="auto">${row.text}</p>`
    : html`<p class="efs-quiet efs-comment-unreadable">${t('files.thread.unreadable')}</p>`;
}

/**
 * Who wrote a comment: the app's name for its author, as data; "Author unknown" when the text's
 * author list couldn't be read far enough to find one (authors PARTIAL).
 */
export function commentAuthor(
  row: Pick<TextRow, 'author'>,
  nameOf: ((principal: string) => string) | undefined,
  t: Translator['t'],
) {
  return row.author === undefined
    ? html`<span class="efs-quiet efs-comment-unknown">${t('files.thread.authorUnknown')}</span>`
    : html`<span translate="no" dir="auto">${nameOf ? nameOf(row.author) : row.author}</span>`;
}

/** Under a text whose authors weren't all read (authors PARTIAL): it may have more rows. */
export function morePeopleLine(t: Translator['t']) {
  return html`<p class="efs-quiet efs-comment-more-people">${t('files.thread.morePeople')}</p>`;
}

/**
 * Why a poll has no thread (and no comment box): it's in a home or a created folder (a topic's
 * parent can only be a topic or a word page), or its name doesn't fold to a word the chain accepts
 * (checkWord's rule, shown as the SDK words it).
 */
export function noThread(
  thread: Extract<CommentThread, { status: 'personal' | 'refused' }>,
  t: Translator['t'],
) {
  return thread.status === 'personal'
    ? html`<p class="efs-quiet efs-thread-personal">${t('files.thread.personal')}</p>`
    : html`<p class="efs-quiet efs-thread-refused">
        ${t('files.thread.nameRefused')} <code translate="no" dir="ltr">${thread.rule}</code>
      </p>`;
}
