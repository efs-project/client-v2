import type { DeploymentInfo } from '@efs/sdk';
import type { EfsWriter, SequencePartInput } from '@efs/sdk/actions';
import { describe, expect, it, vi } from 'vitest';
import en from '../../ui/messages/en.json' with { type: 'json' };
import { anyFlagged, checkGas, type GasRules, gasRuns } from './gas-check.ts';

const CAP = 16_777_216n;
const D = {} as DeploymentInfo;
const part = (total: number) => ({ gas: 15_000_000, total }) as unknown as SequencePartInput;
// Stands in for the SDK's rule: flags the parts the test says, by their planned total.
const rules = (flag: (p: SequencePartInput) => boolean): GasRules => ({
  limitMayExceedCap: (_d, p) => flag(p),
  txGasCapOf: () => CAP,
});
const big = rules((p) => ((p as { total?: number }).total ?? 0) > 20_000_000);
const writer = (limits: readonly (unknown | null)[], planned = true) => {
  const planSequence = vi.fn(async (parts: readonly SequencePartInput[]) =>
    planned
      ? { kind: 'efs.planSequence', status: 'PLANNED', plans: parts.map((_, i) => ({ i })) }
      : { kind: 'efs.planSequence', status: 'UNKNOWN', at: 0, reason: {} },
  );
  const review = vi.fn(async (plan: { i: number }) => ({ gas: { limit: limits[plan.i] ?? null } }));
  return { planSequence, review } as unknown as Pick<EfsWriter, 'planSequence' | 'review'> & {
    planSequence: typeof planSequence;
    review: typeof review;
  };
};

describe('checkGas', () => {
  it('reads nothing when no part could be over the cap (prague, osaka, the fixture)', async () => {
    const w = writer([]);
    const parts = [part(14_000_000), part(3_000_000)];
    expect(anyFlagged(big, D, parts)).toBe(false);
    expect(await checkGas(big, D, w, parts)).toEqual({ kind: 'none' });
    expect(w.planSequence).not.toHaveBeenCalled();
    expect(w.review).not.toHaveBeenCalled();
  });

  it('reviews only the flagged parts, and names those over the cap, rounded up to the million', async () => {
    const w = writer([
      { ok: true, gas: 70_000_000n },
      null,
      { ok: true, gas: 88_400_001n },
      { ok: true, gas: 16_000_000n },
    ]);
    const parts = [part(59_000_000), part(1_000_000), part(77_000_000), part(30_000_000)];
    expect(await checkGas(big, D, w, parts)).toEqual({
      kind: 'over',
      total: 4,
      parts: [
        { part: 1, gas: 70_000_000 },
        { part: 3, gas: 89_000_000 },
      ],
    });
    // Planned once; part 2 isn't flagged, so never reviewed.
    expect(w.planSequence).toHaveBeenCalledTimes(1);
    expect(w.review.mock.calls.map(([p]) => (p as { i: number }).i)).toEqual([0, 2, 3]);
  });

  it("a part that can't fit one transaction refuses, with the SDK's count", async () => {
    const w = writer([{ ok: false, execution: 20_000_000n, detail: 'x', suggestedParts: 3 }]);
    expect(await checkGas(big, D, w, [part(60_000_000)])).toEqual({ kind: 'too-large', parts: 3 });
    // A later part is estimated before the parts it follows land, so only ever high: no refusal.
    const later = writer([
      { ok: true, gas: 70_000_000n },
      { ok: false, execution: 20_000_000n, detail: 'x', suggestedParts: 2 },
    ]);
    expect(await checkGas(big, D, later, [part(59_000_000), part(60_000_000)])).toEqual({
      kind: 'over',
      total: 2,
      parts: [{ part: 1, gas: 70_000_000 }],
    });
  });

  it('says nothing it could not read: no estimate, or the parts could not be planned', async () => {
    expect(await checkGas(big, D, writer([null]), [part(60_000_000)])).toEqual({ kind: 'none' });
    expect(await checkGas(big, D, writer([], false), [part(60_000_000)])).toEqual({ kind: 'none' });
  });

  it('groups consecutive parts with the same figure: a single part, a run, a run broken by another figure or a gap', () => {
    expect(gasRuns([])).toEqual([]);
    expect(gasRuns([{ part: 1, gas: 77_000_000 }])).toEqual([{ from: 1, to: 1, gas: 77_000_000 }]);
    const run = Array.from({ length: 17 }, (_, i) => ({ part: i + 2, gas: 77_000_000 }));
    expect(gasRuns(run)).toEqual([{ from: 2, to: 18, gas: 77_000_000 }]);
    expect(
      gasRuns([
        { part: 1, gas: 70_000_000 },
        { part: 2, gas: 77_000_000 },
        { part: 3, gas: 77_000_000 },
        { part: 4, gas: 78_000_000 },
        { part: 5, gas: 77_000_000 },
        // Part 6 wasn't flagged: 7 starts a new run, even at the same figure.
        { part: 7, gas: 77_000_000 },
      ]),
    ).toEqual([
      { from: 1, to: 1, gas: 70_000_000 },
      { from: 2, to: 3, gas: 77_000_000 },
      { from: 4, to: 4, gas: 78_000_000 },
      { from: 5, to: 5, gas: 77_000_000 },
      { from: 7, to: 7, gas: 77_000_000 },
    ]);
  });

  it("uses the PM's words", () => {
    expect(en['review.gasOverParts']).toBe(
      'Parts {$from :integer} to {$to :integer} need a gas limit of about {$gas :integer}. If your wallet shows a lower limit, raise it to at least this, or the save will fail.',
    );
    expect(en['review.gasOverOne']).toBe(
      'This save needs a gas limit of about {$gas :integer}. If your wallet shows a lower limit, raise it to at least this, or the save will fail.',
    );
    expect(en['review.gasOverPart']).toBe(
      'Part {$part :integer} needs a gas limit of about {$gas :integer}. If your wallet shows a lower limit, raise it to at least this, or the save will fail.',
    );
    expect(en['review.gasTooLarge']).toBe(
      'This save is too large for one transaction; it needs to be split into {$parts :integer} transactions. Nothing was sent.',
    );
  });
});
