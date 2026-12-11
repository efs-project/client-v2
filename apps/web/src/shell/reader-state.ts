// The tab's reader sessions: one SDK instance per network (drive) visited, opened lazily and
// pinned before anything is read through it, and kept in a small pool, so going back to a drive
// is instant (no second open or pin). `state` is always the network in view's; the others wait
// and read nothing. A network's session is rebuilt when its endpoint lists change (creation does
// no I/O; the SDK caches nothing across instances). Created by boot and passed explicitly; there
// is no module-level instance.
//
// Only `import type` from the SDK appears here: the SDK itself loads with session/reader.ts,
// a lazy chunk, so it never enters the startup set.

import type { Efs, PinResult } from '@efs/sdk';
import type { OwnerScope } from '../platform/scope.ts';
import { CARRIERS, gatewaysOf } from '../platform/settings/carriers.ts';
import type { EffectiveNetwork } from '../platform/settings/model.ts';
import type { MyLensTooLong, ReaderOpen } from '../session/reader.ts';
import { effect } from '../state/effect.ts';
import { computed, type ReadonlySignal, type Signal, state } from '../state/signals.ts';
import { createGatewayActivity, type GatewayActivity } from './gateway-activity.ts';
import type { NetworkState } from './network-state.ts';

export type ReaderState =
  /** No usable network (none configured, config invalid, or every RPC turned off). */
  | { readonly status: 'OFF' }
  /** Loading the SDK and the deployment document. */
  | { readonly status: 'OPENING' }
  /**
   * Verifying the deployment against the chain. Nothing is read before this settles. `siteLens`:
   * this site's view without the person's own list (the lens editor's Reset), when known.
   */
  | {
      readonly status: 'PINNING';
      readonly efs: Efs;
      readonly siteLens?: readonly string[];
      /** The person's own list is too long to read: this site's view is read (openReader). */
      readonly myLensTooLong?: MyLensTooLong;
    }
  /** Pinned: `pin.status` says whether reads may be trusted (only VERIFIED). */
  | {
      readonly status: 'PINNED';
      readonly efs: Efs;
      readonly pin: PinResult;
      readonly siteLens?: readonly string[];
      readonly myLensTooLong?: MyLensTooLong;
    }
  | Exclude<ReaderOpen, { readonly status: 'READY' }>
  /** The SDK's chunk didn't load (blocked or offline). */
  | { readonly status: 'LOAD_FAILED' };

export interface ReaderSession {
  /** The network in view's session. */
  readonly state: ReadonlySignal<ReaderState>;
  /** The gateway requests its reads have made (the Preview's progress and failure words). */
  readonly gateways: GatewayActivity;
  /**
   * Tries again after an UNKNOWN pin or a failed open, with the same configuration. After
   * LOAD_FAILED it reloads the page: browsers keep a failed module fetch, so re-importing in the
   * same page can never succeed.
   */
  retry(): void;
  /**
   * An SDK instance for `network`, for work that reads only this browser's save journal (the
   * saves banner's "N open on <chain>"): the pool's own when it holds one, else one opened for
   * this call and not kept. Never pinned here, so nothing is asked of the network's RPC.
   * Undefined when it can't be opened (its deployment document is missing or refused).
   */
  journalEfs(network: EffectiveNetwork, signal: AbortSignal): Promise<Efs | undefined>;
}

type Loader = () => Promise<typeof import('../session/reader.ts')>;

export interface ReaderSessionOptions {
  readonly load?: Loader;
  readonly reload?: () => void;
  /** The person's "also fetch from publishers' own addresses" setting. */
  readonly publisherLocations?: ReadonlySignal<boolean>;
  /** How many sessions the pool keeps (default READER_POOL_CAP). */
  readonly cap?: number;
}

/**
 * How many networks' sessions the pool keeps, the one in view included. Each holds an SDK
 * instance with its in-memory caches: verified bytes up to 32 MiB each (the SDK's memoryByteStore
 * default), so four bound a tab at about 128 MiB of them, and sites set up one to three networks
 * today. Raise it when a site lists more that people move between: a drive pushed out is only
 * opened and pinned again when it is next opened, nothing worse. The session in view is never
 * pushed out.
 */
export const READER_POOL_CAP = 4;

/** Everything the SDK is configured from, so an unrelated settings change doesn't rebuild it. */
function configKey(network: EffectiveNetwork): string {
  const { definition, rpcs } = network;
  const urls = (list: readonly { url: string; label?: string }[]) =>
    list.map((e) => [e.url, e.label ?? '']);
  return JSON.stringify([
    definition.id,
    definition.chainId,
    definition.deployment,
    // The person's own view is the SDK's default Lens: a change of it is a new session, read once.
    network.myLens ?? null,
    urls(rpcs),
    ...CARRIERS.map((c) => urls(gatewaysOf(network, c))),
  ]);
}

/** One network's session in the pool. */
interface Entry {
  /** Its configuration (configKey and the publisher setting): a change is a new session. */
  readonly key: string;
  readonly network: EffectiveNetwork;
  readonly publisher: boolean;
  readonly state: Signal.State<ReaderState>;
  /** Owns its open and pin: disposed when it is pushed out or opened again. */
  run: OwnerScope;
  /** When it was last in view (larger is later): the pool pushes out the oldest first. */
  used: number;
}

/** What the network in view asks of the pool. */
interface Wanted {
  readonly key: string;
  readonly network: EffectiveNetwork;
  readonly publisher: boolean;
}

const OFF: ReaderState = { status: 'OFF' };
const OPENING: ReaderState = { status: 'OPENING' };

export function createReaderSession(
  network: ReadonlySignal<NetworkState>,
  base: string,
  scope: OwnerScope,
  {
    load = () => import('../session/reader.ts'),
    reload = () => location.reload(),
    publisherLocations = { get: () => false },
    cap = READER_POOL_CAP,
  }: ReaderSessionOptions = {},
): ReaderSession {
  const gateways = createGatewayActivity();
  const entries = state<ReadonlyMap<string, Entry>>(new Map());
  let tick = 0;

  const wanted = computed<Wanted | undefined>(
    () => {
      const now = network.get();
      if (now.status !== 'CONFIGURED') return undefined;
      const publisher = publisherLocations.get();
      return { key: `${configKey(now.network)}|${publisher}`, network: now.network, publisher };
    },
    { equals: (a, b) => a?.key === b?.key },
  );

  // The network in view's session, read straight from the pool: a drive kept there is in view
  // the moment its route is, never for a moment the one left behind. One not opened yet is
  // OPENING until the effect below starts it.
  const current = computed<ReaderState>(() => {
    const w = wanted.get();
    if (!w) return OFF;
    return entries.get().get(w.key)?.state.get() ?? OPENING;
  });

  const pin = async (
    entry: Entry,
    efs: Efs,
    run: OwnerScope,
    siteLens: readonly string[] | undefined,
    myLensTooLong?: MyLensTooLong,
  ): Promise<void> => {
    const site = { ...(siteLens ? { siteLens } : {}), ...(myLensTooLong ? { myLensTooLong } : {}) };
    entry.state.set({ status: 'PINNING', efs, ...site });
    const result = await efs.pin({ signal: run.signal });
    if (!run.signal.aborted) entry.state.set({ status: 'PINNED', efs, pin: result, ...site });
  };

  const open = (entry: Entry): void => {
    entry.run.dispose();
    const run = scope.child();
    entry.run = run;
    entry.state.set(OPENING);
    void (async () => {
      try {
        const module = await load();
        const opened = await module.openReader(entry.network, base, run.signal, fetch, {
          publisherLocations: entry.publisher,
          watchGateways: gateways.watch,
        });
        if (run.signal.aborted) return;
        if (opened.status !== 'READY') {
          entry.state.set(opened);
          return;
        }
        await pin(entry, opened.efs, run, opened.siteLens, opened.myLensTooLong);
      } catch (error) {
        if (run.signal.aborted) return;
        console.error(error);
        entry.state.set({ status: 'LOAD_FAILED' });
      }
    })();
  };

  /** The session for `w`, opened if the pool has none; then the pool is kept within its cap. */
  const show = (w: Wanted): void => {
    const pool = new Map(entries.get());
    let entry = pool.get(w.key);
    if (!entry) {
      entry = {
        key: w.key,
        network: w.network,
        publisher: w.publisher,
        state: state<ReaderState>(OPENING),
        run: scope.child(),
        used: 0,
      };
      pool.set(w.key, entry);
      open(entry);
    }
    const inView = entry;
    inView.used = ++tick;
    const drop = (e: Entry) => {
      e.run.dispose();
      pool.delete(e.key);
    };
    // The same network under an older configuration (its endpoints changed): never read again.
    for (const e of [...pool.values()]) {
      if (e !== inView && e.network.definition.id === w.network.definition.id) drop(e);
    }
    const oldestFirst = [...pool.values()]
      .filter((e) => e !== inView)
      .sort((a, b) => a.used - b.used);
    while (pool.size > Math.max(1, cap)) {
      const oldest = oldestFirst.shift();
      if (!oldest) break;
      drop(oldest);
    }
    entries.set(pool);
  };

  effect(scope, () => {
    const w = wanted.get();
    if (!w) return;
    // Signal writes happen outside the effect's own evaluation; a newer route gets its own run.
    queueMicrotask(() => {
      if (!scope.signal.aborted && wanted.get()?.key === w.key) show(w);
    });
  });

  return {
    state: current,
    gateways,
    retry() {
      const now = current.get();
      if (now.status === 'LOAD_FAILED') {
        reload();
        return;
      }
      const w = wanted.get();
      const entry = w ? entries.get().get(w.key) : undefined;
      if (!entry) return;
      if (now.status === 'PINNED' && now.pin.status === 'UNKNOWN') {
        const { run } = entry;
        pin(entry, now.efs, run, now.siteLens, now.myLensTooLong).catch((error: unknown) => {
          if (run.signal.aborted) return;
          console.error(error);
          entry.state.set({ status: 'LOAD_FAILED' });
        });
      } else if (now.status !== 'OPENING' && now.status !== 'PINNING' && now.status !== 'OFF') {
        open(entry);
      }
    },
    async journalEfs(net, signal) {
      for (const e of entries.get().values()) {
        const s = e.state.get();
        if (e.network.definition.id === net.definition.id && 'efs' in s) return s.efs;
      }
      try {
        const module = await load();
        const opened = await module.openReader(net, base, signal, fetch);
        return opened.status === 'READY' ? opened.efs : undefined;
      } catch (error) {
        if (!signal.aborted) console.warn('could not open a network for its saves', error);
        return undefined;
      }
    },
  };
}

/** The SDK instance only when its deployment is verified; reads must not run otherwise. */
export function verifiedEfs(state: ReaderState): Efs | undefined {
  return state.status === 'PINNED' && state.pin.status === 'VERIFIED' ? state.efs : undefined;
}
