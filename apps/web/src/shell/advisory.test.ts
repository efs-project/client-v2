// The discarded-attempt line and its handback (client issue 188), against the SDK's own shapes.
import type { Hex } from '@efs/sdk';
import type { DiscardAdvisory, SequenceProgress } from '@efs/sdk/actions';
import { describe, expect, it } from 'vitest';
import en from '../ui/messages/en.json' with { type: 'json' };
import {
  advisoryLine,
  advisoryMemo,
  advisoryOf,
  handBack,
  keepAdvisory,
  reviewShown,
} from './advisory.ts';
import { saveAction, saveMessage, saveOutcome, saveValues } from './save-outcome.ts';
import { saveLevel } from './save-row-state.ts';

const word = (k: number) => `0x${k.toString(16).padStart(64, '0')}` as Hex;
const LOCK = 'efs:31337:0x01:0x02:0x03';

/** An advisory as the SDK gives it: `id` stands for its hash of lock, risk, at-risk and active ids. */
function advisory(over: Partial<DiscardAdvisory> & { readonly id: Hex }): DiscardAdvisory {
  return {
    kind: 'efs.discardAdvisory',
    lock: LOCK,
    risk: 'NONE',
    active: [],
    attempts: [],
    ...over,
  };
}
const attempt = (planId: Hex, hidden = false) => ({
  planId,
  discardedAt: 1,
  stage: 'SUBMITTED' as const,
  proves: null,
  collision: { state: 'UNKNOWN' as const },
  outcome: 'UNKNOWN' as const,
  ...(hidden ? { hidden: { at: 2 } } : {}),
});
const NONE = advisory({ id: word(1) });
const ACTIVE = advisory({
  id: word(2),
  risk: 'UNKNOWN',
  active: [word(0xb07)],
  attempts: [attempt(word(0xb07))],
});
// Every attempt hidden: risk stays UNKNOWN (the press still counts it), and no line shows.
const HIDDEN = advisory({
  id: word(3),
  risk: 'UNKNOWN',
  active: [],
  attempts: [attempt(word(0xb07), true)],
});
const UNREAD = advisory({ id: word(4), risk: 'UNREAD' });

const progress = (over: Partial<SequenceProgress>): SequenceProgress =>
  ({
    kind: 'efs.sequence',
    sequenceId: word(0x5a7e),
    account: `0x${'ab'.repeat(20)}`,
    state: 'NOT_STARTED',
    final: false,
    total: 1,
    committed: 0,
    ...over,
  }) as SequenceProgress;
const changed = (a: DiscardAdvisory, committed = 0, total = 1) =>
  progress({
    state: committed > 0 ? 'PARTIAL' : 'NOT_STARTED',
    committed,
    total,
    reason: {
      code: 'ADVISORY_CHANGED',
      retry: 'after-review',
      detail:
        'an earlier discarded transaction from this account that could still go through was not shown in the review',
      advisory: a,
    } as never,
  });

describe('the line', () => {
  it('a warning that shows (active): the scoped line, in the SDK issue 90 words', () => {
    expect(advisoryLine(ACTIVE)).toBe('save.advisoryActive');
    expect(en['save.advisoryActive']).toBe(
      'An earlier transaction from this account may still go through. If it does, this save could fail and still cost a fee.',
    );
  });

  it('the journal could not be read (UNREAD): the conditional line', () => {
    expect(advisoryLine(UNREAD)).toBe('save.advisoryUnread');
    expect(en['save.advisoryUnread']).toBe(
      'If you discarded an earlier transaction from this account, it may still go through. If it does, this save could fail and still cost a fee.',
    );
  });

  it('none: NONE, every attempt hidden (keyed on active, never on risk), or no advisory given', () => {
    expect(advisoryLine(NONE)).toBeUndefined();
    expect(HIDDEN.risk).toBe('UNKNOWN');
    expect(advisoryLine(HIDDEN)).toBeUndefined();
    expect(advisoryLine(undefined)).toBeUndefined();
  });

  it('the memo is keyed on the id: a warning turned back on shows again, a same id is reused', () => {
    const memo = advisoryMemo();
    expect(memo(ACTIVE)).toBe('save.advisoryActive');
    // Hidden since: same risk, a new id, no line.
    expect(memo(HIDDEN)).toBeUndefined();
    // Turned back on: a new id again, never the stale memo's "none".
    const restored = advisory({ ...ACTIVE, id: word(5) });
    expect(memo(restored)).toBe('save.advisoryActive');
    // The same id is the same line, even from another object (structuredClone keeps it).
    expect(memo(structuredClone(restored))).toBe('save.advisoryActive');
    expect(memo(undefined)).toBeUndefined();
  });
});

describe('where the shown advisory comes from, and what is kept', () => {
  it("a progress's own, or an ADVISORY_CHANGED reason's (the current one, read under the lock)", () => {
    expect(advisoryOf(progress({ advisory: NONE }))).toBe(NONE);
    expect(advisoryOf({ ...changed(ACTIVE), advisory: NONE })).toBe(ACTIVE);
    expect(advisoryOf(undefined)).toBeUndefined();
  });

  it('missing never means NONE: an onProgress snapshot or a BUSY answer keeps the last one given', () => {
    const snapshot = progress({ state: 'IN_FLIGHT' });
    expect(keepAdvisory(ACTIVE, snapshot)).toBe(ACTIVE);
    const busy = progress({ reason: { code: 'BUSY', retry: 'transient' } as never });
    expect(keepAdvisory(ACTIVE, busy)).toBe(ACTIVE);
    // A throw has no progress at all.
    expect(keepAdvisory(ACTIVE, undefined)).toBe(ACTIVE);
    // A newer one replaces it, a shrink included.
    expect(keepAdvisory(ACTIVE, progress({ advisory: NONE }))).toBe(NONE);
    expect(keepAdvisory(NONE, changed(ACTIVE))).toBe(ACTIVE);
  });

  it("a review shows its last send's answer, else its plan's", () => {
    expect(reviewShown({ advisory: NONE }, undefined)).toBe(NONE);
    expect(reviewShown({ advisory: NONE }, {})).toBe(NONE);
    expect(reviewShown({ advisory: NONE }, { advisory: ACTIVE })).toBe(ACTIVE);
  });

  it('a read after a hide before any send outranks the plan, and a send since outranks it', () => {
    expect(reviewShown({ advisory: ACTIVE }, undefined, NONE)).toBe(NONE);
    expect(reviewShown({ advisory: ACTIVE }, {}, NONE)).toBe(NONE);
    expect(reviewShown({ advisory: NONE }, { advisory: ACTIVE }, NONE)).toBe(ACTIVE);
  });
});

describe('the handback', () => {
  it('every paying press passes the advisory shown, as given; none shown passes none', () => {
    const opts = { batch: 'auto' as const, settleMs: 0 };
    expect(handBack(opts, ACTIVE)).toEqual({ ...opts, reviewedAdvisory: ACTIVE });
    expect(handBack(opts, ACTIVE).reviewedAdvisory).toBe(ACTIVE);
    expect(handBack(opts, undefined)).toBe(opts);
    expect(handBack(opts, undefined)).not.toHaveProperty('reviewedAdvisory');
  });

  it("ADVISORY_CHANGED: the review comes back with the reason's line; the next press hands that one back", () => {
    const answer = changed(ACTIVE);
    // The review before the press showed NONE (no line); the answer brings the current one.
    const shown = keepAdvisory(NONE, answer);
    expect(advisoryLine(shown)).toBe('save.advisoryActive');
    expect(handBack({}, shown).reviewedAdvisory).toBe(ACTIVE);
  });
});

describe('ADVISORY_CHANGED and PLAN_ID_TAKEN as outcomes', () => {
  it('ADVISORY_CHANGED: nothing sent, the person sends again (a save resumes: Send again or Continue), never by itself', () => {
    const none = saveOutcome(changed(ACTIVE));
    expect(none).toEqual({ kind: 'advisory-changed', committed: 0, total: 1 });
    expect(saveMessage(none)).toBe('save.advisoryChanged');
    expect(saveAction(none)).toBe('send-again');
    expect(saveLevel(none)).toBe('needs');
    const part = saveOutcome(changed(ACTIVE, 1, 2));
    expect(saveMessage(part)).toBe('save.advisoryChangedPart');
    expect(saveValues(part, String, String, 'en')).toEqual({ committed: 1, total: 2 });
    expect(saveAction(part)).toBe('continue');
  });

  it('ADVISORY_CHANGED with no line left (the last warning hidden since): the words never ask to read a warning', () => {
    const none = saveOutcome(changed(ACTIVE));
    const part = saveOutcome(changed(ACTIVE, 1, 2));
    // A review (Send again) and a row or the announcer (Continue on a partial save): with the line
    // drawn, the words point at it; with none drawn, they don't.
    expect(saveMessage(none, { warned: true })).toBe('save.advisoryChanged');
    expect(saveMessage(part, { warned: true })).toBe('save.advisoryChangedPart');
    expect(saveMessage(none, { warned: false })).toBe('save.advisoryChangedClear');
    expect(saveMessage(part, { warned: false })).toBe('save.advisoryChangedClearPart');
    for (const id of ['save.advisoryChangedClear', 'save.advisoryChangedClearPart'] as const)
      expect((en as Record<string, string>)[id]).not.toMatch(/warning/i);
    // The press is the same either way: the person's, never by itself.
    expect(saveAction(none)).toBe('send-again');
    expect(saveAction(part)).toBe('continue');
    // Every other outcome's words don't depend on the line.
    const notThrough = saveOutcome(progress({ state: 'NOT_STARTED', committed: 0, total: 1 }));
    expect(saveMessage(notThrough, { warned: false })).toBe(saveMessage(notThrough));
  });

  it("PLAN_ID_TAKEN: the SDK's words, a different plan prepared by the person, no retry", () => {
    const taken = (committed: number) =>
      progress({
        state: committed > 0 ? 'PARTIAL' : 'NOT_STARTED',
        committed,
        total: 2,
        reason: {
          code: 'PLAN_ID_TAKEN',
          retry: 'after-replan',
          detail:
            'Another deployment has a saved transaction record with this plan ID. Nothing was sent for this step. Prepare a different plan and review it.',
        } as never,
      });
    const o = saveOutcome(taken(0));
    expect(o).toEqual({ kind: 'plan-id-taken', committed: 0, total: 2 });
    expect(saveMessage(o)).toBe('save.planIdTaken');
    expect(en['save.planIdTaken']).toBe(taken(0).reason?.detail);
    // Never the same plan again: Review changes (a new plan), never Continue, Send again or Try again.
    expect(saveAction(o)).toBe('reopen');
    const part = saveOutcome(taken(1));
    expect(saveMessage(part)).toBe('save.planIdTakenPart');
    expect(saveAction(part)).toBe('reopen');
  });
});
