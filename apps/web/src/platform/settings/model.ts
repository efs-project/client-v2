// User settings and operator configuration: plain, versioned, validated data.
// Layers, lowest to highest: built-in defaults → operator config (efs.config.json beside
// index.html) → the user's own settings (IndexedDB). Unknown fields are preserved so a newer
// client's data survives a round trip through an older one; a newer schema is read-only here.

import { parseRoute, type RealmRef, SHORT_NAME } from '../../boot/route.ts';
import { defaultGateways, FOUNDATION_UPLOAD_HOST } from './carriers.ts';

export const SETTINGS_SCHEMA = 'efs-settings/1';
export const CONFIG_SCHEMA = 'efs-config/1';

export type ColorMode = 'system' | 'light' | 'dark';
export const COLOR_MODES: readonly ColorMode[] = ['system', 'light', 'dark'];
export const THEMES = ['cypher', 'paper'] as const;
export type ThemeId = (typeof THEMES)[number];

export const MAX_ENDPOINTS = 16;
const MAX_URL_LENGTH = 2048;
const MAX_LABEL_LENGTH = 64;

export interface Endpoint {
  readonly url: string;
  readonly label?: string;
  readonly enabled: boolean;
}

/**
 * A local test account the dev chain unlocks, by a persona name (`pnpm dev` / `pnpm demo` only).
 * Names and addresses, never keys: the chain signs for them.
 */
export interface DevAccount {
  readonly name: string;
  /** Lowercase. */
  readonly address: string;
  /** The account that deployed the test chain and wrote its sample files (said in the picker). */
  readonly deployer?: true;
  /**
   * The local demo's role for it, said in the picker: an editor in this site's default view, or
   * someone outside it. Without one the picker says only what it derives (the default curators).
   */
  readonly role?: DevAccountRole;
}

export const DEV_ACCOUNT_ROLES = ['editor', 'outside'] as const;
export type DevAccountRole = (typeof DEV_ACCOUNT_ROLES)[number];

/** A chain's native currency, as a wallet adds the chain (EIP-3085). */
export interface NativeCurrency {
  readonly name: string;
  readonly symbol: string;
  readonly decimals: number;
}

/** An https page and the operator's name for it. */
export interface WebLink {
  readonly url: string;
  readonly label: string;
}

/**
 * A test network's faucet: an https page and the operator's name for it, and, when the faucet
 * pays into the network's native accounts first, where to move the
 * coins to the wallet's account.
 */
export interface Faucet extends WebLink {
  readonly swap?: WebLink;
}

export interface NetworkDefinition {
  readonly id: string;
  readonly label: string;
  readonly chainId: number;
  /**
   * The chain's short name in links (`#sep/…`), as ethereum-lists/chains spells it: lowercase,
   * starting with a letter. Absent, links name the chain by its number (`#11155111/…`). Each
   * network's head (short name, else chain number) is unique in a config.
   */
  readonly shortName?: string;
  /**
   * A public test network (Sepolia, say): the header says so, beside the network's name. Its
   * ether has no value. The operator's to set; a local dev chain says so by its own label.
   */
  readonly testnet?: true;
  /**
   * The chain's native currency: with it, a wallet that doesn't know the chain is offered "Add
   * <network> to your wallet" (wallet_addEthereumChain), with the operator's https RPC endpoints
   * only, never the person's own (theirs may carry a key).
   */
  readonly nativeCurrency?: NativeCurrency;
  /**
   * About how long a save takes to become final here, in whole minutes (2–240): a confirming save
   * says so, so a long wait on a public chain (Sepolia: about 15) doesn't read as stuck. The
   * operator's estimate, shown as one; absent, the save says only "confirming".
   */
  readonly finalityMinutes?: number;
  /**
   * Where a test network's coin comes from (a faucet's https page, a bot, say), with the operator's
   * name for it: a test network only. The wallet panel and a save stopped for funds link to it, as a
   * plain link the person opens; this app never contacts it.
   */
  readonly faucet?: Faucet;
  /**
   * The deployment's ledger proxy address, lowercase: with chainId it identifies the realm in
   * full-form links (`eip155:<chainId>/0x<ledger>`). Cross-checked against the deployment.
   */
  readonly core: string;
  /** Relative or absolute URLs of the contracts deployment and release manifests. */
  readonly deployment: string;
  readonly release: string;
  readonly rpcs: readonly Endpoint[];
  readonly ipfsGateways: readonly Endpoint[];
  readonly arweaveGateways: readonly Endpoint[];
  /**
   * Swarm (Bee) gateways for `bzz://` files. Like IPFS's and Arweave's: the client's defaults when
   * the operator's config leaves the list out (carriers.ts), none when it gives `[]`.
   */
  readonly swarmGateways: readonly Endpoint[];
  /**
   * The local dev chain's accounts (the generated config of `pnpm dev` / `pnpm demo`). Kept only
   * for a network whose RPCs are all on this computer (devAccountsOf), so a hosted config can
   * never offer them.
   */
  readonly devAccounts?: readonly DevAccount[];
  /**
   * Tests only: the most head-authors list entries one Versions read scans (fileVersions `limit`),
   * so a short list pages like a long one. Kept only for a network whose RPCs are all on this
   * computer, as devAccounts; never shown, never in the person's settings. Its upper bound is the
   * SDK's own MAX_VERSIONS_PAGE, applied where the SDK is loaded (versions-model `pageLimit`): this
   * module is startup code, which never imports the SDK.
   */
  readonly devVersionsPage?: number;
  /**
   * Where a local test chain's TEST-gate polls are counted: its GatedPoll counter, the TestGate,
   * and the scope the dev tools let their accounts vote in (`pnpm demo:humanode` writes the seeded
   * poll's own three). The SDK lists no counter for a local chain and the TEST gate by its code
   * only, so "Start a poll" needs these to offer the TEST gate there (start-a-poll.md). Kept only
   * for a network whose RPCs are all on this computer, as devAccounts: a hosted config can never
   * name a gate; a real network's come from the SDK alone. The label a poll shows is still the
   * SDK's, read from the chain (openPoll), never this.
   */
  readonly devTestPoll?: DevTestPoll;
  /**
   * The site's default lens list (James 2026-12-08: "the default lens list is part of the web
   * client"): addresses, lowercase, read before the deployment's own default Lens, so a place with
   * no owner (a shared path) shows what they publish. For the HumanodeCon demo, the community's
   * address goes here (James: "For the demo we can cheat and add the dao address to the default lens
   * list"). Absent: the deployment's default only.
   */
  readonly lensList?: readonly string[];
  /**
   * This site's default OS maintainer (the SDK's `osMaintainer` authority, lowercase): one of the
   * three authors a setting is read from, for a reader who never chose one. A choice on the device
   * comes first (maintainerOf). Absent: no maintainer layer.
   */
  readonly osMaintainer?: string;
}

/** A local test chain's TEST-gate poll contracts and scope (NetworkDefinition.devTestPoll). */
export interface DevTestPoll {
  /** The GatedPoll counter's address, lowercase. */
  readonly counter: string;
  /** The TestGate's address, lowercase. */
  readonly gate: string;
  /** The 32-byte scope its accounts were let in at, lowercase. */
  readonly scope: string;
}

/**
 * The most addresses a site's lens list (efs.config.json) may hold: LensReader's MAX_PRINCIPALS,
 * the most any read takes (a deployment may set fewer; the SDK refuses the read then, and the
 * reader says so). A person's own list has no bound here: one longer than a view holds is kept and
 * shown to shorten, never dropped (session/reader.ts reads this site's view meanwhile).
 */
export const MAX_LENS_LIST = 64;

/**
 * How many accounts the person's own list may hold: what the reader reads a view at most (the SDK's
 * `efs.deployment.limits.maxLensPrincipals`: the deployment document's, else LensReader's
 * MAX_PRINCIPALS, 64), less the two every place read adds before it (you, then the folder's or
 * address's owner), so no folder's view is ever refused as too wide. No second constant here: the
 * limit is read from the SDK instance, and without one nothing is added.
 */
export function lensCap(maxLensPrincipals: number): number {
  return Math.max(0, maxLensPrincipals - 2);
}

/**
 * The Bee node files are uploaded to when the person chooses "Upload to Swarm" (Settings → Swarm
 * uploads): its URL (as a gateway entry is checked) and, for their own node, the postage batch to
 * stamp with (64 hex; public, on-chain: never a secret). None by default, and never the
 * Foundation's free trial service, which is chosen in the upload dialog each time.
 */
export interface SwarmUploadSetting {
  readonly endpoint: string;
  readonly batch?: string;
}

/** The user's replacements for one network's endpoint lists. Absent list = use the defaults. */
export interface NetworkOverrides {
  readonly rpcs?: readonly Endpoint[];
  readonly ipfsGateways?: readonly Endpoint[];
  readonly arweaveGateways?: readonly Endpoint[];
  readonly swarmGateways?: readonly Endpoint[];
  readonly swarmUpload?: SwarmUploadSetting;
  /**
   * Folders this person views plain (their poll's theme off), by folder key: a directory id,
   * `home:` + an address, lowercase, or `path:` + a shared path's folded words joined by `/`. Local
   * only: nothing on chain, no wallet.
   */
  readonly plainViews?: readonly string[];
  /**
   * The person's own view on this network (the lens editor, docs/design/lens-editor.md): principal
   * ids (0x and 64 hex, lowercase), first wins, as the SDK gives them (a row's author,
   * `efs.lens.principalOf` of a typed address). It replaces this site's default view (the site's
   * lens list and the deployment's own default Lens) until "Reset to this site's view" removes it.
   * An empty one would mean everyone, which the SDK can't read yet: the editor never saves one, and
   * one found here counts as no choice (shell/lens-state.ts ownList). Local only.
   */
  readonly lens?: readonly string[];
}

const PRINCIPAL_TEXT = /^0x[0-9a-f]{64}$/i;

/**
 * A person's own lens list as stored: principal ids, each once (lowercase). Undefined when it isn't
 * one (a list with anything else in it is refused whole, never trimmed, so a broken import never
 * reorders someone's view). Its length isn't checked here: one past what a view holds (lensCap) is
 * kept, shown as too long in the lens editor, and not read until it's shortened (session/reader.ts).
 */
export function readMyLens(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  if (!value.every((p) => typeof p === 'string' && PRINCIPAL_TEXT.test(p))) return undefined;
  return [...new Set((value as string[]).map((p) => p.toLowerCase()))];
}

/**
 * `settings` with the person's own lens list for network `id` set to `list` (validated as stored),
 * or removed (`undefined`: back to this site's view). A list that isn't one is a RangeError.
 */
export function withMyLens(
  settings: UserSettings,
  id: string,
  list: readonly string[] | undefined,
): UserSettings {
  const { lens: _was, ...others } = settings.network.overrides[id] ?? {};
  const next = list === undefined ? undefined : readMyLens(list);
  if (list !== undefined && next === undefined) throw new RangeError('not a lens list');
  return {
    ...settings,
    network: {
      ...settings.network,
      overrides: { ...settings.network.overrides, [id]: next ? { ...others, lens: next } : others },
    },
  };
}

/** The most folders kept in plain view per network; the oldest are dropped past it. */
export const MAX_PLAIN_VIEWS = 256;
/**
 * A path key's words are the SDK's folded words (no `/`, no control characters); the length bound
 * only keeps one stored setting small (MAX_PLAIN_VIEW_PATH): a deeper path's plain view is then
 * kept for the tab only.
 */
const MAX_PLAIN_VIEW_PATH = 1024;
const PLAIN_VIEW_KEY =
  /^(0x[0-9a-f]{64}|home:0x[0-9a-f]{40}|path:[^\s/\p{Cc}]+(\/[^\s/\p{Cc}]+)*)$/u;

/** A plain-view list as stored: known folder keys only, no repeats, at most MAX_PLAIN_VIEWS. */
export function readPlainViews(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const keys = [
    ...new Set(
      value.filter(
        (k): k is string =>
          typeof k === 'string' && k.length <= MAX_PLAIN_VIEW_PATH + 5 && PLAIN_VIEW_KEY.test(k),
      ),
    ),
  ];
  return keys.slice(-MAX_PLAIN_VIEWS);
}

/** A postage batch id: 64 hex (an optional 0x), stored lowercase without it. */
export function batchOf(text: string): string | undefined {
  const t = text.trim();
  return /^(0x)?[0-9a-fA-F]{64}$/.test(t) ? t.replace(/^0x/i, '').toLowerCase() : undefined;
}

/**
 * A Bee node's URL for uploads, as saved: a gateway endpoint (https, or http on this computer) with
 * no query or #part (the SDK joins its paths onto it). Undefined when it isn't one.
 */
export function swarmNodeOf(text: string): string | undefined {
  const check = checkEndpoint(text, 'gateway');
  if (check.status !== 'VALID') return undefined;
  const url = new URL(check.url);
  return url.search === '' && url.hash === '' ? check.url : undefined;
}

/**
 * Whether a URL is the Swarm Foundation's trial upload service (carriers.ts): chosen in the upload
 * dialog each time, never saved as the upload node, so Settings, the dialog and an import all
 * refuse it there.
 */
export function isTrialUpload(url: string): boolean {
  try {
    return new URL(url).hostname.replace(/\.$/, '') === FOUNDATION_UPLOAD_HOST;
  } catch {
    return false;
  }
}

function readSwarmUpload(value: unknown, issues: SettingsIssue[], at: SettingsPath) {
  if (value === undefined) return undefined;
  if (!isRecord(value) || typeof value.endpoint !== 'string') {
    issues.push({ at, kind: 'malformed' });
    return undefined;
  }
  const endpoint = swarmNodeOf(value.endpoint);
  if (!endpoint) {
    issues.push({ at: [...at, 'endpoint'], kind: 'invalidValue' });
    return undefined;
  }
  // The Swarm Foundation's trial upload service is never saved as the upload node.
  if (isTrialUpload(endpoint)) {
    issues.push({ at: [...at, 'endpoint'], kind: 'trial' });
    return undefined;
  }
  const batch = typeof value.batch === 'string' ? batchOf(value.batch) : undefined;
  if (value.batch !== undefined && !batch)
    issues.push({ at: [...at, 'batch'], kind: 'invalidValue' });
  return { endpoint, ...(batch ? { batch } : {}) };
}

export interface UserSettings {
  readonly schema: typeof SETTINGS_SCHEMA;
  /** Compare-and-set counter; every successful save increments it. */
  readonly revision: number;
  readonly appearance: {
    readonly mode: ColorMode;
    readonly theme: ThemeId;
    /**
     * The cypher theme's moving background (a drifting grid and falling code). On by default;
     * off, or under the system's reduced-motion setting, it stands still.
     */
    readonly animatedBackground: boolean;
  };
  readonly network: {
    readonly selected?: string;
    readonly overrides: Readonly<Record<string, NetworkOverrides>>;
  };
  readonly content: {
    /**
     * Also fetch file contents from a publisher's own https:// address (that host sees the
     * reader's IP). Off by default; the Preview offers a one-time load per host instead.
     */
    readonly publisherLocations: boolean;
    /**
     * Pictures in listings: an image's tile (in the Media View only) fetches and shows
     * the picture by itself, through the same RPC and gateways as any file. On by default; off,
     * tiles show icons and fetch nothing for them.
     */
    readonly listingPictures: boolean;
    /**
     * The most one tile fetches by itself, in MB (MiB); a larger picture keeps its icon and opens
     * in the Preview as before. Default 10 (gallery-model TILE_DEFAULT_MAX_BYTES); any positive number.
     */
    readonly listingPictureMaxMB: number;
    /**
     * The most one SVG tile fetches by itself, in KB (KiB). Default 64 (gallery-model
     * TILE_SVG_DEFAULT_MAX_BYTES); any positive number. Tiles never pass the Preview's own caps.
     */
    readonly listingSvgMaxKB: number;
    /** A tile's pixel budget, in megapixels. Default 24 (TILE_DEFAULT_MAX_PIXELS); any positive. */
    readonly listingPictureMaxMegapixels: number;
    /**
     * Tile pictures read at once, across a listing. Default 2 (gallery-model
     * TILE_DEFAULT_READS_AT_ONCE, where the reason is written); any whole number from 1.
     */
    readonly listingPictureReadsAtOnce: number;
  };
  readonly saving: {
    /**
     * Bundle a save's steps into one approval when the wallet can (the SDK's `batch: "auto"`).
     * On by default; off sends each step for its own approval (`"never"`), for a wallet whose
     * bundling misbehaves.
     */
    readonly bundle: boolean;
  };
  /**
   * The widths the person dragged (the folder tree's column, each pane divider), on this device
   * only. Absent until the first drag.
   */
  readonly layout?: LayoutWidths;
  /** How each view shows a place, the person's own choice on this device (`views.folder`). */
  readonly views: {
    readonly folder: FolderViewOptions;
    readonly [unknownView: string]: unknown;
  };
  /** Fields this version doesn't understand, kept verbatim. */
  readonly [unknownField: string]: unknown;
}

/**
 * Widths the person set by dragging a divider, in CSS pixels, as the dividers keep them (James,
 * 2026-12-13: "just save whatever is needed locally without any rules stopping you"). Only what a
 * drag set is here; the rest stays the layout's default. Each value is clamped where it is used
 * (the tree by shell/tree-width.ts, a pane by its floor and cap), so a value saved on a wider
 * window or another text size still lays out.
 */
export interface LayoutWidths {
  /** The folder tree's column, where the window has room for it beside the panes. */
  readonly tree?: number;
  /** The pane before each divider, by the views from that divider on (pane-host.ts `slotsKey`). */
  readonly panes?: Readonly<Record<string, number>>;
}

/** A saved width this client takes: a finite number of pixels, more than 0, under 100,000. */
export function layoutWidth(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 && value < 100_000
    ? value
    : undefined;
}

/**
 * The saved widths this client can use. Anything else (not a number, a key too long to be a
 * views key) is dropped without a word: a width is not worth a warning, and the default stands.
 */
export function readLayout(raw: unknown): LayoutWidths | undefined {
  if (!isRecord(raw)) return undefined;
  const tree = layoutWidth(raw.tree);
  const panes = isRecord(raw.panes)
    ? Object.fromEntries(
        Object.entries(raw.panes).flatMap(([key, value]) => {
          const width = layoutWidth(value);
          return width !== undefined && key.length > 0 && key.length <= 512 ? [[key, width]] : [];
        }),
      )
    : {};
  const layout: { tree?: number; panes?: Record<string, number> } = {};
  if (tree !== undefined) layout.tree = tree;
  if (Object.keys(panes).length > 0) layout.panes = panes;
  return Object.keys(layout).length > 0 ? layout : undefined;
}

/** The Folder view's Entries, as rows or as tiles. */
export const FOLDER_LAYOUTS = ['list', 'icons'] as const;
export type FolderLayout = (typeof FOLDER_LAYOUTS)[number];

/**
 * How the Folder view shows a place: its plain "view options". James, 2026-12-08 ("One place,
 * many views"): a place's config will pick the view and its options. Until the SDK reads that
 * config, these are the person's own, saved on this device only, never on chain. So nothing in
 * here may be about the device: the same object is what a place's config will carry.
 */
export interface FolderViewOptions {
  /** Entries as a list (the default) or as an icon grid. */
  readonly layout: FolderLayout;
  /**
   * The Preview's "Show details" open: fingerprint, revisions, tags, versions, locations and the
   * extra actions. Closed by default; the file itself always shows first.
   */
  readonly details: boolean;
  /**
   * The view menu's "Hidden items" and "System items" (out-of-the-way.ts): out-of-the-way entries
   * shown in ordinary listings, dimmed with their reason. Off by default; never in a link.
   */
  readonly showHidden: boolean;
  readonly showSystem: boolean;
  /** Fields this version doesn't understand, kept verbatim. */
  readonly [unknownField: string]: unknown;
}

export const DEFAULT_FOLDER_VIEW: FolderViewOptions = {
  layout: 'list',
  details: false,
  showHidden: false,
  showSystem: false,
};

/** The Folder view's options the person changes from the app (the rest is kept as stored). */
export type FolderViewChange = Partial<
  Pick<FolderViewOptions, 'layout' | 'details' | 'showHidden' | 'showSystem'>
>;

/**
 * A network a folder's poll may be counted on that this site doesn't browse (James, 2026-12-08:
 * the HumanodeCon library stays on Testnet 5, its votes are counted on Humanode mainnet, 5234).
 * The app reads a poll's tally there and sends votes there, nothing else: it has no EFS
 * deployment here and is never chosen as the network in view. Its RPC list is the person's to
 * replace in Settings, by its id, as an EFS network's is.
 */
export interface CountNetwork {
  readonly id: string;
  readonly label: string;
  readonly chainId: number;
  readonly rpcs: readonly Endpoint[];
  /** With it, a wallet that doesn't know the chain is offered to add it (as walletChainOf). */
  readonly nativeCurrency?: NativeCurrency;
  readonly testnet?: true;
  /**
   * Where this count network's TEST-gate polls are counted, when it is a local stand-in (`pnpm
   * demo:humanode:two-chains` writes the seeded poll's own three): as NetworkDefinition.devTestPoll,
   * for a poll saved on the files network and counted here. Kept only when its RPCs are all on this
   * computer, and applied only while they still are (countDevTestPollOf).
   */
  readonly devTestPoll?: DevTestPoll;
}

/** A count network with the person's RPC list in effect (only the enabled ones). */
export interface EffectiveCountNetwork {
  readonly definition: CountNetwork;
  /** The RPCs in effect that are on, in order. */
  readonly rpcs: readonly Endpoint[];
  /** How many RPCs the list in effect has, turned off ones included (0: none to turn on). */
  readonly listed: number;
}

export interface OperatorConfig {
  readonly schema: typeof CONFIG_SCHEMA;
  readonly defaultNetwork?: string;
  readonly networks: readonly NetworkDefinition[];
  /** Where polls may be counted besides the networks above; none when absent. */
  readonly countNetworks?: readonly CountNetwork[];
  /** How this deployment is delivered (docs/design/offline-brief.md). */
  readonly delivery?: DeliveryConfig;
  /**
   * Where the app opens when its address has no fragment at all: a link on one of these networks,
   * `#<head>/<link>` or `#/<link>` (the default network). The old `#/r/…` form is retired: it is a
   * plain path now (docs/design/links.md). The link is the SDK's, passed through untouched; `#/`
   * (the EFS logo's link) still opens the root.
   */
  readonly home?: string;
}

export interface DeliveryConfig {
  /**
   * The one origin where the app may be installed and keep state for good (`https://host[:port]`,
   * no path). The install manifest is linked only there.
   */
  readonly stableOrigin?: string;
  /** A copy of this app on its own origin, to send people to from a shared IPFS path gateway. */
  readonly isolatedCopy?: string;
  /**
   * The origin the HTML game player is framed from (`https://host[:port]`, or http on this
   * computer): another name for this same site, never the page's own origin (the Preview refuses
   * it). A game's code then never runs in a document at this app's address
   * (docs/design/game-player.md). The page's CSP must name it in frame-src; the bake does that.
   *
   * Or `"self"` (PLAYER_SELF), where the host allows no framing from another name.
   *
   * Use a name people do not use the app on. Any site can frame the player page from this name with
   * no sandbox, and a meta policy can't stop it (frame-ancestors and sandbox don't work from meta);
   * what protects a person who does use the app here is the player's self-check: it acts only
   * with an opaque origin and a parent (player.html, tools/build/player.ts PLAYER_GUARD).
   */
  readonly playerOrigin?: string;
  /**
   * The video player a watch link may be played in, by name: `"youtube-nocookie"` (VIDEO_FRAMES).
   * Absent: none, and a watch link offers only its external link. The page's CSP must name the
   * player's origin in frame-src; the bake does that (`--video-frame`; docs/design/video-links.md).
   */
  readonly videoFrame?: VideoFrame;
}

/**
 * The video players a site can opt in to (`delivery.videoFrame`), each by name, with the one
 * origin its frame is loaded from: what the page's frame-src must name, and nothing else.
 */
export const VIDEO_FRAMES = {
  'youtube-nocookie': 'https://www.youtube-nocookie.com',
} as const;
export type VideoFrame = keyof typeof VIDEO_FRAMES;
/** Whether `value` names one of VIDEO_FRAMES. */
export const isVideoFrame = (value: unknown): value is VideoFrame =>
  typeof value === 'string' && Object.hasOwn(VIDEO_FRAMES, value);

/**
 * `delivery.playerOrigin: "self"`: the HTML player is framed from the page's own origin, by a path
 * relative to the page, sandboxed. An explicit choice for hosts that refuse to be framed from any
 * other name (the public gateway: docs/design/game-player.md); never inferred from an origin that
 * happens to equal the page's, which stays refused.
 */
export const PLAYER_SELF = 'self';

/** An https URL, or http on this computer only (as for endpoints). */
function webUrl(value: unknown): URL | undefined {
  if (typeof value !== 'string') return undefined;
  try {
    const url = new URL(value);
    const local =
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
      url.hostname.endsWith('.localhost');
    return url.protocol === 'https:' || (url.protocol === 'http:' && local) ? url : undefined;
  } catch {
    return undefined;
  }
}

/** EIP-3085's nativeCurrency: a name, a 2–6 character symbol, and 18 decimals (all EVM chains). */
function readNativeCurrency(
  raw: unknown,
  issues: SettingsIssue[],
  network: SettingsPath,
): NativeCurrency | undefined {
  if (raw === undefined) return undefined;
  if (
    !isRecord(raw) ||
    typeof raw.name !== 'string' ||
    raw.name.length === 0 ||
    raw.name.length > MAX_LABEL_LENGTH ||
    typeof raw.symbol !== 'string' ||
    !/^[A-Za-z0-9]{2,6}$/.test(raw.symbol) ||
    raw.decimals !== 18
  ) {
    issues.push({ at: [...network, 'nativeCurrency'], kind: 'invalidValue' });
    return undefined;
  }
  return { name: raw.name, symbol: raw.symbol, decimals: 18 };
}

/** A faucet: an https URL (never another scheme, never http) and a label, and an optional swap
 * link of the same shape; else undefined (a malformed swap refuses the whole faucet). */
function readFaucet(raw: unknown): Faucet | undefined {
  const link = readWebLink(raw);
  if (!link || !isRecord(raw)) return undefined;
  if (raw.swap === undefined) return link;
  const swap = readWebLink(raw.swap);
  return swap ? { ...link, swap } : undefined;
}

function readWebLink(raw: unknown): WebLink | undefined {
  if (!isRecord(raw)) return undefined;
  if (
    typeof raw.label !== 'string' ||
    raw.label.length === 0 ||
    raw.label.length > MAX_LABEL_LENGTH
  )
    return undefined;
  if (typeof raw.url !== 'string') return undefined;
  try {
    const url = new URL(raw.url);
    return url.protocol === 'https:' && url.username === '' && url.password === ''
      ? { url: url.href, label: raw.label }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * What a wallet that doesn't know this network is asked to add (EIP-3085), or undefined when it
 * can't be offered: no native currency configured, or no operator https RPC endpoint (a wallet
 * refuses others, and the person's own endpoints, which may carry a key, are never handed on).
 */
export function walletChainOf(
  definition: Pick<NetworkDefinition, 'chainId' | 'label' | 'nativeCurrency' | 'rpcs'>,
):
  | {
      readonly chainId: string;
      readonly chainName: string;
      readonly nativeCurrency: NativeCurrency;
      readonly rpcUrls: readonly string[];
    }
  | undefined {
  const currency = definition.nativeCurrency;
  const rpcUrls = definition.rpcs
    .filter((e) => e.enabled && e.url.startsWith('https://'))
    .map((e) => e.url);
  if (!currency || rpcUrls.length === 0) return undefined;
  return {
    chainId: `0x${definition.chainId.toString(16)}`,
    chainName: definition.label,
    nativeCurrency: currency,
    rpcUrls,
  };
}

/** The longest route the app takes (boot/route.ts MAX_ROUTE_CHARS). */
const MAX_HOME_CHARS = 8192;

/**
 * A link on a configured network, one line, no spaces: `#/<link>` (the default network) or
 * `#<head>/<link>`. A retired `#/r/…` reads as a plain path on the default network.
 */
function readHome(
  raw: unknown,
  networks: readonly NetworkDefinition[],
  issues: SettingsIssue[],
): string | undefined {
  if (raw === undefined) return undefined;
  const route =
    typeof raw === 'string' && raw.length <= MAX_HOME_CHARS && /^#\S*\/\S*$/.test(raw)
      ? parseRoute(new URL(`https://home.invalid/${raw}`))
      : undefined;
  if (route?.kind === 'realm') {
    if (route.head === undefined || networkByHead(networks, route.head)) return raw as string;
  }
  issues.push({ at: ['home'], kind: 'invalidValue' });
  return undefined;
}

const ADDRESS_TEXT = /^0x[0-9a-fA-F]{40}$/;

/** A network's lens list: addresses, each once (lowercase), at most MAX_LENS_LIST. */
function readLensList(
  raw: unknown,
  issues: SettingsIssue[],
  at: readonly (string | number)[],
): readonly string[] | undefined {
  if (raw === undefined) return undefined;
  if (
    !Array.isArray(raw) ||
    raw.length > MAX_LENS_LIST ||
    !raw.every((a) => typeof a === 'string' && ADDRESS_TEXT.test(a))
  ) {
    issues.push({ at: [...at], kind: 'invalidValue' });
    return undefined;
  }
  const list = [...new Set((raw as string[]).map((a) => a.toLowerCase()))];
  return list.length > 0 ? list : undefined;
}

/**
 * The OS maintainer a setting is read from: the reader's own choice on this device first, else this
 * site's default for the network. `chosen` null: the reader chose none (no maintainer layer).
 */
export function maintainerOf(
  network: Pick<NetworkDefinition, 'osMaintainer'>,
  chosen?: string | null,
): { readonly address: string; readonly from: 'device' | 'site' } | undefined {
  if (chosen === null) return undefined;
  // A device value that isn't an address is no choice at all: the site's default applies.
  if (chosen !== undefined && ADDRESS_TEXT.test(chosen))
    return { address: chosen.toLowerCase(), from: 'device' };
  return network.osMaintainer ? { address: network.osMaintainer, from: 'site' } : undefined;
}

function readDelivery(raw: unknown, issues: SettingsIssue[]): DeliveryConfig | undefined {
  if (raw === undefined) return undefined;
  if (!isRecord(raw)) {
    issues.push({ at: ['delivery'], kind: 'malformed' });
    return undefined;
  }
  const delivery: {
    stableOrigin?: string;
    isolatedCopy?: string;
    playerOrigin?: string;
    videoFrame?: VideoFrame;
  } = {};
  if (raw.stableOrigin !== undefined) {
    const url = webUrl(raw.stableOrigin);
    // An origin exactly: no path, query or fragment.
    if (url && url.origin === raw.stableOrigin) delivery.stableOrigin = url.origin;
    else issues.push({ at: ['delivery', 'stableOrigin'], kind: 'invalidValue' });
  }
  if (raw.isolatedCopy !== undefined) {
    const url = webUrl(raw.isolatedCopy);
    if (url) delivery.isolatedCopy = url.href;
    else issues.push({ at: ['delivery', 'isolatedCopy'], kind: 'invalidValue' });
  }
  if (raw.playerOrigin === PLAYER_SELF) delivery.playerOrigin = PLAYER_SELF;
  else if (raw.playerOrigin !== undefined) {
    const url = webUrl(raw.playerOrigin);
    // An origin exactly, which CSP can name in frame-src: no IPv6 literal (isLoopbackHost).
    if (
      url &&
      url.origin === raw.playerOrigin &&
      (url.protocol === 'https:' || isLoopbackHost(url.hostname))
    )
      delivery.playerOrigin = url.origin;
    else issues.push({ at: ['delivery', 'playerOrigin'], kind: 'invalidValue' });
  }
  if (isVideoFrame(raw.videoFrame)) delivery.videoFrame = raw.videoFrame;
  else if (raw.videoFrame !== undefined)
    issues.push({ at: ['delivery', 'videoFrame'], kind: 'invalidValue' });
  return Object.keys(delivery).length > 0 ? delivery : undefined;
}

export const DEFAULT_SETTINGS: UserSettings = {
  schema: SETTINGS_SCHEMA,
  revision: 0,
  appearance: { mode: 'system', theme: 'cypher', animatedBackground: true },
  network: { overrides: {} },
  content: {
    publisherLocations: false,
    listingPictures: true,
    listingPictureMaxMB: 10,
    listingSvgMaxKB: 64,
    listingPictureMaxMegapixels: 24,
    listingPictureReadsAtOnce: 2,
  },
  saving: { bundle: true },
  views: { folder: DEFAULT_FOLDER_VIEW },
};

export const EMPTY_CONFIG: OperatorConfig = { schema: CONFIG_SCHEMA, networks: [] };

export type EndpointKind = 'rpc' | 'gateway';

export type EndpointCheck =
  | { readonly status: 'VALID'; readonly url: string; readonly origin: string }
  | {
      readonly status: 'INVALID';
      readonly rule: 'url' | 'scheme' | 'insecure-remote' | 'credentials' | 'length';
    };

// No IPv6 literal: CSP host-source syntax can't allow [::1], so it would validate here and then
// be blocked by connect-src. Keep this list in step with the CSP in vite.config.ts.
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1']);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname) || hostname.endsWith('.localhost');
}

/**
 * RPC endpoints may be https/wss anywhere, or http/ws on loopback (the user's own node).
 * Gateways are https, or http on loopback. User-info credentials (user:pass@) are refused;
 * API keys in paths or queries are allowed but never leave this device (the SDK only ever
 * sees a label or origin in its evidence).
 */
export function checkEndpoint(raw: string, kind: EndpointKind): EndpointCheck {
  const text = raw.trim();
  if (text.length === 0 || text.length > MAX_URL_LENGTH)
    return { status: 'INVALID', rule: 'length' };
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return { status: 'INVALID', rule: 'url' };
  }
  if (url.username !== '' || url.password !== '') return { status: 'INVALID', rule: 'credentials' };
  const secure = kind === 'rpc' ? ['https:', 'wss:'] : ['https:'];
  const local = kind === 'rpc' ? ['http:', 'ws:'] : ['http:'];
  if (!secure.includes(url.protocol) && !local.includes(url.protocol)) {
    return { status: 'INVALID', rule: 'scheme' };
  }
  if (local.includes(url.protocol) && !isLoopbackHost(url.hostname)) {
    return { status: 'INVALID', rule: 'insecure-remote' };
  }
  return { status: 'VALID', url: url.href, origin: url.origin };
}

/** The label the SDK records in evidence: the user's label, or the origin, never the full URL. */
export function endpointLabel(endpoint: Endpoint): string {
  if (endpoint.label && endpoint.label.trim() !== '') return endpoint.label.trim();
  const check = checkEndpoint(endpoint.url, 'rpc');
  return check.status === 'VALID' ? check.origin : 'endpoint';
}

/** Where a value sits in a settings file or the operator's config: its keys and list indexes. */
export type SettingsPath = readonly (string | number)[];

/**
 * A part of a settings file (or the operator's config) that wasn't kept, and why: `at` is its
 * literal path in the file; the kind says why, in the person's language (settings-panel.ts words
 * both). Nothing is dropped without one.
 */
export type SettingsIssue =
  | {
      readonly at: SettingsPath;
      /** Not in a form this client reads; a value it doesn't accept; only for a local test chain. */
      readonly kind: 'malformed' | 'invalidValue' | 'localOnly' | 'trial' | 'unreadable';
    }
  /** An endpoint the URL rules refuse (checkEndpoint's rule). */
  | { readonly at: SettingsPath; readonly kind: 'refused'; readonly rule: string }
  /** A list past its limit: the rest left out. */
  | { readonly at: SettingsPath; readonly kind: 'tooMany'; readonly limit: number }
  /**
   * An endpoint whose address (as checkEndpoint writes it) an earlier entry already has: merged into
   * that one (`first`, its index in the same list), which is kept, at its place.
   */
  | { readonly at: SettingsPath; readonly kind: 'duplicate'; readonly first: number }
  /**
   * A network whose link head (`head`) another network already has, so links couldn't tell them
   * apart: `needsShortName` when it has no short name (another network is on the same chain: the
   * fix is to give it one), `headTaken` when its short name is already another's.
   */
  | {
      readonly at: SettingsPath;
      readonly kind: 'needsShortName' | 'headTaken';
      readonly head: string;
    };

/** A path as text, for logs and tests: network.overrides.testnet.rpcs[0]. */
export function pathText(at: SettingsPath): string {
  return at
    .map((key, i) => (typeof key === 'number' ? `[${key}]` : i === 0 ? key : `.${key}`))
    .join('');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * An endpoint list, read: one entry per address (checkEndpoint's URL), so a list never holds the
 * same endpoint twice and an edit by URL (endpoint-edit.ts) means one row. A later copy is merged
 * into the first, at the first's place, and said: the endpoint is on only if every copy was on (a
 * copy the person turned off is never turned back on), with the first label any copy has.
 */
function readEndpoints(
  value: unknown,
  kind: EndpointKind,
  issues: SettingsIssue[],
  at: SettingsPath,
): Endpoint[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    issues.push({ at, kind: 'malformed' });
    return [];
  }
  const out: Endpoint[] = [];
  /** Each address read so far: where it is in `out`, and its entry's index in `value`. */
  const seen = new Map<string, { readonly slot: number; readonly first: number }>();
  for (const [index, item] of value.slice(0, MAX_ENDPOINTS).entries()) {
    if (!isRecord(item) || typeof item.url !== 'string') {
      issues.push({ at: [...at, index], kind: 'malformed' });
      continue;
    }
    const check = checkEndpoint(item.url, kind);
    if (check.status !== 'VALID') {
      issues.push({ at: [...at, index], kind: 'refused', rule: check.rule });
      continue;
    }
    const label =
      typeof item.label === 'string' ? item.label.trim().slice(0, MAX_LABEL_LENGTH) : undefined;
    const enabled = item.enabled !== false;
    const earlier = seen.get(check.url);
    if (earlier !== undefined) {
      const kept = out[earlier.slot] as Endpoint;
      out[earlier.slot] = {
        url: kept.url,
        enabled: kept.enabled && enabled,
        ...(kept.label ? { label: kept.label } : label ? { label } : {}),
      };
      issues.push({ at: [...at, index], kind: 'duplicate', first: earlier.first });
      continue;
    }
    seen.set(check.url, { slot: out.length, first: index });
    out.push({ url: check.url, enabled, ...(label ? { label } : {}) });
  }
  if (value.length > MAX_ENDPOINTS) issues.push({ at, kind: 'tooMany', limit: MAX_ENDPOINTS });
  return out;
}

const MAX_DEV_ACCOUNTS = 32;

/** Whether every endpoint in `list` is on this computer (and there is at least one). */
const allLocal = (list: readonly Endpoint[]): boolean =>
  list.length > 0 && list.every((e) => isLoopbackHost(new URL(e.url).hostname));

/**
 * A network's dev accounts, kept only when its RPCs are all on this computer: anywhere else they
 * are dropped with an issue, never offered.
 */
function readDevAccounts(
  value: unknown,
  rpcs: readonly Endpoint[],
  issues: SettingsIssue[],
  network: SettingsPath,
): DevAccount[] | undefined {
  if (value === undefined) return undefined;
  const at = [...network, 'devAccounts'];
  if (!allLocal(rpcs)) {
    issues.push({ at, kind: 'localOnly' });
    return undefined;
  }
  if (!Array.isArray(value)) {
    issues.push({ at, kind: 'malformed' });
    return undefined;
  }
  if (value.length > MAX_DEV_ACCOUNTS)
    issues.push({ at, kind: 'tooMany', limit: MAX_DEV_ACCOUNTS });
  const out: DevAccount[] = [];
  for (const [index, item] of value.slice(0, MAX_DEV_ACCOUNTS).entries()) {
    if (
      !isRecord(item) ||
      typeof item.name !== 'string' ||
      item.name.trim() === '' ||
      typeof item.address !== 'string' ||
      !/^0x[0-9a-fA-F]{40}$/.test(item.address)
    ) {
      issues.push({ at: [...at, index], kind: 'malformed' });
      continue;
    }
    const role = (DEV_ACCOUNT_ROLES as readonly unknown[]).includes(item.role)
      ? (item.role as DevAccountRole)
      : undefined;
    if (item.role !== undefined && !role)
      issues.push({ at: [...at, index, 'role'], kind: 'invalidValue' });
    out.push({
      name: item.name.trim().slice(0, MAX_LABEL_LENGTH),
      address: item.address.toLowerCase(),
      ...(item.deployer === true ? { deployer: true as const } : {}),
      ...(role ? { role } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

/** A network's test-only Versions page size, kept only on a local test chain (as devAccounts). */
function readDevVersionsPage(
  value: unknown,
  rpcs: readonly Endpoint[],
  issues: SettingsIssue[],
  network: SettingsPath,
): number | undefined {
  if (value === undefined) return undefined;
  const at = [...network, 'devVersionsPage'];
  if (!allLocal(rpcs)) {
    issues.push({ at, kind: 'localOnly' });
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1) {
    issues.push({ at, kind: 'invalidValue' });
    return undefined;
  }
  return value;
}

/** A local test chain's TEST-gate poll contracts, kept only when its RPCs are all local. */
function readDevTestPoll(
  value: unknown,
  rpcs: readonly Endpoint[],
  issues: SettingsIssue[],
  network: SettingsPath,
): DevTestPoll | undefined {
  if (value === undefined) return undefined;
  const at = [...network, 'devTestPoll'];
  if (!allLocal(rpcs)) {
    issues.push({ at, kind: 'localOnly' });
    return undefined;
  }
  if (
    !isRecord(value) ||
    typeof value.counter !== 'string' ||
    !ADDRESS_TEXT.test(value.counter) ||
    typeof value.gate !== 'string' ||
    !ADDRESS_TEXT.test(value.gate) ||
    typeof value.scope !== 'string' ||
    !/^0x[0-9a-fA-F]{64}$/.test(value.scope)
  ) {
    issues.push({ at, kind: 'malformed' });
    return undefined;
  }
  return {
    counter: value.counter.toLowerCase(),
    gate: value.gate.toLowerCase(),
    scope: value.scope.toLowerCase(),
  };
}

/**
 * A network's TEST-gate poll contracts now: its own, while every RPC in effect is on this
 * computer; else undefined (a real network's gates come from the SDK).
 */
export function devTestPollOf(network: EffectiveNetwork): DevTestPoll | undefined {
  return onLocalChain(network) ? network.definition.devTestPoll : undefined;
}

/**
 * A count network's TEST-gate poll contracts now: its own, while every RPC in effect for it is on
 * this computer; else undefined (as devTestPollOf: a real network's gates come from the SDK).
 */
export function countDevTestPollOf(network: EffectiveCountNetwork): DevTestPoll | undefined {
  return allLocal(network.rpcs) ? network.definition.devTestPoll : undefined;
}

/**
 * The Versions page size a network asks for now: its test-only one, while every RPC in effect is
 * on this computer; else undefined (the SDK's own, the most).
 */
export function versionsPageOf(network: EffectiveNetwork): number | undefined {
  return onLocalChain(network) ? network.definition.devVersionsPage : undefined;
}

/**
 * The dev accounts a network offers right now: its own, while every RPC in effect (the person's
 * edits included) is on this computer; else none. Where they are sent from: the first RPC on.
 */
/** Every enabled RPC is on this computer: a local test chain (dev accounts, timing hints). */
export function onLocalChain(network: EffectiveNetwork): boolean {
  return allLocal(network.rpcs.filter((e) => e.enabled));
}

export function devAccountsOf(
  network: EffectiveNetwork,
): { readonly accounts: readonly DevAccount[]; readonly rpcUrl: string } | undefined {
  const accounts = network.definition.devAccounts;
  const on = network.rpcs.filter((e) => e.enabled);
  const first = on[0];
  if (!accounts || !first || !allLocal(on)) return undefined;
  return { accounts, rpcUrl: first.url };
}

function readOverrides(value: unknown, issues: SettingsIssue[]): Record<string, NetworkOverrides> {
  if (value === undefined) return {};
  if (!isRecord(value)) {
    issues.push({ at: ['network', 'overrides'], kind: 'malformed' });
    return {};
  }
  const out: Record<string, NetworkOverrides> = {};
  for (const [id, raw] of Object.entries(value)) {
    if (!isRecord(raw)) {
      issues.push({ at: ['network', 'overrides', id], kind: 'malformed' });
      continue;
    }
    const entry: { -readonly [K in keyof NetworkOverrides]: NetworkOverrides[K] } = {};
    // A list is an override only when it's a list: anything else is said and left out, so the
    // operator's list still applies (an empty override would mean "none").
    const here = ['network', 'overrides', id];
    const list = (
      key: 'rpcs' | 'ipfsGateways' | 'arweaveGateways' | 'swarmGateways',
      kind: EndpointKind,
    ): Endpoint[] | undefined => {
      const value = raw[key];
      if (value === undefined) return undefined;
      if (!Array.isArray(value)) {
        issues.push({ at: [...here, key], kind: 'malformed' });
        return undefined;
      }
      return readEndpoints(value, kind, issues, [...here, key]);
    };
    const rpcs = list('rpcs', 'rpc');
    if (rpcs) entry.rpcs = rpcs;
    const ipfs = list('ipfsGateways', 'gateway');
    if (ipfs) entry.ipfsGateways = ipfs;
    const ar = list('arweaveGateways', 'gateway');
    if (ar) entry.arweaveGateways = ar;
    const bzz = list('swarmGateways', 'gateway');
    if (bzz) entry.swarmGateways = bzz;
    const upload = readSwarmUpload(raw.swarmUpload, issues, [...here, 'swarmUpload']);
    if (upload) entry.swarmUpload = upload;
    if (raw.plainViews !== undefined) {
      const plain = readPlainViews(raw.plainViews);
      if (!plain || plain.length !== (raw.plainViews as unknown[]).length)
        issues.push({ at: [...here, 'plainViews'], kind: 'invalidValue' });
      if (plain && plain.length > 0) entry.plainViews = plain;
    }
    if (raw.lens !== undefined) {
      // Refused whole (and said), so the site's view applies: never trimmed into another order.
      const mine = readMyLens(raw.lens);
      if (mine) entry.lens = mine;
      else issues.push({ at: [...here, 'lens'], kind: 'invalidValue' });
    }
    out[id] = entry;
  }
  return out;
}

export type SettingsRead =
  | {
      readonly status: 'OK';
      readonly settings: UserSettings;
      readonly issues: readonly SettingsIssue[];
    }
  /** Written by a newer client: shown, never overwritten by this one. */
  | { readonly status: 'NEWER'; readonly settings: UserSettings; readonly schema: string }
  | { readonly status: 'INVALID'; readonly issues: readonly SettingsIssue[] };

/** The Folder view's options as stored: a value this client doesn't know is its default, and said. */
function readFolderView(raw: unknown, issues: SettingsIssue[]): FolderViewOptions {
  if (raw === undefined) return DEFAULT_FOLDER_VIEW;
  if (!isRecord(raw)) {
    issues.push({ at: ['views', 'folder'], kind: 'malformed' });
    return DEFAULT_FOLDER_VIEW;
  }
  const layout = FOLDER_LAYOUTS.find((l) => l === raw.layout);
  if (layout === undefined && raw.layout !== undefined) {
    issues.push({ at: ['views', 'folder', 'layout'], kind: 'invalidValue' });
  }
  for (const key of ['details', 'showHidden', 'showSystem'] as const) {
    if (raw[key] !== undefined && typeof raw[key] !== 'boolean') {
      issues.push({ at: ['views', 'folder', key], kind: 'invalidValue' });
    }
  }
  return {
    ...raw,
    layout: layout ?? DEFAULT_FOLDER_VIEW.layout,
    // Only an explicit true opens it, or shows what is out of the way.
    details: raw.details === true,
    showHidden: raw.showHidden === true,
    showSystem: raw.showSystem === true,
  };
}

/** `saving` without an older client's `bannerRows` hint (read above). */
function withoutBannerRows<S extends Record<string, unknown>>(saving: S): S {
  const { bannerRows: _old, ...rest } = saving;
  return rest as S;
}

/** Validate stored settings. Unknown top-level fields are carried through untouched. */
export function readSettings(raw: unknown): SettingsRead {
  if (raw === undefined) return { status: 'OK', settings: DEFAULT_SETTINGS, issues: [] };
  if (!isRecord(raw)) return { status: 'INVALID', issues: [{ at: [], kind: 'malformed' }] };
  const issues: SettingsIssue[] = [];
  const section = (
    key: 'appearance' | 'network' | 'content' | 'saving' | 'views',
  ): Record<string, unknown> => {
    const value = raw[key];
    if (isRecord(value)) return value;
    if (value !== undefined) issues.push({ at: [key], kind: 'malformed' });
    return {};
  };
  const appearance = section('appearance');
  const network = section('network');
  const content = section('content');
  const saving = section('saving');
  const views = section('views');
  // A value this client doesn't know is replaced by its default, and said.
  const known = <T>(at: SettingsPath, value: unknown, values: readonly T[], fallback: T): T => {
    const found = values.find((v) => v === value);
    if (found === undefined && value !== undefined) issues.push({ at, kind: 'invalidValue' });
    return found ?? fallback;
  };
  const mode = known(
    ['appearance', 'mode'],
    appearance.mode,
    COLOR_MODES,
    DEFAULT_SETTINGS.appearance.mode,
  );
  const theme = known(
    ['appearance', 'theme'],
    appearance.theme,
    THEMES,
    DEFAULT_SETTINGS.appearance.theme,
  );
  if (
    appearance.animatedBackground !== undefined &&
    typeof appearance.animatedBackground !== 'boolean'
  ) {
    issues.push({ at: ['appearance', 'animatedBackground'], kind: 'invalidValue' });
  }
  if (network.selected !== undefined && typeof network.selected !== 'string') {
    issues.push({ at: ['network', 'selected'], kind: 'invalidValue' });
  }
  if (content.publisherLocations !== undefined && typeof content.publisherLocations !== 'boolean') {
    issues.push({ at: ['content', 'publisherLocations'], kind: 'invalidValue' });
  }
  if (content.listingPictures !== undefined && typeof content.listingPictures !== 'boolean') {
    issues.push({ at: ['content', 'listingPictures'], kind: 'invalidValue' });
  }
  const positive = (
    key: 'listingPictureMaxMB' | 'listingSvgMaxKB' | 'listingPictureMaxMegapixels',
  ) => {
    const v = content[key];
    const ok = typeof v === 'number' && Number.isFinite(v) && v > 0;
    if (v !== undefined && !ok) issues.push({ at: ['content', key], kind: 'invalidValue' });
    return ok ? (v as number) : DEFAULT_SETTINGS.content[key];
  };
  const atOnce = content.listingPictureReadsAtOnce;
  const atOnceOk = typeof atOnce === 'number' && Number.isInteger(atOnce) && atOnce >= 1;
  if (atOnce !== undefined && !atOnceOk) {
    issues.push({ at: ['content', 'listingPictureReadsAtOnce'], kind: 'invalidValue' });
  }
  if (saving.bundle !== undefined && typeof saving.bundle !== 'boolean') {
    issues.push({ at: ['saving', 'bundle'], kind: 'invalidValue' });
  }
  let settings: UserSettings = {
    ...raw,
    views: { ...views, folder: readFolderView(views.folder, issues) },
    schema: SETTINGS_SCHEMA,
    revision:
      typeof raw.revision === 'number' && Number.isSafeInteger(raw.revision) && raw.revision >= 0
        ? raw.revision
        : 0,
    // Only an explicit false stills it.
    appearance: {
      ...appearance,
      mode,
      theme,
      animatedBackground: appearance.animatedBackground !== false,
    },
    network: {
      ...network,
      ...(typeof network.selected === 'string' ? { selected: network.selected } : {}),
      overrides: readOverrides(network.overrides, issues),
    },
    // Only an explicit true turns it on.
    // listingPictures: only an explicit false turns it off.
    content: {
      ...content,
      publisherLocations: content.publisherLocations === true,
      listingPictures: content.listingPictures !== false,
      listingPictureMaxMB: positive('listingPictureMaxMB'),
      listingSvgMaxKB: positive('listingSvgMaxKB'),
      listingPictureMaxMegapixels: positive('listingPictureMaxMegapixels'),
      listingPictureReadsAtOnce: atOnceOk
        ? (atOnce as number)
        : DEFAULT_SETTINGS.content.listingPictureReadsAtOnce,
    },
    // Only an explicit false turns it off. `bannerRows`, a hint an older client kept so its saves
    // banner could hold room at boot, is dropped, unsaid: the notifications float over the page
    // now and need none (2026-12-12). No choice of the person's; the next write leaves it out.
    saving: withoutBannerRows({ ...saving, bundle: saving.bundle !== false }),
  };
  {
    // Kept only as this client reads it (never the raw value an older or broken writer left).
    const { layout: _raw, ...rest } = settings;
    const layout = readLayout(raw.layout);
    settings = layout ? { ...rest, layout } : (rest as UserSettings);
  }
  if (raw.schema !== SETTINGS_SCHEMA) {
    if (typeof raw.schema === 'string' && raw.schema.startsWith('efs-settings/')) {
      return { status: 'NEWER', settings, schema: raw.schema };
    }
    return { status: 'INVALID', issues: [{ at: ['schema'], kind: 'malformed' }] };
  }
  return { status: 'OK', settings, issues };
}

export type ConfigRead =
  | {
      readonly status: 'OK';
      readonly config: OperatorConfig;
      readonly issues: readonly SettingsIssue[];
    }
  | { readonly status: 'ABSENT' }
  | { readonly status: 'INVALID'; readonly issues: readonly SettingsIssue[] };

const NETWORK_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** Validate the operator's public efs.config.json. */
export function readConfig(raw: unknown): ConfigRead {
  if (!isRecord(raw) || raw.schema !== CONFIG_SCHEMA || !Array.isArray(raw.networks)) {
    return { status: 'INVALID', issues: [{ at: [], kind: 'malformed' }] };
  }
  const issues: SettingsIssue[] = [];
  /**
   * Issues that refuse the whole config: a bad lensList or osMaintainer would otherwise be dropped
   * and quietly change whose entries a reader sees (one typo empties a shared place). PM 2026-12-09.
   */
  let refused = false;
  const networks: NetworkDefinition[] = [];
  const seen = new Set<string>();
  const heads = new Set<string>();
  for (const [index, item] of raw.networks.entries()) {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      !NETWORK_ID.test(item.id) ||
      seen.has(item.id) ||
      typeof item.label !== 'string' ||
      typeof item.chainId !== 'number' ||
      !Number.isSafeInteger(item.chainId) ||
      item.chainId <= 0 ||
      typeof item.core !== 'string' ||
      !/^0x[0-9a-fA-F]{40}$/.test(item.core) ||
      typeof item.deployment !== 'string' ||
      typeof item.release !== 'string'
    ) {
      issues.push({ at: ['networks', index], kind: 'malformed' });
      continue;
    }
    // A link names the network by its head: the short name, else the chain number. Each head
    // names one network, so a link never opens a chain other than the one it was copied from.
    const shortName = item.shortName;
    if (shortName !== undefined && (typeof shortName !== 'string' || !SHORT_NAME.test(shortName))) {
      issues.push({ at: ['networks', index, 'shortName'], kind: 'invalidValue' });
      continue;
    }
    const head = shortName ?? String(item.chainId);
    if (heads.has(head)) {
      issues.push({
        at: ['networks', index, 'shortName'],
        kind: shortName === undefined ? 'needsShortName' : 'headTaken',
        head,
      });
      continue;
    }
    heads.add(head);
    seen.add(item.id);
    networks.push({
      id: item.id,
      label: item.label.slice(0, MAX_LABEL_LENGTH),
      chainId: item.chainId,
      ...(shortName === undefined ? {} : { shortName }),
      core: item.core.toLowerCase(),
      deployment: item.deployment,
      release: item.release,
      rpcs: readEndpoints(item.rpcs, 'rpc', issues, ['networks', index, 'rpcs']),
      ipfsGateways:
        item.ipfsGateways === undefined
          ? defaultGateways('ipfs')
          : readEndpoints(item.ipfsGateways, 'gateway', issues, [
              'networks',
              index,
              'ipfsGateways',
            ]),
      arweaveGateways:
        item.arweaveGateways === undefined
          ? defaultGateways('arweave')
          : readEndpoints(item.arweaveGateways, 'gateway', issues, [
              'networks',
              index,
              'arweaveGateways',
            ]),
      swarmGateways:
        item.swarmGateways === undefined
          ? defaultGateways('swarm')
          : readEndpoints(item.swarmGateways, 'gateway', issues, [
              'networks',
              index,
              'swarmGateways',
            ]),
    });
    const rpcs = networks.at(-1)?.rpcs ?? [];
    const dev = readDevAccounts(item.devAccounts, rpcs, issues, ['networks', index]);
    if (dev)
      networks[networks.length - 1] = {
        ...(networks.at(-1) as NetworkDefinition),
        devAccounts: dev,
      };
    const testPoll = readDevTestPoll(item.devTestPoll, rpcs, issues, ['networks', index]);
    if (testPoll)
      networks[networks.length - 1] = {
        ...(networks.at(-1) as NetworkDefinition),
        devTestPoll: testPoll,
      };
    const page = readDevVersionsPage(item.devVersionsPage, rpcs, issues, ['networks', index]);
    if (page !== undefined)
      networks[networks.length - 1] = {
        ...(networks.at(-1) as NetworkDefinition),
        devVersionsPage: page,
      };
    if (item.testnet !== undefined) {
      if (item.testnet === true)
        networks[networks.length - 1] = {
          ...(networks.at(-1) as NetworkDefinition),
          testnet: true,
        };
      else if (item.testnet !== false)
        issues.push({ at: ['networks', index, 'testnet'], kind: 'invalidValue' });
    }
    if (item.finalityMinutes !== undefined) {
      const minutes = item.finalityMinutes;
      if (
        typeof minutes === 'number' &&
        Number.isInteger(minutes) &&
        minutes >= 2 &&
        minutes <= 240
      )
        networks[networks.length - 1] = {
          ...(networks.at(-1) as NetworkDefinition),
          finalityMinutes: minutes,
        };
      else issues.push({ at: ['networks', index, 'finalityMinutes'], kind: 'invalidValue' });
    }
    if (item.faucet !== undefined) {
      const faucet = readFaucet(item.faucet);
      // A faucet belongs to a test network only: real money has none.
      if (faucet && (networks.at(-1) as NetworkDefinition).testnet)
        networks[networks.length - 1] = {
          ...(networks.at(-1) as NetworkDefinition),
          faucet,
        };
      else issues.push({ at: ['networks', index, 'faucet'], kind: 'invalidValue' });
    }
    const currency = readNativeCurrency(item.nativeCurrency, issues, ['networks', index]);
    if (currency)
      networks[networks.length - 1] = {
        ...(networks.at(-1) as NetworkDefinition),
        nativeCurrency: currency,
      };
    const before = issues.length;
    const lensList = readLensList(item.lensList, issues, ['networks', index, 'lensList']);
    if (issues.length > before) refused = true;
    if (lensList)
      networks[networks.length - 1] = { ...(networks.at(-1) as NetworkDefinition), lensList };
    if (item.osMaintainer !== undefined) {
      const m = item.osMaintainer;
      if (typeof m === 'string' && ADDRESS_TEXT.test(m))
        networks[networks.length - 1] = {
          ...(networks.at(-1) as NetworkDefinition),
          osMaintainer: m.toLowerCase(),
        };
      else {
        issues.push({ at: ['networks', index, 'osMaintainer'], kind: 'invalidValue' });
        refused = true;
      }
    }
  }
  if (refused) return { status: 'INVALID', issues };
  const defaultNetwork =
    typeof raw.defaultNetwork === 'string' && seen.has(raw.defaultNetwork)
      ? raw.defaultNetwork
      : undefined;
  const delivery = readDelivery(raw.delivery, issues);
  const home = readHome(raw.home, networks, issues);
  const countNetworks = readCountNetworks(raw.countNetworks, seen, issues);
  return {
    status: 'OK',
    config: {
      schema: CONFIG_SCHEMA,
      networks,
      ...(countNetworks.length > 0 ? { countNetworks } : {}),
      ...(defaultNetwork ? { defaultNetwork } : {}),
      ...(delivery ? { delivery } : {}),
      ...(home ? { home } : {}),
    },
    issues,
  };
}

/**
 * The operator's count networks. Each id is unique among every network's (the person's RPC list
 * for it is kept by id), and each chain is listed once. A bad entry is said and left out; the
 * rest of the config stands.
 */
function readCountNetworks(
  raw: unknown,
  ids: Set<string>,
  issues: SettingsIssue[],
): CountNetwork[] {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    issues.push({ at: ['countNetworks'], kind: 'malformed' });
    return [];
  }
  const out: CountNetwork[] = [];
  const chains = new Set<number>();
  for (const [index, item] of raw.entries()) {
    const at = ['countNetworks', index];
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      !NETWORK_ID.test(item.id) ||
      ids.has(item.id) ||
      typeof item.label !== 'string' ||
      item.label.trim() === '' ||
      typeof item.chainId !== 'number' ||
      !Number.isSafeInteger(item.chainId) ||
      item.chainId <= 0 ||
      chains.has(item.chainId) ||
      (item.testnet !== undefined && typeof item.testnet !== 'boolean')
    ) {
      issues.push({ at, kind: 'malformed' });
      continue;
    }
    ids.add(item.id);
    chains.add(item.chainId);
    const currency = readNativeCurrency(item.nativeCurrency, issues, at);
    const rpcs = readEndpoints(item.rpcs, 'rpc', issues, [...at, 'rpcs']);
    const devTestPoll = readDevTestPoll(item.devTestPoll, rpcs, issues, at);
    out.push({
      id: item.id,
      label: item.label.trim().slice(0, MAX_LABEL_LENGTH),
      chainId: item.chainId,
      rpcs,
      ...(currency ? { nativeCurrency: currency } : {}),
      ...(item.testnet === true ? { testnet: true as const } : {}),
      ...(devTestPoll ? { devTestPoll } : {}),
    });
  }
  return out;
}

/**
 * The count networks with the person's RPC lists in effect (Settings), leaving out the chain the
 * site reads files on now (`filesChain`): the SDK reads a poll counted there itself.
 */
export function effectiveCountNetworks(
  config: OperatorConfig,
  settings: UserSettings,
  filesChain?: number,
): EffectiveCountNetwork[] {
  return (config.countNetworks ?? [])
    .filter((n) => n.chainId !== filesChain)
    .map((definition) => {
      const list = settings.network.overrides[definition.id]?.rpcs ?? definition.rpcs;
      return { definition, rpcs: list.filter((e) => e.enabled), listed: list.length };
    });
}

/**
 * The count networks on this computer (every RPC in effect local): where the dev wallet may also
 * switch, for a local rehearsal of a poll counted on another chain. Each by its first RPC on.
 */
export function localCountChains(
  counts: readonly EffectiveCountNetwork[],
): { readonly chainId: number; readonly rpcUrl: string }[] {
  return counts.flatMap((n) => {
    const first = n.rpcs[0];
    return first && allLocal(n.rpcs) ? [{ chainId: n.definition.chainId, rpcUrl: first.url }] : [];
  });
}

export interface EffectiveNetwork {
  readonly definition: NetworkDefinition;
  readonly rpcs: readonly Endpoint[];
  readonly ipfsGateways: readonly Endpoint[];
  readonly arweaveGateways: readonly Endpoint[];
  readonly swarmGateways: readonly Endpoint[];
  /** The person's Swarm upload node, when they set one (Settings → Swarm uploads). */
  readonly swarmUpload?: SwarmUploadSetting;
  /**
   * The person's own view (principal ids, first wins), when they chose one in the lens editor: it
   * replaces this site's default view (`definition.lensList` and the deployment's own) for them.
   */
  readonly myLens?: readonly string[];
  /** Which lists the user replaced, so the UI can offer "reset to defaults". */
  readonly customized: { readonly rpcs: boolean; readonly gateways: boolean };
}

/** A network's head in links: its short name, else its chain number. */
export function headOf(network: NetworkDefinition): string {
  return network.shortName ?? String(network.chainId);
}

/**
 * The network a link's head names: the one with that head, else, for a chain number, the one
 * network on that chain (a network with a short name is still reachable by its number). Two
 * networks on one chain make the number ambiguous: none.
 */
export function networkByHead(
  networks: readonly NetworkDefinition[],
  head: string,
): NetworkDefinition | undefined {
  const exact = networks.find((n) => headOf(n) === head);
  if (exact || !/^[0-9]+$/.test(head)) return exact;
  const onChain = networks.filter((n) => String(n.chainId) === head);
  return onChain.length === 1 ? onChain[0] : undefined;
}

/** A resolved network as a link's realm: its head, and whether it is the reader's default. */
export function realmOf(
  config: OperatorConfig,
  settings: UserSettings,
  network: NetworkDefinition,
): RealmRef {
  return { head: headOf(network), isDefault: defaultNetwork(config, settings)?.id === network.id };
}

/** The network used when no link names one: the user's default, else the site's. */
export function defaultNetwork(
  config: OperatorConfig,
  settings: UserSettings,
): NetworkDefinition | undefined {
  const wanted = settings.network.selected ?? config.defaultNetwork ?? config.networks[0]?.id;
  return config.networks.find((n) => n.id === wanted) ?? config.networks[0];
}

/**
 * Combine one of the operator's networks (by default, the default network) with the user's
 * endpoint overrides for it.
 */
export function effectiveNetwork(
  config: OperatorConfig,
  settings: UserSettings,
  chosen: NetworkDefinition | undefined = defaultNetwork(config, settings),
): EffectiveNetwork | undefined {
  const definition = chosen;
  if (!definition) return undefined;
  const overrides = settings.network.overrides[definition.id] ?? {};
  const enabled = (list: readonly Endpoint[]) => list.filter((e) => e.enabled);
  return {
    definition,
    rpcs: enabled(overrides.rpcs ?? definition.rpcs),
    ipfsGateways: enabled(overrides.ipfsGateways ?? definition.ipfsGateways),
    arweaveGateways: enabled(overrides.arweaveGateways ?? definition.arweaveGateways),
    swarmGateways: enabled(overrides.swarmGateways ?? definition.swarmGateways),
    ...(overrides.swarmUpload ? { swarmUpload: overrides.swarmUpload } : {}),
    ...(overrides.lens ? { myLens: overrides.lens } : {}),
    customized: {
      rpcs: overrides.rpcs !== undefined,
      gateways:
        overrides.ipfsGateways !== undefined ||
        overrides.arweaveGateways !== undefined ||
        overrides.swarmGateways !== undefined,
    },
  };
}
