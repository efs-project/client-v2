// The File Browser app: the OS's first app. Its default layout reproduces v1's three panes
// (overview / entries / preview) as plain data, so a configurable layout later is a settings
// change. Loaded lazily by the shell; everything it starts belongs to the scope it is given.

import type { OwnerScope } from '../../platform/scope.ts';
import type { AppEntry, AppHost, AppMount, PaneLayout, ViewDescriptor } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, type Signal, state } from '../../state/signals.ts';
import { type Composer, createComposer } from './compose.ts';
import { registerFilesElements } from './define.ts';
import type { ShownListing } from './folder-model.ts';
import { type TrailState, trailState, walkFor } from './folder-trail-state.ts';
import { openingView } from './link-view.ts';
import type { EfsFilesListing } from './listing.ts';
import { readerLangs } from './names.ts';
import { createFolderNav, type FolderNav, landedFromStart } from './navigation.ts';
import { type ObjectKindState, objectKindState, readerOf } from './object-kind.ts';
import type { EfsFilesOverview } from './overview.ts';
import { createPlaceNames, type NameContext, type PlaceNames } from './place-names.ts';
import type { EfsFilesPreview } from './preview.ts';
import type { EfsFilesSubpaths } from './subpaths.ts';
import { watchTagSaves } from './tag-edits.ts';
import { type LinkState, linkState, placeLink, sameLink, shownLink } from './target.ts';
import { filesTitle } from './title.ts';
import { type EfsFilesTopic, type PlaceLink, type PlaceOpened, tagLens } from './topic.ts';
import type { EfsFilesTree } from './tree.ts';
import type { EfsFilesView, FilesViewKind } from './views.ts';
import type { EfsFilesWord } from './word.ts';

const DEFAULT_LAYOUT: PaneLayout = {
  panes: [{ view: 'overview' }, { view: 'entries' }, { view: 'preview' }],
};

/**
 * Minimum widths side by side, in rem. Entries: a file name of about 24 characters on one line with
 * its kind and size beside it. 15 + 26 + 18 = 59 rem and two 4px dividers fit beside the navigation
 * at 1280 px, not at 1024 px, where the panes are tabs. Entries is the list (it keeps its own width); the Overview and
 * the Preview read, and share what is left (pane-host.ts, Material 3's fixed and flexible panes).
 */
const PREVIEW_RESTS: ReadonlySet<string> = new Set(['preview']);
const NOTHING_RESTS: ReadonlySet<string> = new Set();

const MIN_REM = { overview: 15, entries: 26, preview: 18 } as const;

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
  /** What the Entries pane lists now: the Overview finds the folder's README in it. */
  readonly shown: Signal.State<ShownListing | undefined>;
  /**
   * The tag or address the Entries pane lists instead of a folder: the route's, or the one a row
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
  /** Set by the Overview while the folder on screen shows its theme. */
  readonly themed: Signal.State<boolean>;
  /** Places' display names, for every pane (place-names.ts). */
  readonly placeNames: PlaceNames;
}

/** The Overview pane: the folder's README, or its summary. */
function overview(host: AppHost, shared: Shared, scope: OwnerScope): HTMLElement {
  const element = document.createElement('efs-files-overview') as EfsFilesOverview;
  element.host = host;
  element.nav = shared.nav;
  element.shown = shared.shown;
  element.place = shared.place;
  element.trail = shared.trail;
  element.composer = shared.composer;
  element.themed = shared.themed;
  element.placeNames = shared.placeNames;
  element.start(scope);
  return element;
}

function view(
  host: AppHost,
  kind: FilesViewKind,
  nav: FolderNav,
  place: ReadonlySignal<PlaceLink | undefined>,
  trail: TrailState,
  placeNames: PlaceNames,
  scope: OwnerScope,
): HTMLElement {
  const element = document.createElement('efs-files-view') as EfsFilesView;
  element.kind = kind;
  element.host = host;
  element.nav = nav;
  element.place = place;
  element.trail = trail;
  element.placeNames = placeNames;
  // While places' names are read: `data-reading`, so a test waits for exactly this.
  effect(scope, () => element.toggleAttribute('data-reading', placeNames.reading.get()));
  return element;
}

/** The navigation pane: the folder tree, following the trail. */
function tree(
  host: AppHost,
  nav: FolderNav,
  trail: TrailState,
  placeNames: PlaceNames,
  scope: OwnerScope,
): HTMLElement {
  const element = document.createElement('efs-files-tree') as EfsFilesTree;
  element.host = host;
  element.nav = nav;
  element.trail = trail;
  element.placeNames = placeNames;
  element.start(scope);
  return element;
}

/**
 * The Entries pane: a folder's listing, a tag's (or an address's) list, or a word's page (a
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
  list.placeNames = shared.placeNames;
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
  subpaths.placeNames = shared.placeNames;
  subpaths.path = computed(() => {
    const p = shared.place.get();
    return p?.status === 'topic' && p.words ? { kind: 'path', words: p.words } : undefined;
  });
  const topic = document.createElement('efs-files-topic') as EfsFilesTopic;
  topic.host = host;
  topic.nav = shared.nav;
  topic.opened = shared.opened;
  topic.plain = shared.plain;
  topic.placeNames = shared.placeNames;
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
  word.placeNames = shared.placeNames;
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
  element.placeNames = shared.placeNames;
  const link = shared.link;
  element.target = link;
  // Shared links are normalized (e.g. uppercase hex) to the SDK's canonical form, in place; so are
  // tag paths, folded by the SDK (a typed /Cars/Tesla shows as /cars/tesla), so a copied link is
  // the canonical one.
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
  element.start(scope);
  return element;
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
    const tagEdits = watchTagSaves(host, scope);
    // Places' names in the reader's own Lens and languages: one resolver for every pane.
    const nameContext = computed<NameContext | undefined>(
      () => {
        const efs = verifiedEfs(host.reader.get());
        if (!efs) return undefined;
        const reader = readerOf(host);
        const langs = readerLangs(host.translator.locale);
        return {
          efs,
          lens: tagLens(efs, undefined, reader),
          langs,
          key: `${reader?.toLowerCase() ?? ''}|${langs.join(',')}`,
        };
      },
      { equals: (a, b) => a?.efs === b?.efs && a?.key === b?.key },
    );
    const placeNames = createPlaceNames({ context: nameContext, edits: tagEdits, scope });
    const shared: Shared = {
      nav,
      trail,
      link,
      object,
      composer,
      shown: state<ShownListing | undefined>(undefined),
      place,
      opened,
      plain,
      tagEdits,
      openTag,
      themed: state(false),
      placeNames,
    };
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
          create: (s) => overview(host, shared, s),
        },
      ],
      [
        'entries',
        {
          id: 'entries',
          title: 'files.entries.title',
          minRem: MIN_REM.entries,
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
          named: (words) => placeNames.segments(words),
          home: (address) => placeNames.home(address),
        }),
      ),
      location: view(host, 'location', nav, place, trail, placeNames, scope),
      navigation: tree(host, nav, trail, placeNames, scope),
      // A link opens on what it names, also on a phone (link-view.ts): a folder on its Entries, a
      // file on its Preview, the operator's start folder on its Overview.
      linkView: computed(() => {
        const l = link.get();
        const where = host.location.get();
        const start = host.startLink?.get();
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
        });
      }),
      frontAgain: nav.fronts,
      // Nothing to preview: no new file being written, and no link, a tag's or an address's
      // (listed in Entries), or a folder's (the Preview would only say it is a folder). The
      // same cases as the Preview's own "Select an entry" and "This link is a folder". The
      // Preview then rests as a strip and the Overview reads in its width.
      resting: computed(() => {
        if (composer.current.get()) return NOTHING_RESTS;
        const l = link.get();
        const resting =
          l.status === 'none' ||
          l.status === 'topic' ||
          (l.status === 'home' && l.names.length === 0) ||
          (l.status === 'target' && shared.object.kind.get().status === 'folder');
        return resting ? PREVIEW_RESTS : NOTHING_RESTS;
      }),
    };
  },
};

export default entry;
