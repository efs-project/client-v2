// The Entries pane: the folder the person is in, listed through the SDK (folder-model.ts).
//
// - The realm's shared root is the starting folder: a stand-in parent until folders live under
//   an address. Folders opened from rows stay in this tab's memory (navigation.ts); files open by
//   their permanent link, in the Preview.
// - The Lens is the SDK's place Lens: the connected account, then the folder's owner, then the
//   default. The client never splices principals itself.
// - Every row that isn't the folder owner's says whose it is, the person's own included.
// - Nothing reads as empty unless the SDK proved it (COMPLETE); see listingNotice.
// - "Show removed" (a connected account only) lists the person's own removed entries here, each
//   with Restore (removed-list.ts). A folder is restored only with the path to it (viewPath).

import type { Efs, Lens } from '@efs/sdk';
import type { SequenceProgress } from '@efs/sdk/actions';
import type {
  EntryKind,
  EntryRef,
  FolderRef,
  FolderRow,
  ParentRef,
  RemovedRow,
} from '@efs/sdk/files';
import { link } from '@efs/sdk/links';
import { formatRealmRoute } from '../../boot/route.ts';
import { createScope, type OwnerScope } from '../../platform/scope.ts';
import { FOLDER_LAYOUTS } from '../../platform/settings/model.ts';
import type { AppHost } from '../../shell/apps.ts';
import { draftKey } from '../../shell/drafts.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { placeKey, touchesOf } from '../../shell/save-hold.ts';
import { saveOutcome } from '../../shell/save-outcome.ts';
import { type RowSave, rowSave, SHOW_SAVE_EVENT } from '../../shell/save-row-state.ts';
import { unsettled } from '../../shell/saves-state.ts';
import { effect } from '../../state/effect.ts';
import { type ReadonlySignal, state } from '../../state/signals.ts';
import { EfsElement, html, live, nothing, repeat } from '../../ui/element.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { messageParts } from '../../ui/message-parts.ts';
import { NO_RECORD } from '../../ui/outcome.ts';
import { person, personAvatar } from '../../ui/person-element.ts';
import { tRich } from '../../ui/rich.ts';
import { labelParts, labelText, plainVisible, visible } from '../../ui/visible-text.ts';
import type { AppIcon } from '../../ui/wa/icon-ids.ts';
import { tooltip, tooltipId } from '../../ui/wa/tooltip.ts';
import { type Composer, newFileKey } from './compose.ts';
import {
  type DataEntry,
  type DataTypeId,
  entriesOf,
  type PlaceServices,
  titleParts,
  typeOf,
} from './data-types.ts';
import {
  createsOf,
  type DataViewSpec,
  FILES_VIEW,
  homedElsewhere,
  loadsPictures,
  visibleEntries,
} from './data-views.ts';
import {
  continueListing,
  type FolderReads,
  type FoldersShown,
  listingNotice,
  newFolderPath,
  placeLens,
  pollLens,
  rootFolder,
  type ShownListing,
  startListing,
  withFolders,
} from './folder-model.ts';
import type {
  ComposeDetail,
  EfsFolderSave,
  FolderAsk,
  FolderSavedDetail,
  SelectedEntry,
} from './folder-save.ts';
import {
  browserDecodeSize,
  createLimiter,
  createTileReads,
  galleryTile,
  TILE_DEFAULT_MAX_BYTES,
  TILE_DEFAULT_MAX_PIXELS,
  TILE_DEFAULT_READS_AT_ONCE,
  TILE_SVG_DEFAULT_MAX_BYTES,
  type TilePolicy,
  type TileRequest,
  tileRequest,
} from './gallery-model.ts';
import { lensToggle } from './lens-toggle.ts';
import { moveOf, pendingCreates, showsEffect, touchesListing } from './listing-sync.ts';
import {
  hasFlagSource,
  joinLeft,
  type LeftOut,
  type OutOfTheWay,
  outOfTheWayNamed,
  type PageFlags,
  pageFlagsOf,
  rowRef,
  showOf,
  sortOut,
  withOutOfTheWay,
} from './out-of-the-way.ts';
import {
  changeFor,
  incompleteNotice,
  leftOutLine,
  outOfTheWayMenu,
  reasonBadges,
  reasonsAttr,
} from './out-of-the-way-view.ts';
import type { EfsFilesPollStart } from './poll-start.ts';
import { choiceFiles } from './poll-start-model.ts';
import { nameCollator, SORT_ORDERS, type SortOrder, sortRows } from './sort.ts';
import { declaredMediaType, UPLOAD_MAX_MB, uploadMediaType } from './upload-model.ts';
import { authorLabel, authorWho } from './who.ts';
import { type WikiPages, wikiOf } from './wiki-page.ts';
import { placeName, wikiWritable, writeWikiPage } from './wiki-write.ts';

/**
 * The largest file read for an upload: past this it isn't read into memory at all (the SDK's own
 * limits, far lower today, refuse what it can't save, in the review).
 */

import { markOnce } from '../../platform/marks.ts';
import { readFloorReset } from '../../shell/read-floor.ts';
import { fileSize } from '../../ui/file-size.ts';
import {
  featuredFile,
  featuredReading,
  featuredRevision,
  featuredRow,
  RevisionFiles,
  withFeaturedFirst,
} from './featured.ts';
import { type FolderNav, ownerOf, parentKey, sameParent, viewPath } from './navigation.ts';
import { readerReady } from './notice.ts';
import type { ObjectKindState } from './object-kind.ts';
import { PlaceKeys, realmOf, writesAt } from './place-keys.ts';
import { createPlaceServicesHub, type PlaceServicesHub, servicesKey } from './place-services.ts';
import { hasFrontPoll, type PlaceSettings } from './place-settings.ts';
import type { RestoreRemovedDetail } from './removed-list.ts';
import { addressLinkLine, fileLink, followMove, linkState, waitsForName } from './target.ts';
import type { TaggedHere } from './topic-model.ts';

const loadReads = async (): Promise<FolderReads> => {
  const { listFolder } = await import('@efs/sdk/files');
  return { listFolder };
};

export type KindFilter = 'all' | 'folder' | 'file' | 'other';
const KINDS: Readonly<Record<KindFilter, readonly EntryKind[] | undefined>> = {
  all: undefined,
  folder: ['folder'],
  file: ['file'],
  other: ['other', 'invalid'],
};
const FILTER_LABEL: Readonly<Record<KindFilter, MessageId>> = {
  all: 'files.filter.all',
  folder: 'files.filter.folders',
  file: 'files.filter.files',
  other: 'files.filter.other',
};
const SORT_LABEL: Readonly<Record<SortOrder, MessageId>> = {
  listed: 'files.sort.listed',
  name: 'files.sort.name',
  nameDesc: 'files.sort.nameDesc',
  recent: 'files.sort.recent',
  kind: 'files.sort.kind',
  size: 'files.sort.size',
};
const KIND_LABEL: Readonly<Record<EntryKind, MessageId>> = {
  folder: 'files.kind.folder',
  file: 'files.kind.file',
  other: 'files.kind.other',
  invalid: 'files.kind.invalid',
};

type PaneState = ShownListing;

/** Each create action's class (what the tests and the a11y checks find it by). */
const CREATE_CLASS: Readonly<Record<string, string>> = {
  folder: 'efs-new-folder',
  text: 'efs-new-file',
  readme: 'efs-readme-write',
  upload: 'efs-upload',
  poll: 'efs-start-poll',
  videoLink: 'efs-new-video-link',
};

/**
 * The main region at most this wide, in rem, is a phone's (issue 130), the panes as tabs: each list
 * row is one line, its actions behind the row's "More" menu (the card's), and "Show removed" is in
 * the kind filter's menu. Its pair in app.css is `@container efs-main (max-width: 30rem)`, which
 * tightens the View buttons and the toolbar. The main region, not the listing: a phone up to
 * 480 px wide is one (a 430 px one's listing is wider than a desktop's Data pane beside the
 * Preview), and a desktop's panes, however narrow, keep their row buttons.
 */
export const COMPACT_MAIN_REM = 30;

/** The places unsettled saves touch (`placeKey`), each with those saves, newest first. */
type Pending = ReadonlyMap<string, readonly SequenceProgress[]>;

/** One of the person's own rows, selected: what it is, and the folder it is when it's one. */
interface SelectedItem extends SelectedEntry {
  readonly moving?: FolderRef;
}

/** A removal saved from here: its save, and the entries (folders flagged, for Restore). */
interface Removal {
  readonly sequenceId: string;
  readonly entries: readonly SelectedEntry[];
  /** Removed and blocked (a mask): Restore also unblocks. */
  readonly blocked: boolean;
  /** Someone else's entry the place's owner blocked here (a lone block): Unblock undoes it. */
  readonly other?: boolean;
}

/**
 * What the listing on screen was read for: the place, its owner, the kinds shown and the reader.
 * One builder for the load effect and for Try again, so a retry never reads twice (PM 2026-12-09).
 */
/**
 * The route is an address with names below it (`#/0x…/Docs/a.txt`). Such a link never stays once
 * it opens something (a file or folder opens by its own link): while it is the route, it is
 * being looked up or leads nowhere, and no place's entries belong under it.
 */
function namesBelowAddress(location: ReturnType<AppHost['location']['get']>): boolean {
  const l = linkState(location);
  return l.status === 'home' && l.names.length > 0;
}

function listingKey(
  efs: Efs | undefined,
  folder: ParentRef | undefined,
  kind: string,
  reader: string | undefined,
): string | undefined {
  return efs && folder
    ? `${parentKey(folder)}|${ownerOf(folder) ?? ''}|${kind}|${reader ?? ''}`
    : undefined;
}

export class EfsFilesListing extends EfsElement {
  static override properties = {
    host: { attribute: false },
    nav: { attribute: false },
    object: { attribute: false },
    composer: { attribute: false },
    shown: { attribute: false },
    suspended: { attribute: false },
    dataView: { attribute: false },
    settings: { attribute: false },
    wikiPages: { attribute: false },
    services: { attribute: false },
    folders: { attribute: false },
    folderNamed: { attribute: false },
    othersLeft: { attribute: false },
    taggedHere: { attribute: false },
    showTagged: { attribute: false },
    showFeaturedPoll: { attribute: false },
  };
  declare host: AppHost;
  declare nav: FolderNav;
  /** What the route's object link names (a folder lists here). */
  declare object: ObjectKindState;
  /** "New text file": the file being written (the Preview shows its editor). */
  declare composer: Composer | undefined;
  /** Where this pane publishes what it lists (the other panes find its wiki page and polls here). */
  declare shown: { set(s: ShownListing | undefined): void } | undefined;
  /** True while the Entries pane shows a tag or an address instead: nothing is read here. */
  declare suspended: { get(): boolean } | undefined;
  /** The Data View in use: which entries show, and how (data-views.ts). Files when unset. */
  declare dataView: ReadonlySignal<DataViewSpec> | undefined;
  /** The place's settings (place-settings.ts): whether a front-page poll already decides here. */
  declare settings: PlaceSettings | undefined;
  /** The folder's wiki page, whatever this pane lists (wiki-page.ts). */
  declare wikiPages: WikiPages | undefined;
  /** The places' shared services (place-services.ts): the Selected item reads through them too. */
  declare services: PlaceServicesHub | undefined;
  /** Opens the place's featured poll in Governance: the featured row's "Chosen by vote". */
  declare showFeaturedPoll: (() => void) | undefined;
  /** What the Folders group beside this listing shows (subfolders.ts); none when unset. */
  declare folders: ReadonlySignal<FoldersShown> | undefined;
  /** Whether the Folders group's shared folder of this word is hidden or system (subfolders.ts). */
  declare folderNamed: ((word: string) => readonly OutOfTheWay[]) | undefined;
  /**
   * What the groups beside it leave out (Folders, Paths under this one): on this listing's one
   * count line in the Files view.
   */
  declare othersLeft: readonly ReadonlySignal<LeftOut>[] | undefined;
  /**
   * What is tagged at this place, as the Tagged View has read it (topic.ts): an empty Files at a
   * shared path links to it (the Tagged tab's own switch, `showTagged`).
   */
  declare taggedHere: ReadonlySignal<TaggedHere | undefined> | undefined;
  declare showTagged: (() => void) | undefined;

  #state = state<PaneState | undefined>(undefined);
  #kind = state<KindFilter>('all');
  /**
   * The types homed in another View that the person asked to see here too (Files' "Polls"):
   * listed as the files they are. Off by default.
   */
  #also = state<ReadonlySet<DataTypeId>>(new Set());
  /** The order rows are shown in (sort.ts): only the rows read so far; nothing is read for it. */
  #sort = state<SortOrder>('listed');
  #scope: OwnerScope | undefined;
  #run: OwnerScope | undefined;
  #loaded: string | undefined;
  /** The route's link the trail last followed (see nav.arrive). */
  /** The route link and its answer the trail last followed (see the arrival step). */
  #arrived: string | undefined;
  #efs: Efs | undefined;
  /** Which file each featured poll's winning revision belongs to (featured.ts), as read. */
  #revisionFiles = new RevisionFiles(async (revision) => {
    const efs = this.#efs;
    if (!efs) return undefined;
    const { openFile } = await import('@efs/sdk/files');
    const opened = await openFile(efs, { kind: 'revision', recordId: revision as never });
    // Read: the file, or no file's revision here (kept as none). Not answered: tried again.
    if (opened.status === 'PRESENT') return opened.file.file;
    return opened.status === 'UNKNOWN' ? undefined : null;
  });
  /** The realm the listing is in (network, chain, deployment): a change starts at its root. */
  #realm: string | undefined;
  /** How far each save touching the folder on screen has been listed again for. */
  #synced = new Map<string, 'committed' | 'final'>();
  /** Saves whose rename or move of the open file the address has followed (once each). */
  #followed = new Set<string>();
  /** A removal sent from here, until its save is complete (or fails). */
  #pendingRemoval: Removal | undefined;
  /** Places' chain keys, kept per network (place-keys.ts); a failed one says why writes are off. */
  #placeKeys = new PlaceKeys(() => realmOf(this.host.network.get()));
  /**
   * The entry the person removed here, offered back with Restore (this tab only): shown only once
   * the removal's save is complete, and cleared if it fails or the network undoes it.
   */
  #removed = state<Removal | undefined>(undefined);
  /** "Show removed": the person's own removed entries in the folder on screen. */
  #showRemoved = state(false);
  /** Whether the main region is a phone's width (COMPACT_MAIN_REM): measured, never guessed. */
  #compact = state(false);
  /** Bumped when a save touching the folder on screen lands, so the removed list reads again. */
  #removedGeneration = state(0);
  /**
   * The person's own entries selected in the folder on screen, by name: Move and Remove act on
   * them all in one review (one plan, all or nothing). Cleared when the folder changes.
   */
  #selected = state<ReadonlyMap<string, SelectedItem>>(new Map());
  /** Why the last upload didn't start (several files, or one too large to read). */
  #uploadNote = state<'files.upload.oneAtATime' | 'files.upload.tooBig' | undefined>(undefined);
  /**
   * What last took focus in this pane. A re-read can replace its row (a rename, a move or a
   * removal landing) after a dialog has given focus back to it: focus then drops to the page.
   */
  #focused: Element | undefined;
  /** The row that last held focus: a dialog's trigger gone from it, focus goes back to it. */
  #focusedRow: Element | undefined;
  /** The rows on screen that are out of the way but shown (out-of-the-way.ts): drawn dimmed. */
  #reasons = new WeakMap<FolderRow, readonly OutOfTheWay[]>();
  /** The selected page on screen and its flags: "already here" before a create or replace. */
  #flagged: { folder: ParentRef; rows: readonly FolderRow[]; flags: PageFlags } | undefined;
  /** The folder tiles were last read for (a change is a new visit; TileReads.newVisit). */
  #visit: string | undefined;
  /**
   * The tiles' read slots: the Settings number at once (TILE_DEFAULT_READS_AT_ONCE); none starting
   * while a vote is in hand (AppHost.holdTiles), so its reads never queue behind tiles; and the
   * queue dropped whenever the Media View is not showing (#picturesShowing).
   */
  #tileLimiter = createLimiter(
    () => this.host.listingPictures?.get().readsAtOnce ?? TILE_DEFAULT_READS_AT_ONCE,
    () => this.host.tilesHeld?.get() ?? false,
    () => !this.#picturesShowing(),
  );
  /** The tiles' picture reads, shared by every tile in the pane (gallery-model.ts). */
  #tiles = createTileReads(
    async () => {
      const { openFile, readBytes } = await import('@efs/sdk/files');
      return { openFile, readBytes };
    },
    this.#tileLimiter,
    browserDecodeSize,
  );
  /** The reader's settings and media policy (the Preview's media gate), as tiles ask them. */
  get #tilePolicy(): TilePolicy {
    const pictures = this.host.listingPictures?.get();
    return {
      on: pictures?.on ?? true,
      maxBytes: pictures?.maxBytes ?? TILE_DEFAULT_MAX_BYTES,
      maxSvgBytes: pictures?.maxSvgBytes ?? TILE_SVG_DEFAULT_MAX_BYTES,
      maxPixels: pictures?.maxPixels ?? TILE_DEFAULT_MAX_PIXELS,
      gated: (key) => this.nav.gated.get().has(key),
    };
  }
  /**
   * Whether picture reads may start now: the View is one that loads pictures (data-views.ts
   * loadsPictures, the Media View) and this listing is on the page and drawn (not hidden, nor
   * inside a hidden pane). Read at each start: anything else drops the waiting reads.
   */
  #picturesShowing(): boolean {
    return (
      loadsPictures(this.#view()) &&
      this.isConnected &&
      !this.hidden &&
      (typeof this.checkVisibility !== 'function' || this.checkVisibility())
    );
  }

  protected override createRenderRoot() {
    return this;
  }

  #resize: ResizeObserver | undefined;

  /**
   * The main region's width (a phone's): measured where layout is done, so the first frame drawn
   * at that width already has its rows' menus. Watched while connected (the panes move it between
   * tabs and columns); 0 wide (not laid out) keeps what it had.
   */
  override connectedCallback(): void {
    super.connectedCallback();
    if (typeof ResizeObserver === 'undefined') return;
    this.#resize = new ResizeObserver(([entry]) => {
      const width = entry?.contentRect.width ?? 0;
      if (width <= 0) return;
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      this.#compact.set(width <= COMPACT_MAIN_REM * rem);
    });
    this.#resize.observe(this.closest('main.efs-main') ?? this);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#resize?.disconnect();
    this.#resize = undefined;
  }

  start(scope: OwnerScope): void {
    this.#scope = scope;
    this.addEventListener(
      'focusin',
      (event) => {
        this.#focused = event.target as Element;
        // The row focus is in; a dialog (opened from it) keeps the one it came from.
        const target = event.target as Element;
        const row = target.closest('efs-files-listing li.efs-entry');
        if (row && this.contains(row)) this.#focusedRow = row;
        else if (!target.closest('wa-dialog')) this.#focusedRow = undefined;
      },
      { signal: scope.signal },
    );
    // Focus left for nothing while its element stays (a click on the page's background, or
    // another window): a later re-read removing that element isn't a loss, so focus isn't taken.
    // Checked a moment later: Chromium fires focusout as it removes the focused element, while
    // the element is still connected.
    this.addEventListener(
      'focusout',
      (event) => {
        if (event.relatedTarget !== null) return;
        const left = event.target as Element;
        setTimeout(() => {
          if (left.isConnected && this.#focused === left) this.#focused = undefined;
        });
      },
      { signal: scope.signal },
    );
    effect(scope, () => {
      const s = this.#state.get();
      queueMicrotask(() => this.shown?.set(s));
    });
    // A vote put down, a new number of reads at once, or another View: tiles waiting may start,
    // or (the Media View no longer showing) are dropped.
    effect(scope, () => {
      this.host.tilesHeld?.get();
      this.host.listingPictures?.get().readsAtOnce;
      this.#view();
      queueMicrotask(() => this.#tileLimiter.wake());
    });
    // A file renamed since it was opened: the Preview, its "Save a copy" and the tab title follow
    // the name this listing shows now (FolderNav.relist).
    effect(scope, () => {
      const s = this.#state.get();
      if (s?.phase !== 'page') return;
      const rows = s.rows.flatMap((row) =>
        row.kind === 'file' && row.target?.kind === 'file'
          ? [{ subject: row.target.subject, name: row.name }]
          : [],
      );
      queueMicrotask(() => this.nav.relist(rows));
    });
    // The file open by its name here (`#/humanode/pm-pass.md`), renamed or moved by the person's
    // own save: the address follows, in place (replace, so Back never returns to the dead name),
    // at the point the Preview's name follows: this listing's re-read after the save is committed
    // shows it (the relist above runs on the same state). A rename by another account, seen only
    // in a re-read, is in no save of this browser's journal, so the address stays (links.md). An
    // object link never moves.
    effect(scope, () => {
      const s = this.#state.get();
      const efs = verifiedEfs(this.host.reader.get());
      const location = this.host.location.get();
      const opened = this.object.kind.get();
      if (s?.phase !== 'page' || !efs || location.kind !== 'realm') return;
      if (opened.status !== 'file' || !opened.named) return;
      const key = this.#keyOf(s.folder);
      if (!key) return;
      const subject = opened.named.subject;
      const l = linkState(location);
      for (const p of this.host.saving.saves.get()) {
        if (this.#followed.has(p.sequenceId)) continue;
        if (!p.final && !(p.total > 0 && p.committed === p.total)) continue;
        const move = moveOf(p.effect, subject, key);
        if (!move) continue;
        if (!showsEffect(p.effect, key, s.rows, efs.lens.principalOf(p.account as never))) continue;
        const stays = move.toFolder.toLowerCase() === key.toLowerCase();
        const to = followMove(l, subject, move, stays);
        if (to === undefined) continue;
        this.#followed.add(p.sequenceId);
        const from = location.link;
        queueMicrotask(() => {
          const now = this.host.location.get();
          if (now.kind !== 'realm' || now.link !== from) return;
          // The new name opens the file it holds, never a lookup that may lag the save.
          if (stays) this.nav.rememberSaved(to, subject);
          this.host.openLink(to, { replace: true });
        });
      }
    });
    effect(scope, () => {
      if (this.suspended?.get()) return;
      const efs = verifiedEfs(this.host.reader.get());
      this.#efs = efs;
      // A different realm (network, chain, deployment): back to its root, and an open save dialog
      // closes (what it planned was for the old one). The same realm's reader session opening
      // again (a gateway added from Settings or the dialog) keeps the folder and the dialog.
      const realm = realmOf(this.host.network.get());
      if (realm !== this.#realm) {
        this.#realm = realm;
        queueMicrotask(() => {
          this.nav.back(0);
          this.nav.reachedStart(undefined);
          this.querySelector<EfsFolderSave>('efs-files-folder-save')?.dismiss();
          this.querySelector<EfsFilesPollStart>('efs-files-poll-start')?.dismiss();
        });
      }
      // Lists only while the person browses: at the realm's root, at a folder's link, at a file's
      // name link (beside its path, or the root), or once they have done one of these in this tab.
      // A file's object link opened fresh reads nothing here.
      const location = this.host.location.get();
      const atRoot = location.kind === 'realm' && location.link === '';
      const named = this.object.kind.get();
      // The trail follows the URL when the URL changes (a reload, a shared link, Back, the
      // breadcrumb), once its link's kind is known: back along the trail to the folder it names,
      // a trail of its own for a folder off it, none at the root. Only then: a click changes the
      // trail and the URL one after the other, and the URL left behind is never acted on again.
      // Keyed on the link's answer too: a link that read as not found yet (or unknown) may answer
      // a folder after Try again, and the trail goes there then.
      const routeLink = location.kind === 'realm' ? location.link : undefined;
      // A file by its readable link named at the shared root (no path, PM 2026-12-17): the root is
      // its place, as at `#/`, in the app and when the link is opened fresh. A file opened by a
      // link that names no place (an object or revision link: no `named`) is still a link alone.
      const rootNamed =
        named.status === 'file' && named.named !== undefined && named.named.at === undefined;
      const arrival =
        routeLink === undefined
          ? undefined
          : `${routeLink}|${named.status === 'folder' ? named.folder.directory.toLowerCase() : named.status}`;
      if (efs && arrival !== this.#arrived && named.status !== 'pending') {
        this.#arrived = arrival;
        const arrivedAt = named.status === 'folder' ? named.folder : undefined;
        // An address: its entries are listed, and the trail starts there.
        if (named.status === 'home') queueMicrotask(() => this.nav.arriveHome(named.home));
        // A shared path: its named entries are listed, and the trail starts there.
        else if (named.status === 'path') queueMicrotask(() => this.nav.arrivePath(named.path));
        // A file by its readable link at a path: that path is listed beside it.
        else if (named.status === 'file' && named.named?.at) {
          const at = named.named.at;
          queueMicrotask(() => this.nav.arrivePath(at));
        } else if (atRoot || rootNamed || arrivedAt) {
          queueMicrotask(() => this.nav.arrive(arrivedAt));
        }
      }
      if ((atRoot || rootNamed) && !this.nav.browsing.get()) {
        queueMicrotask(() => this.nav.startBrowsing());
      }
      // A name link still being looked up: what it opens (a file beside its path, a folder, or the
      // path below) decides what is listed, so nothing is read until it answers (a read of the
      // place left behind, in the link's new Lens, would be thrown away).
      if (waitsForName(linkState(location), named)) return;
      const browsing =
        atRoot ||
        named.status === 'folder' ||
        named.status === 'home' ||
        named.status === 'path' ||
        (named.status === 'file' && named.named !== undefined) ||
        this.nav.browsing.get();
      // An address with names below it that hasn't opened (still looking, or the names lead
      // nowhere): no place is listed, the last one browsed included (the Preview says why).
      const folder = browsing && !namesBelowAddress(location) ? this.#folder(efs) : undefined;
      const kind = this.#kind.get();
      const reader = this.#reader();
      const key = listingKey(efs, folder, kind, reader);
      if (key === this.#loaded) return;
      this.#loaded = key;
      queueMicrotask(() => this.#load(efs, folder, kind));
    });
    // Any save touching the folder on screen, or a new version of a file listed there (its size
    // changes), from here, another tab, or resumed by the banner: list again once every part is
    // committed, and again once it's final.
    effect(scope, () => {
      const s = this.#state.get();
      // Saves name a folder by its record, an address by its padded word (once read).
      const dir = s?.phase === 'page' ? this.#keyOf(s.folder) : undefined;
      const rows = s?.phase === 'page' ? s.rows : [];
      for (const p of this.host.saving.saves.get()) {
        this.#watchRemoval(p);
        if (!dir || !touchesListing(p.effect, dir, rows)) continue;
        const stage = p.final
          ? 'final'
          : p.total > 0 && p.committed === p.total
            ? 'committed'
            : undefined;
        if (!stage || this.#synced.get(p.sequenceId) === stage) continue;
        if (this.#synced.get(p.sequenceId) === 'final') continue;
        this.#synced.set(p.sequenceId, stage);
        const { effect: saved, account } = p;
        queueMicrotask(() => {
          this.#removedGeneration.set(this.#removedGeneration.get() + 1);
          void this.#listAgainFor(saved, account);
        });
      }
    });
  }

  /**
   * Lists again after a save, and once more (up to three times) while the answer doesn't show it
   * yet: the endpoint answered from a block before the save (a lagging RPC).
   */
  async #listAgainFor(saved: SequenceProgress['effect'], account: string, attempt = 0) {
    await this.#retry();
    const s = this.#state.get();
    const efs = this.#efs;
    if (s?.phase !== 'page' || !efs || this.#kind.get() !== 'all' || attempt >= 3) return;
    const me = efs.lens.principalOf(account as never);
    const key = this.#keyOf(s.folder);
    if (!key || showsEffect(saved, key, s.rows, me)) return;
    setTimeout(() => void this.#listAgainFor(saved, account, attempt + 1), 1500);
  }

  /** The removal notice follows its save: shown when complete, gone if it fails or is undone. */
  #watchRemoval(p: SequenceProgress): void {
    const pending = this.#pendingRemoval;
    const shown = this.#removed.get();
    const failed = (o: ReturnType<typeof saveOutcome>) =>
      o.kind === 'abandoned' ||
      o.kind === 'expired' ||
      o.kind === 'not-through' ||
      o.kind === 'undone' ||
      o.kind === 'undone-checking' ||
      o.kind === 'changed' ||
      o.kind === 'reverted';
    if (pending?.sequenceId === p.sequenceId) {
      if (p.state === 'COMPLETE') {
        this.#pendingRemoval = undefined;
        queueMicrotask(() => this.#removed.set(pending));
      } else if (failed(saveOutcome(p))) {
        this.#pendingRemoval = undefined;
      }
    }
    if (shown?.sequenceId === p.sequenceId && (p.state !== 'COMPLETE' || failed(saveOutcome(p)))) {
      queueMicrotask(() => this.#removed.set(undefined));
    }
  }

  /** The folder dialog: New folder, Rename, Remove and Restore (from a click). */
  #ask(ask: FolderAsk): void {
    const dialog = this.querySelector<EfsFolderSave>('efs-files-folder-save');
    dialog?.open(ask);
  }

  /**
   * Restore for an entry of the folder on screen. A folder needs the path to it from the root, so
   * the SDK can check it never lands inside itself: unknown for a folder opened by its link, and
   * then there is no ask (the caller says why: files.restore.needsPath).
   */
  #restoreAsk(entries: readonly SelectedEntry[], blocked = false): FolderAsk | undefined {
    const efs = this.#efs;
    const via = efs
      ? viewPath(this.nav.path.get(), this.nav.base.get() ?? rootFolder(efs))
      : undefined;
    if (!via && entries.some((e) => e.isFolder)) return undefined;
    return {
      kind: 'restore',
      entries: entries.map((e) => ({
        entry: e.entry,
        ...(e.isFolder && via ? { via } : {}),
        ...(blocked ? { blocked: true } : {}),
      })),
    };
  }

  /** Why a removed row's Restore (or Unblock) can't be taken now, if it can't. */
  #unrestorable(folder: ParentRef, row: RemovedRow, pending: Pending) {
    const key = placeKey(this.#keyOf(folder), row.name);
    if (pending.has(key ?? '')) return 'files.pending' as const;
    if (row.last !== 'KNOWN') return undefined;
    const entry = { folder, name: row.name };
    return this.#restoreAsk([{ entry, isFolder: row.target.kind === 'folder' }])
      ? undefined
      : ('files.restore.needsPath' as const);
  }

  #onRestoreRemoved = (event: Event): void => {
    event.stopPropagation();
    const { folder, row, action } = (event as CustomEvent<RestoreRemovedDetail>).detail;
    const entry = { folder, name: row.name };
    // A lone block of someone else's entry has nothing of yours to put back: Unblock it.
    if (action === 'unhide') {
      if (row.last === 'NEVER_BOUND') this.#ask({ kind: 'unhide', entries: [entry] });
      return;
    }
    if (row.last !== 'KNOWN') return;
    const ask = this.#restoreAsk(
      [{ entry, isFolder: row.target.kind === 'folder' }],
      row.state === 'MASKED',
    );
    if (ask) this.#ask(ask);
  };

  /** The name the place now shown goes by: its row's name, the address's, or the root's. */
  #folderName(): string {
    return placeName(this.nav, this.host.translator.t('files.location.root'));
  }

  /** Whether `author` is the connected account. */
  #isMine(author: string): boolean {
    const reader = this.#reader();
    return (
      reader !== undefined &&
      this.#efs?.lens.principalOf(reader as never).toLowerCase() === author.toLowerCase()
    );
  }

  /** The (folder, name) places the unsettled saves of this tab's journal touch, with those saves. */
  #pending(): Pending {
    const places = new Map<string, SequenceProgress[]>();
    for (const p of this.host.saving.saves.get()) {
      if (!unsettled(p)) continue;
      const touches = touchesOf(p.effect);
      if (touches.kind !== 'places') continue;
      for (const key of touches.keys) {
        const at = places.get(key);
        if (at) at.push(p);
        else places.set(key, [p]);
      }
    }
    return places;
  }

  /**
   * What a row says about the saves at its place: the worst state among them, in the banner's
   * words. One that isn't just "Saving" offers Show, which takes the person to its row in the
   * banner: the banner scrolls away with the page, so a save that needs them says so here too.
   * Show's name is one whole message that begins with its visible word (WCAG 2.5.3), so a
   * translation can put the verb where its language does; wa-button drops aria-label.
   */
  #saveState(saves: readonly SequenceProgress[] | undefined) {
    const row: RowSave | undefined = saves && rowSave(saves, this.host.saving.saves.get());
    if (!row) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    // No live role: the shell says each change once, in the banner's words (shell.md).
    return html`<span class="efs-entry-saving" data-level=${row.level}
        >${row.level === 'saving' ? nothing : appIcon('triangle-exclamation')}${t(row.id, row.values)}</span
      >${
        row.level === 'saving'
          ? nothing
          : html`<wa-button
              size="s"
              appearance="plain"
              class="efs-entry-show-save"
              @click=${() =>
                this.dispatchEvent(
                  new CustomEvent(SHOW_SAVE_EVENT, {
                    detail: row.sequenceId,
                    bubbles: true,
                    composed: true,
                  }),
                )}
              ><span aria-hidden="true">${t('files.pending.show')}</span
              ><span class="wa-visually-hidden">${t('files.pending.showName')}</span></wa-button
            >`
      }`;
  }

  /** The place listed: the last folder opened, else the trail's start (an address, or the root). */
  /** Whether `folder` (the one read) is the one navigation is on now. */
  #onScreen(folder: ParentRef): boolean {
    return sameParent(folder, this.#folder(this.#efs));
  }

  #folder(efs: Efs | undefined): ParentRef | undefined {
    if (!efs) return undefined;
    return this.nav.path.get().at(-1)?.folder ?? this.nav.base.get() ?? rootFolder(efs);
  }

  /** Who is reading: the connected account, whatever network the wallet is on. */
  #reader(): string | undefined {
    return this.host.saving.readingAccount.get();
  }

  /**
   * When a link's name wasn't at its parent and this sub-path opened instead, empty: says so, so a
   * reader who typed `readme.md` for `README.md` isn't left at an empty place (PM 2026-12-09). A
   * path with entries needs no word on it (a start link `#/guide` is just guide/).
   */
  #notNamedLine(folder: ParentRef, t: Translator['t']) {
    const n = this.nav.notNamed.get();
    if (!n || folder.kind !== 'path' || folder.words.join('/') !== n.words.join('/'))
      return nothing;
    return html`<p class="efs-entries-notice efs-entries-not-named" role="status">
      ${
        n.parent
          ? tRich(t, 'files.path.notNamed', {
              name: labelParts(n.name),
              parent: labelParts(`/${n.parent.join('/')}/`),
            })
          : tRich(t, 'files.path.notNamedRoot', { name: labelParts(n.name) })
      }
    </p>`;
  }

  #lens(efs: Efs, folder: ParentRef): Lens {
    return placeLens(efs, folder, this.#reader());
  }

  /**
   * A place's chain key on the network in view, as saves' effects name it: a folder's record, an
   * address's padded word, a shared path's topic id. Undefined until an address's or path's is read.
   */
  #keyOf = (p: ParentRef): string | undefined => this.#placeKeys.keyOf(p);

  #load(efs: Efs | undefined, folder: ParentRef | undefined, kind: KindFilter): Promise<void> {
    if (efs && folder) void this.#placeKeys.read(efs, folder);
    // Another folder: what was selected there isn't here.
    const selected = this.#selected.get();
    const parent = selected.values().next().value?.entry.folder;
    if (parent && !sameParent(parent, folder)) this.#selected.set(new Map());
    this.#run?.dispose();
    this.#run = undefined;
    if (!efs || !folder || !this.#scope || this.#scope.signal.aborted) {
      this.#state.set(undefined);
      return Promise.resolve();
    }
    const run = this.#scope.child();
    this.#run = run;
    // A re-read of the same folder keeps its rows on screen until it answers (no flash of
    // "Reading…"). Another folder's never stay: they'd be shown, and acted on (an upload went to
    // the folder before), under this folder's name.
    const shown = this.#state.get();
    if (shown?.phase !== 'page' || !sameParent(shown.folder, folder))
      this.#state.set({ phase: 'loading' });
    const kinds = KINDS[kind];
    return loadReads()
      .then((reads) =>
        startListing(
          reads,
          efs,
          folder,
          { lens: this.#lens(efs, folder), ...(kinds ? { kinds } : {}) },
          run.signal,
        ),
      )
      .then((s) => {
        if (!s || run.signal.aborted) return;
        this.#state.set(s);
        // The first rows (or an honest empty or unknown) are on screen: the budget's end point.
        markOnce('efs:listing-listed');
      })
      .catch((error: unknown) => {
        if (run.signal.aborted) return;
        console.error(error);
        this.#state.set({ phase: 'load-failed' });
        markOnce('efs:listing-listed');
      });
  }

  #more(): void {
    const s = this.#state.get();
    const efs = this.#efs;
    const run = this.#run;
    if (s?.phase !== 'page' || !efs || !run || !s.next) return;
    const kinds = KINDS[this.#kind.get()];
    this.#state.set({ ...s, more: { status: 'loading' } });
    loadReads()
      .then((reads) =>
        continueListing(
          reads,
          efs,
          s,
          { lens: this.#lens(efs, s.folder), ...(kinds ? { kinds } : {}) },
          run.signal,
        ),
      )
      .then((next) => {
        if (next && !run.signal.aborted) this.#state.set(next);
      })
      .catch((error: unknown) => {
        if (run.signal.aborted) return;
        console.error(error);
        this.#state.set({ phase: 'load-failed' });
      });
  }

  #retry(): Promise<void> {
    const efs = this.#efs;
    const folder = this.#folder(efs);
    const kind = this.#kind.get();
    this.#loaded = listingKey(efs, folder, kind, this.#reader());
    return this.#load(efs, folder, kind);
  }

  /**
   * Whether this tab keeps an unsaved edit of the row's file: the editor's own store, under the
   * editor's own key (the file's object-link route, drafts.ts `draftKey`), never guessed from a
   * time. Reads the store's count so a keep or a discard re-renders the row.
   */
  #hasDraft(row: FolderRow): boolean {
    const location = this.host.location.get();
    if (location.kind !== 'realm' || row.target?.kind !== 'file') return false;
    this.host.saving.drafts.count.get();
    const kept = this.host.saving.drafts.get(
      draftKey(location.realm, link({ kind: 'object', subject: row.target.subject })),
    );
    return kept !== undefined && !('create' in kept);
  }

  /** "Write the wiki page": wiki.md, written in the Selected item's editor, as "New text file" is. */
  async #writeWikiPage(s: Extract<PaneState, { phase: 'page' }>): Promise<void> {
    const location = this.host.location.get();
    if (location.kind !== 'realm') return;
    await writeWikiPage(this.composer, this.#efs, s, this.#folderName(), location.link);
  }

  /** The Data View in use (Files when none is given). */
  #view(): DataViewSpec {
    return this.dataView?.get() ?? FILES_VIEW;
  }

  /** A row, drawn by its entry's type (data-types.ts), with this listing's standard row to hand. */
  #draw(
    row: FolderRow,
    folder: ParentRef,
    pending: Pending,
    lens: Lens | undefined,
    view: DataViewSpec,
    featured = false,
  ) {
    const entry: DataEntry = { row, type: typeOf(row) };
    const efs = this.#efs;
    const location = this.host.location.get();
    return entry.type.row(entry, {
      host: this.host,
      efs,
      folder,
      place: parentKey(folder),
      lensFor: (author) =>
        efs ? pollLens(efs, folder, author as never, this.#reader()) : undefined,
      select: () => this.#select(row, folder, lens),
      services: this.#servicesFor(folder),
      standard: () =>
        this.#row(
          row,
          folder,
          pending,
          lens,
          view.layout === 'grid' ||
            (view.layout === 'rows' && this.host.folderView.get().layout === 'icons'),
          featured,
          loadsPictures(view),
        ),
      selected:
        location.kind === 'realm' &&
        row.target?.kind === 'file' &&
        this.nav.nameFor(row.target.subject) === row.name &&
        location.link === fileLink(folder, row.name, row.target.subject),
      layout: view.layout,
    });
  }

  /** The services the place's rows share (place-services.ts), with the Selected item. */
  #servicesFor(folder: ParentRef): PlaceServices {
    const key = servicesKey(parentKey(folder), this.#reader(), this.#efs !== undefined);
    if (this.services) return this.services.at(key);
    // Alone (a unit test): one hub of its own.
    this.#ownHub ??= createPlaceServicesHub(this.#scope ?? createScope());
    return this.#ownHub.at(key);
  }

  #ownHub: PlaceServicesHub | undefined;

  /**
   * The featured row's mark: "Chosen by vote", a plain button that opens the poll in Governance
   * (as the Wiki's line does). Its name says which item and what it opens, read once with the row.
   */
  #featuredMark(t: Translator['t'], row: FolderRow) {
    return html`<wa-button
      size="s"
      appearance="plain"
      class="efs-entry-featured"
      @click=${() => this.showFeaturedPoll?.()}
      >${t('files.featured.mark')}<span class="wa-visually-hidden">${t('files.featured.markFor', { name: labelText(row.name) })}</span></wa-button
    >`;
  }

  /**
   * The row the place's featured poll puts first (featured.ts), among the rows shown: none until
   * its winner's file is known (from a row showing that revision, else a read, bounded per visit:
   * `visit` is the folder's read on screen).
   */
  #featured(rows: readonly FolderRow[], folder: ParentRef, visit: object): FolderRow | undefined {
    const revision = featuredRevision(this.settings?.settingFor(parentKey(folder), 'featured'));
    if (revision === undefined) return undefined;
    const byHead = featuredFile(rows, revision, undefined);
    const file =
      byHead ?? featuredFile(rows, revision, this.#revisionFiles.fileOf(visit, revision));
    return featuredRow(rows, file);
  }

  /** Selects a row: its link opens (in the Selected item pane), as its name's link does. */
  #select(row: FolderRow, folder: ParentRef, lens: Lens | undefined): void {
    const target = row.target;
    if (row.kind === 'folder' && target?.kind === 'folder') {
      this.nav.open({ folder: target, name: row.name });
      this.host.openLink(link({ kind: 'object', subject: target.directory as never }));
      return;
    }
    if (row.kind !== 'file' || target?.kind !== 'file') return;
    if (lens) this.nav.rememberLens(target.subject, lens);
    this.nav.rememberName(target.subject, row.name);
    this.host.openLink(fileLink(folder, row.name, target.subject));
  }

  /**
   * Files at a shared path with nothing named there, and things tagged at it: a link to them ("4
   * tagged things"), which opens the Tagged View as its tab does. From what that View already read.
   */
  #taggedLink(id: string, view: DataViewSpec, t: Translator['t']) {
    const here = this.taggedHere?.get();
    if (id !== 'files.path.empty' || view.id !== FILES_VIEW.id || !here || !this.showTagged)
      return nothing;
    const show = this.showTagged;
    return html` <wa-button
      size="s"
      appearance="plain"
      variant="brand"
      class="efs-entries-tagged"
      @click=${() => show()}
      >${t(here.more ? 'files.path.taggedMore' : 'files.path.tagged', { count: here.count })}</wa-button
    >`;
  }

  /** "yours", "0x12…ab's", or nothing for the folder owner's own rows. */
  #whose(row: FolderRow, owner: string | undefined, card = false) {
    const t = this.host.translator.t.bind(this.host.translator);
    const author = row.author.toLowerCase();
    const reader = this.#reader();
    const mine =
      reader !== undefined && this.#efs?.lens.principalOf(reader as never).toLowerCase() === author;
    // A list row leaves out the place's own owner (the location names them). A card names them
    // too when it isn't you: its "Add to my view" needs a subject beside it (James, 2026-12-13:
    // in the grid the author wasn't shown at all).
    if (card) return nothing;
    if (owner && author === owner.toLowerCase() && (!card || mine)) return nothing;
    return html`<span class="efs-entry-whose"
      >${
        mine
          ? t('files.whose.yours')
          : messageParts(
              t,
              'files.whose.author',
              {},
              {
                author: person({
                  ...authorWho(this.#efs, row.author, undefined, this.host.names.get()),
                  size: 'inline',
                  translator: this.host.translator,
                }),
              },
            )
      }</span
    >`;
  }

  /**
   * A card's one "more" menu (James, 2026-12-14: "the file cards aren't great"): who added it
   * (its name; its picture is the card's corner), then what the row's buttons do in the list, each
   * calling the same handler: Tag, Rename, Move and Remove on one's own entry; Block for the
   * place's owner; adding or removing the author from one's view. The author's picture sits in
   * the card's corner, its name in its accessible name and tooltip.
   */
  #cardMenu(
    row: FolderRow,
    entry: EntryRef,
    can: {
      readonly tag: FolderRow['target'] | undefined;
      readonly own: boolean;
      readonly block: boolean;
      readonly saving: boolean;
    },
    corner = true,
  ) {
    const t = this.host.translator.t.bind(this.host.translator);
    const efs = this.#efs;
    const reader = this.#reader();
    const author = row.author.toLowerCase();
    const mine =
      reader !== undefined && efs?.lens.principalOf(reader as never).toLowerCase() === author;
    const name = efs ? authorLabel(efs, row.author, undefined, this.host.names.get()) : undefined;
    const who = mine
      ? t('files.whose.yours')
      : name
        ? t('files.card.addedBy', { author: labelText(name) })
        : undefined;
    const list = this.host.lens.list.get();
    const inView = list?.includes(author) ?? false;
    const lens = efs && list && !mine && name !== undefined;
    const avatarId = tooltipId('efs-card-author', row.name);
    const disabled = can.saving || this.host.saving.hosting.shared;
    return html`<span class="efs-entry-actions efs-card-actions">
      ${
        who && corner
          ? html`<span class="efs-card-author" id=${avatarId}
              >${personAvatar(authorWho(efs, row.author, undefined, this.host.names.get()).address)}<span
                class="wa-visually-hidden"
                >${who}</span
              ></span
            >${tooltip(avatarId, who)}`
          : nothing
      }
      <wa-dropdown
        class="efs-card-menu"
        @wa-select=${(event: CustomEvent<{ item: HTMLElement & { value?: string } }>) => {
          const value = event.detail.item.value;
          if (value === 'tag' && can.tag && (can.tag.kind === 'file' || can.tag.kind === 'folder'))
            this.#ask({ kind: 'tag', targets: [can.tag], names: [row.name] });
          else if (value === 'rename') this.#ask({ kind: 'rename', from: entry });
          else if (value === 'move')
            this.#ask({
              kind: 'move',
              entries: [
                row.kind === 'folder' && row.target?.kind === 'folder'
                  ? { entry, moving: row.target }
                  : { entry },
              ],
              start: this.nav.path.get(),
            });
          else if (value === 'remove')
            this.#ask({
              kind: 'remove',
              entries: [{ entry, isFolder: row.kind === 'folder' }],
              folderName: this.#folderName(),
              hide: false,
            });
          else if (value === 'block')
            this.#ask({ kind: 'hide', entries: [entry], folderName: this.#folderName() });
          else if (value === 'lens' && name !== undefined)
            void (inView ? this.host.lens.remove(author, name) : this.host.lens.add(author, name));
        }}
      >
        <wa-button slot="trigger" size="s" appearance="plain" class="efs-card-more"
          >${appIcon('ellipsis')}<span class="wa-visually-hidden"
            >${t('files.card.more', { name: labelText(row.name) })}</span
          ></wa-button
        >
        ${who ? html`<div class="efs-card-menu-who" translate="no">${who}</div>` : nothing}
        ${
          can.tag
            ? html`<wa-dropdown-item value="tag" class="efs-card-tag" ?disabled=${disabled}
                ><span slot="icon">${appIcon('tag')}</span>${t('files.card.tag')}</wa-dropdown-item
              >`
            : nothing
        }
        ${
          can.own
            ? html`<wa-dropdown-item value="rename" class="efs-card-rename" ?disabled=${can.saving}
                  ><span slot="icon">${appIcon('pen-to-square')}</span>${t('files.card.rename')}</wa-dropdown-item
                ><wa-dropdown-item value="move" class="efs-card-move" ?disabled=${can.saving}
                  ><span slot="icon">${appIcon('file-export')}</span>${t('files.card.move')}</wa-dropdown-item
                ><wa-dropdown-item value="remove" class="efs-card-remove" ?disabled=${can.saving}
                  ><span slot="icon">${appIcon('trash')}</span>${t('files.card.remove')}</wa-dropdown-item
                >`
            : nothing
        }
        ${
          can.block
            ? html`<wa-dropdown-item value="block" class="efs-card-block" ?disabled=${can.saving}
                ><span slot="icon">${appIcon('ban')}</span>${t('files.card.block')}</wa-dropdown-item
              >`
            : nothing
        }
        ${
          lens
            ? html`<wa-dropdown-item value="lens" class="efs-card-lens"
                ><span slot="icon">${appIcon(inView ? 'user-minus' : 'user-plus')}</span>${t(
                  inView ? 'lens.remove' : 'lens.add',
                  { name: labelText(name) },
                )}</wa-dropdown-item
              >`
            : nothing
        }
      </wa-dropdown>
    </span>`;
  }

  /**
   * A Media View tile's picture box: an image entry's own picture (read when the tile nears the
   * viewport, while the Media View shows) or, for any other entry, its type icon in the same box.
   */
  #galleryBox(request: TileRequest | undefined, icon: AppIcon) {
    return html`<efs-files-gallery-thumb
      class="efs-gallery-box"
      .efs=${this.#efs}
      .request=${request}
      .tiles=${this.#tiles}
      .icon=${icon}
    ></efs-files-gallery-thumb>`;
  }

  #row(
    row: FolderRow,
    folder: ParentRef,
    pending: Pending,
    lens: Lens | undefined,
    card = false,
    featured = false,
    gallery = false,
  ) {
    const t = this.host.translator.t.bind(this.host.translator);
    // The Media View's tile (gallery: data-views.ts loadsPictures): the row's own picture box.
    // Every other View, the Files icons included, keeps its plain type icon and reads nothing.
    const glyph = (icon: AppIcon) => {
      if (!gallery || !card) return appIcon(icon);
      const thumbnail = galleryTile(
        { row, type: typeOf(row) },
        { services: this.#servicesFor(folder) },
      );
      return this.#galleryBox(tileRequest(thumbnail, row, this.#tilePolicy), icon);
    };
    const saves = pending.get(placeKey(this.#keyOf(folder), row.name) ?? '');
    const saving = saves !== undefined;
    // Writes need the place's chain key: an address's is read lazily (its entries are read-only
    // here until it is).
    const writable = this.#keyOf(folder) !== undefined;
    const meta = html`<span class="efs-entry-meta efs-quiet">
      <span>${t(typeOf(row).label)}</span>
      ${row.size !== undefined ? html`<span>${fileSize(row.size)}</span>` : nothing}
      ${this.#whose(row, ownerOf(folder), card)}
      ${
        this.#hasDraft(row)
          ? html`<span class="efs-entry-unsaved-note efs-entry-draft">${t('files.list.unsavedEdit')}</span>`
          : nothing
      }
      ${this.#saveState(saves)}
      ${featured ? this.#featuredMark(t, row) : nothing}
    </span>`;
    // Rename and Remove only on the person's own entries (another author's is theirs to change).
    // Tag on anyone's file or folder: a tag is the tagger's own statement about it.
    const entry: EntryRef = { folder, name: row.name };
    const tagTarget =
      row.kind === 'invalid'
        ? undefined
        : row.target?.kind === 'file' || row.target?.kind === 'folder'
          ? row.target
          : undefined;
    const tag = tagTarget
      ? html`<wa-button
          id=${tooltipId('efs-entry-tag', row.name)}
          size="s"
          appearance="plain"
          class="efs-entry-tag"
          ?disabled=${saving || this.host.saving.hosting.shared}
          @click=${() => this.#ask({ kind: 'tag', targets: [tagTarget], names: [row.name] })}
          >${appIcon('tag', t('files.tag.buttonFor', { name: labelText(row.name) }))}</wa-button
        >${tooltip(tooltipId('efs-entry-tag', row.name), tRich(t, 'files.tag.buttonFor', { name: labelParts(row.name) }))}`
      : nothing;
    // Block on someone else's entry, for the place's owner only: a block is the owner's own entry
    // at that name, which hides the other one for anyone whose view puts the owner first (the
    // address's or folder's owner, cleaning up what others put there). Any row, "other" and invalid
    // included: a block masks the name's place, never reading what the entry points at (the SDK
    // plans it from the Lens's heads there), and junk is what an owner most wants gone.
    const owner = ownerOf(folder);
    const block =
      writable && owner !== undefined && this.#isMine(owner) && !this.#isMine(row.author)
        ? html`<wa-button
            id=${tooltipId('efs-entry-block', row.name)}
            size="s"
            appearance="plain"
            class="efs-entry-block"
            ?disabled=${saving}
            @click=${() =>
              this.#ask({ kind: 'hide', entries: [entry], folderName: this.#folderName() })}
            >${appIcon('ban', t('files.hide.button', { name: labelText(row.name) }))}</wa-button
          >${tooltip(tooltipId('efs-entry-block', row.name), tRich(t, 'files.hide.button', { name: labelParts(row.name) }))}`
        : nothing;
    // A card, or a list row at a phone's width (issue 130): one "More" menu holds what the row's
    // buttons do, so the row is one line. The list row's author is in its facts already: no corner
    // picture.
    const compact = !card && this.#compact.get();
    const actions =
      card || compact
        ? this.#cardMenu(
            row,
            entry,
            {
              tag: tagTarget,
              own: writable && this.#isMine(row.author) && row.kind !== 'invalid',
              block:
                writable && owner !== undefined && this.#isMine(owner) && !this.#isMine(row.author),
              saving,
            },
            card,
          )
        : writable && this.#isMine(row.author) && row.kind !== 'invalid'
          ? html`<span class="efs-entry-actions wa-cluster wa-gap-0">
            ${tag}
            <wa-button
              id=${tooltipId('efs-entry-rename', row.name)}
              size="s"
              appearance="plain"
              class="efs-entry-rename"
              ?disabled=${saving}
              @click=${() => this.#ask({ kind: 'rename', from: entry })}
              >${appIcon('pen-to-square', t('files.rename.button', { name: labelText(row.name) }))}</wa-button
            >${tooltip(tooltipId('efs-entry-rename', row.name), tRich(t, 'files.rename.button', { name: labelParts(row.name) }))}
            <wa-button
              id=${tooltipId('efs-entry-move', row.name)}
              size="s"
              appearance="plain"
              class="efs-entry-move"
              ?disabled=${saving}
              @click=${() =>
                this.#ask({
                  kind: 'move',
                  entries: [
                    row.kind === 'folder' && row.target?.kind === 'folder'
                      ? { entry, moving: row.target }
                      : { entry },
                  ],
                  start: this.nav.path.get(),
                })}
              >${appIcon('file-export', t('files.move.button', { name: labelText(row.name) }))}</wa-button
            >${tooltip(tooltipId('efs-entry-move', row.name), tRich(t, 'files.move.button', { name: labelParts(row.name) }))}
            <wa-button
              id=${tooltipId('efs-entry-remove', row.name)}
              size="s"
              appearance="plain"
              class="efs-entry-remove"
              ?disabled=${saving}
              @click=${() =>
                this.#ask({
                  kind: 'remove',
                  entries: [{ entry, isFolder: row.kind === 'folder' }],
                  folderName: this.#folderName(),
                  hide: false,
                })}
              >${appIcon('trash', t('files.remove.button', { name: labelText(row.name) }))}</wa-button
            >${tooltip(tooltipId('efs-entry-remove', row.name), tRich(t, 'files.remove.button', { name: labelParts(row.name) }))}
          </span>`
          : html`<span class="efs-entry-actions wa-cluster wa-gap-0">
            ${tag} ${block} ${lensToggle(this.host, this.#efs, row.author, `row:${row.name}`)}
          </span>`;
    // Its type's title (a poll's question, a file's name); its line held while that is read.
    const title = typeOf(row).title(
      { row, type: typeOf(row) },
      { services: this.#servicesFor(folder) },
    );
    const name =
      title.status === 'ready'
        ? html`<span
            class="efs-entry-name"
            translate="no"
            dir="auto"
            title=${plainVisible(titleParts(title))}
            >${visible(titleParts(title), t)}</span
          >`
        : html`<span class="efs-entry-name efs-title-pending" aria-busy="true"
            ><span class="wa-visually-hidden" translate="no" dir="auto">${visible(labelParts(row.name), t)}</span></span
          >`;
    const target = row.target;
    let open: unknown;
    if (row.kind === 'folder' && target?.kind === 'folder') {
      open = html`<button
        type="button"
        class="efs-entry-open"
        @click=${() => {
          // The trail first (so the breadcrumb names it), then the folder's own link in the URL.
          this.nav.open({ folder: target, name: row.name });
          this.host.openLink(link({ kind: 'object', subject: target.directory as never }));
        }}
      >
        ${glyph('folder')} ${name}${reasonBadges(t, this.#reasons.get(row) ?? [], t(typeOf(row).label))}
      </button>`;
    } else if (row.kind === 'file' && target?.kind === 'file') {
      const location = this.host.location.get();
      // A clean link: the Lens this row was shown in travels in the tab's memory, not the URL, so a
      // copied link never carries the person's trust list. At a shared path, the file's readable
      // link (`humanode/README.md`, PM 2026-12-09); else, or for a name it can't be written with,
      // its object link.
      const place = this.#state.get();
      const objectLink = fileLink(
        place?.phase === 'page' ? place.folder : undefined,
        row.name,
        target.subject,
      );
      const href =
        location.kind === 'realm' ? formatRealmRoute(location.realm, objectLink) : undefined;
      open = html`<a
        class="efs-entry-open"
        href=${href ?? nothing}
        @click=${(event: MouseEvent) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
          event.preventDefault();
          if (lens) this.nav.rememberLens(target.subject, lens);
          this.nav.rememberName(target.subject, row.name);
          this.host.openLink(objectLink);
        }}
        >${glyph(typeOf(row).icon)} ${name}${reasonBadges(t, this.#reasons.get(row) ?? [], t(typeOf(row).label))}</a
      >`;
    } else {
      // Other and invalid rows are shown, never opened as something they aren't.
      open = html`<span class="efs-entry-open">${glyph('circle-info')} ${name}</span>`;
    }
    const select =
      writable && this.#isMine(row.author) && row.kind !== 'invalid'
        ? html`<input
            type="checkbox"
            class="efs-entry-select"
            aria-label=${t('files.select.one', { name: labelText(row.name) })}
            .checked=${this.#selected.get().has(row.name)}
            ?disabled=${saving}
            @change=${(event: Event) =>
              this.#toggle(
                {
                  entry,
                  isFolder: row.kind === 'folder',
                  ...(row.kind === 'folder' && row.target?.kind === 'folder'
                    ? { moving: row.target }
                    : {}),
                },
                (event.target as HTMLInputElement).checked,
              )}
          />`
        : nothing;
    return html`<li
      class="efs-entry"
      data-kind=${row.kind}
      data-out-of-the-way=${reasonsAttr(this.#reasons.get(row) ?? [])}
    >
      ${select} ${open} ${meta} ${actions}
    </li>`;
  }

  /**
   * "Show" on the count line: turns that reason's switch on (saved on this device), and puts focus
   * on the view menu that holds it, since the line and its button go.
   */
  /**
   * The Data pane's one count line: this listing's rows left out, and in the Files view its
   * Folders group's too ("9 hidden or system items not shown · Show"), and one incomplete notice.
   */
  #leftOutLine(
    t: Translator['t'],
    view: DataViewSpec,
    out: {
      readonly left: number;
      readonly needs: readonly OutOfTheWay[];
      readonly incomplete: boolean;
    },
    more: boolean,
    simulated: boolean,
  ) {
    const own: LeftOut = {
      left: out.left,
      needs: out.needs,
      more,
      simulated,
      incomplete: out.incomplete,
    };
    const all =
      view.id === FILES_VIEW.id
        ? (this.othersLeft ?? []).reduce((sum, other) => joinLeft(sum, other.get()), own)
        : own;
    return html`${leftOutLine(t, all, all.more, all.simulated, (reasons) => this.#reveal(reasons))}
    ${incompleteNotice(t, all.incomplete)}`;
  }

  #reveal(reasons: readonly OutOfTheWay[]): void {
    void this.host.setFolderView(changeFor(reasons));
    this.querySelector<HTMLElement>('.efs-out-of-the-way-button')?.focus();
  }

  /**
   * Whether an item already at this name in this folder is out of the way (from the whole
   * selected page on screen, shown or not): the create and rename dialogs say so with Reveal.
   */
  outOfTheWayAt = (folder: ParentRef, name: string): readonly OutOfTheWay[] => {
    const page = this.#flagged;
    if (!page || !sameParent(page.folder, folder)) return [];
    const entry = outOfTheWayNamed(page.rows, (r) => r.name, rowRef, page.flags, name);
    if (entry.length > 0) return entry;
    // A shared folder of that word, in the Folders group beside this listing.
    return this.folderNamed?.(name) ?? [];
  };

  /** Reveal from a create or rename dialog: the switches, saved on this device. */
  revealOutOfTheWay = (reasons: readonly OutOfTheWay[]): void => {
    void this.host.setFolderView(changeFor(reasons));
  };

  /** Selects or unselects one of the person's own rows. */
  #toggle(item: SelectedItem, on: boolean): void {
    const next = new Map(this.#selected.get());
    if (on) next.set(item.entry.name, item);
    else next.delete(item.entry.name);
    this.#selected.set(next);
  }

  /** "N selected · Move… · Remove · Clear selection": one review for the whole selection. */
  #selectionBar() {
    const t = this.host.translator.t.bind(this.host.translator);
    const items = [...this.#selected.get().values()];
    if (items.length === 0) return nothing;
    return html`<div class="wa-cluster wa-gap-s efs-selection">
      <span role="status">${t('files.select.count', { count: items.length })}</span>
      <wa-button
        size="s"
        class="efs-selection-move"
        @click=${() =>
          this.#ask({
            kind: 'move',
            entries: items.map((x) =>
              x.moving ? { entry: x.entry, moving: x.moving } : { entry: x.entry },
            ),
            start: this.nav.path.get(),
          })}
        ><span slot="start">${appIcon('file-export')}</span>${t('files.select.move')}</wa-button
      >
      <wa-button
        size="s"
        class="efs-selection-remove"
        @click=${() =>
          this.#ask({
            kind: 'remove',
            entries: items.map((x) => ({ entry: x.entry, isFolder: x.isFolder })),
            folderName: this.#folderName(),
            hide: false,
          })}
        ><span slot="start">${appIcon('trash')}</span>${t('files.select.remove')}</wa-button
      >
      <wa-button
        size="s"
        appearance="plain"
        class="efs-selection-clear"
        @click=${() => this.#selected.set(new Map())}
        >${t('files.select.clear')}</wa-button
      >
    </div>`;
  }

  /** List or icons: the Folder view's layout, the person's own on this device (feedback 1). */
  #layoutSwitch() {
    const t = this.host.translator.t.bind(this.host.translator);
    const layout = this.host.folderView.get().layout;
    return html`<wa-radio-group
      class="efs-entries-layout"
      size="s"
      orientation="horizontal"
      .value=${layout}
      @change=${(event: Event) => {
        const value = (event.target as HTMLElement & { value: string }).value;
        const next = FOLDER_LAYOUTS.find((l) => l === value);
        if (next && next !== this.host.folderView.get().layout) {
          void this.host.setFolderView({ layout: next });
        }
      }}
    >
      <span slot="label" class="wa-visually-hidden">${t('files.layout.label')}</span>
      <wa-radio appearance="button" value="list" class="efs-entries-layout-list"
        >${appIcon('list')}<span class="wa-visually-hidden">${t('files.layout.list')}</span></wa-radio
      >
      <wa-radio appearance="button" value="icons" class="efs-entries-layout-icons"
        >${appIcon('table-cells-large')}<span class="wa-visually-hidden"
          >${t('files.layout.icons')}</span
        ></wa-radio
      >
    </wa-radio-group>`;
  }

  /**
   * Kind: a filter button with a menu, one kind at a time. While a filter is on, the button shows
   * a dot and the kind it keeps, so the state is on screen without opening anything. At a phone's
   * width (`removed`) the menu also holds "Show removed", the toolbar's switch elsewhere, so the
   * toolbar is one row (issue 130).
   */
  #filter(removed = false) {
    const t = this.host.translator.t.bind(this.host.translator);
    const kind = this.#kind.get();
    const on = kind !== 'all';
    return html`<wa-dropdown
      class="efs-entries-filter"
      @wa-select=${(
        event: CustomEvent<{ item: HTMLElement & { value?: string; checked?: boolean } }>,
      ) => {
        const { item } = event.detail;
        if (item.dataset.removed !== undefined) {
          this.#showRemoved.set(!this.#showRemoved.get());
          return;
        }
        const also = item.dataset.also;
        if (also !== undefined) {
          const next = new Set(this.#also.get());
          if (next.has(also)) next.delete(also);
          else next.add(also);
          this.#also.set(next);
          return;
        }
        // One kind at a time: the chosen one stays checked, the others follow the state.
        item.checked = true;
        const value = item.value as KindFilter | undefined;
        if (value && value in KINDS) this.#kind.set(value);
      }}
    >
      <wa-button
        slot="trigger"
        size="s"
        appearance=${on ? 'filled-outlined' : 'outlined'}
        with-caret
        class="efs-entries-filter-button"
        ?data-on=${on}
        ><span slot="start">${appIcon('filter')}</span>${
          on
            ? html`<span class="efs-filter-dot" aria-hidden="true"></span><span class="efs-filter-current"
                  >${t(FILTER_LABEL[kind])}</span
                ><span
                  class="wa-visually-hidden"
                  >, ${t('files.filter.menu')}</span
                >`
            : html`<span class="wa-visually-hidden">${t('files.filter.allShown')}</span>`
        }</wa-button
      >
      <h3 class="efs-menu-heading">${t('files.filter.label')}</h3>
      ${(Object.keys(KINDS) as KindFilter[]).map(
        (k) =>
          html`<wa-dropdown-item
            type="checkbox"
            value=${k}
            class="efs-filter-option"
            .checked=${live(k === kind)}
            >${t(FILTER_LABEL[k])}</wa-dropdown-item
          >`,
      )}
      ${homedElsewhere(this.#view()).map(
        (type) =>
          html`<wa-dropdown-item
            type="checkbox"
            value=${`also-${type.id}`}
            data-also=${type.id}
            class="efs-filter-also"
            .checked=${live(this.#also.get().has(type.id))}
            >${t(type.id === 'poll' ? 'files.filter.polls' : type.label)}</wa-dropdown-item
          >`,
      )}
      ${
        removed
          ? html`<wa-divider></wa-divider
              ><wa-dropdown-item
                type="checkbox"
                value="removed"
                data-removed
                class="efs-filter-removed"
                .checked=${live(this.#showRemoved.get())}
                >${t('files.removed.toggle')}</wa-dropdown-item
              >`
          : nothing
      }
    </wa-dropdown>`;
  }

  /** Sort: a small menu button that shows the order in use ("As listed ▾"). */
  #sorter() {
    const t = this.host.translator.t.bind(this.host.translator);
    const order = this.#sort.get();
    return html`<wa-dropdown
      class="efs-entries-sort"
      @wa-select=${(
        event: CustomEvent<{ item: HTMLElement & { value?: string; checked?: boolean } }>,
      ) => {
        const { item } = event.detail;
        item.checked = true;
        const value = SORT_ORDERS.find((o) => o === item.value);
        if (value) this.#sort.set(value);
      }}
    >
      <wa-button
        slot="trigger"
        size="s"
        appearance="outlined"
        with-caret
        class="efs-entries-sort-button"
        ><span slot="start">${appIcon('arrow-down-wide-short')}</span>${
          // At a phone's width the order is said, not shown (issue 130): another than "As listed"
          // shows the filter's dot. Wider, the order is written on the button.
          order !== 'listed' && this.#compact.get()
            ? html`<span class="efs-filter-dot" aria-hidden="true"></span>`
            : nothing
        }<span class="efs-sort-current"
          >${t(SORT_LABEL[order])}</span
        ><span
          class="wa-visually-hidden"
          >, ${t('files.sort.menu')}</span
        ></wa-button
      >
      <h3 class="efs-menu-heading">${t('files.sort.label')}</h3>
      ${SORT_ORDERS.map(
        (o) =>
          html`<wa-dropdown-item
            type="checkbox"
            value=${o}
            class="efs-sort-option"
            .checked=${live(o === order)}
            >${t(SORT_LABEL[o])}</wa-dropdown-item
          >`,
      )}
    </wa-dropdown>`;
  }

  /**
   * Add: one menu for what makes something here (New folder, New text file, Upload a file, Start a
   * poll). What isn't available here stays listed, with its reason in the item, and can be reached
   * by the arrow keys (aria-disabled; choosing it does nothing and the menu stays open).
   */
  #addMenu(folder: ParentRef, s: Extract<PaneState, { phase: 'page' }> | undefined) {
    const t = this.host.translator.t.bind(this.host.translator);
    // The folder is the path (James, 2026-12-13): New folder at the root or a shared path makes a
    // path folder (planNewFolder). The app no longer makes owned folder objects, so inside one (or
    // at an address) it isn't offered, with its reason.
    const path = newFolderPath(folder);
    const noFolder = path === undefined;
    // What this View makes: its types' create actions (data-views.ts createsOf). "Write the wiki page"
    // only where every page read says the place has none (wiki-page.ts: one on a later page, or
    // filtered out here, isn't missed), at a folder or a shared path (an address's page is its
    // owner's business).
    const noReadme =
      s !== undefined &&
      wikiWritable({ folder: s.folder }, wikiOf(this.wikiPages, s).status !== 'none');
    const creates = createsOf(this.#view()).filter((c) => c.id !== 'readme' || noReadme);
    if (creates.length === 0) return nothing;
    const run = (id: string) => {
      switch (id) {
        case 'folder':
          if (path)
            this.#ask({ kind: 'createFolder', folder, folderName: this.#folderName(), path });
          break;
        case 'text':
          this.#ask({
            kind: 'createFile',
            folder,
            folderName: this.#folderName(),
            ...(s?.unregistered ? { newPath: true } : {}),
          });
          break;
        case 'upload':
          this.querySelector<HTMLInputElement>('input.efs-upload-input')?.click();
          break;
        case 'videoLink':
          this.#ask({
            kind: 'videoLink',
            folder,
            folderName: this.#folderName(),
            ...(s?.unregistered ? { newPath: true } : {}),
          });
          break;
        case 'poll':
          this.#startPoll(folder, s);
          break;
        case 'readme':
          if (s) void this.#writeWikiPage(s);
          break;
      }
    };
    // One action: a button of its own ("Start a poll"), not a menu of one.
    const [only] = creates;
    if (creates.length === 1 && only && !(only.id === 'folder' && noFolder)) {
      return html`<wa-button
        size="s"
        variant="brand"
        class=${`efs-add efs-add-only ${CREATE_CLASS[only.id] ?? ''}`}
        @click=${() => run(only.id)}
        ><span slot="start">${appIcon(only.icon)}</span>${t(only.label)}</wa-button
      >`;
    }
    return html`<wa-dropdown
      class="efs-add-menu"
      @wa-select=${(event: CustomEvent<{ item: HTMLElement & { value?: string } }>) => {
        const { item } = event.detail;
        if (item.dataset.unavailable !== undefined) {
          event.preventDefault();
          return;
        }
        if (item.value) run(item.value);
      }}
    >
      <wa-button slot="trigger" size="s" variant="brand" with-caret class="efs-add"
        ><span slot="start">${appIcon('plus')}</span>${t('files.add.button')}</wa-button
      >
      ${creates.map((c) => {
        const unavailable = c.id === 'folder' && noFolder;
        return html`<wa-dropdown-item
          value=${c.id}
          class=${CREATE_CLASS[c.id] ?? ''}
          ?data-unavailable=${unavailable}
          ><span slot="icon">${appIcon(c.icon)}</span>${t(c.label)}${
            unavailable
              ? html`<span class="efs-add-reason efs-no-new-folder">${t('files.path.noNewFolderObject')}</span>`
              : nothing
          }</wa-dropdown-item
        >`;
      })}
    </wa-dropdown>`;
  }

  #content() {
    const t = this.host.translator.t.bind(this.host.translator);
    // Why nothing can be read is the Data pane's head's to say (entry.ts `entries`), once.
    if (!readerReady(this.host)) return nothing;
    const s = this.#state.get();
    const retry = () => this.#retry();
    const location = this.host.location.get();
    const browsing = this.nav.browsing.get() || (location.kind === 'realm' && location.link === '');
    if (!browsing) {
      // A link is open (a file's, say), or nothing is yet (the app's own route, no realm).
      const opened = location.kind === 'realm' && location.link !== '';
      return html`<div class="wa-stack wa-gap-s efs-listing">
        <p class="efs-quiet">${t(opened ? 'files.list.notBrowsing' : 'files.list.nothingOpen')}</p>
        <div>
          <wa-button size="s" class="efs-entries-browse" @click=${() => this.host.openLink('')}
            ><span slot="start">${appIcon('folder')}</span>${t('files.list.browse')}</wa-button
          >
        </div>
      </div>`;
    }
    const below = addressLinkLine(linkState(location), this.object.kind.get());
    if (below === 'looking') {
      return html`<div class="efs-listing">
        <p class="efs-quiet" role="status"><wa-spinner></wa-spinner> ${t('files.list.loading')}</p>
      </div>`;
    }
    if (below) {
      return html`<div class="wa-stack wa-gap-s efs-listing">
        <p class="efs-quiet efs-entries-no-place" role="status">
          ${t(below === 'nowhere' ? 'files.list.linkNotPlace' : 'files.list.linkUnread')}
        </p>
        <div>
          <wa-button size="s" class="efs-entries-browse" @click=${() => this.host.openLink('')}
            ><span slot="start">${appIcon('folder')}</span>${t('files.list.browse')}</wa-button
          >
        </div>
      </div>`;
    }
    let body: unknown;
    if (!s || s.phase === 'loading') {
      body = html`<p class="efs-quiet" role="status">
        <wa-spinner></wa-spinner> ${t('files.list.loading')}
      </p>`;
    } else if (s.phase === 'load-failed') {
      body = html`<wa-callout variant="danger">
        <p>${t('files.preview.failed')}</p>
      </wa-callout>`;
    } else if (s.phase !== 'page') {
      const code =
        s.phase === 'absent' ? 'ABSENT_PROVEN' : s.phase === 'invalid' ? 'INVALID' : 'UNKNOWN';
      body = html`<efs-outcome
        .kind=${'read'}
        .code=${code}
        .reason=${s.phase === 'absent' ? NO_RECORD : s.reason?.code}
        .reset=${readFloorReset(this.host.network.get(), this.host.reader.get())}
        .translator=${this.host.translator}
        retryable
        @efs-retry=${retry}
      ></efs-outcome>`;
    } else {
      const notice = listingNotice(s);
      const line = withFolders(notice, this.folders?.get() ?? 'none');
      const folder = s.folder;
      const pending = this.#pending();
      const placeLens = this.#efs ? this.#lens(this.#efs, folder) : undefined;
      const removedSave = this.#removed.get();
      const removed = removedSave?.entries[0]?.entry;
      const removedCount = removedSave?.entries.length ?? 0;
      const key = this.#keyOf(folder);
      // Another folder is another visit: tile pictures that could not be had are tried again.
      if (key !== this.#visit) {
        this.#visit = key;
        this.#tiles.newVisit();
      }
      const creating = key
        ? pendingCreates(this.host.saving.saves.get(), key, s.rows, unsettled)
        : [];
      const unsaved = this.#unsavedNewFiles(folder);
      const view = this.#view();
      // Hidden and system entries, left out unless their switch is on (out-of-the-way.ts): after
      // the Lens has selected each name's entry, and after the View's own picks, so the count is
      // this View's. The flags arrive for the page at once, never per row.
      const flags = pageFlagsOf(s.rows, rowRef, s.flagPages);
      this.#flagged = { folder, rows: s.rows, flags };
      const out = sortOut(
        visibleEntries(view, entriesOf(s.rows), this.#also.get()).map((e) => e.row),
        rowRef,
        showOf(this.host.folderView.get()),
        flags,
      );
      const shownRows = out.shown.map((p) => p.row);
      const featured = this.#featured(shownRows, folder, s);
      this.#reasons = new WeakMap();
      for (const p of out.shown) if (p.reasons.length > 0) this.#reasons.set(p.row, p.reasons);
      const shownLine = withOutOfTheWay(line, shownRows.length, out.left);
      const restoreAsk = removedSave
        ? removedSave.other
          ? { kind: 'unhide' as const, entries: removedSave.entries.map((e) => e.entry) }
          : this.#restoreAsk(removedSave.entries, removedSave.blocked)
        : undefined;
      body = html`${
        removed && sameParent(removed.folder, folder)
          ? html`<p class="efs-entries-removed" role="status">
              ${
                removedSave?.other
                  ? removedCount > 1
                    ? t('files.list.blockedOtherMany', { count: removedCount })
                    : tRich(t, 'files.list.blockedOther', { name: labelParts(removed.name) })
                  : removedSave?.blocked
                    ? removedCount > 1
                      ? t('files.list.blockedMany', { count: removedCount })
                      : tRich(t, 'files.list.blocked', { name: labelParts(removed.name) })
                    : removedCount > 1
                      ? t('files.list.removedMany', { count: removedCount })
                      : tRich(t, 'files.list.removed', { name: labelParts(removed.name) })
              })
              }
              <wa-button
                size="s"
                class="efs-entries-restore"
                ?disabled=${!restoreAsk}
                @click=${() => restoreAsk && this.#ask(restoreAsk)}
                >${t(removedSave?.other ? 'files.unhide.yes' : 'files.restore')}</wa-button
              >
              ${
                restoreAsk
                  ? nothing
                  : html`<span class="efs-quiet">${t('files.restore.needsPath')}</span>`
              }
            </p>`
          : nothing
      }
      ${notice?.id === 'files.path.new' || notice?.id === 'files.path.empty' ? this.#notNamedLine(folder, t) : nothing}
      ${
        shownLine &&
        !(
          (shownLine.id === 'files.list.empty' ||
            shownLine.id === 'files.list.noFiles' ||
            shownLine.id === 'files.path.empty' ||
            shownLine.id === 'files.path.new') &&
          creating.length + unsaved.length > 0
        )
          ? html`<p class="efs-entries-notice" role="status">
              ${t(shownLine.id, 'count' in shownLine ? { count: shownLine.count } : {})}${this.#taggedLink(shownLine.id, view, t)}
            </p>`
          : nothing
      }
      ${this.#leftOutLine(t, view, out, s.next !== undefined, flags.simulated === true)}
        ${this.#selectionBar()}
        ${
          // Sorted among the rows read so far: said, when there may be more (never a whole order).
          this.#sort.get() !== 'listed' && s.next !== undefined && s.rows.length > 0
            ? html`<p class="efs-quiet efs-entries-sort-partial">${t('files.sort.partial')}</p>`
            : nothing
        }
        ${
          shownRows.length > 0 || creating.length > 0 || unsaved.length > 0
            ? html`<ul
              class="efs-entries"
              data-layout=${view.layout === 'grid' ? 'icons' : view.layout === 'rows' ? this.host.folderView.get().layout : 'list'}
              data-view=${view.id}
              data-gallery=${loadsPictures(view) ? '' : nothing}
              aria-label=${t(view.label)}
            >
              ${repeat(
                // The featured poll's file first, in "As listed" only (the person's own sort wins).
                withFeaturedFirst(
                  sortRows(shownRows, this.#sort.get(), nameCollator(this.host.translator.locale)),
                  featured,
                  this.#sort.get(),
                ),
                // Keyed by entry: a re-read that reorders the rows (a sort, a save's refresh)
                // keeps each row's elements, and focus, with its own entry.
                (row) => `${row.name}\u0000${row.admission}`,
                (row) => this.#draw(row, folder, pending, placeLens, view, row === featured),
              )}
              ${unsaved}
              ${creating.map(
                (c) => html`<li class="efs-entry efs-entry-creating" data-kind=${c.kind}>
                  <span class="efs-entry-open"
                    >${appIcon(c.kind)}
                    <span class="efs-entry-name" translate="no" dir="auto">${visible(labelParts(c.name), t)}</span></span
                  >
                  <span class="efs-entry-meta efs-quiet">
                    <span>${t(KIND_LABEL[c.kind])}</span>
                    ${this.#saveState(pending.get(placeKey(key, c.name) ?? ''))}
                  </span>
                </li>`,
              )}
            </ul>`
            : nothing
        }
        ${
          shownRows.length === 0 &&
          s.rows.length > 0 &&
          creating.length + unsaved.length === 0 &&
          out.left === 0
            ? html`<p class="efs-quiet efs-view-empty" role="status">${t(view.empty)}</p>`
            : nothing
        }
        ${
          s.filtered > 0
            ? html`<p class="efs-quiet">${t('files.filter.hidden', { count: s.filtered })}</p>`
            : nothing
        }
        ${
          s.hidden > 0
            ? html`<p class="efs-quiet">${t('files.list.hidden', { count: s.hidden })}</p>`
            : nothing
        }
        ${
          s.more.status === 'failed'
            ? html`<efs-outcome
              compact
              .kind=${'read'}
              .code=${'UNKNOWN'}
              .reason=${s.more.reason?.code}
              .reset=${readFloorReset(this.host.network.get(), this.host.reader.get())}
              .translator=${this.host.translator}
              retryable
              @efs-retry=${() => this.#more()}
            ></efs-outcome>`
            : nothing
        }
        ${
          s.next && s.more.status !== 'failed'
            ? html`<div>
              <wa-button
                size="s"
                class="efs-entries-more"
                ?loading=${s.more.status === 'loading'}
                @click=${() => this.#more()}
                >${t('files.list.keepLooking')}</wa-button
              >
            </div>`
            : nothing
        }`;
    }
    const efs = this.#efs;
    // A shared path nobody has put anything at yet is an empty page (`unregistered`): it takes
    // writes too, and the first one registers it.
    // Only while it is the folder navigation is on: the create dialogs take their target from
    // here and their name from navigation, so one named for a folder never writes in another.
    const place = s?.phase === 'page' && this.#onScreen(s.folder) ? s.folder : undefined;
    // Writes need the place's chain key (an address's is read lazily): until then, read-only.
    const folder = place && this.#keyOf(place) !== undefined ? place : undefined;
    const ready = this.host.saving.availability.get().status !== 'SHARED_GATEWAY';
    const writes = writesAt(this.#placeKeys, place, ready);
    // Whose removed entries: the connected account's, so only with one (on any network).
    const reader = this.#reader();
    const author = efs && reader ? efs.lens.principalOf(reader as never) : undefined;
    const showRemoved = this.#showRemoved.get() && folder !== undefined && author !== undefined;
    const pending = this.#pending();
    // A shared path with nothing named at all (no filter chose that, nothing hidden): nothing to
    // filter, sort or lay out, only the writes that would put the first entry there. With a filter
    // on, the controls stay, so the person can always take it off (PM 2026-12-09).
    const empty =
      s?.phase === 'page' &&
      s.folder.kind === 'path' &&
      s.rows.length === 0 &&
      !s.next &&
      s.hidden + s.filtered === 0 &&
      this.#kind.get() === 'all';
    // At a phone's width "Show removed" goes in the kind filter's menu, where there is one, so
    // Add, the sort, the filter and List or Icons share one row (issue 130).
    const filter = !empty && this.#view().picks === 'unhomed';
    const removedInMenu =
      this.#compact.get() && filter && folder !== undefined && author !== undefined;
    const toolbar = html`<div class="wa-cluster wa-gap-xs efs-listing-toolbar">
      ${
        folder && writes === 'writes'
          ? html`${this.#addMenu(folder, s?.phase === 'page' ? s : undefined)}
            <input
              type="file"
              class="efs-upload-input"
              hidden
              @change=${(event: Event) => {
                const input = event.target as HTMLInputElement;
                void this.#upload(input.files);
                input.value = '';
              }}
            />`
          : writes === 'off'
            ? html`<span class="efs-quiet efs-writes-off" role="status"
                >${t('files.list.writesOff')}</span
              >`
            : nothing
      }
      ${
        empty
          ? nothing
          : html`${
              // The featured poll still being read: the Wiki's words for its own pending vote.
              place && featuredReading(this.settings?.settingFor(parentKey(place), 'featured'))
                ? html`<span class="efs-quiet efs-featured-reading" role="status"
                    >${t('files.wiki.vote.reading')}</span
                  >`
                : nothing
            }${this.#sorter()}${filter ? this.#filter(removedInMenu) : nothing}${
              this.#view().layout === 'rows' ? this.#layoutSwitch() : nothing
            }${
              // Only where something supplies flags (the local demo's simulated ones today): with
              // no source the switches would change nothing.
              hasFlagSource()
                ? outOfTheWayMenu(
                    t,
                    showOf(this.host.folderView.get()),
                    (change) => void this.host.setFolderView(change),
                  )
                : nothing
            }`
      }
      ${
        folder && author && !removedInMenu
          ? html`<wa-switch
              class="efs-show-removed"
              size="s"
              ?checked=${this.#showRemoved.get()}
              @change=${(event: Event) =>
                this.#showRemoved.set((event.target as HTMLInputElement).checked)}
              >${t('files.removed.toggle')}</wa-switch
            >`
          : nothing
      }
      ${
        this.#uploadNote.get()
          ? html`<p class="efs-upload-note" role="status">
              ${t(this.#uploadNote.get() as 'files.upload.tooBig', { limit: UPLOAD_MAX_MB })}
            </p>`
          : nothing
      }
    </div>`;
    return html`<div
      class="wa-stack wa-gap-s efs-listing"
      tabindex="-1"
      aria-label=${t('files.list.title')}
      @efs-restore-removed=${this.#onRestoreRemoved}
      @dragover=${(event: DragEvent) => {
        // A file dragged over a folder that can take writes: allow the drop.
        if (folder && ready && event.dataTransfer?.types.includes('Files')) event.preventDefault();
      }}
      @drop=${(event: DragEvent) => {
        if (!folder || !ready || !event.dataTransfer?.types.includes('Files')) return;
        event.preventDefault();
        void this.#upload(event.dataTransfer.files);
      }}
    >
      ${toolbar} ${body}
      ${
        showRemoved
          ? html`<efs-files-removed
              .efs=${efs}
              .folder=${folder}
              .author=${author}
              .translator=${this.host.translator}
              .generation=${this.#removedGeneration.get()}
              .restorable=${(row: RemovedRow) => this.#unrestorable(folder, row, pending)}
            ></efs-files-removed>`
          : nothing
      }
    </div>`;
  }

  /**
   * The listing, and its save dialog beside it in a part of its own: the dialog stays mounted
   * while the reader session rebuilds (a gateway added from inside it, which changes the SDK
   * instance), so an open review is never closed or moved by a settings change (shell.md: never
   * move an open wa-dialog). Its events are heard on it, wherever the listing's own parts are.
   */
  override render() {
    // Read from the reader session here (a signal), so the dialog has the new SDK instance as soon
    // as the session opens again (a gateway added from inside it), never the old one.
    const efs = verifiedEfs(this.host.reader.get());
    const s = this.#state.get();
    // A shared path nobody has put anything at yet is an empty page: the first write registers it.
    const place = s?.phase === 'page' ? s.folder : undefined;
    return html`${this.#content()}<efs-files-poll-start
        @efs-poll-start=${this.#onPollStart}
        .host=${this.host}
      ></efs-files-poll-start><efs-files-folder-save
        @efs-folder-saved=${this.#onSaved}
        @efs-compose=${this.#onCompose}
        @efs-folder-focus-lost=${this.#onFocusLost}
        .host=${this.host}
        .efs=${efs}
        .lens=${efs && place ? this.#lens(efs, place) : undefined}
        .keyOf=${this.#keyOf}
        .outOfTheWayAt=${this.outOfTheWayAt}
        .revealOutOfTheWay=${this.revealOutOfTheWay}
      ></efs-files-folder-save>`;
  }

  /**
   * A render removed what had focus (its row, replaced by a re-read) and focus fell to the page:
   * the Entries pane takes it, as it does when a dialog's trigger is gone (#onFocusLost). Seen in
   * Firefox when Rename's dialog finished closing, and gave focus back to the old row's Rename,
   * just before the re-read replaced that row.
   */
  override updated(): void {
    // The Add menu's unavailable items: aria-disabled, yet reachable by the arrow keys (a disabled
    // wa-dropdown-item is skipped, and its reason with it). After the item's own first update,
    // which sets aria-disabled from its `disabled`.
    for (const item of this.querySelectorAll<HTMLElement & { updateComplete?: Promise<unknown> }>(
      '.efs-add-menu wa-dropdown-item',
    )) {
      void (item.updateComplete ?? Promise.resolve()).then(() =>
        item.setAttribute(
          'aria-disabled',
          item.dataset.unavailable !== undefined ? 'true' : 'false',
        ),
      );
    }
    const lost = this.#focused;
    if (!lost || lost.isConnected) return;
    this.#focused = undefined;
    const active = document.activeElement;
    if (active && active !== document.body) return;
    this.querySelector<HTMLElement>('.efs-listing')?.focus();
  }

  /**
   * The folder dialog closed and its trigger is gone. Its row still here (the window narrowed to a
   * phone's while it was open, so the row's buttons went behind its "More" menu): that menu takes
   * focus. Else the Entries pane does.
   */
  #onFocusLost = (event: Event): void => {
    event.stopPropagation();
    const row = this.#focusedRow?.isConnected ? this.#focusedRow : undefined;
    // The Entries pane, or while it's being rebuilt (no listing yet), the app's main region.
    const target =
      row?.querySelector<HTMLElement>('wa-button.efs-card-more') ??
      this.querySelector<HTMLElement>('.efs-listing') ??
      this.closest<HTMLElement>('[tabindex], main') ??
      undefined;
    target?.focus();
  };

  /**
   * Upload, from the picker or a drop: one file, read here, its media type found from its bytes
   * (upload-model.ts), then named and reviewed in the folder dialog.
   */
  async #upload(files: FileList | null | undefined): Promise<void> {
    const list = files ? [...files] : [];
    const file = list[0];
    const s = this.#state.get();
    if (!file || s?.phase !== 'page') return;
    if (list.length > 1) {
      this.#uploadNote.set('files.upload.oneAtATime');
      return;
    }
    this.#uploadNote.set(undefined);
    // A drop lands here from the page too: never into a folder navigation has already left.
    if (!this.#onScreen(s.folder) || this.#keyOf(s.folder) === undefined) return;
    const { normalizeMediaType } = await import('@efs/sdk/files');
    const base = {
      kind: 'upload',
      folder: s.folder,
      folderName: this.#folderName(),
      ...(s.unregistered ? { newPath: true } : {}),
      name: file.name,
      file,
    } as const;
    // Too large to read here (and far past what the chain stores): it can only be linked, so its
    // bytes are read once, to fingerprint, and its type is as the device reports it.
    if (file.size > UPLOAD_MAX_MB * 1024 * 1024) {
      const declared = declaredMediaType(file.type, normalizeMediaType);
      this.#ask({ ...base, mediaType: declared, typeFrom: declared ? 'browser' : 'unknown' });
      return;
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    const type = uploadMediaType(bytes, file.type, normalizeMediaType);
    this.#ask({ ...base, bytes, mediaType: type.mediaType, typeFrom: type.from });
  }

  /**
   * Start a poll (start-a-poll.md): the form, with the files listed here so far as what its choices
   * can stand for. Present wherever writes are, Governance empty or not; the form says why when
   * this network can't count a poll.
   */
  #startPoll(folder: ParentRef, s: Extract<PaneState, { phase: 'page' }> | undefined): void {
    const key = this.#keyOf(folder);
    if (!s || !key) return;
    this.querySelector<EfsFilesPollStart>('efs-files-poll-start')?.open({
      folder,
      key: key.toLowerCase(),
      folderName: this.#folderName(),
      ...(s.unregistered ? { newPath: true } : {}),
      files: choiceFiles(s.rows),
      // One front-page poll a folder: a second would only hide behind the first, or hide it.
      // Asked of the place's settings, never found among the rows (a filter or a page can hide it).
      ...(hasFrontPoll(this.settings, parentKey(folder)) ? { frontPagePoll: true } : {}),
    });
  }

  /** The poll's file, ready to review: the folder dialog plans and sends it. */
  #onPollStart = (event: Event): void => {
    event.stopPropagation();
    this.#ask((event as CustomEvent<FolderAsk>).detail);
  };

  /** "New text file", named in the dialog: the Preview's editor writes it, here. */
  #onCompose = (event: Event): void => {
    const detail = (event as CustomEvent<ComposeDetail>).detail;
    event.stopPropagation();
    this.#write(detail);
  };

  /** Writes (or keeps writing) a new file in the folder on screen. */
  #write(file: ComposeDetail): void {
    const location = this.host.location.get();
    if (location.kind !== 'realm') return;
    this.composer?.start({ ...file, route: location.link });
  }

  /** Unsaved new files in `folder` (this tab), each offered back. */
  #unsavedNewFiles(folder: ParentRef) {
    const t = this.host.translator.t.bind(this.host.translator);
    const location = this.host.location.get();
    if (location.kind !== 'realm' || !this.composer) return [];
    this.host.saving.drafts.count.get();
    const writing = this.composer.current.get();
    return this.host.saving.drafts
      .newFiles()
      .filter(([key, d]) => key === newFileKey(location.realm, folder, d.create.name))
      .filter(
        ([, d]) => !(writing && writing.name === d.create.name && writing.route === location.link),
      )
      .map(
        ([, d]) => html`<li class="efs-entry efs-entry-unsaved" data-kind="file">
          <button
            type="button"
            class="efs-entry-open"
            aria-label=${t('files.new.resume', { name: labelText(d.create.name) })}
            @click=${() => this.#write({ ...d.create, folder })}
          >
            ${appIcon('file')}
            <span class="efs-entry-name" translate="no" dir="auto">${visible(labelParts(d.create.name), t)}</span>
          </button>
          <span class="efs-entry-meta efs-quiet">
            <span>${t('files.kind.file')}</span>
            <span class="efs-entry-unsaved-note">${t('files.new.unsaved')}</span>
          </span>
        </li>`,
      );
  }

  /** A save the dialog handed to the banner. A removal's notice waits for its save to complete. */
  #onSaved = (event: Event) => {
    const detail = (event as CustomEvent<FolderSavedDetail>).detail;
    const ask = detail.ask;
    // A save from the selection: the selection is done.
    if (ask?.kind === 'remove' || ask?.kind === 'move') this.#selected.set(new Map());
    if (ask?.kind === 'remove') {
      this.#pendingRemoval = {
        sequenceId: detail.sequenceId,
        entries: ask.entries,
        blocked: ask.hide,
      };
      this.#removed.set(undefined);
    } else if (ask?.kind === 'hide') {
      this.#pendingRemoval = {
        sequenceId: detail.sequenceId,
        entries: ask.entries.map((entry) => ({ entry, isFolder: false })),
        blocked: true,
        other: true,
      };
      this.#removed.set(undefined);
    } else if (ask?.kind === 'restore' || ask?.kind === 'unhide') {
      this.#removed.set(undefined);
    }
  };
}
