import { describe, expect, it } from 'vitest';
import { parseSeed } from './content.ts';
import type { StepRecord } from './progress.ts';
import {
  coins,
  costPlan,
  countRpcRefusal,
  fundingTable,
  type GasReference,
  isLoopback,
  packReference,
} from './seed.ts';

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

describe('a pack that extends another (PM 2026-12-10)', () => {
  const extended = parseSeed(
    {
      schema: 'efs-seed/1',
      curators: { a: { name: 'One' }, b: { name: 'Two' } },
      steps: [
        { id: 'f', by: 'a', do: 'folder', name: 'F' },
        { id: 'x', by: 'a', do: 'file', in: 'f', name: 'x.md', text: 't' },
        { id: 'g', by: 'b', do: 'folder', name: 'G' },
        { id: 'own', by: 'a', do: 'folder', name: 'Own' },
      ],
    },
    () => 'text',
  );

  it("prices inherited steps from the base pack's reference; its own unmeasured step has no figure", () => {
    const { reference: r, fromBase } = packReference({
      seed: extended,
      own: undefined,
      base: { seed, reference },
    });
    expect(fromBase).toEqual(['f', 'x', 'g']);
    const p = costPlan(extended, {}, r, 2n);
    expect(p.total).toEqual({ a: 1200n, b: 100n });
    expect(p.hold).toEqual({ a: 2600n, b: 120n });
    expect(p.unknown).toEqual(['own']);
    const f = fundingTable(extended, r, 2n);
    expect(f.writes).toEqual({ a: 1200n, b: 100n });
    expect(f.withMargin).toEqual({ a: 1500n, b: 125n });
    expect(f.unknown).toEqual(['own']);
  });

  it("takes the pack's own figure first, and never the base's for a step that differs", () => {
    const changed = parseSeed(
      {
        schema: 'efs-seed/1',
        curators: { a: { name: 'One' }, b: { name: 'Two' } },
        steps: [
          { id: 'f', by: 'a', do: 'folder', name: 'F' },
          { id: 'x', by: 'a', do: 'file', in: 'f', name: 'x.md', text: 't' },
          { id: 'g', by: 'b', do: 'folder', name: 'G, renamed' },
        ],
      },
      () => 'text',
    );
    const own = {
      ...reference,
      content: changed.digest,
      steps: { f: { by: 'a', parts: 1, txs: [{ gasUsed: '7', gasLimit: '8' }] } },
    } as GasReference;
    const { reference: r, fromBase } = packReference({
      seed: changed,
      own,
      base: { seed, reference },
    });
    expect(fromBase).toEqual(['x']);
    expect(r?.steps.f?.txs[0]?.gasUsed).toBe('7');
    expect(r?.steps.g).toBeUndefined();
  });

  it('with no base reference, keeps its own (or none)', () => {
    expect(packReference({ seed, own: undefined, base: { seed, reference: undefined } })).toEqual({
      reference: undefined,
      fromBase: [],
    });
    expect(packReference({ seed, own: reference }).reference).toBe(reference);
  });
});

describe('the funding table', () => {
  const voting = parseSeed(
    {
      schema: 'efs-seed/1',
      curators: { a: { name: 'One' }, b: { name: 'Two' } },
      steps: [
        { id: 'f', by: 'a', do: 'folder', name: 'F' },
        { id: 'g', by: 'b', do: 'folder', name: 'G' },
        { id: 'x', by: 'a', do: 'file', in: 'f', name: 'x.json', text: '{}' },
        { id: 'y', by: 'a', do: 'file', in: 'f', name: 'y.json', text: '{}' },
        {
          id: 'p',
          by: 'a',
          do: 'poll',
          in: 'f',
          name: 'view.poll.json',
          question: 'Which?',
          choices: [
            { label: 'One', target: 'x' },
            { label: 'Two', target: 'y' },
          ],
          gate: 'test',
        },
        { id: 'va', by: 'a', do: 'vote', poll: 'p', choice: 0 },
        { id: 'vb', by: 'b', do: 'vote', poll: 'p', choice: 1 },
      ],
    },
    () => 'text',
  );
  const tx = (used: string) => ({ gasUsed: used, gasLimit: used });
  const ref: GasReference = {
    schema: 'efs-seed-gas/1',
    content: voting.digest,
    measuredOn: { chainId: 1 },
    steps: {
      f: { by: 'a', parts: 1, txs: [tx('100')] },
      g: { by: 'b', parts: 1, txs: [tx('41')] },
      x: { by: 'a', parts: 1, txs: [tx('20')] },
      y: { by: 'a', parts: 1, txs: [tx('30')] },
      p: { by: 'a', parts: 1, txs: [tx('300')] },
      va: { by: 'a', parts: 2, txs: [tx('46'), tx('80')] },
      vb: { by: 'b', parts: 2, txs: [tx('46'), tx('62')] },
    },
  };

  it('gives each curator its writes plus 25% (rounded up), and each vote apart with its allow', () => {
    const f = fundingTable(voting, ref, 2n);
    // A: (100 + 20 + 30 + 300) × 2 = 900, × 1.25 = 1125; B: 41 × 2 = 82, × 1.25 = 102.5 → 103.
    expect(f.writes).toEqual({ a: 900n, b: 82n });
    expect(f.withMargin).toEqual({ a: 1125n, b: 103n });
    expect(f.votes).toEqual([
      { id: 'va', by: 'a', txs: 2, gas: 126n, cost: 252n },
      { id: 'vb', by: 'b', txs: 2, gas: 108n, cost: 216n },
    ]);
    expect(f.unknown).toEqual([]);
  });

  it('counts saved steps too, and names the steps with no figure', () => {
    const f = fundingTable(voting, { ...ref, steps: { f: ref.steps.f } } as GasReference, 1n);
    expect(f.writes).toEqual({ a: 100n, b: 0n });
    expect(f.votes).toEqual([]);
    expect(f.unknown).toEqual(['g', 'x', 'y', 'p', 'va', 'vb']);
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

describe('a count RPC while the files chain is live (PM 2026-12-09)', () => {
  const at = (u: string, clientVersion?: string, filesLoopback = false) =>
    countRpcRefusal({
      filesLoopback,
      countUrl: new URL(u),
      clientVersion,
      from: 'EFS_SEED_COUNT_RPC',
    });
  it('refuses one on this machine, naming where it came from', () => {
    expect(at('http://127.0.0.1:8545/')).toMatch(
      /^EFS_SEED_COUNT_RPC http:\/\/127\.0\.0\.1:8545\/ is this machine, but the files chain is a live network/,
    );
    expect(at('http://localhost:9545/', 'Geth/v1')).toMatch(/is this machine/);
  });
  it('refuses an anvil or Hardhat node anywhere', () => {
    expect(at('https://rpc.example.net/', 'anvil/v1.8.3')).toMatch(
      /answers as a local node \(anvil\/v1\.8\.3\)/,
    );
    expect(at('https://rpc.example.net/', 'HardhatNetwork/2.22.0/@ethereumjs/vm/7')).toMatch(
      /local node/,
    );
  });
  it('allows a remote real node, and anything while the files chain is this machine (a rehearsal)', () => {
    expect(at('https://rpc.example.net/', 'humanode-peer/0.1')).toBeUndefined();
    expect(at('https://rpc.example.net/', undefined)).toBeUndefined();
    expect(at('http://127.0.0.1:8545/', 'anvil/v1.8.3', true)).toBeUndefined();
  });
});
