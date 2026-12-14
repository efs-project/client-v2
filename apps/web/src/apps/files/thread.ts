// "Discussion" under a poll in Governance: the poll's comment thread (thread-source.ts) and a
// comment box. It promises nothing more than it is (PM 2026-12-10): no Hide, no word about
// moderation. Beside the heading, the thread's whole place (humanode/talk/featured) links to that
// shared path, where anyone can open it.
//
// - The thread is read through the Everyone view, newest first, in pages: More while there is
//   more, "Showing N so far" until the whole thread is known, "No comments yet" only when a read
//   from the start vouched for it, and "couldn't be read" (with Try again) otherwise.
// - A comment's text is an on-chain text record of at most 255 bytes, fetched from nowhere else:
//   it is shown without a click, as plain text (never markup), in a translate="no" element.
// - Everyone's comments are shown. Where the poll's gate is VERIFIED_HUMANS a verified author
//   carries a small "Verified" mark (the poll's own HumanMarks, source and scope), and a switch,
//   "Verified humans only", off by default, lists theirs only; elsewhere (a local chain) no marks.
// - A text whose authors weren't all read (authors PARTIAL) says it was posted by more people than
//   shown, with "Show more" (textAuthorsAt from the row's authorsNext): the further authors come
//   in as rows of that text, keyed (id, author); a further authorsNext keeps the button, and a
//   failed read says so with Try again. A row with no author found says "Author unknown".
// - Posting is the normal save: the comment box only checks the length (the source's textBytes);
//   the review, the approval, the banner and every refusal belong to the save dialog. Once the
//   save lands the thread is read again and focus goes to the new comment (else a status says so).

import type { Efs, Lens } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { formatRealmRoute } from '../../boot/route.ts';
import type { AppHost } from '../../shell/apps.ts';
import { networkName } from '../../shell/network-state.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, live, nothing, repeat } from '../../ui/element.ts';
import { help } from '../../ui/help.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { person } from '../../ui/person-element.ts';
import { tRich } from '../../ui/rich.ts';
import { labelParts } from '../../ui/visible-text.ts';
import { fromEveryoneMark, strangersMark } from './everyone-mark.ts';
import type { EfsFolderSave, FolderSavedDetail } from './folder-save.ts';
import { humanBadge, type MarkContext } from './human-mark-view.ts';
import { lensToggle } from './lens-toggle.ts';
import { placeLink } from './target.ts';
import {
  type AuthorsMore,
  addAuthors,
  type ComposerCheck,
  composerCheck,
  continueThread,
  filterInEffect,
  listedRows,
  morePeopleRows,
  readMoreAuthors,
  rowKey,
  shownRows,
  startThread,
  type ThreadFilter,
  type ThreadRow,
  type ThreadState,
  threadNotice,
  verifiedRow,
} from './thread-model.ts';
import {
  type CommentThread,
  commentThreadOf,
  loadThreadNaming,
  type TextRow,
  type ThreadSource,
  type ThreadSourceLoader,
} from './thread-source.ts';
import { commentAuthor, commentBody, morePeopleLine, noThread } from './thread-view.ts';
import { walletAsk } from './wallet-ask.ts';
import { authorWho } from './who.ts';

/** Counts thread elements, for unique heading ids. */
let threads = 0;

/** What the comment box last said, by role=status. */
type Said = { readonly id: MessageId } | undefined;

export class EfsFilesThread extends EfsElement {
  static override properties = {
    host: { attribute: false },
    efs: { attribute: false },
    place: { attribute: false },
    pollName: { attribute: false },
    lens: { attribute: false },
    loadSource: { attribute: false },
    mark: { attribute: false },
    nameOf: { attribute: false },
  };
  declare host: AppHost;
  declare efs: Efs | undefined;
  /** The place the poll is at: only a shared path has a thread. */
  declare place: ParentRef | undefined;
  /** The poll's entry name ("view.poll.json"). */
  declare pollName: string | undefined;
  /** The Lens the thread is read in (its authors' rows first, then everyone's). */
  declare lens: Lens | undefined;
  /** Loads where the thread is read and planned (production: the SDK's text tags). */
  declare loadSource: ThreadSourceLoader | undefined;
  /** The poll's verified-human marks: undefined without a VERIFIED_HUMANS gate. */
  declare mark: MarkContext | undefined;
  /** How the app names a principal (askerName). */
  declare nameOf: ((principal: string) => string) | undefined;

  #thread = state<CommentThread | undefined>(undefined);
  /** The source once loaded (the comment box counts with its textBytes). */
  #source = state<ThreadSource | undefined>(undefined);
  #state = state<ThreadState>({ phase: 'loading' });
  /** The person's choice; undefined: everyone (the default on every gate). */
  #filter = state<ThreadFilter | undefined>(undefined);
  /** "Show more" reads per text (lowercased id): loading, or failed with Try again. */
  #authorsMore = state<ReadonlyMap<string, AuthorsMore>>(new Map());
  /** Aborts the authors read-ons when the thread is read again or leaves the page. */
  #authorsScope = new AbortController();
  #text = state('');
  #said = state<Said>(undefined);
  #key: string | undefined;
  /** Unique on the page (a poll can show in more than one pane). */
  readonly #headingId = `efs-thread-${++threads}`;
  #run: AbortController | undefined;
  /** Comment saves the banner owns, read again here once each lands. */
  #pending = new Set<string>();
  /** The account whose comment just landed: its newest row takes focus after the re-read. */
  #focusMine: string | undefined;
  /** Settles once the save dialog that sent the last comment has finished hiding. */
  #dialogHidden: Promise<void> = Promise.resolve();

  protected override createRenderRoot() {
    return this;
  }

  /** Left the page: its reads stop. Not when only moved with its poll (poll.ts, the same rule). */
  override disconnectedCallback(): void {
    super.disconnectedCallback();
    queueMicrotask(() => {
      if (this.isConnected) return;
      this.#run?.abort();
      this.#run = undefined;
      this.#authorsScope.abort();
      this.#key = undefined;
    });
  }

  override updated(): void {
    const key =
      this.efs && this.place && this.pollName && this.lens && this.loadSource
        ? JSON.stringify([this.place, this.pollName, this.lens.principals])
        : undefined;
    if (key !== this.#key) {
      this.#key = key;
      this.#filter.set(undefined);
      void this.#load();
    }
    // A comment save landed: read the thread again (newest first, so it comes at the top).
    for (const p of this.host.saving.saves.get()) {
      const id = p.sequenceId.toLowerCase();
      if (!this.#pending.has(id) || p.state === 'IN_FLIGHT' || p.state === 'PARTIAL') continue;
      this.#pending.delete(id);
      // Ended some other way (failed, abandoned): the banner says how; the text stays to try again.
      if (p.state !== 'COMPLETE') {
        queueMicrotask(() => this.#said.set(undefined));
        continue;
      }
      this.#text.set('');
      this.#focusMine = p.account.toLowerCase();
      queueMicrotask(() => void this.#load());
    }
  }

  /** Names the thread, then reads its first page (the first read, Try again, after a comment). */
  async #load(): Promise<void> {
    this.#run?.abort();
    const run = new AbortController();
    this.#run = run;
    const { efs, place, pollName, lens, loadSource } = this;
    if (!efs || !place || !pollName || !lens || !loadSource) return;
    this.#authorsScope.abort();
    this.#authorsScope = new AbortController();
    this.#authorsMore.set(new Map());
    this.#state.set({ phase: 'loading' });
    try {
      const [naming, source] = await Promise.all([loadThreadNaming(), loadSource()]);
      if (run.signal.aborted) return;
      const thread = await commentThreadOf(naming, place, pollName);
      this.#source.set(source);
      this.#thread.set(thread);
      if (thread.status !== 'ok') return;
      const next = await startThread(source, efs, { words: thread.words, lens }, run.signal);
      if (!next || run.signal.aborted) return;
      this.#state.set(next);
      await this.#afterComment();
    } catch (error) {
      if (run.signal.aborted) return;
      console.error(error);
      this.#state.set({ phase: 'unknown', reason: { code: 'CLIENT_ERROR' } });
    } finally {
      if (this.#run === run) this.#run = undefined;
    }
  }

  /** "More": the next page, below (older comments). */
  async #more(): Promise<void> {
    const s = this.#state.get();
    const thread = this.#thread.get();
    const { efs, lens } = this;
    const source = this.#source.get();
    if (s.phase !== 'page' || !s.next || !efs || !lens || !source || thread?.status !== 'ok')
      return;
    this.#run?.abort();
    const run = new AbortController();
    this.#run = run;
    this.#state.set({ ...s, more: { status: 'loading' } });
    try {
      const next = await continueThread(source, efs, s, { words: thread.words, lens }, run.signal);
      if (next && !run.signal.aborted) this.#state.set(next);
    } catch (error) {
      if (run.signal.aborted) return;
      console.error(error);
      this.#state.set({ ...s, more: { status: 'failed', reason: { code: 'CLIENT_ERROR' } } });
    } finally {
      if (this.#run === run) this.#run = undefined;
    }
  }

  /**
   * "Show more" under a text posted by more people than shown: reads on its authors from the row's
   * authorsNext and adds them as rows of that text (addAuthors). A failure keeps the rows and says
   * so, with Try again.
   */
  async #moreAuthors(row: TextRow): Promise<void> {
    const thread = this.#thread.get();
    const source = this.#source.get();
    const { efs } = this;
    if (!efs || !source || thread?.status !== 'ok') return;
    const id = row.id.toLowerCase();
    if (this.#authorsMore.get().get(id)?.status === 'loading') return;
    const scope = this.#authorsScope.signal;
    const said = (more: AuthorsMore | undefined) => {
      const next = new Map(this.#authorsMore.get());
      if (more) next.set(id, more);
      else next.delete(id);
      this.#authorsMore.set(next);
    };
    said({ status: 'loading' });
    try {
      const page = await readMoreAuthors(source, efs, thread.words, row, scope);
      if (scope.aborted) return;
      if (!page || page.status === 'ok') {
        const s = this.#state.get();
        if (page && s.phase === 'page')
          this.#state.set({ ...s, rows: addAuthors(s.rows, row.id, page) });
        said(undefined);
      } else said({ status: 'failed', reason: page.reason });
    } catch (error) {
      if (scope.aborted) return;
      console.error(error);
      said({ status: 'failed', reason: { code: 'CLIENT_ERROR' } });
    }
  }

  /** After a comment landed: focus its row (the newest by that account), else say it's saved. */
  async #afterComment(): Promise<void> {
    const mine = this.#focusMine;
    if (mine === undefined) return;
    this.#focusMine = undefined;
    // The save dialog gives focus back to where it was opened from as it finishes hiding: focus
    // the comment after that, or it would be taken away again.
    await this.#dialogHidden;
    // The new rows render on the signal's own schedule: ask for that update now, so waiting for
    // it waits for the rows (else updateComplete may resolve before the list is drawn).
    this.requestUpdate();
    await this.updateComplete;
    const row = [...this.querySelectorAll<HTMLElement>('.efs-comment')].find(
      (li) => li.dataset.account === mine,
    );
    if (row) {
      this.#said.set(undefined);
      row.focus();
    } else this.#said.set({ id: 'files.thread.savedNotShown' });
  }

  #filterNow(): ThreadFilter {
    return filterInEffect(this.mark !== undefined, this.#filter.get());
  }

  /** The author's address, when the principal is an account's. */
  #address(row: TextRow): string | undefined {
    if (row.author === undefined) return undefined;
    const d = this.efs?.lens.displayOf(row.author);
    return d?.kind === 'address' ? d.address.toLowerCase() : undefined;
  }

  #verified = (row: TextRow): boolean =>
    verifiedRow(row, (author) => {
      const ctx = this.mark;
      const address = this.#address({ ...row, author });
      if (!ctx || !address) return false;
      return ctx.marks.of(ctx.source, address, ctx.scope).get() === 'verified';
    });

  /** Opens the save dialog for the text typed: its review, one approval, the banner. */
  #review(thread: Extract<CommentThread, { status: 'ok' }>, check: ComposerCheck): void {
    if (check.problem) return;
    this.#said.set(undefined);
    this.querySelector<EfsFolderSave>('efs-files-folder-save.efs-thread-dialog')?.open({
      kind: 'comment',
      topic: thread.words,
      shown: thread.shown,
      text: this.#text.get(),
    });
  }

  #onSaved = (event: Event): void => {
    const detail = (event as CustomEvent<FolderSavedDetail>).detail;
    if (detail.request.kind !== 'comment') return;
    this.#pending.add(detail.sequenceId.toLowerCase());
    this.#dialogHidden = hiddenOf(
      this.querySelector<HTMLElement>('efs-files-folder-save.efs-thread-dialog wa-dialog'),
    );
    this.#said.set({ id: 'files.thread.posting' });
  };

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    const thread = this.#thread.get();
    if (!this.place) return nothing;
    // Read here so a save that lands re-renders this element (updated() then reads again).
    this.host.saving.saves.get();
    const id = this.#headingId;
    return html`<section class="wa-stack wa-gap-s efs-thread" aria-labelledby=${id}>
      <efs-files-folder-save
        class="efs-thread-dialog"
        .host=${this.host}
        .efs=${this.efs}
        .lens=${this.lens}
        .threads=${this.#source.get()}
        @efs-folder-saved=${this.#onSaved}
      ></efs-files-folder-save>
      <details class="efs-thread-details">
        <summary>
          <h4 class="efs-thread-title" id=${id} tabindex="-1">${this.#summary(t)}</h4>
        </summary>
        <div class="wa-stack wa-gap-s efs-thread-body">
          ${thread?.status === 'ok' ? html`<p class="efs-thread-head">${this.#placeName(thread)}</p>` : nothing}
          ${
            thread?.status === 'personal' ||
            thread?.status === 'refused' ||
            thread?.status === 'foldUnavailable'
              ? noThread(thread, t)
              : thread?.status === 'ok'
                ? html`${this.#list(t)}${this.#composer(thread, t)}`
                : html`<p class="efs-quiet" role="status">${t('files.thread.reading')}</p>`
          }
        </div>
      </details>
    </section>`;
  }

  /**
   * The disclosure's name: "Discussion", with its count once a page is read ("Discussion (3)"),
   * marked "+" while more may follow (a next page, or a thread the network couldn't vouch was
   * whole). Every comment listed counts, whichever filter is on.
   */
  #summary(t: Translator['t']): string {
    const s = this.#state.get();
    if (this.#thread.get()?.status !== 'ok' || s.phase !== 'page') return t('files.thread.title');
    const count = listedRows(s).length;
    return t(
      s.next || s.coverage !== 'COMPLETE' ? 'files.thread.summaryMore' : 'files.thread.summary',
      {
        count,
      },
    );
  }

  /**
   * The thread's whole place (humanode/talk/featured), linked to that shared path: the app's own
   * place link (placeLink), so it opens there like any folder, and a new tab gets the same link.
   */
  #placeName(thread: Extract<CommentThread, { status: 'ok' }>) {
    const location = this.host.location.get();
    const name = html`<span translate="no" dir="ltr">${thread.shown}</span>`;
    if (location.kind !== 'realm')
      return html`<span class="efs-quiet efs-thread-name">${name}</span>`;
    const to = placeLink(thread.words);
    return html`<a
      class="efs-thread-name"
      href=${formatRealmRoute(location.realm, to)}
      @click=${(event: MouseEvent) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        event.preventDefault();
        this.host.openLink(to);
      }}
      >${name}</a
    >`;
  }

  #list(t: Translator['t']) {
    const s = this.#state.get();
    if (s.phase === 'loading')
      return html`<p class="efs-quiet efs-thread-reading" role="status">
        <wa-spinner></wa-spinner> ${t('files.thread.reading')}
      </p>`;
    const filter = this.#filterNow();
    const { rows, hidden } =
      s.phase === 'page'
        ? shownRows(listedRows(s), filter, this.#verified)
        : { rows: [], hidden: 0 };
    const notice = threadNotice(s, rows.length);
    const more = morePeopleRows(rows);
    const values = notice && 'count' in notice ? { count: notice.count } : undefined;
    return html`${
      this.mark && s.phase === 'page'
        ? html`<wa-switch
            size="s"
            class="efs-thread-verified"
            ?checked=${filter === 'verified'}
            hint=${t('files.thread.verifiedHint')}
            @change=${(event: Event) =>
              this.#filter.set(
                (event.currentTarget as HTMLInputElement).checked ? 'verified' : 'everyone',
              )}
            >${t('files.thread.verifiedOnly')}</wa-switch
          >`
        : nothing
    }
      ${
        rows.length > 0
          ? html`<ol class="wa-stack wa-gap-xs efs-thread-list">
              ${repeat(
                rows,
                (row) => rowKey(row),
                (row) => this.#row(row, more.has(rowKey(row)), t),
              )}
            </ol>`
          : nothing
      }
      ${
        hidden > 0
          ? html`<p class="efs-quiet efs-thread-hidden">
              ${t('files.thread.hidden', { count: hidden })}
            </p>`
          : nothing
      }
      ${
        notice
          ? html`<p class="efs-quiet efs-thread-notice" role="status" data-notice=${notice.id}>
              ${t(notice.id, values)}
              ${
                notice.id === 'files.thread.unknown'
                  ? html`<wa-button size="s" appearance="plain" @click=${() => void this.#load()}
                      >${t('files.poll.tryAgain')}</wa-button
                    >`
                  : nothing
              }
            </p>`
          : nothing
      }
      ${
        s.phase === 'page' && s.next
          ? html`<div class="wa-cluster wa-gap-xs efs-thread-more">
              <wa-button
                size="s"
                appearance="outlined"
                class="efs-thread-more-button"
                ?loading=${s.more.status === 'loading'}
                @click=${() => void this.#more()}
                >${t(s.more.status === 'failed' ? 'files.thread.moreAgain' : s.unchecked ? 'files.list.keepLooking' : 'files.thread.more')}</wa-button
              >
              ${
                s.more.status === 'failed'
                  ? html`<span class="efs-quiet" role="status">${t('files.thread.moreFailed')}</span>`
                  : nothing
              }
            </div>`
          : nothing
      }`;
  }

  #row(row: ThreadRow, morePeople: boolean, t: Translator['t']) {
    const address = this.#address(row);
    const nameOf = (p: string) => (this.nameOf ? this.nameOf(p) : p);
    return html`<li
      class="efs-comment"
      tabindex="-1"
      data-account=${address ?? ''}
      data-key=${rowKey(row)}
    >
      <div class="efs-comment-by">
        ${
          row.author !== undefined && this.nameOf
            ? person({
                ...authorWho(this.efs, row.author, undefined, this.host.names.get()),
                translator: this.host.translator,
              })
            : commentAuthor(row, this.nameOf, t)
        }${humanBadge(this.mark, address)}${
          // "Add to my view" beside the author, as beside a file row's and a poll's asker.
          row.author !== undefined
            ? lensToggle(this.host, this.efs, row.author, `comment:${row.id}`)
            : nothing
        }${row.fromEveryone ? fromEveryoneMark(t) : nothing}${strangersMark(row.strangers, nameOf, t)}
      </div>
      ${commentBody(row, t)}
      ${
        morePeople
          ? morePeopleLine(
              t,
              row.authorsNext
                ? {
                    more: this.#authorsMore.get().get(row.id.toLowerCase()),
                    onShow: () => void this.#moreAuthors(row),
                  }
                : undefined,
            )
          : nothing
      }
    </li>`;
  }

  #composer(thread: Extract<CommentThread, { status: 'ok' }>, t: Translator['t']) {
    const source = this.#source.get();
    if (!source) return nothing;
    const a = this.host.saving.availability.get();
    // Saving is off altogether here (a shared gateway, no session): no comment box.
    if (a.status === 'SHARED_GATEWAY' || a.status === 'NO_SESSION') return nothing;
    const check = composerCheck(this.#text.get(), source);
    const network = networkName(this.host.network.get()) ?? '';
    const said = this.#said.get();
    return html`<div class="wa-stack wa-gap-xs efs-thread-composer">
      <wa-input
        class="efs-comment-input"
        label=${t('files.thread.label')}
        hint=${t('files.thread.counter', { bytes: check.bytes, max: check.max })}
        .value=${live(this.#text.get())}
        @input=${(event: Event) => {
          this.#text.set((event.currentTarget as HTMLInputElement).value ?? '');
          this.#said.set(undefined);
        }}
        @keydown=${(event: KeyboardEvent) => {
          if (event.key === 'Enter' && !event.isComposing) {
            event.preventDefault();
            if (a.status === 'READY') this.#review(thread, check);
          }
        }}
      ></wa-input>
      ${
        check.problem === 'tooLong'
          ? html`<p class="efs-comment-too-long" role="alert">
              ${t('files.thread.tooLong', { bytes: check.bytes, max: check.max })}
            </p>`
          : nothing
      }
      <div class="wa-cluster wa-gap-xs">
        ${
          a.status === 'READY'
            ? html`<wa-button
                size="s"
                class="efs-comment-review"
                ?disabled=${check.problem !== undefined}
                @click=${() => this.#review(thread, check)}
                >${t('files.thread.review')}</wa-button
              >`
            : html`<wa-button
                size="s"
                class="efs-comment-connect"
                @click=${() => walletAsk(this.host, t).act()}
                >${a.status === 'WRONG_CHAIN' ? walletAsk(this.host, t).label : t('files.thread.connect')}</wa-button
              >`
        }
        ${help(
          t,
          `${this.#headingId}-public`,
          t('review.publicAbout'),
          html`<p class="efs-comment-public">${tRich(t, 'files.thread.publicNote', { network: labelParts(network) })}</p>`,
        )}
      </div>
      <p class="efs-quiet efs-comment-status" role="status">${said ? t(said.id) : nothing}</p>
    </div>`;
  }
}

/**
 * Settles when `dialog` has finished hiding (its wa-after-hide, its own and not a child's), or
 * after a moment if it never says so; at once without a dialog.
 */
function hiddenOf(dialog: HTMLElement | null): Promise<void> {
  if (!dialog) return Promise.resolve();
  return new Promise((resolve) => {
    const done = (event: Event) => {
      if (event.target !== dialog) return;
      dialog.removeEventListener('wa-after-hide', done);
      resolve();
    };
    dialog.addEventListener('wa-after-hide', done);
    setTimeout(() => {
      dialog.removeEventListener('wa-after-hide', done);
      resolve();
    }, 3000);
  });
}
