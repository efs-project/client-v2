// The carriers a file's bytes can live on besides the chain and the web: IPFS, Arweave and Swarm.
// Each is handled the same way (PM, 2026-12-01: "a new carrier needs no client rewrite"): an
// address scheme (the SDK's locator scheme), a gateway list per network in Settings, and public
// gateways offered when a file on it has none (public-gateways.ts). A new carrier is a row here,
// its settings list in model.ts, and its words (every table keyed by Carrier fails to compile until
// it has them). Startup code: no SDK, no UI.

import type { Endpoint } from './model.ts';

export const CARRIERS = ['ipfs', 'arweave', 'swarm'] as const;
export type Carrier = (typeof CARRIERS)[number];

/** The address scheme of a file's location on each carrier (`ipfs://`, `ar://`, `bzz://`). */
export const CARRIER_SCHEME: Readonly<Record<Carrier, string>> = {
  ipfs: 'ipfs',
  arweave: 'ar',
  swarm: 'bzz',
};

/** Each carrier's gateway list in a network's settings (operator config, overrides, in effect). */
export const GATEWAY_LIST = {
  ipfs: 'ipfsGateways',
  arweave: 'arweaveGateways',
  swarm: 'swarmGateways',
} as const satisfies Readonly<Record<Carrier, string>>;

export type GatewayLists = {
  readonly [C in Carrier as (typeof GATEWAY_LIST)[C]]: readonly Endpoint[];
};

/**
 * The Swarm Foundation's free upload service: named in Settings → Swarm uploads and offered by
 * name in the upload dialog, used only when chosen there (a trial: it decides how long to keep a
 * file), never saved as the person's upload node (PM, 2026-12-01).
 */
export const FOUNDATION_UPLOAD = 'https://api.gateway.ethswarm.org';
export const FOUNDATION_UPLOAD_HOST = 'api.gateway.ethswarm.org';

/** The carrier a location's scheme names, if it's one of them. */
export const carrierOf = (scheme: string): Carrier | undefined =>
  CARRIERS.find((c) => CARRIER_SCHEME[c] === scheme);

/** A network's gateway list for `carrier`. */
export const gatewaysOf = (network: GatewayLists, carrier: Carrier): readonly Endpoint[] =>
  network[GATEWAY_LIST[carrier]];
