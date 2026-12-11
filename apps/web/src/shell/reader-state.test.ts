import type { Efs, PinResult } from '@efs/sdk';
import { describe, expect, it, vi } from 'vitest';
import { createScope } from '../platform/scope.ts';
import type { EffectiveNetwork, NetworkDefinition } from '../platform/settings/model.ts';
import type { ReaderOpen } from '../session/reader.ts';
import { state } from '../state/signals.ts';
import type { NetworkState } from './network-state.ts';
import {
  createReaderSession,
  READER_POOL_CAP,
  type ReaderState,
  verifiedEfs,
} from './reader-state.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const DEFINITION: NetworkDefinition = {
  id: 'testnet',
  label: 'Testnet',
  chainId: 31337,
  core: '0xbfe0d63fe8bee7e225ed521756f9aa15f68e03c5',
  deployment: 'deployments/testnet.json',
  release: 'deployments/testnet-release.json',
  rpcs: [],
  ipfsGateways: [],
  arweaveGateways: [],
  swarmGateways: [],
};

function configured(rpcUrl = 'https://rpc.example.net/'): NetworkState {
  const network: EffectiveNetwork = {
    definition: DEFINITION,
    rpcs: [{ url: rpcUrl, enabled: true }],
    ipfsGateways: [],
    arweaveGateways: [],
    swarmGateways: [],
    customized: { rpcs: false, gateways: false },
  };
  return { status: 'CONFIGURED', network, endpointLabel: new URL(rpcUrl).origin };
}

const pinResult = (status: 'VERIFIED' | 'UNKNOWN'): PinResult =>
  status === 'VERIFIED'
    ? ({ kind: 'efs.pin', status, evidence: { attempts: [], requests: 1 } } as unknown as PinResult)
    : {
        kind: 'efs.pin',
        status,
        reason: { code: 'RPC_UNAVAILABLE', retry: 'transient' },
        evidence: { attempts: [], requests: 1 },
      };

/** A fake SDK instance whose pin answers come from a queue. */
function fakeEfs(answers: Array<'VERIFIED' | 'UNKNOWN'>) {
  const pin = vi.fn(async () => pinResult(answers.shift() ?? 'VERIFIED'));
  return { efs: { pin } as unknown as Efs, pin };
}

function setup(open: (network: EffectiveNetwork) => Promise<ReaderOpen>) {
  const network = state<NetworkState>({ status: 'NONE' });
  const publisherLocations = state(false);
  const scope = createScope();
  const openReader = vi.fn(
    async (n: EffectiveNetwork, _b?: string, _s?: AbortSignal, _f?: unknown, _o?: unknown) =>
      open(n),
  );
  const session = createReaderSession(network, 'https://site.example/', scope, {
    load: async () => ({
      openReader,
      withLensList: (d: unknown) => d,
      siteLensOf: () => [],
      ALLOWED_LOCATION_SCHEMES: ['ipfs', 'ar', 'bzz', 'data', 'web3'],
    }),
    publisherLocations,
  });
  const seen: string[] = [];
  const record = () => seen.push(session.state.get().status);
  return { network, publisherLocations, scope, session, openReader, seen, record };
}

describe('createReaderSession', () => {
  it('stays off without a usable network, then opens and pins', async () => {
    const { efs, pin } = fakeEfs(['VERIFIED']);
    const { network, session, scope } = setup(async () => ({ status: 'READY', efs }));
    await tick();
    expect(session.state.get()).toEqual({ status: 'OFF' });
    network.set(configured());
    await tick();
    await tick();
    const now = session.state.get();
    expect(now.status).toBe('PINNED');
    expect(verifiedEfs(now)).toBe(efs);
    expect(pin).toHaveBeenCalledTimes(1);
    scope.dispose();
  });

  it('rebuilds only when the SDK configuration changes', async () => {
    const { efs } = fakeEfs(['VERIFIED', 'VERIFIED']);
    const { network, openReader, scope } = setup(async () => ({ status: 'READY', efs }));
    network.set(configured());
    await tick();
    network.set(configured()); // equal configuration, new object
    await tick();
    expect(openReader).toHaveBeenCalledTimes(1);
    network.set(configured('http://127.0.0.1:8545/'));
    await tick();
    expect(openReader).toHaveBeenCalledTimes(2);
    expect(openReader.mock.calls[1]?.[0].rpcs[0]?.url).toBe('http://127.0.0.1:8545/');
    network.set({ status: 'NONE' });
    await tick();
    expect(openReader).toHaveBeenCalledTimes(2);
    scope.dispose();
  });

  it("a change of the person's own view is one new session, read once; the same list is none", async () => {
    const { efs } = fakeEfs(['VERIFIED', 'VERIFIED', 'VERIFIED']);
    const { network, openReader, session, scope } = setup(async () => ({
      status: 'READY',
      efs,
      siteLens: ['0x01'],
    }));
    const withLens = (myLens?: readonly string[]): NetworkState => {
      const now = configured();
      return now.status === 'CONFIGURED'
        ? { ...now, network: { ...now.network, ...(myLens ? { myLens } : {}) } }
        : now;
    };
    network.set(withLens());
    await tick();
    await tick();
    const mine = [`0x${'22'.repeat(32)}`];
    network.set(withLens(mine));
    network.set(withLens(mine)); // the same list again: nothing new
    await tick();
    await tick();
    expect(openReader).toHaveBeenCalledTimes(2);
    expect(openReader.mock.calls[1]?.[0].myLens).toEqual(mine);
    const now = session.state.get();
    expect(now.status === 'PINNED' && now.siteLens).toEqual(['0x01']);
    // Reset: back to the site's view, one more session.
    network.set(withLens());
    await tick();
    expect(openReader).toHaveBeenCalledTimes(3);
    scope.dispose();
  });

  it('rebuilds with publisher locations when the person turns them on', async () => {
    const { efs } = fakeEfs(['VERIFIED', 'VERIFIED']);
    const { network, publisherLocations, openReader, scope } = setup(async () => ({
      status: 'READY',
      efs,
    }));
    network.set(configured());
    await tick();
    publisherLocations.set(true);
    await tick();
    expect(openReader).toHaveBeenCalledTimes(2);
    expect(openReader.mock.calls[1]?.[4]).toEqual({
      publisherLocations: true,
      // And the gateway activity watcher, so the Preview can name the gateways it waits on.
      watchGateways: expect.any(Function),
    });
    scope.dispose();
  });

  it('never offers an SDK instance for reads unless the pin is VERIFIED; retry re-pins', async () => {
    const { efs, pin } = fakeEfs(['UNKNOWN', 'VERIFIED']);
    const { network, session, scope } = setup(async () => ({ status: 'READY', efs }));
    network.set(configured());
    await tick();
    await tick();
    let now: ReaderState = session.state.get();
    expect(now).toMatchObject({ status: 'PINNED', pin: { status: 'UNKNOWN' } });
    expect(verifiedEfs(now)).toBeUndefined();
    session.retry();
    await tick();
    now = session.state.get();
    expect(verifiedEfs(now)).toBe(efs);
    expect(pin).toHaveBeenCalledTimes(2);
    scope.dispose();
  });

  it('reports a bad deployment document as such, and retry opens again', async () => {
    let answer: ReaderOpen = { status: 'DEPLOYMENT_INVALID' };
    const { efs } = fakeEfs(['VERIFIED']);
    const { network, session, openReader, scope } = setup(async () => answer);
    network.set(configured());
    await tick();
    expect(session.state.get()).toEqual({ status: 'DEPLOYMENT_INVALID' });
    answer = { status: 'READY', efs };
    session.retry();
    await tick();
    await tick();
    expect(openReader).toHaveBeenCalledTimes(2);
    expect(session.state.get().status).toBe('PINNED');
    scope.dispose();
  });

  it('shows LOAD_FAILED when the SDK chunk does not load; retry reloads the page', async () => {
    const network = state<NetworkState>(configured());
    const scope = createScope();
    const reload = vi.fn();
    const load = vi.fn(() =>
      Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
    );
    const session = createReaderSession(network, 'https://site.example/', scope, { load, reload });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    await tick();
    await tick();
    expect(session.state.get()).toEqual({ status: 'LOAD_FAILED' });
    session.retry();
    // A failed import is cached by the browser: only a reload can retry it.
    expect(reload).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledTimes(1);
    error.mockRestore();
    scope.dispose();
  });

  it('a superseded open never overwrites the newer one', async () => {
    const slow = fakeEfs(['VERIFIED']);
    const fast = fakeEfs(['VERIFIED']);
    let release: (value: ReaderOpen) => void = () => {};
    const { network, session, scope } = setup((n) =>
      n.rpcs[0]?.url === 'https://slow.example/'
        ? new Promise<ReaderOpen>((resolve) => {
            release = resolve;
          })
        : Promise.resolve({ status: 'READY', efs: fast.efs }),
    );
    network.set(configured('https://slow.example/'));
    await tick();
    network.set(configured('https://fast.example/'));
    await tick();
    await tick();
    release({ status: 'READY', efs: slow.efs });
    await tick();
    expect(verifiedEfs(session.state.get())).toBe(fast.efs);
    expect(slow.pin).not.toHaveBeenCalled();
    scope.dispose();
  });
});

/** A configured network that is its own drive: its own id, chain and deployment. */
function drive(id: string, rpcUrl = `https://${id}.example/`): NetworkState {
  const definition: NetworkDefinition = {
    ...DEFINITION,
    id,
    label: id,
    deployment: `deployments/${id}.json`,
  };
  const network: EffectiveNetwork = {
    definition,
    rpcs: [{ url: rpcUrl, enabled: true }],
    ipfsGateways: [],
    arweaveGateways: [],
    swarmGateways: [],
    customized: { rpcs: false, gateways: false },
  };
  return { status: 'CONFIGURED', network, endpointLabel: new URL(rpcUrl).origin };
}

/** A pool over drives whose SDK instances (one per open) are kept by network id, with their aborts. */
function pool(cap?: number) {
  const network = state<NetworkState>({ status: 'NONE' });
  const scope = createScope();
  const made: { id: string; efs: Efs; pin: ReturnType<typeof vi.fn>; signal: AbortSignal }[] = [];
  const openReader = vi.fn(async (n: EffectiveNetwork, _b: string, signal: AbortSignal) => {
    const { efs, pin } = fakeEfs([]);
    made.push({ id: n.definition.id, efs, pin, signal });
    return { status: 'READY', efs } as ReaderOpen;
  });
  const session = createReaderSession(network, 'https://site.example/', scope, {
    load: async () => ({
      openReader,
      withLensList: (d: unknown) => d,
      siteLensOf: () => [],
      ALLOWED_LOCATION_SCHEMES: ['ipfs', 'ar', 'bzz', 'data', 'web3'],
    }),
    ...(cap === undefined ? {} : { cap }),
  });
  const opens = (id: string) => made.filter((m) => m.id === id);
  const go = async (id: string) => {
    network.set(drive(id));
    await tick();
    await tick();
  };
  return { network, scope, session, openReader, made, opens, go };
}

describe('the reader pool', () => {
  it('states its cap, with its reason beside it', () => {
    expect(READER_POOL_CAP).toBe(4);
  });

  it('keeps a drive pinned: going back is in view at once, with no second open or pin', async () => {
    const { network, session, opens, go, scope } = pool();
    await go('a');
    const a = opens('a')[0];
    expect(verifiedEfs(session.state.get())).toBe(a?.efs);
    await go('b');
    expect(verifiedEfs(session.state.get())).toBe(opens('b')[0]?.efs);
    // Back to a: the same instance, in view in the same task (no OPENING in between).
    network.set(drive('a'));
    expect(verifiedEfs(session.state.get())).toBe(a?.efs);
    await tick();
    expect(opens('a')).toHaveLength(1);
    expect(a?.pin).toHaveBeenCalledTimes(1);
    scope.dispose();
  });

  it('a drive never opened is OPENING at once, never the drive left behind', async () => {
    const { network, session, go, scope } = pool();
    await go('a');
    network.set(drive('b'));
    expect(session.state.get()).toEqual({ status: 'OPENING' });
    scope.dispose();
  });

  it('pushes out the drive longest out of view beyond its cap, and aborts its session', async () => {
    const { opens, go, scope } = pool(2);
    await go('a');
    await go('b');
    await go('a');
    await go('c');
    // b was out of view longest (a came back after it): b goes, a stays.
    expect(opens('b')[0]?.signal.aborted).toBe(true);
    expect(opens('a')[0]?.signal.aborted).toBe(false);
    await go('a');
    expect(opens('a')).toHaveLength(1);
    await go('b');
    expect(opens('b')).toHaveLength(2);
    scope.dispose();
  });

  it('never pushes out the drive in view, even at a cap of one', async () => {
    const { session, opens, go, scope } = pool(1);
    await go('a');
    await go('b');
    expect(opens('a')[0]?.signal.aborted).toBe(true);
    expect(verifiedEfs(session.state.get())).toBe(opens('b')[0]?.efs);
    scope.dispose();
  });

  it('a drive whose endpoints change is opened again, and its old session aborted', async () => {
    const { network, opens, go, scope } = pool();
    await go('a');
    network.set(drive('a', 'https://other.example/'));
    await tick();
    await tick();
    expect(opens('a')).toHaveLength(2);
    expect(opens('a')[0]?.signal.aborted).toBe(true);
    scope.dispose();
  });

  it('a drive left mid-open keeps opening in the pool, and is in view pinned when back', async () => {
    const { network, session, opens, go, scope } = pool();
    network.set(drive('a'));
    await tick();
    await go('b');
    await tick();
    expect(opens('a')[0]?.signal.aborted).toBe(false);
    network.set(drive('a'));
    expect(verifiedEfs(session.state.get())).toBe(opens('a')[0]?.efs);
    scope.dispose();
  });

  it("journalEfs: the pool's instance when it holds the drive, else one opened and not kept", async () => {
    const { session, opens, go, openReader, scope } = pool();
    await go('a');
    const a = drive('a') as Extract<NetworkState, { status: 'CONFIGURED' }>;
    const b = drive('b') as Extract<NetworkState, { status: 'CONFIGURED' }>;
    const signal = new AbortController().signal;
    expect(await session.journalEfs(a.network, signal)).toBe(opens('a')[0]?.efs);
    expect(openReader).toHaveBeenCalledTimes(1);
    const other = await session.journalEfs(b.network, signal);
    expect(other).toBe(opens('b')[0]?.efs);
    // Opened for the journal only: never pinned, never kept.
    expect(opens('b')[0]?.pin).not.toHaveBeenCalled();
    await session.journalEfs(b.network, signal);
    expect(opens('b')).toHaveLength(2);
    scope.dispose();
  });
});
