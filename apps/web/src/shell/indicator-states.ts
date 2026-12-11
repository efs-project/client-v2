// Everything the header's network indicator can say, by name (network-indicator.ts). No imports
// but types, so the header's e2e test can read the list at run time.

import type { MessageId } from '../ui/i18n.ts';

/**
 * Each is drawn in the same box (app.css: the words after the network's name always take 20ch,
 * the spinner the icon's width), so the header's buttons never move as one replaces another.
 * The `live` ones follow the reader and replace each other while a page is open, starting at
 * `connecting` on the first paint; the others follow the site's configuration, which a page has
 * from its first paint. A view can say only these (`IndicatorView.message`), and
 * tests/e2e/header-stable.spec.ts drives every one by name, so a new one can't go untested.
 */
export const INDICATOR_STATES = {
  connecting: { message: 'network.indicator.connecting', live: true },
  verified: { message: 'network.indicator.verified', live: true },
  noDeployment: { message: 'network.indicator.noDeployment', live: true },
  mismatch: { message: 'network.indicator.mismatch', live: true },
  unreachable: { message: 'network.indicator.unreachable', live: true },
  deploymentProblem: { message: 'network.indicator.deploymentProblem', live: true },
  loadFailed: { message: 'network.indicator.loadFailed', live: true },
  none: { message: 'network.indicator.none', live: false },
  unknownRealm: { message: 'network.indicator.unknownRealm', live: false },
  configInvalid: { message: 'network.indicator.configInvalid', live: false },
  noEndpoints: { message: 'network.indicator.noEndpoints', live: false },
} as const satisfies Record<string, { readonly message: MessageId; readonly live: boolean }>;

export type IndicatorState = keyof typeof INDICATOR_STATES;

/** The messages the indicator may show: exactly those of {@link INDICATOR_STATES}. */
export type IndicatorMessage = (typeof INDICATOR_STATES)[IndicatorState]['message'];
