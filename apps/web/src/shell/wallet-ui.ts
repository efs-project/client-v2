// The header's wallet control and its dialog. Every wallet prompt starts from a click here
// (Connect, a wallet choice, Switch network); nothing prompts by itself. "Disconnect" forgets the
// connection in this tab: EIP-1193 has no disconnect, so the wallet keeps its own grant.

import { accountNamesOf } from '../platform/account-names.ts';
import type { Hosting } from '../platform/hosting.ts';
import { walletChainOf } from '../platform/settings/model.ts';
import type { WalletChain } from '../platform/wallet/connect.ts';
import type { WalletOption } from '../platform/wallet/discovery.ts';
import { state } from '../state/signals.ts';
import { EfsElement, html, nothing } from '../ui/element.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import { appIcon } from '../ui/icons.ts';
import { person } from '../ui/person-element.ts';
import { tRich } from '../ui/rich.ts';
import { labelParts, labelText } from '../ui/visible-text.ts';
import { devAccountList, devAccountName } from './dev-accounts-ui.ts';
import { faucetLine } from './faucet.ts';
import type { NetworkState } from './network-state.ts';
import { sharedGatewayNotice } from './shared-gateway.ts';
import {
  DEV_WALLET_RDNS,
  type DevChoice,
  type SwitchOutcome,
  shortAccount,
  type WalletSession,
} from './wallet-state.ts';

const SWITCH_MESSAGE: Readonly<Record<Exclude<SwitchOutcome, 'SWITCHED'>, MessageId>> = {
  REFUSED: 'wallet.switch.refused',
  PENDING: 'wallet.pending',
  UNKNOWN_CHAIN: 'wallet.switch.unknownChain',
  ERROR: 'wallet.switch.error',
};

const ADD_MESSAGE: Readonly<Record<Exclude<SwitchOutcome, 'SWITCHED'>, MessageId>> = {
  REFUSED: 'wallet.addChain.refused',
  PENDING: 'wallet.pending',
  // Not sent by addChain; the wallet answered as if asked to switch.
  UNKNOWN_CHAIN: 'wallet.addChain.error',
  ERROR: 'wallet.addChain.error',
};

export class EfsWallet extends EfsElement {
  static override properties = {
    wallet: { attribute: false },
    network: { attribute: false },
    hosting: { attribute: false },
    translator: { attribute: false },
  };
  declare wallet: WalletSession;
  declare network: NetworkState;
  /** On a shared IPFS path gateway, Connect only explains why saving is off here. */
  declare hosting: Hosting | undefined;
  declare translator: Translator;
  /** Says a line in the shell's polite live region (held while a modal dialog shows). */
  declare say: ((words: string) => void) | undefined;

  #switchNotice = state<MessageId | undefined>(undefined);
  /** The account connected at the last update, to see a new one arrive. */
  #lastAccount: string | undefined;

  protected override createRenderRoot() {
    return this;
  }

  #dialog(): (HTMLElement & { open: boolean }) | null {
    return this.querySelector('wa-dialog.efs-wallet-dialog');
  }

  #open(): void {
    const dialog = this.#dialog();
    if (dialog) dialog.open = true;
  }

  /**
   * Closed: the dialog gives focus back to what opened it, but connecting replaces the wallet
   * button (connected or not are different buttons), so that can be gone and focus would drop to
   * the page (or stay inside the closed dialog). Then the wallet button takes it. Queued after the
   * dialog's own focus return (queued just before this event), so a return to a control that still
   * exists is kept.
   */
  #afterHide = (event: Event): void => {
    if (event.target !== event.currentTarget) return;
    const dialog = event.currentTarget as HTMLElement;
    setTimeout(() => {
      if (!this.isConnected) return;
      // Lost: on the page, or still inside the dialog that just closed.
      const active = document.activeElement;
      if (active && active !== document.body && !dialog.contains(active)) return;
      const button = this.querySelector<HTMLElement & { updateComplete?: Promise<unknown> }>(
        'wa-button.efs-wallet-button',
      );
      void Promise.resolve(button?.updateComplete).then(() => button?.focus());
    });
  };

  /**
   * A new account arrived (a wallet granted one, or a persona was picked) while the dialog is
   * open: nothing more needs the person, so it closes by itself, focus goes back to the account
   * button, and the account is said once (James, 2026-12-13: "Just let me pick a persona and get
   * on with it"). It stays open where the wallet is on another network: that needs the person.
   */
  override updated(): void {
    const s = this.wallet.state.get();
    const account = s.status === 'CONNECTED' ? s.account.toLowerCase() : undefined;
    const was = this.#lastAccount;
    this.#lastAccount = account;
    if (s.status !== 'CONNECTED' || account === was) return;
    const dialog = this.#dialog();
    if (!dialog?.open) return;
    const wanted = this.#wanted();
    if (wanted !== undefined && wanted.chainId !== s.chainId) return;
    dialog.open = false;
    const t = this.translator.t.bind(this.translator);
    const persona = this.#persona(s);
    this.say?.(
      t('wallet.connectedAs', {
        account: persona ? labelText(persona) : shortAccount(s.account),
      }),
    );
  }

  #connect = () => {
    this.#switchNotice.set(undefined);
    this.#open();
    // A shared gateway origin never touches a wallet: the dialog says why, and where to go.
    if (this.hosting?.shared) return;
    // Reconnecting after a reload: the dialog says so; a second ask would race it.
    if (this.wallet.state.get().status === 'RESTORING') return;
    void this.wallet.connect();
  };

  /**
   * An app asked to save (from a click): connects if nothing is connected yet, otherwise shows the
   * dialog, which offers the network switch when the wallet is on another chain.
   */
  request(): void {
    const status = this.wallet.state.get().status;
    if (
      status === 'CONNECTED' ||
      status === 'CONNECTING' ||
      status === 'DISCOVERING' ||
      status === 'RESTORING'
    )
      this.#open();
    else this.#connect();
  }

  /** The chain the page needs, when a network is in view. */
  #wanted(): { chainId: number; label: string } | undefined {
    const n = this.network;
    return 'network' in n
      ? { chainId: n.network.definition.chainId, label: n.network.definition.label }
      : undefined;
  }

  /** What the wallet can be asked to add when it doesn't know this network (EIP-3085), if anything. */
  #walletChain(): WalletChain | undefined {
    const n = this.network;
    return 'network' in n ? walletChainOf(n.network.definition) : undefined;
  }

  #add = async (chain: WalletChain): Promise<void> => {
    const outcome = await this.wallet.addChain(chain);
    this.#switchNotice.set(outcome === 'SWITCHED' ? undefined : ADD_MESSAGE[outcome]);
  };

  #name(option: WalletOption, t: Translator['t']): string {
    return option.name || t('wallet.browserWallet');
  }

  /** The one name lookup for the network in view (platform/account-names.ts). */
  #names() {
    const n = this.network;
    return accountNamesOf('network' in n ? n.network : undefined);
  }

  /** The dev account's persona name, when connected with the dev wallet. */
  #persona(s: Extract<ReturnType<WalletSession['state']['get']>, { status: 'CONNECTED' }>) {
    if (s.option.rdns !== DEV_WALLET_RDNS) return undefined;
    const n = this.network;
    const accounts = 'network' in n ? n.network.definition.devAccounts : undefined;
    const account = accounts?.find((a) => a.address === s.account.toLowerCase());
    return account ? devAccountName(account, this.#names()) : undefined;
  }

  #button(t: Translator['t']) {
    const s = this.wallet.state.get();
    if (s.status === 'CONNECTED') {
      const wanted = this.#wanted();
      const wrong = wanted !== undefined && wanted.chainId !== s.chainId;
      return html`<wa-button
        size="s"
        appearance="outlined"
        variant=${wrong ? 'warning' : 'neutral'}
        class="efs-wallet-button"
        data-status="CONNECTED"
        @click=${() => this.#open()}
      >
        <span slot="start">${appIcon(wrong ? 'triangle-exclamation' : 'wallet')}</span>
        <span class=${this.#persona(s) ? 'efs-wallet-persona' : 'efs-wallet-account'}
          >${person({
            address: s.account,
            name: this.#persona(s),
            size: 'inline',
            bare: true,
            translator: this.translator,
          })}</span
        >
        ${wrong ? html`<span class="wa-visually-hidden">${t('wallet.wrongNetworkShort')}</span>` : nothing}
      </wa-button>`;
    }
    const restoring = s.status === 'RESTORING';
    const busy = s.status === 'DISCOVERING' || s.status === 'CONNECTING' || restoring;
    // Reconnecting after a reload: a quiet, busy button that never reads "Connect", so a restored
    // connection doesn't flash Connect first.
    return html`<wa-button
      size="s"
      variant=${restoring ? 'neutral' : 'brand'}
      appearance=${restoring ? 'outlined' : nothing}
      class="efs-wallet-button"
      data-status=${s.status}
      ?loading=${busy}
      @click=${this.#connect}
    >
      <span slot="start">${appIcon('wallet')}</span>
      <span class="efs-wallet-text">${t(restoring ? 'wallet.restoring' : 'wallet.connect')}</span>
    </wa-button>`;
  }

  /** The local test chain's dev accounts, right below the browser wallets: one click connects. */
  #devSection(dev: DevChoice, t: Translator['t']) {
    return html`<section class="wa-stack wa-gap-xs efs-wallet-dev" aria-labelledby="efs-wallet-dev-heading">
      <h3 id="efs-wallet-dev-heading" class="efs-wallet-dev-heading">${t('devAccounts.heading')}</h3>
      <wa-callout variant="warning" size="small" class="efs-dev-accounts-only">
        <span slot="icon">${appIcon('triangle-exclamation')}</span>
        <p>${t('devAccounts.only')}</p>
      </wa-callout>
      ${devAccountList(t, dev.accounts, dev.current, dev.curators, this.#names(), (a) => void this.wallet.chooseDev(a.address))}
    </section>`;
  }

  #body(t: Translator['t']) {
    if (this.hosting?.shared) return sharedGatewayNotice(this.hosting, t);
    const s = this.wallet.state.get();
    const retry = html`<wa-button size="s" @click=${this.#connect}
      ><span slot="start">${appIcon('rotate-right')}</span>${t('outcome.retry')}</wa-button
    >`;
    switch (s.status) {
      case 'DISCONNECTED':
        return html`<p>${t('wallet.intro')}</p>
          <div><wa-button variant="brand" @click=${this.#connect}>${t('wallet.connect')}</wa-button></div>`;
      case 'DISCOVERING':
        return html`<p class="wa-cluster wa-gap-xs" role="status"><wa-spinner></wa-spinner>${t('wallet.discovering')}</p>`;
      case 'RESTORING':
        return html`<p class="wa-cluster wa-gap-xs" role="status"><wa-spinner></wa-spinner>${t('wallet.restoring')}</p>`;
      case 'CHOOSING':
        return html`${
          s.options.length > 0
            ? html`<p>${t('wallet.choose')}</p>`
            : html`<p class="efs-quiet efs-wallet-no-browser">${t('wallet.noBrowserWallet')}</p>`
        }
          <ul class="wa-stack wa-gap-xs efs-wallet-options" role="list">
            ${s.options.map(
              (option) => html`<li>
                <wa-button class="efs-wallet-option" @click=${() => void this.wallet.choose(option)}>
                  ${
                    option.icon
                      ? html`<img slot="start" src=${option.icon} alt="" width="24" height="24" />`
                      : html`<span slot="start">${appIcon('wallet')}</span>`
                  }
                  <span translate="no">${this.#name(option, t)}</span>
                </wa-button>
              </li>`,
            )}
          </ul>
          ${s.dev ? this.#devSection(s.dev, t) : nothing}`;
      case 'NO_WALLET':
        return html`<p>${t('wallet.none')}</p>
          <div>${retry}</div>`;
      case 'CONNECTING':
        return html`<p class="wa-cluster wa-gap-xs" role="status">
          <wa-spinner></wa-spinner>${tRich(t, 'wallet.connecting', { wallet: labelParts(this.#name(s.option, t)) })}
        </p>`;
      case 'REFUSED':
        return html`<p>${tRich(t, 'wallet.refused', { wallet: labelParts(this.#name(s.option, t)) })}</p>
          <div>${retry}</div>`;
      case 'PENDING':
        return html`<p>${t('wallet.pending')}</p>
          <div>${retry}</div>`;
      case 'ERROR':
        return html`<p>${t('wallet.error')}</p>
          <p class="efs-quiet"><code translate="no">${s.detail}</code></p>
          <div>${retry}</div>`;
      case 'LOAD_FAILED':
        return html`<p>${t('wallet.loadFailed')}</p>
          <div>
            <wa-button size="s" @click=${() => location.reload()}
              ><span slot="start">${appIcon('rotate-right')}</span>${t('outcome.retry')}</wa-button
            >
          </div>`;
      case 'CONNECTED': {
        const wanted = this.#wanted();
        const notice = this.#switchNotice.get();
        const chain = this.#walletChain();
        const persona = this.#persona(s);
        return html`${
          s.option.rdns === DEV_WALLET_RDNS
            ? html`<wa-callout variant="warning" size="small" class="efs-dev-wallet-label">
                <span slot="icon">${appIcon('triangle-exclamation')}</span>
                <p>${t('devAccounts.label')}</p>
              </wa-callout>`
            : nothing
        }<dl class="efs-facts">
            ${
              persona
                ? html`<dt>${t('devAccounts.persona')}</dt>
                    <dd translate="no" class="efs-wallet-persona-name">${persona}</dd>`
                : nothing
            }
            <dt>${t('wallet.account')}</dt>
            <dd class="efs-wallet-account-full">
              <code translate="no" dir="ltr" class="efs-hash">${s.account}</code
              ><wa-copy-button
                class="efs-wallet-copy"
                value=${s.account}
                copy-label=${t('wallet.copyAddress')}
                success-label=${t('person.copied')}
                error-label=${t('person.copyFailed')}
              ></wa-copy-button>
            </dd>
            <dt>${t('wallet.wallet')}</dt>
            <dd translate="no">${this.#name(s.option, t)}</dd>
          </dl>
          ${
            s.option.rdns === DEV_WALLET_RDNS
              ? html`<div>
                  <wa-button
                    size="s"
                    variant="brand"
                    class="efs-wallet-switch-persona"
                    @click=${() => void this.wallet.switchPersona()}
                    >${t('devAccounts.switch')}</wa-button
                  >
                </div>`
              : nothing
          }
          ${
            wanted && wanted.chainId !== s.chainId
              ? html`<wa-callout variant="warning">
                  <span slot="icon">${appIcon('triangle-exclamation')}</span>
                  <div class="wa-stack wa-gap-xs">
                    <p>
                      ${tRich(t, 'wallet.wrongNetwork', {
                        network: labelParts(wanted.label),
                        wanted: String(wanted.chainId),
                        actual: String(s.chainId),
                      })}
                    </p>
                    <div>
                      <wa-button
                        size="s"
                        variant="brand"
                        @click=${async () => {
                          const outcome = await this.wallet.switchChain(wanted.chainId);
                          this.#switchNotice.set(
                            outcome === 'SWITCHED'
                              ? undefined
                              : outcome === 'UNKNOWN_CHAIN' && chain
                                ? 'wallet.switch.unknownChainAddable'
                                : SWITCH_MESSAGE[outcome],
                          );
                        }}
                        >${tRich(t, 'wallet.switch', { network: labelParts(wanted.label) })}</wa-button
                      >
                    </div>
                    ${notice ? html`<p role="status">${tRich(t, notice, { network: labelParts(wanted.label) })}</p>` : nothing}
                    ${
                      notice === 'wallet.switch.unknownChainAddable' && chain
                        ? html`<div>
                            <wa-button
                              size="s"
                              appearance="outlined"
                              class="efs-wallet-add-chain"
                              @click=${() => void this.#add(chain)}
                              >${tRich(t, 'wallet.addChain', { network: labelParts(wanted.label) })}</wa-button
                            >
                          </div>`
                        : nothing
                    }
                  </div>
                </wa-callout>`
              : wanted
                ? html`<p>${tRich(t, 'wallet.onNetwork', { network: labelParts(wanted.label) })}</p>`
                : nothing
          }
          ${faucetLine('network' in this.network ? this.network.network.definition : undefined, 'wallet', t)}
          <p class="efs-quiet">${t('wallet.disconnectHint')}</p>
          <div>
            <wa-button size="s" appearance="outlined" @click=${() => this.wallet.disconnect()}
              >${t('wallet.disconnect')}</wa-button
            >
          </div>`;
      }
    }
  }

  override render() {
    const t = this.translator.t.bind(this.translator);
    return html`${this.#button(t)}
      <wa-dialog
        class="efs-wallet-dialog"
        label=${t('wallet.title')}
        light-dismiss
        @wa-after-hide=${this.#afterHide}
      >
        <div class="wa-stack wa-gap-m">${this.#body(t)}</div>
      </wa-dialog>`;
  }
}
