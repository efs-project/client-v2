import { describe, expect, it } from 'vitest';
import en from '../../ui/messages/en.json' with { type: 'json' };
import { effectLine, MARKS_UP_TO, tallyOf, tieLine } from './poll-tally.ts';

const choices = [{ label: 'Paper', target: '0x01' }, { label: 'Dawn' }, { label: 'Night' }];

describe('tallyOf', () => {
  it('one count per choice, its percent in whole numbers, the SDK’s winner alone leading', () => {
    const t = tallyOf({ choices, counts: [2n, 2n, 1n], winner: 0, mine: 1 });
    expect(t.total).toBe(5);
    expect(t.look).toBe('marks');
    expect(t.choices.map((c) => [c.count, c.percent, c.leading, c.yours])).toEqual([
      [2, 40, true, false],
      [2, 40, false, true],
      [1, 20, false, false],
    ]);
    // A tie: the winner is the SDK's (the earliest tied), never two.
    expect(t.choices.filter((c) => c.leading)).toHaveLength(1);
    expect(t.choices[0]?.target).toBe('0x01');
    expect(t.choices[1]).not.toHaveProperty('target');
  });

  it('no votes: every percent is 0 (never NaN)', () => {
    const t = tallyOf({ choices, counts: [0n, 0n, 0n], winner: 0 });
    expect(t.choices.map((c) => c.percent)).toEqual([0, 0, 0]);
    expect(t.total).toBe(0);
  });

  it(`marks up to ${MARKS_UP_TO} votes for every choice; past it, bars for the whole poll`, () => {
    expect(tallyOf({ choices, counts: [40n, 3n, 0n], winner: 0 }).look).toBe('marks');
    expect(tallyOf({ choices, counts: [41n, 3n, 0n], winner: 0 }).look).toBe('bars');
  });

  it('what grew since the counts last drawn for the poll (those marks grow in)', () => {
    const t = tallyOf({ choices, counts: [3n, 2n, 1n], winner: 0, before: [2, 2, 2] });
    expect(t.choices.map((c) => c.grewFrom)).toEqual([2, undefined, undefined]);
    expect(tallyOf({ choices, counts: [3n, 2n, 1n], winner: 0 }).choices[0]?.grewFrom).toBe(
      undefined,
    );
  });
});

describe('tieLine', () => {
  it('a look poll with no votes applies nothing: the folder keeps the app look, and no "first listed"', () => {
    expect(tieLine('no-votes', 'Paper', 'theme')?.id).toBe('files.poll.noVotes.look');
    expect(en['files.poll.noVotes.look']).toBe(
      'No votes yet: this folder keeps the app’s look until someone votes.',
    );
    expect(en['files.poll.noVotes.look']).not.toMatch(/first listed/);
  });
  it('nothing when the most votes decide it', () => {
    expect(tieLine('votes', 'Paper', 'front-page')).toBeUndefined();
    expect(tieLine('votes', 'Paper', 'theme')).toBeUndefined();
  });
  it('a tie names the choice that applies, as the earlier one; no votes, as the first', () => {
    expect(tieLine('tie', 'Paper', 'front-page')).toEqual({
      id: 'files.poll.tied.applies',
      values: { label: 'Paper' },
    });
    expect(tieLine('no-votes', 'Paper', 'front-page')?.id).toBe('files.poll.noVotes.applies');
    // A tied look among voted choices still applies its first tied choice.
    expect(tieLine('tie', 'Paper', 'theme')?.id).toBe('files.poll.tied.applies');
    // Never "the community chose": the rule, then the choice it gives.
    expect(en['files.poll.tied.applies']).toMatch(/^Tied: the first listed applies \(.*\)\.$/);
    expect(en['files.poll.noVotes.applies']).toMatch(
      /^No votes yet: the first listed applies \(.*\)\.$/,
    );
  });
  it('a plain poll’s leader only leads', () => {
    expect(tieLine('tie', 'Paper', undefined)?.id).toBe('files.poll.tied.leads');
    expect(tieLine('no-votes', 'Paper', undefined)?.id).toBe('files.poll.noVotes.leads');
    expect(en['files.poll.tied.leads']).not.toMatch(/appl/);
  });
});

describe('effectLine', () => {
  const effect = {
    now: 'files.poll.effect.frontPage.now',
    still: 'files.poll.effect.frontPage.still',
  } as const;
  it('says the setting is now the leader when the vote changed it, else still', () => {
    expect(effectLine(effect, 0, { index: 1, label: 'Guide' })).toEqual({
      id: 'files.poll.effect.frontPage.now',
      values: { label: 'Guide' },
    });
    expect(effectLine(effect, 1, { index: 1, label: 'Guide' }).id).toBe(
      'files.poll.effect.frontPage.still',
    );
  });
});
