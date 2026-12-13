// "Earlier revisions" in the Preview: what the shown version was before (the SDK's
// revisionHistory), read only when the person opens the section (history-model.ts has the rules).
//
// - Each row opens its revision by its revision link (built by the SDK), so the Preview shows
//   exactly that revision; Back returns here.
// - Load older reads the next page from `next`; focus moves to its first new row, or stays on the
//   button. Another revision closes the section; `stamp` re-reads it in place when open.

import type { Efs } from '@efs/sdk';
import type { OpenedFile } from '@efs/sdk/files';
import { link } from '@efs/sdk/links';
import type { AppHost } from '../../shell/apps.ts';
import { CatchUpRetry } from '../../shell/catch-up.ts';
import { readFloorReset } from '../../shell/read-floor.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import { fileSize } from '../../ui/file-size.ts';
import type { Translator } from '../../ui/i18n.ts';
import {
  firstPage,
  type HistoryState,
  historyBehind,
  historyEnd,
  morePage,
} from './history-model.ts';
import { readerOf } from './object-kind.ts';
import { shortId } from './who.ts';

const loadFiles = async () => import('@efs/sdk/files');

/** "Go back to this version" on an earlier revision of the person's own (gap 1): its host reviews it. */
export const ADOPT_EVENT = 'efs-adopt';
export interface AdoptDetail {
  readonly file: OpenedFile['file'];
  readonly revision: string;
}

export class EfsFileHistory extends EfsElement {
  static override properties = {
    host: { attribute: false },
    efs: { attribute: false },
    file: { attribute: false },
    stamp: { attribute: false },
  };
  declare host: AppHost;
  declare efs: Efs | undefined;
  /** The revision shown, as openFile opened it: the history starts there. */
  declare file: OpenedFile | undefined;
  /** Moves when what was read may be stale (a save on this file): open, it reads again. */
  declare stamp: string | undefined;

  #state = state<HistoryState>({ phase: 'closed' });
  #busy = state<boolean>(false);
  #controller: AbortController | undefined;
  #revisionSeen: string | undefined;
  /**
   * The revision this section was opened for (its own wa-show). Code closes an open section only
   * for another revision: a section the person just opened stays open, whatever order updates
   * and the opening arrive in.
   */
  #openedFor: string | undefined;
  #stampSeen: string | undefined;
  /** Load older: the index of the first new row to focus, or -1 to keep focus where it is. */
  #focus: number | undefined;
  #catchUp = new CatchUpRetry();

  protected override createRenderRoot() {
    return this;
  }

  /**
   * A read cut off by leaving the page, to start again on return: the pane host moves a view
   * between arrangements (a pane shown or hidden, a resize), and the move disconnects it. Without
   * this a section opened just before a move stayed on Loading.
   */
  #resume = false;

  override connectedCallback(): void {
    super.connectedCallback();
    if (!this.#resume) return;
    this.#resume = false;
    queueMicrotask(() => void this.#load());
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#resume = this.#state.get().phase === 'loading';
    this.#controller?.abort();
    this.#catchUp.reset();
  }

  override updated(): void {
    const revision = this.file?.revision.toLowerCase();
    if (revision !== this.#revisionSeen) {
      this.#revisionSeen = revision;
      this.#stampSeen = this.stamp;
      // Opened for this very revision: its read stands.
      if (revision !== undefined && revision === this.#openedFor) return;
      this.#openedFor = undefined;
      this.#controller?.abort();
      this.#catchUp.reset();
      queueMicrotask(() => {
        if (this.#revisionSeen !== undefined && this.#revisionSeen === this.#openedFor) return;
        this.#state.set({ phase: 'closed' });
        this.#busy.set(false);
        const details = this.querySelector<HTMLElement & { open: boolean }>(':scope > wa-details');
        if (details) details.open = false;
      });
      return;
    }
    if (this.stamp !== this.#stampSeen) {
      this.#stampSeen = this.stamp;
      if (this.#state.get().phase !== 'closed') {
        const open =
          this.querySelector<HTMLElement & { open: boolean }>(':scope > wa-details')?.open === true;
        queueMicrotask(() => {
          if (open) void this.#load();
          else this.#state.set({ phase: 'closed' });
        });
      }
    }
    this.#placeFocus();
  }

  #begin(): AbortSignal {
    this.#controller?.abort();
    const controller = new AbortController();
    this.#controller = controller;
    this.dataset.reading = '';
    return controller.signal;
  }

  async #load(): Promise<void> {
    const { efs, file } = this;
    if (!efs || !file) return;
    this.#catchUp.reading();
    const signal = this.#begin();
    this.#state.set({ phase: 'loading' });
    try {
      const files = await loadFiles();
      const result = await files.revisionHistory(
        efs,
        { kind: 'revision', recordId: file.revision, file: file.file },
        { signal },
      );
      if (signal.aborted) return;
      const next = firstPage(result);
      this.#state.set(next);
      if (historyBehind(next)) this.#catchUp.behind(efs, () => void this.#load());
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      this.#state.set({ phase: 'unknown' });
    } finally {
      if (!signal.aborted) delete this.dataset.reading;
    }
  }

  async #older(before: Extract<HistoryState, { phase: 'read' }>): Promise<void> {
    const { efs } = this;
    if (!efs || !before.next) return;
    const signal = this.#begin();
    this.#busy.set(true);
    try {
      const files = await loadFiles();
      const result = await files.revisionHistory(efs, before.next, { signal });
      if (signal.aborted) return;
      const next = morePage(before, result);
      const grew = next.phase === 'read' && next.rows.length > before.rows.length;
      this.#focus = grew ? before.rows.length : -1;
      this.#state.set(next);
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      this.#focus = -1;
      this.#state.set({ ...before, more: 'failed' });
    } finally {
      if (!signal.aborted) {
        this.#busy.set(false);
        delete this.dataset.reading;
      }
    }
  }

  /** After Load older: the first new row, else the button (still there) or the heading; never body. */
  #placeFocus(): void {
    const want = this.#focus;
    if (want === undefined) return;
    this.#focus = undefined;
    if (want >= 0) {
      this.querySelectorAll<HTMLElement>('li.efs-history-row')[want]?.focus();
      return;
    }
    if (this.contains(document.activeElement)) return;
    (
      this.querySelector<HTMLElement>('wa-button.efs-history-older') ??
      this.querySelector<HTMLElement>('summary')
    )?.focus();
  }

  /**
   * Whether the connected writer may go back to `row` (gap 1): a revision they published, never on
   * a shared gateway. Other people's earlier revisions offer nothing for now (PM, 2026-12-06).
   */
  #ownRevision(row: OpenedFile): boolean {
    if (this.host.saving.hosting.shared || !this.efs) return false;
    const reader = readerOf(this.host);
    if (!reader) return false;
    const me = this.efs.lens.principalOf(reader as never).toLowerCase();
    return row.revisionPublisher.toLowerCase() === me;
  }

  #row(row: OpenedFile, t: Translator['t']) {
    const id = shortId(row.revision);
    return html`<li class="efs-entry efs-history-row" tabindex="-1" data-revision=${row.revision.toLowerCase()}>
      <span class="efs-entry-name">
        ${t('files.history.revision', { id })}
      </span>
      <span class="efs-entry-meta efs-quiet">
        <span>${fileSize(row.size)}</span>
      </span>
      <span class="efs-entry-actions">
        <wa-button
          size="s"
          appearance="outlined"
          class="efs-history-open"
          @click=${() => this.host.openLink(link({ kind: 'revision', recordId: row.revision }))}
          ><span aria-hidden="true">${t('files.history.open')}</span
          ><span class="wa-visually-hidden">${t('files.history.openLabel', { id })}</span></wa-button
        >
        ${
          this.#ownRevision(row)
            ? html`<wa-button
                size="s"
                class="efs-history-back"
                @click=${() =>
                  this.dispatchEvent(
                    new CustomEvent<AdoptDetail>(ADOPT_EVENT, {
                      detail: { file: row.file, revision: row.revision },
                      bubbles: true,
                      composed: true,
                    }),
                  )}
                ><span aria-hidden="true">${t('files.adopt.historyButton')}</span
                ><span class="wa-visually-hidden">${t('files.adopt.historyLabel', { id })}</span></wa-button
              >`
            : nothing
        }
      </span>
    </li>`;
  }

  #body(t: Translator['t']) {
    const s = this.#state.get();
    switch (s.phase) {
      case 'closed':
        return nothing;
      case 'loading':
        return html`<p class="wa-cluster wa-gap-xs" role="status">
          <wa-spinner></wa-spinner>${t('files.history.reading')}
        </p>`;
      case 'unknown':
        return html`<efs-outcome
          .kind=${'read'}
          .code=${'UNKNOWN'}
          .reason=${s.reason?.code}
          .unknownMessage=${'files.history.unknown'}
          .reset=${readFloorReset(this.host.network.get(), this.host.reader.get())}
          .translator=${this.host.translator}
          retryable
          @efs-retry=${() => void this.#load()}
        ></efs-outcome>`;
      case 'read': {
        const end = historyEnd(s);
        return html`<p class="efs-quiet">${t('files.history.intro')}</p>
          ${
            s.rows.length > 0
              ? html`<ul class="efs-entries efs-history" role="list">
                  ${s.rows.map((r) => this.#row(r, t))}
                </ul>`
              : nothing
          }
          ${end ? html`<p class="efs-quiet efs-history-end">${t(end)}</p>` : nothing}
          ${
            s.more === 'failed'
              ? html`<p class="efs-history-more-failed" role="status">${t('files.history.moreFailed')}</p>`
              : nothing
          }
          ${
            s.next
              ? html`<div class="wa-cluster wa-gap-xs">
                  <wa-button
                    size="s"
                    class="efs-history-older"
                    ?loading=${this.#busy.get()}
                    @click=${() => void this.#older(s)}
                    >${t(s.more === 'failed' ? 'outcome.retry' : 'files.history.loadOlder')}</wa-button
                  >
                </div>`
              : nothing
          }`;
      }
    }
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    if (!this.file) return nothing;
    return html`<wa-details
      class="efs-section efs-file-history"
      appearance="plain"
      icon-placement="start"
      @wa-show=${(event: Event) => {
        // Only its own opening: a nested Web Awesome element's wa-show bubbles here too.
        if (event.target !== event.currentTarget) return;
        this.#openedFor = this.file?.revision.toLowerCase();
        if (this.#state.get().phase === 'closed') void this.#load();
      }}
    >
      <span slot="summary">${t('files.history.title')}</span>
      <div class="wa-stack wa-gap-s efs-file-history-body">${this.#body(t)}</div>
    </wa-details>`;
  }
}
