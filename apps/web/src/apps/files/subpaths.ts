// The paths under a shared path, shown below its named entries (PM 2026-12-09). They come from the
// SDK's topicChildren, which is raw: every author's registered sub-paths, never selected by a Lens.
// So they are never shown as if the reader's view chose them: their own group, with a line saying
// anyone can add one. The one thing the view does here (PM 2026-12-14, Codex agreeing): the hidden
// and system switches, applied after discovery. Each path's flags are looked up for its child
// place id under the reader's adopted authors at this list's own snapshot; unknown never hides,
// and what is left out is counted on the Data pane's one line (the listing's). A path found only
// here has no selected file author: flags only, never a thumbnail from an arbitrary contributor.

import type { Efs } from '@efs/sdk';
import type { PathRef } from '@efs/sdk/files';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import { appIcon } from '../../ui/icons.ts';
import { visible } from '../../ui/visible-text.ts';
import { shortId } from './editor.ts';
import { placeLens } from './folder-model.ts';
import { readerOf } from './object-kind.ts';
import {
  type LeftOut,
  lensKey,
  NOTHING_LEFT,
  type OutOfTheWayRef,
  pageFlagsOf,
  showOf,
  sortOut,
} from './out-of-the-way.ts';
import { reasonBadges, reasonsAttr } from './out-of-the-way-view.ts';
import { parentOf } from './subfolders.ts';
import { placeLink } from './target.ts';
import {
  aboutCount,
  fromPlacesPage,
  type PlacesState,
  pathParts,
  shownPlaces,
} from './topic-model.ts';

const loadTags = async () => import('@efs/sdk/tags');

/** A path's identity, as its flags are keyed: its child place id (a root path's is its topic id). */
const pathRef = (row: { readonly topic: string }): OutOfTheWayRef => ({
  kind: 'place',
  id: row.topic,
});

export class EfsFilesSubpaths extends EfsElement {
  static override properties = {
    host: { attribute: false },
    path: { attribute: false },
  };
  declare host: AppHost;
  /** The shared path whose sub-paths are listed, or none (nothing shown, nothing read). */
  declare path: ReadonlySignal<PathRef | undefined>;

  #state = state<PlacesState | undefined>(undefined);
  /** Each page read's snapshot and row count, in order: the rows' flags are looked up there. */
  #pages = state<readonly { readonly snapshot: string | undefined; readonly count: number }[]>([]);
  /** The rows read, sorted by the hidden and system switches (no read on a toggle). */
  #sorted = computed(() => {
    const c = this.#state.get();
    const path = this.path?.get();
    const efs = verifiedEfs(this.host.reader.get());
    if (c?.phase !== 'page' || !path || !efs) return undefined;
    // The reader's adopted authors for the place the paths sit in, as the Folders group's.
    const lens = lensKey(placeLens(efs, parentOf(efs, path.words), readerOf(this.host)));
    const pages = this.#pages.get().map((p) => ({
      scope: p.snapshot ? { snapshot: p.snapshot, lens } : undefined,
      count: p.count,
    }));
    const flags = pageFlagsOf(c.rows, pathRef, pages);
    return { flags, out: sortOut(c.rows, pathRef, showOf(this.host.folderView.get()), flags) };
  });
  /** What this list leaves out, for the Data pane's one count line (the listing draws it). */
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
  #showAll = state(false);
  #scope: OwnerScope | undefined;
  #run: OwnerScope | undefined;
  #loaded: string | undefined;

  protected override createRenderRoot() {
    return this;
  }

  start(scope: OwnerScope): void {
    this.#scope = scope;
    effect(scope, () => {
      const efs = verifiedEfs(this.host.reader.get());
      const path = this.path.get();
      const key = efs && path ? path.words.join('/') : undefined;
      if (key === this.#loaded && efs === this.#efs) return;
      this.#loaded = key;
      this.#efs = efs;
      queueMicrotask(() => this.#start(efs, path));
    });
  }

  #efs: Efs | undefined;

  #start(efs: Efs | undefined, path: PathRef | undefined): void {
    this.#run?.dispose();
    this.#run = undefined;
    this.#showAll.set(false);
    this.#state.set(undefined);
    this.#pages.set([]);
    if (!efs || !path || !this.#scope || this.#scope.signal.aborted) return;
    const run = this.#scope.child();
    this.#run = run;
    void this.#read(efs, path, run.signal);
  }

  /** A page of the path's sub-paths (or the next, appended). */
  async #read(efs: Efs, path: PathRef, signal: AbortSignal): Promise<void> {
    const before = this.#state.get();
    const cursor = before?.phase === 'page' ? before.next : undefined;
    if (before?.phase === 'page' && cursor) this.#state.set({ ...before, more: 'loading' });
    else this.#state.set({ phase: 'loading' });
    try {
      const { topicChildren } = await loadTags();
      const page = await topicChildren(efs, path.words, { ...(cursor ? { cursor } : {}), signal });
      if (signal.aborted) return;
      const onward = before?.phase === 'page' && cursor ? before : undefined;
      const next = fromPlacesPage(page, onward);
      const added = next.phase === 'page' ? next.rows.length - (onward?.rows.length ?? 0) : 0;
      this.#pages.set([
        ...(onward ? this.#pages.get() : []),
        {
          snapshot: page.status === 'PRESENT' ? page.basis.blockHash.toLowerCase() : undefined,
          count: added,
        },
      ]);
      this.#state.set(next);
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      this.#state.set(
        before?.phase === 'page' && cursor ? { ...before, more: 'failed' } : { phase: 'unknown' },
      );
    }
  }

  #more(): void {
    const efs = verifiedEfs(this.host.reader.get());
    const path = this.path.get();
    const run = this.#run;
    if (!efs || !path || !run) return;
    this.#showAll.set(true);
    void this.#read(efs, path, run.signal);
  }

  override render() {
    const path = this.path?.get();
    const c = this.#state.get();
    if (!path || !c || c.phase === 'loading') return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    const heading = html`<h4 class="efs-topic-heading">${t('files.path.subpaths')}</h4>`;
    if (c.phase === 'invalid' || c.phase === 'unknown') {
      return html`<section class="wa-stack wa-gap-2xs efs-subpaths" data-section="subpaths">
        ${heading}
        <p class="efs-quiet">
          ${t('files.path.subpathsUnknown')}
          ${
            c.phase === 'invalid'
              ? html`<code translate="no" dir="ltr">${c.reason.code}</code>`
              : nothing
          }
        </p>
        <div>
          <wa-button size="s" @click=${() => this.#retry()}>${t('outcome.retry')}</wa-button>
        </div>
      </section>`;
    }
    // Proven to have nothing under it, or a finished empty page: no group at all.
    if (c.phase === 'absent' || (c.rows.length === 0 && c.finished)) return nothing;
    // Hidden and system paths left out (counted on the listing's one line), then the first few.
    const kept = this.#sorted.get()?.out.shown ?? c.rows.map((row) => ({ row, reasons: [] }));
    const { shown, held } = shownPlaces(kept, this.#showAll.get());
    const visibleCount = kept.length;
    const open = (word: string) => {
      const words = [...path.words, word];
      try {
        this.host.openLink(placeLink(words));
      } catch (error) {
        console.error(error);
      }
    };
    return html`<section class="wa-stack wa-gap-2xs efs-subpaths" data-section="subpaths">
      ${heading}
      <p class="efs-quiet efs-subpaths-raw">${t('files.path.subpathsRaw')}</p>
      <ul class="efs-entries" role="list">
        ${shown.map(({ row, reasons }) => {
          const label = row.word
            ? visible(pathParts([...path.words, row.word]), t)
            : shortId(row.topic);
          return html`<li
            class="efs-entry efs-subpath"
            data-out-of-the-way=${reasonsAttr(reasons)}
          >
            ${
              row.word
                ? html`<button
                    type="button"
                    class="efs-entry-open"
                    @click=${() => row.word && open(row.word)}
                  >
                    ${appIcon('folder')}
                    <span class="efs-entry-name" translate="no" dir="auto">${/* safe-text: shown parts (visible or tRich), above */ label}</span>
                    ${reasonBadges(t, reasons, t('files.kind.folder'))}
                  </button>`
                : html`<span class="efs-entry-open">
                    ${appIcon('folder')}
                    <span class="efs-entry-name" translate="no" dir="ltr">${label}</span>
                  </span>`
            }
            <span class="efs-entry-meta efs-quiet">
              ${t('files.topic.childAbout', { count: Number(aboutCount(row)) })}
            </span>
          </li>`;
        })}
      </ul>
      ${
        held > 0
          ? html`<div>
              <wa-button size="s" class="efs-subpaths-all" @click=${() => this.#showAll.set(true)}
                >${
                  c.finished
                    ? t('files.topic.childrenAll', { count: visibleCount })
                    : t('files.topic.childrenMore')
                }</wa-button
              >
            </div>`
          : c.more === 'failed'
            ? html`<p class="efs-quiet">${t('files.path.subpathsUnknown')}</p>`
            : c.next
              ? html`<div>
                  <wa-button
                    size="s"
                    class="efs-subpaths-more"
                    ?loading=${c.more === 'loading'}
                    @click=${() => this.#more()}
                    >${t('files.list.keepLooking')}</wa-button
                  >
                </div>`
              : nothing
      }
    </section>`;
  }

  #retry(): void {
    this.#loaded = undefined;
    this.#start(verifiedEfs(this.host.reader.get()), this.path.get());
  }
}
