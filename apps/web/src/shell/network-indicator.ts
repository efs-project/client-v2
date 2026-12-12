// Always shows which network and endpoint the client uses ("a default endpoint is named input,
// never invisible authority"), and whether the deployment pin verified it. Clicking opens the
// network settings, where the details are.

import { EfsElement, html, nothing } from '../ui/element.ts';
import type { Translator } from '../ui/i18n.ts';
import { appIcon } from '../ui/icons.ts';
import type { AppIcon } from '../ui/wa/icon-ids.ts';
import type { IndicatorMessage } from './indicator-states.ts';
import { type NetworkState, networkName } from './network-state.ts';
import type { ReaderState } from './reader-state.ts';

export const OPEN_SETTINGS_EVENT = 'efs-open-settings';

export function openSettings(from: Element, section: 'appearance' | 'network' | 'data'): void {
  from.dispatchEvent(
    new CustomEvent(OPEN_SETTINGS_EVENT, { bubbles: true, composed: true, detail: { section } }),
  );
}

type Variant = 'neutral' | 'success' | 'warning' | 'danger';

export interface IndicatorView {
  readonly variant: Variant;
  readonly icon: AppIcon;
  /** One of INDICATOR_STATES' messages (indicator-states.ts), each drawn in the same box. */
  readonly message: IndicatorMessage;
  readonly values: Readonly<Record<string, string>>;
  /** True while the session is still opening or pinning. */
  readonly busy?: boolean;
  /** The operator marks this network a public test network: the header says so beside its name. */
  readonly testnet?: true;
}

/**
 * The block at which the pin found no code at the deployment document's LedgerReads (sdk-v2
 * ec8f7e7: MISMATCH, a `code: LedgerReads` row `absent`, at `basis.blockNumber`): nothing is
 * deployed at this address on this network, at least not yet. Any other MISMATCH is a wrong
 * deployment document, and undefined here.
 */
export function noDeploymentAt(reader: ReaderState): bigint | undefined {
  if (reader.status !== 'PINNED' || reader.pin.status !== 'MISMATCH') return undefined;
  // Only when absence is all the pin found: a contract with other code here (or any other row) is a wrong deployment,
  // and the louder mismatch must not be softened into "no deployment".
  const rows = reader.pin.mismatches;
  const absentOnly = rows.every((m) => m.what.startsWith('code: ') && m.actual === 'absent');
  return absentOnly && rows.some((m) => m.what === 'code: LedgerReads')
    ? reader.pin.basis.blockNumber
    : undefined;
}

/** What the header says, from the configured network and the reader session. Pure, so tested. */
export function indicatorView(network: NetworkState, reader: ReaderState): IndicatorView {
  const view = statusView(network, reader);
  return 'network' in network && network.network.definition.testnet
    ? { ...view, testnet: true }
    : view;
}

function statusView(network: NetworkState, reader: ReaderState): IndicatorView {
  if (network.status === 'NONE') {
    return {
      variant: 'warning',
      icon: 'triangle-exclamation',
      message: 'network.indicator.none',
      values: {},
    };
  }
  if (network.status === 'UNKNOWN_REALM') {
    return {
      variant: 'danger',
      icon: 'circle-exclamation',
      message: 'network.indicator.unknownRealm',
      values: {},
    };
  }
  if (network.status === 'CONFIG_INVALID') {
    return {
      variant: 'danger',
      icon: 'circle-exclamation',
      message: 'network.indicator.configInvalid',
      values: {},
    };
  }
  const name = { network: networkName(network) ?? '' };
  if (network.status === 'NO_ENDPOINTS') {
    return {
      variant: 'warning',
      icon: 'triangle-exclamation',
      message: 'network.indicator.noEndpoints',
      values: name,
    };
  }
  switch (reader.status) {
    case 'PINNED':
      if (reader.pin.status === 'VERIFIED') {
        // The endpoint that actually served the verified basis, not merely the first configured.
        return {
          variant: 'neutral',
          icon: 'circle-check',
          message: 'network.indicator.verified',
          values: { ...name, endpoint: reader.pin.basis.endpoint },
        };
      }
      if (noDeploymentAt(reader) !== undefined) {
        // Not deployed here (yet): a deploy can still land, so a warning, not a wrong document.
        return {
          variant: 'warning',
          icon: 'triangle-exclamation',
          message: 'network.indicator.noDeployment',
          values: name,
        };
      }
      if (reader.pin.status === 'MISMATCH') {
        return {
          variant: 'danger',
          icon: 'circle-exclamation',
          message: 'network.indicator.mismatch',
          values: name,
        };
      }
      return {
        variant: 'warning',
        icon: 'triangle-exclamation',
        message: 'network.indicator.unreachable',
        values: name,
      };
    case 'DEPLOYMENT_UNAVAILABLE':
    case 'DEPLOYMENT_INVALID':
    case 'DEPLOYMENT_MISMATCH':
    case 'LENS_LIST_TOO_LONG':
      return {
        variant: 'danger',
        icon: 'circle-exclamation',
        message: 'network.indicator.deploymentProblem',
        values: name,
      };
    case 'LOAD_FAILED':
      return {
        variant: 'warning',
        icon: 'triangle-exclamation',
        message: 'network.indicator.loadFailed',
        values: name,
      };
    default:
      return {
        variant: 'neutral',
        icon: 'server',
        message: 'network.indicator.connecting',
        values: { ...name, endpoint: network.endpointLabel },
        busy: true,
      };
  }
}

/** A noncharacter (Unicode sets U+FDD0..U+FDEF aside for internal use): no stored text holds one. */
const NAME = '\uFDD0';
/** Every noncharacter (U+FDD0..U+FDEF, U+xFFFE, U+xFFFF), so no value can forge the placeholder. */
const NONCHARACTER = /\p{Noncharacter_Code_Point}/gu;

/**
 * The header's sentence split around the network's name, so the name is drawn whole and only
 * the rest is ever cut (PM 2026-12-11: a local chain's "(Local)" must never be cut away). The
 * message is formatted with a noncharacter placeholder for the name; a noncharacter in another
 * value becomes U+FFFD, and private use is admitted text, shown as written (PM 2026-12-11). The
 * bidi isolates MF2 puts around the name are dropped here, as its own element isolates it
 * (`<bdi>`). Undefined when the message names no network.
 */
export function nameParts(
  t: Translator['t'],
  view: Pick<IndicatorView, 'message' | 'values'>,
): { readonly before: string; readonly name: string; readonly after: string } | undefined {
  const name = view.values.network;
  if (name === undefined) return undefined;
  const plain: Record<string, string> = {};
  for (const [key, value] of Object.entries(view.values))
    plain[key] = key === 'network' ? NAME : value.replace(NONCHARACTER, '\uFFFD');
  const text = t(view.message, plain);
  const at = text.indexOf(NAME);
  if (at < 0) return undefined;
  return {
    before: text.slice(0, at).replace(/\u2068$/u, ''),
    name,
    after: text.slice(at + NAME.length).replace(/^\u2069/u, ''),
  };
}

export class EfsNetworkIndicator extends EfsElement {
  static override properties = {
    network: { attribute: false },
    reader: { attribute: false },
    translator: { attribute: false },
  };
  declare network: NetworkState;
  declare reader: ReaderState;
  declare translator: Translator;

  protected override createRenderRoot() {
    return this;
  }

  override render() {
    const view = indicatorView(this.network, this.reader);
    return html`<wa-button
      size="s"
      appearance="plain"
      variant=${view.variant}
      class="efs-network-indicator"
      data-status=${this.network.status === 'CONFIGURED' ? this.reader.status : this.network.status}
      @click=${() => openSettings(this, 'network')}
    >
      <span slot="start"
        >${view.busy ? html`<wa-spinner></wa-spinner>` : appIcon(view.icon)}</span
      >
      <span class="efs-network-text">${this.#text(view)}</span>
      ${
        view.testnet
          ? html`<wa-badge slot="end" class="efs-testnet-tag" variant="neutral" appearance="outlined"
              >${this.translator.t('network.indicator.testnet')}</wa-badge
            >`
          : nothing
      }
    </wa-button>`;
  }

  /** The name whole, never shrunk; the words around it end in an ellipsis where they don't fit. */
  #text(view: IndicatorView) {
    const parts = nameParts(this.translator.t.bind(this.translator), view);
    if (!parts) return this.translator.t(view.message, view.values);
    const rest = (text: string) =>
      text ? html`<span class="efs-network-rest">${text}</span>` : nothing;
    return html`${rest(parts.before)}<bdi class="efs-network-name" translate="no"
        >${parts.name}</bdi
      >${rest(parts.after)}`;
  }
}
