import type { SequenceProgress } from '@efs/sdk/actions';
import { describe, expect, it } from 'vitest';
import en from '../ui/messages/en.json' with { type: 'json' };
import { SAVE_MESSAGE, type SaveOutcome, saveOutcome } from './save-outcome.ts';
import { rowSave, saveLevel, sayUrgently } from './save-row-state.ts';
import { unsettled } from './saves-state.ts';

const id = (n: number) => `0x${n.toString(16).padStart(2, '0').repeat(32)}` as const;

const p = (over: Partial<SequenceProgress>): SequenceProgress =>
  ({
    kind: 'efs.sequence',
    sequenceId: id(1),
    account: `0x${'ab'.repeat(20)}`,
    state: 'NOT_STARTED',
    final: false,
    total: 1,
    committed: 0,
    ...over,
  }) as SequenceProgress;

// Only (code, retry) pairs the SDK emits, as save-outcome.test.ts uses them.
const inFlight = (n: number) => p({ sequenceId: id(n), state: 'IN_FLIGHT', total: 2 });
const refused = (n: number) =>
  p({ sequenceId: id(n), reason: { code: 'USER_REJECTED', retry: 'never' } as never });
const declinedPart2 = (n: number) =>
  p({
    sequenceId: id(n),
    state: 'PARTIAL',
    total: 2,
    committed: 1,
    reason: { code: 'USER_REJECTED', retry: 'never' } as never,
  });
const walletLost = (n: number) =>
  p({
    sequenceId: id(n),
    state: 'IN_FLIGHT',
    reason: { code: 'WALLET_DISCONNECTED', retry: 'after-reconcile' } as never,
  });
const changedPartly = (n: number) =>
  p({
    sequenceId: id(n),
    state: 'PARTIAL',
    total: 2,
    committed: 1,
    reason: {
      code: 'STALE',
      retry: 'after-replan',
      revert: { selector: '0x12345678', error: 'E_CAS', args: [1n, 2n] },
    } as never,
  });

describe('rowSave: the worst state at a place wins, not the newest', () => {
  it('one failed and one in-flight save on the same row shows "Not saved"', () => {
    for (const saves of [
      [inFlight(1), refused(2)],
      [refused(2), inFlight(1)],
    ]) {
      expect(rowSave(saves)).toEqual({
        level: 'needs',
        sequenceId: id(2),
        id: 'files.pending.failed',
        values: {},
      });
    }
    expect(en['files.pending.failed']).toBe('Not saved');
  });

  it('a part declined says the banner\'s "Partially saved (1 of 2)", and Show goes to that save', () => {
    const row = rowSave([inFlight(1), walletLost(3), declinedPart2(2)]);
    expect(row).toEqual({
      level: 'needs',
      sequenceId: id(2),
      id: 'save.partial',
      values: { committed: 1, total: 2 },
    });
    // The banner's own words for that save begin the same way.
    expect(en['save.declinedPart'].startsWith('Partially saved (')).toBe(true);
    expect(en['save.partial'].startsWith('Partially saved (')).toBe(true);
  });

  it('"Checking" outranks "Saving"; "Saving" alone is the old word', () => {
    expect(rowSave([inFlight(1), walletLost(3)])).toMatchObject({
      level: 'checking',
      sequenceId: id(3),
      id: 'files.pending.checking',
    });
    expect(rowSave([inFlight(1)])).toMatchObject({ level: 'saving', id: 'files.pending' });
  });

  it('a save that changed under it is "Not saved", even with parts on chain (the banner says so)', () => {
    expect(rowSave([changedPartly(4)])).toMatchObject({ id: 'files.pending.failed' });
  });

  it('a tie goes to the first listed; settled saves show nothing', () => {
    expect(rowSave([refused(5), refused(6)])?.sequenceId).toBe(id(5));
    expect(rowSave([p({ state: 'COMPLETE', final: true })])).toBeUndefined();
    expect(rowSave([])).toBeUndefined();
  });

  it('a save held for an earlier one of the same bytes needs the person once that one settles', () => {
    const at = (folder: string) =>
      ({ kind: 'files.create', folder: `0x${folder.repeat(32)}`, name: 'photo.png' }) as never;
    const twin = (over: Partial<SequenceProgress>) =>
      p({ sequenceId: id(8), state: 'COMPLETE', final: false, effect: at('fd'), ...over });
    const held = p({
      sequenceId: id(9),
      effect: at('fe'),
      reason: { code: 'ALREADY_ATTEMPTED', retry: 'never', twin: { sequenceId: id(8) } } as never,
    });
    expect(saveOutcome(held).kind).toBe('held');
    // Still confirming (or unknown: no list): it waits, "Saving".
    expect(rowSave([held], [twin({}), held])).toMatchObject({ level: 'saving' });
    expect(rowSave([held])).toMatchObject({ level: 'saving' });
    // Final: the banner offers Send again, and the row says so, with Show.
    expect(rowSave([held], [twin({ final: true }), held])).toEqual({
      level: 'needs',
      sequenceId: id(9),
      id: 'files.pending.failed',
      values: {},
    });
  });

  it('every unsettled save shows something, and only unsettled ones do', () => {
    const states = ['NOT_STARTED', 'PARTIAL', 'IN_FLIGHT', 'COMPLETE', 'ABANDONED'] as const;
    for (const state of states) {
      const save = p({ state, total: 2, committed: state === 'PARTIAL' ? 1 : 0 });
      expect(rowSave([save]) !== undefined, state).toBe(unsettled(save));
    }
  });
});

describe('saveLevel and sayUrgently', () => {
  it('places every outcome kind', () => {
    // Exhaustiveness is the compiler's; this keeps the levels honest for each kind.
    const levels = Object.fromEntries(
      (Object.keys(SAVE_MESSAGE) as SaveOutcome['kind'][]).map((kind) => [
        kind,
        saveLevel({ kind } as SaveOutcome),
      ]),
    );
    expect(levels).toMatchObject({
      saved: 'done',
      confirming: 'done',
      abandoned: 'done',
      checking: 'saving',
      held: 'saving',
      'wallet-lost': 'checking',
      'undone-checking': 'checking',
      'funds-late': 'checking',
      refused: 'needs',
      declined: 'needs',
      funds: 'needs',
    });
  });

  it('says failures and doubt assertively, progress and success politely', () => {
    expect(sayUrgently(saveOutcome(refused(1)))).toBe(true);
    expect(sayUrgently(saveOutcome(declinedPart2(1)))).toBe(true);
    expect(sayUrgently(saveOutcome(walletLost(1)))).toBe(true);
    expect(sayUrgently(saveOutcome(inFlight(1)))).toBe(false);
    expect(sayUrgently(saveOutcome(p({ state: 'COMPLETE' })))).toBe(false);
  });
});
