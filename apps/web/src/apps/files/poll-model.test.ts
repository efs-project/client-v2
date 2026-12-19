import {
  BIOMAPPER_CHAINS,
  type VotePlanResult,
  type VoteSendResult,
} from '@efs/sdk/integrations/biomapper';
import { describe, expect, it } from 'vitest';
import type { EffectiveCountNetwork } from '../../platform/settings/model.ts';
import en from '../../ui/messages/en.json' with { type: 'json' };
import {
  askedBy,
  ballotOf,
  basisForCount,
  coins,
  countedOn,
  countNetworkName,
  countsKnown,
  currentForVote,
  elsewhereOf,
  gateCopy,
  gateSentence,
  keepsLastWinner,
  maySendVote,
  mayStillVote,
  nextOutcome,
  onHumanodeMainnet,
  pinnedCount,
  pollFacts,
  pollNotice,
  readerConfigs,
  reflectsVote,
  reviewWhat,
  rulesLine,
  sameBasis,
  sameOutcome,
  sendOutcome,
  sendsWherePlanned,
  settingOutcome,
  shownCoins,
  totalLine,
  viewOfOpen,
  voterFor,
  voterOffer,
} from './poll-model.ts';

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
      who: 'files.poll.who.verified',
      variant: 'success',
    });
    // An ended generation keeps the label and mark; its line says which generation counts.
    expect(gateCopy({ ...base, currentGeneration: false })).toEqual({
      mark: 'files.poll.mark.verified',
      line: 'files.poll.gate.verifiedEarlier',
      who: 'files.poll.who.verifiedEarlier',
      variant: 'success',
    });
  });
  it('TEST is marked', () => {
    expect(gateCopy({ label: 'TEST', kind: 'eligibility', name: 'x' }).mark).toBe(
      'files.poll.mark.test',
    );
    // Alone on its own line (the vote review) it takes its noun: a bare "Test" reads as the network's.
    expect(gateCopy({ label: 'TEST', kind: 'eligibility', name: 'x' }).alone).toBe(
      'files.poll.mark.testAlone',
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

describe('pollFacts: who can vote (by the gate label), what it decides, standing', () => {
  const verified = (currentGeneration: boolean) =>
    ({
      label: 'VERIFIED_HUMANS',
      kind: 'eligibility',
      name: 'x',
      generation: 5n,
      currentGeneration,
    }) as const;
  it('says who can vote for each label kind', () => {
    expect(pollFacts(verified(true), 'theme').who).toBe('files.poll.who.verified');
    expect(pollFacts(verified(false), 'theme').who).toBe('files.poll.who.verifiedEarlier');
    expect(pollFacts({ label: 'TEST', kind: 'eligibility', name: 'x' }, 'theme').who).toBe(
      'files.poll.who.test',
    );
    expect(pollFacts({ label: 'CUSTOM' } as never, 'theme').who).toBe('files.poll.who.custom');
    expect(pollFacts({ label: 'UNKNOWN', reason: { code: 'X' } } as never, 'theme').who).toBe(
      'files.poll.who.unknown',
    );
  });
  it('a setting poll’s leader applies now; a plain poll’s only leads', () => {
    expect(pollFacts(verified(true), 'theme')).toEqual({
      who: 'files.poll.who.verified',
      standing: 'files.poll.standing',
    });
    expect(pollFacts(verified(true), undefined)).toEqual({
      who: 'files.poll.who.verified',
      standing: 'files.poll.standingPlain',
    });
  });
});

describe('the facts carry what the gate sentence said, once (PM 2026-12-10)', () => {
  const verified = (currentGeneration: boolean) =>
    ({
      label: 'VERIFIED_HUMANS',
      kind: 'eligibility',
      name: 'x',
      generation: 5n,
      currentGeneration,
    }) as const;
  const test = { label: 'TEST', kind: 'eligibility', name: 'x' } as const;
  const custom = { label: 'CUSTOM' } as never;
  const unknown = { label: 'UNKNOWN', reason: { code: 'X' } } as never;
  const text = (id: string | undefined) => (id ? (en as Record<string, string>)[id] : undefined);

  it('the sentence stays only for a custom or unknown gate', () => {
    expect(gateSentence(verified(true))).toBeUndefined();
    expect(gateSentence(verified(false))).toBeUndefined();
    expect(gateSentence(test)).toBeUndefined();
    expect(gateSentence(custom)).toBe('files.poll.gate.custom');
    expect(gateSentence(unknown)).toBe('files.poll.gate.unknown');
  });
  it('who verifies: the mark beside the title and the who line name Humanode Biomapper', () => {
    expect(text(gateCopy(verified(true)).mark)).toContain('Humanode Biomapper');
    for (const current of [true, false]) {
      const who = text(pollFacts(verified(current), 'theme').who) ?? '';
      expect(who).toContain("Humanode's Biomapper");
      expect(who).toContain('one counted vote per verified account');
      // Never an unqualified "every human".
      expect(who).not.toMatch(/every (verified )?human/i);
    }
  });
  it('an earlier generation: the who line says so', () => {
    expect(text(pollFacts(verified(false), 'theme').who)).toContain('(an earlier generation)');
    expect(text(pollFacts(verified(true), 'theme').who)).toContain('(this generation)');
  });
  it('a test poll: the who line says its votes are not people', () => {
    expect(text(pollFacts(test, 'theme').who)).toContain('its votes are not people');
  });
  it('a plain poll’s facts never say applies, shown or look', () => {
    for (const gate of [verified(true), verified(false), test, custom, unknown]) {
      const facts = pollFacts(gate, undefined);
      for (const id of [facts.who, facts.standing])
        expect(text(id) ?? '').not.toMatch(/appl|shown|look/i);
    }
    expect(pollFacts(test, undefined).standing).toBe('files.poll.standingPlain');
  });
});

describe('askedBy: who asked is the poll’s publisher; an adopter is said apart', () => {
  const nameOf = (p: string) => `name(${p.toLowerCase()})`;
  it('the publisher names "Who asked"; a different entry author is "Shown here by"', () => {
    expect(askedBy('0xPUBLISHER', '0xADOPTER', nameOf)).toEqual({
      asked: 'name(0xpublisher)',
      shownBy: 'name(0xadopter)',
    });
  });
  it('the same account (any case) or no entry author: no extra line', () => {
    expect(askedBy('0xAbC', '0xabc', nameOf)).toEqual({ asked: 'name(0xabc)' });
    expect(askedBy('0xAbC', undefined, nameOf)).toEqual({ asked: 'name(0xabc)' });
  });
});

describe('pollNotice: one quiet line for the poll that isn’t shown, and for it alone', () => {
  it('the view poll keeps its lines', () => {
    expect(pollNotice({ phase: 'invalid' })).toEqual({ id: 'files.poll.invalid', retry: false });
    expect(pollNotice({ phase: 'unavailable', status: 'UNKNOWN' })).toEqual({
      id: 'files.poll.unavailable',
      retry: true,
    });
    expect(pollNotice({ phase: 'other-chain', network: 'Humanode', noRpc: 'off' })).toEqual({
      id: 'files.poll.otherChainNoRpc',
      values: { network: 'Humanode' },
      retry: false,
    });
  });
  it('a bad or unreadable plain poll names its own file, and says nothing of the folder’s look', () => {
    expect(pollNotice({ phase: 'invalid' }, 'lunch.poll.json')).toEqual({
      id: 'files.poll.plain.invalid',
      values: { name: 'lunch.poll.json' },
      retry: false,
    });
    expect(pollNotice({ phase: 'unavailable', status: 'UNKNOWN' }, 'lunch.poll.json')).toEqual({
      id: 'files.poll.plain.unavailable',
      values: { name: 'lunch.poll.json' },
      retry: true,
    });
    expect(pollNotice({ phase: 'reading' }, 'lunch').id).toBe('files.poll.plain.reading');
    for (const noRpc of [false, 'off', 'none'] as const)
      expect(pollNotice({ phase: 'other-chain', network: 'H', noRpc }, 'lunch')).toMatchObject({
        id: expect.stringMatching(/^files\.poll\.plain\.otherChain/),
        values: { name: 'lunch', network: 'H' },
      });
  });
});

describe('viewOfOpen', () => {
  it('leaves PRESENT to be counted, and names every other state', () => {
    expect(viewOfOpen({ status: 'PRESENT' } as never)).toBeUndefined();
    expect(viewOfOpen({ status: 'INVALID', why: 'x' } as never)).toEqual({ phase: 'invalid' });
    const other = {
      status: 'OTHER_CHAIN',
      chainId: 5234,
      countChain: { chainId: 5234, name: 'Humanode' },
    };
    expect(viewOfOpen(other as never)).toEqual({
      phase: 'other-chain',
      network: 'Humanode',
      noRpc: false,
    });
    expect(viewOfOpen({ status: 'MASKED' } as never)).toEqual({
      phase: 'unavailable',
      status: 'MASKED',
    });
  });
});

describe('pollFacts: the front-page poll is a setting poll like the look', () => {
  it('its leading choice applies now', () => {
    const facts = pollFacts(
      { label: 'TEST', kind: 'eligibility', name: 'x' } as never,
      'front-page',
    );
    expect(facts.standing).toBe('files.poll.standing');
  });
});

describe('totalLine: how many voted, said as people only on a verified-humans gate', () => {
  const verified = { label: 'VERIFIED_HUMANS', currentGeneration: true } as never;
  const test = { label: 'TEST' } as never;
  it('none with no votes (the no-votes line says so)', () => {
    expect(totalLine(verified, 0)).toBeUndefined();
  });
  it('verified humans on a Biomapper gate; votes elsewhere', () => {
    expect(totalLine(verified, 10)).toEqual({
      id: 'files.poll.total.verified',
      values: { count: 10 },
    });
    expect(totalLine(test, 3)).toEqual({ id: 'files.poll.total', values: { count: 3 } });
    expect(en['files.poll.total']).not.toMatch(/human/);
  });
});

describe('rulesLine: beside the vote, who it counts for, public, changeable', () => {
  it('a verified round; a test poll says its votes are not people; none when unknown', () => {
    expect(rulesLine({ label: 'VERIFIED_HUMANS', currentGeneration: true } as never)).toBe(
      'files.poll.rules.verified',
    );
    expect(rulesLine({ label: 'TEST' } as never)).toBe('files.poll.rules.test');
    expect(rulesLine({ label: 'CUSTOM' } as never)).toBe('files.poll.rules.custom');
    expect(rulesLine({ label: 'UNKNOWN', reason: { code: 'X' } } as never)).toBeUndefined();
    expect(en['files.poll.rules.test']).toMatch(/not people/);
    for (const id of ['verified', 'test', 'custom'] as const)
      expect(en[`files.poll.rules.${id}`]).toMatch(/Public\. You can change or withdraw it\.$/);
  });
});

describe('settingOutcome: what a setting poll hands its consumer', () => {
  const poll = { poll: { question: 'Which page?' } } as never;
  const result = (status: string, index = 1) =>
    ({
      status,
      winner: { index, target: `0x${index}`, label: `Page ${index}`, decidedBy: 'votes' },
    }) as never;
  it('the SDK’s winner, with the question, and nothing recomputed', () => {
    expect(settingOutcome({ phase: 'shown', poll, result: result('PRESENT', 2) })).toEqual({
      phase: 'won',
      winner: { target: '0x2', label: 'Page 2', question: 'Which page?', decidedBy: 'votes' },
    });
  });
  it('with no votes: the front page is its first choice; the look is nothing at all (James 2026-12-13)', () => {
    const unvoted = {
      status: 'PRESENT',
      winner: { index: 0, target: '0x0', label: 'Paper', decidedBy: 'no-votes' },
    } as never;
    expect(settingOutcome({ phase: 'shown', poll, result: unvoted }, 'front-page')).toMatchObject({
      phase: 'won',
      winner: { target: '0x0', decidedBy: 'no-votes' },
    });
    const look = settingOutcome({ phase: 'shown', poll, result: unvoted }, 'theme');
    expect(look).toEqual({ phase: 'unvoted', question: 'Which page?' });
    expect(sameOutcome(look, { phase: 'unvoted', question: 'Which page?' })).toBe(true);
    expect(sameOutcome(look, { phase: 'failed' })).toBe(false);
    // Never kept as a winner: it isn't one.
    expect(keepsLastWinner(look, { phase: 'unavailable', status: 'UNKNOWN' })).toBe(false);
    // The first vote applies its choice; a tie among voted choices applies its first tied one.
    for (const decidedBy of ['votes', 'tie'] as const)
      expect(
        settingOutcome(
          {
            phase: 'shown',
            poll,
            result: {
              status: 'PRESENT',
              winner: { index: 1, target: '0x1', label: 'Dawn', decidedBy },
            } as never,
          },
          'theme',
        ),
      ).toMatchObject({ phase: 'won', winner: { target: '0x1', decidedBy } });
  });
  it('a count that couldn’t be read is a failure, never a winner', () => {
    expect(settingOutcome({ phase: 'shown', poll, result: result('UNKNOWN') })).toEqual({
      phase: 'failed',
    });
  });
  it('a winner that stands for no revision (a text-only choice) is "no change", never a failure', () => {
    // sdk-v2 fcf5779: "a winner with no target has no effect, so what the poll decides shows as it
    // would with no poll".
    const textOnly = {
      status: 'PRESENT',
      winner: { index: 0, label: 'Keep it as it is', decidedBy: 'votes' },
    } as never;
    const o = settingOutcome({ phase: 'shown', poll, result: textOnly });
    expect(o).toEqual({ phase: 'no-change', label: 'Keep it as it is', question: 'Which page?' });
    expect(
      sameOutcome(o, { phase: 'no-change', label: 'Keep it as it is', question: 'Which page?' }),
    ).toBe(true);
    expect(sameOutcome(o, { phase: 'failed' })).toBe(false);
    expect(sameOutcome(o, { phase: 'no-change', label: 'Other', question: 'Which page?' })).toBe(
      false,
    );
    // Never a kept winner: a later failed read of it is said as a failure.
    expect(keepsLastWinner(o, { phase: 'unavailable', status: 'UNKNOWN' })).toBe(false);
  });
  it('invalid, unreadable, or counted where the site has no reader: a failure', () => {
    expect(settingOutcome({ phase: 'invalid' })).toEqual({ phase: 'failed' });
    expect(settingOutcome({ phase: 'unavailable', status: 'UNKNOWN' })).toEqual({
      phase: 'failed',
    });
    expect(settingOutcome({ phase: 'other-chain', network: 'Humanode', noRpc: false })).toEqual({
      phase: 'failed',
    });
  });
  it('nothing yet while there is no poll or it is being read', () => {
    expect(settingOutcome({ phase: 'none' })).toBeUndefined();
    expect(settingOutcome({ phase: 'reading' })).toBeUndefined();
  });
  it('sameOutcome tells a changed winner from the same one', () => {
    const won = (target: string) =>
      ({ phase: 'won', winner: { target, label: 'A', question: 'Q' } }) as const;
    expect(sameOutcome(won('0x1'), won('0x1'))).toBe(true);
    expect(sameOutcome(won('0x1'), won('0x2'))).toBe(false);
    const by = (decidedBy: 'votes' | 'tie') =>
      ({ phase: 'won', winner: { target: '0x1', label: 'A', question: 'Q', decidedBy } }) as const;
    expect(sameOutcome(by('tie'), by('votes'))).toBe(false);
    expect(sameOutcome(won('0x1'), { phase: 'failed' })).toBe(false);
    expect(sameOutcome(undefined, { phase: 'failed' })).toBe(false);
  });
});

describe('nextOutcome: a setting poll keeps the winner it read through a read that failed for now (PM 2026-12-10)', () => {
  const poll = {
    poll: { question: 'Which page?' },
    file: { file: '0xf', revision: '0x0r' },
    pollId: '0xa',
    countChain: { chainId: 31337 },
  } as never;
  const result = (status: string, index = 1) =>
    ({
      status,
      winner: { index, target: `0x${index}`, label: `Page ${index}`, decidedBy: 'votes' },
    }) as never;
  const shown = { phase: 'shown', poll, result: result('PRESENT', 2) } as const;
  const won = settingOutcome(shown);
  const retry = () => {};

  it('a failing re-read after a successful read: the last winner, stale, with Try again', () => {
    for (const failed of [
      { phase: 'unavailable', status: 'UNKNOWN' } as const,
      { phase: 'shown', poll, result: result('UNKNOWN') } as const,
    ]) {
      expect(keepsLastWinner(won, failed, shown)).toBe(true);
      expect(nextOutcome(won, failed, retry, undefined, shown)).toEqual({
        kept: true,
        outcome: {
          phase: 'won',
          winner: { target: '0x2', label: 'Page 2', question: 'Which page?', decidedBy: 'votes' },
          stale: { retry },
        },
      });
    }
  });

  it('with no successful read yet, a failure is said as one (the default and its line)', () => {
    const failed = { phase: 'unavailable', status: 'UNKNOWN' } as const;
    expect(nextOutcome(undefined, failed, retry)).toEqual({
      kept: false,
      outcome: { phase: 'failed' },
    });
    expect(nextOutcome({ phase: 'failed' }, failed, retry).kept).toBe(false);
  });

  it('a read that says something replaces it at once: another winner, invalid, gone, elsewhere', () => {
    expect(nextOutcome(won, { phase: 'shown', poll, result: result('PRESENT', 3) }, retry)).toEqual(
      {
        kept: false,
        outcome: {
          phase: 'won',
          winner: { target: '0x3', label: 'Page 3', question: 'Which page?', decidedBy: 'votes' },
        },
      },
    );
    for (const said of [
      { phase: 'invalid' } as const,
      { phase: 'unavailable', status: 'ABSENT_PROVEN' } as const,
      { phase: 'unavailable', status: 'MASKED' } as const,
      { phase: 'unavailable', status: 'CONFLICT' } as const,
      { phase: 'other-chain', network: 'Humanode', noRpc: false } as const,
    ])
      expect(nextOutcome(won, said, retry)).toEqual({ kept: false, outcome: { phase: 'failed' } });
  });

  it('a stale winner is told to the consumer (sameOutcome), and a fresh read clears it', () => {
    const stale = nextOutcome(won, { phase: 'unavailable', status: 'UNKNOWN' }, retry).outcome;
    expect(sameOutcome(won, stale)).toBe(false);
    const fresh = nextOutcome(stale, { phase: 'shown', poll, result: result('PRESENT', 2) }, retry);
    expect(fresh.outcome).toEqual(won);
    expect(sameOutcome(stale, fresh.outcome)).toBe(false);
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

type Reviewed = { index: number; label: string; target?: string; value?: unknown };

const POLL_ID = '0xpoll';

const planned = (
  action: 'vote' | 'retract',
  previous: Reviewed | null,
  choice?: Reviewed,
  pollId = POLL_ID,
) =>
  ({
    status: 'PLANNED',
    plan: { action, pollId, ...(choice ? { choice: choice.index } : {}) },
    review: { pollId, previous, ...(choice ? { choice } : {}) },
  }) as unknown as Extract<VotePlanResult, { status: 'PLANNED' }>;

/** The opened ballot a plan was made from: its poll id and its choices, as the SDK opened them. */
const ballot = (choices: readonly unknown[], pollId = POLL_ID) =>
  ({ pollId, poll: { choices } }) as unknown as Parameters<typeof reviewWhat>[1];

describe('reviewWhat', () => {
  const night = { label: 'Night', target: '0x0a' };
  const dawnChoice = { label: 'Dawn', target: '0x1' };
  const plain = ballot([night, dawnChoice]);
  const dawn = { index: 1, ...dawnChoice };
  it('a first vote, a change and a retract each say what they do', () => {
    expect(reviewWhat(planned('vote', null, dawn), plain)).toEqual({
      id: 'files.poll.review.vote',
      values: { label: 'Dawn' },
    });
    expect(reviewWhat(planned('vote', { index: 0, label: 'Night' }, dawn), plain)).toEqual({
      id: 'files.poll.review.change',
      values: { from: 'Night', label: 'Dawn' },
    });
    expect(reviewWhat(planned('retract', { index: 1, label: 'Dawn' }), plain)).toEqual({
      id: 'files.poll.review.retract',
      values: { from: 'Dawn' },
    });
  });
  it('says nothing it can’t back (no choice, or nothing to take back)', () => {
    expect(reviewWhat(planned('vote', null), plain)).toBeUndefined();
    expect(reviewWhat(planned('retract', null), plain)).toBeUndefined();
  });

  // Issue 120: two page revisions both captioned "Community".
  const A = `0x${'a1'.repeat(32)}`;
  const B = `0x${'b2'.repeat(32)}`;
  const same1 = ballot([
    { label: 'Paper', target: `0x${'0c'.repeat(32)}` },
    { label: 'Community', target: A },
    { label: 'Community', target: B },
  ]);
  it('/1 same captions: a change names each revision, the prior one read from the same ballot', () => {
    // The SDK's /1 review leaves out the previous choice's target (vote.ts reviewed()).
    const what = reviewWhat(
      planned(
        'vote',
        { index: 1, label: 'Community' },
        { index: 2, label: 'Community', target: B },
      ),
      same1,
    );
    expect(what).toMatchObject({
      id: 'files.poll.review.change',
      values: { from: 'Community', label: 'Community' },
      told: {
        from: { by: 'value', short: { kind: 'id', text: '0xa1a1…a1a1' }, full: { text: A } },
        label: { by: 'value', short: { kind: 'id', text: '0xb2b2…b2b2' }, full: { text: B } },
      },
    });
    // A retract from one of them names it; a vote for one names it.
    expect(reviewWhat(planned('retract', { index: 2, label: 'Community' }), same1)?.told).toEqual({
      from: {
        by: 'value',
        short: { kind: 'id', text: '0xb2b2…b2b2' },
        full: { kind: 'id', text: B },
      },
    });
    expect(
      reviewWhat(planned('vote', null, { index: 1, label: 'Community', target: A }), same1)?.told,
    ).toEqual({
      label: {
        by: 'value',
        short: { kind: 'id', text: '0xa1a1…a1a1' },
        full: { kind: 'id', text: A },
      },
    });
    // A distinct caption beside them gets no tell: Paper → Community names only Community's.
    const fromPaper = reviewWhat(
      planned('vote', { index: 0, label: 'Paper' }, { index: 1, label: 'Community', target: A }),
      same1,
    );
    expect(fromPaper?.told).toEqual({
      label: {
        by: 'value',
        short: { kind: 'id', text: '0xa1a1…a1a1' },
        full: { kind: 'id', text: A },
      },
    });
  });
  it('/1: the prior choice resolves on the ballot the plan was made from, never a later file', () => {
    const laterChoices = [
      { label: 'Paper', target: `0x${'0c'.repeat(32)}` },
      { label: 'Community', target: `0x${'dd'.repeat(32)}` },
      { label: 'Community', target: B },
    ];
    const plan = planned(
      'vote',
      { index: 1, label: 'Community' },
      { index: 2, label: 'Community', target: B },
    );
    expect(reviewWhat(plan, same1)?.told?.from).toMatchObject({ full: { text: A } });
    // A later revision of the file is another ballot (another poll id): never resolved there.
    expect(reviewWhat(plan, ballot(laterChoices, '0xother'))).toBeUndefined();
  });

  const red = { kind: 'text', text: 'Community red' } as const;
  const blue = { kind: 'text', text: 'Community blue' } as const;
  const same2 = ballot([
    { label: 'Community', value: red },
    { label: 'Community', value: blue },
    { label: 'Plain', value: { kind: 'revision', id: `0x${'ee'.repeat(32)}` } },
  ]);
  it('/2 same captions: a change names each exact value', () => {
    const what = reviewWhat(
      planned(
        'vote',
        { index: 0, label: 'Community', value: red },
        { index: 1, label: 'Community', value: blue },
      ),
      same2,
    );
    expect(what?.told).toEqual({
      from: { by: 'value', short: { kind: 'text', text: 'Community red' }, full: red },
      label: { by: 'value', short: { kind: 'text', text: 'Community blue' }, full: blue },
    });
  });

  it('a previous vote past the list is named by its number (1 for the first) and can still be changed or taken back', () => {
    const toB = { index: 2, label: 'Community', target: B };
    // The counter holds index 7 on a three-choice ballot; the SDK names it "#7" (from 0). The page
    // is never stricter than the contract: a review opens, the vote named "#8" (from 1).
    const change = reviewWhat(planned('vote', { index: 7, label: '#7' }, toB), same1);
    expect(change).toMatchObject({
      id: 'files.poll.review.change',
      offList: true,
      told: { from: { by: 'position', position: 8 }, label: { by: 'value', full: { text: B } } },
    });
    expect(reviewWhat(planned('retract', { index: 7, label: '#7' }), same1)).toEqual({
      id: 'files.poll.review.retract',
      values: { from: '#7' },
      told: { from: { by: 'position', position: 8 } },
      offList: true,
    });
    // Past a list with distinct captions too; the choice picked still gets no tell there.
    expect(
      reviewWhat(
        planned('vote', { index: 2, label: '#2' }, { index: 1, label: 'Dawn', target: '0x1' }),
        plain,
      ),
    ).toEqual({
      id: 'files.poll.review.change',
      values: { from: '#2', label: 'Dawn' },
      told: { from: { by: 'position', position: 3 } },
      offList: true,
    });
    // An on-list previous never carries offList.
    expect(reviewWhat(planned('retract', { index: 1, label: 'Dawn' }), plain)).not.toHaveProperty(
      'offList',
    );
  });

  it('read-only for a real inconsistency on this ballot', () => {
    const toB = { index: 2, label: 'Community', target: B };
    // A picked choice past the list, or an index that is no index.
    expect(
      reviewWhat(planned('vote', null, { index: 7, label: '#7', target: B }), same1),
    ).toBeUndefined();
    expect(reviewWhat(planned('retract', { index: -1, label: '#-1' }), same1)).toBeUndefined();
    // Another caption at that index, or another target than the ballot's.
    expect(
      reviewWhat(planned('vote', { index: 0, label: 'Community' }, toB), same1),
    ).toBeUndefined();
    expect(
      reviewWhat(planned('vote', { index: 1, label: 'Community', target: B }, toB), same1),
    ).toBeUndefined();
    // /2: a value that isn't that choice's, or none at all.
    const toBlue = { index: 1, label: 'Community', value: blue };
    expect(
      reviewWhat(planned('vote', { index: 0, label: 'Community', value: blue }, toBlue), same2),
    ).toBeUndefined();
    expect(
      reviewWhat(planned('vote', { index: 0, label: 'Community' }, toBlue), same2),
    ).toBeUndefined();
    // The choice picked isn't the plan's, or the plan is for another poll.
    const off = planned('vote', null, toB);
    expect(
      reviewWhat({ ...off, plan: { ...off.plan, choice: 1 } } as typeof off, same1),
    ).toBeUndefined();
    expect(reviewWhat(planned('vote', null, toB, '0xother'), same1)).toBeUndefined();
  });

  it('every message the review can say is in the catalog', () => {
    for (const id of [
      'files.poll.review.vote',
      'files.poll.review.change',
      'files.poll.review.retract',
      'files.poll.choicePosition',
      'files.poll.facts.sameNamed',
    ])
      expect(en).toHaveProperty([id]);
  });
});

describe('voter read-back', () => {
  const plan = {
    chainId: 5234,
    pollId: '0xab',
    account: '0xAb',
    action: 'vote',
    choice: 2,
  } as const;
  const record = {
    kind: 'biomapper.pollResult',
    status: 'PRESENT',
    source: 'counter',
    pollId: '0xab',
    countChain: { chainId: 5234 },
    basis: {
      chainId: 5234,
      blockNumber: 101n,
      blockHash: '0x01',
      executionSet: '0x',
      endpoint: 'fixture',
    },
    evidence: { attempts: [], requests: 1 },
    counts: [1n, 2n, 3n],
    total: 6n,
    winner: { index: 2, label: 'Paper', decidedBy: 'votes' },
    voter: {
      account: '0xab',
      eligibility: 'ELIGIBLE',
      vote: { voted: true, choice: 2, label: 'Paper' },
    },
  } as const;
  it('never supplies a files-chain block for a missing external count block', () => {
    const basis = { ...record.basis, chainId: 14853 };
    expect(basisForCount({ basis }, 14853)).toBe(basis);
    expect(basisForCount({ basis }, 5234)).toBeUndefined();
    expect(basisForCount({ basis, countBasis: record.basis }, 5234)).toBe(record.basis);
  });
  it('leaves a shared tally visible without transferring personal status to a different wallet', () => {
    expect(voterFor(record, plan.account)).toBe(record.voter);
    expect(voterFor(record, '0xcd')).toBeUndefined();
    expect(voterFor(record, undefined)).toBeUndefined();
  });
  it('does not announce a receipt before the count chain shows this voter’s choice', () => {
    expect(reflectsVote(plan, 102n, record)).toBe(false);
    expect(reflectsVote(plan, 101n, record)).toBe(true);
    expect(
      reflectsVote(plan, 101n, {
        kind: record.kind,
        status: 'UNKNOWN',
        evidence: record.evidence,
        reason: { code: 'RPC_ERROR', retry: 'transient' },
      }),
    ).toBe(false);
    expect(reflectsVote(plan, 101n, { ...record, pollId: '0xbb' })).toBe(false);
    expect(
      reflectsVote(plan, 101n, { ...record, basis: { ...record.basis, chainId: 14853 } }),
    ).toBe(false);
    expect(
      reflectsVote(plan, 101n, { ...record, voter: { ...record.voter, account: '0xbc' } }),
    ).toBe(false);
    expect(reflectsVote({ ...plan, choice: 0 }, 101n, record)).toBe(false);
  });
  it('requires a positive read of no vote to reconcile a take-back', () => {
    const retract = { ...plan, action: 'retract' } as const;
    expect(reflectsVote(retract, 100n, record)).toBe(false);
    const { voter, ...unsigned } = record;
    expect(reflectsVote(retract, 100n, unsigned)).toBe(false);
    expect(
      reflectsVote(retract, 100n, {
        ...record,
        voter: { ...voter, vote: { voted: false } },
      }),
    ).toBe(true);
  });
});

describe('sendOutcome: a vote is never sent again by itself', () => {
  const r = (status: VoteSendResult['status']) => ({ status }) as VoteSendResult;
  it('a receipt alone keeps voting locked while the count catches up', () => {
    expect(sendOutcome(r('COMMITTED'), 'vote')).toMatchObject({
      variant: 'warning',
      reread: true,
      locked: true,
    });
    expect(sendOutcome(r('COMMITTED'), 'retract', undefined, true).message).toBe(
      'files.poll.done.retract',
    );
    expect(sendOutcome(r('REVERTED'), 'vote')).toMatchObject({ reread: true, locked: false });
  });
  it('every result after the wallet answered carries its hash, shown with the outcome', () => {
    const hash = `0x${'ab'.repeat(32)}` as const;
    expect(
      sendOutcome(
        { status: 'COMMITTED', txHash: hash, blockNumber: 1n, gasUsed: 1n } as VoteSendResult,
        'vote',
      ).txHash,
    ).toBe(hash);
    expect(
      sendOutcome({ status: 'REVERTED', txHash: hash, blockNumber: 1n } as VoteSendResult, 'vote')
        .txHash,
    ).toBe(hash);
    // An abort or a failed receipt read after the hash is SUBMITTED, with it (sdk-v2 9130aa8).
    expect(
      sendOutcome({ status: 'SUBMITTED', txHash: hash } as VoteSendResult, 'vote'),
    ).toMatchObject({ message: 'files.poll.submitted', locked: true, txHash: hash });
    // Not sent: no hash, none shown.
    expect(sendOutcome(notSent('USER_REJECTED'), 'vote').txHash).toBeUndefined();
  });
  it('AMBIGUOUS with a hash says "check this transaction", and still locks voting', () => {
    const hash = `0x${'cd'.repeat(32)}` as const;
    const o = sendOutcome(
      {
        status: 'AMBIGUOUS',
        reason: { code: 'RESPONSE_LOST', retry: 'after-reconcile' },
        txHash: hash,
      } as VoteSendResult,
      'vote',
    );
    expect(o).toEqual({
      message: 'files.poll.ambiguousTx',
      variant: 'warning',
      reread: false,
      locked: true,
      txHash: hash,
    });
    expect(en['files.poll.ambiguousTx']).toContain('Check this transaction');
    // Without one: the words it had, and no hash.
    const bare = sendOutcome(
      {
        status: 'AMBIGUOUS',
        reason: { code: 'RESPONSE_LOST', retry: 'after-reconcile' },
      } as VoteSendResult,
      'vote',
    );
    expect(bare.message).toBe('files.poll.ambiguous');
    expect(bare.txHash).toBeUndefined();
  });
  it('SUBMITTED and AMBIGUOUS lock voting until a check', () => {
    expect(sendOutcome(r('SUBMITTED'), 'vote')).toMatchObject({ locked: true, reread: false });
    expect(sendOutcome(r('AMBIGUOUS'), 'vote')).toMatchObject({
      message: 'files.poll.ambiguous',
      locked: true,
      reread: false,
    });
  });
  const notSent = (code: string) =>
    ({ status: 'NOT_SENT', reason: { code, retry: 'never' } }) as VoteSendResult;
  it('NOT_SENT leaves voting open', () => {
    expect(sendOutcome(notSent('USER_REJECTED'), 'vote')).toMatchObject({
      message: 'files.poll.notSent',
      locked: false,
      reread: false,
    });
  });
  it('counted elsewhere: a wrong network names the right one; a done vote says where the wallet is', () => {
    expect(sendOutcome(notSent('WALLET_MISMATCH'), 'vote', 'Humanode')).toEqual({
      message: 'files.poll.wrongNetwork',
      values: { network: 'Humanode' },
      variant: 'warning',
      reread: false,
      locked: false,
    });
    // Here (no count network): a mismatch is the plain "not sent", never a network named blank.
    expect(sendOutcome(notSent('WALLET_MISMATCH'), 'vote').message).toBe('files.poll.notSent');
    expect(sendOutcome(r('COMMITTED'), 'vote', 'Humanode', true)).toMatchObject({
      message: 'files.poll.done.voteElsewhere',
      values: { network: 'Humanode' },
      reread: true,
    });
    expect(sendOutcome(r('COMMITTED'), 'retract', 'Humanode', true).message).toBe(
      'files.poll.done.retractElsewhere',
    );
    // Still never sent again by itself.
    expect(sendOutcome(r('AMBIGUOUS'), 'vote', 'Humanode')).toMatchObject({ locked: true });
  });
});

const net = (
  chainId: number,
  urls: readonly string[],
  label = 'Humanode mainnet',
  listed = urls.length,
): EffectiveCountNetwork => ({
  definition: { id: `n${chainId}`, label, chainId, rpcs: [] },
  rpcs: urls.map((url) => ({ url, enabled: true })),
  listed,
});

describe('count networks: a poll counted on another chain (James 2026-12-08)', () => {
  it('names the network by the SDK, else the site, else its number', () => {
    const nets = [net(5234, ['https://rpc.example/'])];
    expect(countNetworkName({ chainId: 5234, name: 'Humanode' }, nets)).toBe('Humanode');
    expect(countNetworkName({ chainId: 5234 }, nets)).toBe('Humanode mainnet');
    expect(countNetworkName({ chainId: 77 }, nets)).toBe('77');
  });

  it('makes a reader from the RPC list in effect, URLs only, none for a network with no RPC on', () => {
    const one = readerConfigs([
      net(5234, ['https://a.example/', 'https://b.example/']),
      net(9, []),
    ]);
    expect(one.configs).toEqual([
      { chainId: 5234, rpcs: ['https://a.example/', 'https://b.example/'] },
    ]);
    // The key moves exactly when the readers would: a changed list, never a same one.
    expect(readerConfigs([net(5234, ['https://a.example/', 'https://b.example/'])]).key).toBe(
      one.key,
    );
    expect(readerConfigs([net(5234, ['https://b.example/'])]).key).not.toBe(one.key);
  });

  it('an OTHER_CHAIN poll with no RPC on: "turn one on" when some are off, "add one" when none are listed', () => {
    const open = { status: 'OTHER_CHAIN', chainId: 5234, countChain: { chainId: 5234 } };
    expect(viewOfOpen(open as never, [net(5234, [], 'Humanode mainnet', 2)])).toEqual({
      phase: 'other-chain',
      network: 'Humanode mainnet',
      noRpc: 'off',
    });
    // Every operator RPC refused at config time (or the person removed them all): none to turn on.
    expect(viewOfOpen(open as never, [net(5234, [], 'Humanode mainnet', 0)])).toMatchObject({
      noRpc: 'none',
    });
    // Not a count network of this site at all: neither.
    expect(viewOfOpen(open as never, [])).toMatchObject({ noRpc: false, network: '5234' });
  });

  it('builds what a wallet that lacks the chain is asked to add: kept operator https RPCs, the SDK name', () => {
    const reader = { kind: 'biomapper.countReader', chainId: 5234 } as const;
    const network: EffectiveCountNetwork = {
      definition: {
        id: 'humanode',
        label: 'Humanode (site label)',
        chainId: 5234,
        rpcs: [
          { url: 'https://op-a.example/', enabled: true },
          { url: 'https://op-b.example/', enabled: true },
          { url: 'http://127.0.0.1:8545/', enabled: true },
        ],
        nativeCurrency: { name: 'Humanode', symbol: 'HMND', decimals: 18 },
      },
      // The person turned op-b off and added their own: neither goes to the wallet.
      rpcs: [
        { url: 'https://op-a.example/', enabled: true },
        { url: 'https://mine.example/', enabled: true },
        { url: 'http://127.0.0.1:8545/', enabled: true },
      ],
      listed: 4,
    };
    const e = elsewhereOf({ chainId: 5234, name: 'Humanode' }, [reader], [network]);
    expect(e).toMatchObject({ chainId: 5234, network: 'Humanode', symbol: 'HMND' });
    expect(e?.add).toEqual({
      chainId: '0x1472',
      chainName: 'Humanode',
      nativeCurrency: { name: 'Humanode', symbol: 'HMND', decimals: 18 },
      rpcUrls: ['https://op-a.example/'],
    });
    // Unnamed by the SDK: the site's label, for the add and on screen alike.
    expect(elsewhereOf({ chainId: 5234 }, [reader], [network])?.add?.chainName).toBe(
      'Humanode (site label)',
    );
    // No currency in the config: nothing to add, and no symbol (the review names the network).
    const { nativeCurrency: _coin, ...noCoin } = network.definition;
    const bare: EffectiveCountNetwork = { ...network, definition: noCoin };
    const plain = elsewhereOf({ chainId: 5234 }, [reader], [bare]);
    expect(plain?.add).toBeUndefined();
    expect(plain?.symbol).toBeUndefined();
    // No reader for the chain: not counted elsewhere from here.
    expect(elsewhereOf({ chainId: 77 }, [reader], [network])).toBeUndefined();
  });

  it('sends a reviewed plan only where it was planned: its count network and reader, else the files chain', () => {
    const at = (chainId: number, readerChain = chainId) => ({
      chainId,
      reader: { kind: 'biomapper.countReader' as const, chainId: readerChain },
    });
    expect(sendsWherePlanned(5234, at(5234), 14853)).toBe(true);
    expect(sendsWherePlanned(14853, undefined, 14853)).toBe(true);
    // A reader for another chain (a Settings edit re-read the poll): MISUSE in the SDK, refused here.
    expect(sendsWherePlanned(5234, at(5234, 77), 14853)).toBe(false);
    expect(sendsWherePlanned(5234, at(77), 14853)).toBe(false);
    // Planned on the files chain, the network in view has changed since.
    expect(sendsWherePlanned(14853, undefined, 1)).toBe(false);
    expect(sendsWherePlanned(14853, undefined, undefined)).toBe(false);
  });

  it('says where votes are counted: always elsewhere; here only when the SDK names the chain', () => {
    expect(countedOn({ chainId: 5234, name: 'Humanode' }, 14853)).toEqual({
      id: 'files.poll.countedOn',
      values: { network: 'Humanode' },
    });
    expect(countedOn({ chainId: 77 }, 31337)).toEqual({
      id: 'files.poll.countedOnChain',
      values: { chain: '77' },
    });
    // A local chain counting its own poll: nothing to say (and never a made-up name).
    expect(countedOn({ chainId: 31337 }, 31337)).toBeUndefined();
    // One name per chain in a panel: the site's label when the SDK has none, as countNetworkName.
    const nets = [net(3133702, ['http://127.0.0.1:9/'], 'Humanode (Local)')];
    expect(countedOn({ chainId: 3133702 }, 3133701, nets)).toEqual({
      id: 'files.poll.countedOn',
      values: { network: countNetworkName({ chainId: 3133702 }, nets) },
    });
    expect(countNetworkName({ chainId: 3133702 }, nets)).toBe('Humanode (Local)');
  });
});

describe('voterOffer: what the connected account is offered (PM 2026-12-10)', () => {
  const verified = (currentGeneration: boolean) =>
    ({
      label: 'VERIFIED_HUMANS',
      kind: 'eligibility',
      name: 'x',
      generation: 5n,
      currentGeneration,
    }) as const;
  it('an eligible account votes, with nothing else', () => {
    expect(voterOffer(verified(true), 'ELIGIBLE')).toEqual({
      vote: true,
      verify: false,
      earlier: false,
      checkAgain: false,
    });
  });
  it('refused in the current generation: no Vote, the verify link and Check again', () => {
    expect(voterOffer(verified(true), 'NOT_ELIGIBLE')).toEqual({
      vote: false,
      verify: true,
      earlier: false,
      checkAgain: true,
    });
  });
  it('refused by a poll counting an earlier generation: no Vote, no verify link, said why', () => {
    expect(voterOffer(verified(false), 'NOT_ELIGIBLE')).toEqual({
      vote: false,
      verify: false,
      earlier: true,
      checkAgain: false,
    });
    // Someone verified in that generation still votes.
    expect(voterOffer(verified(false), 'ELIGIBLE').vote).toBe(true);
  });
  it('eligibility unknown keeps Vote (the plan decides) and offers Check again', () => {
    expect(voterOffer(verified(true), 'UNKNOWN')).toEqual({
      vote: true,
      verify: false,
      earlier: false,
      checkAgain: true,
    });
  });
  it('TEST and CUSTOM gates: refused means no Vote, never a Biomapper link, and Check again (a TEST gate can let anyone in)', () => {
    for (const gate of [
      { label: 'TEST', kind: 'eligibility', name: 'x' },
      { label: 'CUSTOM' },
    ] as const)
      expect(voterOffer(gate, 'NOT_ELIGIBLE')).toEqual({
        vote: false,
        verify: false,
        earlier: false,
        checkAgain: true,
      });
  });
  it('eligibility unknown on an earlier generation: Vote and Check again, no verify, no "earlier" line', () => {
    expect(voterOffer(verified(false), 'UNKNOWN')).toEqual({
      vote: true,
      verify: false,
      earlier: false,
      checkAgain: true,
    });
  });
  it('eligibility unknown on a TEST or CUSTOM gate: Vote and Check again, nothing else', () => {
    for (const gate of [
      { label: 'TEST', kind: 'eligibility', name: 'x' },
      { label: 'CUSTOM' },
    ] as const)
      expect(voterOffer(gate, 'UNKNOWN')).toEqual({
        vote: true,
        verify: false,
        earlier: false,
        checkAgain: true,
      });
  });
});

describe('maySendVote', () => {
  it("refuses without the place's counts, while locked, or during another action", () => {
    const ok = { counted: true, locked: false, acting: false, stale: false, countsKnown: true };
    expect(maySendVote(ok)).toBe(true);
    expect(maySendVote({ ...ok, counted: false })).toBe(false);
    expect(maySendVote({ ...ok, locked: true })).toBe(false);
    expect(maySendVote({ ...ok, acting: true })).toBe(false);
  });
});

// Iteration plan 2026-12-13, §1 "Before inviting public writes": a model reproduction, not an
// observed misdirected payment. A setting poll that won A, then read B (another ballot) with
// counts that couldn't be read, kept A's winner and question as if B were A; and a shown value
// kept from a failed read still let a vote be planned and sent.
describe('a vote is never sent for a stale ballot (iteration plan 2026-12-13)', () => {
  const ballot = (
    o: { pollId?: string; chainId?: number; revision?: string; question?: string } = {},
  ) =>
    ({
      file: { file: '0xf1', revision: o.revision ?? '0x0r1' },
      poll: { question: o.question ?? 'Which theme?' },
      pollId: o.pollId ?? '0xa1',
      countChain: { chainId: o.chainId ?? 31337 },
      counter: { address: '0xC0' },
    }) as never;
  const present = {
    status: 'PRESENT',
    counts: [1n, 2n],
    total: 3n,
    winner: { index: 1, target: '0x1', label: 'Dawn', decidedBy: 'votes' },
  } as never;
  const unknown = { status: 'UNKNOWN', reason: { code: 'RPC_ERROR', retry: 'transient' } } as never;
  const shownA = { phase: 'shown', poll: ballot(), result: present } as const;
  const wonA = settingOutcome(shownA);
  const retry = () => {};

  it('won A, then B shown with unknown counts: A is not kept for B', () => {
    const shownB = {
      phase: 'shown',
      poll: ballot({ pollId: '0xb2', revision: '0x0r2', question: 'Which page?' }),
      result: unknown,
    } as const;
    const next = nextOutcome(wonA, shownB, retry, undefined, shownA);
    expect(next.kept).toBe(false);
    expect(next.outcome).toEqual({ phase: 'failed' });
  });

  it('the same poll id counted on another chain is another ballot', () => {
    const elsewhere = { phase: 'shown', poll: ballot({ chainId: 5234 }), result: unknown } as const;
    expect(nextOutcome(wonA, elsewhere, retry, undefined, shownA).kept).toBe(false);
  });

  it('a failed return refresh may keep the same ballot on screen, labelled, but sends nothing', () => {
    // Shown, marked stale (the same ballot's last read): allowed.
    expect(
      nextOutcome(wonA, { phase: 'unavailable', status: 'UNKNOWN' }, retry, undefined, shownA).kept,
    ).toBe(true);
    expect(
      nextOutcome(
        wonA,
        { phase: 'shown', poll: ballot(), result: unknown },
        retry,
        undefined,
        shownA,
      ).kept,
    ).toBe(true);
    // Willing to send is another question: never from a stale value, never on unknown counts.
    expect(
      maySendVote({ counted: true, locked: false, acting: false, stale: true, countsKnown: true }),
    ).toBe(false);
    expect(
      maySendVote({
        counted: true,
        locked: false,
        acting: false,
        stale: false,
        countsKnown: false,
      }),
    ).toBe(false);
  });

  it('a poll nobody has voted on is counted (zeros), never unknown', () => {
    const zero = { ...(present as object), counts: [0n, 0n], total: 0n } as never;
    expect(countsKnown(zero)).toBe(true);
    expect(countsKnown(unknown)).toBe(false);
  });

  describe('mayStillVote: the fresh read must still offer this account a vote', () => {
    const gated = (gate: object) => ({ ...(ballot() as object), gate }) as never;
    // The count block the open pinned, and the tally read at it (Codex 13:28).
    const PIN = { chainId: 31337, blockNumber: 40n, blockHash: '0xB40' };
    const at = (
      eligibility: string,
      gate: object = { label: 'TEST' },
      pin: { count?: object; result?: object } = { count: PIN, result: PIN },
    ) =>
      ({
        phase: 'shown',
        poll: gated(gate),
        result: {
          ...(present as object),
          basis: pin.result,
          voter: { account: '0xab', eligibility, vote: { voted: false } },
        },
        pinned: { file: { chainId: 1, blockNumber: 9n, blockHash: '0xf9' }, count: pin.count },
      }) as never;
    const base = {
      ballot: ballotOf(ballot()),
      gate: 'TEST' as const,
      plan: { account: '0xAB', action: 'vote' } as const,
      previous: null,
      stale: false,
      voter: '0xab',
    };
    it('eligible: send; refused by the fresh read: nothing sent, even with counts and choice unchanged', () => {
      expect(mayStillVote({ ...base, view: at('ELIGIBLE') })).toBe('send');
      expect(mayStillVote({ ...base, view: at('NOT_ELIGIBLE') })).toBe('not-eligible');
      expect(
        mayStillVote({
          ...base,
          gate: 'VERIFIED_HUMANS',
          view: at('NOT_ELIGIBLE', { label: 'VERIFIED_HUMANS', currentGeneration: true }),
        }),
      ).toBe('not-eligible');
    });
    it('UNKNOWN: Vote is still shown (voterOffer, the published policy), but nothing is sent on it', () => {
      expect(voterOffer({ label: 'TEST' } as never, 'UNKNOWN').vote).toBe(true);
      expect(mayStillVote({ ...base, view: at('UNKNOWN') })).toBe('gate-unknown');
    });
    it('a take-back never depends on eligibility', () => {
      const retract = { ...base, plan: { account: '0xAB', action: 'retract' } as const };
      expect(mayStillVote({ ...retract, view: at('NOT_ELIGIBLE') })).toBe('send');
      expect(mayStillVote({ ...retract, view: at('UNKNOWN') })).toBe('send');
    });
    it('not current for the ballot comes first: changed', () => {
      expect(mayStillVote({ ...base, stale: true, view: at('NOT_ELIGIBLE') })).toBe('changed');
    });
    it("Codex 13:28 (a): the gate's code read failed at the fresh open, eligibility ELIGIBLE: no send", () => {
      // The tally still reached eligible(), so eligibility alone says yes; the label doesn't.
      expect(mayStillVote({ ...base, view: at('ELIGIBLE', { label: 'UNKNOWN' }) })).toBe(
        'gate-unknown',
      );
      // A known label, but not the one the review showed: no send either.
      expect(mayStillVote({ ...base, view: at('ELIGIBLE', { label: 'CUSTOM' }) })).toBe(
        'gate-unknown',
      );
      expect(
        mayStillVote({
          ...base,
          gate: 'UNKNOWN',
          view: at('ELIGIBLE', { label: 'UNKNOWN' }),
        }),
      ).toBe('gate-unknown');
      // A take-back never reads the gate.
      const retract = { ...base, plan: { account: '0xAB', action: 'retract' } as const };
      expect(mayStillVote({ ...retract, view: at('ELIGIBLE', { label: 'UNKNOWN' }) })).toBe('send');
    });
    it('Codex 13:28 (b): the external head unavailable at the fresh open (no pinned count block): no send, a vote or a take-back', () => {
      const unpinned = at('ELIGIBLE', { label: 'TEST' }, { result: PIN });
      expect(mayStillVote({ ...base, view: unpinned })).toBe('unpinned');
      const retract = { ...base, plan: { account: '0xAB', action: 'retract' } as const };
      expect(mayStillVote({ ...retract, view: unpinned })).toBe('unpinned');
      // A tally read at another block than the pinned one (height, hash or chain): no send.
      for (const result of [
        { ...PIN, blockNumber: 41n },
        { ...PIN, blockHash: '0xB41' },
        { ...PIN, chainId: 5234 },
      ]) {
        expect(
          mayStillVote({ ...base, view: at('ELIGIBLE', undefined, { count: PIN, result }) }),
        ).toBe('unpinned');
        expect(
          mayStillVote({ ...retract, view: at('ELIGIBLE', undefined, { count: PIN, result }) }),
        ).toBe('unpinned');
      }
      // The same block, the hash in another case: pinned.
      expect(
        mayStillVote({
          ...base,
          view: at('ELIGIBLE', undefined, { count: PIN, result: { ...PIN, blockHash: '0xb40' } }),
        }),
      ).toBe('send');
    });
  });

  describe('pinnedCount and sameBasis: chain, height and hash', () => {
    const B = { chainId: 7, blockNumber: 3n, blockHash: '0xAa' as `0x${string}` };
    it('sameBasis needs all three; hash case does not matter', () => {
      expect(sameBasis(B, { ...B, blockHash: '0xaA' as const })).toBe(true);
      expect(sameBasis(B, { ...B, chainId: 8 })).toBe(false);
      expect(sameBasis(B, { ...B, blockNumber: 4n })).toBe(false);
      expect(sameBasis(B, { ...B, blockHash: '0xab' as const })).toBe(false);
    });
    it('pinnedCount: no pin, an unknown tally or a view not shown is never pinned', () => {
      const shown = (count: object | undefined, result: object) =>
        ({ phase: 'shown', poll: ballot(), result, pinned: { file: B, count } }) as never;
      expect(pinnedCount(shown(B, { ...(present as object), basis: B }))).toBe(true);
      expect(pinnedCount(shown(undefined, { ...(present as object), basis: B }))).toBe(false);
      expect(pinnedCount(shown(B, unknown as object))).toBe(false);
      expect(pinnedCount({ phase: 'unavailable', status: 'UNKNOWN' })).toBe(false);
    });
  });

  describe('currentForVote: checked as the review opens and again just before the wallet', () => {
    const voter = '0xab';
    const plan = { account: '0xAB' } as const;
    const withVoter = (vote: object) =>
      ({
        ...(present as object),
        voter: { account: '0xab', eligibility: 'ELIGIBLE', vote },
      }) as never;
    const view = (vote: object = { voted: false }, poll = ballot()) =>
      ({ phase: 'shown', poll, result: withVoter(vote) }) as const;
    const base = {
      ballot: ballotOf(ballot()),
      plan,
      previous: null,
      view: view(),
      stale: false,
      voter,
    };
    it('the same ballot, counted, this account, its vote as reviewed: send', () => {
      expect(currentForVote(base)).toBe(true);
      expect(
        currentForVote({
          ...base,
          previous: { index: 0 },
          view: view({ voted: true, choice: 0, label: 'Night' }),
        }),
      ).toBe(true);
    });
    it('anything else: refresh, send nothing', () => {
      // Another revision, poll, count chain or counter.
      for (const other of [
        ballot({ revision: '0x0r2' }),
        ballot({ pollId: '0xb2' }),
        ballot({ chainId: 5234 }),
      ])
        expect(currentForVote({ ...base, view: view({ voted: false }, other) })).toBe(false);
      // Stale, unknown counts, nothing shown.
      expect(currentForVote({ ...base, stale: true })).toBe(false);
      expect(
        currentForVote({ ...base, view: { phase: 'shown', poll: ballot(), result: unknown } }),
      ).toBe(false);
      expect(currentForVote({ ...base, view: { phase: 'unavailable', status: 'UNKNOWN' } })).toBe(
        false,
      );
      // Another account, or none.
      expect(currentForVote({ ...base, voter: '0xcd' })).toBe(false);
      expect(currentForVote({ ...base, voter: undefined })).toBe(false);
      // The account voted meanwhile (another tab or device): the review's "before" is out of date.
      expect(currentForVote({ ...base, view: view({ voted: true, choice: 1, label: 'D' }) })).toBe(
        false,
      );
      expect(
        currentForVote({
          ...base,
          previous: { index: 0 },
          view: view({ voted: true, choice: 1, label: 'D' }),
        }),
      ).toBe(false);
    });
  });
});

describe("onHumanodeMainnet: from the SDK's Biomapper chains, no chain id written here", () => {
  it('Humanode mainnet is; Testnet 5, a local chain and an unlisted one are not', () => {
    const [mainnet] = Object.values(BIOMAPPER_CHAINS).filter((c) => c.name === 'Humanode');
    expect(mainnet).toBeDefined();
    expect(onHumanodeMainnet(BIOMAPPER_CHAINS, mainnet?.chainId ?? -1)).toBe(true);
    const others = Object.values(BIOMAPPER_CHAINS).filter((c) => c.name !== 'Humanode');
    expect(others.length).toBeGreaterThan(0);
    for (const c of others) expect(onHumanodeMainnet(BIOMAPPER_CHAINS, c.chainId)).toBe(false);
    expect(onHumanodeMainnet(BIOMAPPER_CHAINS, 31337)).toBe(false);
  });
});
