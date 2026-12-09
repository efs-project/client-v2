import type { FolderRow } from '@efs/sdk/files';
import type { VotePlanResult, VoteSendResult } from '@efs/sdk/integrations/biomapper';
import { describe, expect, it } from 'vitest';
import {
  coins,
  decidedCopy,
  gateCopy,
  pollRow,
  reviewWhat,
  sendOutcome,
  shownCoins,
  viewOfOpen,
} from './poll-model.ts';
import { VIEW_POLL } from './view-model.ts';

const row = (name: string, kind: 'file' | 'folder' = 'file') =>
  ({
    name,
    kind,
    target: kind === 'file' ? { kind: 'file', subject: `0x${name.length}` } : { kind: 'folder' },
  }) as unknown as FolderRow;

describe('pollRow', () => {
  it('finds the folder’s own file named exactly view.poll.json', () => {
    expect(pollRow([row('README.md'), row(VIEW_POLL)])?.name).toBe(VIEW_POLL);
  });
  it('ignores other cases, folders and other names', () => {
    expect(pollRow([row('View.poll.json')])).toBeUndefined();
    expect(pollRow([row(VIEW_POLL, 'folder')])).toBeUndefined();
    expect(pollRow([row('poll.json')])).toBeUndefined();
  });
});

describe('gateCopy: the SDK’s label only (PM rules, 2026-12-08)', () => {
  it('VERIFIED_HUMANS names Biomapper, and says when the generation has ended', () => {
    const base = {
      label: 'VERIFIED_HUMANS',
      kind: 'eligibility',
      name: 'x',
      generation: 5n,
    } as const;
    expect(gateCopy({ ...base, currentGeneration: true })).toEqual({
      mark: 'files.poll.mark.verified',
      line: 'files.poll.gate.verified',
      variant: 'success',
      oldGeneration: false,
    });
    expect(gateCopy({ ...base, currentGeneration: false }).oldGeneration).toBe(true);
  });
  it('TEST is marked', () => {
    expect(gateCopy({ label: 'TEST', kind: 'eligibility', name: 'x' }).mark).toBe(
      'files.poll.mark.test',
    );
  });
  it('CUSTOM is marked as a custom gate and claims nothing', () => {
    expect(gateCopy({ label: 'CUSTOM' })).toMatchObject({
      mark: 'files.poll.mark.custom',
      line: 'files.poll.gate.custom',
    });
  });
  it('UNKNOWN has no mark at all, and carries the SDK reason code', () => {
    const copy = gateCopy({ label: 'UNKNOWN', reason: { code: 'RPC_UNAVAILABLE' } as never });
    expect(copy.mark).toBeUndefined();
    expect(copy.line).toBe('files.poll.gate.unknown');
    expect(copy.reason).toBe('RPC_UNAVAILABLE');
  });
  it('only UNKNOWN carries a reason', () => {
    expect(gateCopy({ label: 'CUSTOM' } as never).reason).toBeUndefined();
    expect(gateCopy({ label: 'TEST', kind: 'x', name: 'y' } as never).reason).toBeUndefined();
  });
});

describe('viewOfOpen', () => {
  it('leaves PRESENT to be counted, and names every other state', () => {
    expect(viewOfOpen({ status: 'PRESENT' } as never)).toBeUndefined();
    expect(viewOfOpen({ status: 'INVALID', why: 'x' } as never)).toEqual({ phase: 'invalid' });
    expect(viewOfOpen({ status: 'OTHER_CHAIN' } as never)).toEqual({ phase: 'other-chain' });
    expect(viewOfOpen({ status: 'MASKED' } as never)).toEqual({
      phase: 'unavailable',
      status: 'MASKED',
    });
  });
});

describe('decidedCopy', () => {
  it('says why the winner is shown', () => {
    expect(decidedCopy('votes')).toBe('files.poll.decided.votes');
    expect(decidedCopy('tie')).toBe('files.poll.decided.tie');
    expect(decidedCopy('no-votes')).toBe('files.poll.decided.none');
  });
});

describe('coins', () => {
  it('turns wei into coins for display', () => {
    expect(coins(0n)).toBe(0);
    expect(coins(10n ** 18n)).toBe(1);
    // A first vote on Humanode: about 91,100 gas at 715,000 gwei.
    expect(coins(91_100n * 715_000n * 10n ** 9n)).toBeCloseTo(65.1365, 4);
  });
});

describe('shownCoins: a cost never shows as 0 unless it is 0, and "at most" never shows low', () => {
  const show = (n: number, digits = 4) =>
    new Intl.NumberFormat('en', { maximumSignificantDigits: digits }).format(n);
  it('keeps four digits of a tiny local fee', () => {
    // A take-back on a local anvil: about 30,000 gas at 1.75 gwei.
    const wei = 30_123n * 1_750_000_000n;
    expect(show(shownCoins(wei, 'nearest'))).toBe('0.00005272');
    expect(show(shownCoins(wei, 'up'))).toBe('0.00005272');
    expect(shownCoins(1n, 'nearest')).toBeGreaterThan(0);
    expect(shownCoins(0n, 'up')).toBe(0);
  });
  it('Humanode: about 21 HMND for a take-back, the bound rounded up', () => {
    const fee = 29_999n * 715_000n * 10n ** 9n; // 21.449285 HMND
    expect(show(shownCoins(fee, 'nearest'))).toBe('21.45');
    expect(show(shownCoins(fee, 'up'))).toBe('21.45');
    const max = 91_101n * 715_000n * 10n ** 9n; // 65.137215 HMND
    expect(show(shownCoins(max, 'nearest'))).toBe('65.14');
    expect(shownCoins(max, 'up')).toBeGreaterThanOrEqual(coins(max));
    expect(show(shownCoins(65_130_001n * 10n ** 12n, 'up'))).toBe('65.14');
    expect(show(shownCoins(65_130_001n * 10n ** 12n, 'nearest'))).toBe('65.13');
  });
});

const planned = (
  action: 'vote' | 'retract',
  previous: { index: number; label: string } | null,
  choice?: { index: number; label: string; target: string },
) =>
  ({
    status: 'PLANNED',
    plan: { action },
    review: { previous, ...(choice ? { choice } : {}) },
  }) as unknown as Extract<VotePlanResult, { status: 'PLANNED' }>;

describe('reviewWhat', () => {
  const dawn = { index: 1, label: 'Dawn', target: '0x1' };
  it('a first vote, a change and a retract each say what they do', () => {
    expect(reviewWhat(planned('vote', null, dawn))).toEqual({
      id: 'files.poll.review.vote',
      values: { label: 'Dawn' },
    });
    expect(reviewWhat(planned('vote', { index: 0, label: 'Night' }, dawn))).toEqual({
      id: 'files.poll.review.change',
      values: { from: 'Night', label: 'Dawn' },
    });
    expect(reviewWhat(planned('retract', { index: 1, label: 'Dawn' }))).toEqual({
      id: 'files.poll.review.retract',
      values: { from: 'Dawn' },
    });
  });
  it('says nothing it can’t back (no choice, or nothing to take back)', () => {
    expect(reviewWhat(planned('vote', null))).toBeUndefined();
    expect(reviewWhat(planned('retract', null))).toBeUndefined();
  });
});

describe('sendOutcome: a vote is never sent again by itself', () => {
  const r = (status: VoteSendResult['status']) => ({ status }) as VoteSendResult;
  it('COMMITTED and REVERTED read the poll again', () => {
    expect(sendOutcome(r('COMMITTED'), 'vote')).toMatchObject({
      message: 'files.poll.done.vote',
      reread: true,
      locked: false,
    });
    expect(sendOutcome(r('COMMITTED'), 'retract').message).toBe('files.poll.done.retract');
    expect(sendOutcome(r('REVERTED'), 'vote')).toMatchObject({ reread: true, locked: false });
  });
  it('SUBMITTED and AMBIGUOUS lock voting until a check', () => {
    expect(sendOutcome(r('SUBMITTED'), 'vote')).toMatchObject({ locked: true, reread: false });
    expect(sendOutcome(r('AMBIGUOUS'), 'vote')).toMatchObject({
      message: 'files.poll.ambiguous',
      locked: true,
      reread: false,
    });
  });
  it('NOT_SENT leaves voting open', () => {
    expect(sendOutcome(r('NOT_SENT'), 'vote')).toMatchObject({ locked: false, reread: false });
  });
});
