// The reader session: the one place the client creates an SDK instance. Loaded lazily (never in
// the startup set: the SDK carries viem/ox internals), only when a usable network is configured.
//
// The client's job here is configuration, not protocol: it fetches the operator's deployment
// document and hands the SDK the user's ordered endpoints. Everything about what is on chain
// (pinning, reads, verification) is the SDK's.

import { createEfs, type Efs, EfsFault, type FetchLike, keyPrincipal } from '@efs/sdk';
import {
  CARRIER_SCHEME,
  CARRIERS,
  GATEWAY_TIMEOUT_MS,
  gatewaysOf,
} from '../platform/settings/carriers.ts';
import { type EffectiveNetwork, type Endpoint, lensCap } from '../platform/settings/model.ts';

/**
 * The deployment document with the site's lens list read first in its default Lens (the SDK's
 * `efs.lens.default`, which every place read falls back to): the list's addresses, then the
 * document's own principals. The SDK turns each address into its principal (keyPrincipal) and keeps
 * each once. A document that isn't an object is handed on as it is, for the SDK to refuse.
 */
export function withLensList(
  deployment: unknown,
  list: readonly string[] | undefined,
  mine?: readonly string[],
): unknown {
  if (typeof deployment !== 'object' || deployment === null) return deployment;
  const doc = deployment as Record<string, unknown>;
  // The person's own view (the lens editor) replaces the site's whole default, the deployment's own
  // principals included: their list is exactly whose view they read (docs/design/lens-editor.md).
  // An empty one would mean everyone, which no Lens can say: the SDK refuses an empty Lens, so the
  // site's view stays (shell/lens-state.ts ownList).
  if (mine && mine.length > 0) return { ...doc, defaultLensPrincipals: [...mine] };
  if (!list?.length) return deployment;
  const own = Array.isArray(doc.defaultLensPrincipals) ? doc.defaultLensPrincipals : [];
  return {
    ...doc,
    defaultLensPrincipals: [...list.map((a) => keyPrincipal(a as `0x${string}`)), ...own],
  };
}

/**
 * This site's view as principal ids, without the person's own list: the site's lens list, then the
 * deployment's own default Lens, each once (lowercase), as the SDK would read it. What the lens
 * editor offers as "Reset to this site's view".
 */
export function siteLensOf(deployment: unknown, list: readonly string[] | undefined): string[] {
  const doc = withLensList(deployment, list) as { defaultLensPrincipals?: unknown } | null;
  const raw = Array.isArray(doc?.defaultLensPrincipals) ? doc.defaultLensPrincipals : [];
  return [
    ...new Set(raw.filter((p): p is string => typeof p === 'string').map((p) => p.toLowerCase())),
  ];
}

/** Deployment documents are small JSON; anything larger is refused unread. */
const MAX_DEPLOYMENT_BYTES = 512 * 1024;

/**
 * Byte locations the SDK may fetch: through the user's own gateways (each carrier's: ipfs, ar,
 * bzz; carriers.ts), through the user's own RPC endpoints (web3: contract storage read over the
 * same RPCs as every other read, so no new party sees the reader), and inline data. A
 * publisher-chosen https:// location would reveal the reader's IP to that host, so it is fetched
 * only after the person allows it (once, per origin, or always in Settings).
 */
export const ALLOWED_LOCATION_SCHEMES: readonly string[] = [
  ...CARRIERS.map((c) => CARRIER_SCHEME[c]),
  'data',
  'web3',
];

/** A stored own list past what a view holds: the list as stored, and the limits it is past. */
export interface MyLensTooLong {
  readonly list: readonly string[];
  readonly cap: number;
  readonly max: number;
}

export type ReaderOpen =
  | {
      readonly status: 'READY';
      readonly efs: Efs;
      /** This site's view without the person's own list (siteLensOf): the editor's Reset. */
      readonly siteLens?: readonly string[];
      /**
       * The person's own list is longer than a view holds (`cap`: the reader's `max` less you and
       * the owner), so it isn't read: the session reads this site's view, and the lens editor
       * shows the list as stored to shorten. Never a view the reader would refuse (LIMIT).
       */
      readonly myLensTooLong?: MyLensTooLong;
    }
  /** The deployment document could not be fetched (offline, 404, too large, not JSON). */
  | { readonly status: 'DEPLOYMENT_UNAVAILABLE' }
  /** The SDK rejected the document (not efs-deployment/1, or inconsistent). */
  | { readonly status: 'DEPLOYMENT_INVALID' }
  /**
   * The site's lens list (efs.config.json) and the deployment's default Lens together are more
   * principals than a Lens holds: the config's fault, said as such, never as a broken deployment.
   */
  | { readonly status: 'LENS_LIST_TOO_LONG'; readonly listed: number }
  /** The document is for a different chain or ledger than the network it is configured as. */
  | {
      readonly status: 'DEPLOYMENT_MISMATCH';
      readonly field: 'chainId' | 'core';
      readonly expected: string;
      readonly actual: string;
    };

const origins = (list: readonly Endpoint[]): string[] => list.map((e) => new URL(e.url).origin);

async function loadDeployment(
  url: URL,
  signal: AbortSignal,
  fetchImpl: typeof fetch,
): Promise<unknown> {
  try {
    const response = await fetchImpl(url, {
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-cache',
      signal,
    });
    if (!response.ok) return undefined;
    const text = await response.text();
    if (text.length > MAX_DEPLOYMENT_BYTES) return undefined;
    return JSON.parse(text) as unknown;
  } catch (error) {
    if (signal.aborted) throw error;
    return undefined;
  }
}

/**
 * Creates the SDK instance for one effective network. No chain I/O happens here; `efs.pin()`
 * is the caller's next step. Gateway lists are always passed explicitly, so the SDK never falls
 * back to defaults the user can't see.
 */
export interface ReaderOptions {
  /** Also fetch from publishers' own https:// locations (the person opted in, in Settings). */
  readonly publisherLocations?: boolean;
  /**
   * Wraps the fetch the SDK uses for content, given the gateway origins in effect: the reader
   * session's activity record (shell/gateway-activity.ts), standing in for an SDK progress event.
   */
  readonly watchGateways?: (fetchImpl: FetchLike, origins: ReadonlySet<string>) => FetchLike;
}

export async function openReader(
  network: EffectiveNetwork,
  base: string,
  signal: AbortSignal,
  fetchImpl: typeof fetch = fetch,
  { publisherLocations = false, watchGateways }: ReaderOptions = {},
): Promise<ReaderOpen> {
  // The deployment document ships with the site, like efs.config.json. A cross-origin URL would
  // be a request to a host the user can't see in Settings, so it is refused unread.
  const url = new URL(network.definition.deployment, base);
  if (url.origin !== new URL(base).origin) return { status: 'DEPLOYMENT_UNAVAILABLE' };
  const deployment = await loadDeployment(url, signal, fetchImpl);
  if (deployment === undefined) return { status: 'DEPLOYMENT_UNAVAILABLE' };
  const gatewayOrigins = new Set(CARRIERS.flatMap((c) => origins(gatewaysOf(network, c))));
  // One SDK instance for a view: the person's own list (`mine`), or this site's (undefined).
  const create = (mine: readonly string[] | undefined): Efs =>
    createEfs({
      ...(watchGateways
        ? {
            fetch: watchGateways(
              (input, init) => fetch(input, init as RequestInit),
              gatewayOrigins,
            ),
          }
        : {}),
      rpcs: network.rpcs.map((e) => (e.label ? { url: e.url, label: e.label } : { url: e.url })),
      deployment: withLensList(deployment, network.definition.lensList, mine),
      gateways: {
        // Each carrier's list, under the SDK's own key for it (the same names: carriers.ts). A
        // gateway the person names is trusted app config: the SDK never widens what a record's
        // own locations may name because of it (no private hosts, no plain http).
        ipfs: origins(gatewaysOf(network, 'ipfs')),
        arweave: origins(gatewaysOf(network, 'arweave')),
        swarm: origins(gatewaysOf(network, 'swarm')),
        allowSchemes: publisherLocations
          ? [...ALLOWED_LOCATION_SCHEMES, 'https']
          : [...ALLOWED_LOCATION_SCHEMES],
        timeoutMs: GATEWAY_TIMEOUT_MS,
      },
    });
  const mine = network.myLens?.length ? network.myLens : undefined;
  let efs: Efs;
  let myLensTooLong: MyLensTooLong | undefined;
  try {
    try {
      efs = create(mine);
    } catch (error) {
      // Past the reader's own limit: the person's list, read as this site's view instead.
      if (!(mine && error instanceof EfsFault && error.code === 'LIMIT')) throw error;
      efs = create(undefined);
      const max = efs.deployment.limits.maxLensPrincipals;
      myLensTooLong = { list: mine, cap: lensCap(max), max };
    }
    // Within the reader's limit but past a view's (you and the owner come first at every place):
    // every place read would be refused, so this site's view is read until it's shortened.
    if (mine && !myLensTooLong) {
      const max = efs.deployment.limits.maxLensPrincipals;
      if (mine.length > lensCap(max)) {
        efs = create(undefined);
        myLensTooLong = { list: mine, cap: lensCap(max), max };
      }
    }
  } catch (error) {
    if (error instanceof EfsFault && error.code === 'MISUSE')
      return { status: 'DEPLOYMENT_INVALID' };
    // LIMIT here is the site's own view: its lens list and the deployment's default together.
    const listed = network.definition.lensList?.length || 0;
    if (error instanceof EfsFault && error.code === 'LIMIT' && listed > 0)
      return { status: 'LENS_LIST_TOO_LONG', listed };
    throw error;
  }
  const { chainId, core } = network.definition;
  if (efs.deployment.chainId !== chainId) {
    return {
      status: 'DEPLOYMENT_MISMATCH',
      field: 'chainId',
      expected: String(chainId),
      actual: String(efs.deployment.chainId),
    };
  }
  if (efs.deployment.ledger.toLowerCase() !== core) {
    return {
      status: 'DEPLOYMENT_MISMATCH',
      field: 'core',
      expected: core,
      actual: efs.deployment.ledger.toLowerCase(),
    };
  }
  return {
    status: 'READY',
    efs,
    siteLens: siteLensOf(deployment, network.definition.lensList),
    ...(myLensTooLong ? { myLensTooLong } : {}),
  };
}
