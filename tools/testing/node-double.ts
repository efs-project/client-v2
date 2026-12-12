// A node that answers wrongly WITHOUT AN ERROR: a JSON-RPC proxy in front of a real local node
// (anvil), for tests only. Every lie is a named option (`Lies`), off unless asked for, so a test
// says exactly which wrong answer it stands on. It forwards everything else unchanged, single
// requests and batches alike, and keeps a log of what it was asked.
//
// The lies are the ones a load-balanced RPC tells (the seed audit, 2026-12-11, L1 and L2):
//   - a backend some blocks behind the one that answered the previous call (staleCalls);
//   - a backend that does not know a block hash and answers from its own newest state
//     (unknownHashAsLatest);
//   - a node that errors once on a call (errorOnce);
// and finality as Humanode's node answers it (measured on Testnet 5, 2026-12-11: "finalized" is 2-3
// blocks behind the head), which anvil does not (its "finalized" is 64 blocks behind):
//   - finalizedLag, and finality that stalls (freezeFinality).
//
// Tools and node tests only: never put it in front of a network that is not on this machine.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

/** The wrong answers the double gives. Every field is off when absent. */
export interface Lies {
  /**
   * L2, a backend behind: the listed methods are answered as of `blocks` blocks before the block
   * they asked for, or, with `stuckAt`, as of that block (a backend stuck there; never above the
   * block asked for). "latest" (or no block) means the head; a block hash means that block's number.
   * eth_getBlockByNumber("latest") returns the older block itself, and eth_getTransactionReceipt
   * answers null for a transaction mined after it. `times`: how many calls lie (each call of a
   * batch counts), then the lie turns itself off. `until`: it turns off at the first call of this
   * method (that call is answered truly), e.g. "eth_estimateGas" for a stale plan read under an
   * honest estimate. `every`: a balancer, where only every n-th listed call reaches the backend
   * behind (the others an up-to-date one); 1 (the default) is every call.
   */
  staleCalls?: {
    readonly blocks?: number;
    readonly every?: number;
    readonly stuckAt?: number;
    readonly methods: readonly string[];
    readonly times?: number;
    readonly until?: string;
  };
  /**
   * L1: a call at a block hash (EIP-1898 `{ blockHash }`, or a bare hash) is answered from the
   * newest state, as a backend that doesn't know the hash does. `times` as above.
   */
  unknownHashAsLatest?: boolean | { readonly times: number };
  /** Each listed method's next call answers a JSON-RPC error (-32603), once. */
  errorOnce?: readonly string[];
  /**
   * "finalized" and "safe" are this many blocks behind the head (Humanode: 2-3). Default 2. Asked by
   * tag, by eth_getBlockByNumber or as a call's block.
   */
  finalizedLag?: number;
  /** Finality stalls: "finalized" and "safe" stay at the block they were at when this was set. */
  freezeFinality?: boolean;
}

/** One call the double was asked, and what it did with it. */
export interface DoubleCall {
  readonly method: string;
  readonly params: readonly unknown[];
  /** The lie it told, if any. */
  readonly lie?: 'stale' | 'unknownHashAsLatest' | 'error' | 'finality';
}

export interface NodeDouble {
  readonly url: string;
  readonly port: number;
  /** Replaces the lies (counts start again). */
  lie(lies: Lies): void;
  /** Every call so far, in order. */
  readonly calls: readonly DoubleCall[];
  /**
   * Called after a raw transaction was handed to the node and before the answer goes back: a test
   * can stop its client there ("sent, but the client never heard").
   */
  afterSend?: ((hash: unknown) => Promise<void> | void) | undefined;
  stop(): Promise<void>;
}

type Req = { jsonrpc: '2.0'; id: unknown; method: string; params?: unknown[] };
type Res = { jsonrpc: '2.0'; id: unknown; result?: unknown; error?: unknown };

const HASH = /^0x[0-9a-fA-F]{64}$/;
const hex = (n: bigint | number) => `0x${BigInt(n).toString(16)}`;

/** The block a stale backend answers for `asked`. */
const olderThan = (asked: bigint, s: NonNullable<Lies['staleCalls']>): bigint => {
  if (s.stuckAt !== undefined) return BigInt(s.stuckAt) < asked ? BigInt(s.stuckAt) : asked;
  const back = BigInt(s.blocks ?? 0);
  return asked > back ? asked - back : 0n;
};

/** Where each method carries its block parameter (index into params). */
const BLOCK_ARG: Readonly<Record<string, number>> = {
  eth_call: 1,
  eth_estimateGas: 1,
  eth_getBalance: 1,
  eth_getCode: 1,
  eth_getStorageAt: 2,
  eth_getTransactionCount: 1,
  eth_getBlockByNumber: 0,
};

/** Starts the double on `port` (loopback; 0 for any), forwarding to `upstream`. */
export async function startNodeDouble(o: {
  readonly upstream: string;
  readonly port: number;
  readonly lies?: Lies;
}): Promise<NodeDouble> {
  let lies: Lies = o.lies ?? {};
  let staleLeft = Number.POSITIVE_INFINITY;
  let staleSeen = 0;
  let hashLeft = Number.POSITIVE_INFINITY;
  let errors = new Set<string>();
  let frozenAt: bigint | undefined;
  const calls: DoubleCall[] = [];
  let upId = 0;

  const up = async (method: string, params: readonly unknown[]): Promise<Res> => {
    const response = await fetch(o.upstream, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++upId, method, params }),
    });
    return (await response.json()) as Res;
  };
  const head = async (): Promise<bigint> =>
    BigInt((await up('eth_blockNumber', [])).result as string);
  const numberOfHash = async (hash: string): Promise<bigint | undefined> => {
    const b = (await up('eth_getBlockByHash', [hash, false])).result as { number?: string } | null;
    return b?.number ? BigInt(b.number) : undefined;
  };
  const finalizedNumber = async (): Promise<bigint> => {
    if (lies.freezeFinality && frozenAt !== undefined) return frozenAt;
    const h = await head();
    const lag = BigInt(lies.finalizedLag ?? 2);
    return h > lag ? h - lag : 0n;
  };

  const set = (next: Lies) => {
    lies = next;
    staleLeft = next.staleCalls?.times ?? Number.POSITIVE_INFINITY;
    staleSeen = 0;
    hashLeft =
      typeof next.unknownHashAsLatest === 'object'
        ? next.unknownHashAsLatest.times
        : Number.POSITIVE_INFINITY;
    errors = new Set(next.errorOnce ?? []);
    frozenAt = undefined;
  };
  set(lies);
  const freeze = async () => {
    if (lies.freezeFinality && frozenAt === undefined) {
      const h = await head();
      const lag = BigInt(lies.finalizedLag ?? 2);
      frozenAt = h > lag ? h - lag : 0n;
    }
  };

  /** The block number a block parameter names (undefined for "pending" or an unknown hash). */
  const numberOf = async (b: unknown): Promise<bigint | undefined> => {
    if (b === undefined || b === 'latest') return head();
    if (b === 'finalized' || b === 'safe') return finalizedNumber();
    if (b === 'earliest') return 0n;
    if (typeof b === 'string' && HASH.test(b)) return numberOfHash(b);
    if (typeof b === 'string' && /^0x[0-9a-f]+$/i.test(b)) return BigInt(b);
    if (typeof b === 'object' && b !== null) {
      const x = b as { blockHash?: string; blockNumber?: string };
      if (x.blockHash) return numberOfHash(x.blockHash);
      if (x.blockNumber) return BigInt(x.blockNumber);
    }
    return undefined;
  };

  const answer = async (req: Req): Promise<Res> => {
    const params = [...(req.params ?? [])];
    const log = (lie?: DoubleCall['lie']) =>
      calls.push({ method: req.method, params: req.params ?? [], ...(lie ? { lie } : {}) });
    const err = (message: string): Res => ({
      jsonrpc: '2.0',
      id: req.id,
      error: { code: -32603, message },
    });
    const forward = async (p: unknown[] = params): Promise<Res> => ({
      ...(await up(req.method, p)),
      id: req.id,
    });

    if (errors.has(req.method)) {
      errors.delete(req.method);
      log('error');
      return err(`node double: ${req.method} errors once (errorOnce)`);
    }
    await freeze();

    const stale = lies.staleCalls;
    if (stale?.until && req.method === stale.until && staleLeft > 0) staleLeft = 0;
    const at = BLOCK_ARG[req.method];

    // Lie: a backend behind.
    if (
      stale &&
      staleLeft > 0 &&
      stale.methods.includes(req.method) &&
      staleSeen++ % (stale.every ?? 1) === 0
    ) {
      staleLeft--;
      if (req.method === 'eth_getTransactionReceipt') {
        const r = await forward();
        const mined = (r.result as { blockNumber?: string } | null)?.blockNumber;
        const behind = olderThan(await head(), stale);
        log('stale');
        return mined && BigInt(mined) > behind ? { ...r, result: null } : r;
      }
      if (at !== undefined) {
        const asked = params[at];
        const named =
          req.method === 'eth_getBlockByNumber' && (asked === 'finalized' || asked === 'safe')
            ? undefined
            : await numberOf(asked);
        if (named !== undefined) {
          params[at] = hex(olderThan(named, stale));
          log('stale');
          return forward(params);
        }
      }
    }

    // Lie: an unknown block hash answered from the newest state.
    if (
      lies.unknownHashAsLatest &&
      hashLeft > 0 &&
      at !== undefined &&
      req.method !== 'eth_getBlockByNumber'
    ) {
      const b = params[at];
      const isHash =
        (typeof b === 'string' && HASH.test(b)) ||
        (typeof b === 'object' && b !== null && 'blockHash' in (b as object));
      if (isHash) {
        hashLeft--;
        params[at] = 'latest';
        log('unknownHashAsLatest');
        return forward(params);
      }
    }

    // Finality as Humanode answers it.
    if (at !== undefined && (params[at] === 'finalized' || params[at] === 'safe')) {
      params[at] = hex(await finalizedNumber());
      log('finality');
      return forward(params);
    }

    if (req.method === 'eth_sendRawTransaction') {
      const r = await forward();
      log();
      if (double.afterSend) await double.afterSend(r.result);
      return r;
    }
    log();
    return forward();
  };

  const server: Server = createServer((rq: IncomingMessage, rs: ServerResponse) => {
    const chunks: Buffer[] = [];
    rq.on('data', (c: Buffer) => chunks.push(c));
    rq.on('end', async () => {
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as Req | Req[];
        // A batch is answered call by call, in order (each call of a batch counts for `times`).
        const out = Array.isArray(body)
          ? await (async () => {
              const all: Res[] = [];
              for (const r of body) all.push(await answer(r));
              return all;
            })()
          : await answer(body);
        rs.writeHead(200, { 'content-type': 'application/json' });
        rs.end(JSON.stringify(out));
      } catch (e) {
        rs.writeHead(500, { 'content-type': 'text/plain' });
        rs.end(String((e as Error).message));
      }
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(o.port, '127.0.0.1', () => resolve());
  });

  const bound = server.address();
  const port = typeof bound === 'object' && bound ? bound.port : o.port;
  const double: NodeDouble = {
    url: `http://127.0.0.1:${port}/`,
    port,
    lie: set,
    calls,
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
  return double;
}
