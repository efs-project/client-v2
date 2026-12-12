// The node double's lies, each against a stand-in upstream that echoes what it was asked (no chain).
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type NodeDouble, startNodeDouble } from './node-double.ts';

const HASH = `0x${'ab'.repeat(32)}`;
// Two loopback ports, "LO-HI" (a machine where others' chains hold ports sets them); unset, any.
const [UP_PORT, DOUBLE_PORT] = (process.env.EFS_NODE_DOUBLE_TEST_PORTS ?? '0-0')
  .split('-')
  .map(Number);
let upstream: Server;
let upstreamUrl: string;
let head = 100;

beforeAll(async () => {
  upstream = createServer((rq, rs) => {
    let body = '';
    rq.on('data', (c: Buffer) => {
      body += c.toString();
    });
    rq.on('end', () => {
      const r = JSON.parse(body) as { id: number; method: string; params: unknown[] };
      const result =
        r.method === 'eth_blockNumber'
          ? `0x${head.toString(16)}`
          : r.method === 'eth_getBlockByHash'
            ? { number: '0x5a' } // 90
            : r.method === 'eth_getTransactionReceipt'
              ? { blockNumber: '0x63' } // 99
              : { echo: r.method, params: r.params };
      rs.writeHead(200, { 'content-type': 'application/json' });
      rs.end(JSON.stringify({ jsonrpc: '2.0', id: r.id, result }));
    });
  });
  await new Promise<void>((done) => upstream.listen(UP_PORT, '127.0.0.1', () => done()));
  const a = upstream.address();
  upstreamUrl = `http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}`;
});
afterAll(() => new Promise<void>((done) => upstream.close(() => done())));

const call = async (d: NodeDouble, method: string, params: unknown[] = []) => {
  const r = await fetch(d.url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  return (await r.json()) as {
    result?: { echo?: string; params?: unknown[] } | null;
    error?: unknown;
  };
};

// One double for every case (a new one per case would meet the client's pooled connection to the
// last): each case sets its own lies, and reads the calls made since.
let double: NodeDouble;
let from = 0;
const withDouble = async (
  lies: Parameters<NodeDouble['lie']>[0],
  fn: (d: NodeDouble) => Promise<void>,
) => {
  double ??= await startNodeDouble({ upstream: upstreamUrl, port: DOUBLE_PORT ?? 0 });
  double.lie(lies);
  from = double.calls.length;
  await fn(double);
};
afterAll(() => double?.stop());

describe('the node double (tools/testing/node-double.ts)', () => {
  it('forwards untouched with no lies, and answers "finalized" 2 blocks behind the head', async () => {
    head = 100;
    await withDouble({}, async (d) => {
      expect((await call(d, 'eth_call', [{}, 'latest'])).result?.params).toEqual([{}, 'latest']);
      expect((await call(d, 'eth_getBlockByNumber', ['finalized', false])).result?.params).toEqual([
        '0x62',
        false,
      ]);
    });
  });

  it('staleCalls: answers the listed methods some blocks back, a hash by its number, then turns off', async () => {
    head = 100;
    await withDouble(
      { staleCalls: { blocks: 2, methods: ['eth_call', 'eth_getTransactionReceipt'], times: 3 } },
      async (d) => {
        expect((await call(d, 'eth_call', [{}, 'latest'])).result?.params?.[1]).toBe('0x62');
        expect((await call(d, 'eth_call', [{}, { blockHash: HASH }])).result?.params?.[1]).toBe(
          '0x58',
        );
        // A receipt mined at 99 is not there for a backend at 98.
        expect((await call(d, 'eth_getTransactionReceipt', ['0x1'])).result).toBeNull();
        expect((await call(d, 'eth_call', [{}, 'latest'])).result?.params?.[1]).toBe('latest');
        expect(d.calls.slice(from).filter((c) => c.lie === 'stale')).toHaveLength(3);
      },
    );
  });

  it('staleCalls: stuckAt a block, until a method is seen (that call answered truly)', async () => {
    head = 100;
    await withDouble(
      {
        staleCalls: {
          stuckAt: 40,
          methods: ['eth_call', 'eth_estimateGas'],
          until: 'eth_estimateGas',
        },
      },
      async (d) => {
        expect((await call(d, 'eth_call', [{}, 'latest'])).result?.params?.[1]).toBe('0x28');
        expect((await call(d, 'eth_estimateGas', [{}])).result?.params).toEqual([{}]);
        expect((await call(d, 'eth_call', [{}, 'latest'])).result?.params?.[1]).toBe('latest');
      },
    );
  });

  it('staleCalls every: a balancer, where only every n-th listed call reaches the backend behind', async () => {
    head = 100;
    await withDouble({ staleCalls: { blocks: 2, every: 2, methods: ['eth_call'] } }, async (d) => {
      const at = async () => (await call(d, 'eth_call', [{}, 'latest'])).result?.params?.[1];
      expect([await at(), await at(), await at(), await at()]).toEqual([
        '0x62',
        'latest',
        '0x62',
        'latest',
      ]);
    });
  });

  it('unknownHashAsLatest: a call at a block hash is answered from the newest state', async () => {
    await withDouble({ unknownHashAsLatest: { times: 1 } }, async (d) => {
      expect(
        (await call(d, 'eth_call', [{}, { blockHash: HASH, requireCanonical: true }])).result
          ?.params?.[1],
      ).toBe('latest');
      expect((await call(d, 'eth_call', [{}, HASH])).result?.params?.[1]).toBe(HASH);
    });
  });

  it('errorOnce: errors on the next call of each listed method, once', async () => {
    await withDouble({ errorOnce: ['eth_getTransactionReceipt'] }, async (d) => {
      expect((await call(d, 'eth_getTransactionReceipt', ['0x1'])).error).toBeDefined();
      expect((await call(d, 'eth_getTransactionReceipt', ['0x1'])).error).toBeUndefined();
    });
  });

  it('finalizedLag and freezeFinality: finality as deep as asked, or stalled where it was', async () => {
    head = 100;
    await withDouble({ finalizedLag: 5, freezeFinality: true }, async (d) => {
      expect(
        (await call(d, 'eth_getBlockByNumber', ['finalized', false])).result?.params?.[0],
      ).toBe('0x5f');
      head = 120;
      expect((await call(d, 'eth_getBlockByNumber', ['safe', false])).result?.params?.[0]).toBe(
        '0x5f',
      );
      d.lie({ finalizedLag: 5 });
      expect(
        (await call(d, 'eth_getBlockByNumber', ['finalized', false])).result?.params?.[0],
      ).toBe('0x73');
    });
  });
});
