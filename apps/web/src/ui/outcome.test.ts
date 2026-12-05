import { describe, expect, it } from 'vitest';
import en from './messages/en.json' with { type: 'json' };
import {
  describeOutcome,
  NO_RECORD,
  outcomeActions,
  outcomeMessageIds,
  shownMessage,
} from './outcome.ts';

describe('describeOutcome', () => {
  it('maps known statuses', () => {
    expect(describeOutcome('write', 'COMMITTED').tone).toBe('success');
    expect(describeOutcome('write', 'AMBIGUOUS')).toMatchObject({ retry: 'after-reconcile' });
    expect(describeOutcome('coverage', 'PARTIAL').tone).toBe('neutral');
  });

  it('never shows an unrecognized status as success or absence', () => {
    for (const kind of ['read', 'coverage', 'bytes', 'write', 'pin'] as const) {
      const view = describeOutcome(kind, 'SOMETHING_NEW');
      expect(view.tone).toBe('warning');
      expect(view.message).toBe('outcome.unrecognized');
      expect(view.code).toBe('SOMETHING_NEW');
    }
    // Inherited object keys must not be mistaken for statuses.
    expect(describeOutcome('read', 'toString').message).toBe('outcome.unrecognized');
  });

  it('only COMMITTED counts as done for writes', () => {
    for (const code of ['SUBMITTED', 'AMBIGUOUS', 'UNKNOWN', 'STALE', 'BUSY', 'NOT_SENT']) {
      expect(describeOutcome('write', code).tone).not.toBe('success');
    }
  });

  it('has a catalog message for every outcome', () => {
    for (const id of outcomeMessageIds()) expect(Object.hasOwn(en, id), id).toBe(true);
  });
});

describe('UNKNOWN LIMITS_MISMATCH (sdk-v2 1ee625b): a configuration error', () => {
  it('has its own copy and no retry, on every kind; a surface never words it as "can\'t read right now"', () => {
    for (const kind of ['read', 'coverage', 'bytes', 'pin', 'write'] as const) {
      const view = describeOutcome(kind, 'UNKNOWN', 'LIMITS_MISMATCH');
      expect(view).toEqual({
        tone: 'danger',
        message: 'outcome.limitsMismatch',
        code: 'UNKNOWN',
        reason: 'LIMITS_MISMATCH',
      });
      expect(outcomeActions(view, { retryable: true, canReset: true })).toEqual([]);
      expect(shownMessage(view, 'outcome.read.unknown')).toBe('outcome.limitsMismatch');
    }
    expect(outcomeMessageIds()).toContain('outcome.limitsMismatch');
  });
});

describe('UNKNOWN BEHIND (the read floor)', () => {
  it('has its own copy, keeps the code and the reason, and is retried as transient', () => {
    for (const kind of ['read', 'coverage', 'bytes', 'pin'] as const) {
      expect(describeOutcome(kind, 'UNKNOWN', 'BEHIND')).toEqual({
        tone: 'warning',
        message: 'outcome.behind',
        retry: 'transient',
        code: 'UNKNOWN',
        reason: 'BEHIND',
      });
    }
  });

  it('only for UNKNOWN: any other status keeps its own copy, and other reasons the generic one', () => {
    expect(describeOutcome('read', 'INVALID', 'BEHIND').message).toBe('outcome.read.invalid');
    expect(describeOutcome('read', 'UNKNOWN', 'RPC_FAILED')).toMatchObject({
      message: 'outcome.read.unknown',
      reason: 'RPC_FAILED',
    });
    expect(describeOutcome('read', 'UNKNOWN')).not.toHaveProperty('reason');
  });

  it('offers Start over only for BEHIND, only where the host can reset, and only beside Try again', () => {
    const behind = describeOutcome('read', 'UNKNOWN', 'BEHIND');
    const other = describeOutcome('read', 'UNKNOWN', 'RPC_FAILED');
    expect(outcomeActions(behind, { retryable: true, canReset: true })).toEqual([
      'retry',
      'startOver',
    ]);
    expect(outcomeActions(behind, { retryable: true, canReset: false })).toEqual(['retry']);
    expect(outcomeActions(other, { retryable: true, canReset: true })).toEqual(['retry']);
    expect(outcomeActions(behind, { retryable: false, canReset: true })).toEqual([]);
  });

  it('its message is in the catalog check', () => {
    expect(outcomeMessageIds()).toContain('outcome.behind');
  });
});

describe("shownMessage (a surface's own words for a plain UNKNOWN)", () => {
  it("uses the surface's copy for UNKNOWN, never over BEHIND or another status", () => {
    const own = 'files.synonyms.unknown' as const;
    expect(shownMessage(describeOutcome('read', 'UNKNOWN', 'RPC_FAILED'), own)).toBe(own);
    expect(shownMessage(describeOutcome('read', 'UNKNOWN'), own)).toBe(own);
    expect(shownMessage(describeOutcome('read', 'UNKNOWN', 'BEHIND'), own)).toBe('outcome.behind');
    expect(shownMessage(describeOutcome('read', 'INVALID'), own)).toBe('outcome.read.invalid');
    expect(shownMessage(describeOutcome('read', 'UNKNOWN'))).toBe('outcome.read.unknown');
  });
});

describe('NO_RECORD (nothing had this id at the block read)', () => {
  it('reads as not found yet, never as gone for good, and is retried as transient', () => {
    // The client's reason on ABSENT_PROVEN (openObject, openPath's start, listFolder).
    expect(describeOutcome('read', 'ABSENT_PROVEN', NO_RECORD)).toEqual({
      tone: 'warning',
      message: 'outcome.notFoundYet',
      retry: 'transient',
      reasonOnly: true,
      code: 'ABSENT_PROVEN',
      reason: NO_RECORD,
    });
    // The SDK's reason on INVALID (lookupEntry, resolvePath's `from`: sdk-v2 5046ab4 folders.ts).
    expect(describeOutcome('read', 'INVALID', NO_RECORD)).toEqual({
      tone: 'warning',
      message: 'outcome.notFoundYet',
      retry: 'transient',
      reasonOnly: true,
      code: 'INVALID',
      reason: NO_RECORD,
    });
    expect(
      outcomeActions(describeOutcome('read', 'ABSENT_PROVEN', NO_RECORD), {
        retryable: true,
        canReset: false,
      }),
    ).toEqual(['retry']);
  });

  it('only with that reason: a plain ABSENT_PROVEN keeps its own copy, with no retry', () => {
    expect(describeOutcome('read', 'ABSENT_PROVEN')).toMatchObject({
      message: 'outcome.read.absentProven',
    });
    expect(describeOutcome('read', 'ABSENT_PROVEN')).not.toHaveProperty('retry');
    expect(describeOutcome('read', 'UNKNOWN', NO_RECORD).message).toBe('outcome.read.unknown');
    expect(describeOutcome('read', 'INVALID').message).toBe('outcome.read.invalid');
    // Never a status of its own: the SDK sends it only as a reason.
    expect(describeOutcome('read', NO_RECORD).message).toBe('outcome.unrecognized');
  });

  it('its message is in the catalog check', () => {
    expect(outcomeMessageIds()).toContain('outcome.notFoundYet');
  });
});
