// The engine's move step and its journal of sends, on a fake SDK (no chain): what the engine
// decides from the planner's answers. The same rules on a real chain, with the read-back, are
// tests/e2e/seed-move.spec.ts (live only).
//
// - A move stops UNSENT when the new name already holds another file of this curator's, or when
//   both names hold this file; it is a no-op (0 tx, said plainly) when the chain already has it.
// - After a move's send, it reads back and stops if the old name still lists, the new name is not
//   the same file, or the file's versions changed.
// - The journal bug (fixed here): a save that answered NOT_STARTED (PIN_NOT_HELD) and landed on its
//   resume inside settle() was recorded and logged as 0 tx, 0 gas, because the step's sends were
//   read before settle(). They are read after it now, on a first send and on a rerun's settle.
// - A step that would publish a name its curator once held in that folder and has since moved or
//   removed stops UNSENT (the SDK's listRemoved, every page, read once per folder and curator in a
//   run). No exception: a file a later move step has moved is proven at its later place first.
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { parseSeed, type Seed } from './content.ts';
import { type CuratorSetup, runSeed, SeedStop } from './engine.ts';
import { memoryProgress, type Progress, type StepRecord } from './progress.ts';

const A = `0x${'1'.repeat(40)}`;
const B = `0x${'2'.repeat(40)}`;
const principal = (addr: string) => `0x${'0'.repeat(24)}${addr.slice(2)}`;
const RPC = 'http://127.0.0.1:1/';
const BASIS = { blockNumber: 5n, blockHash: `0x${'ab'.repeat(32)}` };
const SUBJECT = `0x${'5'.repeat(64)}`;
const OTHER = `0x${'6'.repeat(64)}`;
const SEQ = `0x${'7'.repeat(64)}`;
const HASH = `0x${'8'.repeat(64)}`;

/** What the fake SDK answers, set by each test. */
const fake = vi.hoisted(() => ({
  move: undefined as unknown,
  create: undefined as unknown,
  /** planCreateFile's answer at a name other than the step's own (a later move's place). */
  createAt: {} as Record<string, unknown>,
  createCalls: [] as { name: string; verify?: boolean | undefined }[],
  /** runSequence's answer. */
  run: undefined as unknown,
  /** reconcileSequence's answer. */
  reconcile: undefined as unknown,
  /** What resume answers; it sends one transaction first (through the curator's signer). */
  resume: undefined as unknown,
  runCalls: 0,
  resumeCalls: 0,
  /** listFolderAll's rows, by call. */
  rows: [] as unknown[][],
  /** openFile's revisions, newest first: [revision, parent?]. */
  versions: [] as string[],
  /** Each curator's send listener (the real one is the signer's). */
  listeners: [] as ((tx: { hash: string; gasLimit: bigint }) => void)[],
  receipt: true,
  urls: new Set<string>(),
  /** listRemoved's pages, by call (a page with no rows when none is left). */
  removed: [] as unknown[],
  removedCalls: [] as { folder: unknown; author: string; cursor?: unknown }[],
}));

vi.mock('@efs/sdk', async (orig) => ({
  ...(await orig<typeof import('@efs/sdk')>()),
  createEfs: () => ({
    deployment: { chainId: 31337 },
    lens: { mineFirst: (...x: unknown[]) => x, from: (x: unknown) => x },
  }),
}));

vi.mock('@efs/sdk/actions', async (orig) => ({
  ...(await orig<typeof import('@efs/sdk/actions')>()),
  createWriter: async (_efs: unknown, o: { authorizer: { account: string }; journal: never }) => {
    const journal = o.journal as { putSequence: (r: unknown) => Promise<void> };
    return {
      principal: principal(o.authorizer.account),
      pendingSequences: async () => [],
      runSequence: async () => {
        fake.runCalls++;
        await journal.putSequence({ sequenceId: SEQ });
        // A save that landed sent its part through the curator's signer.
        if ((fake.run as { state?: string }).state === 'COMPLETE')
          for (const l of fake.listeners) l({ hash: HASH, gasLimit: 30_000n });
        return fake.run;
      },
      reconcileSequence: async () => fake.reconcile,
      resume: async () => {
        fake.resumeCalls++;
        for (const l of fake.listeners) l({ hash: HASH, gasLimit: 30_000n });
        return fake.resume;
      },
      abandon: async () => ({ sequenceId: SEQ, state: 'ABANDONED', committed: 0, total: 1 }),
    };
  },
}));

vi.mock('@efs/sdk/files', async (orig) => ({
  ...(await orig<typeof import('@efs/sdk/files')>()),
  planCreateFile: async (
    _efs: unknown,
    _w: unknown,
    input: { name: string; content: { verify?: boolean } },
  ) => {
    fake.createCalls.push({ name: input.name, verify: input.content.verify });
    return fake.createAt[input.name] ?? fake.create;
  },
  planMoveEntries: async () => fake.move,
  planLinkEntries: async () => ({
    status: 'PLANNED',
    parts: [{}],
    review: { parts: 1 },
    basis: BASIS,
  }),
  listRemoved: async (
    _efs: unknown,
    input: { folder: unknown; author: string },
    o: { cursor?: unknown },
  ) => {
    fake.removedCalls.push({ ...input, ...(o.cursor ? { cursor: o.cursor } : {}) });
    return fake.removed.shift() ?? { status: 'PRESENT', rows: [] };
  },
  listFolderAll: async () => ({ status: 'PRESENT', rows: fake.rows.shift() ?? [] }),
  openFile: async (_efs: unknown, target: { kind: string; recordId?: string }) => {
    const at = target.kind === 'file' ? 0 : fake.versions.indexOf(target.recordId as string);
    const revision = fake.versions[at] as string;
    const parent = fake.versions[at + 1];
    return {
      status: 'PRESENT',
      basis: BASIS,
      file: {
        revision,
        ...(parent ? { parent } : {}),
        revisionPublisher: principal(A),
        sha256: `0x${createHash('sha256')
          .update(TEXTS['r.md'] as string)
          .digest('hex')}`,
      },
    };
  },
}));

const TEXTS: Record<string, string> = { 'r.md': '# Read me' };
const pack = (more: unknown[] = []): Seed =>
  parseSeed(
    {
      schema: 'efs-seed/1',
      curators: { a: { name: 'One' }, b: { name: 'Two' } },
      steps: [
        { id: 'p', by: 'a', do: 'path', words: ['demo'] },
        { id: 'f', by: 'a', do: 'file', in: 'p', name: 'README.md', text: 'r.md' },
        ...more,
      ],
    },
    (f) => TEXTS[f] as string,
  );
const MOVE = { id: 'm', by: 'a', do: 'move', file: 'f', name: 'wiki.md' };

const curator = (account: string): CuratorSetup => ({
  account,
  authorizer: { kind: 'eip1193', profile: 'direct', provider: {} as never, account } as never,
  journal: {
    getSequence: async () => ({ sequenceId: SEQ, parts: [] }),
    putSequence: async () => {},
  } as never,
  sent: (l) => {
    fake.listeners.push(l);
  },
  wallet: {} as never,
});

/** The library's first two steps, done: the path, and the file README.md (subject SUBJECT). */
const libraryDone = (seed: Seed): Progress => {
  const progress = memoryProgress();
  const [p, f] = seed.steps;
  if (!p || !f) throw new Error('pack');
  progress.put('p', {
    state: 'done',
    digest: progress.stepDigest(p),
    out: { kind: 'folder', ref: { kind: 'path', words: ['demo'] } },
    parts: 0,
    txs: [],
    measured: true,
  });
  progress.put('f', {
    state: 'done',
    digest: progress.stepDigest(f),
    out: { kind: 'file', subject: SUBJECT, revision: '0xr1' },
    parts: 1,
    txs: [],
    measured: true,
  });
  return progress;
};

const run = async (seed: Seed, progress: Progress) => {
  const lines: string[] = [];
  const result = runSeed({
    rpcUrl: RPC,
    deployment: {},
    seed,
    curators: { a: curator(A), b: curator(B) },
    progress,
    log: (l) => lines.push(l),
    finalityPollMs: 1,
    settlePollMs: 1,
  });
  return { result, lines };
};

beforeEach(() => {
  Object.assign(fake, {
    move: undefined,
    create: undefined,
    createAt: {},
    createCalls: [],
    run: undefined,
    reconcile: undefined,
    resume: undefined,
    runCalls: 0,
    resumeCalls: 0,
    rows: [],
    versions: [],
    listeners: [],
    receipt: true,
    urls: new Set<string>(),
    removed: [],
    removedCalls: [],
  });
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    fake.urls.add(url);
    const { id, method, params } = JSON.parse(init.body) as {
      id: number;
      method: string;
      params: unknown[];
    };
    const result =
      method === 'eth_getBlockByNumber'
        ? params[0] === 'finalized'
          ? { number: '0x100' }
          : { hash: BASIS.blockHash }
        : method === 'eth_getTransactionReceipt'
          ? fake.receipt
            ? { gasUsed: '0x5208', status: '0x1', blockNumber: '0x5', blockHash: BASIS.blockHash }
            : null
          : null;
    return new Response(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
});

const refused = (...r: unknown[]) => ({ status: 'REFUSED', refused: r, basis: BASIS });
const taken = (subject: string) => ({
  index: 0,
  code: 'NAME_TAKEN_MINE',
  entry: { name: 'wiki.md' },
  existing: { target: { kind: 'file', subject }, admission: 1n },
});
const absent = { index: 0, code: 'ENTRY_ABSENT', entry: { name: 'README.md' } };

describe('a move step in a pack', () => {
  const bad =
    (step: Record<string, unknown>, extra: unknown[] = []) =>
    () =>
      pack([...extra, step]);

  it("takes the curator's own file step, a new name, and optionally a folder", () => {
    expect(pack([MOVE]).steps[2]).toEqual(MOVE);
    const to = { ...MOVE, to: 'q' };
    expect(pack([{ id: 'q', by: 'a', do: 'path', words: ['demo', 'x'] }, to]).steps[3]).toEqual(to);
  });

  it("refuses another curator's file, the same place, a non-file, and a name the pack fills", () => {
    expect(bad({ ...MOVE, by: 'b' })).toThrow(/another curator's file/);
    expect(bad({ ...MOVE, name: 'README.md' })).toThrow(/a move needs a new name or a new folder/);
    expect(bad({ ...MOVE, file: 'p' })).toThrow(/is a path step; expected file$/);
    expect(bad({ ...MOVE, to: 'f' })).toThrow(/is a file step; expected folder or path or root/);
    expect(
      bad(MOVE, [{ id: 'g', by: 'a', do: 'file', in: 'p', name: 'wiki.md', text: 'r.md' }]),
    ).toThrow(/step "g" already puts this curator's file at wiki.md there/);
    // A second move starts where the first left it.
    expect(bad({ ...MOVE, id: 'm2', name: 'wiki.md' }, [MOVE])).toThrow(/already wiki.md there/);
    expect(pack([MOVE, { ...MOVE, id: 'm2', name: 'README.md' }]).steps).toHaveLength(4);
  });
});

describe('the engine moves an entry (fake SDK)', () => {
  it('stops UNSENT when the new name holds another file of this curator', async () => {
    const seed = pack([MOVE]);
    const progress = libraryDone(seed);
    fake.move = refused(taken(OTHER));
    const { result } = await run(seed, progress);
    await expect(result).rejects.toThrow(SeedStop);
    await expect(result).rejects.toThrow(
      /the chain already has this curator's move there, but it is not this step's\. On chain: wiki\.md holds this curator's file 0x6{64}\. .*Nothing was sent\./,
    );
    expect(fake.runCalls + fake.resumeCalls).toBe(0);
    expect(progress.get('m')).toBeUndefined();
  });

  it('stops UNSENT when both names hold this file (the old name still lists it)', async () => {
    const seed = pack([MOVE]);
    const progress = libraryDone(seed);
    fake.move = refused(taken(SUBJECT));
    const { result } = await run(seed, progress);
    await expect(result).rejects.toThrow(
      /both README\.md and wiki\.md hold this curator's file .* Nothing was sent\./,
    );
    expect(fake.runCalls).toBe(0);
  });

  it('is a no-op when the chain already has it: 0 tx, and the log says already renamed', async () => {
    const seed = pack([MOVE]);
    const progress = libraryDone(seed);
    fake.move = refused(absent, taken(SUBJECT));
    const { result, lines } = await run(seed, progress);
    await result;
    expect(fake.runCalls).toBe(0);
    expect(progress.get('m')).toMatchObject({ state: 'done', out: { kind: 'move' }, txs: [] });
    expect(lines.join('\n')).toMatch(
      /m \(move, curator a\): already renamed, nothing to send: README\.md is no longer this curator's, and wiki\.md is this file/,
    );
    // And again from its record: nothing planned, nothing sent.
    fake.move = undefined;
    const again = await run(seed, progress);
    await again.result;
    expect(again.lines.join('\n')).toMatch(/m \(move, curator a\): already saved/);
    expect(fake.runCalls).toBe(0);
  });

  it('after the send, reads back: the old name gone, the same file at the new name, its versions as before', async () => {
    const seed = pack([MOVE]);
    const progress = libraryDone(seed);
    fake.move = { status: 'PLANNED', parts: [{}], review: { parts: 1 }, basis: BASIS };
    fake.run = { sequenceId: SEQ, state: 'COMPLETE', committed: 1, total: 1, final: true };
    fake.versions = ['0xr2', '0xr1'];
    const mine = principal(A);
    fake.rows = [
      [{ name: 'other.md', author: mine, target: { kind: 'file', subject: OTHER } }],
      [{ name: 'wiki.md', author: mine, target: { kind: 'file', subject: SUBJECT } }],
    ];
    const { result, lines } = await run(seed, progress);
    await result;
    expect(lines.join('\n')).toMatch(
      /read back: README\.md no longer lists for this curator, wiki\.md is file 0x5{64}, 2 versions as before/,
    );
    expect(lines.join('\n')).toMatch(/m \(move, curator a\): saved \(1 tx, 21,000 gas\)/);
    // Its reads and sends went to the run's RPC only.
    expect([...fake.urls]).toEqual([RPC]);
  });

  it('a rerun with no record: a file the pack moves later is proven at its later name, never made again', async () => {
    const seed = pack([MOVE]);
    const progress = memoryProgress();
    // README.md is free for this curator (the move is done), so a create there would plan.
    fake.create = {
      status: 'PLANNED',
      parts: [{}],
      review: { file: { subject: OTHER }, revision: '0xnew', parts: 1 },
      basis: BASIS,
    };
    fake.createAt = { 'wiki.md': refused(taken(SUBJECT)) };
    fake.move = refused(absent, taken(SUBJECT));
    fake.versions = ['0xr1'];
    const { result, lines } = await run(seed, progress);
    await result;
    expect(fake.runCalls).toBe(0);
    expect(fake.createCalls).toEqual([
      { name: 'README.md', verify: undefined },
      { name: 'wiki.md', verify: undefined },
    ]);
    expect(progress.get('f')).toMatchObject({
      state: 'done',
      out: { kind: 'file', subject: SUBJECT, revision: '0xr1' },
      txs: [],
    });
    expect(lines.join('\n')).toMatch(
      /f \(file, curator a\): already on chain at wiki\.md, where step m moves it, proven this step's/,
    );
    expect(lines.join('\n')).toMatch(/m \(move, curator a\): already renamed, nothing to send/);
    // Proven at its later place before any send: the removed names are never read.
    expect(fake.removedCalls).toEqual([]);
  });

  it('stops after the send when it does not read back as a rename', async () => {
    const seed = pack([MOVE]);
    const progress = libraryDone(seed);
    fake.move = { status: 'PLANNED', parts: [{}], review: { parts: 1 }, basis: BASIS };
    fake.run = { sequenceId: SEQ, state: 'COMPLETE', committed: 1, total: 1, final: true };
    fake.versions = ['0xr1'];
    const mine = principal(A);
    fake.rows = [
      [{ name: 'README.md', author: mine, target: { kind: 'file', subject: SUBJECT } }],
      [{ name: 'wiki.md', author: mine, target: { kind: 'file', subject: OTHER } }],
    ];
    const { result } = await run(seed, progress);
    await expect(result).rejects.toThrow(
      /does not read back as a rename: README\.md still lists for this curator; wiki\.md lists file 0x6{64}, not file 0x5{64}/,
    );
  });
});

describe('the journal records what a resumed save sent (engine.ts, saveStep)', () => {
  const created = {
    status: 'PLANNED',
    parts: [{}],
    review: { file: { subject: SUBJECT }, revision: '0xr1', parts: 1 },
    basis: BASIS,
  };
  const landed = { sequenceId: SEQ, state: 'COMPLETE', committed: 1, total: 1, final: true };

  it('a save that answered NOT_STARTED (PIN_NOT_HELD) and landed on its resume: 1 tx and its gas', async () => {
    const seed = pack();
    const progress = memoryProgress();
    fake.create = created;
    fake.run = {
      sequenceId: SEQ,
      state: 'NOT_STARTED',
      committed: 0,
      total: 1,
      reason: { code: 'PIN_NOT_HELD' },
    };
    fake.resume = landed;
    const { result, lines } = await run(seed, progress);
    await result;
    expect(fake.resumeCalls).toBe(1);
    const done = progress.get('f') as Extract<StepRecord, { state: 'done' }>;
    expect(done.txs).toEqual([{ hash: HASH, gasLimit: '30000', gasUsed: '21000', ok: true }]);
    expect(done.measured).toBe(true);
    expect(lines.join('\n')).toMatch(/f \(file, curator a\): saved \(1 tx, 21,000 gas\)/);
  });

  it('a resumed send with no receipt read: its gas is unknown, never 0, and the step is not measured', async () => {
    const seed = pack();
    const progress = memoryProgress();
    fake.create = created;
    fake.run = {
      sequenceId: SEQ,
      state: 'NOT_STARTED',
      committed: 0,
      total: 1,
      reason: { code: 'PIN_NOT_HELD' },
    };
    fake.resume = landed;
    fake.receipt = false;
    const { result, lines } = await run(seed, progress);
    await result;
    const done = progress.get('f') as Extract<StepRecord, { state: 'done' }>;
    expect(done.txs).toEqual([{ hash: HASH, gasLimit: '30000' }]);
    expect(done.measured).toBe(false);
    expect(lines.join('\n')).toMatch(
      /saved \(1 tx, 0 gas, gas unknown for 1 \(no receipt read\)\)/,
    );
  });

  it("a rerun that settles an earlier save by resuming it records the resume's send", async () => {
    const seed = pack();
    const progress = memoryProgress();
    const [p, f] = seed.steps;
    if (!p || !f) throw new Error('pack');
    progress.put('p', {
      state: 'done',
      digest: progress.stepDigest(p),
      out: { kind: 'folder', ref: { kind: 'path', words: ['demo'] } },
      parts: 0,
      txs: [],
      measured: true,
    });
    progress.put('f', {
      state: 'started',
      digest: progress.stepDigest(f),
      out: { kind: 'file', subject: SUBJECT, revision: '0xr1' },
      parts: 1,
      sequenceId: SEQ,
      txs: [],
    });
    fake.reconcile = {
      sequenceId: SEQ,
      state: 'NOT_STARTED',
      committed: 0,
      total: 1,
      reason: { code: 'PIN_NOT_HELD' },
    };
    fake.resume = landed;
    const { result, lines } = await run(seed, progress);
    await result;
    const done = progress.get('f') as Extract<StepRecord, { state: 'done' }>;
    expect(done.txs).toHaveLength(1);
    expect(done.txs[0]).toMatchObject({ hash: HASH, gasUsed: '21000' });
    expect(lines.join('\n')).toMatch(/saved \(settled; sent on resuming: 1 tx, 21,000 gas\)/);
  });
});

describe('a name the curator moved or removed (engine.ts, refuseRemovedName)', () => {
  const created = {
    status: 'PLANNED',
    parts: [{}],
    review: { file: { subject: SUBJECT }, revision: '0xr1', parts: 1 },
    basis: BASIS,
  };
  const landed = { sequenceId: SEQ, state: 'COMPLETE', committed: 1, total: 1, final: true };
  const row = (name: string, state: 'RELEASED' | 'MASKED', last = 'KNOWN') => ({
    name,
    position: `0x${'9'.repeat(64)}`,
    state,
    revision: 2n,
    removedAt: 3n,
    last,
    ...(last === 'KNOWN' ? { target: { kind: 'file', subject: SUBJECT } } : {}),
  });
  const CURSOR = { v: 1, query: `0x${'c'.repeat(64)}`, from: '50', after: '50' };

  it('stops UNSENT when the curator released that name there, found on a later page', async () => {
    const seed = pack();
    const progress = memoryProgress();
    fake.create = created;
    fake.run = landed;
    fake.removed = [
      { status: 'PRESENT', rows: [row('other.md', 'RELEASED')], next: CURSOR },
      { status: 'PRESENT', rows: [row('README.md', 'RELEASED')] },
    ];
    const { result } = await run(seed, progress);
    await expect(result).rejects.toThrow(SeedStop);
    await expect(result).rejects.toThrow(
      /f \(file, curator a\): curator a once had README\.md in this folder and has since moved or removed it \(RELEASED\)\. .*a person decides\. Nothing was sent for it\./,
    );
    expect(fake.runCalls + fake.resumeCalls).toBe(0);
    expect(progress.get('f')).toBeUndefined();
    // Both pages, the second from the first's cursor, as this curator.
    expect(fake.removedCalls).toEqual([
      { folder: { kind: 'path', words: ['demo'] }, author: principal(A) },
      { folder: { kind: 'path', words: ['demo'] }, author: principal(A), cursor: CURSOR },
    ]);
  });

  it('stops UNSENT on a name it hid there too (MASKED), and when the read cannot decide', async () => {
    const seed = pack();
    fake.create = created;
    fake.removed = [{ status: 'PRESENT', rows: [row('README.md', 'MASKED')] }];
    await expect((await run(seed, memoryProgress())).result).rejects.toThrow(
      /moved or removed it \(MASKED: removed with hide\)\..*Nothing was sent for it\./,
    );
    fake.removed = [{ status: 'UNKNOWN', reason: { code: 'NOT_YET_DECIDABLE' } }];
    await expect((await run(seed, memoryProgress())).result).rejects.toThrow(
      /couldn't read whether curator a removed an entry from this folder \(UNKNOWN.*Nothing was sent for it\./,
    );
    expect(fake.runCalls).toBe(0);
  });

  it('a file the pack moves later, not moved yet: one read, nothing removed, and it sends', async () => {
    const seed = pack([MOVE]);
    const progress = memoryProgress();
    // The move is not made yet: README.md and wiki.md both plan, so nothing is proven.
    fake.create = created;
    fake.run = landed;
    fake.move = refused(absent, taken(SUBJECT));
    fake.versions = ['0xr1'];
    const { result } = await run(seed, progress);
    await result;
    expect(fake.runCalls).toBe(1);
    expect(progress.get('f')).toMatchObject({ state: 'done' });
    expect(fake.removedCalls).toEqual([
      { folder: { kind: 'path', words: ['demo'] }, author: principal(A) },
    ]);
  });

  it('stops UNSENT: a file the pack moves to a folder whose step comes after it, its old name released', async () => {
    // The move's folder has no output yet when the file step runs, so its later place can't be
    // proven: with README.md released, a send would make a second file.
    const seed = pack([
      { id: 'q', by: 'a', do: 'path', words: ['demo', 'wiki'] },
      { ...MOVE, to: 'q' },
    ]);
    const progress = memoryProgress();
    const [p] = seed.steps;
    if (!p) throw new Error('pack');
    progress.put('p', {
      state: 'done',
      digest: progress.stepDigest(p),
      out: { kind: 'folder', ref: { kind: 'path', words: ['demo'] } },
      parts: 0,
      txs: [],
      measured: true,
    });
    fake.create = created;
    fake.run = landed;
    fake.removed = [{ status: 'PRESENT', rows: [row('README.md', 'RELEASED')] }];
    const { result } = await run(seed, progress);
    await expect(result).rejects.toThrow(
      /f \(file, curator a\): curator a once had README\.md in this folder and has since moved or removed it \(RELEASED\)\..*Nothing was sent for it\./,
    );
    expect(fake.runCalls + fake.resumeCalls).toBe(0);
    expect(fake.createCalls).toEqual([{ name: 'README.md', verify: undefined }]);
    expect(progress.get('f')).toBeUndefined();
  });

  it("reads once per folder and curator in a run, and a hide of only another's entry is not a stop", async () => {
    const seed = parseSeed(
      {
        schema: 'efs-seed/1',
        curators: { a: { name: 'One' }, b: { name: 'Two' } },
        steps: [
          { id: 'p', by: 'a', do: 'path', words: ['demo'] },
          { id: 'q', by: 'a', do: 'path', words: ['demo', 'more'] },
          { id: 'f', by: 'a', do: 'file', in: 'p', name: 'README.md', text: 'r.md' },
          { id: 'g', by: 'a', do: 'file', in: 'p', name: 'other.md', text: 'r.md' },
          { id: 'h', by: 'b', do: 'file', in: 'p', name: 'b.md', text: 'r.md' },
          { id: 'i', by: 'a', do: 'file', in: 'q', name: 'q.md', text: 'r.md' },
          { id: 'j', by: 'a', do: 'link', in: 'p', name: 'link.md', target: 'h' },
        ],
      },
      (f) => TEXTS[f] as string,
    );
    const progress = memoryProgress();
    for (const [id, words] of [
      ['p', ['demo']],
      ['q', ['demo', 'more']],
    ] as const) {
      const step = seed.steps.find((x) => x.id === id);
      if (!step) throw new Error('pack');
      progress.put(id, {
        state: 'done',
        digest: progress.stepDigest(step),
        out: { kind: 'folder', ref: { kind: 'path', words: [...words] } },
        parts: 0,
        txs: [],
        measured: true,
      });
    }
    fake.create = created;
    fake.run = landed;
    // Curator a once hid someone else's other.md there (no bind of its own before): not its name.
    fake.removed = [{ status: 'PRESENT', rows: [row('other.md', 'MASKED', 'NEVER_BOUND')] }];
    const { result } = await run(seed, progress);
    await result;
    // Five sends (four files and the link), three reads: the link's folder was read for a already.
    expect(fake.runCalls).toBe(5);
    const reads = fake.removedCalls.map((c) => `${c.author.slice(-1)} ${JSON.stringify(c.folder)}`);
    expect(reads).toEqual([
      `1 {"kind":"path","words":["demo"]}`,
      `2 {"kind":"path","words":["demo"]}`,
      `1 {"kind":"path","words":["demo","more"]}`,
    ]);
  });
});
