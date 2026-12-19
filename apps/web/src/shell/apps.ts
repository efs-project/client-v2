// The contract between the shell and an app. Plain data plus one lazily imported entry, so an
// app's code loads only when it is opened, and everything it starts belongs to a scope the
// shell disposes. This is the seam that later grows into independently released modules; it is
// deliberately not a plugin framework or service locator.

import type { EfsWriter, SequenceProgress } from '@efs/sdk/actions';
import type { RealmRef } from '../boot/route.ts';
import type { AccountNames } from '../platform/account-names.ts';
import type { Hosting } from '../platform/hosting.ts';
import type { OwnerScope } from '../platform/scope.ts';
import type {
  EffectiveCountNetwork,
  FolderViewChange,
  FolderViewOptions,
  SwarmUploadSetting,
  VideoFrame,
} from '../platform/settings/model.ts';
import type { GatewayKind } from '../platform/settings/public-gateways.ts';
import type { WalletChain } from '../platform/wallet/connect.ts';
import type { ReadonlySignal } from '../state/signals.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import type { AppIcon } from '../ui/wa/icon-ids.ts';
import type { DraftStore } from './drafts.ts';
import type { Drive } from './drives.ts';
import type { GatewayActivity } from './gateway-activity.ts';
import type { NetworkState } from './network-state.ts';
import type { ReaderState } from './reader-state.ts';
import type { ContentPart, SaveContent } from './save-content.ts';
import type { CheckResult, Draft, Unconfirmed } from './saves-state.ts';
import type { SwitchOutcome } from './wallet-state.ts';
import type { CallWallet, WriterAvailability } from './writer-state.ts';

/** How a view takes width side by side (ViewDescriptor.role). */
export type PaneRole = 'list' | 'reading';

/** One pane in a layout: which view, and optionally its share of the width (0–1). */
export interface PaneSpec {
  readonly view: string;
  readonly size?: number;
}

/** Plain, storable data. Configurable layouts later are just a different PaneLayout. */
export interface PaneLayout {
  readonly panes: readonly PaneSpec[];
}

/**
 * One control in a pane's header (ViewDescriptor `headerActions`), as data: the pane host draws it
 * as a Web Awesome control at the header's one size, beside the title where it fits, else as an
 * item of the header's "More" menu (a `wa-dropdown`). So every pane's header is the same height,
 * and an app never draws header chrome itself.
 */
export type PaneAction =
  | {
      /** A setting that is on or off: a `wa-switch`, or a checkbox item in the menu. */
      readonly kind: 'switch';
      /** Unique in the pane; also the control's class, for tests and tools (`efs-<id>`). */
      readonly id: string;
      readonly label: string;
      readonly checked: boolean;
      readonly disabled?: boolean;
      /** Turned on or off by the person. Resolves false when it didn't take: the control goes back. */
      onChange(checked: boolean): Promise<boolean> | boolean;
    }
  | {
      /** A command: an icon `wa-button` named by its label (shown as a tooltip), or a menu item. */
      readonly kind: 'button';
      readonly id: string;
      readonly label: string;
      readonly icon: AppIcon;
      readonly disabled?: boolean;
      onActivate(): void;
    };

/** What a pane's header shows as its title, where that says more than the view's title. */
export interface PaneHeading {
  readonly icon?: AppIcon;
  readonly text: string;
}

export interface ViewDescriptor {
  readonly id: string;
  readonly title: MessageId;
  /** The icon before the title in the pane's header. */
  readonly icon?: AppIcon;
  /**
   * The header's title when it says more than `title` (the Selected item's kind: "Poll", "File"),
   * with its own icon. Undefined: `icon` and `title`.
   */
  readonly heading?: ReadonlySignal<PaneHeading | undefined>;
  /**
   * The narrowest the view may be side by side, in rem (default 18). Where the panes don't all fit
   * at their minimums, they are tabs instead: never squeezed below them.
   */
  readonly minRem?: number;
  /**
   * The widest the view takes side by side, in rem, when it can't use more (prose: a summary, a
   * README, a poll, near its 70ch measure). None: it may take whatever the others leave. The
   * person can still drag it up to this.
   */
  readonly maxRem?: number;
  /**
   * Its width by default side by side, in rem (more than `minRem`, less than any `maxRem`): the
   * view has a pane of its own only where every pane then shown gets its ideal (else the first
   * views share one as tabs), it takes at least this where they do, and no more where it is
   * capped. `minRem` is only how far a drag may narrow it. None: its minimum.
   */
  readonly idealRem?: number;
  /**
   * How the view takes width side by side, as Material 3's list-detail panes do: beside a detail
   * (a `reading` view with no `maxRem`), a `list` keeps a width of its own (its `idealRem`, else the
   * fixed pane, 412 px, or its minimum if that is wider; the person can drag it) and the detail takes the rest; with
   * no detail shown, the list takes the rest. The others share what is left up to their caps
   * (shell/pane-widths.ts). Default `reading`.
   */
  readonly role?: PaneRole;
  /**
   * The pane's name for assistive tech, when it says more than `title` ("Selected item: README.md"):
   * the pane's heading reads it (what the header shows, `heading`, is then for the eye only). The
   * tab, where the pane is one, keeps `title`.
   */
  readonly label?: ReadonlySignal<string | undefined>;
  /**
   * While true, the view has next to nothing to show (one line: the Wiki of a folder with no front
   * page): side by side it sits at its minimum, capped there, and the others take the rest.
   */
  readonly quiet?: ReadonlySignal<boolean>;
  /** Creates the view's element. Called once per pane; the element lives in `scope`. */
  create(scope: OwnerScope): HTMLElement;
  /**
   * Controls for the pane's header, at its inline end (a pane's chrome, never its content): beside
   * the title side by side, those that don't fit in the header's "More" menu; as a tab, in the tab
   * strip's row while its tab is in front, or just under the tabs where both don't fit. Either way
   * they come before the view in the tab order. Called with the view's element (from `create`)
   * whenever the pane host renders; a signal it reads renders the header again. Empty (or
   * undefined) when there are none now.
   */
  headerActions?(element: HTMLElement): readonly PaneAction[] | undefined;
}

/** Where the app is: its own UI route, or a realm link it is the handler for. */
export type AppLocation =
  | { readonly kind: 'app'; readonly rest: string }
  /** `link` is the SDK's (object, path, revision, …); parse it only with the SDK's parseLink. */
  | { readonly kind: 'realm'; readonly realm: RealmRef; readonly link: string };

/**
 * Saving, as the shell offers it to apps: never the wallet itself. Only the shell's wallet dialog
 * prompts for a connection or a network switch, and only after a click; the writer prompts only
 * when the app sends a plan the person reviewed.
 */
export interface SavingHost {
  /** Whether a save can be prepared now, and if not, why (no wallet, wrong network). */
  readonly availability: ReadonlySignal<WriterAvailability>;
  /**
   * Who is reading: the connected account on whatever network the wallet is on; undefined with no
   * wallet, or on a shared gateway. Every read-side use (the view's "you" first, "yours", "Your
   * vote", own-entry actions) takes this, never `availability`, which is for saves alone.
   */
  readonly readingAccount: ReadonlySignal<string | undefined>;
  /**
   * The wallet remembered from last time is being reconnected: who is reading isn't known yet.
   * Display only (the File Browser's "last seen" waits on it); never for a save or a vote.
   */
  readonly restoring?: ReadonlySignal<boolean>;
  /**
   * Whether the SDK's journal coordinates saves across this site's tabs (Web Locks): false means
   * no save is sent here (shell/save-guard.ts); undefined until the first writer is made (a save
   * prepared). Never about votes.
   */
  readonly crossContext: ReadonlySignal<boolean | undefined>;
  /** Opens the wallet dialog: Connect, or Switch network. Call only from a click. */
  requestWallet(): void;
  /**
   * How a save's steps go to the wallet (Settings, "Bundle steps into one approval when the
   * wallet can"): the SDK's `batch` for runSequence and resume, read at each send.
   */
  batch(): 'auto' | 'never';
  /** The writer for the connected account, created on first use; undefined unless READY. */
  writer(): Promise<EfsWriter | undefined>;
  /**
   * The connected wallet, for one plain call outside the EFS write path that the person reviewed
   * and confirmed (a poll vote: the SDK's sendVote asks the wallet once). Undefined unless READY.
   * Never for anything sent without that click; never kept.
   */
  callWallet(): CallWallet | undefined;
  /**
   * The connected account and the chain the wallet is on now, whatever chain that is (a poll
   * counted on another network is voted on there); undefined when no wallet is connected.
   */
  readonly wallet: ReadonlySignal<
    { readonly account: string; readonly chainId: number } | undefined
  >;
  /**
   * As callWallet, for a call on `chainId` (a vote on a poll's count network): the wallet when it
   * is connected and on that chain now, else undefined. The same rules: reviewed, clicked, once.
   */
  walletOn(chainId: number): CallWallet | undefined;
  /**
   * From a click only: asks the wallet to switch to `chainId` (one prompt). The switch itself
   * arrives through `wallet`; nothing is assumed.
   */
  switchWallet(chainId: number): Promise<SwitchOutcome>;
  /**
   * From a click only, after a switch answered UNKNOWN_CHAIN: asks the wallet to add `chain`
   * (EIP-3085; one more prompt). Wallets then offer to switch; that, too, arrives through `wallet`.
   */
  addWalletChain(chain: WalletChain): Promise<SwitchOutcome>;
  /** The saves the banner shows (open, confirming, just saved), newest first. */
  readonly saves: ReadonlySignal<readonly SequenceProgress[]>;
  /** What each open save sends, by lowercase sequence id (save-content.ts; saves-state.ts). */
  readonly contents: ReadonlySignal<ReadonlyMap<string, SaveContent>>;
  /** What a save about to be sent sends, from its parts, in the same terms. */
  contentOf(parts: readonly ContentPart[]): Promise<SaveContent>;
  /**
   * Re-reads open saves: after a send that couldn't be confirmed, on "Check again", and before a
   * new send (`settle: false`: the journal only). Resolves with how it went; never hangs.
   */
  refresh(o?: { readonly settle?: boolean; readonly timeoutMs?: number }): Promise<CheckResult>;
  /** Sends that threw before anything could be confirmed, until a check finds their save. */
  readonly unconfirmed: ReadonlySignal<readonly Unconfirmed[]>;
  markUnconfirmed(u: Unconfirmed): void;
  /**
   * Hands a save's progress to the shell, which shows it and carries it to "Saved". `draft` is
   * the person's edit, kept in memory so "Review changes" can bring it back.
   */
  track(progress: SequenceProgress, draft?: Draft): void;
  /**
   * Runs a press that moves a save on (Send, Send again, dropping an unsent save): the saves
   * session's background check leaves that save alone meanwhile, and the press waits for a check of
   * it already under way (SavesSession.advance; `known` names a new save once the SDK does).
   */
  advance<T>(
    sequenceId: `0x${string}` | undefined,
    work: (known: (id: `0x${string}`) => void) => Promise<T>,
  ): Promise<T>;
  /**
   * A press answered BUSY (sdk-v2 issues 81, 82: another call owns the save): the saves are checked
   * again on the normal timer, never at once (SavesSession.checkLater).
   */
  checkLater(sequenceId?: `0x${string}`): void;
  /**
   * "Not now" on a RESPLIT ask (a save that now needs more approvals): from here it's listed as
   * waiting, with Continue, and asks no more in this tab.
   */
  putOff(sequenceId: `0x${string}`): void;
  /** A draft the banner asked to reopen ("Review changes"). */
  readonly reopening: ReadonlySignal<Draft | undefined>;
  /** Takes the pending reopen when its file (`link`) is the one on screen. */
  takeReopen(link: string): Draft | undefined;
  /**
   * Unsaved edits, one per file, kept in this tab's memory across navigation (never stored).
   * While any exist, the shell asks before the tab is reloaded or closed.
   */
  readonly drafts: DraftStore;
  /** How this copy is hosted: on a shared IPFS path gateway, saving is off (and says why). */
  readonly hosting: Hosting;
}

/**
 * The person's view (whose accounts they read, first wins), as the shell offers it to apps: the
 * header's view control owns it (shell/lens-control.ts); an app offers "Add to my view" beside an
 * account it names. Changing it re-reads everything once (a new reader session).
 */
export interface LensHost {
  /**
   * The accounts in the person's view, in order (principal ids, lowercase): their own list, else
   * this site's view. Undefined until the session knows it. "You" are not in it: connected, you
   * come first in every place anyway.
   */
  readonly list: ReadonlySignal<readonly string[] | undefined>;
  /**
   * Adds `principal` last (saved as the person's own list). FULL: the view holds all it may; the
   * editor opens to say why. From the person's click only.
   */
  add(principal: string, name?: string): Promise<'SAVED' | 'FAILED' | 'FULL'>;
  /**
   * Takes `principal` out of the person's view (saved as their own list). From a click only.
   * Either, saved, is said in the notifications by `name` ("Removed Hal Finney from your view"),
   * with Undo: it changes what every place lists (James, 2026-12-13).
   */
  remove(principal: string, name?: string): Promise<'SAVED' | 'FAILED'>;
  /** Opens the view editor (the header control's). */
  open(): void;
}

/**
 * What the app's current view says about whose view it reads, for the header's view control: one
 * place answers "whose stuff am I seeing".
 */
/**
 * A look for the area around an app's panes: a stylesheet whose rules all sit under
 * `.efs-area[data-efs-theme="<id>"]` (and the pin, apps/files/theme-file.ts), made by the app from
 * checked values only.
 */
export interface AppArea {
  /** The area's `data-efs-theme`: client-made, `[a-z0-9-]+`. */
  readonly id: string;
  readonly sheet: CSSStyleSheet;
}

export interface AppLensView {
  /**
   * The link carries a Lens (the sender's suggested view, read for this link only): its principals,
   * and the same link without it (the place in the person's own view), when there is one.
   */
  readonly link?: { readonly principals: readonly string[]; readonly mine?: string };
  /**
   * The view here can add everyone else after the Lens (a tag's list: its Everyone view). `on`:
   * whether it does now; `set` switches it (the view's own control follows).
   */
  readonly everyone?: { readonly on: boolean; set(on: boolean): void };
}

/** What the shell gives an app. Nothing ambient: no globals, no wallet object, no storage handle. */
export interface AppHost {
  readonly translator: Translator;
  readonly network: ReadonlySignal<NetworkState>;
  /**
   * The site's networks as drives, in efs.config.json's order, each named by its label (also its
   * root's name). One is open, the network in view (`inView`); another opens by going to its
   * `route`. An app is mounted for one drive: going to another mounts it again.
   */
  readonly drives: ReadonlySignal<readonly Drive[]>;
  /** Goes to a drive's root (its `route`), by its id; nothing for an id the site doesn't list. */
  openDrive(id: string): void;
  /** The tab's SDK session. Read through it only when `verifiedEfs()` returns an instance. */
  readonly reader: ReadonlySignal<ReaderState>;
  /** Tries the session again (after an UNKNOWN pin or a failed open). */
  retryReader(): void;
  /** The gateway requests the session's reads have made (what the Preview says while reading). */
  readonly gateways?: GatewayActivity;
  readonly location: ReadonlySignal<AppLocation>;
  /**
   * The operator's start link (efs.config.json `home`, which the bare address and the logo open),
   * as a realm route's link; undefined when none is set or it isn't a realm link.
   */
  readonly startLink?: ReadonlySignal<string | undefined>;
  /**
   * The operator's home as configured (efs.config.json `home`), the EFS logo's href, unchanged:
   * a link the app passes through, never builds. Undefined when none is set.
   */
  readonly home?: ReadonlySignal<string | undefined>;
  /**
   * Where a folder's poll may be counted besides the network in view (efs.config.json
   * `countNetworks`), each with the person's RPC list in effect (Settings).
   */
  readonly countNetworks?: ReadonlySignal<readonly EffectiveCountNetwork[]>;
  /**
   * The origin the HTML game player is framed from (efs.config.json `delivery.playerOrigin`), as
   * configured; undefined when none is. The Preview checks it is not this page's own
   * (apps/files/game-model.ts playerPlace).
   */
  readonly playerOrigin?: ReadonlySignal<string | undefined>;
  /**
   * The video player a watch link may play in (efs.config.json `delivery.videoFrame`), as
   * configured; undefined when none is. The Preview checks the page's policy names its origin
   * (apps/files/watch-link.ts videoPlace).
   */
  readonly videoFrame?: ReadonlySignal<VideoFrame | undefined>;
  /** Goes to an app route `#/<app>/<rest>`. */
  navigate(rest: string, options?: { readonly replace?: boolean }): void;
  /** Goes to a link (from the SDK's link()) in the current realm, or the default realm. */
  openLink(link: string, options?: { readonly replace?: boolean }): void;
  /**
   * Goes to a route as a URL fragment holds it (`#<head>/<link>`, `#/<link>`, an app route), on
   * whichever network its head names, unless it is the place already shown. The location bar's
   * typed links come here, checked first (apps/files/path-bar.ts).
   */
  openRoute(route: string): void;
  readonly saving: SavingHost;
  /**
   * The one name lookup for the network in view (platform/account-names.ts: ENS, EFS name, the
   * built-in list, else none), shown beside addresses.
   */
  readonly names: ReadonlySignal<AccountNames>;
  /** The person's view: "Add to my view" beside an account (LensHost). */
  readonly lens: LensHost;
  /**
   * The shell's view control ("whose view this is", and its editor: shell/lens-control.ts), as a
   * template for an app's location bar to render at its inline end. An app whose mount sets
   * `placesViewControl` renders it there; otherwise the shell keeps it in its own location row.
   */
  viewControl(): unknown;
  /**
   * Adds the named public gateways of `kind` to the selected network's list, saved as the
   * person's setting (shown and changeable in Settings). Only ever from the person's own click.
   */
  usePublicGateways(kind: GatewayKind): Promise<'SAVED' | 'FAILED'>;
  /**
   * Adds one gateway the person chose (an http(s) URL Settings would accept) to the network's
   * list of `kind`, on: visible and reversible in Settings like the rest.
   */
  addGateway(kind: GatewayKind, url: string): Promise<'SAVED' | 'FAILED'>;
  /**
   * Saves the person's Swarm upload node for this network (Settings → Swarm uploads) before the
   * upload dialog sends anything to it, so every request goes to an endpoint Settings shows.
   */
  saveSwarmUpload(value: SwarmUploadSetting): Promise<'SAVED' | 'FAILED'>;
  /** Folders viewed plain on the network in view (their poll's theme off), by folder key. */
  readonly plainViews: ReadonlySignal<ReadonlySet<string>>;
  /**
   * Views a folder plain, or with its theme again: the person's local setting (the Settings
   * record), never on chain, no wallet.
   */
  setPlainView(folder: string, plain: boolean): Promise<'SAVED' | 'FAILED'>;
  /**
   * How the Folder view shows places (list or icons, the Preview's details open): the person's
   * own, on this device (the Settings record's `views.folder`), the same on every network.
   */
  readonly folderView: ReadonlySignal<FolderViewOptions>;
  /**
   * Pictures in listings (Settings, this device): whether tiles fetch their pictures, the most one
   * fetches by itself (any image, an SVG), in bytes, and its pixel budget. Absent (a test's host):
   * on, at the defaults.
   */
  readonly listingPictures?: ReadonlySignal<{
    readonly on: boolean;
    readonly maxBytes: number;
    readonly maxSvgBytes: number;
    readonly maxPixels: number;
    /** Tile reads at once (Settings; TILE_DEFAULT_READS_AT_ONCE). */
    readonly readsAtOnce: number;
  }>;
  /** True while any vote is in hand (holdTiles): tiles start no new picture read then. */
  readonly tilesHeld?: ReadonlySignal<boolean>;
  /**
   * A vote is being planned, reviewed or sent: tile pictures start no new read until the returned
   * release is called (once; later calls do nothing). Reads already started run on.
   */
  holdTiles?(): () => void;
  /** Changes some of the Folder view's options, saved on this device only, never on chain. */
  setFolderView(change: FolderViewChange): Promise<'SAVED' | 'FAILED'>;
}

/**
 * Where the person is (`place`, a folder's key), and the view to show first in place of another
 * where both are tabs of one pane: `view` instead of `over`, unless the person chose `over` here.
 */
export interface TabDefault {
  readonly place: string;
  readonly prefer?: { readonly view: string; readonly over: string };
}

/** A view to bring into sight, once per `seq`. */
export interface RevealRequest {
  readonly view: string;
  readonly seq: number;
  /**
   * The view the change came from (the File Browser's Governance, where the vote was cast): where
   * it is the tab in front of the pane `view` is a tab of, it stays in front, and `view` waits a
   * tab away (PM 2026-12-11: at 1280 px a vote that changed the look put the Wiki in front of the
   * poll, its new count a tab away). Where they have panes of their own, `view` comes into sight.
   */
  readonly from?: string;
}

/** Sent (not bubbling) on a view's element once the shell has brought it into sight. */
export const PANE_REVEAL_EVENT = 'efs-pane-reveal';

export interface AppMount {
  readonly views: ReadonlyMap<string, ViewDescriptor>;
  readonly defaultLayout: PaneLayout;
  /** Slotted into the shell's subheader (the File Browser's path bar goes here). */
  readonly location?: HTMLElement;
  /**
   * The `location` renders the shell's view control itself (AppHost.viewControl, the File
   * Browser's path bar at its inline end), so the shell doesn't put a second one beside it.
   */
  readonly placesViewControl?: true;
  /** Slotted into the shell's navigation region (the File Browser's tree goes here). */
  readonly navigation?: HTMLElement;
  /**
   * The view that shows what a realm link names (the File Browser's Preview, or its Files for a
   * folder link). Where panes are tabs (narrow screens), arriving by a link brings this view to
   * the front, once: a signal lets the app say which view only after it knows (undefined: not yet).
   */
  readonly linkView?: string | ReadonlySignal<string | undefined>;
  /**
   * Bumped when something the person did on the same link should bring `linkView` to the front
   * again (the File Browser's "Edit README" on a file its Preview already shows). Without it the
   * shell fronts `linkView` only when the link or the view changes.
   */
  readonly frontAgain?: ReadonlySignal<number>;
  /**
   * The views with nothing to show now (the File Browser's Wiki without a README, its Governance
   * without a poll, its Preview while nothing is previewed): not shown at all, no pane and no tab,
   * and a view's element is created only when it is first shown. The other panes share the width.
   * An app never hides how to make what a hidden view would show (the Overview's "Write a README").
   */
  readonly hidden?: ReadonlySignal<ReadonlySet<string>>;
  /**
   * Which tab a shared pane shows first, where the person is now (pane-tabs.ts): the File
   * Browser's Wiki before its Overview at a folder with a README. Undefined: the first, as before.
   */
  readonly tabDefault?: ReadonlySignal<TabDefault | undefined>;
  /**
   * Bumped (a new `seq`) when a view should come into sight: its tab in front where it is one,
   * and the view told so (the `efs-pane-reveal` event on its element), to scroll what changed
   * into view. The File Browser's Wiki, when the folder's poll chose another look.
   */
  readonly reveal?: ReadonlySignal<RevealRequest | undefined>;
  /**
   * What the app shows now, by the name it gives it on screen (a folder's, a file's, a tag's):
   * the shell titles the tab "<name> · EFS". Undefined: just "EFS". Plain text the app has already
   * made safe to show (ui/visible-text.ts).
   */
  readonly title?: ReadonlySignal<string | undefined>;
  /** Whose view the app's current view reads, for the header's view control (AppLensView). */
  readonly lensView?: ReadonlySignal<AppLensView | undefined>;
  /**
   * The look of the area around the app's panes (the File Browser's folder theme,
   * docs/design/themes.md): the shell adopts its sheet and marks the area with its id and the
   * reader's scheme. Never the top bar, the location bar, the navigation tree or the saves banner.
   * Undefined: the app's own look.
   */
  readonly area?: ReadonlySignal<AppArea | undefined>;
}

export interface AppEntry {
  /**
   * Awaited before `mount`, for what the app must have at its first paint (the File Browser's
   * "last seen" look, apps/files/last-seen-service.ts). The app bounds its own wait and never
   * fails: a rejection is logged and the app mounts anyway. Display-only work only.
   */
  prepare?(host: AppHost, signal: AbortSignal): Promise<void>;
  mount(host: AppHost, scope: OwnerScope): AppMount;
}

export interface AppDescriptor {
  readonly id: string;
  readonly title: MessageId;
  /** Must be a literal dynamic import (enforced by the build's graph check). */
  load(): Promise<AppEntry>;
}

/** Drop panes that name views the app doesn't provide, so a stored layout can't break an app. */
export function resolveLayout(
  layout: PaneLayout,
  views: ReadonlyMap<string, ViewDescriptor>,
): PaneSpec[] {
  const panes = layout.panes.filter((pane) => views.has(pane.view));
  return panes.length > 0 ? panes : [...views.keys()].slice(0, 1).map((view) => ({ view }));
}
