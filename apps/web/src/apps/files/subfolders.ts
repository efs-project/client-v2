// The folders of a place (the root, or a shared path) under the reader's view: the path folders a
// Lens author marks there (the SDK's subFolders, "marked" group). The folder is the path (James,
// 2026-12-13): each opens its path, and the person's own row offers "Stop showing it here" and
// "Hide it here" (planFolderMark). Rename and Move are listed with their reason: a path folder is
// its words. Every author's registered sub-paths stay in their own raw group (subpaths.ts), never
// mixed in here.

import type { Efs, Lens } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import type { SubfolderRow, SubfoldersCursor, SubfoldersPage } from '@efs/sdk/tags';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import { appIcon } from '../../ui/icons.ts';
import { visible, wordParts } from '../../ui/visible-text.ts';
import { type FoldersShown, placeLens, rootFolder } from './folder-model.ts';
import type { EfsFolderSave } from './folder-save.ts';
import { readerOf } from './object-kind.ts';
import {
  type FlagPages,
  type LeftOut,
  NOTHING_LEFT,
  type OutOfTheWay,
  outOfTheWayNamed,
  pageFlagsOf,
  placeRef,
  scopeOf,
  showOf,
  sortOut,
  withFlagPage,
} from './out-of-the-way.ts';
import { reasonBadges, reasonsAttr } from './out-of-the-way-view.ts';
import { placeLink } from './target.ts';
import { authorLabel } from './who.ts';

const loadTags = async () => import('@efs/sdk/tags');

export type SubfoldersState =
  | { readonly phase: 'loading' }
  | { readonly phase: 'unknown' }
  | {
      readonly phase: 'page';
      readonly rows: readonly SubfolderRow[];
      readonly next?: SubfoldersCursor;
      readonly more?: 'loading' | 'failed';
      /** Each page's snapshot and Lens, for its rows' hidden and system flags. */
      readonly flagPages?: FlagPages;
    };

/** A page read into the state: marked rows with a word, appended to what was shown before. */
export function fromSubfoldersPage(
  page: SubfoldersPage,
  before?: Extract<SubfoldersState, { phase: 'page' }>,
  lens?: Lens,
): SubfoldersState {
  if (page.status !== 'PRESENT') {
    // The root lists no unmarked children (NOT_LISTED); only "marked" is asked for, so this is
    // never that. UNKNOWN: unknown, never "no folders".
    return before ? { ...before, more: 'failed' } : { phase: 'unknown' };
  }
  const rows = page.rows.filter((r) => r.group === 'marked' && r.word !== '');
  return {
    phase: 'page',
    rows: [...(before?.rows ?? []), ...rows],
    ...(!page.finished && page.next ? { next: page.next } : {}),
    flagPages: withFlagPage(before?.flagPages, scopeOf(page.basis, lens), rows.length),
  };
}

/** What a read state shows, as the listing beside it needs it (folder-model.ts withFolders). */
export function foldersShown(state: SubfoldersState): FoldersShown {
  if (state.phase === 'loading') return 'pending';
  if (state.phase === 'unknown') return 'unknown';
  return state.rows.length > 0 || state.next ? 'some' : 'none';
}

/** The parent as the listing reads it: a shared path, or the realm's root folder for the root. */
export function parentOf(efs: Efs, words: readonly string[]): ParentRef {
  return words.length > 0 ? { kind: 'path', words } : rootFolder(efs);
}

export class EfsFilesSubfolders extends EfsElement {
  static override properties = {
    host: { attribute: false },
    parent: { attribute: false },
  };
  declare host: AppHost;
  /** The place whose folders are listed: a shared path's words, [] for the root; none reads nothing. */
  declare parent: ReadonlySignal<readonly string[] | undefined>;

  #state = state<SubfoldersState | undefined>(undefined);
  /**
   * The rows read, sorted by the hidden and system switches (out-of-the-way.ts): the flags arrive
   * for the rows read at once, never per row.
   */
  #sorted = computed(() => {
    const c = this.#state.get();
    if (c?.phase !== 'page') return undefined;
    const flags = pageFlagsOf(c.rows, placeRef, c.flagPages);
    return { flags, out: sortOut(c.rows, placeRef, showOf(this.host.folderView.get()), flags) };
  });
  /**
   * What this group leaves out, for the Data pane's one count line (the listing draws it, with its
   * own entries'): this group draws none of its own.
   */
  readonly leftOut: ReadonlySignal<LeftOut> = computed(() => {
    const sorted = this.#sorted.get();
    const c = this.#state.get();
    if (!sorted || c?.phase !== 'page') return NOTHING_LEFT;
    return {
      left: sorted.out.left,
      needs: sorted.out.needs,
      more: c.next !== undefined,
      simulated: sorted.flags.simulated === true,
      incomplete: sorted.out.incomplete,
    };
  });
  #shown = state<FoldersShown>('pending');
  /**
   * The place #shown answers for: a re-read of the same place keeps its last answer. null before
   * the first start, so "no place" (undefined) is an answer too.
   */
  #shownFor: string | undefined | null = null;
  /**
   * What this group shows, for the listing beside it (its empty line): pending until the first
   * read of a place ends, then kept through re-reads of the same place (a save landing), so the
   * line beside it never blinks.
   */
  readonly folders: ReadonlySignal<FoldersShown> = this.#shown;
  #scope: OwnerScope | undefined;
  #run: OwnerScope | undefined;
  #loaded: string | undefined;
  #efs: Efs | undefined;
  /** Saves already re-read for (once each). */
  #synced = new Set<string>();

  protected override createRenderRoot() {
    return this;
  }

  start(scope: OwnerScope): void {
    this.#scope = scope;
    effect(scope, () => {
      const efs = verifiedEfs(this.host.reader.get());
      const words = this.parent.get();
      const reader = readerOf(this.host) ?? '';
      const key = efs && words ? `${words.join('/')}|${reader}` : undefined;
      if (key === this.#loaded && efs === this.#efs) return;
      this.#loaded = key;
      this.#efs = efs;
      queueMicrotask(() => this.#start(efs, words));
    });
    // A save that landed may have changed a mark here (a New folder, Stop showing): read again.
    effect(scope, () => {
      let landed = false;
      for (const p of this.host.saving.saves.get()) {
        if (p.state !== 'COMPLETE' || this.#synced.has(p.sequenceId)) continue;
        this.#synced.add(p.sequenceId);
        landed = true;
      }
      if (landed) queueMicrotask(() => this.#retry());
    });
  }

  #start(efs: Efs | undefined, words: readonly string[] | undefined): void {
    this.#run?.dispose();
    this.#run = undefined;
    this.#state.set(undefined);
    const place = efs && words ? words.join('/') : undefined;
    if (place !== this.#shownFor) {
      this.#shownFor = place;
      // No place here (not the root or a shared path): no group, nothing to wait for.
      this.#shown.set(place === undefined ? 'none' : 'pending');
    }
    if (!efs || !words || !this.#scope || this.#scope.signal.aborted) return;
    const run = this.#scope.child();
    this.#run = run;
    void this.#read(efs, words, run.signal);
  }

  async #read(efs: Efs, words: readonly string[], signal: AbortSignal): Promise<void> {
    const before = this.#state.get();
    const cursor = before?.phase === 'page' ? before.next : undefined;
    if (before?.phase === 'page' && cursor) this.#state.set({ ...before, more: 'loading' });
    else this.#state.set({ phase: 'loading' });
    try {
      const { subFolders } = await loadTags();
      const reader = readerOf(this.host);
      const lens = placeLens(efs, parentOf(efs, words), reader);
      const page = await subFolders(efs, words.length > 0 ? words : { kind: 'root' }, {
        lens,
        groups: ['marked'],
        counts: false,
        ...(reader ? { me: reader as `0x${string}` } : {}),
        ...(cursor ? { cursor } : {}),
        signal,
      });
      if (signal.aborted) return;
      const next = fromSubfoldersPage(
        page,
        before?.phase === 'page' && cursor ? before : undefined,
        lens,
      );
      this.#state.set(next);
      this.#shown.set(foldersShown(next));
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      const next: SubfoldersState =
        before?.phase === 'page' && cursor ? { ...before, more: 'failed' } : { phase: 'unknown' };
      this.#state.set(next);
      this.#shown.set(foldersShown(next));
    }
  }

  #more(): void {
    const efs = verifiedEfs(this.host.reader.get());
    const words = this.parent.get();
    if (efs && words && this.#run) void this.#read(efs, words, this.#run.signal);
  }

  #retry(): void {
    this.#loaded = undefined;
    this.#start(verifiedEfs(this.host.reader.get()), this.parent.get());
  }

  #ask(path: readonly string[], act: 'unmark' | 'notThis'): void {
    this.querySelector<EfsFolderSave>('efs-files-folder-save')?.open({
      kind: 'folderMark',
      path,
      act,
    });
  }

  /**
   * Whether a shared folder of this word here is hidden or system: New folder says so before it
   * makes one (out-of-the-way.ts), from every row read, shown or not.
   */
  outOfTheWayNamed(word: string): readonly OutOfTheWay[] {
    const c = this.#state.get();
    if (c?.phase !== 'page') return [];
    const flags = this.#sorted.get()?.flags ?? pageFlagsOf(c.rows, placeRef, c.flagPages);
    return outOfTheWayNamed(c.rows, (r) => r.word, placeRef, flags, word);
  }

  override render() {
    const words = this.parent?.get();
    const c = this.#state.get();
    const efs = verifiedEfs(this.host.reader.get());
    if (!words || !c || c.phase === 'loading' || !efs) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    const dialog = html`<efs-files-folder-save
      .host=${this.host}
      .efs=${efs}
      .lens=${efs.lens.default}
    ></efs-files-folder-save>`;
    const heading = html`<h4 class="efs-topic-heading">${t('files.subfolders.heading')}</h4>`;
    if (c.phase === 'unknown') {
      return html`<section class="wa-stack wa-gap-2xs efs-subfolders" data-section="subfolders">
        ${heading}
        <p class="efs-quiet">${t('files.subfolders.unknown')}</p>
        <div>
          <wa-button size="s" @click=${() => this.#retry()}>${t('outcome.retry')}</wa-button>
        </div>
        ${dialog}
      </section>`;
    }
    // No folder marked here in this view: no group at all (the place's own entries say the rest).
    if (c.rows.length === 0 && !c.next) return dialog;
    // Hidden and system folders, left out unless their switch is on (out-of-the-way.ts). Their
    // count is on the listing's one line for the pane (leftOut).
    const shown = this.#sorted.get()?.out.shown ?? [];
    const reader = readerOf(this.host);
    const writable = reader !== undefined && this.host.saving.availability.get().status === 'READY';
    return html`<section class="wa-stack wa-gap-2xs efs-subfolders" data-section="subfolders">
      ${heading}
      <ul class="efs-entries" role="list">
        ${shown.map(({ row, reasons }) => {
          const path = [...words, row.word];
          const mine = row.mine?.state === 'pinned' || row.mine?.state === 'walk';
          return html`<li
            class="efs-entry efs-subfolder"
            data-name=${row.word}
            data-out-of-the-way=${reasonsAttr(reasons)}
          >
            <button
              type="button"
              class="efs-entry-open"
              @click=${() => {
                try {
                  this.host.openLink(placeLink(path));
                } catch (error) {
                  console.error(error);
                }
              }}
            >
              ${appIcon('folder')}
              <span class="efs-entry-name" translate="no" dir="auto">${visible(wordParts(row.word), t)}</span
              >${reasonBadges(t, reasons, t('files.kind.folder'))}
            </button>
            <span class="efs-entry-meta efs-quiet">
              ${
                row.author
                  ? t('files.subfolders.by', {
                      author: authorLabel(efs, row.author, undefined, this.host.names.get()),
                    })
                  : nothing
              }
            </span>
            ${writable ? this.#menu(row.word, path, mine) : nothing}
          </li>`;
        })}
      </ul>
      ${
        c.more === 'failed'
          ? html`<p class="efs-quiet">${t('files.subfolders.unknown')}</p>`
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
            : nothing
      }
      ${dialog}
    </section>`;
  }

  /**
   * A path folder's actions: Stop showing it here (only where the reader shows it), Hide it here,
   * and Rename and Move listed with their reason (unavailable: a path folder is its words).
   */
  #menu(word: string, path: readonly string[], mine: boolean) {
    const t = this.host.translator.t.bind(this.host.translator);
    return html`<wa-dropdown
      class="efs-subfolder-menu"
      @wa-select=${(event: CustomEvent<{ item: HTMLElement & { value?: string } }>) => {
        const { item } = event.detail;
        if (item.dataset.unavailable !== undefined) {
          event.preventDefault();
          return;
        }
        if (item.value === 'unmark' || item.value === 'notThis') this.#ask(path, item.value);
      }}
    >
      <wa-button slot="trigger" size="s" appearance="plain" class="efs-subfolder-actions"
        >${appIcon('ellipsis')}<span class="wa-visually-hidden"
          >${t('files.subfolders.actions', { name: word })}</span
        ></wa-button
      >
      ${
        mine
          ? html`<wa-dropdown-item value="unmark" class="efs-subfolder-unmark"
              >${t('files.subfolders.unmark')}</wa-dropdown-item
            >`
          : nothing
      }
      <wa-dropdown-item value="notThis" class="efs-subfolder-hide"
        >${t('files.subfolders.hide')}</wa-dropdown-item
      >
      <wa-dropdown-item value="rename" class="efs-subfolder-rename" data-unavailable
        >${t('files.subfolders.rename')}<span class="efs-add-reason"
          >${t('files.subfolders.renameNo')}</span
        ></wa-dropdown-item
      >
      <wa-dropdown-item value="move" class="efs-subfolder-move" data-unavailable
        >${t('files.subfolders.move')}<span class="efs-add-reason"
          >${t('files.subfolders.moveNo')}</span
        ></wa-dropdown-item
      >
    </wa-dropdown>`;
  }
}
