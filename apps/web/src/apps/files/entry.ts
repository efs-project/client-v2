// The File Browser app: the OS's first app. Its panes, in order (James, 2026-12-10: dedicated
// panes for anything important): Overview, Wiki, Governance, Files, Preview, as plain data, so a
// configurable layout later is a settings change. Each pane is one ViewDescriptor whose element
// loads its own data, so a pane defined by a folder's config could stand in for a built-in one
// later. A pane with nothing to show isn't shown (`hidden`). Loaded lazily by the shell;
// everything it starts belongs to the scope it is given.

import type { FolderRow, ParentRef } from '@efs/sdk/files';
import type { OwnerScope } from '../../platform/scope.ts';
import { authorsOf } from '../../session/lens-everyone.ts';
import type {
  AppEntry,
  AppHost,
  AppLensView,
  AppMount,
  PaneLayout,
  RevealRequest,
  TabDefault,
  ViewDescriptor,
} from '../../shell/apps.ts';
import { PANE_REVEAL_EVENT } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, type Signal, state } from '../../state/signals.ts';
import { html, nothing, render } from '../../ui/element.ts';
import { appIcon } from '../../ui/icons.ts';
import { labelParts, labelText, visible } from '../../ui/visible-text.ts';
import { type Composer, createComposer } from './compose.ts';
import { type DataEntry, titleParts, typeOf, typeOfName } from './data-types.ts';
import { DATA_VIEWS, type DataViewSpec, GOVERNANCE_VIEW } from './data-views.ts';
import type { EfsFilesDataViews } from './data-views-bar.ts';
import { registerFilesElements } from './define.ts';
import { type ListingState, notFolder, pollLens, type ShownListing } from './folder-model.ts';
import { type TrailState, trailState, walkFor } from './folder-trail-state.ts';
import { askerName, type EfsFilesGovernance, type SettingSinks } from './governance.ts';
import { createLastSeen, type LastSeen } from './last-seen-service.ts';
import {
  type FolderParts,
  folderTabs,
  lookChanged,
  type OpeningView,
  openingView,
} from './link-view.ts';
import type { EfsFilesListing } from './listing.ts';
import { createLook, type Look } from './look.ts';
import { createFolderNav, type FolderNav, landedFromStart, parentKey } from './navigation.ts';
import { readerFailed } from './notice.ts';
import { type ObjectKindState, objectKindState, readerOf } from './object-kind.ts';
import type { EfsFilesOverview } from './overview.ts';
import { IDEAL_REM, MIN_REM, PROSE_MAX_REM } from './pane-fits.ts';
import { createPlaceServicesHub, type PlaceServicesHub, servicesKey } from './place-services.ts';
import { createPlaceSettings, hasFrontPoll, type PlaceSettings } from './place-settings.ts';
import { POLL_COUNTED_EVENT } from './poll-counts.ts';
import { type PollDecides, SETTING_POLLS } from './polls.ts';
import type { EfsFilesPreview } from './preview.ts';
import type { EfsFilesSubfolders } from './subfolders.ts';
import type { EfsFilesSubpaths } from './subpaths.ts';
import { watchTagSaves } from './tag-edits.ts';
import {
  fileLink,
  type LinkState,
  linkState,
  parentLink,
  placeLink,
  sameLink,
  shownLink,
  withoutLens,
  withView,
} from './target.ts';
import { loadThreadSource } from './thread-source.ts';
import { filesTitle } from './title.ts';
import type { EfsFilesTopic, PlaceLink, PlaceOpened } from './topic.ts';
import { DEFAULT_TOPIC_VIEW, type TopicView } from './topic-model.ts';
import type { EfsFilesTree } from './tree.ts';
import { type ViewSlot, viewSlot } from './view-slot.ts';
import type { EfsFilesView, FilesViewKind } from './views.ts';
import type { EfsFilesWiki } from './wiki.ts';
import { createWikiPages, type WikiPages, wikiOf } from './wiki-page.ts';
import type { EfsFilesWord } from './word.ts';

/** The panes, by their stable ids, in order. */
const DEFAULT_LAYOUT: PaneLayout = {
  panes: [{ view: 'wiki' }, { view: 'files' }, { view: 'preview' }],
};

/**
 * What the panes share: where the person is, the route's link, what kind of thing it names, and
 * the new text file being written, if any.
 */
interface Shared {
  readonly nav: FolderNav;
  /** The path above a folder opened by its link (folder-trail-state.ts). */
  readonly trail: TrailState;
  readonly link: ReadonlySignal<LinkState>;
  readonly object: ObjectKindState;
  readonly composer: Composer;
  /** What the Files pane lists now: the other panes find the folder's wiki page and poll in it. */
  readonly shown: Signal.State<ShownListing | undefined>;
  /**
   * The tag or address the Files pane lists instead of a folder: the route's, or the one a row
   * was opened from while that row's link is open (the list stays beside its Preview).
   */
  readonly place: ReadonlySignal<PlaceLink | undefined>;
  readonly opened: Signal.State<PlaceOpened | undefined>;
  /**
   * A one-word tag shown as its own list rather than as its word's page (its canonical link): the
   * word page's "Open" on the plain tag, for as long as that tag is shown.
   */
  readonly plain: Signal.State<string | undefined>;
  /** Moves each time a tag save from this tab settles: tag lists read again (tag-edits.ts). */
  readonly tagEdits: ReadonlySignal<number>;
  /** Opens a tag's own list: for one word, the plain tag rather than its word's page. */
  readonly openTag: (words: readonly string[]) => void;
  /**
   * What each of the folder's setting polls decided (polls.ts SETTING_POLLS: the look, the front
   * page), for the place it decided it in: set by the Governance pane, read by the Wiki for its
   * theme and its front page. The one way between the two.
   */
  readonly settings: SettingSinks;
  /**
   * The settings of the place on screen (its front page, its look), looked up on entering it
   * (place-settings.ts): what the Wiki and the theme ask, never the listing's rows.
   */
  readonly placeSettings: PlaceSettings;
  /** The folder's wiki page, whatever Files lists (wiki-page.ts): never the filtered rows. */
  readonly wikiPages: WikiPages;
  /**
   * The theme the look poll chose for the folder on screen (look.ts): what the Wiki's line says,
   * and the area's sheet the shell adopts around the panes.
   */
  readonly look: Look;
  /**
   * What this browser last saw at the route's place (last-seen-service.ts): shown until the fresh
   * reads replace it. Display only: nothing that can cause or shape a send reads it.
   */
  readonly lastSeen: LastSeen;
  /** What a place's rows share (place-services.ts): the Data pane's rows and the Selected item. */
  readonly services: PlaceServicesHub;
  /**
   * A pane asked for on a link (the Wiki's "the poll in Governance"): that link opens on it, until
   * the route moves to another link. No pane id goes into a link: the link is the place's own.
   */
  readonly asked: Signal.State<{ readonly link: string; readonly view: OpeningView } | undefined>;
  /**
   * Which setting's poll the Wiki's line asked to see: Governance brings it into view and focuses
   * its heading (a new `seq` each press, so the same link pressed again does it again).
   */
  readonly pollAsked: Signal.State<
    { readonly decides: PollDecides; readonly seq: number } | undefined
  >;
  /**
   * Moves each time the Selected item asks for the Wiki (a front-page poll's "The front page is
   * now …", PM 2026-12-12): the Wiki comes forward (its tab in front where it is one) and its front
   * page's line takes focus. Never a navigation.
   */
  readonly wikiAsked: Signal.State<number>;
  /** The folder page on screen, when it is a folder (a shared path counts; a tag's list doesn't). */
  readonly folderPage: ReadonlySignal<Extract<ListingState, { phase: 'page' }> | undefined>;
  /**
   * A tag's (or an address's) list view: People I trust, Everyone, Unfiltered. Its own control and
   * the location row's view control (Everyone) both set it.
   */
  readonly topicView: Signal.State<TopicView>;
  /** The Data View asked for, in the address's `;view` (view-slot.ts). */
  readonly views: ViewSlot;
  /** The Data View in effect: the one asked for, or Files where it isn't offered here. */
  readonly dataView: ReadonlySignal<DataViewSpec>;
  /** The Views offered here: Tagged only where the place has a tag list (a shared path's). */
  readonly offered: ReadonlySignal<readonly DataViewSpec[]>;
  /** The place lists only what is tagged there (a tag the fold refused as a path). */
  readonly tagOnly: ReadonlySignal<boolean>;
  /** A one-word tag shows its word's page (rather than its own list). */
  readonly wordPage: ReadonlySignal<boolean>;
  /** What the Selected item is called, while one is shown (its entry's name, else its link's). */
  readonly itemName: ReadonlySignal<string | undefined>;
  /** The route names an entry of a type that draws itself, not listed yet: nothing is drawn. */
  readonly waiting: ReadonlySignal<boolean>;
  /**
   * The Selected item, when the route's link is an entry the folder on screen lists: its type
   * draws it in the Selected item pane.
   */
  readonly selected: ReadonlySignal<
    { readonly entry: DataEntry; readonly folder: ParentRef } | undefined
  >;
}

/**
 * "See the vote": a setting poll of the folder on screen, selected in the Governance View, by its
 * link in the place. A place without a path (a folder opened by its object link) has no link naming
 * the poll in it (a file's object link leaves its folder behind, and the poll would show as a plain
 * file): there it opens the place's Governance View, the poll among its rows.
 */
function showSettingPoll(host: AppHost, shared: Shared, decides: PollDecides): void {
  const s = shared.folderPage.get();
  const setting = s ? shared.placeSettings.settingFor(parentKey(s.folder), decides) : undefined;
  if (!s || setting?.status !== 'poll') return;
  // The poll where it is: this folder's, or (a theme) the nearest folder above with one.
  const { name, file, folder } = setting.source;
  shared.nav.rememberName(file.subject, name);
  const at = folder.kind === 'path' ? fileLink(folder, name, file.subject) : parentLink(folder);
  // The shared root has no link of its own yet (parentLink): nothing to open.
  if (at === undefined) return;
  host.openLink(withView(at, GOVERNANCE_VIEW.id));
}

/**
 * The Wiki pane: the folder's wiki page (or the front page its poll chose), in its own area, in the
 * look its poll chose.
 */
function wiki(host: AppHost, shared: Shared, scope: OwnerScope): HTMLElement {
  const element = document.createElement('efs-files-wiki') as EfsFilesWiki;
  element.host = host;
  element.nav = shared.nav;
  element.shown = shared.shown;
  element.place = shared.place;
  element.settings = shared.placeSettings;
  element.look = shared.look.state;
  element.composer = shared.composer;
  element.lastSeen = shared.lastSeen;
  element.wikiPages = shared.wikiPages;
  element.showPoll = (decides) => showSettingPoll(host, shared, decides);
  // Brought into sight because the Selected item asked for it (wikiAsked): its front page's line
  // takes focus. Brought into sight for another reason (the person's own vote changed the look),
  // focus stays where it is.
  let focused = shared.wikiAsked.get();
  element.addEventListener(
    PANE_REVEAL_EVENT,
    () => {
      const asked = shared.wikiAsked.get();
      if (asked === focused) return;
      focused = asked;
      element.focusFront();
    },
    { signal: scope.signal },
  );
  element.start(scope);
  return element;
}

/**
 * The folder's setting polls (the look, the front page), counted where nobody sees them: the
 * settings service (place-settings.ts) finds them by name on entering the place, this counts them,
 * and their outcomes go to its sinks. The SDK's settings read replaces both after the re-vendor.
 */
function settingReader(host: AppHost, shared: Shared, scope: OwnerScope): HTMLElement {
  const element = document.createElement('efs-files-governance') as EfsFilesGovernance;
  element.host = host;
  element.hidden = true;
  element.className = 'efs-setting-reader';
  element.sources = shared.placeSettings.polls;
  element.settings = shared.settings;
  element.threads = loadThreadSource;
  // A vote sent on a poll shown elsewhere (the Selected item): if it is one of the place's setting
  // polls, its count here is read again. The selected poll never hands on an outcome itself: the
  // settings service, by the poll it looked up, is the only source of a setting.
  document.addEventListener(
    POLL_COUNTED_EVENT,
    (event) => element.readAgain((event as CustomEvent<string>).detail),
    { signal: scope.signal },
  );
  element.start(scope);
  return element;
}

function view(
  host: AppHost,
  kind: FilesViewKind,
  nav: FolderNav,
  place: ReadonlySignal<PlaceLink | undefined>,
  trail: TrailState,
  object: ObjectKindState,
): HTMLElement {
  const element = document.createElement('efs-files-view') as EfsFilesView;
  element.kind = kind;
  element.host = host;
  element.nav = nav;
  element.place = place;
  element.trail = trail;
  element.object = object;
  return element;
}

/** The navigation pane: the folder tree, following the trail. */
function tree(host: AppHost, nav: FolderNav, trail: TrailState, scope: OwnerScope): HTMLElement {
  const element = document.createElement('efs-files-tree') as EfsFilesTree;
  element.host = host;
  element.nav = nav;
  element.trail = trail;
  element.start(scope);
  return element;
}

/**
 * The Files pane: a folder's listing, a tag's (or an address's) list, or a word's page (a
 * one-word tag). All stay mounted; the listing reads nothing while it's hidden.
 */
function entries(host: AppHost, shared: Shared, scope: OwnerScope): HTMLElement {
  const box = document.createElement('div');
  box.className = 'efs-entries-host';
  const bar = document.createElement('efs-files-data-views') as EfsFilesDataViews;
  bar.host = host;
  bar.offered = shared.offered;
  bar.current = shared.dataView;
  bar.choose = (v) => shared.views.setView(v);
  // The pane's head, always shown: the one part that says why nothing can be read (its reader
  // notice). The listing, the tag list and the word page below draw nothing in its place
  // (notice.ts readerReady), so the pane says it once.
  const head = document.createElement('efs-files-overview') as EfsFilesOverview;
  head.host = host;
  head.nav = shared.nav;
  head.shown = shared.shown;
  head.place = shared.place;
  head.trail = shared.trail;
  head.composer = shared.composer;
  head.wikiPages = shared.wikiPages;
  head.slim = true;
  head.className = 'efs-data-head';
  head.start(scope);
  const reader = settingReader(host, shared, scope);
  const list = document.createElement('efs-files-listing') as EfsFilesListing;
  list.dataView = shared.dataView;
  list.host = host;
  list.nav = shared.nav;
  list.object = shared.object;
  list.composer = shared.composer;
  list.settings = shared.placeSettings;
  list.wikiPages = shared.wikiPages;
  list.showFeaturedPoll = () => showSettingPoll(host, shared, 'featured');
  list.services = shared.services;
  list.shown = shared.shown;
  // A tag is also a shared path (James's model, PM 2026-12-09): like an address, it lists its own
  // named entries here (like a folder), with what's tagged at it below. Only a tag whose words the
  // fold refused has no path: then the tag's list alone.
  const tagged = shared.tagOnly;
  list.suspended = tagged;
  // A shared path's sub-paths: raw (every author's), in their own group below its entries.
  const subpaths = document.createElement('efs-files-subpaths') as EfsFilesSubpaths;
  subpaths.host = host;
  subpaths.path = computed(() => {
    const p = shared.place.get();
    return p?.status === 'topic' && p.words ? { kind: 'path', words: p.words } : undefined;
  });
  // The folders here (the folder is the path): those a Lens author marks at the root or at a
  // shared path, through subFolders, above the raw sub-paths and never mixed with them.
  const subfolders = document.createElement('efs-files-subfolders') as EfsFilesSubfolders;
  subfolders.host = host;
  subfolders.parent = computed(() => {
    const p = shared.place.get();
    if (p?.status === 'topic' && p.words) return p.words;
    const location = host.location.get();
    return location.kind === 'realm' && location.link === '' ? [] : undefined;
  });
  // The listing's empty line knows whether folders are shown beside it (folder-model withFolders).
  list.folders = subfolders.folders;
  // New folder says when a hidden or system folder of that word is already here.
  list.folderNamed = (word) => subfolders.outOfTheWayNamed(word);
  // One count line for the Data pane: the listing's, with what the Folders group and the paths
  // under this one leave out.
  list.othersLeft = [subfolders.leftOut, subpaths.leftOut];
  // An empty Files at a tag place links to what is tagged there, by the Tagged tab's own switch.
  list.showTagged = () => {
    const tagged = shared.offered.get().find((v) => v.source === 'tagged');
    if (tagged) shared.views.setView(tagged);
  };
  const topic = document.createElement('efs-files-topic') as EfsFilesTopic;
  topic.host = host;
  topic.nav = shared.nav;
  topic.opened = shared.opened;
  topic.plain = shared.plain;
  topic.view = shared.topicView;
  // A one-word tag is its word's page, unless its own list was asked for (plain).
  const isWord = shared.wordPage;
  topic.place = computed(() => {
    const p = shared.place.get();
    // Names under an address resolve to their own link (the object resolver): nothing lists here.
    if (isWord.get() || (p?.status === 'home' && p.names.length > 0)) return undefined;
    return p;
  });
  const word = document.createElement('efs-files-word') as EfsFilesWord;
  word.host = host;
  word.nav = shared.nav;
  // Shown (and read) in the Tagged View, and in any View where the address is only a word (its
  // place read, with nothing named there). Never for a place whose read failed: '#/humanode/'
  // unread is a place, not a word page. A hidden word page reads nothing: it read on every place
  // that is also a word, its names racing the person's first click (comments.spec, WebKit).
  let wasShown: { readonly at: string; readonly shown: boolean } | undefined;
  const wordShown = computed(() => {
    if (!isWord.get()) return false;
    const at = shared.place.get()?.canonical ?? '';
    const tagView =
      tagged.get() || shared.dataView.get().source === 'tagged' || shared.plain.get() !== undefined;
    const listed = shared.shown.get();
    // While the place is read again, as it was (no word page dropped and read again each time).
    const shown =
      tagView ||
      (listed === undefined && wasShown?.at === at
        ? wasShown.shown
        : listed?.phase === 'page' && listed.rows.length === 0);
    wasShown = { at, shown };
    return shown;
  });
  // Once drawn at a place, its read stays while the place does: a View switched away and back
  // reads nothing again (data-views.spec), as Governance's rows count once.
  let readAt: string | undefined;
  word.place = computed(() => {
    const p = isWord.get() ? shared.place.get() : undefined;
    if (!p) return undefined;
    if (wordShown.get()) readAt = p.canonical;
    return readAt === p.canonical ? p : undefined;
  });
  word.opened = shared.opened;
  list.taggedHere = topic.taggedHere;
  word.plain = shared.plain;
  box.append(bar, head, list, subfolders, subpaths, topic, word, reader);
  effect(scope, () => {
    // A tag the fold refused as a path lists only what is tagged there: no Views, no entries.
    // Elsewhere the pane shows only the View in effect: Tagged, what is tagged at the place; Files,
    // the place's entries and its sub-paths; any other, only its own entries.
    const only = tagged.get();
    const view = shared.dataView.get();
    // A one-word tag's own list, opened from its word's page, is that page's: shown in any View.
    const tagView = only || view.source === 'tagged' || shared.plain.get() !== undefined;
    bar.hidden = only || !shared.folderPage.get();
    list.hidden = tagView;
    subpaths.hidden = tagView || view.id !== DATA_VIEWS[0]?.id || subpaths.path.get() === undefined;
    subfolders.hidden =
      tagView || view.id !== DATA_VIEWS[0]?.id || subfolders.parent.get() === undefined;
    topic.hidden = !tagView || topic.place.get() === undefined;
    word.hidden = !wordShown.get();
  });
  // Leaving the plain tag (another place, or none) ends it.
  effect(scope, () => {
    const p = shared.place.get();
    const plain = shared.plain.get();
    if (plain !== undefined && p?.canonical !== plain)
      queueMicrotask(() => shared.plain.set(undefined));
  });
  list.start(scope);
  subfolders.start(scope);
  subpaths.start(scope);
  topic.start(scope);
  word.start(scope);
  return box;
}

function preview(host: AppHost, shared: Shared, scope: OwnerScope): HTMLElement {
  const box = document.createElement('div');
  box.className = 'efs-selected-host';
  const element = document.createElement('efs-files-preview') as EfsFilesPreview;
  element.host = host;
  element.nav = shared.nav;
  element.object = shared.object;
  element.composer = shared.composer;
  element.tagEdits = shared.tagEdits;
  element.openTag = shared.openTag;
  element.target = shared.link;
  const drawn = document.createElement('div');
  drawn.className = 'efs-selected-drawn';
  const heading = document.createElement('div');
  heading.className = 'efs-selected-head';
  element.headed = computed(() => shared.selected.get() !== undefined);
  box.append(heading, element, drawn);
  // The item's heading: its name (its kind is the pane's header, `heading`). Only for a listed
  // entry; anything else (a file opened by its object link, a new file) keeps the Preview's own.
  effect(scope, () => {
    const selected = shared.selected.get();
    const t = host.translator.t.bind(host.translator);
    heading.hidden = !selected || selected.entry.type.ownSelected === true;
    // Its type's title (a poll's question, a file's name); the line held while that is read.
    const efsNow = verifiedEfs(host.reader.get());
    const title = selected?.entry.type.title(selected.entry, {
      services: shared.services.at(
        servicesKey(parentKey(selected.folder), readerOf(host), efsNow !== undefined),
      ),
    });
    render(
      selected
        ? html`${
            // A type that draws its own Selected item (a poll) titles itself there: one title.
            selected.entry.type.ownSelected
              ? nothing
              : html`<div class="efs-head-row">
                  ${
                    title?.status === 'ready'
                      ? html`<h3 class="efs-selected-name" translate="no" dir="auto">
                          ${visible(titleParts(title), t)}
                        </h3>`
                      : html`<h3 class="efs-selected-name efs-title-pending" aria-busy="true">
                          <span class="wa-visually-hidden" translate="no" dir="auto">${visible(labelParts(selected.entry.row.name), t)}</span>
                        </h3>`
                  }
                  ${
                    // The Preview's row for the file: its verified mark, Play and its chips.
                    element.marks.get()
                  }
                </div>`
          }`
        : nothing,
      heading,
    );
  });
  // The Selected item's type draws it (data-types.ts): the Preview for a file or a folder, its
  // own for a type that has one (a poll). Nothing here knows which.
  effect(scope, () => {
    const selected = shared.selected.get();
    const efs = verifiedEfs(host.reader.get());
    const names = host.names.get();
    const out =
      selected && efs
        ? selected.entry.type.selected(selected.entry, {
            host,
            efs,
            folder: selected.folder,
            place: parentKey(selected.folder),
            lensFor: (author) => pollLens(efs, selected.folder, author as never, readerOf(host)),
            nameOf: (principal) => askerName(efs, principal, names),
            preview: () => element,
            threads: loadThreadSource,
            showWiki: () => shared.wikiAsked.set(shared.wikiAsked.get() + 1),
            services: shared.services.at(
              servicesKey(parentKey(selected.folder), readerOf(host), true),
            ),
          })
        : element;
    const own = out !== element;
    // A link to an entry that draws itself (a poll) waits for it to be listed: no Preview meanwhile.
    const waiting = !selected && shared.waiting.get();
    element.hidden = own || waiting;
    drawn.hidden = !own;
    render(own ? out : nothing, drawn);
  });
  element.start(scope);
  return box;
}

/**
 * Shared links are normalized (e.g. uppercase hex) to the SDK's canonical form, in place; so are
 * tag paths, folded by the SDK (a typed /Cars/Tesla shows as /cars/tesla), so a copied link is the
 * canonical one. The app's, not a pane's: a tag's link is normalized with no Preview shown.
 */
function canonicalLinks(host: AppHost, link: ReadonlySignal<LinkState>, scope: OwnerScope): void {
  effect(scope, () => {
    const now = link.get();
    const location = host.location.get();
    if (location.kind !== 'realm') return;
    // A file opened by its readable link keeps that link (its object link is only inside).
    const shown = now.status === 'target' ? (now.readable ?? now.canonical) : undefined;
    const canonical =
      shown ?? (now.status === 'topic' || now.status === 'named' ? now.canonical : undefined);
    if (canonical !== undefined && canonical !== location.link) {
      queueMicrotask(() => host.openLink(canonical, { replace: true }));
    }
  });
}

/**
 * "Last seen" read before the first paint (AppEntry.prepare), handed to the mount for the same
 * shell host: one per mount, created in this composition step and passed explicitly from there.
 */
const prepared = new WeakMap<AppHost, LastSeen>();

export const entry: AppEntry = {
  async prepare(shellHost: AppHost, signal: AbortSignal): Promise<void> {
    const lastSeen = createLastSeen(shellHost);
    prepared.set(shellHost, lastSeen);
    await lastSeen.prepare(signal);
  },
  mount(shellHost: AppHost, scope: OwnerScope): AppMount {
    const lastSeen = prepared.get(shellHost) ?? createLastSeen(shellHost);
    prepared.delete(shellHost);
    registerFilesElements();
    // The panes see the link without its `;view`; the Data View is read from it (view-slot.ts).
    const dataViews = viewSlot(shellHost, scope);
    const host = dataViews.host;
    // Where the person is in the folder tree (this tab's memory), the route's link, and whether
    // an object link names a folder or a file (one openObject read): shared by the panes.
    const nav = createFolderNav();
    // The path above a folder opened by its link, for the location bar and the tree.
    const trail = trailState(host, nav, scope);
    // The route's link as parsed, and as shown: a name link that found a file is that file
    // (target.ts shownLink). Only the object resolver reads the parsed one.
    const parsedLink = computed(() => linkState(host.location.get()));
    const object = objectKindState(host, parsedLink, nav, scope);
    const link = computed(() => shownLink(parsedLink.get(), object.kind.get()));
    const opened = state<PlaceOpened | undefined>(undefined);
    const place = computed<PlaceLink | undefined>(() => {
      const l = link.get();
      if (l.status === 'topic' || l.status === 'home') return l;
      const o = opened.get();
      return l.status === 'target' && o && o.link === l.canonical ? o.place : undefined;
    });
    const composer = createComposer();
    const plain = state<string | undefined>(undefined);
    // A one-word tag opened for its own list: plain is set once the route shows it (setting it
    // before would be cleared, since leaving the plain tag ends it).
    let wantPlain: string | undefined;
    const openTag = (words: readonly string[]) => {
      wantPlain = words.length === 1 ? words[0] : undefined;
      try {
        // The tag's own list: the Tagged View (data-views.ts).
        host.openLink(withView(placeLink(words), 'tagged'));
      } catch (error) {
        console.error(error);
      }
    };
    effect(scope, () => {
      const p = place.get();
      if (wantPlain === undefined || p?.status !== 'topic') return;
      if (p.segments.length !== 1 || p.segments[0] !== wantPlain) return;
      wantPlain = undefined;
      const canonical = p.canonical;
      queueMicrotask(() => plain.set(canonical));
    });
    const shown = state<ShownListing | undefined>(undefined);
    // The place lists only what is tagged there; a one-word tag shows its word's page; and whether
    // the place has a tag list at all (the Tagged View): as the Data pane shows them.
    const tagOnly = computed(() => {
      const p = place.get();
      return p?.status === 'topic' && !p.words;
    });
    const wordPage = computed(() => {
      const p = place.get();
      return p?.status === 'topic' && p.segments.length === 1 && plain.get() !== p.canonical;
    });
    const tagList = computed(() => {
      const p = place.get();
      if (!p || tagOnly.get()) return false;
      return wordPage.get() || !(p.status === 'home' && p.names.length > 0);
    });
    // The Selected item: the entry the route's link names, in the place listed (by its file, or by
    // its name at a shared path before openObject has answered for a readable link).
    const selectedEntry = computed(() => {
      const s = shown.get();
      if (s?.phase !== 'page' || notFolder(place.get())) return undefined;
      const l = link.get();
      let row: FolderRow | undefined;
      if (l.status === 'target' && l.target.kind === 'file') {
        const subject = l.target.subject.toLowerCase();
        row = s.rows.find(
          (r) => r.target?.kind === 'file' && r.target.subject.toLowerCase() === subject,
        );
      } else if (l.status === 'named' && l.parent && s.folder.kind === 'path') {
        const here = s.folder.words.join('/');
        if (l.parent.words.join('/') === here)
          row = s.rows.find((r) => r.kind === 'file' && r.name === l.name);
      }
      return row ? { entry: { row, type: typeOf(row) }, folder: s.folder } : undefined;
    });
    // The folder the browser is at, as a place key: entering another one looks its settings up.
    const settingsPlace = computed<ParentRef | undefined>(
      () => {
        const s = shown.get();
        return s?.phase === 'page' && !notFolder(place.get()) ? s.folder : undefined;
      },
      {
        equals: (a, b) => (a ? parentKey(a) : undefined) === (b ? parentKey(b) : undefined),
      },
    );
    const placeSettings = createPlaceSettings({ host, place: settingsPlace, scope });
    const folderPage = computed(() => {
      const s = shown.get();
      return s?.phase === 'page' && !notFolder(place.get()) ? s : undefined;
    });
    lastSeen.start(scope, folderPage);
    const wikiPages = createWikiPages({ host, folderPage, scope });
    const shared: Shared = {
      services: createPlaceServicesHub(scope),
      nav,
      trail,
      link,
      object,
      composer,
      shown,
      place,
      opened,
      plain,
      tagEdits: watchTagSaves(host, scope),
      openTag,
      settings: placeSettings.sinks,
      placeSettings,
      wikiPages,
      asked: state<{ readonly link: string; readonly view: OpeningView } | undefined>(undefined),
      pollAsked: state<{ readonly decides: PollDecides; readonly seq: number } | undefined>(
        undefined,
      ),
      wikiAsked: state(0),
      folderPage,
      lastSeen,
      look: createLook({ host, scope, settings: placeSettings, folderPage, lastSeen }),
      topicView: state<TopicView>(DEFAULT_TOPIC_VIEW),
      views: dataViews,
      dataView: computed(() => {
        const v = dataViews.view.get();
        return v.source === 'tagged' && !tagList.get() ? (DATA_VIEWS[0] ?? v) : v;
      }),
      offered: computed(() => DATA_VIEWS.filter((v) => v.source !== 'tagged' || tagList.get())),
      tagOnly,
      wordPage,
      itemName: computed(() => {
        const l = link.get();
        if (l.status === 'named') return l.name;
        if (l.status !== 'target' || l.target.kind !== 'file') return undefined;
        return selectedEntry.get()?.entry.row.name ?? nav.nameFor(l.target.subject);
      }),
      waiting: computed(() => {
        if (selectedEntry.get()) return false;
        const l = link.get();
        const name =
          l.status === 'named'
            ? l.name
            : l.status === 'target' && l.target.kind === 'file'
              ? nav.nameFor(l.target.subject)
              : undefined;
        return name !== undefined && typeOfName(name).ownSelected === true;
      }),
      selected: selectedEntry,
    };
    // Whether a tag's (or an address's) list shows, with its view control: as `entries` decides
    // (not a one-word tag's word page, not an address with names below it).
    const topicShown = computed(() => {
      const p = place.get();
      if (!p) return false;
      if (p.status === 'home') return p.names.length === 0;
      return !(p.segments.length === 1 && plain.get() !== p.canonical);
    });
    // A pane asked for on a link lasts while that link is shown: another link forgets it.
    effect(scope, () => {
      const ask = shared.asked.get();
      const where = host.location.get();
      if (ask && (where.kind !== 'realm' || !sameLink(where.link, ask.link)))
        queueMicrotask(() => shared.asked.set(undefined));
    });
    canonicalLinks(host, link, scope);
    // A setting's winner changed here (the look, or the front page) because of this person's own
    // vote, change or take-back: the Wiki, where both show, comes into sight. Where the Wiki and
    // Governance share a pane of tabs, the voter stays on the poll, its new count in front, and
    // the new look is a tab away (PM 2026-12-11: at 1280 px the vote put the Wiki in front). A change a re-read
    // found that nobody here caused (focus, the tab shown again: another window's vote) never
    // moves a tab, focus or the scroll (PM 2026-12-10): the reader may be mid-sentence elsewhere.
    const reveal = state<RevealRequest | undefined>(undefined);
    let revealSeq = 0;
    for (const { decides } of SETTING_POLLS) {
      // The featured file shows in the list, not the Wiki: its vote moves no tab.
      if (decides === 'featured') continue;
      let lastWinner: { readonly place: string; readonly target: string } | undefined;
      effect(scope, () => {
        const w = shared.settings[decides].get();
        if (w?.outcome.phase !== 'won') return;
        const now = { place: w.place, target: w.outcome.winner.target };
        const changed = lookChanged(lastWinner, now);
        lastWinner = now;
        if (changed && w.mine) {
          revealSeq += 1;
          const seq = revealSeq;
          queueMicrotask(() => reveal.set({ view: 'wiki', seq, from: 'preview' }));
        }
      });
    }
    // The Selected item asked for the Wiki (wikiAsked): it comes forward wherever it is, even from
    // the tab in front of its pane (no `from`), and its element is told (it focuses its line).
    let wikiSeen = shared.wikiAsked.get();
    effect(scope, () => {
      const asked = shared.wikiAsked.get();
      if (asked === wikiSeen) return;
      wikiSeen = asked;
      revealSeq += 1;
      const seq = revealSeq;
      queueMicrotask(() => reveal.set({ view: 'wiki', seq }));
    });
    // Whether the folder on screen has a Wiki: its wiki page, or the front page its poll chose.
    const parts = computed<FolderParts>(() => {
      const s = shown.get();
      if (notFolder(place.get())) return 'plain';
      if (!s || s.phase === 'loading') return 'pending';
      if (s.phase !== 'page') return 'plain';
      const wiki = wikiOf(wikiPages, s).status;
      if (wiki === 'found') return 'readme';
      const front = placeSettings.settingFor(parentKey(s.folder), 'front-page');
      if (front.status === 'poll') return 'readme';
      return front.status === 'reading' || wiki === 'reading' ? 'pending' : 'plain';
    });
    // A new file is written where it was started: leaving that place ends the composer (its text
    // stays kept, and the folder's listing offers it back).
    effect(scope, () => {
      const c = composer.current.get();
      const location = host.location.get();
      if (c && (location.kind !== 'realm' || location.link !== c.route)) {
        queueMicrotask(() => composer.end());
      }
    });
    const views = new Map<string, ViewDescriptor>([
      [
        'wiki',
        {
          id: 'wiki',
          title: 'files.wiki.title',
          icon: 'book-open',
          minRem: MIN_REM.wiki,
          idealRem: IDEAL_REM.wiki,
          maxRem: PROSE_MAX_REM,
          // No wiki page and no poll choosing a front page: one line, at the Wiki's floor.
          quiet: computed(() => {
            const s = shared.folderPage.get();
            if (!s) return false;
            const wiki = wikiOf(shared.wikiPages, s).status;
            return (
              (wiki === 'none' || wiki === 'unknown') &&
              !hasFrontPoll(shared.placeSettings, parentKey(s.folder))
            );
          }),
          create: (s) => wiki(host, shared, s),
          // Plain view and Edit wiki page, in the Wiki's header: chrome, outside the folder's themed area.
          headerActions: (element) => (element as EfsFilesWiki).headerActions(),
        },
      ],
      [
        'files',
        {
          id: 'files',
          title: 'files.data.title',
          icon: 'table-cells-large',
          minRem: MIN_REM.files,
          idealRem: IDEAL_REM.files,
          role: 'list',
          create: (s) => entries(host, shared, s),
        },
      ],
      [
        'preview',
        {
          id: 'preview',
          title: 'files.selected.title',
          icon: 'circle-info',
          // The header says what the item is (its type's word and icon: "Poll", "File"); the
          // pane's name for assistive tech says which (`label`).
          heading: computed(() => {
            const t = host.translator.t.bind(host.translator);
            const selected = shared.selected.get();
            if (selected)
              return { icon: selected.entry.type.icon, text: t(selected.entry.type.label) };
            return shared.itemName.get() === undefined
              ? undefined
              : { icon: 'file' as const, text: t('files.kind.file') };
          }),
          label: computed(() => {
            const name = shared.itemName.get();
            return name === undefined
              ? undefined
              : host.translator.t('files.selected.label', { name: labelText(name) });
          }),
          minRem: MIN_REM.preview,
          idealRem: IDEAL_REM.preview,
          create: (s) => preview(host, shared, s),
        },
      ],
    ]);
    return {
      views,
      defaultLayout: DEFAULT_LAYOUT,
      title: computed(() =>
        filesTitle({
          link: link.get(),
          kind: shared.object.kind.get(),
          path: nav.path.get(),
          walkedName: walkFor(nav, trail)?.folders.at(-1)?.name?.text,
          nameFor: (subject) => nav.nameFor(subject),
        }),
      ),
      location: view(host, 'location', nav, place, trail, shared.object),
      // The path bar holds the shell's view control at its inline end (views.ts).
      placesViewControl: true,
      navigation: tree(host, nav, trail, scope),
      // A link opens on what it names, also on a phone (link-view.ts): a folder on its Files, a
      // file on its Preview, the operator's start folder on its poll, else its wiki page, else its
      // Overview.
      linkView: computed(() => {
        const l = link.get();
        const where = host.location.get();
        const start = host.startLink?.get();
        // A pane the person asked for on this link (the Wiki's "the poll in Governance").
        const ask = shared.asked.get();
        if (
          ask &&
          where.kind === 'realm' &&
          sameLink(where.link, ask.link) &&
          !composer.current.get()
        )
          return ask.view;
        return openingView({
          composing: Boolean(composer.current.get()),
          // An address with names below it (`#/0x…/Docs/a.txt`) is not that address's list: it
          // opens what the names lead to by its own link, or stays to say why not, on the Preview.
          link:
            l.status === 'topic' ||
            (l.status === 'home' && l.names.length === 0) ||
            l.status === 'none'
              ? l.status
              : l.status === 'target'
                ? 'target'
                : 'other',
          kind: shared.object.kind.get().status,
          // The start link, or where it landed when it is a name (`#/Guide` falls to guide/).
          atStart:
            start !== undefined &&
            where.kind === 'realm' &&
            (sameLink(where.link, start) || landedFromStart(nav.startAt.get(), start, where.link)),
          parts: parts.get(),
          // A link to one of its Data Views opens the start folder on Data (issue 146).
          inData: dataViews.inData.get(),
        });
      }),
      frontAgain: nav.fronts,
      // Where they are tabs: the Wiki first at a folder with a front page (a wiki page, or one a poll
      // chose), else Data (link-view.ts).
      tabDefault: computed<TabDefault | undefined>(() => {
        const s = shared.folderPage.get();
        if (!s) return undefined;
        const front =
          wikiOf(shared.wikiPages, s).status === 'found' ||
          hasFrontPoll(shared.placeSettings, parentKey(s.folder));
        return folderTabs(parentKey(s.folder), front);
      }),
      reveal,
      // The folder's theme on the area around the three panes, while it applies (look.ts).
      area: shared.look.area,
      // Whose view this is, for the location row's view control: a link's own Lens (the sender's
      // suggested view, with the way back to the person's own), and a tag list's Everyone.
      lensView: computed<AppLensView | undefined>(() => {
        const l = link.get();
        const where = host.location.get();
        // A link's view of everyone alone isn't applied (the location bar says so): the chip
        // shows the reader's own view, which is read (issue 123).
        const linked =
          l.status === 'target' || l.status === 'topic' || l.status === 'home' ? l.lens : undefined;
        const carried = linked && authorsOf(linked).length > 0 ? linked : undefined;
        const mine = carried && where.kind === 'realm' ? withoutLens(where.link) : undefined;
        const view = shared.topicView.get();
        const out: { -readonly [K in keyof AppLensView]: AppLensView[K] } = {};
        if (carried) {
          out.link = {
            principals: carried.principals.map((p) => p.toLowerCase()),
            ...(mine !== undefined ? { mine } : {}),
          };
        }
        if (topicShown.get()) {
          out.everyone = {
            on: view === 'everyone',
            set: (on) => shared.topicView.set(on ? 'everyone' : 'mine'),
          };
        }
        return out.link || out.everyone ? out : undefined;
      }),
      // Panes with nothing to show aren't shown (James, 2026-12-10): the Wiki without a wiki page (or
      // a front-page poll) at a folder, Governance without a poll (a tag's or an address's list
      // has neither), and the
      // Preview with nothing to preview: no new file being written, and no link, a tag's or an
      // address's (listed in Files), or a folder's (the Preview would only say it is a folder);
      // the same cases as its own "Select an entry" and "This link is a folder". Nor while a link
      // is still being resolved (`pending`): shown then hidden again on every folder opened, it
      // flashed, and moving the panes twice cut off the reads their views had started. It shows
      // while the banner reopens a draft ("Review changes"), which it takes.
      hidden: computed(() => {
        const hidden = new Set<string>();
        // The Wiki is always there at a place (James, 2026-12-12): quiet with no front page, and
        // saying why where the place's read failed (no Wiki tab vanishing with the network). Not
        // for a file's link, nor with no network to read from at all.
        const l = link.get();
        const listed = shared.shown.get();
        const place = l.status === 'topic' || (l.status === 'home' && l.names.length === 0);
        const unread =
          place && (readerFailed(host) || (listed !== undefined && listed.phase !== 'page'));
        // A place this browser has a record for (last seen) keeps its Wiki from the first paint,
        // so the Data pane doesn't narrow under the reader when the place's page arrives.
        const remembered = shared.lastSeen.present.get() && !notFolder(shared.place.get());
        if (!shared.folderPage.get() && !unread && !remembered) hidden.add('wiki');
        const kind = shared.object.kind.get().status;
        const nothingToPreview =
          l.status === 'none' ||
          l.status === 'topic' ||
          (l.status === 'home' && l.names.length === 0) ||
          (l.status === 'target' && (kind === 'folder' || kind === 'pending'));
        if (
          nothingToPreview &&
          !composer.current.get() &&
          host.saving.reopening.get() === undefined
        ) {
          hidden.add('preview');
        }
        return hidden;
      }),
    };
  },
};

export default entry;
