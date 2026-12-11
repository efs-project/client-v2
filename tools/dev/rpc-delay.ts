// A slow-chain double for local runs: `pnpm dev --rpc-delay 200[:jitter]` puts this tiny HTTP
// proxy in front of each local anvil the browser talks to, so the app (its reads, the dev wallet's
// sends, a browser wallet given the printed RPC URL) waits as it would on a public endpoint
// (100–300 ms), not the ~1 ms a local anvil answers in. The Node side (the seed, the block ticker,
// dev:status) talks to anvil directly and is never delayed.
//
// Standalone on purpose: it is meant to fold into a shared lying-node double later as one more
// named option (`delay`), so it depends on nothing in the dev tooling and adds no dependency.

import {
  Agent,
  createServer,
  type IncomingHttpHeaders,
  request,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';

/** `--rpc-delay 200` or `--rpc-delay 200:150`: a fixed part and a uniform jitter, in ms. */
export interface RpcDelaySpec {
  /** Every answer waits at least `fixedMs - jitterMs`, on average `fixedMs`. */
  readonly fixedMs: number;
  /** Each answer's delay is drawn uniformly from `fixedMs ± jitterMs`; 0 for a fixed delay. */
  readonly jitterMs: number;
}

/**
 * Reads `200` or `200:150`. Whole milliseconds; the jitter may not exceed the fixed part, so a
 * delay is never negative.
 */
export function parseRpcDelay(text: string): RpcDelaySpec {
  const match = /^(\d+)(?::(\d+))?$/.exec(text.trim());
  if (!match)
    throw new Error(
      `--rpc-delay takes <ms> or <ms>:<jitter ms>, e.g. 200 or 200:150 (got ${text})`,
    );
  const fixedMs = Number(match[1]);
  const jitterMs = Number(match[2] ?? 0);
  if (jitterMs > fixedMs)
    throw new Error(
      `--rpc-delay ${text}: the jitter (${jitterMs}) may not exceed the delay (${fixedMs})`,
    );
  return { fixedMs, jitterMs };
}

/** "200 ms ± 150 (seed 1234)", or "200 ms" with no jitter (the seed then changes nothing). */
export function describeRpcDelay(spec: RpcDelaySpec, seed: number): string {
  return spec.jitterMs > 0
    ? `${spec.fixedMs} ms ± ${spec.jitterMs} (seed ${seed})`
    : `${spec.fixedMs} ms`;
}

/** A fresh seed for a run that was given none: printed, so the run can be repeated. */
export const randomSeed = (): number => Math.floor(Math.random() * 2 ** 31);

/**
 * The delays a run draws, in order: `fixedMs ± jitterMs`, uniform, from a seeded generator
 * (mulberry32), so the same seed gives the same sequence. With concurrent requests the draw order
 * is the order the answers arrive from anvil, so a repeat gives the same delays, not necessarily
 * to the same requests.
 */
export function delaySequence(spec: RpcDelaySpec, seed: number): () => number {
  let state = seed >>> 0;
  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return () =>
    spec.jitterMs > 0
      ? Math.round(spec.fixedMs - spec.jitterMs + next() * 2 * spec.jitterMs)
      : spec.fixedMs;
}

export interface RpcDelayProxyOptions {
  /** The anvil to forward to, e.g. `http://127.0.0.1:8546`. */
  readonly target: string;
  /** Named option: how long each answer is held, in ms (a fresh draw per answer). */
  readonly delay: () => number;
  /** The port to listen on (127.0.0.1 only); 0 or absent for a free one. */
  readonly port?: number;
}

export interface RpcDelayProxy {
  /** The proxy's URL, for the browser: `http://127.0.0.1:<port>`. */
  readonly url: string;
  readonly port: number;
  readonly target: string;
  readonly close: () => Promise<void>;
}

/** Hop-by-hop headers, never forwarded (RFC 9110 §7.6.1); the length is set from the body. */
const HOP = new Set([
  'connection',
  'keep-alive',
  'proxy-connection',
  'transfer-encoding',
  'upgrade',
  'te',
  'trailer',
  'content-length',
]);

const forwardable = (headers: IncomingHttpHeaders): IncomingHttpHeaders =>
  Object.fromEntries(Object.entries(headers).filter(([k]) => !HOP.has(k.toLowerCase())));

/**
 * Starts the proxy. Each request (a single JSON-RPC call, a batch, a CORS preflight: anything
 * HTTP) is forwarded to `target` as it arrives, and its answer is held for `delay()` ms, then sent
 * back to that same request with the same status, headers and bytes. Answers are never merged,
 * split or reordered within a request; concurrent requests each wait their own draw. If anvil
 * can't be reached the connection is dropped, as a direct request to a stopped anvil would fail.
 * WebSocket upgrades are not proxied (the app's RPCs are HTTP).
 */
export async function startRpcDelayProxy(options: RpcDelayProxyOptions): Promise<RpcDelayProxy> {
  const target = new URL(options.target);
  const agent = new Agent({ keepAlive: true });
  const timers = new Set<NodeJS.Timeout>();
  const server = createServer((req, res) => {
    const sent: Buffer[] = [];
    req.on('data', (chunk: Buffer) => sent.push(chunk));
    req.on('error', () => res.destroy());
    req.on('end', () => forward(req.method, req.url, req.headers, Buffer.concat(sent), res));
  });
  // The request goes on whole, with its length (anvil never sees a chunked body it wasn't sent).
  const forward = (
    method: string | undefined,
    path: string | undefined,
    headers: IncomingHttpHeaders,
    sent: Buffer,
    res: ServerResponse,
  ) => {
    const upstream = request(
      {
        agent,
        protocol: target.protocol,
        hostname: target.hostname,
        port: target.port,
        method,
        path,
        headers: { ...forwardable(headers), host: target.host, 'content-length': sent.length },
      },
      (answer) => {
        const chunks: Buffer[] = [];
        answer.on('data', (chunk: Buffer) => chunks.push(chunk));
        answer.on('error', () => res.destroy());
        answer.on('end', () => {
          const body = Buffer.concat(chunks);
          const timer = setTimeout(() => {
            timers.delete(timer);
            res.writeHead(answer.statusCode ?? 502, {
              ...forwardable(answer.headers),
              'content-length': body.length,
            });
            res.end(body);
          }, options.delay());
          timers.add(timer);
        });
      },
    );
    upstream.on('error', () => res.destroy());
    upstream.end(sent);
  };
  await new Promise<void>((done, fail) => {
    server.once('error', fail);
    server.listen(options.port ?? 0, '127.0.0.1', () => {
      server.off('error', fail);
      done();
    });
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    target: options.target,
    close: () =>
      new Promise<void>((done) => {
        for (const timer of timers) clearTimeout(timer);
        timers.clear();
        server.close(() => done());
        server.closeAllConnections();
        agent.destroy();
      }),
  };
}
