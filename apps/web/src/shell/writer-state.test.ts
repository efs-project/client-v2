import type { Efs } from '@efs/sdk';
import { describe, expect, it, vi } from 'vitest';
import type { WalletOption } from '../platform/wallet/discovery.ts';
import { computed, state } from '../state/signals.ts';
import type { NetworkState } from './network-state.ts';
import type { ReaderState } from './reader-state.ts';
import type { WalletState } from './wallet-state.ts';
import { createWriterSession } from './writer-state.ts';

const efs = {} as Efs;
const verified: ReaderState = { status: 'PINNED', efs, pin: { status: 'VERIFIED' } as never };
const ACCOUNT = `0x${'ab'.repeat(20)}`;
const option = (): WalletOption => ({
  uuid: 'u',
  name: 'W',
  icon: '',
  rdns: 'w',
  provider: { request: vi.fn() },
});
const connected = (chainId = 31337, o = option(), account = ACCOUNT): WalletState => ({
  status: 'CONNECTED',
  option: o,
  account,
  chainId,
});
const network = (chainId = 31337): NetworkState =>
  ({ status: 'CONFIGURED', network: { definition: { chainId } }, endpointLabel: 'x' }) as never;

function setup({ sharedGateway = false, locks = true } = {}) {
  const reader = state<ReaderState>({ status: 'OFF' });
  const wallet = state<WalletState>({ status: 'DISCONNECTED' });
  const net = state<NetworkState>(network());
  const sent: string[] = [];
  const createWriter = vi.fn(async (_efs: unknown, config: { authorizer: unknown }) => ({
    account: ACCOUNT,
    config,
    runSequence: async () => sent.push('runSequence'),
    resume: async () => sent.push('resume'),
  }));
  const journals: { crossContext: boolean }[] = [];
  const loadJournal = vi.fn(
    async () =>
      ({
        indexedDbJournal: () => {
          const j = { name: 'journal', crossContext: locks, close: () => {} };
          journals.push(j);
          return j;
        },
      }) as never,
  );
  const session = createWriterSession(reader, wallet, net, {
    loadActions: async () => ({ createWriter }) as never,
    loadJournal,
    sharedGateway,
  });
  return { reader, wallet, net, session, createWriter, sent, journals, loadJournal };
}

describe('createWriterSession', () => {
  it("knows crossContext only from the first writer's own journal: none before, none on a shared gateway", async () => {
    for (const locks of [true, false]) {
      const one = setup({ locks });
      // Boot, a verified session, a connected wallet: no journal is made, nothing is known.
      one.reader.set(verified);
      one.wallet.set(connected(31337));
      await Promise.resolve();
      expect(one.loadJournal).not.toHaveBeenCalled();
      expect(one.session.crossContext.get()).toBeUndefined();
      // The first writer (a save prepared) makes the journal, and the session says what it says.
      await one.session.writer();
      expect(one.journals).toHaveLength(1);
      expect(one.session.crossContext.get()).toBe(locks);
    }
    const gateway = setup({ sharedGateway: true });
    gateway.reader.set(verified);
    gateway.wallet.set(connected(31337));
    expect(await gateway.session.writer()).toBeUndefined();
    expect(gateway.loadJournal).not.toHaveBeenCalled();
    expect(gateway.session.crossContext.get()).toBeUndefined();
  });

  it('every writer it hands out refuses to send unless its own journal is crossContext', async () => {
    const none = setup({ locks: false });
    none.reader.set(verified);
    none.wallet.set(connected(31337));
    const writer = await none.session.writer();
    await expect(writer?.runSequence([])).rejects.toMatchObject({ name: 'CrossContextRefusal' });
    await expect(writer?.resume(`0x${'11'.repeat(32)}`)).rejects.toMatchObject({
      name: 'CrossContextRefusal',
    });
    expect(none.sent).toEqual([]);
    // The writer's journal is the one it was given, and the one the guard reads.
    expect(none.createWriter.mock.calls[0]?.[1]).toMatchObject({
      journal: { crossContext: false },
    });

    const shared = setup();
    shared.reader.set(verified);
    shared.wallet.set(connected(31337));
    const ok = await shared.session.writer();
    await ok?.runSequence([]);
    await ok?.resume(`0x${'11'.repeat(32)}`);
    expect(shared.sent).toEqual(['runSequence', 'resume']);
  });

  it('is available only with a verified session, a connected wallet and the same chain', async () => {
    const { reader, wallet, net, session, createWriter } = setup();
    expect(session.availability.get()).toEqual({ status: 'NO_SESSION' });
    reader.set(verified);
    expect(session.availability.get()).toEqual({ status: 'NO_WALLET' });
    wallet.set(connected(1));
    expect(session.availability.get()).toEqual({ status: 'WRONG_CHAIN', wanted: 31337, actual: 1 });
    expect(await session.writer()).toBeUndefined();
    expect(createWriter).not.toHaveBeenCalled();
    wallet.set(connected(31337));
    expect(session.availability.get()).toEqual({ status: 'READY', account: ACCOUNT });
    net.set(network(11155111));
    expect(session.availability.get().status).toBe('WRONG_CHAIN');
  });

  it('creates one writer per session, wallet and account, with the eip1193 direct profile', async () => {
    const { reader, wallet, session, createWriter } = setup();
    const o = option();
    reader.set(verified);
    wallet.set(connected(31337, o));
    const first = await session.writer();
    expect(await session.writer()).toBe(first);
    expect(createWriter).toHaveBeenCalledTimes(1);
    expect(createWriter.mock.calls[0]?.[1]).toMatchObject({
      authorizer: { kind: 'eip1193', profile: 'direct', provider: o.provider, account: ACCOUNT },
    });
    wallet.set(connected(31337, o, `0x${'cd'.repeat(20)}`));
    await session.writer();
    expect(createWriter).toHaveBeenCalledTimes(2);
    wallet.set(connected(31337, option(), `0x${'cd'.repeat(20)}`));
    await session.writer();
    expect(createWriter).toHaveBeenCalledTimes(3);
  });

  describe('readingAccount: who is reading, whatever network the wallet is on', () => {
    it('is the connected account on another chain, where saving says WRONG_CHAIN', () => {
      const { reader, wallet, session } = setup();
      reader.set(verified);
      wallet.set(connected(1));
      expect(session.availability.get().status).toBe('WRONG_CHAIN');
      expect(session.readingAccount.get()).toBe(ACCOUNT);
    });

    it('is the connected account on the files chain too (READY)', () => {
      const { reader, wallet, session } = setup();
      reader.set(verified);
      wallet.set(connected(31337));
      expect(session.readingAccount.get()).toBe(ACCOUNT);
    });

    it('is undefined with no wallet connected (NO_WALLET), and after a disconnect', () => {
      const { reader, wallet, session } = setup();
      reader.set(verified);
      expect(session.availability.get().status).toBe('NO_WALLET');
      expect(session.readingAccount.get()).toBeUndefined();
      wallet.set(connected(1));
      wallet.set({ status: 'DISCONNECTED' });
      expect(session.readingAccount.get()).toBeUndefined();
    });

    it('is undefined on a shared gateway, even with a wallet connected', () => {
      const { reader, wallet, session } = setup({ sharedGateway: true });
      reader.set(verified);
      wallet.set(connected(31337));
      expect(session.availability.get().status).toBe('SHARED_GATEWAY');
      expect(session.readingAccount.get()).toBeUndefined();
    });

    it('does not change on a network switch: nothing keyed on it reads again', () => {
      const { reader, wallet, session } = setup();
      reader.set(verified);
      const o = option();
      wallet.set(connected(31337, o));
      const seen: (string | undefined)[] = [];
      const follower = computed(() => {
        seen.push(session.readingAccount.get());
        return seen.length;
      });
      follower.get();
      wallet.set(connected(1, o));
      follower.get();
      wallet.set(connected(31337, o));
      follower.get();
      expect(seen).toEqual([ACCOUNT]);
      wallet.set(connected(1, o, `0x${'cd'.repeat(20)}`));
      follower.get();
      expect(seen).toEqual([ACCOUNT, `0x${'cd'.repeat(20)}`]);
    });

    it('the same address in another case is the same value, and notifies no one', () => {
      const { reader, wallet, session } = setup();
      reader.set(verified);
      const o = option();
      wallet.set(connected(31337, o));
      const seen: (string | undefined)[] = [];
      const follower = computed(() => {
        seen.push(session.readingAccount.get());
        return seen.length;
      });
      follower.get();
      // After a network switch the wallet reports it checksummed (upper-case letters here).
      const otherCase = `0x${'AB'.repeat(20)}`;
      wallet.set(connected(1, o, otherCase));
      follower.get();
      expect(session.readingAccount.get()).toBe(ACCOUNT);
      expect(seen).toEqual([ACCOUNT]);
      // The save check still follows the wallet's own form (the writer signs with it).
      wallet.set(connected(31337, o, otherCase));
      expect(session.availability.get()).toEqual({ status: 'READY', account: otherCase });
      follower.get();
      expect(seen).toEqual([ACCOUNT]);
    });
  });
});
