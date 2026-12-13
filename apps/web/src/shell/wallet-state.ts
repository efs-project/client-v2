// The tab's wallet connection. Nothing here touches a wallet until the person clicks Connect:
// the wallet code (platform/wallet) is a lazy chunk, loaded by connect(), and EIP-6963
// discovery runs only then. Created by boot and passed explicitly; no module-level instance.
//
// A reload keeps the connection (James 2026-12-13: "the user can refresh the page and we should
// handle that gracefully"). Connecting remembers, on this device, which wallet (its EIP-6963
// rdns) and, for the dev accounts, which persona (`remembered`); Disconnect, or the wallet
// withdrawing access, forgets it. On load, only when something is remembered, that same wallet is
// asked silently (eth_accounts, never a prompt) and the connection restored only if it still
// grants an account. A visit that never connected touches no wallet, as before.

import type { OwnerScope } from '../platform/scope.ts';
import type { DevAccount } from '../platform/settings/model.ts';
import type { WalletChain } from '../platform/wallet/connect.ts';
import type { devWallet } from '../platform/wallet/dev-accounts.ts';
import type { WalletOption } from '../platform/wallet/discovery.ts';
import { type ReadonlySignal, state } from '../state/signals.ts';

export type WalletState =
  | { readonly status: 'DISCONNECTED' }
  /** After a reload: asking the wallet connected before, silently, whether it still grants this site. */
  | { readonly status: 'RESTORING' }
  /** Asking installed wallets to announce themselves (a moment, after the click). */
  | { readonly status: 'DISCOVERING' }
  /**
   * More than one choice: the person picks a browser wallet, or, on a local test chain that
   * offers them, one of the dev accounts listed right below (one dialog, no second step).
   */
  | {
      readonly status: 'CHOOSING';
      /** Browser wallets (EIP-6963), never the dev wallet. */
      readonly options: readonly WalletOption[];
      readonly dev?: DevChoice;
    }
  | { readonly status: 'NO_WALLET' }
  /** Waiting for the person in their wallet. */
  | { readonly status: 'CONNECTING'; readonly option: WalletOption }
  | {
      readonly status: 'CONNECTED';
      readonly option: WalletOption;
      readonly account: string;
      readonly chainId: number;
    }
  | { readonly status: 'REFUSED'; readonly option: WalletOption }
  /** The wallet already has a request open: the person should look at their wallet. */
  | { readonly status: 'PENDING'; readonly option: WalletOption }
  | { readonly status: 'ERROR'; readonly option?: WalletOption; readonly detail: string }
  /** The wallet code didn't load (blocked or offline). */
  | { readonly status: 'LOAD_FAILED' };

/** The dev wallet as made by dev-accounts.ts (a lazy chunk; its type only here). */
type DevOption = ReturnType<typeof devWallet>;

export type SwitchOutcome = 'SWITCHED' | 'REFUSED' | 'PENDING' | 'UNKNOWN_CHAIN' | 'ERROR';

/** The dev chain's wallet ("EFS dev accounts", platform/wallet/dev-accounts.ts), by its id. */
export const DEV_WALLET_RDNS = 'dev.efs.accounts';

/**
 * What this device remembers of a connection, so a reload keeps it: the wallet's EIP-6963 rdns
 * ("legacy" for an injected window.ethereum) and, for the dev accounts, the persona (a public
 * test account). Never any other address.
 */
export interface RememberedWallet {
  readonly rdns: string;
  readonly persona?: string;
}

const ADDRESS = /^0x[0-9a-f]{40}$/;

/** A remembered connection from storage, validated (storage is the person's, but may be stale). */
export function readRememberedWallet(raw: string | null | undefined): RememberedWallet | undefined {
  if (!raw) return undefined;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return undefined;
  }
  if (typeof value !== 'object' || value === null) return undefined;
  const { rdns, persona } = value as { rdns?: unknown; persona?: unknown };
  if (typeof rdns !== 'string' || rdns === '' || rdns.length > 255) return undefined;
  if (persona !== undefined && (typeof persona !== 'string' || !ADDRESS.test(persona)))
    return undefined;
  return persona === undefined ? { rdns } : { rdns, persona };
}

/** The dev accounts as the Connect dialog lists them. */
export interface DevChoice {
  readonly accounts: readonly DevAccount[];
  /** The persona in use or this tab's remembered one (lowercase), marked "in use". */
  readonly current: string | undefined;
  /** This deployment's default curators (lowercase): what they name, everyone sees. */
  readonly curators: ReadonlySet<string>;
}

/** What the dev wallet needs: the accounts, where to send, and the chain (devAccountsOf). */
export interface DevSetup {
  readonly accounts: readonly DevAccount[];
  readonly rpcUrl: string;
  readonly chainId: number;
  /** Local count chains the dev wallet may also switch to (localCountChains). */
  readonly otherChains?: readonly { readonly chainId: number; readonly rpcUrl: string }[];
}

/** Asks which dev account; undefined when the person closes it without choosing. */
export type ChooseDevAccount = (
  accounts: readonly DevAccount[],
  current: string | undefined,
) => Promise<DevAccount | undefined>;

export interface WalletSession {
  readonly state: ReadonlySignal<WalletState>;
  /** From a click only: discovers wallets, and connects if there is exactly one. */
  connect(): Promise<void>;
  /** From a click only: connects the chosen wallet. */
  choose(option: WalletOption): Promise<void>;
  /** From a click only: connects the dev wallet as that dev account (asks nothing more). */
  chooseDev(address: string): Promise<void>;
  /** From a click only: asks the wallet to switch chain (one prompt). */
  switchChain(chainId: number): Promise<SwitchOutcome>;
  /** From a click only: asks the wallet to add a chain it doesn't know (one prompt). */
  addChain(chain: WalletChain): Promise<SwitchOutcome>;
  /** Forgets the connection in this tab (EIP-1193 has no disconnect; the wallet keeps its grant). */
  disconnect(): void;
  /** From a click only, with the dev wallet: choose another dev account (an identity change). */
  switchPersona(): Promise<void>;
}

type ConnectModule = typeof import('../platform/wallet/connect.ts');
type DiscoveryModule = typeof import('../platform/wallet/discovery.ts');

export interface WalletSessionOptions {
  readonly target?: Window;
  readonly load?: () => Promise<[DiscoveryModule, ConnectModule]>;
  /** The dev accounts the selected network offers now (a local test chain only), if any. */
  readonly devSetup?: () => DevSetup | undefined;
  readonly chooseDevAccount?: ChooseDevAccount;
  /** This deployment's default curators (lowercase), marked in the Connect dialog's dev list. */
  readonly devCurators?: () => ReadonlySet<string>;
  /** This tab's remembered dev persona (dev-accounts.ts `remember`). */
  readonly devPersona?: {
    readonly get: () => string | undefined;
    readonly set: (address: string) => void;
  };
  /**
   * The connection this device remembers (none on a shared gateway origin): restored silently on
   * creation when set, written on connect, cleared on Disconnect.
   */
  readonly remembered?: {
    readonly get: () => RememberedWallet | undefined;
    readonly set: (value: RememberedWallet) => void;
    readonly clear: () => void;
  };
}

export function createWalletSession(
  scope: OwnerScope,
  {
    target = window,
    load = () =>
      Promise.all([
        import('../platform/wallet/discovery.ts'),
        import('../platform/wallet/connect.ts'),
      ]),
    devSetup,
    chooseDevAccount,
    devCurators = () => new Set(),
    devPersona,
    remembered,
  }: WalletSessionOptions = {},
): WalletSession {
  const before = remembered?.get();
  const current = state<WalletState>({ status: before ? 'RESTORING' : 'DISCONNECTED' });
  /** Bumped by every connect, choose and disconnect: a restore still out then gives way. */
  let generation = 0;
  /** The dev wallet, kept per setup so a reconnect keeps its persona. */
  let dev: { readonly key: string; readonly option: DevOption } | undefined;
  const devOption = async (): Promise<DevOption | undefined> => {
    const setup = devSetup?.();
    if (!setup || !chooseDevAccount) return undefined;
    const key = JSON.stringify([setup.rpcUrl, setup.chainId, setup.accounts, setup.otherChains]);
    if (dev?.key !== key) {
      const { devWallet } = await import('../platform/wallet/dev-accounts.ts');
      dev = {
        key,
        option: devWallet({
          ...setup,
          rdns: DEV_WALLET_RDNS,
          choose: chooseDevAccount,
          ...(devPersona ? { remember: devPersona } : {}),
        }),
      };
    }
    return dev.option;
  };
  let run: OwnerScope | undefined;
  let modules: [DiscoveryModule, ConnectModule] | undefined;

  const loaded = async (): Promise<[DiscoveryModule, ConnectModule] | undefined> => {
    try {
      modules ??= await load();
      return modules;
    } catch (error) {
      console.error(error);
      current.set({ status: 'LOAD_FAILED' });
      return undefined;
    }
  };

  /** What to remember of a connection: the wallet, and the persona for the dev accounts. */
  const remember = (option: WalletOption, account: string) =>
    remembered?.set(
      option.rdns === DEV_WALLET_RDNS
        ? { rdns: option.rdns, persona: account }
        : { rdns: option.rdns },
    );

  /** Connected: shown, remembered on this device, and followed until disconnected. */
  const follow = (
    mods: [DiscoveryModule, ConnectModule],
    watch: OwnerScope,
    option: WalletOption,
    account: string,
    chainId: number,
  ) => {
    current.set({ status: 'CONNECTED', option, account, chainId });
    remember(option, account);
    mods[1].watchWallet(
      option.provider,
      watch.signal,
      (next) => {
        const now = current.get();
        if (now.status !== 'CONNECTED') return;
        // The wallet withdrew access: back to disconnected, never a silent account swap.
        if (!next) {
          watch.dispose();
          remembered?.clear();
          current.set({ status: 'DISCONNECTED' });
        } else {
          current.set({ ...now, account: next });
          remember(option, next);
        }
      },
      (next) => {
        const now = current.get();
        if (now.status === 'CONNECTED' && next !== undefined)
          current.set({ ...now, chainId: next });
      },
    );
  };

  const choose = async (option: WalletOption): Promise<void> => {
    generation++;
    const mods = await loaded();
    if (!mods) return;
    run?.dispose();
    const watch = scope.child();
    run = watch;
    current.set({ status: 'CONNECTING', option });
    const result = await mods[1].connect(option.provider);
    if (watch.signal.aborted) return;
    if (result.status !== 'CONNECTED') {
      current.set(
        result.status === 'ERROR'
          ? { status: 'ERROR', option, detail: result.detail }
          : { status: result.status, option },
      );
      return;
    }
    follow(mods, watch, option, result.account, result.chainId);
  };

  /**
   * After a reload: the wallet connected before, asked silently. Restored only if it still grants
   * an account (it may be another one: the wallet's choice, shown as it is); none, and this device
   * forgets it. A wallet not found now (disabled, another network in view for the dev accounts)
   * leaves the person signed out and is asked again next time.
   */
  const restore = async (was: RememberedWallet): Promise<void> => {
    const mine = generation;
    const stale = () => mine !== generation || current.get().status !== 'RESTORING';
    const signedOut = () => {
      if (!stale()) current.set({ status: 'DISCONNECTED' });
    };
    const mods = await loaded();
    if (!mods || stale()) return signedOut();
    let option: WalletOption | undefined;
    if (was.rdns === DEV_WALLET_RDNS) {
      const devWallet = await devOption().catch(() => undefined);
      // This tab's own persona first (two tabs, two people), else the one this device remembers.
      const persona = devPersona?.get() ?? was.persona;
      option = devWallet && persona && devWallet.select(persona) ? devWallet : undefined;
    } else option = await mods[0].findWallet(target, was.rdns, scope.signal);
    if (!option || stale()) return signedOut();
    const watch = scope.child();
    const result = await mods[1].reconnect(option.provider);
    if (stale()) {
      watch.dispose();
      return;
    }
    if (result.status !== 'CONNECTED') {
      watch.dispose();
      if (result.status === 'NONE') remembered?.clear();
      return signedOut();
    }
    run?.dispose();
    run = watch;
    follow(mods, watch, option, result.account, result.chainId);
  };
  if (before) queueMicrotask(() => void restore(before));

  return {
    state: current,
    async connect() {
      generation++;
      const mods = await loaded();
      if (!mods) return;
      current.set({ status: 'DISCOVERING' });
      const found = await mods[0].discoverWallets(target, scope.signal);
      // The dev chain's accounts are listed below installed wallets, each picked in one step.
      const devWallet = await devOption().catch((error: unknown) => {
        console.error(error);
        return undefined;
      });
      const persona = devWallet?.persona();
      if (!devWallet) {
        if (found.length === 0) current.set({ status: 'NO_WALLET' });
        else if (found.length === 1) await choose(found[0] as WalletOption);
        else current.set({ status: 'CHOOSING', options: found });
      } else if (found.length === 0 && persona !== undefined) {
        // Only the dev accounts, and this tab already chose one: connect as it, asking nothing.
        await choose(devWallet);
      } else {
        const setup = devSetup?.();
        current.set({
          status: 'CHOOSING',
          options: found,
          dev: { accounts: setup?.accounts ?? [], current: persona, curators: devCurators() },
        });
      }
    },
    choose,
    async chooseDev(address) {
      const devWallet = await devOption().catch(() => undefined);
      if (!devWallet?.select(address)) return;
      await choose(devWallet);
    },
    async switchChain(chainId) {
      const now = current.get();
      const mods = await loaded();
      if (!mods || now.status !== 'CONNECTED') return 'ERROR';
      const result = await mods[1].switchChain(now.option.provider, chainId);
      // A successful switch arrives through chainChanged; nothing is assumed here.
      return result.status;
    },
    async addChain(chain) {
      const now = current.get();
      const mods = await loaded();
      if (!mods || now.status !== 'CONNECTED') return 'ERROR';
      const result = await mods[1].addChain(now.option.provider, chain);
      // As with a switch, the chain in use arrives through chainChanged.
      return result.status;
    },
    disconnect() {
      generation++;
      run?.dispose();
      run = undefined;
      remembered?.clear();
      current.set({ status: 'DISCONNECTED' });
    },
    async switchPersona() {
      const now = current.get();
      if (now.status !== 'CONNECTED' || now.option.rdns !== DEV_WALLET_RDNS) return;
      // The new account arrives through accountsChanged, like any wallet's switch.
      await now.option.provider
        .request({ method: 'wallet_requestPermissions', params: [{ eth_accounts: {} }] })
        .catch(() => undefined);
    },
  };
}

/** "0x1234…cdef": for display only, in a translate="no" element. */
export function shortAccount(account: string): string {
  return `${account.slice(0, 6)}…${account.slice(-4)}`;
}
