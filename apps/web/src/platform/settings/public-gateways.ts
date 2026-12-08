// The default public gateways (carriers.ts), offered again when a file stored on IPFS, Arweave or
// Swarm is opened and the person has none of that carrier on: they turned the defaults off or
// removed them, or the operator gave none. Choosing them saves them into the selected network's own
// list, the same setting Settings shows and edits, so it is visible and reversible there. Since
// 2026-12-08 the client uses them by default (James; supersedes D14 for reads): this offer only
// brings them back, never adds another list.
//
// They are third parties: each sees the reader's IP address and which file is read. The offer
// names them and says so.

import { type Carrier, DEFAULT_GATEWAYS, GATEWAY_LIST } from './carriers.ts';
import type { Endpoint, NetworkDefinition, UserSettings } from './model.ts';

/** A carrier whose public gateways can be offered (all of them: carriers.ts). */
export type GatewayKind = Carrier;

export const PUBLIC_GATEWAYS: Readonly<Record<GatewayKind, readonly string[]>> = {
  ipfs: DEFAULT_GATEWAYS.ipfs.map((g) => g.url),
  arweave: DEFAULT_GATEWAYS.arweave.map((g) => g.url),
  swarm: DEFAULT_GATEWAYS.swarm.map((g) => g.url),
};

/** The public gateways by name, for the offer's words ("Filebase and Pinata"). */
export const publicGatewayNames = (kind: GatewayKind): readonly string[] =>
  DEFAULT_GATEWAYS[kind].map((g) => g.label);

/**
 * `settings` with the public gateways of `kind` added to `network`'s list, after the ones it has
 * (`current`, the list in effect), each enabled. One already there (by origin) is turned on, not
 * added again.
 */
export function withPublicGateways(
  settings: UserSettings,
  network: NetworkDefinition,
  current: readonly Endpoint[],
  kind: GatewayKind,
): UserSettings {
  const origin = (url: string) => new URL(url).origin;
  const wanted = new Set(PUBLIC_GATEWAYS[kind].map(origin));
  const kept = current.map((e) => (wanted.has(origin(e.url)) ? { ...e, enabled: true } : e));
  const have = new Set(kept.map((e) => origin(e.url)));
  const added = DEFAULT_GATEWAYS[kind]
    .filter((g) => !have.has(origin(g.url)))
    .map((g) => ({ url: g.url, label: g.label, enabled: true }));
  const overrides = settings.network.overrides[network.id] ?? {};
  return {
    ...settings,
    network: {
      ...settings.network,
      overrides: {
        ...settings.network.overrides,
        [network.id]: { ...overrides, [GATEWAY_LIST[kind]]: [...kept, ...added] },
      },
    },
  };
}

/**
 * `settings` with one gateway the person chose (`url`) added to `network`'s list of `kind`, after
 * the ones it has, and on (one already there by origin is turned on, not added again): for
 * "Add {host} to your Swarm gateways" after an upload, pressed, never by itself. Kept at the
 * granularity the reader uses (session/reader.ts hands the SDK origins), so a path is never stored
 * that no read is built from, and an origin the person turned off is never added again beside it.
 */
export function withGateway(
  settings: UserSettings,
  network: NetworkDefinition,
  current: readonly Endpoint[],
  kind: GatewayKind,
  url: string,
): UserSettings {
  const origin = new URL(url).origin;
  const has = current.some((e) => new URL(e.url).origin === origin);
  const list = has
    ? current.map((e) => (new URL(e.url).origin === origin ? { ...e, enabled: true } : e))
    : [...current, { url: `${origin}/`, enabled: true }];
  const overrides = settings.network.overrides[network.id] ?? {};
  return {
    ...settings,
    network: {
      ...settings.network,
      overrides: {
        ...settings.network.overrides,
        [network.id]: { ...overrides, [GATEWAY_LIST[kind]]: list },
      },
    },
  };
}

/** `network`'s list of `kind` as stored: the person's own, else the site's (each kept, on or off). */
export function storedGateways(
  settings: UserSettings,
  network: NetworkDefinition,
  kind: GatewayKind,
): readonly Endpoint[] {
  return (
    settings.network.overrides[network.id]?.[GATEWAY_LIST[kind]] ?? network[GATEWAY_LIST[kind]]
  );
}

/** Whether `list` has a gateway that is on. */
export const hasGateway = (list: readonly Endpoint[]): boolean => list.some((e) => e.enabled);
