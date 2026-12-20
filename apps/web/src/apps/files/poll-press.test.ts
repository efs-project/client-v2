import { describe, expect, it } from 'vitest';
import type { PollView } from './poll-model.ts';
import {
  choiceEffect,
  deploymentKey,
  type Pressed,
  planStands,
  pressedOn,
  pressStands,
} from './poll-press.ts';

const ME = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const OTHER = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const DEPLOYMENT = deploymentKey({ chainId: 31337, realmId: '0xRE', ledger: '0xLE' });

const poll = (
  o: {
    revision?: string;
    gate?: 'TEST' | 'UNKNOWN' | 'CUSTOM';
    choices?: readonly { label: string; target?: string }[];
  } = {},
) =>
  ({
    file: { file: '0xf1', revision: o.revision ?? '0x0r1' },
    poll: {
      question: 'Which theme?',
      choices: o.choices ?? [
        { label: 'Dawn', target: '0xd1' },
        { label: 'Dusk', target: '0xd2' },
      ],
    },
    pollId: '0xa1',
    countChain: { chainId: 31337 },
    counter: { address: '0xC0' },
    gate: { label: o.gate ?? 'TEST', kind: 'eligibility', name: 'x' },
  }) as never;

const shown = (
  o: {
    poll?: unknown;
    account?: string;
    voted?: number;
    eligibility?: 'ELIGIBLE' | 'NOT_ELIGIBLE' | 'UNKNOWN';
    noVoter?: true;
    counts?: readonly bigint[];
  } = {},
): PollView =>
  ({
    phase: 'shown',
    poll: o.poll ?? poll(),
    result: {
      status: 'PRESENT',
      counts: o.counts ?? [1n, 2n],
      total: 3n,
      winner: { index: 1, label: 'Dusk', decidedBy: 'votes' },
      ...(o.noVoter
        ? {}
        : {
            voter: {
              account: o.account ?? ME,
              vote:
                o.voted === undefined
                  ? { voted: false }
                  : { voted: true, choice: o.voted, label: 'x' },
              eligibility: o.eligibility ?? 'ELIGIBLE',
            },
          }),
    },
  }) as never;

const press = (choice: number | 'retract', previous: number | null, p: unknown = poll()): Pressed =>
  pressedOn({ poll: p as never, choice, deployment: DEPLOYMENT, voter: ME, previous });

const now = (view: PollView, voter: string | undefined = ME) => ({
  view,
  voter,
  deployment: DEPLOYMENT,
  shown: DEPLOYMENT,
});
const OTHER_DEPLOYMENT = deploymentKey({ chainId: 31337, realmId: '0xRE', ledger: '0xL2' });

describe('pressStands: a press is judged by what its button was drawn for (Issue 206)', () => {
  it('a same-ballot read that replaced the poll object carries the press (others changed the tally)', () => {
    const drawn = press(0, null);
    // Another object, the same ballot, other counts: the person's press still stands.
    expect(pressStands(drawn, now(shown({ poll: poll(), counts: [4n, 2n] })))).toBe('carry');
  });

  it('another revision, account or known gate is a changed press (a press again works)', () => {
    const drawn = press(0, null);
    expect(pressStands(drawn, now(shown({ poll: poll({ revision: '0x0r2' }) })))).toBe('changed');
    expect(pressStands(drawn, now(shown({ account: OTHER }), OTHER))).toBe('changed');
    expect(pressStands(drawn, { ...now(shown()), voter: undefined })).toBe('changed');
    expect(pressStands(drawn, now(shown({ poll: poll({ gate: 'CUSTOM' }) })))).toBe('changed');
  });

  it("a vote on a gate whose label can't be read now says so; a take-back is only a changed press", () => {
    const unknown = now(shown({ voted: 0, poll: poll({ gate: 'UNKNOWN' }) }));
    expect(pressStands(press(1, 0), unknown)).toBe('gate-unknown');
    expect(pressStands(press('retract', 0), unknown)).toBe('changed');
  });

  it('a deployment other than the one the shown poll was read through asks for a refresh', () => {
    const drawn = press(0, null);
    // The SDK in hand is another deployment's; the poll shown was read through the old one.
    expect(pressStands(drawn, { ...now(shown()), deployment: OTHER_DEPLOYMENT })).toBe('refresh');
    // The poll shown was read through another deployment than the press was drawn for.
    expect(
      pressStands(drawn, {
        ...now(shown()),
        deployment: OTHER_DEPLOYMENT,
        shown: OTHER_DEPLOYMENT,
      }),
    ).toBe('refresh');
    // The poll shown has no deployment on record (read by the send's last check).
    expect(pressStands(drawn, { ...now(shown()), shown: undefined })).toBe('refresh');
    // No deployment known when drawn: never carried.
    expect(
      pressStands(
        pressedOn({ poll: poll(), choice: 0, deployment: undefined, voter: ME, previous: null }),
        now(shown()),
      ),
    ).toBe('refresh');
  });

  it("the account's vote changed since the draw (another tab) is a changed press: vote and take-back", () => {
    // Drawn with no vote; now a vote for Dusk.
    expect(pressStands(press(0, null), now(shown({ voted: 1 })))).toBe('changed');
    // Drawn voting Dawn; now Dusk: a press for Dusk is already the vote (no button for it now).
    expect(pressStands(press(1, 0), now(shown({ voted: 1 })))).toBe('already');
    expect(pressStands(press(0, null), now(shown({ voted: 0 })))).toBe('already');
    // Drawn voting Dawn; now none: a change from Dawn to Dusk is a new vote now.
    expect(pressStands(press(1, 0), now(shown()))).toBe('changed');
    // Take back drawn for Dawn; now the vote is for Dusk: no take-back of Dusk for this press.
    expect(pressStands(press('retract', 0), now(shown({ voted: 1 })))).toBe('changed');
    // Take back drawn for Dawn; the vote is gone now: nothing to take back (no button for it now).
    expect(pressStands(press('retract', 0), now(shown()))).toBe('no-vote');
    // Unchanged: carried.
    expect(pressStands(press('retract', 0), now(shown({ voted: 0 })))).toBe('carry');
    expect(pressStands(press(1, 0), now(shown({ voted: 0 })))).toBe('carry');
  });

  it('a take-back keeps its own rule: no eligibility needed', () => {
    expect(
      pressStands(press('retract', 0), now(shown({ voted: 0, eligibility: 'NOT_ELIGIBLE' }))),
    ).toBe('carry');
    expect(pressStands(press(1, 0), now(shown({ voted: 0, eligibility: 'NOT_ELIGIBLE' })))).toBe(
      'not-eligible',
    );
  });

  it('a read with no vote for this account says refresh; no poll shown is a changed press', () => {
    expect(pressStands(press(0, null), now(shown({ noVoter: true })))).toBe('refresh');
    expect(pressStands(press(0, null), now({ phase: 'reading' }))).toBe('changed');
  });

  it("the choice's caption or what it stands for, as drawn, must still be the one at its index", () => {
    const drawn = press(1, null);
    expect(drawn.effect).toBe(choiceEffect(poll(), 1));
    const moved = poll({
      choices: [
        { label: 'Dawn', target: '0xd1' },
        { label: 'Dusk', target: '0xd9' },
      ],
    });
    expect(pressStands(drawn, now(shown({ poll: moved })))).toBe('changed');
    const gone = poll({ choices: [{ label: 'Dawn', target: '0xd1' }] });
    expect(pressStands(drawn, now(shown({ poll: gone })))).toBe('changed');
  });
});

describe("planStands: the plan's before is the vote the press was drawn with", () => {
  it('a known none, and a choice, compare as values', () => {
    expect(planStands({ previous: null }, null)).toBe(true);
    expect(planStands({ previous: null }, { index: 0 })).toBe(false);
    expect(planStands({ previous: 0 }, { index: 0 })).toBe(true);
    expect(planStands({ previous: 0 }, { index: 1 })).toBe(false);
    expect(planStands({ previous: 0 }, null)).toBe(false);
  });
});
