// A shared path's folders, below its named entries: the SDK's subFolders reader under the
// reader's place Lens (contracts docs/design/folder-marks.md, sections 5 and 6). A folder shows
// when someone in the view marks it there (pinned, or shown by their own saves) and nobody earlier
// in the view says "not this". "Show all folders" reads the other registered paths too: hidden by
// someone the person trusts, or shown by nobody in the view (anyone can register one).
//
// With an account connected each row carries the person's own mark, read raw by the SDK (`me`):
// Pin (planNewFolder, "show this folder here"), "Not this", Show again (planFolderMark), through
// the folder dialog's review → one approval → saves banner. Unpin is shown but held back until
// the SDK's cascade lands (subfolders-model.ts UNPIN_AVAILABLE). A save of a folder mark that
// settles reads the list again (`marks`).

import type { Efs } from '@efs/sdk';
import type { PathRef } from '@efs/sdk/files';
import type { SubfolderRow } from '@efs/sdk/tags';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { type ReadonlySignal, state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { visible } from '../../ui/visible-text.ts';
import { placeLens } from './folder-model.ts';
import type { EfsFolderSave, FolderAsk } from './folder-save.ts';
import { readerOf } from './object-kind.ts';
import {
  ALL_GROUPS,
  fromSubfoldersPage,
  groupedRows,
  markActs,
  rowNote,
  type SubfoldersState,
  VIEW_GROUPS,
} from './subfolders-model.ts';
import { placeLink } from './target.ts';
import { wordShown } from './topic-model.ts';
import { authorLabel } from './who.ts';

const loadTags = async () => import('@efs/sdk/tags');

export class EfsFilesSubpaths extends EfsElement {
  static override properties = {
    host: { attribute: false },
    path: { attribute: false },
    marks: { attribute: false },
  };
  declare host: AppHost;
  /** The shared path whose folders are listed, or none (nothing shown, nothing read). */
  declare path: ReadonlySignal<PathRef | undefined>;
  /** Moves each time a folder mark save from this tab settles: the list reads again. */
  declare marks: ReadonlySignal<number> | undefined;

  #state = state<SubfoldersState | undefined>(undefined);
  /** "Show all folders": every registered path here, not only the ones the view shows. */
  #all = state(false);
  #scope: OwnerScope | undefined;
  #run: OwnerScope | undefined;
  #loaded: string | undefined;
  #efs: Efs | undefined;

  protected override createRenderRoot() {
    return this;
  }

  start(scope: OwnerScope): void {
    this.#scope = scope;
    effect(scope, () => {
      const efs = verifiedEfs(this.host.reader.get());
      const path = this.path.get();
      // The Lens and the person's own marks follow the account; "Show all" reads other groups.
      const reader = readerOf(this.host) ?? '';
      const all = this.#all.get();
      const edits = this.marks?.get() ?? 0;
      const place = path?.words.join('/');
      // Another place starts with the view's folders only (the switch goes off first).
      if (place !== this.#place && all) {
        queueMicrotask(() => this.#all.set(false));
        return;
      }
      const key = efs && path ? `${place}|${reader}|${all}|${edits}` : undefined;
      if (key === this.#loaded && efs === this.#efs) return;
      const samePlace = place === this.#place;
      this.#place = place;
      this.#loaded = key;
      this.#efs = efs;
      queueMicrotask(() => this.#start(efs, path, samePlace));
    });
  }

  #place: string | undefined;

  #start(efs: Efs | undefined, path: PathRef | undefined, samePlace: boolean): void {
    this.#run?.dispose();
    this.#run = undefined;
    // The same place read again (a save landed, another account, Show all): the rows stay until
    // the new ones come; another place starts empty.
    if (!samePlace) this.#state.set(undefined);
    if (!efs || !path || !this.#scope || this.#scope.signal.aborted) return;
    const run = this.#scope.child();
    this.#run = run;
    void this.#read(efs, path, run.signal, false);
  }

  /** A page of the path's folders (or, with `more`, the next, appended). */
  async #read(efs: Efs, path: PathRef, signal: AbortSignal, more: boolean): Promise<void> {
    const all = this.#all.get();
    const before = this.#state.get();
    const page = more && before?.phase === 'page' && before.all === all ? before : undefined;
    const cursor = page?.next;
    if (page && cursor) this.#state.set({ ...page, more: 'loading' });
    else if (before?.phase !== 'page') this.#state.set({ phase: 'loading' });
    this.toggleAttribute('data-reading', true);
    try {
      const { subFolders } = await loadTags();
      const reader = readerOf(this.host);
      const result = await subFolders(efs, path.words, {
        lens: placeLens(efs, path, reader),
        groups: all ? ALL_GROUPS : VIEW_GROUPS,
        // The rows say who decided them; how much is inside isn't shown here.
        counts: false,
        ...(reader ? { me: reader as never } : {}),
        ...(cursor ? { cursor } : {}),
        signal,
      });
      if (signal.aborted) return;
      this.#state.set(fromSubfoldersPage(result, all, page && cursor ? page : undefined));
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      this.#state.set(page && cursor ? { ...page, more: 'failed' } : { phase: 'unknown' });
    } finally {
      if (!signal.aborted) this.toggleAttribute('data-reading', false);
    }
  }

  #more(): void {
    const efs = verifiedEfs(this.host.reader.get());
    const path = this.path.get();
    const run = this.#run;
    if (!efs || !path || !run) return;
    void this.#read(efs, path, run.signal, true);
  }

  #retry(): void {
    this.#loaded = undefined;
    this.#start(verifiedEfs(this.host.reader.get()), this.path.get(), true);
  }

  #ask(ask: FolderAsk): void {
    this.querySelector<EfsFolderSave>('efs-files-folder-save.efs-subfolders-dialog')?.open(ask);
  }

  #note(row: SubfolderRow, t: Translator['t']): string {
    const efs = this.#efs;
    const who = (author: string) => authorLabel(efs, author, undefined, this.host.names.get());
    const reader = readerOf(this.host);
    const me = reader && efs ? efs.lens.principalOf(reader as never) : undefined;
    const note = rowNote(row, me);
    switch (note.kind) {
      case 'pinnedByYou':
        return t('files.folders.pinnedByYou');
      case 'hiddenByYou':
        return t('files.folders.hiddenByYou');
      case 'shownBy':
        return t(note.pinned ? 'files.folders.pinnedBy' : 'files.folders.shownBy', {
          author: who(note.author),
        });
      case 'hiddenBy':
        return t('files.folders.hiddenBy', { author: who(note.author) });
      case 'notInView':
        return t('files.folders.notInView');
    }
  }

  #row(row: SubfolderRow, path: PathRef, t: Translator['t']) {
    const words = [...path.words, row.word];
    const acts = markActs(row);
    const ask = (act: 'pin' | 'notThis' | 'unhide' | 'unmark') =>
      this.#ask({ kind: 'mark', act, path: words, name: row.word });
    // wa-button doesn't forward aria-label: the folder's name is hidden text inside, after the
    // visible word, so the button is "Pin docs" to a screen reader.
    const named = (word: string) =>
      html`${word}<span class="wa-visually-hidden" translate="no"> ${row.word}</span>`;
    const open = () => {
      try {
        this.host.openLink(placeLink(words));
      } catch (error) {
        console.error(error);
      }
    };
    return html`<li class="efs-entry efs-subfolder" data-group=${row.group} data-word=${row.word}>
      <button type="button" class="efs-entry-open" @click=${open}>
        ${appIcon('folder')}
        <span class="efs-entry-name" translate="no" dir="auto">${visible(wordShown(row.word), t)}</span>
      </button>
      <span class="efs-entry-meta efs-quiet">
        <span class="efs-subfolder-note">${this.#note(row, t)}</span>
        ${
          acts.unpin === 'held'
            ? html`<span class="efs-subfolder-unpin-held">${t('files.folders.unpinHeld')}</span>`
            : nothing
        }
      </span>
      <span class="wa-cluster wa-gap-2xs efs-subfolder-acts">
        ${
          acts.pin
            ? html`<wa-button size="s" class="efs-subfolder-pin" @click=${() => ask('pin')}
                >${named(t('files.folders.pin'))}</wa-button
              >`
            : nothing
        }
        ${
          acts.unpin !== 'off'
            ? html`<wa-button
                size="s"
                class="efs-subfolder-unpin"
                ?disabled=${acts.unpin === 'held'}
                @click=${() => {
                  if (acts.unpin === 'on') ask('unmark');
                }}
                >${named(t('files.folders.unpin'))}</wa-button
              >`
            : nothing
        }
        ${
          acts.unhide
            ? html`<wa-button size="s" class="efs-subfolder-unhide" @click=${() => ask('unhide')}
                >${named(t('files.folders.unhide'))}</wa-button
              >`
            : nothing
        }
        ${
          acts.notThis
            ? html`<wa-button
                size="s"
                appearance="outlined"
                class="efs-subfolder-not-this"
                @click=${() => ask('notThis')}
                >${named(t('files.folders.notThis'))}</wa-button
              >`
            : nothing
        }
      </span>
    </li>`;
  }

  #list(rows: readonly SubfolderRow[], path: PathRef, t: Translator['t'], group: string) {
    return html`<ul class="efs-entries efs-subfolders-${group}" role="list">
      ${rows.map((r) => this.#row(r, path, t))}
    </ul>`;
  }

  override render() {
    const path = this.path?.get();
    if (!path) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    const efs = verifiedEfs(this.host.reader.get());
    // The dialog stays mounted while the list reads again (never move an open wa-dialog).
    const dialog = html`<efs-files-folder-save
      class="efs-subfolders-dialog"
      .host=${this.host}
      .efs=${efs}
      .lens=${efs ? placeLens(efs, path, readerOf(this.host)) : undefined}
    ></efs-files-folder-save>`;
    const c = this.#state.get();
    if (!c || c.phase === 'loading') return dialog;
    const heading = html`<h4 class="efs-topic-heading">${t('files.folders.heading')}</h4>`;
    if (c.phase === 'unknown') {
      return html`${dialog}<section
          class="wa-stack wa-gap-2xs efs-subfolders"
          data-section="subfolders"
        >
          ${heading}
          <p class="efs-quiet efs-subfolders-unknown">
            ${t('files.folders.unknown')}
            ${c.code ? html`<code translate="no" dir="ltr">${c.code}</code>` : nothing}
          </p>
          <div>
            <wa-button size="s" class="efs-subfolders-retry" @click=${() => this.#retry()}
              >${t('outcome.retry')}</wa-button
            >
          </div>
        </section>`;
    }
    const all = this.#all.get() && c.all;
    const { marked, hidden, unmarked } = groupedRows(c.rows);
    const others = hidden.length + unmarked.length;
    return html`${dialog}<section
        class="wa-stack wa-gap-2xs efs-subfolders"
        data-section="subfolders"
      >
        ${heading}
        ${marked.length > 0 ? this.#list(marked, path, t, 'marked') : nothing}
        ${
          c.notListed.length > 0
            ? nothing
            : html`<wa-switch
                class="efs-subfolders-all"
                size="s"
                ?checked=${this.#all.get()}
                @change=${(event: Event) =>
                  this.#all.set((event.target as HTMLInputElement).checked)}
                >${t('files.folders.showAll')}</wa-switch
              >`
        }
        ${
          all
            ? html`<p class="efs-quiet efs-subfolders-all-note">${t('files.folders.allNote')}</p>
                ${
                  hidden.length > 0
                    ? html`<h5 class="efs-subfolders-group">${t('files.folders.hiddenHeading')}</h5>
                        ${this.#list(hidden, path, t, 'hidden')}`
                    : nothing
                }
                ${
                  unmarked.length > 0
                    ? html`<h5 class="efs-subfolders-group">${t('files.folders.unmarkedHeading')}</h5>
                        ${this.#list(unmarked, path, t, 'unmarked')}`
                    : nothing
                }
                ${
                  others === 0 && c.finished
                    ? html`<p class="efs-quiet efs-subfolders-none">${t('files.folders.noOthers')}</p>`
                    : nothing
                }`
            : nothing
        }
        ${
          c.more === 'failed'
            ? html`<p class="efs-quiet">${t('files.folders.unknown')}</p>`
            : c.next
              ? html`<div>
                  <wa-button
                    size="s"
                    class="efs-subfolders-more"
                    ?loading=${c.more === 'loading'}
                    @click=${() => this.#more()}
                    >${t('files.list.keepLooking')}</wa-button
                  >
                </div>`
              : c.partial
                ? html`<p class="efs-quiet efs-subfolders-partial">${t('files.folders.partial')}</p>`
                : nothing
        }
      </section>`;
  }
}
