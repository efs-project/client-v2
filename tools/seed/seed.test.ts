import { describe, expect, it } from 'vitest';
import { parseSeed } from './content.ts';
import type { StepRecord } from './progress.ts';
import { coins, costPlan, type GasReference, isLoopback } from './seed.ts';

const seed = parseSeed(
  {
    schema: 'efs-seed/1',
    curators: { a: { name: 'One' }, b: { name: 'Two' } },
    steps: [
      { id: 'f', by: 'a', do: 'folder', name: 'F' },
      { id: 'x', by: 'a', do: 'file', in: 'f', name: 'x.md', text: 't' },
      { id: 'g', by: 'b', do: 'folder', name: 'G' },
    ],
  },
  () => 'text',
);
const reference: GasReference = {
  schema: 'efs-seed-gas/1',
  content: seed.digest,
  measuredOn: { chainId: 1 },
  steps: {
    f: { by: 'a', parts: 1, txs: [{ gasUsed: '100', gasLimit: '150' }] },
    x: {
      by: 'a',
      parts: 2,
      txs: [
        { gasUsed: '200', gasLimit: '250' },
        { gasUsed: '300', gasLimit: '1000' },
      ],
    },
    g: { by: 'b', parts: 1, txs: [{ gasUsed: '50', gasLimit: '60' }] },
  },
};

describe('the cost plan', () => {
  it('prices every step to send, and what each curator must hold at its largest send', () => {
    const p = costPlan(seed, {}, reference, 2n);
    expect(p.rows.map((r) => [r.id, r.state, r.gas, r.cost])).toEqual([
      ['f', 'to send', 100n, 200n],
      ['x', 'to send', 500n, 1000n],
      ['g', 'to send', 50n, 100n],
    ]);
    expect(p.total).toEqual({ a: 1200n, b: 100n });
    // A: 100+200 spent (600 wei) before the last send, whose limit is 1000 gas (2000 wei).
    expect(p.hold).toEqual({ a: 2600n, b: 120n });
    expect(p.unknown).toEqual([]);
  });

  it('skips what is saved, and says which steps have no figure', () => {
    const done = {
      f: {
        state: 'done',
        digest: '',
        out: { kind: 'folder', ref: { kind: 'folder', directory: '0x' } },
        parts: 1,
        txs: [],
        measured: true,
      },
    } as Record<string, StepRecord>;
    const p = costPlan(
      seed,
      done,
      { ...reference, steps: { x: reference.steps.x } } as GasReference,
      1n,
    );
    expect(p.rows.map((r) => r.state)).toEqual(['saved', 'to send', 'to send']);
    expect(p.total).toEqual({ a: 500n, b: 0n });
    expect(p.unknown).toEqual(['g']);
  });
});

describe('amounts and networks', () => {
  it('shows coins to four decimals, rounding a need up', () => {
    expect(coins(10n ** 18n, 'eHMND')).toBe('1.0000 eHMND');
    expect(coins(12_345n * 10n ** 18n + 1n, 'X')).toBe('12,345.0001 X');
    expect(coins(0n, 'X')).toBe('0.0000 X');
  });

  it('treats only this machine as loopback', () => {
    for (const u of ['http://127.0.0.1:8545', 'http://localhost:1/', 'http://[::1]:8545'])
      expect(isLoopback(new URL(u))).toBe(true);
    for (const u of [
      'https://explorer-rpc-http.testnet5.stages.humanode.io/',
      'http://127.example.com/',
      'http://10.0.0.1/',
    ])
      expect(isLoopback(new URL(u))).toBe(false);
  });
});

describe('demo keys stay on test networks', () => {
  it('knows Humanode Testnet 5 and Sepolia as test networks, and Ethereum mainnet as not', async () => {
    const { TEST_CHAIN_IDS } = await import('./seed.ts');
    expect(TEST_CHAIN_IDS.has(14853)).toBe(true);
    expect(TEST_CHAIN_IDS.has(11155111)).toBe(true);
    expect(TEST_CHAIN_IDS.has(1)).toBe(false);
  });
});
