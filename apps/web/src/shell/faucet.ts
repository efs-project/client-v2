// A test network's faucet (the operator's `faucet` in efs.config.json): where its coin comes from,
// as a plain link the person opens in a new tab. This app never contacts it. Shown in the wallet
// panel and under a save stopped for funds.

import type { NetworkDefinition } from '../platform/settings/model.ts';
import { html, nothing } from '../ui/element.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';

/** The words before the faucet's link, by where it shows and whether the coin has a symbol. */
export function faucetCopy(
  definition: NetworkDefinition,
  where: 'wallet' | 'funds',
): { readonly id: MessageId; readonly values: Readonly<Record<string, string>> } | undefined {
  if (!definition.faucet) return undefined;
  const symbol = definition.nativeCurrency?.symbol;
  const values = { network: definition.label, ...(symbol ? { symbol } : {}) };
  if (where === 'wallet') return { id: symbol ? 'wallet.faucet' : 'wallet.faucetNoSymbol', values };
  return { id: symbol ? 'save.fundsFaucet' : 'save.fundsFaucetNoSymbol', values };
}

/** The line with its link, or nothing when the network has no faucet. */
export function faucetLine(
  definition: NetworkDefinition | undefined,
  where: 'wallet' | 'funds',
  t: Translator['t'],
) {
  const copy = definition && faucetCopy(definition, where);
  if (!definition?.faucet || !copy) return nothing;
  const { faucet } = definition;
  return html`<p class="efs-faucet">
      ${t(copy.id, copy.values)}
      <a href=${faucet.url} target="_blank" rel="noopener noreferrer" translate="no"
        >${faucet.label}</a
      >
    </p>
    ${
      faucet.swap
        ? html`<p class="efs-faucet-swap">
            ${t('wallet.faucetSwap')}
            <a href=${faucet.swap.url} target="_blank" rel="noopener noreferrer" translate="no"
              >${faucet.swap.label}</a
            >
          </p>`
        : nothing
    }`;
}
