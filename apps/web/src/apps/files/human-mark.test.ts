import type { Efs } from '@efs/sdk';
import type { GateLabel, UniqueHumanResult } from '@efs/sdk/integrations/biomapper';
import { describe, expect, it } from 'vitest';
import {
  type HumanCheck,
  HumanMarks,
  type HumanSource,
  humanMarkKey,
  humanSourceOf,
  sdkHumanCheck,
} from './human-mark.ts';

const efs = {} as Efs;
const A = '0x00000000000000000000000000000000000000aA';
const B = '0x00000000000000000000000000000000000000bb';
const source = (chainId = 5234, generation = 7n): HumanSource => ({
  efs,
  chainId,
  generation,
  network: 'Humanode',
});

type Status = UniqueHumanResult['status'];

/** A check whose answers the test gives, recording each call and its signal. */
function fakeCheck() {
  const calls: {
    account: string;
    chainId: number;
    signal: AbortSignal;
    answer: (s: Status) => void;
    fail: () => void;
  }[] = [];
  const check: HumanCheck = (s, account, signal) =>
    new Promise<Status>((resolve, reject) => {
      calls.push({
        account,
        chainId: s.chainId,
        signal,
        answer: resolve,
        fail: () => reject(new Error('read failed')),
      });
    });
  return { check, calls };
}

/** Flushes are run by the test: one per "turn". */
function manualTurns() {
  const pending: (() => void)[] = [];
  return {
    schedule: (f: () => void) => pending.push(f),
    turn: () => {
      for (const f of pending.splice(0)) f();
    },
    pending,
  };
}

const settled = () => new Promise((r) => setTimeout(r, 0));

describe('humanMarkKey', () => {
  it('keys on the count chain, the generation and the address, never sharing chains', () => {
    expect(humanMarkKey(source(5234, 7n), A)).toBe(humanMarkKey(source(5234, 7n), A.toLowerCase()));
    expect(humanMarkKey(source(5234, 7n), A)).not.toBe(humanMarkKey(source(26001993, 7n), A));
    expect(humanMarkKey(source(5234, 7n), A)).not.toBe(humanMarkKey(source(5234, 8n), A));
  });

  it('reads the same address again on another chain, and each chain keeps its own answer', async () => {
    const { check, calls } = fakeCheck();
    const turns = manualTurns();
    const marks = new HumanMarks(check, turns.schedule);
    const scope = new AbortController().signal;
    const onHumanode = marks.of(source(5234), A, scope);
    const onOther = marks.of(source(31337), A, scope);
    turns.turn();
    expect(calls.map((c) => c.chainId)).toEqual([5234, 31337]);
    calls[0]?.answer('UNIQUE');
    calls[1]?.answer('NOT_UNIQUE');
    await settled();
    expect(onHumanode.get()).toBe('verified');
    expect(onOther.get()).toBeUndefined();
    // Cached: asked again, no read.
    expect(marks.of(source(5234), A, scope).get()).toBe('verified');
    turns.turn();
    expect(calls).toHaveLength(2);
  });
});

describe('NOT_UNIQUE is not kept: an account verified meanwhile gets its mark on the next read', () => {
  it('no mark and no read again in that scope; a new scope (Check again) reads, and UNIQUE shows', async () => {
    const { check, calls } = fakeCheck();
    const turns = manualTurns();
    const marks = new HumanMarks(check, turns.schedule);
    const first = new AbortController().signal;
    const before = marks.of(source(), A, first);
    turns.turn();
    calls[0]?.answer('NOT_UNIQUE');
    await settled();
    expect(before.get()).toBeUndefined();
    marks.of(source(), A, first);
    turns.turn();
    expect(calls).toHaveLength(1);
    // The account verifies in another tab; Check again reads the poll anew (a new scope).
    const after = marks.of(source(), A, new AbortController().signal);
    turns.turn();
    expect(calls).toHaveLength(2);
    calls[1]?.answer('UNIQUE');
    await settled();
    expect(after.get()).toBe('verified');
  });
});

describe('a failed read shows no mark', () => {
  it.each([
    ['UNKNOWN', (c: { answer: (s: Status) => void }) => c.answer('UNKNOWN')],
    ['a throw', (c: { fail: () => void }) => c.fail()],
  ] as const)(
    '%s: nothing, and no read again for that scope; a new scope reads again',
    async (_, end) => {
      const { check, calls } = fakeCheck();
      const turns = manualTurns();
      const marks = new HumanMarks(check, turns.schedule);
      const scope = new AbortController().signal;
      const mark = marks.of(source(), A, scope);
      turns.turn();
      end(calls[0] as never);
      await settled();
      expect(mark.get()).toBeUndefined();
      expect(marks.of(source(), A, scope).get()).toBeUndefined();
      turns.turn();
      expect(calls).toHaveLength(1);
      marks.of(source(), A, new AbortController().signal);
      turns.turn();
      expect(calls).toHaveLength(2);
    },
  );

  it('never marks something that is not an address (a contract principal)', () => {
    const { check, calls } = fakeCheck();
    const turns = manualTurns();
    const marks = new HumanMarks(check, turns.schedule);
    expect(
      marks.of(source(), `0x${'ab'.repeat(32)}`, new AbortController().signal).get(),
    ).toBeUndefined();
    expect(turns.pending).toHaveLength(0);
    expect(calls).toHaveLength(0);
  });
});

describe('humanSourceOf: a local chain never shows verified', () => {
  const countChain = { chainId: 31337 };
  const gates: GateLabel[] = [
    { label: 'TEST', kind: 'test' as never, name: 'TEST' },
    { label: 'CUSTOM' },
    { label: 'UNKNOWN', reason: { code: 'RPC_FAILED' } as never },
  ];
  it.each(gates.map((g) => [g.label, g] as const))(
    '%s gate: no source, so no mark and no read',
    (_, gate) => {
      expect(
        humanSourceOf(
          efs,
          { gate: { address: A, ...gate } as never, countChain },
          undefined,
          'Local',
        ),
      ).toBeUndefined();
    },
  );
  it('VERIFIED_HUMANS (the SDK refuses it on anvil or Hardhat): its chain, generation and reader', () => {
    const reader = { kind: 'biomapper.countReader', chainId: 5234 } as const;
    const gate = {
      address: A,
      label: 'VERIFIED_HUMANS',
      kind: 'biomapper' as never,
      name: 'Biomapper',
      generation: 42n,
      currentGeneration: true,
    } as const;
    expect(humanSourceOf(efs, { gate, countChain: { chainId: 5234 } }, reader, 'Humanode')).toEqual(
      {
        efs,
        chainId: 5234,
        generation: 42n,
        network: 'Humanode',
        reader,
      },
    );
  });
});

describe('reads: batched per turn, aborted with their scope', () => {
  it('reads every name of a turn together, each address once, and none before the turn', () => {
    const { check, calls } = fakeCheck();
    const turns = manualTurns();
    const marks = new HumanMarks(check, turns.schedule);
    const scope = new AbortController().signal;
    marks.of(source(), A, scope);
    marks.of(source(), B, scope);
    marks.of(source(), A.toLowerCase(), scope);
    expect(calls).toHaveLength(0);
    expect(turns.pending).toHaveLength(1);
    turns.turn();
    expect(calls.map((c) => c.account)).toEqual([A.toLowerCase(), B]);
  });

  it('aborts a read once every scope waiting for it has ended, and caches nothing', async () => {
    const { check, calls } = fakeCheck();
    const turns = manualTurns();
    const marks = new HumanMarks(check, turns.schedule);
    const one = new AbortController();
    const two = new AbortController();
    const mark = marks.of(source(), A, one.signal);
    marks.of(source(), A, two.signal);
    turns.turn();
    one.abort();
    expect(calls[0]?.signal.aborted).toBe(false);
    two.abort();
    expect(calls[0]?.signal.aborted).toBe(true);
    calls[0]?.answer('UNIQUE');
    await settled();
    expect(mark.get()).toBeUndefined();
    // Forgotten, not failed: a new scope reads it again.
    marks.of(source(), A, new AbortController().signal);
    turns.turn();
    expect(calls).toHaveLength(2);
  });

  it('a name whose scope ended before its turn is never read', () => {
    const { check, calls } = fakeCheck();
    const turns = manualTurns();
    const marks = new HumanMarks(check, turns.schedule);
    const scope = new AbortController();
    marks.of(source(), A, scope.signal);
    scope.abort();
    turns.turn();
    expect(calls).toHaveLength(0);
  });

  it('flushes on a microtask by default', async () => {
    const { check, calls } = fakeCheck();
    const marks = new HumanMarks(check);
    marks.of(source(), A, new AbortController().signal);
    expect(calls).toHaveLength(0);
    await Promise.resolve();
    expect(calls).toHaveLength(1);
  });
});

describe('sdkHumanCheck', () => {
  it('asks isUniqueHuman in the source’s generation, on its count reader when it has one', async () => {
    const asked: unknown[] = [];
    const mod = {
      isUniqueHuman: async (...args: unknown[]) => {
        asked.push(args);
        return { status: 'UNIQUE' } as UniqueHumanResult;
      },
    } as never;
    const reader = { kind: 'biomapper.countReader', chainId: 5234 } as const;
    const signal = new AbortController().signal;
    await expect(sdkHumanCheck(mod)({ ...source(), reader }, A, signal)).resolves.toBe('UNIQUE');
    await sdkHumanCheck(mod)(source(), A, signal);
    expect(asked).toEqual([
      [efs, A, 7n, { signal, count: reader }],
      [efs, A, 7n, { signal }],
    ]);
  });
});
