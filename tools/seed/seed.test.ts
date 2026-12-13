import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseSeed } from './content.ts';
import { adoptedPast, SEED_WRITER } from './engine.ts';
import type { StepRecord } from './progress.ts';
import {
  backUpState,
  coins,
  costPlan,
  countRpcRefusal,
  fundingRefusal,
  fundingTable,
  GAS_SCHEMA,
  type GasReference,
  guardDecision,
  isLoopback,
  packReference,
  referenceRefusal,
  runCli,
  summaryLines,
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

  it('figures that leave a step out say so on their own line, for that curator only', () => {
    const { reference: r } = packReference({
      seed: extended,
      own: undefined,
      base: { seed, reference },
    });
    const cost = costPlan(extended, {}, r, 2n);
    const { curators, fund } = summaryLines({
      names: extended.names,
      accounts: { a: '0xaa', b: '0xbb' },
      balances: { a: 2000n, b: 10_000n },
      cost,
      fund: fundingTable(extended, r, 2n),
      symbol: 'T',
    });
    const c = (wei: bigint) => coins(wei, 'T');
    expect(curators).toEqual([
      `  Curator A (One) 0xaa: spends ${c(1200n)}; must hold ${c(2600n)}, not counting own (no figure); has ${c(2000n)}  SHORT by at least ${c(600n)}`,
      `  Curator B (Two) 0xbb: spends ${c(100n)}; must hold ${c(120n)}; has ${c(10_000n)}`,
      `  Total: ${c(1300n)}, not counting own (no figure)`,
    ]);
    expect(fund).toEqual([
      `  Curator A (One): writes ${c(1200n)}; with a 25% margin ${c(1500n)}, not counting own (no figure)`,
      `  Curator B (Two): writes ${c(100n)}; with a 25% margin ${c(125n)}`,
    ]);
  });

  it('a base reference that prices none of its steps is no reference', () => {
    const other = parseSeed(
      {
        schema: 'efs-seed/1',
        curators: { a: { name: 'One' }, b: { name: 'Two' } },
        steps: [{ id: 'z', by: 'a', do: 'folder', name: 'Z' }],
      },
      () => 'text',
    );
    expect(packReference({ seed: other, own: undefined, base: { seed, reference } })).toEqual({
      reference: undefined,
      fromBase: [],
    });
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

describe('the funding guard before sending (PM 2026-12-10)', () => {
  const base = { curator: 'a', account: '0xaa', symbol: 'T' } as const;
  it('refuses a curator below its must-hold', () => {
    expect(fundingRefusal({ ...base, balance: 99n, hold: 100n, unpriced: [] })).toBe(
      `Curator a (0xaa) holds ${coins(99n, 'T')} but needs ${coins(100n, 'T')}. Nothing was sent. (--plan shows every figure.)`,
    );
  });
  it('still guards when some steps have no figure, and says the need is at least the priced one', () => {
    expect(fundingRefusal({ ...base, balance: 99n, hold: 100n, unpriced: ['view-poll'] })).toBe(
      `Curator a (0xaa) holds ${coins(99n, 'T')} but needs at least ${coins(100n, 'T')} (that leaves out view-poll, which has no figure). Nothing was sent. (--plan shows every figure.)`,
    );
  });
  it('lets a curator holding enough through', () => {
    expect(
      fundingRefusal({ ...base, balance: 100n, hold: 100n, unpriced: ['view-poll'] }),
    ).toBeUndefined();
  });
});

describe('already superseded adoption', () => {
  const basis = { blockNumber: 8n, blockHash: '0xabc' };
  it('stops when the path from the planner’s newer HEAD cannot be read', async () => {
    await expect(
      adoptedPast(
        'adopt',
        'newer',
        'base',
        async () => ({ status: 'UNKNOWN' }),
        async () => {},
      ),
    ).rejects.toThrow(/UNKNOWN/);
  });
  it('waits for the actual proof block, not just the earlier plan', async () => {
    await expect(
      adoptedPast(
        'adopt',
        'newer',
        'base',
        async () => ({ status: 'PRESENT', file: { parent: 'base' }, basis }),
        async (at) => {
          if (at.blockNumber === 8n) throw new Error('block 8 not final');
        },
      ),
    ).rejects.toThrow(/block 8 not final/);
  });
});

describe('backUpState (FIX 1)', () => {
  it('copies the state folder aside, dated, folders 700 and files 600, and leaves it as it was', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, readdirSync, rmSync } =
      await import('node:fs');
    const { tmpdir } = await import('node:os');
    const { join } = await import('node:path');
    const root = mkdtempSync(join(tmpdir(), 'efs-backup-test-'));
    try {
      const state = join(root, 'state');
      mkdirSync(join(state, 'journal-a', 'sequences'), { recursive: true, mode: 0o755 });
      writeFileSync(join(state, 'progress.json'), '{"steps":{}}', { mode: 0o644 });
      const record = `0x${'a'.repeat(64)}.json`;
      writeFileSync(join(state, 'journal-a', 'sequences', record), '{"x":1}', { mode: 0o644 });
      writeFileSync(join(state, 'journal-a', 'sequences', 'alias.json'), 'unrelated');
      writeFileSync(join(state, 'stray.key'), 'unrelated');
      mkdirSync(join(state, '..keys'));
      writeFileSync(join(state, '..keys', 'a.key'), 'unrelated');

      const at = backUpState(state, new Date('2026-12-12T03:41:05.123Z'));
      expect(at).toBe(join(`${state}.backups`, '2026-12-12T03-41-05-123Z'));
      expect(readFileSync(join(at as string, 'progress.json'), 'utf8')).toBe('{"steps":{}}');
      expect(readFileSync(join(at as string, 'journal-a', 'sequences', record), 'utf8')).toBe(
        '{"x":1}',
      );
      const modes: string[] = [];
      const walk = (p: string) => {
        const s = statSync(p);
        modes.push(`${s.isDirectory() ? 'd' : 'f'}${(s.mode & 0o777).toString(8)}`);
        if (s.isDirectory()) for (const e of readdirSync(p)) walk(join(p, e));
      };
      walk(`${state}.backups`);
      expect(modes).toEqual(['d700', 'd700', 'd700', 'd700', 'f600', 'f600']);
      // The state folder itself is untouched.
      expect((statSync(join(state, 'progress.json')).mode & 0o777).toString(8)).toBe('644');

      // A second run's copy goes beside the first.
      backUpState(state, new Date('2026-12-12T04:00:00.000Z'));
      expect(readdirSync(`${state}.backups`).sort()).toEqual([
        '2026-12-12T03-41-05-123Z',
        '2026-12-12T04-00-00-000Z',
      ]);
      // No state folder yet: nothing to copy.
      expect(backUpState(join(root, 'none'))).toBeUndefined();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the read-set guard, from the chain at a verified pin (sdk-v2 3d5a39b)', () => {
  const verified = (capabilities: number) =>
    ({ status: 'VERIFIED', basis: { blockNumber: 40n }, live: { capabilities } }) as const;

  it('(c) a guarded chain and a document that agrees (or states none) proceed', () => {
    expect(guardDecision({ documentCapabilities: 1, pin: verified(1), chainId: 31337 })).toEqual({
      kind: 'guarded',
    });
    expect(
      guardDecision({ documentCapabilities: undefined, pin: verified(3), chainId: 31337 }),
    ).toEqual({ kind: 'guarded' });
  });

  it('(a) a chain with no guard: refused in every mode, the flag overriding nothing, saying why', () => {
    const d = guardDecision({ documentCapabilities: 0, pin: verified(0), chainId: 31337 });
    expect(d).toEqual({
      kind: 'refused',
      code: 2,
      message:
        "This chain has no native read-set guard: describe() on chain 31337 at block 40 gives capabilities 0, capability b0 off (the deployment document agrees: activation.capabilities 0). No finished EFS edition ships without the guard: a deploy's genesis activation has capabilities 0 and its second activation sets 1, so b0 off means an interrupted deploy, not a chain to publish to. Without the read-set guard, the ledger checks only what a save writes, not what it was decided from: a save planned while the node lies about the chain's head (or lags behind it) can still land, on a chain it never saw, so a record could be sent twice. Nothing was sent. Finish the deploy (its second activation) and use its deployment document. --without-read-set-guard no longer overrides this, because no finished edition is without the guard.",
    });
    const none = guardDecision({ documentCapabilities: undefined, pin: verified(2), chainId: 1 });
    expect(none.kind === 'refused' && none.message).toContain(
      'gives capabilities 2, capability b0 off (the deployment document states no activation.capabilities)',
    );
  });

  it('(b) a document that contradicts the chain, either way: refused, exit 2, both values said', () => {
    for (const [doc, chain] of [
      ['0', '1'],
      ['1', '0'],
    ] as const) {
      const d = guardDecision({
        documentCapabilities: Number(doc),
        pin: {
          status: 'MISMATCH',
          basis: { blockNumber: 7n },
          mismatches: [{ what: 'capabilities', expected: doc, actual: chain }],
        },
        chainId: 31337,
      });
      expect(d).toEqual({
        kind: 'refused',
        code: 2,
        message: `The deployment document and the chain disagree about the read-set guard: the document's activation.capabilities is ${doc} (native read-set guard ${doc === '1' ? 'on' : 'off'}), but describe() on chain 31337 at block 7 gives capabilities ${chain} (native read-set guard ${chain === '1' ? 'on' : 'off'}). Nothing was sent. Use the chain's own deployment document; --without-read-set-guard does not override a document that contradicts the chain.`,
      });
    }
    // Never on a VERIFIED pin either, should one ever pass a document it did not compare.
    const d = guardDecision({ documentCapabilities: 0, pin: verified(1), chainId: 31337 });
    expect(d.kind === 'refused' && d.code).toBe(2);
  });

  it('another mismatch, or a pin that could not be read: refused before anything is planned', () => {
    const m = guardDecision({
      documentCapabilities: 1,
      pin: {
        status: 'MISMATCH',
        basis: { blockNumber: 7n },
        mismatches: [{ what: 'realmId', expected: '0xaa', actual: '0xbb' }],
      },
      chainId: 31337,
    });
    expect(m).toEqual({
      kind: 'refused',
      code: 2,
      message:
        "The deployment document does not match chain 31337 at block 7: realmId (document 0xaa, chain 0xbb). Nothing was sent. Use the chain's own deployment document.",
    });
    const u = guardDecision({
      documentCapabilities: 1,
      pin: { status: 'UNKNOWN', reason: { code: 'RPC_UNAVAILABLE', retry: 'transient' } },
      chainId: 31337,
    });
    expect(u.kind === 'refused' && [u.code, u.message]).toEqual([
      1,
      "The deployment couldn't be verified on chain 31337 (RPC_UNAVAILABLE, retry transient), so whether it has the read-set guard is not known. Nothing was sent.",
    ]);
  });
});

describe("every seed writer guards (guard: 'always', PM and Codex 2026-12-13)", () => {
  // A real planner on a real client whose pins are faked: a later pin without capability b0 makes a
  // step refuse before anything is read or signed, where the SDK's default ("auto") would plan it
  // unguarded. The RPC is a closed port: a planner that gets past the guard fails reading instead.
  const deployment = JSON.parse(
    readFileSync(
      join(import.meta.dirname, '../../tests/e2e/transcripts/client-a11y-create.deployment.json'),
      'utf8',
    ),
  );
  const writer = (guard: 'always' | 'auto') => ({
    principal: `0x${'0'.repeat(24)}${'70997970c51812dc3a010c7d01b50e0d17dc79c8'}` as `0x${string}`,
    guard,
  });
  const planWith = async (guard: 'always' | 'auto', capabilities: number) => {
    const { createEfs } = await import('@efs/sdk');
    const files = await import('@efs/sdk/files');
    const efs = createEfs({ rpcs: ['http://127.0.0.1:9/'], deployment });
    const pinned = {
      kind: 'efs.pin',
      status: 'VERIFIED',
      basis: { chainId: deployment.chainId, blockNumber: 40n, blockHash: `0x${'11'.repeat(32)}` },
      live: { capabilities },
      evidence: { attempts: [], requests: 0 },
    };
    // The client is frozen: the same client, its pins answered by `pinned`.
    const faked = Object.defineProperty(Object.create(efs), 'at', { value: async () => pinned });
    return files.planCreateFolder(faked, writer(guard) as never, {
      folder: { kind: 'home', address: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8' },
      name: 'notes',
    });
  };

  it('is set on every writer the engine creates', () => {
    expect(SEED_WRITER).toEqual({ guard: 'always' });
  });

  it('a pin without b0 refuses the step (NOT_VERIFIED_DEPLOYMENT), where "auto" would go on', async () => {
    const r = await planWith(SEED_WRITER.guard, 0);
    expect(r.status).toBe('UNKNOWN');
    const reason = (r as { reason: { code: string; retry: string; detail?: string } }).reason;
    expect([reason.code, reason.retry]).toEqual(['NOT_VERIFIED_DEPLOYMENT', 'never']);
    expect(reason.detail).toContain('guard: "always"');
    // "auto" plans on unguarded: past the guard, it goes on to read (and fails on the closed port).
    const auto = await planWith('auto', 0);
    expect((auto as { reason?: { code: string } }).reason?.code).toBe('RPC_UNAVAILABLE');
  });

  it('with b0 on, "always" goes past the guard exactly as "auto" does', async () => {
    const [always, auto] = [await planWith('always', 1), await planWith('auto', 1)];
    expect((always as { reason?: { code: string } }).reason?.code).toBe('RPC_UNAVAILABLE');
    expect(always.status).toBe(auto.status);
    expect((always as { reason?: { code: string } }).reason?.code).toBe(
      (auto as { reason?: { code: string } }).reason?.code,
    );
  });
});

describe('a gas reference measured on other content is refused, never used (PM 2026-12-13)', () => {
  const ref = (content: string): GasReference => ({
    schema: GAS_SCHEMA,
    content,
    measuredOn: { chainId: 14853, feeSchedule: 'shanghai' },
    steps: {},
  });
  it('refuses a mismatch from --gas-reference, the pack default or the base pack, saying both digests', () => {
    const at = (from: 'given' | 'pack' | 'base') =>
      referenceRefusal({ path: '/r.json', reference: ref('0xaa'), digest: '0xbb', from });
    expect(at('given')).toMatch(
      /^The gas reference \/r\.json \(--gas-reference\) was measured on other content/,
    );
    expect(at('pack')).toMatch(/^The pack's gas reference \/r\.json was measured on other content/);
    expect(at('base')).toMatch(/^The gas reference \/r\.json of the pack this one extends/);
    for (const m of [at('given'), at('pack'), at('base')])
      expect(m).toMatch(/it says 0xaa, the pack is 0xbb\. Refused: .* Nothing was sent\.$/);
  });
  it('lets a matching reference, or none, through', () => {
    expect(
      referenceRefusal({ path: '/r.json', reference: ref('0xbb'), digest: '0xbb', from: 'pack' }),
    ).toBeUndefined();
    expect(
      referenceRefusal({ path: '/r.json', reference: undefined, digest: '0xbb', from: 'given' }),
    ).toBeUndefined();
  });

  // The command itself, in this process (a spawned seed tool sat near vitest's 5 s limit): it
  // refuses (exit 2) before it reads --rpc, so no chain is needed. `process.exit` is caught as a
  // throw, so the run stops where the tool would, and its output is what it printed.
  const pack = {
    schema: 'efs-seed/1',
    curators: { a: { name: 'One' }, b: { name: 'Two' } },
    steps: [{ id: 'f', by: 'a', do: 'folder', name: 'F' }],
  };
  class Exit extends Error {
    readonly code: number | undefined;
    constructor(code: number | undefined) {
      super(`exit ${code}`);
      this.code = code;
    }
  }
  const run = async (dir: string, content: string, extra: string[] = []) => {
    const lines: string[] = [];
    const say = (...a: unknown[]) => {
      lines.push(a.map(String).join(' '));
    };
    const spies = [
      vi.spyOn(console, 'log').mockImplementation(say),
      vi.spyOn(console, 'error').mockImplementation(say),
      vi.spyOn(process, 'exit').mockImplementation((code?: string | number | null) => {
        throw new Exit(code === undefined || code === null ? undefined : Number(code));
      }),
    ];
    const was = process.env.EFS_SEED_COUNT_RPC;
    process.env.EFS_SEED_COUNT_RPC = '';
    let code: number | undefined;
    try {
      await runCli([
        '--deployment',
        join(dir, 'deployment.json'),
        '--rpc',
        'http://127.0.0.1:9/',
        '--content',
        content,
        '--state',
        join(dir, 'state'),
        ...extra,
      ]);
      code = 0;
    } catch (error) {
      if (error instanceof Exit) code = error.code;
      else lines.push(error instanceof Error ? error.message : String(error));
    } finally {
      for (const spy of spies) spy.mockRestore();
      if (was === undefined) delete process.env.EFS_SEED_COUNT_RPC;
      else process.env.EFS_SEED_COUNT_RPC = was;
    }
    return { code, out: lines.join('\n') };
  };
  const folder = () => {
    const dir = mkdtempSync(join(tmpdir(), 'efs-seed-ref-'));
    writeFileSync(join(dir, 'deployment.json'), '{}');
    for (const [name, doc] of [
      ['base', pack],
      ['top', { ...pack, extends: 'base', steps: [{ id: 'g', by: 'b', do: 'folder', name: 'G' }] }],
    ] as const) {
      mkdirSync(join(dir, name));
      writeFileSync(join(dir, name, 'seed.json'), JSON.stringify(doc));
    }
    return dir;
  };
  it('refuses a mismatched --gas-reference: exit 2, nothing fetched', async () => {
    const dir = folder();
    try {
      writeFileSync(join(dir, 'other.json'), JSON.stringify(ref('0x0bad')));
      const r = await run(dir, join(dir, 'base'), [
        '--plan',
        '--gas-reference',
        join(dir, 'other.json'),
      ]);
      expect(r.code, r.out).toBe(2);
      expect(r.out).toContain(
        `The gas reference ${join(dir, 'other.json')} (--gas-reference) was measured on other content`,
      );
      expect(r.out).not.toMatch(/fetch failed|ECONNREFUSED/);
      const missing = await run(dir, join(dir, 'base'), [
        '--plan',
        '--gas-reference',
        join(dir, 'nope.json'),
      ]);
      expect(missing.code, missing.out).toBe(2);
      expect(missing.out).toContain('no such file');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it("refuses a mismatched default: the pack's own, and the one of the pack it extends", async () => {
    const dir = folder();
    try {
      writeFileSync(join(dir, 'top', 'gas-reference.json'), JSON.stringify(ref('0x0bad')));
      const own = await run(dir, join(dir, 'top'), ['--plan']);
      expect(own.code, own.out).toBe(2);
      expect(own.out).toContain(
        `The pack's gas reference ${join(dir, 'top', 'gas-reference.json')} was measured on other content`,
      );
      rmSync(join(dir, 'top', 'gas-reference.json'));
      writeFileSync(join(dir, 'base', 'gas-reference.json'), JSON.stringify(ref('0x0bad')));
      const base = await run(dir, join(dir, 'top'), ['--plan']);
      expect(base.code, base.out).toBe(2);
      expect(base.out).toContain('of the pack this one extends was measured on other content');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
  it('a rehearsal re-recording the reference sets a stale one aside and goes on (it prices nothing from it)', async () => {
    const dir = folder();
    try {
      writeFileSync(join(dir, 'base', 'gas-reference.json'), JSON.stringify(ref('0x0bad')));
      const r = await run(dir, join(dir, 'base'), ['--write-gas-reference', join(dir, 'new.json')]);
      expect(r.out).toContain('measured on other content, not used; this rehearsal re-records it.');
      expect(r.out).not.toContain('Refused');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
