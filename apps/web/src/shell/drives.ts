// The site's networks as drives: each configured network is a top-level place with its own
// root, named by its label (efs.config.json). One is open at a time, the network in view;
// another opens by going to its root's route (its head, as links write it). Plain data, no I/O.

import { formatRealmRoute } from '../boot/route.ts';
import {
  type ConfigRead,
  type EffectiveNetwork,
  effectiveNetwork,
  realmOf,
  type UserSettings,
} from '../platform/settings/model.ts';
import type { NetworkState } from './network-state.ts';

export interface Drive {
  /** The network's id in efs.config.json. */
  readonly id: string;
  /** Its label: the drive's name, and its root's. */
  readonly label: string;
  /** The route that opens its root, as the address bar writes it (no head on the default). */
  readonly route: string;
  /** The network in view: the drive that is open. */
  readonly inView: boolean;
}

/** A drive with the person's endpoint lists in effect for it (Settings). */
export interface DriveNetwork {
  readonly drive: Drive;
  readonly network: EffectiveNetwork;
}

/** The site's drives, in efs.config.json's order. None while the config is missing or invalid. */
export function drivesOf(
  config: ConfigRead,
  settings: UserSettings,
  inView: NetworkState,
): readonly DriveNetwork[] {
  if (config.status !== 'OK') return [];
  const open = 'network' in inView ? inView.network.definition.id : undefined;
  return config.config.networks.flatMap((definition) => {
    const network = effectiveNetwork(config.config, settings, definition);
    if (!network) return [];
    const realm = realmOf(config.config, settings, definition);
    return [
      {
        drive: {
          id: definition.id,
          label: definition.label,
          route: formatRealmRoute(realm, ''),
          inView: definition.id === open,
        },
        network,
      },
    ];
  });
}

/** Drives compared field by field: a settings change that moves none of them changes nothing. */
export function sameDrives(a: readonly Drive[], b: readonly Drive[]): boolean {
  return (
    a.length === b.length &&
    a.every((d, i) => {
      const o = b[i];
      return o?.id === d.id && o.label === d.label && o.route === d.route && o.inView === d.inView;
    })
  );
}

/** Open saves on one drive, counted from this browser's save journal. */
export interface DriveSaves {
  readonly drive: string;
  readonly open: number;
}

/** One "N open on <chain>" line of the saves banner, linking to that drive. */
export interface ElsewhereLine {
  readonly id: string;
  readonly label: string;
  readonly route: string;
  readonly open: number;
}

/**
 * The saves banner's lines for drives other than the one in view (PM ruling: the drive in view
 * keeps its full list; another drive's open saves are one line each, "N open on <chain>",
 * linking to it). In the drives' order; a drive with none, or no longer configured, says nothing.
 */
export function elsewhereLines(
  counts: readonly DriveSaves[],
  drives: readonly Drive[],
): ElsewhereLine[] {
  return drives.flatMap((d) => {
    if (d.inView) return [];
    const open = counts
      .filter((c) => c.drive === d.id)
      .reduce((sum, c) => sum + Math.max(0, c.open), 0);
    return open > 0 ? [{ id: d.id, label: d.label, route: d.route, open }] : [];
  });
}
