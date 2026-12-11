// What the shell knows about the network before any EFS read: which network is selected and
// which endpoints it will use. The deployment pin (is this really the expected EFS deployment?)
// arrives with the SDK; until then nothing here claims the network is verified.

import type { OsRoute } from '../boot/route.ts';
import {
  type ConfigRead,
  defaultNetwork,
  type EffectiveNetwork,
  EMPTY_CONFIG,
  effectiveNetwork,
  endpointLabel,
  networkByHead,
  type SettingsIssue,
  type UserSettings,
} from '../platform/settings/model.ts';

export type NetworkState =
  /** The host shipped no efs.config.json and the user has added no network. */
  | { readonly status: 'NONE' }
  /** The host's efs.config.json exists but is unusable; shown, never silently ignored. */
  | { readonly status: 'CONFIG_INVALID'; readonly issues: readonly SettingsIssue[] }
  /**
   * A link names a chain this site doesn't set up: `named` is how the link named it (a head, an
   * old network id or full realm). Never silently swapped for another.
   */
  | { readonly status: 'UNKNOWN_REALM'; readonly named: string }
  /** A network is selected but every endpoint is disabled or removed. */
  | { readonly status: 'NO_ENDPOINTS'; readonly network: EffectiveNetwork }
  | {
      readonly status: 'CONFIGURED';
      readonly network: EffectiveNetwork;
      /** Label or origin of the first endpoint: what the header shows. Never a full URL. */
      readonly endpointLabel: string;
    };

/**
 * The network's name as the header's network chip says it (network-indicator.ts): the one source
 * for every other line that names the network ("recorded on {network}"), so the two never differ.
 * Undefined when no network is set up.
 */
export function networkName(state: NetworkState): string | undefined {
  return 'network' in state ? state.network.definition.label : undefined;
}

/**
 * The network for the current view: the one the route's link names, or the default network when
 * it names none (a head-less link, or an app's own route).
 */
export function networkState(
  config: ConfigRead,
  settings: UserSettings,
  route?: OsRoute,
): NetworkState {
  if (config.status === 'INVALID') return { status: 'CONFIG_INVALID', issues: config.issues };
  const operator = config.status === 'OK' ? config.config : EMPTY_CONFIG;
  let chosen = defaultNetwork(operator, settings);
  if (route?.kind === 'realm' && route.head !== undefined) {
    chosen = networkByHead(operator.networks, route.head);
    if (!chosen) return { status: 'UNKNOWN_REALM', named: route.head };
  }
  const network = effectiveNetwork(operator, settings, chosen);
  if (!network) return { status: 'NONE' };
  const first = network.rpcs[0];
  if (!first) return { status: 'NO_ENDPOINTS', network };
  return { status: 'CONFIGURED', network, endpointLabel: endpointLabel(first) };
}
