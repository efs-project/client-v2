// The navigation pane: the folders below the realm's root as a tree (wa-tree: keyboard and
// screen-reader behaviour are Web Awesome's), read as the person opens them.
//
// - Each folder is listed when first opened, folders only, through its place Lens (the listing's
//   reads, folder-model.ts); what a node can honestly say is tree-model.ts's.
// - An unread node holds one "Reading…" item, so it can be opened; reading replaces it with its
//   folders, or with nothing for a folder read completely without any (then a leaf).
// - Don't switch this to Web Awesome's `lazy` mode. In 3.15 a lazy item clears its loading state
//   only when its children slot changes (WaTreeItem.handleChildrenSlotChange), so a folder that
//   reads as empty would spin forever. The "Reading…" item avoids that, and says so to screen
//   readers too.
// - It follows the trail: the folders on it open, and the folder on screen is selected. Choosing a
//   folder sets the trail to the names from the root and opens the folder's link.
// - A save touching a listed folder lists it again, once it lands; another account or session
//   starts the tree again (the Lens changed).
// - Like the listing, it reads nothing until the person browses (a file link opened fresh costs
//   only the file's reads): the root opens then, or when the person opens it themselves.

import type { Efs } from '@efs/sdk';
import type { HomeRef, ParentRef, PathRef } from '@efs/sdk/files';
import { link } from '@efs/sdk/links';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import type { Drive } from '../../shell/drives.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { labelParts, labelText, visible } from '../../ui/visible-text.ts';
import { tooltip, tooltipId } from '../../ui/wa/tooltip.ts';
import {
  continueListing,
  type FolderReads,
  type ListingState,
  placeLens,
  rootFolder,
  startListing,
} from './folder-model.ts';
import type { TrailTop, TrailWalk } from './folder-trail.ts';
import { type TrailState, walkFor } from './folder-trail-state.ts';
import { touchesFolder } from './listing-sync.ts';
import type { FolderNav, NavStep } from './navigation.ts';
import { readerOf } from './object-kind.ts';
import {
  flagsForPage,
  type OutOfTheWay,
  pageFlagsOf,
  placeRef,
  reasonsOf,
  showOf,
  sortOut,
} from './out-of-the-way.ts';
import { changeFor, REASON_BADGE, reasonsAttr } from './out-of-the-way-view.ts';
import { parentOf } from './subfolders.ts';
import { placeLink } from './target.ts';
import {
  chainKey,
  homeKey,
  linkedKey,
  type PathNode,
  pathForest,
  pathKey,
  trailKeys,
  treeKey,
  treeView,
} from './tree-model.ts';
import { shortId } from './who.ts';

/**
 * A node's name: on one line, cut with an ellipsis where the column is narrower (app.css), never
 * broken mid-word. The whole name is in its tooltip (shown on hover) and is the item's accessible
 * name, so a cut name is never all a reader gets: each item says it as its `aria-label`, since Web
 * Awesome points the label's `aria-labelledby` at the tooltip, whose text is hidden until it
 * shows, and the item's name from its content would then be empty.
 */
function nameLabel(key: string, label: string, dir: 'ltr' | 'auto', t: Translator['t']) {
  const id = tooltipId('tree', key);
  const shown = visible(labelParts(label), t);
  return html`<span id=${id} class="efs-tree-label" translate="no" dir=${dir}>${/* safe-text: shown parts (visible or tRich), above */ shown}</span>${tooltip(
    id,
    html`<span translate="no" dir=${dir}>${/* safe-text: shown parts (visible or tRich), above */ shown}</span>`,
  )}`;
}

const loadFiles = async () => import('@efs/sdk/files');
const loadReads = async (): Promise<FolderReads> => {
  const { listFolder } = await loadFiles();
  return { listFolder };
};

const ROOT = treeKey([]);

interface Placed {
  /** The folder, or for an address's own node the address. */
  readonly folder: ParentRef;
  /** The trail to it from its start, the root or `base` (empty for the start itself). */
  readonly path: readonly NavStep[];
  /** The address the trail starts at, for a node at or below one; undefined below the root. */
  readonly base?: HomeRef;
}

export class EfsFilesTree extends EfsElement {
  static override properties = {
    host: { attribute: false },
    nav: { attribute: false },
    trail: { attribute: false },
  };
  declare host: AppHost;
  declare nav: FolderNav;
  #t(): Translator['t'] {
    return this.host.translator.t.bind(this.host.translator);
  }
  /** The path above a folder opened by its link (folder-trail-state.ts): the tree's "above" node. */
  declare trail: TrailState | undefined;

  #nodes = state<ReadonlyMap<string, ListingState>>(new Map());
  #expanded = state<ReadonlySet<string>>(new Set());
  /** Where each listed node is (its folder and trail), learned as the tree renders. */
  #placed = new Map<string, Placed>();
  #runs = new Map<string, AbortController>();
  #session: string | undefined;
  /** Saves already listed again for (once each). */
  #synced = new Set<string>();
  /** Each read address's chain key, as saves' effects name it (the SDK's homeId; lowercase). */
  #homeIds = new Map<string, string>();
  /**
   * The path folders a Lens author marks (subFolders, first page) at the root ("") and at each
   * opened shared path, by its words: shown as path nodes beside the opened paths.
   */
  #marks = state<
    ReadonlyMap<string, readonly { readonly words: readonly string[]; readonly place: string }[]>
  >(new Map());
  /**
   * Hidden and system path folders (out-of-the-way.ts), from the last #pathsShown: each shown
   * one's reasons by its words, and what each parent left out, by the parent's words.
   */
  #pathReasons = new Map<string, readonly OutOfTheWay[]>();
  #pathLeft = new Map<
    string,
    { readonly left: number; readonly needs: readonly OutOfTheWay[]; readonly simulated: boolean }
  >();
  #marksRead = new Set<string>();

  protected override createRenderRoot() {
    return this;
  }

  start(scope: OwnerScope): void {
    // Another session or account (the Lens changed): the tree starts again from the root.
    effect(scope, () => {
      const efs = verifiedEfs(this.host.reader.get());
      const session = efs
        ? `${efs.deployment.root.directoryRecordId}|${readerOf(this.host) ?? ''}`
        : undefined;
      if (session === this.#session) return;
      this.#session = session;
      queueMicrotask(() => this.#restart(efs));
    });
    // The trail: every folder on it opens (and is read), so the folder on screen shows selected.
    // Only once the person browses: until then the tree reads nothing.
    effect(scope, () => {
      // A shared path is shown under its drive's root (render), so the root opens for it: read
      // once per session, when a path is first shown (by updated(), as any open unread node is),
      // never again by moving between paths. A failed read waits for the person's Try again, so
      // which reads happen never depends on when a path changes.
      const base = this.nav.base.get();
      if (base?.kind === 'path') {
        if (this.nav.browsing.get()) queueMicrotask(() => this.#setExpanded(ROOT, true));
        return;
      }
      const keys = trailKeys(this.nav.path.get(), base);
      if (!keys || !this.nav.browsing.get()) return;
      queueMicrotask(() => {
        const open = new Set(this.#expanded.get());
        let changed = false;
        for (const key of keys) {
          if (!open.has(key)) {
            open.add(key);
            changed = true;
          }
        }
        if (changed) this.#expanded.set(open);
        for (const key of keys) this.#read(key);
      });
    });
    // A save touching a listed folder: list it again once it lands.
    effect(scope, () => {
      for (const p of this.host.saving.saves.get()) {
        if (p.state !== 'COMPLETE' || this.#synced.has(p.sequenceId)) continue;
        this.#synced.add(p.sequenceId);
        // A landed save may have marked a path folder (New folder, Stop showing): read them again.
        if (this.#marksRead.size > 0) queueMicrotask(() => this.#rereadMarks());
        const touched = [...this.#placed].filter(([key, at]) => {
          const id = chainKey(at.folder, this.#homeIds);
          return this.#nodes.get().has(key) && id !== undefined && touchesFolder(p.effect, id);
        });
        if (touched.length > 0)
          queueMicrotask(() => {
            for (const [key] of touched) this.#read(key, true);
          });
      }
    });
    scope.signal.addEventListener('abort', () => {
      for (const run of this.#runs.values()) run.abort();
    });
  }

  // An open node the tree has just placed (its parent was read) is read now. Deferred: no signal
  // writes inside Lit's update (docs/design/shell.md).
  override updated(): void {
    const nodes = this.#nodes.get();
    const due = [...this.#expanded.get()].filter((k) => this.#placed.has(k) && !nodes.has(k));
    // While an open node it shows is unread, or a read or "More" runs: `data-reading` on the
    // element, as the other views have it, so anything waiting for it to settle (a test) waits for
    // exactly this.
    const busy = [...nodes.values()].some(
      (n) => n.phase === 'loading' || (n.phase === 'page' && n.more.status === 'loading'),
    );
    this.toggleAttribute(
      'data-reading',
      verifiedEfs(this.host.reader.get()) !== undefined && (due.length > 0 || busy),
    );
    if (due.length > 0)
      queueMicrotask(() => {
        for (const key of due) this.#read(key);
      });
    // The root's marked folders once it is open, and each opened path's: read once a session.
    const efs = verifiedEfs(this.host.reader.get());
    if (efs) {
      const parents = [
        ...(this.#expanded.get().has(ROOT) ? [[] as readonly string[]] : []),
        ...this.nav.paths.get().map((p) => p.words),
      ].filter((w) => !this.#marksRead.has(w.join('/')));
      if (parents.length > 0)
        queueMicrotask(() => {
          for (const words of parents) void this.#readMarks(efs, words);
        });
    }
  }

  #rereadMarks(): void {
    this.#marksRead.clear();
    this.requestUpdate();
  }

  /** The first page of path folders a Lens author marks under `words` (the root: []). */
  async #readMarks(efs: Efs, words: readonly string[]): Promise<void> {
    const key = words.join('/');
    if (this.#marksRead.has(key)) return;
    this.#marksRead.add(key);
    try {
      const { subFolders } = await import('@efs/sdk/tags');
      const reader = readerOf(this.host);
      const page = await subFolders(efs, words.length > 0 ? words : { kind: 'root' }, {
        lens: placeLens(efs, parentOf(efs, words), reader),
        groups: ['marked'],
        counts: false,
      });
      if (page.status !== 'PRESENT' || verifiedEfs(this.host.reader.get()) !== efs) return;
      const children = page.rows
        .filter((r) => r.group === 'marked' && r.word !== '')
        .map((r) => ({ words: [...words, r.word], place: r.place }));
      const next = new Map(this.#marks.get());
      next.set(key, children);
      this.#marks.set(next);
    } catch (error) {
      // Unread is said nowhere in the tree: the listing has the place's folders and its retry.
      console.error(error);
      this.#marksRead.delete(key);
    }
  }

  /** The opened shared paths and the marked path folders, each once: what the path nodes show. */
  #pathsShown(): readonly PathRef[] {
    const seen = new Set<string>();
    const out: PathRef[] = [];
    const add = (words: readonly string[]) => {
      const key = words.join('/');
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ kind: 'path', words });
    };
    for (const p of this.nav.paths.get()) add(p.words);
    // Marked path folders, less the hidden and system ones (by child place id, the flags read for
    // each parent's folders at once). An opened path is always shown: dimmed when it is one.
    const opened = new Set(this.nav.paths.get().map((p) => p.words.join('/')));
    const onPath = (words: readonly string[]) => {
      const at = words.join('/');
      for (const o of opened) if (o === at || o.startsWith(`${at}/`)) return true;
      return false;
    };
    this.#pathReasons.clear();
    this.#pathLeft.clear();
    const show = showOf(this.host.folderView.get());
    for (const [parent, list] of this.#marks.get()) {
      const flags = pageFlagsOf(list, placeRef);
      const sorted = sortOut(list, placeRef, show, flags, (m) => onPath(m.words));
      for (const { row, reasons } of sorted.shown) {
        if (reasons.length > 0) this.#pathReasons.set(row.words.join('/'), reasons);
        add(row.words);
      }
      if (sorted.left > 0) {
        this.#pathLeft.set(parent, {
          left: sorted.left,
          needs: sorted.needs,
          simulated: flags.simulated === true,
        });
      }
    }
    // An opened path that is itself flagged (opened by its link) keeps its reasons, dimmed.
    for (const p of this.nav.paths.get()) {
      const key = p.words.join('/');
      if (this.#pathReasons.has(key)) continue;
      const mark = [...this.#marks.get().values()].flat().find((m) => m.words.join('/') === key);
      if (!mark) continue;
      const reasons = reasonsOf(flagsForPage([placeRef(mark)]).flagsOf(placeRef(mark)));
      if (reasons.length > 0) this.#pathReasons.set(key, reasons);
    }
    return out;
  }

  #restart(efs: Efs | undefined): void {
    for (const run of this.#runs.values()) run.abort();
    this.#runs.clear();
    this.#placed.clear();
    this.#nodes.set(new Map());
    this.#marks.set(new Map());
    this.#marksRead.clear();
    if (!efs) return;
    this.#placed.set(ROOT, { folder: rootFolder(efs), path: [] });
    if (this.#expanded.get().has(ROOT)) this.#read(ROOT);
  }

  /** Reads a node (once; again with `force`). Unplaced nodes wait until the tree renders them. */
  #read(key: string, force = false): void {
    const efs = verifiedEfs(this.host.reader.get());
    const at = this.#placed.get(key);
    if (!efs || !at) return;
    const now = this.#nodes.get().get(key);
    if (!force && now !== undefined && now.phase !== 'unknown') return;
    this.#runs.get(key)?.abort();
    const run = new AbortController();
    this.#runs.set(key, run);
    this.#setNode(key, { phase: 'loading' });
    const reader = readerOf(this.host);
    this.#owned(efs, key, at, reader, run.signal)
      .then(async (place) => {
        if (!place) return undefined;
        if (place.folder.kind === 'home') await this.#learnHomeId(place.folder.address);
        const o = { lens: placeLens(efs, place.folder, reader), kinds: ['folder'] as const };
        return startListing(await loadReads(), efs, place.folder, o, run.signal);
      })
      .then((s) => {
        if (s && !run.signal.aborted) this.#setNode(key, s);
      })
      .catch((error: unknown) => {
        if (run.signal.aborted) return;
        console.error(error);
        this.#setNode(key, {
          phase: 'unknown',
          reason: { code: 'CLIENT_ERROR', retry: 'transient' } as never,
        });
      });
  }

  /**
   * The node's place with its owner: an address known only by its id (remembered from a walk that
   * couldn't open it) is opened first, so its own folders are in the Lens it's listed in.
   */
  async #owned(
    efs: Efs,
    key: string,
    at: Placed,
    reader: string | undefined,
    signal: AbortSignal,
  ): Promise<Placed | undefined> {
    if (at.folder.kind !== 'home' || at.folder.owner) return at;
    const { openHome } = await loadFiles();
    const opened = await openHome(efs, at.folder.address, {
      signal,
      ...(reader ? { reader: reader as never } : {}),
      base: efs.lens.default,
    });
    if (signal.aborted) return undefined;
    if (opened.status !== 'PRESENT') {
      this.#setNode(key, { phase: 'unknown', reason: opened.reason });
      return undefined;
    }
    this.nav.rememberHome(opened.home);
    const placed: Placed = { ...at, folder: opened.home, base: opened.home };
    this.#placed.set(key, placed);
    return placed;
  }

  /** Learns an address's chain key, once (the SDK's id code loads lazily, as the listing's does). */
  async #learnHomeId(address: string): Promise<void> {
    const id = address.toLowerCase();
    if (this.#homeIds.has(id)) return;
    const { homeId } = await import('@efs/sdk/tags');
    this.#homeIds.set(id, homeId(id as never).toLowerCase());
  }

  /** "More folders…": the node's next page. */
  #more(key: string): void {
    const efs = verifiedEfs(this.host.reader.get());
    const s = this.#nodes.get().get(key);
    const at = this.#placed.get(key);
    const run = this.#runs.get(key);
    if (!efs || !at || !run || s?.phase !== 'page' || !s.next) return;
    this.#setNode(key, { ...s, more: { status: 'loading' } });
    const o = { lens: placeLens(efs, at.folder, readerOf(this.host)), kinds: ['folder'] as const };
    loadReads()
      .then((reads) => continueListing(reads, efs, s, o, run.signal))
      .then((next) => {
        if (next && !run.signal.aborted) this.#setNode(key, next);
      })
      .catch((error: unknown) => {
        if (run.signal.aborted) return;
        console.error(error);
        this.#setNode(key, {
          ...s,
          more: { status: 'failed', reason: { code: 'CLIENT_ERROR', retry: 'transient' } as never },
        });
      });
  }

  #setNode(key: string, s: ListingState): void {
    const next = new Map(this.#nodes.get());
    next.set(key, s);
    this.#nodes.set(next);
  }

  #setExpanded(key: string, open: boolean): void {
    const now = this.#expanded.get();
    if (now.has(key) === open) return;
    const next = new Set(now);
    if (open) next.add(key);
    else next.delete(key);
    this.#expanded.set(next);
  }

  /** The node of the folder on screen, if it sits in the tree (not one opened by its link). */
  #currentKey(): string | undefined {
    const location = this.host.location.get();
    const base = this.nav.base.get();
    if (base?.kind === 'path' && this.nav.path.get().length === 0) return pathKey(base.words);
    const keys = trailKeys(this.nav.path.get(), this.nav.base.get());
    if (!keys) return undefined;
    if (location.kind === 'realm' && location.link === '') return ROOT;
    return keys.at(-1);
  }

  #onSelect = (event: Event): void => {
    const item = (event as CustomEvent<{ selection: HTMLElement[] }>).detail.selection[0];
    const key = item?.dataset.key;
    if (!item || key === undefined) return;
    const action = item.dataset.action;
    const open = item.dataset.open;
    // A shared path's node is a place: it stays selected while its path is on screen.
    if (action === 'path' && open) {
      if (key === this.#currentKey()) return;
      const words = open.split('/');
      this.host.openLink(placeLink(words));
      return;
    }
    if (action || open) {
      // An action, not a place: do it, and keep the folder on screen selected.
      (item as HTMLElement & { selected: boolean }).selected = false;
      if (action === 'more') this.#more(key);
      else if (action === 'retry') this.#read(key, true);
      else if (action === 'retry-trail') this.trail?.retry();
      // "2 hidden items · Show": that reason's switch on (out-of-the-way.ts), on this device.
      else if (action === 'reveal' && open)
        void this.host.setFolderView(
          changeFor(
            open.split(' ').filter((r): r is OutOfTheWay => r === 'hidden' || r === 'system'),
          ),
        );
      // Another drive: its root opens (the app is mounted again for it).
      else if (action === 'drive' && open) this.host.openDrive(open);
      else if (action === 'home' && open)
        this.host.openLink(link({ kind: 'home', address: open as never, names: [] }));
      // A folder on the walked path above: open it by its link (and walk up from there).
      else if (open) this.host.openLink(link({ kind: 'object', subject: open as never }));
      return;
    }
    const at = this.#placed.get(key);
    if (!at) return;
    const last = at.path.at(-1);
    if (!last) {
      // An address's own node opens the address; the root's, the root.
      if (at.base) {
        this.host.openLink(link({ kind: 'home', address: at.base.address, names: [] }));
        return;
      }
      this.nav.back(0);
      this.host.openLink('');
      return;
    }
    this.nav.goTo(at.path, at.base);
    this.host.openLink(link({ kind: 'object', subject: last.folder.directory as never }));
  };

  #item(
    key: string,
    at: Placed,
    label: string,
    current: string | undefined,
    icon: 'folder' | 'house' | 'hard-drive' = 'folder',
    /** More nodes under this one, after its folders: the root's opened shared paths. */
    below: readonly unknown[] = [],
    /** Why it is out of the way, when it is shown anyway (switched on, or on the path here). */
    reasons: readonly OutOfTheWay[] = [],
  ): unknown {
    const t = this.host.translator.t.bind(this.host.translator);
    this.#placed.set(key, at);
    const view = treeView(this.#nodes.get().get(key));
    // Hidden and system folders, left out unless switched on; the one on the path to the place
    // on screen is kept (dimmed), so the tree still reaches it.
    const onPath = new Set(this.nav.path.get().map((step) => step.folder.directory.toLowerCase()));
    // A created directory's flags are keyed by its record id; they arrive for the node's folders
    // at once, never per row.
    const refOf = (f: (typeof view.folders)[number]) =>
      ({ kind: 'object', id: f.folder.directory }) as const;
    const flags = pageFlagsOf(view.folders, refOf);
    const out = sortOut(view.folders, refOf, showOf(this.host.folderView.get()), flags, (f) =>
      onPath.has(f.folder.directory.toLowerCase()),
    );
    const more = view.tail.kind === 'more' || view.tail.kind === 'more-failed';
    const expanded = this.#expanded.get().has(key);
    const own = (e: Event) => e.target === e.currentTarget;
    // A folder read with no folders of its own is a leaf, unless something else sits below it.
    const leaf = (v: ReturnType<typeof treeView>) => v.leaf && below.length === 0;
    let tail: unknown = nothing;
    switch (view.tail.kind) {
      case 'loading':
        break;
      case 'more':
        tail = html`<wa-tree-item data-key=${key} data-action="more" class="efs-tree-more"
          >${view.tail.loading ? html`<wa-spinner></wa-spinner>` : nothing}
          ${t('files.tree.more')}</wa-tree-item
        >`;
        break;
      case 'more-failed':
        tail = html`<wa-tree-item data-key=${key} data-action="more" class="efs-tree-more"
          >${t('files.tree.moreFailed')}</wa-tree-item
        >`;
        break;
      case 'partial':
        tail = html`<wa-tree-item disabled class="efs-tree-note">${t('files.tree.partial')}</wa-tree-item>`;
        break;
      case 'failed':
        // A folder nothing had at the block read (ABSENT_PROVEN) may be new on an endpoint that
        // hasn't caught up: retried as UNKNOWN is, never said as gone or as failed (PM, 2026-12-04).
        tail =
          view.tail.code === 'UNKNOWN' || view.tail.code === 'ABSENT_PROVEN'
            ? html`<wa-tree-item data-key=${key} data-action="retry" class="efs-tree-retry"
                >${t(view.tail.code === 'ABSENT_PROVEN' ? 'files.tree.notYet' : 'files.tree.failed')}</wa-tree-item
              >`
            : html`<wa-tree-item disabled class="efs-tree-note"
                >${t('files.tree.invalid')}</wa-tree-item
              >`;
        break;
      case 'none':
        break;
    }
    // Unread (or reading): one item saying so keeps the node openable, and is replaced by what
    // the read finds.
    const reading =
      view.lazy || view.tail.kind === 'loading'
        ? html`<wa-tree-item disabled class="efs-tree-reading"
            ><wa-spinner></wa-spinner> ${t('files.list.loading')}</wa-tree-item
          >`
        : nothing;
    return html`<wa-tree-item
      data-key=${key}
      data-name=${label}
      aria-label=${[labelText(label), ...reasons.map((r) => t(REASON_BADGE[r]))].join(', ')}
      data-out-of-the-way=${reasonsAttr(reasons)}
      class=${icon === 'hard-drive' ? 'efs-tree-folder efs-drive efs-drive-in-view' : 'efs-tree-folder'}
      ?expanded=${expanded && !leaf(view)}
      ?selected=${key === current}
      @wa-expand=${(e: Event) => {
        if (!own(e)) return;
        this.#setExpanded(key, true);
        this.#read(key);
      }}
      @wa-collapse=${(e: Event) => {
        // A node read as a leaf loses its expander, and Web Awesome reports that as a collapse:
        // the person didn't close it, so it stays open. Otherwise a root with no folders in a
        // guest's Lens stays shut, and never read again, once connecting shows the person's own.
        if (own(e) && !leaf(treeView(this.#nodes.get().get(key)))) this.#setExpanded(key, false);
      }}
    >
      ${appIcon(icon)}
      ${nameLabel(key, label, icon === 'house' ? 'ltr' : 'auto', this.#t())}
      ${this.#badges(reasons)}
      ${reading}
      ${out.shown.map(({ row: f, reasons }) => {
        const path = [...at.path, { folder: f.folder, name: f.name }];
        // Below its parent's own key (the root's is "", so a root key is the names from the root).
        return this.#item(
          key + treeKey([f.name]),
          { folder: f.folder, path, ...(at.base ? { base: at.base } : {}) },
          f.name,
          current,
          'folder',
          [],
          reasons,
        );
      })}
      ${this.#leftItem(`~reveal:${key}`, out.left, more, out.needs, flags.simulated === true)}
      ${tail} ${below}
    </wa-tree-item>`;
  }

  /**
   * A shared path the person opened, under its drive's root (never beside it): one node per opened
   * path, labelled with its words below the opened path above it (pathForest). It opens the path,
   * and holds the opened paths below it. Shown open when it holds any: it lists only what was
   * opened here, never a read. (A place's own sub-folders, once a place can list them, go here
   * beside `node.children`.) Labelled as a folder is, by its name alone: no slashes around it
   * (James, 2026-12-13: "/humanode/" beside "james" read as two kinds of thing).
   */
  #pathItem(node: PathNode, current: string | undefined): unknown {
    const t = this.host.translator.t.bind(this.host.translator);
    const key = pathKey(node.path.words);
    const label = node.words.join('/');
    const reasons = this.#pathReasons.get(node.path.words.join('/')) ?? [];
    return html`<wa-tree-item
      class="efs-tree-folder efs-tree-path"
      aria-label=${[labelText(label), ...reasons.map((r) => t(REASON_BADGE[r]))].join(', ')}
      data-out-of-the-way=${reasonsAttr(reasons)}
      data-key=${key}
      data-action="path"
      data-open=${node.path.words.join('/')}
      ?expanded=${node.children.length > 0}
      ?selected=${key === current}
    >
      ${appIcon('folder')}
      ${nameLabel(key, label, 'auto', this.#t())} ${this.#badges(reasons)}
      ${node.children.map((c) => this.#pathItem(c, current))}
      ${this.#pathLeftItem(node.path.words.join('/'))}
    </wa-tree-item>`;
  }

  /** A tree item's reason badges (its name says them for assistive tech: aria-label). */
  #badges(reasons: readonly OutOfTheWay[]): unknown {
    const t = this.host.translator.t.bind(this.host.translator);
    return reasons.map(
      (r) =>
        html`<wa-badge
          variant="neutral"
          appearance="outlined"
          class="efs-out-of-the-way-badge"
          aria-hidden="true"
          >${t(REASON_BADGE[r])}</wa-badge
        >`,
    );
  }

  /** "2 hidden or system items not shown · Show" under a path's node (the root's: ""). */
  #pathLeftItem(parent: string): unknown {
    const left = this.#pathLeft.get(parent);
    if (!left) return nothing;
    return this.#leftItem(`~reveal-path:${parent}`, left.left, false, left.needs, left.simulated);
  }

  #leftItem(
    key: string,
    count: number,
    more: boolean,
    needs: readonly OutOfTheWay[],
    simulated: boolean,
  ): unknown {
    const t = this.host.translator.t.bind(this.host.translator);
    if (count === 0) return nothing;
    // Short in the narrow column: the listing's own line says the rest (so far, simulated).
    return html`<wa-tree-item
      class="efs-tree-note efs-out-of-the-way-line"
      data-key=${key}
      data-action="reveal"
      data-open=${needs.join(' ')}
      data-more=${more ? 'true' : nothing}
      data-simulated=${simulated ? 'true' : nothing}
      >${t('files.outOfTheWay.treeLeft', { count })}</wa-tree-item
    >`;
  }

  /** The "above" node's own label: what's above the walked path, in words. */
  #aboveLabel(top: TrailTop | undefined): unknown {
    const t = this.host.translator.t.bind(this.host.translator);
    const said = (word: string, hidden: string) =>
      html`<span class="efs-tree-label" aria-hidden=${word === '…' ? 'true' : nothing}>${word}</span
        ><span class="wa-visually-hidden"> ${hidden}</span>`;
    switch (top?.kind) {
      case undefined:
        return html`<wa-spinner></wa-spinner> ${t('files.list.loading')}`;
      case 'home':
        return html`${appIcon('house')}
          <span class="efs-tree-label" translate="no" dir="ltr">${shortId(top.address)}</span>`;
      case 'loop':
        return said(t('files.location.loop'), t('files.location.loopHidden'));
      case 'elsewhere':
        return said('…', t('files.location.elsewhere'));
      case 'failed':
        return html`${appIcon('rotate-right')} ${said('…', t('files.location.failed'))}`;
      default:
        return said('…', t('files.location.above'));
    }
  }

  /**
   * A folder opened by its link: beside the root, the path read above it (walked folders, each
   * opening by its link), ending at its own node, which lists its folders like any other.
   */
  #above(walk: TrailWalk, current: string | undefined): unknown {
    const first = this.nav.path.get()[0];
    if (!first) return nothing;
    const folders =
      walk.folders.length > 0 ? walk.folders : [{ folder: first.folder, name: undefined }];
    const own = folders.at(-1);
    const node = (i: number): unknown => {
      const f = folders[i];
      if (!f) return nothing;
      const label = f.name?.text ?? shortId(f.folder.directory);
      if (i === folders.length - 1) {
        return this.#item(
          linkedKey(first.folder.directory),
          { folder: own?.folder ?? first.folder, path: [first] },
          label,
          current,
        );
      }
      return html`<wa-tree-item
        class="efs-tree-folder efs-tree-walked"
        expanded
        data-key="~walked"
        aria-label=${labelText(label)}
        data-open=${f.folder.directory}
      >
        ${appIcon('folder')} ${nameLabel(`~walked:${i}`, label, 'auto', this.#t())}
        ${node(i + 1)}
      </wa-tree-item>`;
    };
    const top = walk.top;
    return html`<wa-tree-item
      class="efs-tree-above"
      expanded
      data-key="~above"
      data-action=${top?.kind === 'failed' ? 'retry-trail' : top?.kind === 'home' ? 'home' : 'none'}
      data-open=${top?.kind === 'home' ? top.address : nothing}
    >
      ${this.#aboveLabel(top)} ${node(0)}
    </wa-tree-item>`;
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    const efs = verifiedEfs(this.host.reader.get());
    if (!efs) {
      // Nothing of the drive in view can be read (yet): the drives stay, so another can be opened.
      const all = this.host.drives.get();
      if (all.length < 2) return nothing;
      return html`<wa-tree
        selection="single"
        class="efs-files-tree"
        aria-label=${t('files.navigation.label')}
        @wa-selection-change=${this.#onSelect}
      >
        ${all.map((d) => this.#driveItem(d))}
      </wa-tree>`;
    }
    const current = this.#currentKey();
    const walked = walkFor(this.nav, this.trail);
    // Every network the site sets up is a drive at the top: the one in view is the root, named by
    // its network's label, with what was opened beside it; another opens its own root.
    const drives = this.host.drives.get();
    const at = drives.findIndex((d) => d.inView);
    const before = at < 0 ? [] : drives.slice(0, at);
    const after = at < 0 ? drives.filter((d) => !d.inView) : drives.slice(at + 1);
    const rootName = drives[at]?.label ?? t('files.location.root');
    return html`<wa-tree
      selection="single"
      class="efs-files-tree"
      aria-label=${t('files.navigation.label')}
      @wa-selection-change=${this.#onSelect}
    >
      ${before.map((d) => this.#driveItem(d))}
      ${this.#item(ROOT, { folder: rootFolder(efs), path: [] }, rootName, current, 'hard-drive', [
        ...pathForest(this.#pathsShown()).map((node) => this.#pathItem(node, current)),
        // The root's marked folders left out (after #pathsShown has sorted them).
        this.#pathLeftItem(''),
      ])}
      ${this.nav.homes
        .get()
        .map((home) =>
          this.#item(
            homeKey(home.address),
            { folder: home, path: [], base: home },
            shortId(home.address),
            current,
            'house',
          ),
        )}
      ${walked ? this.#above(walked, current) : nothing}
      ${after.map((d) => this.#driveItem(d))}
    </wa-tree>`;
  }

  /** Another drive (network): choosing it opens its root. Nothing below it is read from here. */
  #driveItem(drive: Drive): unknown {
    return html`<wa-tree-item
      class="efs-drive"
      ?selected=${drive.inView}
      data-key=${`~drive:${drive.id}`}
      data-action="drive"
      data-open=${drive.id}
      data-name=${drive.label}
      aria-label=${labelText(drive.label)}
    >
      ${appIcon('hard-drive')}
      ${nameLabel(`~drive:${drive.id}`, drive.label, 'auto', this.#t())}
    </wa-tree-item>`;
  }
}
