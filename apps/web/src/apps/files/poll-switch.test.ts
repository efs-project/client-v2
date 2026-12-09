import { describe, expect, it } from 'vitest';
import type { SwitchOutcome } from '../../shell/wallet-state.ts';
import type { Elsewhere } from './poll-model.ts';
import { type SwitchHost, walletOnCountChain } from './poll-switch.ts';

const COUNT = 5234;
const ADD = {
  chainId: '0x1472',
  chainName: 'Humanode',
  nativeCurrency: { name: 'Humanode', symbol: 'HMND', decimals: 18 },
  rpcUrls: ['https://rpc.example/'],
} as const;
const elsewhere = (add = true): Elsewhere => ({
  reader: { kind: 'biomapper.countReader', chainId: COUNT },
  chainId: COUNT,
  network: 'Humanode',
  ...(add ? { add: ADD } : {}),
});
const WALLET = { provider: { request: async () => null }, account: '0xabc' } as never;

/** A wallet: on `chain`; each switch and add answers from the lists, and may move it. */
function fakeHost(o: {
  on?: number;
  switches?: SwitchOutcome[];
  adds?: SwitchOutcome[];
  /** Moves to the count chain when a switch or add answers SWITCHED (chainChanged). */
  moves?: boolean;
}) {
  let chain = o.on ?? 1;
  const calls: string[] = [];
  const host: SwitchHost = {
    walletOn: (id) => (id === chain ? WALLET : undefined),
    switchWallet: async (id) => {
      calls.push(`switch ${id}`);
      const r = o.switches?.shift() ?? 'ERROR';
      if (r === 'SWITCHED' && o.moves) chain = id;
      return r;
    },
    addWalletChain: async (add) => {
      calls.push(`add ${add.chainId}`);
      const r = o.adds?.shift() ?? 'ERROR';
      if (r === 'SWITCHED' && o.moves) chain = Number(add.chainId);
      return r;
    },
  };
  return { host, calls };
}

const run = (host: SwitchHost, e = elsewhere(), still = () => true) => {
  let slept = 0;
  const switching: number[] = [];
  return walletOnCountChain(host, e, {
    still,
    onSwitching: () => switching.push(1),
    sleep: async (ms) => {
      slept += ms;
    },
    waitMs: 1000,
    stepMs: 100,
  }).then((r) => ({ r, slept, switching: switching.length }));
};

describe('getting the wallet onto the count chain before a vote', () => {
  it('on it already: the wallet as it is, never asked', async () => {
    const { host, calls } = fakeHost({ on: COUNT });
    const { r, switching } = await run(host);
    expect(r).toEqual({ status: 'ON', wallet: WALLET });
    expect(calls).toEqual([]);
    expect(switching).toBe(0);
  });

  it('switched: the wallet once its chainChanged arrives', async () => {
    const { host, calls } = fakeHost({ switches: ['SWITCHED'], moves: true });
    const { r, switching } = await run(host);
    expect(r).toEqual({ status: 'ON', wallet: WALLET });
    expect(calls).toEqual([`switch ${COUNT}`]);
    expect(switching).toBe(1);
  });

  it('approved but no chainChanged: waits its time, then says it did not switch (never assumed)', async () => {
    const { host } = fakeHost({ switches: ['SWITCHED'], moves: false });
    const { r, slept } = await run(host);
    expect(r).toEqual({
      status: 'SAID',
      message: 'files.poll.notSwitched',
      values: { network: 'Humanode' },
    });
    expect(slept).toBe(1000);
  });

  it('refused: said, nothing more asked', async () => {
    const { host, calls } = fakeHost({ switches: ['REFUSED'] });
    expect((await run(host)).r).toMatchObject({
      status: 'SAID',
      message: 'files.poll.notSwitched',
    });
    expect(calls).toEqual([`switch ${COUNT}`]);
  });

  it('pending (a request already open in the wallet): "look at your wallet"', async () => {
    const { host } = fakeHost({ switches: ['PENDING'] });
    expect((await run(host)).r).toMatchObject({ message: 'files.poll.switchPending' });
  });

  it('unknown chain, then added: asked to add the chain, then the wallet on it', async () => {
    const { host, calls } = fakeHost({
      switches: ['UNKNOWN_CHAIN'],
      adds: ['SWITCHED'],
      moves: true,
    });
    expect((await run(host)).r).toEqual({ status: 'ON', wallet: WALLET });
    expect(calls).toEqual([`switch ${COUNT}`, 'add 0x1472']);
  });

  it('unknown chain, add refused: says it was not added', async () => {
    const { host } = fakeHost({ switches: ['UNKNOWN_CHAIN'], adds: ['REFUSED'] });
    expect((await run(host)).r).toMatchObject({ message: 'files.poll.notAdded' });
  });

  it('unknown chain, add pending: "look at your wallet"', async () => {
    const { host } = fakeHost({ switches: ['UNKNOWN_CHAIN'], adds: ['PENDING'] });
    expect((await run(host)).r).toMatchObject({ message: 'files.poll.switchPending' });
  });

  it('unknown chain and nothing to add (no currency or https RPC in the config): add it yourself', async () => {
    const { host, calls } = fakeHost({ switches: ['UNKNOWN_CHAIN'] });
    expect((await run(host, elsewhere(false))).r).toMatchObject({
      message: 'files.poll.unknownNetwork',
    });
    expect(calls).toEqual([`switch ${COUNT}`]);
  });

  it('the person moved to another poll while the wallet was asked: nothing more, nothing said', async () => {
    let shown = true;
    const { host, calls } = fakeHost({
      switches: ['UNKNOWN_CHAIN'],
      adds: ['SWITCHED'],
      moves: true,
    });
    const switchWallet = host.switchWallet;
    host.switchWallet = async (id) => {
      const r = await switchWallet(id);
      shown = false; // another folder opened while the switch prompt was up
      return r;
    };
    expect((await run(host, elsewhere(), () => shown)).r).toEqual({ status: 'GONE' });
    // Not asked to add for a poll no longer shown.
    expect(calls).toEqual([`switch ${COUNT}`]);
  });

  it('moved on while waiting for chainChanged: GONE, never the wallet for the old poll', async () => {
    let shown = true;
    const { host } = fakeHost({ switches: ['SWITCHED'], moves: false });
    const r = await walletOnCountChain(host, elsewhere(), {
      still: () => shown,
      sleep: async () => {
        shown = false;
      },
      waitMs: 1000,
      stepMs: 100,
    });
    expect(r).toEqual({ status: 'GONE' });
  });

  it('moved on before anything was asked: GONE, the wallet never asked', async () => {
    const { host, calls } = fakeHost({ switches: ['SWITCHED'] });
    expect((await run(host, elsewhere(), () => false)).r).toEqual({ status: 'GONE' });
    expect(calls).toEqual([]);
  });
});
