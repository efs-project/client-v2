// What a save that can't go yet asks of the wallet, said the same way in every dialog: with no
// wallet, connect ("Connect a wallet to save this."); with the wallet on another network (after a
// vote on a poll counted elsewhere, say), switch back, in the editor's words ("Your wallet is on
// another network. Switch it to <network> to save.") and the wallet dialog's ("Switch wallet to
// <network>"). The person is connected then, as the header says: never "Connect a wallet".

import type { AppHost } from '../../shell/apps.ts';
import { networkName } from '../../shell/network-state.ts';
import type { Translator } from '../../ui/i18n.ts';
import { labelText } from '../../ui/visible-text.ts';

export interface WalletAsk {
  /** True when the wallet is connected but on another network than the files network. */
  readonly wrongChain: boolean;
  /** The line beside the save: why it can't go yet. */
  readonly message: string;
  /** The button that fixes it. */
  readonly label: string;
  /** From a click only: connect (the wallet dialog), or ask the wallet to switch (one prompt). */
  act(): void;
}

export function walletAsk(host: AppHost, t: Translator['t']): WalletAsk {
  const a = host.saving.availability.get();
  if (a.status === 'WRONG_CHAIN') {
    // Plain strings (a line and a button's words): the name in its bracket form.
    const network = labelText(networkName(host.network.get()) ?? '');
    return {
      wrongChain: true,
      message: t('files.edit.wrongNetwork', { network }),
      label: t('wallet.switch', { network }),
      // One prompt; the switch arrives through the wallet state (the save offers itself then).
      // Anything but SWITCHED opens the wallet dialog, which says why and offers it again.
      act: () =>
        void host.saving.switchWallet(a.wanted).then(
          (outcome) => {
            if (outcome !== 'SWITCHED') host.saving.requestWallet();
          },
          () => host.saving.requestWallet(),
        ),
    };
  }
  return {
    wrongChain: false,
    message: t('files.save.connect'),
    label: t('files.save.connectButton'),
    act: () => host.saving.requestWallet(),
  };
}
