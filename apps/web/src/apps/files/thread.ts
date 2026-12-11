// "Discussion (preview)" under a poll in Governance: the poll's comment thread (thread-source.ts)
// and a comment box. SCAFFOLDING (PM 2026-12-10): it promises nothing more than it is, so it says
// "preview", offers no Hide, and uses no word about moderation.
//
// - The thread is read through the Everyone view, newest first, in pages: More while there is
//   more, "Showing N so far" until the whole thread is known, "No comments yet" only when a read
//   from the start vouched for it, and "couldn't be read" (with Try again) otherwise.
// - A comment's text is an on-chain text record of at most 255 bytes, fetched from nowhere else:
//   it is shown without a click, as plain text (never markup), in a translate="no" element.
// - The verified-human mark beside each author is the poll's own (the same HumanMarks, source and
//   scope). Where the poll's gate is VERIFIED_HUMANS the list shows verified humans only by
//   default, with a visible switch to everyone; elsewhere (a local chain) everyone, no marks.
// - Posting is the normal save: the comment box only checks the length (the source's textBytes);
//   the review, the approval, the banner and every refusal belong to the save dialog. Once the
//   save lands the thread is read again and focus goes to the new comment (else a status says so).

import type { Efs, Lens } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import type { AppHost } from '../../shell/apps.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, live, nothing, repeat } from '../../ui/element.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import type { EfsFolderSave, FolderSavedDetail } from './folder-save.ts';
import { humanMark, type MarkContext } from './human-mark-view.ts';
import {
  type ComposerCheck,
  composerCheck,
  continueThread,
  filterInEffect,
  rowKey,
  shownRows,
  startThread,
  type ThreadFilter,
  type ThreadState,
  threadNotice,
} from './thread-model.ts';
import {
  type CommentThread,
  commentThread,
  loadThreadNaming,
  type TextRow,
  type ThreadSource,
} from './thread-source.ts';
import { commentBody } from './thread-view.ts';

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
    source: { attribute: false },
    mark: { attribute: false },
    gate: { attribute: false },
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
  declare source: ThreadSource | undefined;
  /** The poll's verified-human marks: undefined without a VERIFIED_HUMANS gate. */
  declare mark: MarkContext | undefined;
  /** The poll's gate label (the SDK's): decides the default filter. */
  declare gate: string | undefined;
  /** How the app names a principal (askerName). */
  declare nameOf: ((principal: string) => string) | undefined;

  #thread = state<CommentThread | undefined>(undefined);
  #state = state<ThreadState>({ phase: 'loading' });
  /** The person's choice; undefined: the gate's default. */
  #filter = state<ThreadFilter | undefined>(undefined);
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

  protected override createRenderRoot() {
    return this;
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#run?.abort();
    this.#run = undefined;
    this.#key = undefined;
  }

  override updated(): void {
    const key =
      this.efs && this.place && this.pollName && this.lens && this.source
        ? JSON.stringify([this.place, this.pollName, this.lens.principals])
        : undefined;
    if (key !== this.#key) {
      this.#key = key;
      this.#filter.set(undefined);
      void this.#load();
    }
    // A comment save landed: read the thread again (newest first, so it comes at the top).
    for (const p of this.host.saving.saves.get()) {
      if (!this.#pending.has(p.sequenceId) || p.state !== 'COMPLETE') continue;
      this.#pending.delete(p.sequenceId);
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
    const { efs, place, pollName, lens, source } = this;
    if (!efs || !place || !pollName || !lens || !source) return;
    this.#state.set({ phase: 'loading' });
    try {
      const thread = commentThread(await loadThreadNaming(), place, pollName);
      if (run.signal.aborted) return;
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
    const { efs, lens, source } = this;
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

  /** After a comment landed: focus its row (the newest by that account), else say it's saved. */
  async #afterComment(): Promise<void> {
    const mine = this.#focusMine;
    if (mine === undefined) return;
    this.#focusMine = undefined;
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
    return filterInEffect(this.mark !== undefined, this.#filter.get(), this.gate);
  }

  /** The author's address, when the principal is an account's. */
  #address(row: TextRow): string | undefined {
    const d = this.efs?.lens.displayOf(row.author);
    return d?.kind === 'address' ? d.address.toLowerCase() : undefined;
  }

  #verified = (row: TextRow): boolean => {
    const ctx = this.mark;
    const address = this.#address(row);
    if (!ctx || !address) return false;
    return ctx.marks.of(ctx.source, address, ctx.scope).get() === 'verified';
  };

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
    this.#pending.add(detail.sequenceId);
    this.#said.set({ id: 'files.thread.posting' });
  };

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    const thread = this.#thread.get();
    // Only a shared path has a thread: nothing at all elsewhere.
    if (this.place?.kind !== 'path' || thread?.status === 'none') return nothing;
    // Read here so a save that lands re-renders this element (updated() then reads again).
    this.host.saving.saves.get();
    const id = this.#headingId;
    return html`<section class="wa-stack wa-gap-s efs-thread" aria-labelledby=${id}>
      <efs-files-folder-save
        class="efs-thread-dialog"
        .host=${this.host}
        .efs=${this.efs}
        .lens=${this.lens}
        .threads=${this.source}
        @efs-folder-saved=${this.#onSaved}
      ></efs-files-folder-save>
      <div class="wa-cluster wa-gap-xs efs-thread-head">
        <h4 class="efs-thread-title" id=${id} tabindex="-1">${t('files.thread.title')}</h4>
        ${
          thread?.status === 'ok'
            ? html`<span class="efs-quiet efs-thread-name" translate="no" dir="ltr"
                >${thread.shown}</span
              >`
            : nothing
        }
      </div>
      ${
        thread?.status === 'refused'
          ? html`<p class="efs-quiet efs-thread-refused">
              ${t('files.thread.nameRefused')}
              <code translate="no" dir="ltr">${thread.rule}</code>
            </p>`
          : thread?.status === 'ok'
            ? html`${this.#list(t)}${this.#composer(thread, t)}`
            : html`<p class="efs-quiet" role="status">${t('files.thread.reading')}</p>`
      }
    </section>`;
  }

  #list(t: Translator['t']) {
    const s = this.#state.get();
    if (s.phase === 'loading')
      return html`<p class="efs-quiet efs-thread-reading" role="status">
        <wa-spinner></wa-spinner> ${t('files.thread.reading')}
      </p>`;
    const filter = this.#filterNow();
    const { rows, hidden } =
      s.phase === 'page' ? shownRows(s.rows, filter, this.#verified) : { rows: [], hidden: 0 };
    const notice = threadNotice(s, rows.length);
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
                (row) => this.#row(row, t),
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
                >${t(s.more.status === 'failed' ? 'files.thread.moreAgain' : 'files.thread.more')}</wa-button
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

  #row(row: TextRow, t: Translator['t']) {
    const address = this.#address(row);
    const name = this.nameOf ? this.nameOf(row.author) : row.author;
    return html`<li
      class="efs-comment"
      tabindex="-1"
      data-account=${address ?? ''}
      data-key=${rowKey(row)}
    >
      <p class="efs-comment-by">
        <span translate="no" dir="auto">${name}</span>${humanMark(this.mark, address)}
      </p>
      ${commentBody(row, t)}
    </li>`;
  }

  #composer(thread: Extract<CommentThread, { status: 'ok' }>, t: Translator['t']) {
    const source = this.source;
    if (!source?.available) return nothing;
    const a = this.host.saving.availability.get();
    // Saving is off altogether here (a shared gateway, no session): no comment box.
    if (a.status === 'SHARED_GATEWAY' || a.status === 'NO_SESSION') return nothing;
    const check = composerCheck(this.#text.get(), source);
    const n = this.host.network.get();
    const network = 'network' in n ? n.network.definition.label : '';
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
      <p class="efs-quiet efs-comment-public">${t('files.thread.publicNote', { network })}</p>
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
                @click=${() => this.host.saving.requestWallet()}
                >${t(a.status === 'WRONG_CHAIN' ? 'files.poll.switch' : 'files.thread.connect')}</wa-button
              >`
        }
      </div>
      <p class="efs-quiet efs-comment-status" role="status">${said ? t(said.id) : nothing}</p>
    </div>`;
  }
}
