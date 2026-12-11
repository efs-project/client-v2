// The File Browser app: the OS's first app. Its panes, in order (James, 2026-12-10: dedicated
// panes for anything important): Overview, Wiki, Governance, Files, Preview, as plain data, so a
// configurable layout later is a settings change. Each pane is one ViewDescriptor whose element
// loads its own data, so a pane defined by a folder's config could stand in for a built-in one
// later. A pane with nothing to show isn't shown (`hidden`). Loaded lazily by the shell;
// everything it starts belongs to the scope it is given.

import type { TopicView } from '@efs/sdk/tags';
import type { OwnerScope } from '../../platform/scope.ts';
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
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, type Signal, state } from '../../state/signals.ts';
import { type Composer, createComposer } from './compose.ts';
import { registerFilesElements } from './define.ts';
import {
  type ListingState,
  notFolder,
  pollLens,
  readmeRow,
  type ShownListing,
} from './folder-model.ts';
import { type TrailState, trailState, walkFor } from './folder-trail-state.ts';
import {
  type EfsFilesGovernance,
  type PollSource,
  type SettingSinks,
  settingSinks,
} from './governance.ts';
import {
  type FolderParts,
  folderTabs,
  lookChanged,
  type OpeningView,
  openingView,
} from './link-view.ts';
import type { EfsFilesListing } from './listing.ts';
import { createFolderNav, type FolderNav, landedFromStart, parentKey } from './navigation.ts';
import { type ObjectKindState, objectKindState, readerOf } from './object-kind.ts';
import type { EfsFilesOverview } from './overview.ts';
import { IDEAL_REM, MIN_REM, PROSE_MAX_REM } from './pane-fits.ts';
import { type PollDecides, pollsAt, SETTING_POLLS, settingRow } from './polls.ts';
import type { EfsFilesPreview } from './preview.ts';
import type { EfsFilesSubpaths } from './subpaths.ts';
import { watchTagSaves } from './tag-edits.ts';
import {
  type LinkState,
  linkState,
  placeLink,
  sameLink,
  shownLink,
  withoutLens,
} from './target.ts';
import { loadThreadSource } from './thread-source.ts';
import { filesTitle } from './title.ts';
import type { EfsFilesTopic, PlaceLink, PlaceOpened } from './topic.ts';
import { DEFAULT_TOPIC_VIEW } from './topic-model.ts';
import type { EfsFilesTree } from './tree.ts';
import type { EfsFilesView, FilesViewKind } from './views.ts';
import type { EfsFilesWiki } from './wiki.ts';
import type { EfsFilesWord } from './word.ts';

/** The panes, by their stable ids, in order. */
const DEFAULT_LAYOUT: PaneLayout = {
  panes: [
    { view: 'overview' },
    { view: 'wiki' },
    { view: 'governance' },
    { view: 'files' },
    { view: 'preview' },
  ],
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
  /** What the Files pane lists now: the other panes find the folder's README and poll in it. */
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
  /** The folder page on screen, when it is a folder (a shared path counts; a tag's list doesn't). */
  readonly folderPage: ReadonlySignal<Extract<ListingState, { phase: 'page' }> | undefined>;
  /**
   * A tag's (or an address's) list view: People I trust, Everyone, Unfiltered. Its own control and
   * the location row's view control (Everyone) both set it.
   */
  readonly topicView: Signal.State<TopicView>;
}

/** The Overview pane: the folder's short summary, and "Write a README" where it has none. */
function overview(host: AppHost, shared: Shared, scope: OwnerScope): HTMLElement {
  const element = document.createElement('efs-files-overview') as EfsFilesOverview;
  element.host = host;
  element.nav = shared.nav;
  element.shown = shared.shown;
  element.place = shared.place;
  element.trail = shared.trail;
  element.composer = shared.composer;
  element.start(scope);
  return element;
}

/**
 * The Wiki pane: the folder's README (or the front page its poll chose), in its own area, in the
 * look its poll chose.
 */
function wiki(host: AppHost, shared: Shared, scope: OwnerScope): HTMLElement {
  const element = document.createElement('efs-files-wiki') as EfsFilesWiki;
  element.host = host;
  element.nav = shared.nav;
  element.shown = shared.shown;
  element.place = shared.place;
  element.settings = shared.settings;
  // "The poll in Governance": the place's own link, opening on the Governance pane (a tab brought
  // forward where panes are tabs). Pressed again on the same link, it is brought forward again.
  // Either way that poll is scrolled into view there and its heading focused (Governance already
  // on screen at 1512 px and up does nothing visible otherwise: the poll may sit below another).
  let seq = 0;
  element.showPoll = (decides, placeLink) => {
    shared.asked.set({ link: placeLink, view: 'governance' });
    seq += 1;
    shared.pollAsked.set({ decides, seq });
    const where = host.location.get();
    if (where.kind !== 'realm' || !sameLink(where.link, placeLink)) host.openLink(placeLink);
    else shared.nav.frontAgain();
  };
  element.start(scope);
  return element;
}

/**
 * The Governance pane: the folder's polls (pollsAt), handed only what it shows (which polls, read
 * where) and where each setting poll's outcome goes, so a separate Vote app later is a move.
 */
function governance(host: AppHost, shared: Shared, scope: OwnerScope): HTMLElement {
  const element = document.createElement('efs-files-governance') as EfsFilesGovernance;
  element.host = host;
  element.sources = computed<readonly PollSource[]>(() => {
    const s = shared.folderPage.get();
    const efs = verifiedEfs(host.reader.get());
    if (!s || !efs) return [];
    const place = parentKey(s.folder);
    return pollsAt(s.rows).map((poll) => ({
      efs,
      place,
      folder: s.folder,
      poll,
      lens: pollLens(efs, s.folder, poll.author, readerOf(host)),
    }));
  });
  element.settings = shared.settings;
  // Comments read and plan through the SDK's text tags (loaded on first use).
  element.threads = loadThreadSource;
  // The Wiki asked to see a poll: once it is rendered and its pane shown (fronted as a tab, or a
  // new link's listing read), it is brought into view and its heading focused. Frames, not a
  // timer, and only for a few seconds: a poll that never shows is left alone.
  effect(scope, () => {
    const asked = shared.pollAsked.get();
    if (!asked) return;
    queueMicrotask(() => shared.pollAsked.set(undefined));
    let frames = 0;
    const tryShow = () => {
      if (scope.signal.aborted) return;
      const poll = element.querySelector(`efs-files-poll[data-decides="${asked.decides}"]`);
      const shown = poll?.querySelector('.efs-poll-title')?.getClientRects().length ?? 0;
      if (shown > 0) element.showPoll(asked.decides);
      else if (++frames < 300) requestAnimationFrame(tryShow);
    };
    requestAnimationFrame(tryShow);
  });
  element.start(scope);
  return element;
}

function view(
  host: AppHost,
  kind: FilesViewKind,
  nav: FolderNav,
  place: ReadonlySignal<PlaceLink | undefined>,
  trail: TrailState,
  listed?: ReadonlySignal<ShownListing | undefined>,
): HTMLElement {
  const element = document.createElement('efs-files-view') as EfsFilesView;
  element.kind = kind;
  element.host = host;
  element.nav = nav;
  element.place = place;
  element.trail = trail;
  element.listed = listed;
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
  const list = document.createElement('efs-files-listing') as EfsFilesListing;
  list.host = host;
  list.nav = shared.nav;
  list.object = shared.object;
  list.composer = shared.composer;
  list.shown = shared.shown;
  // A tag is also a shared path (James's model, PM 2026-12-09): like an address, it lists its own
  // named entries here (like a folder), with what's tagged at it below. Only a tag whose words the
  // fold refused has no path: then the tag's list alone.
  const tagged = computed(() => {
    const p = shared.place.get();
    return p?.status === 'topic' && !p.words;
  });
  list.suspended = tagged;
  // A shared path's sub-paths: raw (every author's), in their own group below its entries.
  const subpaths = document.createElement('efs-files-subpaths') as EfsFilesSubpaths;
  subpaths.host = host;
  subpaths.path = computed(() => {
    const p = shared.place.get();
    return p?.status === 'topic' && p.words ? { kind: 'path', words: p.words } : undefined;
  });
  const topic = document.createElement('efs-files-topic') as EfsFilesTopic;
  topic.host = host;
  topic.nav = shared.nav;
  topic.opened = shared.opened;
  topic.plain = shared.plain;
  topic.view = shared.topicView;
  // A one-word tag is its word's page, unless its own list was asked for (plain).
  const isWord = computed(() => {
    const p = shared.place.get();
    return p?.status === 'topic' && p.segments.length === 1 && shared.plain.get() !== p.canonical;
  });
  topic.place = computed(() => {
    const p = shared.place.get();
    // Names under an address resolve to their own link (the object resolver): nothing lists here.
    if (isWord.get() || (p?.status === 'home' && p.names.length > 0)) return undefined;
    return p;
  });
  const word = document.createElement('efs-files-word') as EfsFilesWord;
  word.host = host;
  word.nav = shared.nav;
  word.place = computed(() => (isWord.get() ? shared.place.get() : undefined));
  word.opened = shared.opened;
  word.plain = shared.plain;
  box.append(list, subpaths, topic, word);
  effect(scope, () => {
    list.hidden = tagged.get();
    subpaths.hidden = subpaths.path.get() === undefined;
    topic.hidden = topic.place.get() === undefined;
    word.hidden = !isWord.get();
  });
  // Leaving the plain tag (another place, or none) ends it.
  effect(scope, () => {
    const p = shared.place.get();
    const plain = shared.plain.get();
    if (plain !== undefined && p?.canonical !== plain)
      queueMicrotask(() => shared.plain.set(undefined));
  });
  list.start(scope);
  subpaths.start(scope);
  topic.start(scope);
  word.start(scope);
  return box;
}

function preview(host: AppHost, shared: Shared, scope: OwnerScope): HTMLElement {
  const element = document.createElement('efs-files-preview') as EfsFilesPreview;
  element.host = host;
  element.nav = shared.nav;
  element.object = shared.object;
  element.composer = shared.composer;
  element.tagEdits = shared.tagEdits;
  element.openTag = shared.openTag;
  element.target = shared.link;
  element.start(scope);
  return element;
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
    // A file opened by its readable link keeps that link (its object link is only inside); so
    // does a name nothing has in the reader's view, shown as the sub-path below it (an absence is
    // never written into the address, PM 2026-12-11).
    const shown = now.status === 'target' ? (now.readable ?? now.canonical) : undefined;
    const canonical =
      shown ??
      (now.status === 'topic'
        ? (now.fellFrom ?? now.canonical)
        : now.status === 'named'
          ? now.canonical
          : undefined);
    if (canonical !== undefined && canonical !== location.link) {
      queueMicrotask(() => host.openLink(canonical, { replace: true }));
    }
  });
}

export const entry: AppEntry = {
  mount(host: AppHost, scope: OwnerScope): AppMount {
    registerFilesElements();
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
        host.openLink(placeLink(words));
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
    const shared: Shared = {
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
      settings: settingSinks(),
      asked: state<{ readonly link: string; readonly view: OpeningView } | undefined>(undefined),
      pollAsked: state<{ readonly decides: PollDecides; readonly seq: number } | undefined>(
        undefined,
      ),
      folderPage: computed(() => {
        const s = shown.get();
        return s?.phase === 'page' && !notFolder(place.get()) ? s : undefined;
      }),
      topicView: state<TopicView>(DEFAULT_TOPIC_VIEW),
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
          queueMicrotask(() => reveal.set({ view: 'wiki', seq, from: 'governance' }));
        }
      });
    }
    // What the folder on screen has a pane for: its poll (Governance), its README (the Wiki).
    const parts = computed<FolderParts>(() => {
      const s = shown.get();
      if (notFolder(place.get())) return 'plain';
      if (!s || s.phase === 'loading') return 'pending';
      if (s.phase !== 'page') return 'plain';
      return pollsAt(s.rows).length > 0 ? 'poll' : readmeRow(s.rows) ? 'readme' : 'plain';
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
        'overview',
        {
          id: 'overview',
          title: 'files.overview.title',
          minRem: MIN_REM.overview,
          maxRem: PROSE_MAX_REM,
          idealRem: IDEAL_REM.overview,
          create: (s) => overview(host, shared, s),
        },
      ],
      [
        'wiki',
        {
          id: 'wiki',
          title: 'files.wiki.title',
          minRem: MIN_REM.wiki,
          idealRem: IDEAL_REM.wiki,
          maxRem: PROSE_MAX_REM,
          create: (s) => wiki(host, shared, s),
          // Plain view and Edit README, in the Wiki's header: chrome, outside the folder's themed area.
          headerActions: (element) => (element as EfsFilesWiki).headerActions(),
        },
      ],
      [
        'governance',
        {
          id: 'governance',
          title: 'files.governance.title',
          minRem: MIN_REM.governance,
          idealRem: IDEAL_REM.governance,
          maxRem: PROSE_MAX_REM,
          create: (s) => governance(host, shared, s),
        },
      ],
      [
        'files',
        {
          id: 'files',
          title: 'files.list.title',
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
          title: 'files.preview.title',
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
      location: view(host, 'location', nav, place, trail, shown),
      // The path bar holds the shell's view control at its inline end (views.ts).
      placesViewControl: true,
      navigation: tree(host, nav, trail, scope),
      // A link opens on what it names, also on a phone (link-view.ts): a folder on its Files, a
      // file on its Preview, the operator's start folder on its poll, else its README, else its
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
        });
      }),
      frontAgain: nav.fronts,
      // Where they are tabs, at a folder with a README (or a front-page poll) the Wiki shows before
      // the Overview; else at one with a poll, Governance does (link-view.ts).
      tabDefault: computed<TabDefault | undefined>(() => {
        const s = shared.folderPage.get();
        if (!s) return undefined;
        const wiki = readmeRow(s.rows) ?? settingRow(s.rows, 'front-page');
        return folderTabs(parentKey(s.folder), Boolean(wiki), pollsAt(s.rows).length > 0);
      }),
      reveal,
      // Whose view this is, for the location row's view control: a link's own Lens (the sender's
      // suggested view, with the way back to the person's own), and a tag list's Everyone.
      lensView: computed<AppLensView | undefined>(() => {
        const l = link.get();
        const where = host.location.get();
        const carried =
          l.status === 'target' || l.status === 'topic' || l.status === 'home' ? l.lens : undefined;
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
      // Panes with nothing to show aren't shown (James, 2026-12-10): the Wiki without a README (or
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
        const s = shared.folderPage.get();
        // The Wiki: a README, or a front page chosen by a poll (its line says so when it can't be).
        if (!s || (!readmeRow(s.rows) && !settingRow(s.rows, 'front-page'))) hidden.add('wiki');
        if (!s || pollsAt(s.rows).length === 0) hidden.add('governance');
        const l = link.get();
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
