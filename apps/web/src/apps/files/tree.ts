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
// - A shared path's node lists the folders the person's view shows there (the SDK's subFolders,
//   marked only, under the place Lens), read when it opens; the path on screen opens itself. A
//   folder mark save from this tab that settles reads the opened paths again (`marks`).

import type { Efs } from '@efs/sdk';
import type { HomeRef, ParentRef, PathRef } from '@efs/sdk/files';
import { link } from '@efs/sdk/links';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { type ReadonlySignal, state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import { appIcon } from '../../ui/icons.ts';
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
  fromSubfoldersPage,
  groupedRows,
  type SubfoldersState,
  VIEW_GROUPS,
} from './subfolders-model.ts';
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
    marks: { attribute: false },
  };
  declare host: AppHost;
  declare nav: FolderNav;
  /** The path above a folder opened by its link (folder-trail-state.ts): the tree's "above" node. */
  declare trail: TrailState | undefined;
  /** Moves each time a folder mark save from this tab settles: opened paths read again. */
  declare marks: ReadonlySignal<number> | undefined;

  /** Each opened shared path's folders, by its node key (pathKey). */
  #pathFolders = state<ReadonlyMap<string, SubfoldersState>>(new Map());
  /** Shared path nodes the person closed (one with opened paths below it starts open). */
  #closed = state<ReadonlySet<string>>(new Set());
  /** Each rendered path node's words, by its key. */
  #pathWords = new Map<string, PathRef>();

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
      const keys = trailKeys(this.nav.path.get(), this.nav.base.get());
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
    // The shared path on screen opens its node (and is read, in updated()).
    effect(scope, () => {
      const base = this.nav.base.get();
      if (base?.kind !== 'path') return;
      const key = pathKey(base.words);
      queueMicrotask(() => this.#setExpanded(key, true));
    });
    // A folder mark save settled: every path read so far reads again.
    let edits: number | undefined;
    effect(scope, () => {
      const now = this.marks?.get() ?? 0;
      const first = edits === undefined;
      edits = now;
      if (first) return;
      queueMicrotask(() => {
        for (const key of this.#pathFolders.get().keys()) this.#readPath(key, true);
      });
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
    const paths = this.#pathFolders.get();
    const duePaths = [...this.#expanded.get()].filter(
      (k) => this.#pathWords.has(k) && !paths.has(k),
    );
    if (due.length > 0 || duePaths.length > 0)
      queueMicrotask(() => {
        for (const key of due) this.#read(key);
        for (const key of duePaths) this.#readPath(key);
      });
  }

  /** Reads a shared path node's folders (once; again with `force`, or `more` for its next page). */
  #readPath(key: string, force = false, more = false): void {
    const efs = verifiedEfs(this.host.reader.get());
    const path = this.#pathWords.get(key);
    if (!efs || !path) return;
    const now = this.#pathFolders.get().get(key);
    if (!force && !more && now !== undefined && now.phase !== 'unknown') return;
    const page = more && now?.phase === 'page' && now.next ? now : undefined;
    if (more && !page) return;
    this.#runs.get(key)?.abort();
    const run = new AbortController();
    this.#runs.set(key, run);
    if (page) this.#setPath(key, { ...page, more: 'loading' });
    else if (now?.phase !== 'page') this.#setPath(key, { phase: 'loading' });
    const reader = readerOf(this.host);
    import('@efs/sdk/tags')
      .then(({ subFolders }) =>
        subFolders(efs, path.words, {
          lens: placeLens(efs, path, reader),
          groups: VIEW_GROUPS,
          counts: false,
          ...(page?.next ? { cursor: page.next } : {}),
          signal: run.signal,
        }),
      )
      .then((result) => {
        if (!run.signal.aborted) this.#setPath(key, fromSubfoldersPage(result, false, page));
      })
      .catch((error: unknown) => {
        if (run.signal.aborted) return;
        console.error(error);
        this.#setPath(key, page ? { ...page, more: 'failed' } : { phase: 'unknown' });
      });
  }

  #setPath(key: string, s: SubfoldersState): void {
    const next = new Map(this.#pathFolders.get());
    next.set(key, s);
    this.#pathFolders.set(next);
  }

  #restart(efs: Efs | undefined): void {
    for (const run of this.#runs.values()) run.abort();
    this.#runs.clear();
    this.#placed.clear();
    this.#nodes.set(new Map());
    this.#pathFolders.set(new Map());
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
      else if (action === 'path-more') this.#readPath(key, false, true);
      else if (action === 'path-retry') this.#readPath(key, true);
      else if (action === 'retry') this.#read(key, true);
      else if (action === 'retry-trail') this.trail?.retry();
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
    icon: 'folder' | 'house' = 'folder',
  ): unknown {
    const t = this.host.translator.t.bind(this.host.translator);
    this.#placed.set(key, at);
    const view = treeView(this.#nodes.get().get(key));
    const expanded = this.#expanded.get().has(key);
    const own = (e: Event) => e.target === e.currentTarget;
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
      class="efs-tree-folder"
      ?expanded=${expanded && !view.leaf}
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
        if (own(e) && !treeView(this.#nodes.get().get(key)).leaf) this.#setExpanded(key, false);
      }}
    >
      ${appIcon(icon)}
      <span class="efs-tree-label" translate="no" dir=${icon === 'house' ? 'ltr' : 'auto'}>${label}</span>
      ${reading}
      ${view.folders.map((f) => {
        const path = [...at.path, { folder: f.folder, name: f.name }];
        // Below its parent's own key (the root's is "", so a root key is the names from the root).
        return this.#item(
          key + treeKey([f.name]),
          { folder: f.folder, path, ...(at.base ? { base: at.base } : {}) },
          f.name,
          current,
        );
      })}
      ${tail}
    </wa-tree-item>`;
  }

  /**
   * A shared path the person opened, beside the root: it opens the path, and holds the opened paths
   * below it and the folders the person's view shows there (read when it opens). Each such folder
   * is a path node of its own, read in turn when opened.
   */
  #pathItem(node: PathNode, current: string | undefined): unknown {
    const t = this.host.translator.t.bind(this.host.translator);
    const key = pathKey(node.path.words);
    this.#pathWords.set(key, node.path);
    const label = node.words.join('/');
    const s = this.#pathFolders.get().get(key);
    // An opened path one word below is already a child: a folder of that word isn't listed twice.
    const opened = new Set(node.children.flatMap((c) => (c.words.length === 1 ? c.words : [])));
    const marked =
      s?.phase === 'page' ? groupedRows(s.rows).marked.filter((r) => !opened.has(r.word)) : [];
    const leaf =
      node.children.length === 0 && s?.phase === 'page' && s.finished && s.rows.length === 0;
    const expanded =
      !leaf &&
      !this.#closed.get().has(key) &&
      (this.#expanded.get().has(key) || node.children.length > 0);
    const own = (e: Event) => e.target === e.currentTarget;
    const reading =
      s === undefined || s.phase === 'loading'
        ? html`<wa-tree-item disabled class="efs-tree-reading"
            ><wa-spinner></wa-spinner> ${t('files.list.loading')}</wa-tree-item
          >`
        : nothing;
    const tail =
      s?.phase === 'unknown'
        ? html`<wa-tree-item data-key=${key} data-action="path-retry" class="efs-tree-retry"
            >${t('files.tree.failed')}</wa-tree-item
          >`
        : s?.phase === 'page' && s.more === 'failed'
          ? html`<wa-tree-item data-key=${key} data-action="path-more" class="efs-tree-more"
              >${t('files.tree.moreFailed')}</wa-tree-item
            >`
          : s?.phase === 'page' && s.next
            ? html`<wa-tree-item data-key=${key} data-action="path-more" class="efs-tree-more"
                >${s.more === 'loading' ? html`<wa-spinner></wa-spinner>` : nothing}
                ${t('files.tree.more')}</wa-tree-item
              >`
            : nothing;
    return html`<wa-tree-item
      class="efs-tree-folder efs-tree-path"
      data-key=${key}
      data-action="path"
      data-open=${node.path.words.join('/')}
      ?expanded=${expanded}
      ?selected=${key === current}
      @wa-expand=${(e: Event) => {
        if (!own(e)) return;
        this.#setClosed(key, false);
        this.#setExpanded(key, true);
        this.#readPath(key);
      }}
      @wa-collapse=${(e: Event) => {
        // A node read as a leaf loses its expander, which Web Awesome reports as a collapse.
        if (!own(e) || leaf) return;
        this.#setClosed(key, true);
        this.#setExpanded(key, false);
      }}
    >
      ${appIcon('folder')}
      <span class="efs-tree-label" translate="no" dir="auto">${`/${label}/`}</span>
      ${reading}
      ${node.children.map((c) => this.#pathItem(c, current))}
      ${marked.map((r) =>
        this.#pathItem(
          {
            path: { kind: 'path', words: [...node.path.words, r.word] },
            words: [r.word],
            children: [],
          },
          current,
        ),
      )}
      ${tail}
    </wa-tree-item>`;
  }

  #setClosed(key: string, closed: boolean): void {
    const now = this.#closed.get();
    if (now.has(key) === closed) return;
    const next = new Set(now);
    if (closed) next.add(key);
    else next.delete(key);
    this.#closed.set(next);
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
        data-open=${f.folder.directory}
      >
        ${appIcon('folder')} <span class="efs-tree-label" translate="no" dir="auto">${label}</span>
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
    if (!efs) return nothing;
    const current = this.#currentKey();
    const walked = walkFor(this.nav, this.trail);
    return html`<wa-tree
      selection="single"
      class="efs-files-tree"
      aria-label=${t('files.navigation.label')}
      @wa-selection-change=${this.#onSelect}
    >
      ${this.#item(ROOT, { folder: rootFolder(efs), path: [] }, t('files.location.root'), current)}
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
      ${pathForest(this.nav.paths.get()).map((node) => this.#pathItem(node, current))}
      ${walked ? this.#above(walked, current) : nothing}
    </wa-tree>`;
  }
}
