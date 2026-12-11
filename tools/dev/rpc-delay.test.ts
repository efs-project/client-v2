import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { browserRpcs, devConfig } from './dev-config.ts';
import {
  delaySequence,
  describeRpcDelay,
  parseRpcDelay,
  type RpcDelayProxy,
  startRpcDelayProxy,
} from './rpc-delay.ts';

/**
 * A stand-in anvil: records each request body, and answers each JSON-RPC call (or batch) with
 * `result: <method>` in deliberately odd formatting, so a proxy that re-serialized would show.
 */
async function fakeAnvil(): Promise<{ url: string; seen: string[]; close: () => Promise<void> }> {
  const seen: string[] = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c: Buffer) => {
      body += c.toString();
    });
    req.on('end', () => {
      seen.push(body);
      const answer = (call: { id: number; method: string }) =>
        `{ "jsonrpc":"2.0",  "id":${call.id},"result":"${call.method}" }`;
      const parsed = JSON.parse(body) as
        | { id: number; method: string }
        | { id: number; method: string }[];
      const text = Array.isArray(parsed) ? `[${parsed.map(answer).join(' ,')}]\n` : answer(parsed);
      res.writeHead(200, { 'content-type': 'application/json', 'x-anvil': 'yes' });
      res.end(text);
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    seen,
    close: () => new Promise<void>((done) => server.close(() => done())),
  };
}

const post = async (url: string, body: string) => {
  const started = performance.now();
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body,
  });
  const text = await response.text();
  return { response, text, ms: performance.now() - started };
};

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of cleanup.splice(0).reverse()) await close();
});

async function setUp(delay: () => number) {
  const anvil = await fakeAnvil();
  cleanup.push(anvil.close);
  const proxy: RpcDelayProxy = await startRpcDelayProxy({ target: anvil.url, delay });
  cleanup.push(proxy.close);
  return { anvil, proxy };
}

describe('parseRpcDelay', () => {
  it('reads a fixed delay and one with jitter, and refuses the rest', () => {
    expect(parseRpcDelay('200')).toEqual({ fixedMs: 200, jitterMs: 0 });
    expect(parseRpcDelay('200:150')).toEqual({ fixedMs: 200, jitterMs: 150 });
    expect(() => parseRpcDelay('fast')).toThrow(/<ms>:<jitter ms>/);
    expect(() => parseRpcDelay('-5')).toThrow(/<ms>:<jitter ms>/);
    expect(() => parseRpcDelay('100:150')).toThrow(/may not exceed/);
    expect(describeRpcDelay({ fixedMs: 200, jitterMs: 150 }, 1234)).toBe(
      '200 ms ± 150 (seed 1234)',
    );
    expect(describeRpcDelay({ fixedMs: 200, jitterMs: 0 }, 1234)).toBe('200 ms');
  });
});

describe('delaySequence', () => {
  it('stays within fixed ± jitter, uses the whole range, and repeats for the same seed', () => {
    const spec = { fixedMs: 200, jitterMs: 150 };
    const a = delaySequence(spec, 1234);
    const draws = Array.from({ length: 2000 }, () => a());
    for (const d of draws) {
      expect(d).toBeGreaterThanOrEqual(50);
      expect(d).toBeLessThanOrEqual(350);
    }
    expect(Math.min(...draws)).toBeLessThan(60);
    expect(Math.max(...draws)).toBeGreaterThan(340);
    const b = delaySequence(spec, 1234);
    expect(Array.from({ length: 2000 }, () => b())).toEqual(draws);
    const other = delaySequence(spec, 1235);
    expect(Array.from({ length: 20 }, () => other())).not.toEqual(draws.slice(0, 20));
  });

  it('is exactly the fixed part without jitter', () => {
    const d = delaySequence({ fixedMs: 200, jitterMs: 0 }, 7);
    expect([d(), d(), d()]).toEqual([200, 200, 200]);
  });
});

describe('startRpcDelayProxy', () => {
  it('forwards a single request and a batch unchanged, both ways', async () => {
    const { anvil, proxy } = await setUp(() => 0);
    const single = '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}';
    const batch =
      '[{"jsonrpc":"2.0","id":2,"method":"eth_blockNumber","params":[]},{"jsonrpc":"2.0","id":3,"method":"eth_gasPrice","params":[]}]';
    const direct = [await post(anvil.url, single), await post(anvil.url, batch)];
    const proxied = [await post(proxy.url, single), await post(proxy.url, batch)];
    // Anvil saw the same bytes from the proxy as from a direct call.
    expect(anvil.seen).toEqual([single, batch, single, batch]);
    // The browser gets the same bytes, status and headers a direct call gets.
    expect(proxied.map((p) => p.text)).toEqual(direct.map((d) => d.text));
    expect(proxied[1]?.text).toBe(
      '[{ "jsonrpc":"2.0",  "id":2,"result":"eth_blockNumber" } ,{ "jsonrpc":"2.0",  "id":3,"result":"eth_gasPrice" }]\n',
    );
    expect(proxied[0]?.response.status).toBe(200);
    expect(proxied[0]?.response.headers.get('x-anvil')).toBe('yes');
    expect(proxied[0]?.response.headers.get('content-type')).toBe('application/json');
  });

  it('holds every answer at least the fixed delay', async () => {
    const { proxy } = await setUp(delaySequence({ fixedMs: 120, jitterMs: 0 }, 1));
    for (let id = 0; id < 3; id++) {
      const { ms } = await post(
        proxy.url,
        `{"jsonrpc":"2.0","id":${id},"method":"eth_chainId","params":[]}`,
      );
      expect(ms).toBeGreaterThanOrEqual(119);
    }
  });

  it('answers each of many concurrent requests with its own answer, whatever their delays', async () => {
    const { proxy } = await setUp(delaySequence({ fixedMs: 60, jitterMs: 55 }, 42));
    const ids = Array.from({ length: 12 }, (_, i) => i);
    const answers = await Promise.all(
      ids.map((id) =>
        post(proxy.url, `{"jsonrpc":"2.0","id":${id},"method":"m${id}","params":[]}`),
      ),
    );
    expect(answers.map((a) => JSON.parse(a.text))).toEqual(
      ids.map((id) => ({ jsonrpc: '2.0', id, result: `m${id}` })),
    );
  });

  it('drops the connection when anvil is gone, as a direct call would fail', async () => {
    const anvil = await fakeAnvil();
    const target = anvil.url;
    await anvil.close();
    const proxy = await startRpcDelayProxy({ target, delay: () => 0 });
    cleanup.push(proxy.close);
    await expect(post(proxy.url, '{}')).rejects.toThrow();
  });
});

describe('browserRpcs and the generated config', () => {
  const rpcsOf = (config: unknown) => {
    const c = config as {
      networks: { rpcs: { url: string }[] }[];
      countNetworks?: { rpcs: { url: string }[] }[];
    };
    return {
      files: c.networks[0]?.rpcs[0]?.url,
      count: c.countNetworks?.[0]?.rpcs[0]?.url,
    };
  };

  it('points at anvil itself without --rpc-delay, and starts nothing', async () => {
    const rpcs = await browserRpcs(
      { files: 'http://127.0.0.1:8546', count: 'http://127.0.0.1:61000' },
      undefined,
    );
    expect(rpcs.proxies).toEqual([]);
    expect(rpcs.delayLine).toBeUndefined();
    const { config } = devConfig(3_133_701, '0xAB', rpcs.files, [], rpcs.count);
    expect(rpcsOf(config)).toEqual({
      files: 'http://127.0.0.1:8546',
      count: 'http://127.0.0.1:61000',
    });
  });

  it('points at the proxies with --rpc-delay, which reach the same chains', async () => {
    const files = await fakeAnvil();
    const count = await fakeAnvil();
    cleanup.push(files.close, count.close);
    const rpcs = await browserRpcs(
      { files: files.url, count: count.url },
      { spec: { fixedMs: 30, jitterMs: 10 }, seed: 1234, port: 0 },
    );
    cleanup.push(rpcs.close);
    const { config } = devConfig(3_133_701, '0xAB', rpcs.files, [], rpcs.count);
    const urls = rpcsOf(config);
    expect(urls).toEqual({ files: rpcs.proxies[0]?.url, count: rpcs.proxies[1]?.url });
    expect([urls.files, urls.count]).not.toContain(files.url);
    expect([urls.files, urls.count]).not.toContain(count.url);
    expect(rpcs.delayLine).toBe(
      `30 ms ± 10 (seed 1234) on ${rpcs.proxies.map((p) => p.port).join(', ')}`,
    );
    const call = '{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]}';
    await post(urls.files ?? '', call);
    await post(urls.count ?? '', call);
    expect([files.seen, count.seen]).toEqual([[call], [call]]);
  });
});
