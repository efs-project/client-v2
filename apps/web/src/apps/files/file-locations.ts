// "Other locations" in the Preview: where else the file's bytes are stored (the SDK's
// otherLocations), read only when the person opens the section (locations-model.ts has the rules).
//
// - The list is read with the client's default Lens, the one a whole-file read orders by, so the
//   rows are exactly what a read would try, in its order.
// - Each row names its address (or what it is, when it has none to show), who published it, and
//   its marks; the coverage line says when there may be more.
// - Another revision closes the section; `stamp` re-reads it in place when open.

import type { Efs } from '@efs/sdk';
import type { OpenedFile, OtherLocation } from '@efs/sdk/files';
import type { AppHost } from '../../shell/apps.ts';
import { CatchUpRetry } from '../../shell/catch-up.ts';
import { readFloorReset } from '../../shell/read-floor.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import {
  coverageLines,
  type LocationsState,
  locationsBehind,
  locationsState,
  markNotes,
  rowLabel,
  rowMarks,
} from './locations-model.ts';
import { whoMessage } from './who.ts';

const loadFiles = async () => import('@efs/sdk/files');

/** "Add a location": the Preview opens its save dialog for the revision shown. */
export const LOCATION_ADD_EVENT = 'efs-location-add';

export class EfsFileLocations extends EfsElement {
  static override properties = {
    host: { attribute: false },
    efs: { attribute: false },
    file: { attribute: false },
    stamp: { attribute: false },
    canAdd: { attribute: false },
  };
  declare host: AppHost;
  declare efs: Efs | undefined;
  /** The revision shown, as openFile opened it. */
  declare file: OpenedFile | undefined;
  /** Moves when what was read may be stale (a save on this file): open, it reads again. */
  declare stamp: string | undefined;
  /** "Add a location" is offered (never on a shared gateway, where the app is read-only). */
  declare canAdd: boolean | undefined;

  #state = state<LocationsState>({ phase: 'closed' });
  #maxSiblings = 32;
  #controller: AbortController | undefined;
  #revisionSeen: string | undefined;
  /**
   * The revision this section was opened for (its own wa-show). Code closes an open section only
   * for another revision: a section the person just opened stays open, whatever order updates
   * and the opening arrive in.
   */
  #openedFor: string | undefined;
  #stampSeen: string | undefined;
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
        const details = this.querySelector<HTMLElement & { open: boolean }>(':scope > wa-details');
        if (details) details.open = false;
      });
      return;
    }
    if (this.stamp !== this.#stampSeen) {
      this.#stampSeen = this.stamp;
      if (this.#state.get().phase === 'closed') return;
      const open =
        this.querySelector<HTMLElement & { open: boolean }>(':scope > wa-details')?.open === true;
      queueMicrotask(() => {
        if (open) void this.#load();
        else this.#state.set({ phase: 'closed' });
      });
    }
  }

  async #load(): Promise<void> {
    const { efs, file } = this;
    if (!efs || !file) return;
    this.#catchUp.reading();
    this.#controller?.abort();
    const controller = new AbortController();
    this.#controller = controller;
    const { signal } = controller;
    this.#state.set({ phase: 'loading' });
    this.dataset.reading = '';
    try {
      const files = await loadFiles();
      this.#maxSiblings = files.MAX_SIBLINGS;
      const result = await files.otherLocations(efs, file, { signal });
      if (signal.aborted) return;
      const next = locationsState(result);
      this.#state.set(next);
      if (locationsBehind(next)) this.#catchUp.behind(efs, () => void this.#load());
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      this.#state.set({ phase: 'unknown' });
    } finally {
      if (!signal.aborted) delete this.dataset.reading;
    }
  }

  #row(row: OtherLocation, t: Translator['t']) {
    const label = rowLabel(row);
    return html`<li class="efs-entry efs-location">
      ${
        'uri' in label
          ? html`<code class="efs-entry-name efs-hash" translate="no" dir="ltr">${label.uri}</code>`
          : html`<span class="efs-entry-name">${t(label.id)}</span>`
      }
      <span class="efs-entry-meta efs-quiet">
        <span
          >${whoMessage(
            this.host.translator,
            'files.locations.publishedBy',
            { author: row.publisher },
            this.efs,
            this.host.names.get(),
          )}</span
        >
        ${rowMarks(row).map((id) => html`<span>${t(id)}</span>`)}
      </span>
    </li>`;
  }

  /** "Add a location", under what was read (or couldn't be): the Preview's save dialog takes it. */
  #add(t: Translator['t']) {
    if (!this.canAdd) return nothing;
    return html`<div>
      <wa-button
        size="s"
        appearance="outlined"
        class="efs-location-add"
        @click=${() =>
          this.dispatchEvent(
            new CustomEvent(LOCATION_ADD_EVENT, { bubbles: true, composed: true }),
          )}
        ><span slot="start">${appIcon('plus')}</span>${t('files.locations.add')}</wa-button
      >
    </div>`;
  }

  #body(t: Translator['t']) {
    const s = this.#state.get();
    switch (s.phase) {
      case 'closed':
        return nothing;
      case 'loading':
        return html`<p class="wa-cluster wa-gap-xs" role="status">
          <wa-spinner></wa-spinner>${t('files.locations.reading')}
        </p>`;
      case 'invalid':
        return html`<p class="efs-quiet efs-locations-invalid">${t('files.locations.invalid')}</p>`;
      case 'unknown':
        return html`<efs-outcome
          .kind=${'read'}
          .code=${'UNKNOWN'}
          .reason=${s.reason?.code}
          .unknownMessage=${'files.locations.unknown'}
          .reset=${readFloorReset(this.host.network.get(), this.host.reader.get())}
          .translator=${this.host.translator}
          retryable
          @efs-retry=${() => void this.#load()}
        ></efs-outcome>
          ${this.#add(t)}`;
      case 'read':
        return html`<p class="efs-quiet">${t('files.locations.intro')}</p>
          ${
            s.rows.length > 0
              ? html`<ul class="efs-entries efs-locations" role="list">
                  ${s.rows.map((r) => this.#row(r, t))}
                </ul>`
              : nothing
          }
          ${coverageLines(s.rows, s.coverage, this.#maxSiblings).map(
            (line) =>
              html`<p class="efs-quiet efs-locations-coverage" role="status">
                ${t(line.id, line.values)}
              </p>`,
          )}
          ${markNotes(s.rows).map((id) => html`<p class="efs-quiet efs-locations-note">${t(id)}</p>`)}
          ${this.#add(t)}`;
    }
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    if (!this.file) return nothing;
    return html`<wa-details
      class="efs-section efs-file-locations"
      appearance="plain"
      icon-placement="start"
      @wa-show=${(event: Event) => {
        // Only its own opening: a nested Web Awesome element's wa-show bubbles here too.
        if (event.target !== event.currentTarget) return;
        this.#openedFor = this.file?.revision.toLowerCase();
        if (this.#state.get().phase === 'closed') void this.#load();
      }}
    >
      <span slot="summary">${t('files.locations.title')}</span>
      <div class="wa-stack wa-gap-s efs-file-locations-body">${this.#body(t)}</div>
    </wa-details>`;
  }
}
