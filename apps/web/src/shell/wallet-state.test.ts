import { describe, expect, it, vi } from 'vitest';
import { createScope } from '../platform/scope.ts';
import * as connectModule from '../platform/wallet/connect.ts';
import type { Eip1193Provider, WalletOption } from '../platform/wallet/discovery.ts';
import {
  createWalletSession,
  DEV_WALLET_RDNS,
  type RememberedWallet,
  readRememberedWallet,
  shortAccount,
} from './wallet-state.ts';

const ACCOUNT = `0x${'ab'.repeat(20)}`;

function fakeProvider(accounts: unknown = [ACCOUNT], chainId = '0x7a69') {
  const listeners = new Map<string, (...a: unknown[]) => void>();
  const provider: Eip1193Provider = {
    request: vi.fn(async ({ method }: { method: string }) => {
      if (method === 'eth_requestAccounts') {
        if (
          accounts instanceof Error ||
          (typeof accounts === 'object' && accounts && 'code' in accounts)
        ) {
          throw accounts;
        }
        return accounts;
      }
      if (method === 'eth_chainId') return chainId;
      if (method === 'wallet_switchEthereumChain') return null;
      if (method === 'wallet_addEthereumChain') return null;
      throw new Error(`unexpected ${method}`);
    }),
    on: (event, fn) => listeners.set(event, fn),
    removeListener: (event) => listeners.delete(event),
  };
  return { provider, listeners };
}

const option = (provider: Eip1193Provider, uuid = 'u-1'): WalletOption => ({
  uuid,
  name: `Wallet ${uuid}`,
  icon: '',
  rdns: `test.${uuid}`,
  provider,
});

function session(options: WalletOption[]) {
  const discoverWallets = vi.fn(async () => options);
  const s = createWalletSession(createScope(), {
    target: {} as Window,
    load: async () => [
      { discoverWallets, findWallet: vi.fn(), readAnnouncement: vi.fn() },
      connectModule,
    ],
  });
  return { s, discoverWallets };
}

describe('createWalletSession', () => {
  it('does nothing until connect(); one wallet connects directly', async () => {
    const { provider } = fakeProvider();
    const { s, discoverWallets } = session([option(provider)]);
    expect(s.state.get()).toEqual({ status: 'DISCONNECTED' });
    expect(discoverWallets).not.toHaveBeenCalled();
    await s.connect();
    expect(s.state.get()).toMatchObject({ status: 'CONNECTED', account: ACCOUNT, chainId: 31337 });
  });

  it('asks the person to choose when several wallets answer', async () => {
    const a = option(fakeProvider().provider, 'a');
    const b = option(fakeProvider().provider, 'b');
    const { s } = session([a, b]);
    await s.connect();
    expect(s.state.get()).toMatchObject({ status: 'CHOOSING' });
    await s.choose(b);
    expect(s.state.get()).toMatchObject({ status: 'CONNECTED', option: { uuid: 'b' } });
  });

  it('reports no wallet, and a refusal, as themselves', async () => {
    const none = session([]);
    await none.s.connect();
    expect(none.s.state.get()).toEqual({ status: 'NO_WALLET' });
    const refused = session([option(fakeProvider({ code: 4001 }).provider)]);
    await refused.s.connect();
    expect(refused.s.state.get()).toMatchObject({ status: 'REFUSED' });
  });

  it('follows account changes; a withdrawn account disconnects rather than swapping silently', async () => {
    const { provider, listeners } = fakeProvider();
    const { s } = session([option(provider)]);
    await s.connect();
    const other = `0x${'cd'.repeat(20)}`;
    listeners.get('accountsChanged')?.([other]);
    expect(s.state.get()).toMatchObject({ status: 'CONNECTED', account: other });
    listeners.get('chainChanged')?.('0xaa36a7');
    expect(s.state.get()).toMatchObject({ chainId: 11155111 });
    listeners.get('accountsChanged')?.([]);
    expect(s.state.get()).toEqual({ status: 'DISCONNECTED' });
    expect(listeners.size).toBe(0);
  });

  it('a chain switch is reported but never assumed: the chain changes only via chainChanged', async () => {
    const { provider } = fakeProvider();
    const { s } = session([option(provider)]);
    await s.connect();
    expect(await s.switchChain(11155111)).toBe('SWITCHED');
    expect(s.state.get()).toMatchObject({ chainId: 31337 });
  });

  it('adding a chain is reported but never assumed either', async () => {
    const { provider } = fakeProvider();
    const { s } = session([option(provider)]);
    await s.connect();
    expect(
      await s.addChain({
        chainId: '0xaa36a7',
        chainName: 'Sepolia',
        nativeCurrency: { name: 'Sepolia Ether', symbol: 'SepETH', decimals: 18 },
        rpcUrls: ['https://rpc.example.net/'],
      }),
    ).toBe('SWITCHED');
    expect(s.state.get()).toMatchObject({ chainId: 31337 });
  });

  it('a wallet chunk that fails to load is reported', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const s = createWalletSession(createScope(), {
      target: {} as Window,
      load: () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
    });
    await s.connect();
    expect(s.state.get()).toEqual({ status: 'LOAD_FAILED' });
    error.mockRestore();
  });

  it('shortens an account for display', () => {
    expect(shortAccount(ACCOUNT)).toBe('0xabab…abab');
  });
});

describe('the dev accounts in the Connect dialog (one step)', () => {
  const SATOSHI = { name: 'Satoshi', address: `0x${'5a'.repeat(20)}` };
  const HAL = { name: 'Hal', address: `0x${'4a'.repeat(20)}` };

  function devSession(options: WalletOption[], remembered?: string) {
    let kept = remembered;
    const chooseDevAccount = vi.fn(async () => undefined);
    const s = createWalletSession(createScope(), {
      target: {} as Window,
      load: async () => [
        { discoverWallets: async () => options, findWallet: vi.fn(), readAnnouncement: vi.fn() },
        connectModule,
      ],
      devSetup: () => ({
        accounts: [SATOSHI, HAL],
        rpcUrl: 'http://127.0.0.1:8545/',
        chainId: 31337,
      }),
      chooseDevAccount,
      devCurators: () => new Set([SATOSHI.address]),
      devPersona: { get: () => kept, set: (a) => (kept = a) },
    });
    return { s, chooseDevAccount, kept: () => kept };
  }

  it('lists the dev accounts below the browser wallets, never as a wallet option', async () => {
    const { provider } = fakeProvider();
    const { s } = devSession([option(provider)]);
    await s.connect();
    const now = s.state.get();
    expect(now).toMatchObject({ status: 'CHOOSING' });
    if (now.status !== 'CHOOSING') return;
    expect(now.options.map((o) => o.uuid)).toEqual(['u-1']);
    expect(now.dev).toEqual({
      accounts: [SATOSHI, HAL],
      current: undefined,
      curators: new Set([SATOSHI.address]),
    });
  });

  it('a dev account connects in one click: no second dialog, and the choice is remembered', async () => {
    const { provider } = fakeProvider();
    const { s, chooseDevAccount, kept } = devSession([option(provider)]);
    await s.connect();
    await s.chooseDev(HAL.address);
    expect(s.state.get()).toMatchObject({ status: 'CONNECTED', account: HAL.address });
    expect(chooseDevAccount).not.toHaveBeenCalled();
    expect(kept()).toBe(HAL.address);
  });

  it('with no browser wallet the dialog still lists the dev accounts', async () => {
    const { s } = devSession([]);
    await s.connect();
    expect(s.state.get()).toMatchObject({ status: 'CHOOSING', options: [] });
  });

  it("with no browser wallet and this tab's persona remembered, Connect connects as it", async () => {
    const { s, chooseDevAccount } = devSession([], SATOSHI.address);
    await s.connect();
    expect(s.state.get()).toMatchObject({ status: 'CONNECTED', account: SATOSHI.address });
    expect(chooseDevAccount).not.toHaveBeenCalled();
  });

  it('marks the remembered persona when browser wallets are listed too', async () => {
    const { provider } = fakeProvider();
    const { s } = devSession([option(provider)], HAL.address);
    await s.connect();
    expect(s.state.get()).toMatchObject({ status: 'CHOOSING', dev: { current: HAL.address } });
  });

  it('ignores an address that is not one of the dev accounts', async () => {
    const { s } = devSession([]);
    await s.connect();
    await s.chooseDev(`0x${'00'.repeat(20)}`);
    expect(s.state.get()).toMatchObject({ status: 'CHOOSING' });
  });
});

describe('a reload keeps the connection (James 2026-12-13)', () => {
  const SATOSHI = { name: 'Satoshi', address: `0x${'5a'.repeat(20)}` };
  const HAL = { name: 'Hal', address: `0x${'4a'.repeat(20)}` };

  /** A wallet that answers eth_accounts with what it grants this site now. */
  function grantingProvider(granted: string[], chainId = '0x7a69') {
    const calls: string[] = [];
    const provider: Eip1193Provider = {
      request: vi.fn(async ({ method }: { method: string }) => {
        calls.push(method);
        if (method === 'eth_accounts' || method === 'eth_requestAccounts') return granted;
        if (method === 'eth_chainId') return chainId;
        throw new Error(`unexpected ${method}`);
      }),
      on: () => {},
      removeListener: () => {},
    };
    return { provider, calls };
  }

  function restoring(o: {
    stored?: RememberedWallet;
    found?: WalletOption;
    tabPersona?: string;
    dev?: boolean;
  }) {
    let stored = o.stored;
    const findWallet = vi.fn(async (_t: Window, rdns: string) =>
      o.found?.rdns === rdns ? o.found : undefined,
    );
    const discoverWallets = vi.fn(async () => (o.found ? [o.found] : []));
    const load = vi.fn(
      async () =>
        [{ discoverWallets, findWallet, readAnnouncement: vi.fn() }, connectModule] as never,
    );
    const s = createWalletSession(createScope(), {
      target: {} as Window,
      load,
      ...(o.dev
        ? {
            devSetup: () => ({
              accounts: [SATOSHI, HAL],
              rpcUrl: 'http://127.0.0.1:8545/',
              chainId: 31337,
            }),
            chooseDevAccount: vi.fn(async () => undefined),
            devPersona: { get: () => o.tabPersona, set: () => {} },
          }
        : {}),
      remembered: {
        get: () => stored,
        set: (v) => {
          stored = v;
        },
        clear: () => {
          stored = undefined;
        },
      },
    });
    return { s, load, findWallet, stored: () => stored };
  }
  const settled = (s: { state: { get(): { status: string } } }) =>
    vi.waitFor(() => expect(s.state.get().status).not.toBe('RESTORING'));

  it('a first visit (nothing remembered) loads no wallet code and asks no wallet', async () => {
    const { provider, calls } = grantingProvider([ACCOUNT]);
    const { s, load } = restoring({ found: option(provider) });
    expect(s.state.get()).toEqual({ status: 'DISCONNECTED' });
    await new Promise((r) => setTimeout(r, 0));
    expect(load).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('connecting remembers the wallet by rdns only; Disconnect forgets it', async () => {
    const { provider } = grantingProvider([ACCOUNT]);
    const { s, stored } = restoring({ found: option(provider) });
    await s.connect();
    expect(s.state.get()).toMatchObject({ status: 'CONNECTED', account: ACCOUNT });
    expect(stored()).toEqual({ rdns: 'test.u-1' });
    s.disconnect();
    expect(stored()).toBeUndefined();
  });

  it('after a reload the same wallet is asked silently (eth_accounts, no prompt) and restored', async () => {
    const { provider, calls } = grantingProvider([ACCOUNT]);
    const { s, findWallet } = restoring({ stored: { rdns: 'test.u-1' }, found: option(provider) });
    // Never "Connect" first: restoring from the very first render.
    expect(s.state.get()).toEqual({ status: 'RESTORING' });
    await settled(s);
    expect(findWallet).toHaveBeenCalledWith(expect.anything(), 'test.u-1', expect.anything());
    expect(s.state.get()).toMatchObject({ status: 'CONNECTED', account: ACCOUNT, chainId: 31337 });
    expect(calls).toEqual(['eth_accounts', 'eth_chainId']);
  });

  it('a wallet that no longer grants an account: signed out, and this device forgets it', async () => {
    const { provider, calls } = grantingProvider([]);
    const { s, stored } = restoring({ stored: { rdns: 'test.u-1' }, found: option(provider) });
    await settled(s);
    expect(s.state.get()).toEqual({ status: 'DISCONNECTED' });
    expect(stored()).toBeUndefined();
    expect(calls).toEqual(['eth_accounts']);
  });

  it('another account, or another chain, is shown as the wallet has it now', async () => {
    const { provider } = grantingProvider([HAL.address], '0x1');
    const { s, stored } = restoring({ stored: { rdns: 'test.u-1' }, found: option(provider) });
    await settled(s);
    expect(s.state.get()).toMatchObject({ status: 'CONNECTED', account: HAL.address, chainId: 1 });
    expect(stored()).toEqual({ rdns: 'test.u-1' });
  });

  it('a wallet not found now (disabled): signed out, still remembered for next time', async () => {
    const { s, stored } = restoring({ stored: { rdns: 'test.gone' } });
    await settled(s);
    expect(s.state.get()).toEqual({ status: 'DISCONNECTED' });
    expect(stored()).toEqual({ rdns: 'test.gone' });
  });

  it('Disconnect while restoring wins; the restore gives way and is forgotten', async () => {
    const { provider, calls } = grantingProvider([ACCOUNT]);
    const { s, stored } = restoring({ stored: { rdns: 'test.u-1' }, found: option(provider) });
    s.disconnect();
    await new Promise((r) => setTimeout(r, 10));
    expect(s.state.get()).toEqual({ status: 'DISCONNECTED' });
    expect(stored()).toBeUndefined();
    expect(calls).toEqual([]);
  });

  it('the dev accounts: the persona is remembered and restored, asking nothing', async () => {
    const { s, stored } = restoring({ dev: true });
    await s.connect();
    await s.chooseDev(HAL.address);
    expect(stored()).toEqual({ rdns: DEV_WALLET_RDNS, persona: HAL.address });
    const again = restoring({ dev: true, ...(stored() ? { stored: stored() } : {}) });
    await settled(again.s);
    expect(again.s.state.get()).toMatchObject({ status: 'CONNECTED', account: HAL.address });
  });

  it("the dev accounts: this tab's own persona comes before the device's", async () => {
    const { s } = restoring({
      dev: true,
      stored: { rdns: DEV_WALLET_RDNS, persona: HAL.address },
      tabPersona: SATOSHI.address,
    });
    await settled(s);
    expect(s.state.get()).toMatchObject({ status: 'CONNECTED', account: SATOSHI.address });
  });

  it('the dev accounts on a network that has none: signed out, still remembered', async () => {
    const { s, stored } = restoring({ stored: { rdns: DEV_WALLET_RDNS, persona: HAL.address } });
    await settled(s);
    expect(s.state.get()).toEqual({ status: 'DISCONNECTED' });
    expect(stored()).toEqual({ rdns: DEV_WALLET_RDNS, persona: HAL.address });
  });

  it('with nothing to remember with (a shared gateway origin), nothing is restored or kept', async () => {
    const { provider, calls } = grantingProvider([ACCOUNT]);
    const load = vi.fn(
      async () =>
        [
          { discoverWallets: async () => [option(provider)], readAnnouncement: vi.fn() },
          connectModule,
        ] as never,
    );
    const s = createWalletSession(createScope(), { target: {} as Window, load });
    expect(s.state.get()).toEqual({ status: 'DISCONNECTED' });
    await new Promise((r) => setTimeout(r, 0));
    expect(load).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it('reads only a well-formed remembered value', () => {
    expect(readRememberedWallet('{"rdns":"io.metamask"}')).toEqual({ rdns: 'io.metamask' });
    expect(readRememberedWallet(`{"rdns":"dev.efs.accounts","persona":"${HAL.address}"}`)).toEqual({
      rdns: 'dev.efs.accounts',
      persona: HAL.address,
    });
    for (const bad of [null, '', 'nope', '{}', '{"rdns":""}', '{"rdns":"x","persona":"0x1"}'])
      expect(readRememberedWallet(bad)).toBeUndefined();
  });
});
