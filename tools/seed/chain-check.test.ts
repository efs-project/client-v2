import { describe, expect, it } from 'vitest';

import { chainCheck, pickPrice, type Rpc } from './chain-check.ts';

const GENESIS = { blockNumber: 42, blockHash: `0x${'ab'.repeat(32)}` };
const TX = `0x${'cd'.repeat(32)}`;

/** A node answering from `answers` in turn per method (an Error is thrown), the last one repeated. */
function node(answers: Record<string, readonly unknown[]>): Rpc & { asked: string[] } {
  const asked: string[] = [];
  const seen: Record<string, number> = {};
  const rpc = (async (method: string) => {
    asked.push(method);
    const list = answers[method] ?? [];
    const i = Math.min(seen[method] ?? 0, list.length - 1);
    seen[method] = (seen[method] ?? 0) + 1;
    const a = list[i];
    if (a instanceof Error) throw a;
    return a;
  }) as Rpc & { asked: string[] };
  rpc.asked = asked;
  return rpc;
}

const check = (rpc: Rpc) =>
  chainCheck({ rpc, genesis: GENESIS, lastTx: TX, progressPath: 'state/progress.json', gapMs: 1 });

describe('chainCheck (FIX 4)', () => {
  it('goes on when the genesis matches and the receipt is there', async () => {
    const rpc = node({
      eth_getBlockByNumber: [{ hash: GENESIS.blockHash }],
      eth_getTransactionReceipt: [{ status: '0x1' }],
    });
    expect(await check(rpc)).toBeUndefined();
  });

  it('reads an erroring receipt again: one error at the start is not a reset', async () => {
    const rpc = node({
      eth_getBlockByNumber: [{ hash: GENESIS.blockHash }],
      eth_getTransactionReceipt: [new Error('upstream 502'), { status: '0x1' }],
    });
    expect(await check(rpc)).toBeUndefined();
    expect(rpc.asked.filter((m) => m === 'eth_getTransactionReceipt')).toHaveLength(2);
  });

  it('a receipt that keeps erroring stops as unreadable, never as a reset, and keeps the folder', async () => {
    const rpc = node({
      eth_getBlockByNumber: [{ hash: GENESIS.blockHash }],
      eth_getTransactionReceipt: [new Error('upstream 502')],
    });
    const stop = await check(rpc);
    expect(stop).toMatch(
      /^Couldn't read the receipt of 0xcd.* \(4 tries .*upstream 502\)\. Nothing was sent, and the state folder is kept/,
    );
    expect(stop).not.toMatch(/reset|another --state/);
  });

  it('a missing receipt on the right chain says the node is behind, not that the chain was reset', async () => {
    const rpc = node({
      eth_getBlockByNumber: [{ hash: GENESIS.blockHash }],
      eth_getTransactionReceipt: [null],
    });
    const stop = await check(rpc);
    expect(stop).toMatch(
      /answers no receipt for it \(4 tries .*\), though it is the deployment's chain/,
    );
    expect(stop).not.toMatch(/another --state/);
  });

  it('a reset is confirmed only by the genesis hash, read twice', async () => {
    const other = `0x${'ef'.repeat(32)}`;
    const rpc = node({ eth_getBlockByNumber: [{ hash: other }] });
    const stop = await check(rpc);
    expect(stop).toMatch(
      /This node's block 42 is 0xefef.* \(read twice\), but the deployment document's genesis is block 42 with hash 0xabab.*: this node is not on the chain/,
    );
    expect(stop).not.toMatch(/another --state/);
    expect(rpc.asked.filter((m) => m === 'eth_getBlockByNumber')).toHaveLength(2);
    expect(rpc.asked).not.toContain('eth_getTransactionReceipt');
  });

  it('no block at the genesis height, twice: cannot say (still syncing), never a reset', async () => {
    const rpc = node({ eth_getBlockByNumber: [null] });
    const stop = await check(rpc);
    expect(stop).toMatch(
      /^This node has no block 42 yet \(read twice\): it may still be syncing\. Nothing was sent, and the state folder is kept/,
    );
    expect(stop).not.toMatch(/reset|another network|another --state/);
    expect(rpc.asked).not.toContain('eth_getTransactionReceipt');
  });

  it('two reads that disagree (a hash, then another; a hash, then none): answers inconsistently, never a reset', async () => {
    const a = `0x${'ef'.repeat(32)}`;
    const b = `0x${'12'.repeat(32)}`;
    for (const [first, second] of [
      [{ hash: a }, { hash: b }],
      [{ hash: a }, null],
      [null, { hash: GENESIS.blockHash }],
    ]) {
      const stop = await check(node({ eth_getBlockByNumber: [first, second] }));
      expect(stop).toMatch(
        /^This node answered block 42 as .*, then as .*: it answers inconsistently/,
      );
      expect(stop).not.toMatch(/reset|another network|another --state/);
    }
  });

  it('a genesis read that keeps erroring stops as unreadable', async () => {
    const rpc = node({ eth_getBlockByNumber: [new Error('timeout')] });
    expect(await check(rpc)).toMatch(/^Couldn't read block 42 from --rpc \(4 tries .*timeout\)/);
  });

  it('with no recorded transaction only the genesis is read', async () => {
    const rpc = node({ eth_getBlockByNumber: [{ hash: GENESIS.blockHash }] });
    const none = { rpc, genesis: GENESIS, lastTx: undefined, progressPath: 'p', gapMs: 1 };
    expect(await chainCheck(none)).toBeUndefined();
    expect(rpc.asked).toEqual(['eth_getBlockByNumber']);
  });
});

describe("pickPrice (the fee fact: Humanode's fee is not constant)", () => {
  const gwei = (n: number) => BigInt(n) * 10n ** 9n;
  it("the node's price above the document's: uses the node's and says so", () => {
    const p = pickPrice({ gasPrice: gwei(715_000), baseFee: gwei(715_000), fixed: gwei(10_000) });
    expect(p.price).toBe(gwei(715_000));
    expect(p.line).toBe(
      "715,000 gwei a gas: the node's gas price, above the deployment document's fixed fee of 10,000 gwei",
    );
  });
  it("the document's above the node's: uses the document's and says so", () => {
    const p = pickPrice({ gasPrice: gwei(10_000), baseFee: 0n, fixed: gwei(715_000) });
    expect(p.price).toBe(gwei(715_000));
    expect(p.line).toBe(
      "715,000 gwei a gas: the deployment document's fixed fee, above the node's gas price of 10,000 gwei",
    );
  });
  it("no fixed fee: the higher of the node's gas price and base fee", () => {
    const p = pickPrice({ gasPrice: 1n, baseFee: gwei(2), fixed: 0n });
    expect(p.price).toBe(gwei(2));
    expect(p.line).toBe(
      "2 gwei a gas: the latest block's base fee (the deployment document has no fixed fee)",
    );
  });
});
