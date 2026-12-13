// Pieces of the thread's view (thread.ts), kept apart so unit tests can read their templates.

import type { TextRow } from '@efs/sdk/tags';
import { html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { freeParts, labelParts, visible } from '../../ui/visible-text.ts';
import type { AuthorsMore } from './thread-model.ts';
import type { CommentThread } from './thread-source.ts';

/**
 * A comment's body: its text as plain text, through a Lit child binding (escaped, never parsed as
 * markup), in a translate="no", dir="auto" element; or, when its record couldn't be read, a line
 * saying so (never dropped).
 */
export function commentBody(row: Pick<TextRow, 'text' | 'unreadable'>, t: Translator['t']) {
  return row.text !== undefined && !row.unreadable
    ? html`<p class="efs-comment-text" translate="no" dir="auto">${visible(freeParts(row.text), t)}</p>`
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
    : html`<span translate="no" dir="auto"
        >${visible(labelParts(nameOf ? nameOf(row.author) : row.author), t)}</span
      >`;
}

/**
 * Under a text whose authors weren't all read (authors PARTIAL): it may have more rows. With
 * `show` (the row has an authorsNext to read on from), a "Show more" button; while it reads, the
 * button is busy; after a failed read, "Try again" and a line that says so.
 */
export function morePeopleLine(
  t: Translator['t'],
  show?: { readonly more: AuthorsMore | undefined; readonly onShow: () => void },
) {
  const line = html`<p class="efs-quiet efs-comment-more-people">${t('files.thread.morePeople')}</p>`;
  if (!show) return line;
  const failed = show.more?.status === 'failed';
  return html`${line}
    <div class="wa-cluster wa-gap-xs efs-comment-more-people-show">
      <wa-button
        size="s"
        appearance="outlined"
        class="efs-comment-more-people-button"
        ?loading=${show.more?.status === 'loading'}
        @click=${show.onShow}
        >${t(failed ? 'files.thread.moreAgain' : 'files.thread.morePeopleShow')}</wa-button
      >
      ${
        failed
          ? html`<span class="efs-quiet" role="status">${t('files.thread.morePeopleFailed')}</span>`
          : nothing
      }
    </div>`;
}

/**
 * Why a poll has no thread (and no comment box): it's in a home or a created folder (a topic's
 * parent can only be a topic or a word page), or its name doesn't fold to a word the chain accepts
 * (checkWord's rule, shown as the SDK words it).
 */
export function noThread(
  thread: Extract<CommentThread, { status: 'personal' | 'refused' | 'foldUnavailable' }>,
  t: Translator['t'],
) {
  if (thread.status === 'foldUnavailable')
    return html`<p class="efs-quiet efs-thread-fold-unavailable">${t('files.fold.unavailable')}</p>`;
  return thread.status === 'personal'
    ? html`<p class="efs-quiet efs-thread-personal">${t('files.thread.personal')}</p>`
    : html`<p class="efs-quiet efs-thread-refused">
        ${t('files.thread.nameRefused')} <code translate="no" dir="ltr">${thread.rule}</code>
      </p>`;
}
