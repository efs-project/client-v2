// The carriers a file's bytes can live on besides the chain and the web: IPFS, Arweave and Swarm.
// Each is handled the same way (PM, 2026-12-01: "a new carrier needs no client rewrite"): an
// address scheme (the SDK's locator scheme), a gateway list per network in Settings (the defaults
// below unless the operator names its own), and those defaults offered again when a file on it has
// none on (public-gateways.ts). A new carrier is a row here,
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
 * The public read gateways a network uses for a carrier its operator's config names no list for
 * (James, 2026-12-08: set up and used automatically; this supersedes D14, for reads only). Tried
 * in this order. Each sees the reader's IP address and which file is read: Settings says so, and
 * lists them by name to change, remove or reset. Every byte is still checked against the file's
 * fingerprint, so a gateway can withhold a file but never change it. Uploads are untouched: never
 * silent (D13). Who runs each, and what was checked when: docs/design/reads.md, Default gateways.
 */
export const DEFAULT_GATEWAYS: Readonly<
  Record<
    Carrier,
    readonly {
      readonly url: string;
      readonly label: string;
      /**
       * Refuses every HTML file on its free gateway (403), whoever pins it: Pinata, checked
       * 2026-12-08 (ERR_ID 00023). For a web page the Preview says so in those words.
       */
      readonly refusesHtml?: true;
    }[]
  >
> = {
  ipfs: [
    { url: 'https://ipfs.filebase.io/', label: 'Filebase' },
    { url: 'https://gateway.pinata.cloud/', label: 'Pinata', refusesHtml: true },
  ],
  arweave: [
    { url: 'https://arweave.net/', label: 'arweave.net' },
    { url: 'https://ardrive.net/', label: 'ArDrive' },
  ],
  swarm: [
    { url: 'https://api.gateway.ethswarm.org/', label: 'Swarm Foundation' },
    { url: 'https://bzz.limo/', label: 'bzz.limo' },
  ],
};

/**
 * How long one gateway may take to answer (and then between chunks) before the next is tried. A
 * cold Filebase fetch can take ~50 s; after 15 s the read moves on, and "Try again" usually finds
 * it cached by then (docs/design/reads.md, Default gateways).
 */
export const GATEWAY_TIMEOUT_MS = 15_000;

/** `carrier`'s default gateways as a network's list: each on. */
export const defaultGateways = (carrier: Carrier): Endpoint[] =>
  DEFAULT_GATEWAYS[carrier].map((g) => ({ url: g.url, label: g.label, enabled: true }));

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
