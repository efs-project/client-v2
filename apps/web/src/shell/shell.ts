// The OS shell: one <wa-page> (header, location bar, navigation, main) hosting one app at a
// time. It knows nothing about files: the active app supplies its location bar, navigation and
// panes. Each app is loaded lazily and lives in its own scope, disposed when it is replaced.

import {
  formatRealmRoute,
  formatRoute,
  type OsRoute,
  parseRoute,
  type RealmRef,
  sameRoute,
} from '../boot/route.ts';
import { type AccountNames, accountNamesOf } from '../platform/account-names.ts';
import { effectiveScheme } from '../platform/appearance.ts';
import type { Hosting } from '../platform/hosting.ts';
import { createScope, type OwnerScope } from '../platform/scope.ts';
import type { LayoutWidths } from '../platform/settings/model.ts';
import {
  checkEndpoint,
  EMPTY_CONFIG,
  effectiveCountNetworks,
  type FolderViewChange,
  type FolderViewOptions,
  readPlainViews,
  realmOf,
} from '../platform/settings/model.ts';
import {
  storedGateways,
  withGateway,
  withPublicGateways,
} from '../platform/settings/public-gateways.ts';
import { effect } from '../state/effect.ts';
import { computed, state } from '../state/signals.ts';
import { EfsElement, html, nothing } from '../ui/element.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import { appIcon } from '../ui/icons.ts';
import { efsLogo } from '../ui/logo.ts';
import { modalShowing } from '../ui/modal.ts';
import { labelText } from '../ui/visible-text.ts';
import { advisoryLine } from './advisory.ts';
import {
  type AppDescriptor,
  type AppHost,
  type AppLocation,
  type AppMount,
  resolveLayout,
} from './apps.ts';
import { communityLinks } from './community-links.ts';
import type { DraftStore } from './drafts.ts';
import { type Drive, drivesOf, elsewhereLines, sameDrives } from './drives.ts';
import type { EfsLensControl, LensControlModel } from './lens-control.ts';
import {
  createLensEdits,
  type LensEdits,
  type LensScope,
  type QuickResult,
  sameLensScope,
} from './lens-edits.ts';
import { lensCap, ownList, sameList, viewSource } from './lens-state.ts';
import { OPEN_SETTINGS_EVENT } from './network-indicator.ts';
import type { OsState } from './os-state.ts';
import type { PaneWidths } from './pane-host.ts';
import type { ReaderSession } from './reader-state.ts';
import { shownOutcome } from './save-outcome.ts';
import { SHOW_SAVE_EVENT, sayUrgently } from './save-row-state.ts';
import { describeSave, type EfsSavesBanner, type ViewNotice } from './saves-banner.ts';
import type { SavesSession } from './saves-state.ts';
import type { EfsSettingsPanel } from './settings-panel.ts';
import { followStickyInset } from './sticky-inset.ts';
import { clampTreeWidth, treeWidth } from './tree-width.ts';
import type { WalletSession } from './wallet-state.ts';
import type { EfsWallet } from './wallet-ui.ts';
import type { WriterSession } from './writer-state.ts';

/**
 * The window width, in rem, that holds the navigation as a column beside the app's panes: below
 * it, the navigation is in a drawer (Web Awesome's own, wa-page's mobile view). A rule on the
 * window's width alone (James, 2026-12-12), never on what is shown, so selecting something never
 * makes the tree appear or go. 93 rem: the navigation (15, `--menu-width` in app.css) beside the
 * File Browser's three panes at their default widths (Wiki 25, Data 27, Selected item 26;
 * apps/files/pane-fits.ts): a column at 1512 px (94.5 rem), the drawer at 1280.
 */
const NAVIGATION_ROOM_REM = 93;

/** How long a divider rests before its width is saved (one settings write per drag). */
const LAYOUT_SAVE_MS = 400;

/**
 * Whether an event came from this split's own divider (in its shadow root), not a pane split's
 * inside it: their keys and clicks pass through the tree's split on their way.
 */
const onOwnDivider = (event: Event): boolean =>
  event
    .composedPath()
    .some(
      (node) =>
        node instanceof Element &&
        node.part.contains('divider') &&
        (node.getRootNode() as ShadowRoot).host === event.currentTarget,
    );

const rootPx = (): number =>
  Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

type AppSlot =
  | { readonly status: 'loading'; readonly app: AppDescriptor }
  | { readonly status: 'ready'; readonly app: AppDescriptor; readonly mount: AppMount }
  | { readonly status: 'failed'; readonly app: AppDescriptor }
  | { readonly status: 'unknown'; readonly requested: string }
  | { readonly status: 'too-long' };

export class EfsShell extends EfsElement {
  static override properties = {
    os: { attribute: false },
    reader: { attribute: false },
    wallet: { attribute: false },
    writer: { attribute: false },
    saves: { attribute: false },
    drafts: { attribute: false },
    hosting: { attribute: false },
    translator: { attribute: false },
    apps: { attribute: false },
  };
  declare os: OsState;
  declare reader: ReaderSession;
  declare wallet: WalletSession;
  declare writer: WriterSession;
  declare saves: SavesSession;
  /** Unsaved edits, kept in this tab's memory across navigation. */
  declare drafts: DraftStore;
  /** How this copy is hosted (a shared IPFS path gateway runs read-only). */
  declare hosting: Hosting;
  declare translator: Translator;
  declare apps: readonly AppDescriptor[];

  #slot = state<AppSlot | undefined>(undefined);
  #appScope: OwnerScope | undefined;
  #loadGeneration = 0;
  /** The drive the app was mounted for (#driveKey): an app's state belongs to one drive. */
  #mountedDrive: string | undefined;
  #shellScope: OwnerScope | undefined;
  /**
   * What the page last said about saves, in one live region that is always in the document:
   * a region inserted together with its text (the banner appears only once there are saves) is
   * not reliably read out. Polite: it never interrupts what the person is doing.
   */
  #announcement = state('');
  /**
   * The same, assertive, for a save that needs the person or may not have gone out: this is how
   * they hear it wherever they are (the notifications may be collapsed to one line).
   */
  #alert = state('');
  /**
   * What waits for a modal dialog to close, by save (a save's later news replaces its earlier):
   * the page outside it is inert while it shows (a save handed to the banner as its review closes
   * is), so a region there would change unheard.
   */
  #held = new Map<string, News>();
  /** Looks again for a modal dialog while something waits (one removed while open says nothing). */
  #recheck: ReturnType<typeof setTimeout> | undefined;
  /** Each save's outcome when last announced, so only changes are spoken. */
  #announced = new Map<string, string>();
  /**
   * <wa-page> starts as "desktop" and switches only after its first resize measurement, so a
   * phone would briefly lay out the desktop columns (wider than the screen). Its first render gets
   * the right view from the window; from then on its own measurement decides.
   */
  #initialView: 'mobile' | 'desktop' =
    innerWidth < NAVIGATION_ROOM_REM * rootPx() ? 'mobile' : 'desktop';
  /**
   * The navigation's state, as <wa-page> reflects it (its `view`, and `nav-open` for its drawer),
   * and whether the person closed the column where it has room: the navigation button opens and
   * closes it at every width (James, 2026-12-12).
   */
  #nav = state<{ readonly view: 'mobile' | 'desktop'; readonly open: boolean }>({
    view: this.#initialView,
    open: false,
  });
  #navClosed = state(false);
  #navObserver: MutationObserver | undefined;
  /**
   * The widths dragged in this tab (the tree's, each pane's), ahead of the settings record: they
   * hold for the tab even where the record can't be written (a newer client's), and while a save
   * waits. `null` for the tree: put back to its default.
   */
  #widths = state<{ readonly tree?: number | null; readonly panes?: Record<string, number> }>({});
  /** The tree divider's width as last rendered, in pixels: a reposition at it is not a drag. */
  #treeRendered: number | undefined;
  /** What waits to be saved, and its timer: a drag fires many repositions, saved once it rests. */
  #layoutPending: { tree?: number | null; panes?: Record<string, number> } = {};
  #layoutTimer: ReturnType<typeof setTimeout> | undefined;
  /** Keeps the page's scroll-padding clear of its sticky stack (WCAG 2.4.11; sticky-inset.ts). */
  #stickyInset: { settle(): void } | undefined;

  protected override createRenderRoot() {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#shellScope = createScope();
    const onOpen = (event: Event) =>
      this.querySelector<EfsSettingsPanel>('efs-settings-panel')?.open(
        (event as CustomEvent<{ section?: 'appearance' | 'network' | 'data' }>).detail?.section,
      );
    this.addEventListener(OPEN_SETTINGS_EVENT, onOpen);
    this.#shellScope.defer(() => this.removeEventListener(OPEN_SETTINGS_EVENT, onOpen));
    // Show, on a listing's row: to that save's row in the banner.
    const onShow = (event: Event) =>
      this.querySelector<EfsSavesBanner>('efs-saves-banner')?.focusSave(
        (event as CustomEvent<string>).detail,
      );
    this.addEventListener(SHOW_SAVE_EVENT, onShow);
    this.#shellScope.defer(() => this.removeEventListener(SHOW_SAVE_EVENT, onShow));
    // A dialog closed (WA's wa-after-hide comes after its <dialog> closes): say what waited, once
    // focus has settled. Web Awesome gives focus back to the trigger, and the Files app moves it to
    // the Entries pane when the trigger is gone, each on a timer queued before this one: a focus
    // move after an alert cuts it off. Focus arriving also says what waited, in case a dialog went
    // without wa-after-hide (removed while open).
    const settled = () => {
      if (this.#held.size > 0) setTimeout(() => this.#say());
    };
    this.addEventListener('wa-after-hide', settled);
    this.addEventListener('focusin', settled);
    this.#shellScope.defer(() => {
      this.removeEventListener('wa-after-hide', settled);
      this.removeEventListener('focusin', settled);
      clearTimeout(this.#recheck);
      this.#recheck = undefined;
    });
    // Reconnected, <wa-page> is already here and no render may follow; else updated() starts it.
    const page = this.querySelector('wa-page');
    if (page) {
      this.#stickyInset = followStickyInset(page, this.#shellScope);
      this.#followNav(page);
    }
    // The app's area look (AppMount.area): its sheet adopted on the document while it applies,
    // and taken away when it no longer does (another theme, Plain view, another app).
    let adopted: CSSStyleSheet | undefined;
    const adopt = (sheet: CSSStyleSheet | undefined) => {
      if (sheet === adopted) return;
      const others = document.adoptedStyleSheets.filter((s) => s !== adopted);
      document.adoptedStyleSheets = sheet ? [...others, sheet] : others;
      adopted = sheet;
    };
    effect(this.#shellScope, () => {
      const slot = this.#slot.get();
      const area = slot?.status === 'ready' ? slot.mount.area?.get() : undefined;
      adopt(area?.sheet);
    });
    this.#shellScope.defer(() => adopt(undefined));
    // Unsaved edits live only in this tab: ask before a reload or closing the tab loses them.
    // Listening only while one exists keeps the page eligible for the back/forward cache
    // otherwise. (iOS Safari has no beforeunload: there, nothing asks.)
    const guard = (event: BeforeUnloadEvent) => event.preventDefault();
    let guarding = false;
    effect(this.#shellScope, () => {
      const unsaved = this.drafts.count.get() > 0;
      if (unsaved === guarding) return;
      guarding = unsaved;
      if (unsaved) addEventListener('beforeunload', guard);
      else removeEventListener('beforeunload', guard);
    });
    this.#shellScope.defer(() => removeEventListener('beforeunload', guard));
    // Save outcomes as they change ("Saved · confirming", "Saved", "Partially saved (2 of 5)…").
    effect(this.#shellScope, () => {
      const s = this.saves.state.get();
      const saves = s.status === 'READY' ? s.saves : [];
      const network = this.os.network.get();
      const next = new Map<string, string>();
      const news: News[] = [];
      for (const p of saves) {
        const later = this.saves.later.get();
        const outcome = shownOutcome(p, later);
        const kind = outcome.kind === 'resplit' && outcome.later ? 'resplit-later' : outcome.kind;
        next.set(p.sequenceId, kind);
        if (this.#announced.get(p.sequenceId) !== kind) {
          // Said as the row says it: the words point at the line only while one shows.
          const warned =
            advisoryLine(this.saves.advisories.get().get(p.sequenceId.toLowerCase())) !== undefined;
          const words = describeSave(p, network, this.translator, later, outcome, warned);
          news.push({ sequenceId: p.sequenceId, words, urgent: sayUrgently(outcome) });
        }
      }
      this.#announced = next;
      if (news.length > 0) queueMicrotask(() => this.#say(news));
    });
    // The tab's title follows what the app shows: "<name> · EFS", else "EFS".
    effect(this.#shellScope, () => {
      const slot = this.#slot.get();
      const name = slot?.status === 'ready' ? slot.mount.title?.get() : undefined;
      const t = this.translator.t.bind(this.translator);
      // A tab title is plain text: hidden characters in the name in their bracket form.
      const placed = name
        ? t('shell.title.place', { name: labelText(name) })
        : t('shell.title.bare');
      // MF2 wraps the name in bidi isolates (U+2068…U+2069), which tab strips draw as spaces. They
      // stay only where they do something: a name with a right-to-left letter, or a
      // right-to-left page, where they keep "· EFS" on its side. The DOM keeps them everywhere.
      const text =
        (name && RTL_LETTER.test(name)) || this.translator.dir === 'rtl'
          ? placed
          : placed.replace(BIDI_ISOLATES, '');
      if (document.title !== text) document.title = text;
    });
    // Links are kept in the address bar's form, in place: the head left out on the reader's
    // default chain, a chain number given as its short name (docs/design/links.md). A link to a chain this
    // site doesn't set up stays as it is, and the view says so: never a silent change of chain.
    effect(this.#shellScope, () => {
      const route = this.os.route.get();
      // Only when the address and the route (and the network it chose) agree. Between a hash
      // change and its hashchange event the signal still holds the old route, and a settings
      // change landing there would act on an old route or an old network: the old link written
      // back over the new, or a new headed link put on the default chain. The hashchange to come
      // sets the signal and this runs again. An in-page anchor leaves the signal alone, so the two
      // stay apart and nothing is redirected, as before.
      if (!sameRoute(route, parseRoute(new URL(location.href)))) return;
      const realm = this.#realm.get();
      const hash = location.hash;
      let target: string | undefined;
      // No route, or an in-page anchor, stays: only a written link is put in canonical form.
      if (realm && route.kind === 'realm' && hash.includes('/'))
        target = formatRealmRoute(realm, route.link);
      if (target !== undefined && target !== hash) {
        const to = target;
        // Only if the address is still the one read here; a newer one gets its own run.
        queueMicrotask(() => {
          if (location.hash === hash) this.#go(to, true);
        });
      }
    });
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#appScope?.dispose();
    this.#shellScope?.dispose();
    this.#stickyInset = undefined;
  }

  override updated(): void {
    // <wa-page> exists from the first render on. A render may have put in or taken out a part of
    // the sticky stack, or swapped what is in one (the location bar's lens chip for the Files path
    // bar, whose elements draw a moment later): measured at the next frame, not now.
    const page = this.querySelector('wa-page');
    if (this.#stickyInset) this.#stickyInset.settle();
    else if (page && this.#shellScope)
      this.#stickyInset = followStickyInset(page, this.#shellScope);
    if (page && !this.#navObserver) this.#followNav(page);
    // Web Awesome names every divider "Resize" and takes no label: the tree's says what it sizes.
    const split = this.querySelector<HTMLElement & { updateComplete: Promise<unknown> }>(
      'wa-split-panel.efs-tree-split',
    );
    void split?.updateComplete.then(() =>
      split.shadowRoot
        ?.querySelector('[part~="divider"]')
        ?.setAttribute('aria-label', this.translator.t('shell.navigation.resize')),
    );
  }

  #keepPaneWidth = (key: string, px: number): void => this.#keepWidths({ panes: { [key]: px } });

  /** The widths in force: this tab's drags over the saved ones (the settings record's `layout`). */
  #layout(): { readonly tree: number | undefined; readonly panes: PaneWidths } {
    const saved: LayoutWidths = this.os.settings.get().layout ?? {};
    const tab = this.#widths.get();
    return {
      tree: tab.tree === null ? undefined : (tab.tree ?? saved.tree),
      panes: { ...saved.panes, ...tab.panes },
    };
  }

  /**
   * Keeps a drag for this tab at once, and saves it to the settings record (this device only)
   * once the dragging rests: one write per drag, not one per frame. Where the record can't be
   * written (storage refused, a newer client's record, a shared gateway) the tab still keeps it.
   */
  #keepWidths(change: { tree?: number | null; panes?: Record<string, number> }): void {
    const tab = this.#widths.get();
    this.#widths.set({
      ...tab,
      ...('tree' in change ? { tree: change.tree } : {}),
      ...(change.panes ? { panes: { ...tab.panes, ...change.panes } } : {}),
    });
    const pending = this.#layoutPending;
    this.#layoutPending = {
      ...pending,
      ...('tree' in change ? { tree: change.tree } : {}),
      ...(change.panes ? { panes: { ...pending.panes, ...change.panes } } : {}),
    };
    clearTimeout(this.#layoutTimer);
    this.#layoutTimer = setTimeout(() => void this.#saveWidths(), LAYOUT_SAVE_MS);
  }

  async #saveWidths(): Promise<void> {
    const change = this.#layoutPending;
    this.#layoutPending = {};
    this.#layoutTimer = undefined;
    await this.os.updateSettings((s) => {
      const was: LayoutWidths = s.layout ?? {};
      const panes = { ...was.panes, ...change.panes };
      const tree = 'tree' in change ? (change.tree ?? undefined) : was.tree;
      const layout: { tree?: number; panes?: Record<string, number> } = {};
      if (tree !== undefined) layout.tree = tree;
      if (Object.keys(panes).length > 0) layout.panes = panes;
      const { layout: _was, ...rest } = s;
      return Object.keys(layout).length > 0 ? { ...rest, layout } : rest;
    });
  }

  /**
   * The tree's divider moved. At the width last rendered it is the render's own event; otherwise
   * the person dragged it (a pointer or the arrow keys): kept within the limits (tree-width.ts),
   * for the tab and on this device. A pane divider's event bubbles here too; only its own counts.
   */
  #onTreeMoved = (event: Event): void => {
    if (event.target !== event.currentTarget) return;
    const split = event.currentTarget as HTMLElement & { positionInPixels: number };
    const px = split.positionInPixels;
    // No column (the drawer, or closed): no divider to drag, only the render's own events.
    if (this.#treeRendered === undefined || Math.abs(px - this.#treeRendered) < 1) return;
    const kept = Math.round(clampTreeWidth(px, rootPx()));
    this.#treeRendered = kept;
    // Web Awesome clamps what it draws to --min and --max, not its position: put the position at
    // the width drawn, so the keys step from there and its value says what is shown. After its
    // update: a property set while it updates is not seen by its own watchers.
    if (Math.abs(kept - px) >= 1) {
      const s = split as typeof split & { updateComplete: Promise<unknown> };
      void s.updateComplete.then(() => {
        if (this.#treeRendered === kept) split.positionInPixels = kept;
      });
    }
    this.#keepWidths({ tree: kept });
  };

  /** Home on the tree's divider, or a double click on it: the default width again. */
  #onTreeKey = {
    capture: true,
    handleEvent: (event: KeyboardEvent): void => {
      if (event.key !== 'Home' || !onOwnDivider(event)) return;
      // Ahead of Web Awesome's own Home (position 0, which would only hit the minimum).
      event.preventDefault();
      event.stopPropagation();
      this.#resetTree();
    },
  };

  #onTreeDoubleClick = (event: Event): void => {
    if (onOwnDivider(event)) this.#resetTree();
  };

  #resetTree(): void {
    this.#keepWidths({ tree: null });
  }

  /** Follows <wa-page>'s view and drawer, for the navigation button's name and state. */
  #followNav(page: Element): void {
    this.#navObserver?.disconnect();
    const read = () =>
      this.#nav.set({
        view: page.getAttribute('view') === 'mobile' ? 'mobile' : 'desktop',
        open: page.hasAttribute('nav-open'),
      });
    this.#navObserver = new MutationObserver(read);
    this.#navObserver.observe(page, { attributes: true, attributeFilter: ['view', 'nav-open'] });
    read();
  }

  /**
   * The navigation button: in the mobile view <wa-page> opens and closes its drawer itself (the
   * button's `data-toggle-nav`), and gives focus back to the button when it closes; where the
   * window has room, it shows or hides the column.
   */
  #toggleNav(): void {
    if (this.#nav.get().view === 'desktop') this.#navClosed.set(!this.#navClosed.get());
  }

  /** Navigates to a fragment; `replace` keeps history meaningful for automatic redirects. */
  #go(hash: string, replace = false): void {
    if (replace) {
      history.replaceState(history.state, '', hash);
      this.os.route.set(parseRoute(new URL(location.href)));
    } else {
      location.hash = hash;
    }
  }

  /**
   * The realm in view, as links write it: the network the route names, else the default one.
   * Undefined while no network is set up, or the link names a chain this site doesn't.
   */
  #realm = computed<RealmRef | undefined>(() => {
    const now = this.os.network.get();
    if (!('network' in now)) return undefined;
    const config = this.os.config.get();
    return realmOf(
      config.status === 'OK' ? config.config : EMPTY_CONFIG,
      this.os.settings.get(),
      now.network.definition,
    );
  });

  /**
   * Goes to a route written with its chain head (a draft's), unless it is the place already
   * shown: on the default network the address bar spells it without the head, and a second
   * history entry for the same place would make Back seem to do nothing.
   */
  #openRoute = (route: string): void => {
    const to = parseRoute(new URL(route, location.href));
    const here = this.os.route.get();
    const realm = this.#realm.get();
    const shown =
      to.kind === 'realm' &&
      here.kind === 'realm' &&
      realm !== undefined &&
      to.head === realm.head &&
      to.link === here.link;
    if (!shown) location.hash = route;
  };

  #targetApp(route: OsRoute): AppDescriptor | string | 'too-long' {
    // Realm links open in the default app (the File Browser handles links).
    if (route.kind === 'realm') return this.apps[0] as AppDescriptor;
    if (route.kind === 'too-long') return 'too-long';
    if (route.kind === 'malformed') return route.raw;
    return this.apps.find((a) => a.id === route.app) ?? route.app;
  }

  /** Called when the route may name a different app. Loads it only if it changed. */
  #syncApp(): void {
    const target = this.#targetApp(this.os.route.get());
    const current = this.#slot.get();
    if (target === 'too-long') {
      if (current?.status !== 'too-long') {
        this.#appScope?.dispose();
        this.#slot.set({ status: 'too-long' });
      }
      return;
    }
    if (typeof target === 'string') {
      if (current?.status !== 'unknown' || current.requested !== target) {
        this.#appScope?.dispose();
        this.#slot.set({ status: 'unknown', requested: target });
      }
      return;
    }
    // Same app (loading, ready, or failed): nothing to do. A failed load is retried only from its
    // own "Try again" button, never by re-rendering. Another drive mounts the app again: what an
    // app keeps (its folder tree, names, listings, trail) is keyed by path, never by network, so
    // nothing of one drive may show under another.
    const drive = this.#driveKey.get();
    if (current && 'app' in current && current.app.id === target.id) {
      if (current.status === 'failed' || this.#mountedDrive === drive) return;
      this.#refocusAfterDriveChange();
    }
    void this.#load(target);
  }

  /**
   * The drive in view, as the app is mounted for it: the network's id, a chain this site doesn't
   * set up by the name the link gave it, else none.
   */
  #driveKey = computed(() => {
    const now = this.os.network.get();
    if ('network' in now) return `network:${now.network.definition.id}`;
    return now.status === 'UNKNOWN_REALM' ? `unknown:${now.named}` : now.status;
  });

  /** The site's networks as drives (AppHost.drives). */
  #drives = computed<readonly Drive[]>(
    () =>
      drivesOf(this.os.config.get(), this.os.settings.get(), this.os.network.get()).map(
        (d) => d.drive,
      ),
    { equals: sameDrives },
  );

  /**
   * A drive chosen in the navigation (the tree) or the location bar (the drive menu) mounts the
   * app again, which takes away the element that had focus. Focus goes to the same control of the
   * new mount (the open drive's tree node, or the drive menu) once it is drawn, unless the person
   * has moved it meanwhile.
   */
  #refocusAfterDriveChange(): void {
    const active = document.activeElement;
    const navigation = this.querySelector('nav.efs-navigation');
    const location = this.querySelector('.efs-subheader');
    const region = navigation?.contains(active)
      ? 'nav.efs-navigation'
      : location?.contains(active)
        ? '.efs-subheader'
        : undefined;
    if (!region) return;
    const target =
      region === 'nav.efs-navigation'
        ? 'wa-tree-item.efs-drive-in-view'
        : 'wa-button.efs-drive-menu-button';
    // The region itself is drawn again with the new mount: watch the shell for it, and never take
    // the old mount's control (still in the page until the new one replaces it).
    const stale = new Set(this.querySelectorAll(`${region} ${target}`));
    queueMicrotask(() => {
      const scope = this.#appScope;
      if (!scope) return;
      /** True once done: focus placed, or already moved by the person (left where it is). */
      const settle = (): boolean => {
        const now = document.activeElement;
        const moved =
          now !== null &&
          now !== active &&
          now !== document.body &&
          now !== document.documentElement &&
          now.isConnected;
        if (moved) return true;
        const found = [...this.querySelectorAll<HTMLElement>(`${region} ${target}`)].find(
          (el) => !stale.has(el),
        );
        if (!found) return false;
        // Not focusable until it is upgraded (its tabindex is set then): keep watching till it is.
        found.focus();
        return document.activeElement === found;
      };
      if (settle()) return;
      const watch = new MutationObserver(() => {
        if (settle()) watch.disconnect();
      });
      watch.observe(this, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['tabindex'],
      });
      scope.defer(() => watch.disconnect());
    });
  }

  async #load(app: AppDescriptor): Promise<void> {
    const generation = ++this.#loadGeneration;
    this.#mountedDrive = this.#driveKey.get();
    this.#appScope?.dispose();
    const scope = this.#shellScope ? this.#shellScope.child() : createScope();
    this.#appScope = scope;
    this.#slot.set({ status: 'loading', app });
    try {
      const entry = await app.load();
      if (generation !== this.#loadGeneration || scope.signal.aborted) return;
      const host = this.#hostFor(app);
      // What the app needs at its first paint (AppEntry.prepare): bounded by the app, never fatal.
      await entry.prepare?.(host, scope.signal).catch((error: unknown) => console.error(error));
      if (generation !== this.#loadGeneration || scope.signal.aborted) return;
      const mount = entry.mount(host, scope);
      this.#slot.set({ status: 'ready', app, mount });
    } catch (error) {
      if (generation !== this.#loadGeneration) return;
      this.#slot.set({ status: 'failed', app });
      console.error(error);
    }
  }

  /** The one name lookup for the network in view (platform/account-names.ts). */
  #names = computed<AccountNames>(() => {
    const now = this.os.network.get();
    return accountNamesOf('network' in now ? now.network : undefined);
  });

  /**
   * How the Folder view shows places: the Settings record's (local only), with this tab's own
   * choices on top until they are saved. A record this client may not write (a newer client's)
   * still lets the person switch, for this tab.
   */
  #folderViewTab = state<FolderViewChange>({});
  #folderView = computed<FolderViewOptions>(() => ({
    ...this.os.settings.get().views.folder,
    ...this.#folderViewTab.get(),
  }));

  /** Pictures in listings: the Settings record's (local only), MB as bytes. */
  #listingPictures = computed(() => {
    const c = this.os.settings.get().content;
    return {
      on: c.listingPictures,
      maxBytes: Math.floor(c.listingPictureMaxMB * 1024 * 1024),
      maxSvgBytes: Math.floor(c.listingSvgMaxKB * 1024),
      maxPixels: Math.floor(c.listingPictureMaxMegapixels * 1_000_000),
      readsAtOnce: c.listingPictureReadsAtOnce,
    };
  });

  /**
   * Votes in hand (planned, in review or being sent) in any pane: while any is, tile pictures
   * start no new read, so a vote's reads never wait behind them on the person's RPC.
   */
  #tileHolds = state(0);
  #tilesHeld = computed(() => this.#tileHolds.get() > 0);

  /** The folders this person views plain on the network in view (Settings record, local only). */
  #plainViews = computed<ReadonlySet<string>>(() => {
    const now = this.os.network.get();
    if (!('network' in now)) return new Set();
    return new Set(
      this.os.settings.get().network.overrides[now.network.definition.id]?.plainViews ?? [],
    );
  });

  /** The session's SDK instance while it has one (opening, pinning or pinned): names and ids. */
  #lensEfs = computed(() => {
    const s = this.reader.state.get();
    return 'efs' in s ? s.efs : undefined;
  });

  /** The person's own view on the network in view (Settings), when they chose one. */
  #myLens = computed(() => {
    const now = this.os.network.get();
    return ownList('network' in now ? now.network.myLens : undefined);
  });

  /**
   * The person's view in order (principal ids, lowercase): their own list, else the session's
   * default Lens (this site's view). Undefined until a session says it.
   */
  #lensList = computed<readonly string[] | undefined>(
    () => {
      const mine = this.#myLens.get();
      if (mine) return mine;
      return this.#lensEfs.get()?.lens.default.principals.map((p) => p.toLowerCase());
    },
    { equals: (a, b) => (a && b ? sameList(a, b) : a === b) },
  );

  /** The network in view and the deployment it is configured with: where a view is kept. */
  #lensScope = computed<LensScope | undefined>(
    () => {
      const now = this.os.network.get();
      if (!('network' in now)) return undefined;
      return { network: now.network.definition.id, deployment: now.network.definition.deployment };
    },
    { equals: (a, b) => (a && b ? sameLensScope(a, b) : a === b) },
  );

  /** A configured network's name. */
  #networkLabel(id: string): string | undefined {
    const config = this.os.config.get();
    return config.status === 'OK'
      ? config.config.networks.find((n) => n.id === id)?.label
      : undefined;
  }

  /** Changes to the person's own view: quick Add and Remove, Undo, the editor's Save (lens-edits.ts). */
  #lensEdits: LensEdits = createLensEdits({
    update: (change) => this.os.updateSettingsOrRefuse(change),
    settings: () => this.os.settings.get(),
    scope: () => this.#lensScope.get(),
    deploymentOf: (id) => {
      const config = this.os.config.get();
      return config.status === 'OK'
        ? config.config.networks.find((n) => n.id === id)?.deployment
        : undefined;
    },
    // This site's view as the session read it (openReader's siteLens), or nothing: never the
    // session's default Lens, which can still be a list the person has just reset or undone.
    inherited: () => {
      const s = this.reader.state.get();
      return 'siteLens' in s ? s.siteLens : undefined;
    },
    cap: () => {
      const efs = this.#lensEfs.get();
      return efs ? lensCap(efs.deployment.limits.maxLensPrincipals) : undefined;
    },
  });

  /** What the location row's view control reads and does (shell/lens-control.ts). */
  #lensModel: LensControlModel = {
    efs: this.#lensEfs,
    list: this.#lensList,
    source: computed(() => {
      const now = this.os.network.get();
      const source = viewSource({
        mine: this.#myLens.get(),
        site: 'network' in now ? now.network.definition.lensList : undefined,
      });
      return source === 'link' ? 'deployment' : source;
    }),
    site: computed(() => {
      const s = this.reader.state.get();
      return 'siteLens' in s ? s.siteLens : undefined;
    }),
    tooLong: computed(() => {
      const s = this.reader.state.get();
      const over = 'myLensTooLong' in s ? s.myLensTooLong : undefined;
      return over ? { count: over.list.length, cap: over.cap, max: over.max } : undefined;
    }),
    you: computed(() => {
      const account = this.writer.readingAccount.get();
      const efs = this.#lensEfs.get();
      return account && efs ? efs.lens.principalOf(account as never).toLowerCase() : undefined;
    }),
    names: this.#names,
    app: computed(() => {
      const slot = this.#slot.get();
      return slot?.status === 'ready' ? slot.mount.lensView?.get() : undefined;
    }),
    scope: this.#lensScope,
    networkLabel: (id) => this.#networkLabel(id),
    tabOnly: () => this.hosting?.shared === true,
    base: () => this.#lensEdits.base(),
    save: (base, list) => this.#lensEdits.save(base, list),
    openLink: (link) => {
      const realm = this.#realm.get();
      if (realm) this.#go(formatRealmRoute(realm, link));
    },
  };

  /**
   * The view control, rendered where the app's location bar puts it (its inline end), else in the
   * shell's location row: one element, one editor (its dialog is never moved while open).
   */
  #viewControl() {
    return html`<efs-lens-control
      class="efs-lens-control"
      .model=${this.#lensModel}
      .translator=${this.translator}
    ></efs-lens-control>`;
  }

  #openLens(): void {
    this.querySelector<EfsLensControl>('efs-lens-control')?.open();
  }

  /**
   * What the last "Add to my view" or "Remove from my view" did, with Undo (the notifications), and
   * where that Undo acts (`undoScope`).
   */
  #viewNotice = state<(ViewNotice & { readonly undoScope?: LensScope }) | undefined>(undefined);

  /** The notice as shown: its Undo names its network while another one is in view. */
  #shownNotice(t: Translator['t']): ViewNotice | undefined {
    const notice = this.#viewNotice.get();
    const where = notice?.undo ? notice.undoScope : undefined;
    if (!notice || !where || sameLensScope(where, this.#lensScope.get())) return notice;
    const network = labelText(this.#networkLabel(where.network) ?? where.network);
    return { ...notice, undoLabel: t('lens.undoOn', { network }) };
  }

  /**
   * Says a view change in the notifications and to assistive tech, with its Undo when it has one
   * (an Undo refused because the view moved since says so the same way, with none).
   */
  #noticeView(
    words: string,
    icon: ViewNotice['icon'],
    undo?: () => Promise<unknown>,
    undoScope?: LensScope,
  ): void {
    const notice: ViewNotice & { readonly undoScope?: LensScope } = {
      key: `view:${Date.now()}`,
      words,
      icon,
      ...(undo && undoScope ? { undoScope } : {}),
      ...(undo
        ? {
            undo: async () => {
              if (this.#viewNotice.get() === notice) this.#viewNotice.set(undefined);
              await undo();
            },
          }
        : {}),
      dismiss: () => {
        if (this.#viewNotice.get() === notice) this.#viewNotice.set(undefined);
      },
    };
    this.#viewNotice.set(notice);
    this.#say([{ sequenceId: 'view-notice', words, urgent: false }]);
  }

  /** "Add to my view" and "Remove from my view", as apps offer them (AppHost.lens). */
  #lensHost(): AppHost['lens'] {
    const t = this.translator.t.bind(this.translator);
    const said = (
      result: QuickResult,
      words: string | undefined,
      icon: ViewNotice['icon'],
    ): 'SAVED' | 'FAILED' | 'FULL' => {
      if (result.status === 'FULL' || result.status === 'LAST') {
        // FULL: the editor says the cap. LAST: the last account out would leave an empty list
        // (everyone), which can't be read yet: the editor opens to say so, with Reset.
        this.#openLens();
        return result.status === 'FULL' ? 'FULL' : 'FAILED';
      }
      if (result.status !== 'SAVED') {
        // An accepted press reaches a reason (Issue 206): nothing changed, and it says so.
        this.#noticeView(t('lens.changeFailed'), 'triangle-exclamation');
        return 'FAILED';
      }
      const undo = result.undo;
      if (undo && words !== undefined) {
        const undoIt = async (): Promise<void> => {
          // Bound to the network and the list this change left: refused once either moved.
          const done = await this.#lensEdits.undo(undo);
          if (done === 'STALE') this.#noticeView(t('lens.undoStale'), 'circle-info');
          // Not saved: still offered, since the same ticket can only undo that same list.
          else if (done === 'FAILED')
            this.#noticeView(t('lens.undoFailed'), 'triangle-exclamation', undoIt, undo.scope);
        };
        this.#noticeView(words, icon, undoIt, undo.scope);
      }
      return 'SAVED';
    };
    const add: AppHost['lens']['add'] = async (principal, name) =>
      said(
        await this.#lensEdits.add(principal),
        name === undefined ? undefined : t('lens.added', { name: labelText(name) }),
        'user-plus',
      );
    const remove: AppHost['lens']['remove'] = async (principal, name) => {
      const result = said(
        await this.#lensEdits.remove(principal),
        name === undefined ? undefined : t('lens.removed', { name: labelText(name) }),
        'user-minus',
      );
      return result === 'FULL' ? 'FAILED' : result;
    };
    return { list: this.#lensList, add, remove, open: () => this.#openLens() };
  }

  #hostFor(app: AppDescriptor): AppHost {
    // The same place however the address spells it: `#31337/x` put in the address bar's form
    // `#/x` is not a move, so nothing the app keeps is reset.
    const location = computed<AppLocation>(
      () => {
        const r = this.os.route.get();
        if (r.kind === 'realm') {
          // A chain this site doesn't set up keeps the name the link gave it, so a link built
          // here names that chain too (and is reported the same way), never the default one.
          const now = this.os.network.get();
          const head = now.status === 'UNKNOWN_REALM' ? now.named : '';
          return {
            kind: 'realm',
            realm: this.#realm.get() ?? { head, isDefault: false },
            link: r.link,
          };
        }
        return { kind: 'app', rest: r.kind === 'app' && r.app === app.id ? r.rest : '' };
      },
      { equals: sameLocation },
    );
    const startLink = computed(() => {
      const config = this.os.config.get();
      const home = config.status === 'OK' ? config.config.home : undefined;
      if (!home) return undefined;
      // window.location: `location` here is the app's own (above).
      const r = parseRoute(new URL(home, window.location.href));
      return r.kind === 'realm' ? r.link : undefined;
    });
    return {
      translator: this.translator,
      network: this.os.network,
      drives: this.#drives,
      openDrive: (id) => {
        const drive = this.#drives.get().find((d) => d.id === id);
        if (drive) this.#go(drive.route);
      },
      reader: this.reader.state,
      retryReader: () => this.reader.retry(),
      gateways: this.reader.gateways,
      location,
      startLink,
      home: computed(() => {
        const config = this.os.config.get();
        return config.status === 'OK' ? config.config.home : undefined;
      }),
      countNetworks: this.#countNetworks,
      playerOrigin: computed(() => {
        const config = this.os.config.get();
        return config.status === 'OK' ? config.config.delivery?.playerOrigin : undefined;
      }),
      videoFrame: computed(() => {
        const config = this.os.config.get();
        return config.status === 'OK' ? config.config.delivery?.videoFrame : undefined;
      }),
      navigate: (rest, options) => this.#go(formatRoute(app.id, rest), options?.replace),
      openLink: (link, options) => {
        const realm = this.#realm.get();
        if (realm) this.#go(formatRealmRoute(realm, link), options?.replace);
      },
      openRoute: (route) => this.#openRoute(route),
      saving: this.#saving(),
      names: this.#names,
      lens: this.#lensHost(),
      viewControl: () => this.#viewControl(),
      plainViews: this.#plainViews,
      setPlainView: async (folder, plain) => {
        const now = this.os.network.get();
        if (!('network' in now)) return 'FAILED';
        const id = now.network.definition.id;
        const key = folder.toLowerCase();
        const result = await this.os.updateSettings((s) => {
          const here = s.network.overrides[id] ?? {};
          const was = (here.plainViews ?? []).filter((k) => k !== key);
          const next = readPlainViews(plain ? [...was, key] : was) ?? [];
          const { plainViews: _was, ...others } = here;
          return {
            ...s,
            network: {
              ...s.network,
              overrides: {
                ...s.network.overrides,
                [id]: next.length > 0 ? { ...others, plainViews: next } : others,
              },
            },
          };
        });
        return result.status === 'SAVED' ? 'SAVED' : 'FAILED';
      },
      folderView: this.#folderView,
      listingPictures: this.#listingPictures,
      tilesHeld: this.#tilesHeld,
      holdTiles: () => {
        this.#tileHolds.set(this.#tileHolds.get() + 1);
        let held = true;
        return () => {
          if (!held) return;
          held = false;
          this.#tileHolds.set(this.#tileHolds.get() - 1);
        };
      },
      setFolderView: async (change) => {
        this.#folderViewTab.set({ ...this.#folderViewTab.get(), ...change });
        const result = await this.os.updateSettings((s) => ({
          ...s,
          views: { ...s.views, folder: { ...s.views.folder, ...change } },
        }));
        if (result.status !== 'SAVED') return 'FAILED';
        // Saved: the record says it now, so a later import is not hidden by the tab's choice. A
        // key changed again while this one saved stays the tab's until its own save.
        const tab: Record<string, unknown> = { ...this.#folderViewTab.get() };
        for (const [key, value] of Object.entries(change)) if (tab[key] === value) delete tab[key];
        this.#folderViewTab.set(tab as FolderViewChange);
        return 'SAVED';
      },
      // Both start from the list as stored (the person's switched-off gateways and labels kept),
      // never from the list in effect, which has only the ones that are on.
      usePublicGateways: async (kind) => {
        const now = this.os.network.get();
        if (!('network' in now)) return 'FAILED';
        const { definition } = now.network;
        const result = await this.os.updateSettings((s) =>
          withPublicGateways(s, definition, storedGateways(s, definition, kind), kind),
        );
        return result.status === 'SAVED' ? 'SAVED' : 'FAILED';
      },
      addGateway: async (kind, url) => {
        const now = this.os.network.get();
        if (!('network' in now)) return 'FAILED';
        if (checkEndpoint(url, 'gateway').status !== 'VALID') return 'FAILED';
        const { definition } = now.network;
        const result = await this.os.updateSettings((s) =>
          withGateway(s, definition, storedGateways(s, definition, kind), kind, url),
        );
        return result.status === 'SAVED' ? 'SAVED' : 'FAILED';
      },
      saveSwarmUpload: async (value) => {
        const now = this.os.network.get();
        if (!('network' in now)) return 'FAILED';
        const id = now.network.definition.id;
        const result = await this.os.updateSettings((s) => {
          const { swarmUpload: _was, ...others } = s.network.overrides[id] ?? {};
          return {
            ...s,
            network: {
              ...s.network,
              overrides: { ...s.network.overrides, [id]: { ...others, swarmUpload: value } },
            },
          };
        });
        return result.status === 'SAVED' ? 'SAVED' : 'FAILED';
      },
    };
  }

  /** The connected account and its chain, whatever chain (SavingHost.wallet). */
  #connected = computed(
    () => {
      const s = this.wallet.state.get();
      return s.status === 'CONNECTED' ? { account: s.account, chainId: s.chainId } : undefined;
    },
    { equals: (a, b) => a?.account === b?.account && a?.chainId === b?.chainId },
  );

  /** The remembered wallet is being reconnected (SavingHost.restoring). */
  #restoring = computed(() => this.wallet.state.get().status === 'RESTORING');

  /** The count networks in effect, leaving out the chain in view (AppHost.countNetworks). */
  #countNetworks = computed(
    () => {
      const config = this.os.config.get();
      if (config.status !== 'OK') return [];
      const n = this.os.network.get();
      const filesChain = 'network' in n ? n.network.definition.chainId : undefined;
      return effectiveCountNetworks(config.config, this.os.settings.get(), filesChain);
    },
    { equals: (a, b) => JSON.stringify(a) === JSON.stringify(b) },
  );

  /** A hidden warning was turned back on in Settings: the saves are listed again (journal only). */
  #restoredWarning = () => void this.saves.refresh({ settle: false });

  #saving(): AppHost['saving'] {
    const saves = this.saves;
    return {
      availability: this.writer.availability,
      readingAccount: this.writer.readingAccount,
      restoring: this.#restoring,
      crossContext: this.writer.crossContext,
      requestWallet: () => this.#requestWallet(),
      writer: () => this.writer.writer(),
      callWallet: () => this.writer.callWallet(),
      wallet: this.#connected,
      walletOn: (chainId) => {
        const s = this.wallet.state.get();
        return s.status === 'CONNECTED' && s.chainId === chainId
          ? { provider: s.option.provider, account: s.account }
          : undefined;
      },
      switchWallet: (chainId) => this.wallet.switchChain(chainId),
      addWalletChain: (chain) => this.wallet.addChain(chain),
      batch: () => (this.os.settings.get().saving.bundle ? 'auto' : 'never'),
      saves: computed(() => {
        const s = saves.state.get();
        return s.status === 'READY' ? s.saves : [];
      }),
      contents: saves.contents,
      contentOf: (parts) => saves.contentOf(parts),
      refresh: (o) => saves.refresh(o),
      unconfirmed: saves.unconfirmed,
      markUnconfirmed: (u) => saves.markUnconfirmed(u),
      track: (progress, draft) => saves.track(progress, draft),
      advance: (sequenceId, work) => saves.advance(sequenceId, work),
      checkLater: (sequenceId) => saves.checkLater(sequenceId),
      putOff: (sequenceId) => saves.putOff(sequenceId),
      reopening: saves.reopening,
      takeReopen: (link) => saves.takeReopen(link),
      drafts: this.drafts,
      hosting: this.hosting,
    };
  }

  #requestWallet(): void {
    this.querySelector<EfsWallet>('efs-wallet')?.request();
  }

  #main(slot: AppSlot | undefined, t: Translator['t'], widths: PaneWidths) {
    if (!slot || slot.status === 'loading') {
      return html`<div class="efs-center wa-stack wa-gap-s" role="status">
        <wa-spinner></wa-spinner><p>${t('shell.app.loading')}</p>
      </div>`;
    }
    if (slot.status === 'failed') {
      return html`<wa-callout variant="danger" class="efs-callout">
        <span slot="icon">${appIcon('circle-exclamation')}</span>
        <div class="wa-stack wa-gap-s">
          <p>${t('shell.app.failed')}</p>
          <!-- Browsers keep a failed module fetch in their module map, so an in-page retry of the
               same chunk can't succeed; reloading is the retry that works everywhere. -->
          <wa-button size="s" @click=${() => location.reload()}
            ><span slot="start">${appIcon('rotate-right')}</span>${t('shell.app.retry')}</wa-button
          >
        </div>
      </wa-callout>`;
    }
    if (slot.status === 'too-long') {
      return html`<wa-callout variant="warning" class="efs-callout">
        <span slot="icon">${appIcon('triangle-exclamation')}</span>
        <div class="wa-stack wa-gap-s">
          <p>${t('shell.route.tooLong')}</p>
          <a href="#/">${t('shell.app.openDefault')}</a>
        </div>
      </wa-callout>`;
    }
    if (slot.status === 'unknown') {
      return html`<wa-callout variant="warning" class="efs-callout">
        <span slot="icon">${appIcon('triangle-exclamation')}</span>
        <div class="wa-stack wa-gap-s">
          <p>${t('shell.app.unknown')}</p>
          <p><code translate="no" dir="ltr">${slot.requested}</code></p>
          <a href="#/">${t('shell.app.openDefault')}</a>
        </div>
      </wa-callout>`;
    }
    // Arriving by a link (a shared file link, say) shows what it names, even where panes are tabs.
    const route = this.os.route.get();
    const link = route.kind === 'realm' && route.link !== '' ? route.link : undefined;
    const linkView = slot.mount.linkView;
    const view = typeof linkView === 'string' || !linkView ? linkView : linkView.get();
    const again = slot.mount.frontAgain?.get() ?? 0;
    // The area around the panes, where an app's look applies (AppMount.area): it carries the
    // reader's scheme too, so Web Awesome re-derives its tokens from the look's own there.
    const area = slot.mount.area?.get();
    const scheme = effectiveScheme(this.os.appearance.get().mode, this.os.prefersDark.get());
    return html`<div
      class=${area ? `efs-area wa-${scheme}` : 'efs-area'}
      data-efs-theme=${area?.id ?? nothing}
    ><efs-pane-host
      .panes=${resolveLayout(slot.mount.defaultLayout, slot.mount.views)}
      .views=${slot.mount.views}
      .translator=${this.translator}
      .frontView=${view}
      .frontKey=${link === undefined ? undefined : `${link}|${view ?? ''}|${again}`}
      .hiddenViews=${slot.mount.hidden?.get()}
      .tabDefault=${slot.mount.tabDefault?.get()}
      .reveal=${slot.mount.reveal?.get()}
      .savedWidths=${widths}
      .keepWidth=${this.#keepPaneWidth}
    ></efs-pane-host></div>`;
  }

  /**
   * <wa-page>'s skip link is `<a href="#main-content">`. Followed natively it would rewrite the
   * hash, which is the OS route; move focus to the main region ourselves instead.
   *
   * <main> is focusable only until focus leaves it. With a standing `tabindex="-1"` it took the
   * focus of every click on plain text in a pane (the nearest focusable ancestor), and the keys
   * that scroll (Page Down, Space, the arrows) then scrolled from <main>, which the app layout
   * never scrolls, instead of the pane clicked: they did nothing (PM 2026-12-11). With focus left
   * on the page, the browser scrolls the scroller clicked in.
   */
  #onPageClick = (event: Event) => {
    const skip = event
      .composedPath()
      .find((node) => node instanceof HTMLAnchorElement && node.part.contains('skip-to-content'));
    if (!skip) return;
    event.preventDefault();
    const main = this.querySelector<HTMLElement>('#efs-main');
    if (!main) return;
    main.tabIndex = -1;
    main.addEventListener('blur', () => main.removeAttribute('tabindex'), { once: true });
    main.focus();
  };

  /**
   * Says `news` (with anything that waited), or keeps it until no modal dialog shows. Progress:
   * the latest is enough (polite). Each save that needs the person, or may not have gone out, is
   * said (assertive). A save's latest news replaces its earlier, so a warning that has since
   * settled ("Your wallet lost its connection…", then "Saved · confirming") isn't said late.
   * Both regions are always in the document: one inserted with its text is not reliably read out.
   */
  /** The wallet's one line when a new account connects from its dialog. */
  #walletSay = (words: string): void => {
    this.#say([{ sequenceId: 'wallet', words, urgent: false }]);
  };

  #say(news: readonly News[] = []): void {
    for (const item of news) {
      this.#held.delete(item.sequenceId);
      this.#held.set(item.sequenceId, item);
    }
    clearTimeout(this.#recheck);
    this.#recheck = undefined;
    if (this.#held.size === 0) return;
    if (modalShowing()) {
      // wa-after-hide and focus arriving say it sooner; a dialog removed while open fires neither.
      this.#recheck = setTimeout(() => this.#say(), RECHECK_MS);
      return;
    }
    const due = [...this.#held.values()];
    this.#held.clear();
    const polite = due.filter((item) => !item.urgent).at(-1);
    const urgent = due.filter((item) => item.urgent).map((item) => item.words);
    if (polite) speak(this.#announcement, polite.words);
    if (urgent.length > 0) speak(this.#alert, urgent.join(' '));
  }

  /** The logo's link: the operator's home (efs.config.json `home`) when set, else `#/`. */
  #homeLink(): string {
    const config = this.os.config.get();
    return (config.status === 'OK' ? config.config.home : undefined) ?? '#/';
  }

  override render() {
    this.#syncApp();
    const t = this.translator.t.bind(this.translator);
    const slot = this.#slot.get();
    const mount = slot?.status === 'ready' ? slot.mount : undefined;
    const title: MessageId | undefined = slot && 'app' in slot ? slot.app.title : undefined;
    const saves = this.saves.state.get();
    const nav = this.#nav.get();
    const navShown = nav.view === 'desktop' ? !this.#navClosed.get() : nav.open;
    // Where the window has room, the tree is a column beside the panes with a divider of its own
    // (the panes' Web Awesome split, James 2026-12-13); in the drawer (narrower) it has none. The
    // split is always there, so <main> and the panes in it are never drawn anew: with no column
    // it shows only its end (`data-solo`, app.css). Its start side is primary, so a window resize
    // keeps the tree's width in pixels and the panes take the difference.
    const column = !!mount?.navigation && nav.view === 'desktop' && !this.#navClosed.get();
    const layout = this.#layout();
    const treePx = Math.round(treeWidth(layout.tree, rootPx()));
    this.#treeRendered = column ? treePx : undefined;
    return html`<wa-page
        mobile-breakpoint=${`${NAVIGATION_ROOM_REM}rem`}
        ?data-nav-closed=${nav.view === 'desktop' && this.#navClosed.get()}
        ?data-nav-column=${column}
        view=${this.#initialView}
        class="efs-page"
        @click=${this.#onPageClick}
      >
        <span slot="skip-to-content">${t('shell.skipLink')}</span>
        <header slot="header" class="wa-split efs-header">
          <div class="wa-cluster wa-gap-s efs-header-start">
            <a class="efs-wordmark" href=${this.#homeLink()}>${efsLogo()}</a>
            ${title ? html`<h1 class="efs-app-title">${t(title)}</h1>` : nothing}
          </div>
          <div class="wa-cluster wa-gap-2xs efs-header-end">
            ${communityLinks(this.translator)}
            <efs-wallet
              .wallet=${this.wallet}
              .network=${this.os.network.get()}
              .hosting=${this.hosting}
              .translator=${this.translator}
              .say=${this.#walletSay}
            ></efs-wallet>
            <efs-network-indicator
              .network=${this.os.network.get()}
              .reader=${this.reader.state.get()}
              .translator=${this.translator}
            ></efs-network-indicator>
            <wa-button
              appearance="plain"
              class="efs-settings-button"
              @click=${() => this.querySelector<EfsSettingsPanel>('efs-settings-panel')?.open()}
              >${appIcon('gear', t('shell.settings.open'))}</wa-button
            >
          </div>
        </header>
        <div slot="subheader" class="wa-cluster wa-gap-xs efs-subheader">
          ${
            mount?.navigation
              ? html`<wa-button
                  data-toggle-nav
                  appearance="plain"
                  class="efs-nav-toggle"
                  aria-expanded=${navShown ? 'true' : 'false'}
                  @click=${() => this.#toggleNav()}
                  >${appIcon('bars', t(navShown ? 'shell.navigation.close' : 'shell.navigation.open'))}</wa-button
                >`
              : nothing
          }
          ${mount?.location ?? nothing}
          ${mount?.placesViewControl ? nothing : this.#viewControl()}
        </div>
        ${
          mount?.navigation && !column
            ? html`<nav slot="navigation" class="efs-navigation" aria-label=${t('shell.navigation.label')}>
                ${mount.navigation}
              </nav>`
            : nothing
        }
        <wa-split-panel
          class="efs-tree-split"
          primary="start"
          ?data-solo=${!column}
          position-in-pixels=${treePx}
          @wa-reposition=${this.#onTreeMoved}
          @keydown=${this.#onTreeKey}
          @dblclick=${this.#onTreeDoubleClick}
        >
          ${
            column
              ? html`<nav slot="start" class="efs-navigation" aria-label=${t('shell.navigation.label')}>
                  ${mount?.navigation}
                </nav>`
              : nothing
          }
          <main slot="end" id="efs-main" class="efs-main">${this.#main(slot, t, layout.panes)}</main>
        </wa-split-panel>
      </wa-page>
      ${
        // The saves notifications float over the page, outside it (no layout of theirs to move,
        // no themed wrapper around them), and after it in the focus order, as at its bottom.
        // Rendered only when there is something to show.
        saves.status === 'READY' ||
        saves.status === 'LOAD_FAILED' ||
        this.#viewNotice.get() !== undefined ||
        elsewhereLines(this.saves.elsewhere.get(), this.#drives.get()).length > 0
          ? html`<efs-saves-banner
              .saves=${this.saves}
              .notice=${this.#shownNotice(t)}
              .drives=${this.#drives.get()}
              .drafts=${this.drafts}
              .writer=${this.writer}
              .network=${this.os.network.get()}
              .batch=${this.os.settings.get().saving.bundle ? 'auto' : 'never'}
              .translator=${this.translator}
              .openRoute=${this.#openRoute}
              @efs-request-wallet=${() => this.#requestWallet()}
            ></efs-saves-banner>`
          : nothing
      }
      <p class="wa-visually-hidden efs-announcer" role="status" aria-live="polite">
        ${this.#announcement.get()}
      </p>
      <p class="wa-visually-hidden efs-announcer-urgent" role="alert">${this.#alert.get()}</p>
      <efs-settings-panel
        .os=${this.os}
        .reader=${this.reader}
        .writer=${this.writer}
        .restored=${this.#restoredWarning}
        .translator=${this.translator}
      ></efs-settings-panel>`;
  }
}

/** Whether two app locations name the same place: kind, realm (head and default) and link. */
function sameLocation(a: AppLocation, b: AppLocation): boolean {
  if (a.kind === 'app') return b.kind === 'app' && a.rest === b.rest;
  if (b.kind === 'app') return false;
  return (
    a.link === b.link && a.realm.head === b.realm.head && a.realm.isDefault === b.realm.isDefault
  );
}

/** A right-to-left letter: Hebrew, Arabic and the scripts beside them, in both planes. */
const RTL_LETTER =
  /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;
/** The bidi isolate controls (LRI, RLI, FSI, PDI). */
const BIDI_ISOLATES = /[\u2066-\u2069]/g;

/** A save's news for the live regions: its words, said assertively or politely. */
interface News {
  readonly sequenceId: string;
  readonly words: string;
  readonly urgent: boolean;
}

/** How often a held announcement looks again for a modal dialog. */
const RECHECK_MS = 500;

/**
 * Puts `text` in a live region. The same words again (a second save declined the same way) would
 * leave the region unchanged, and an unchanged region says nothing: it is emptied first, and
 * given the words a moment later.
 */
function speak(region: { get(): string; set(text: string): void }, text: string): void {
  if (region.get() !== text) {
    region.set(text);
    return;
  }
  region.set('');
  setTimeout(() => {
    if (region.get() === '') region.set(text);
  }, 100);
}
