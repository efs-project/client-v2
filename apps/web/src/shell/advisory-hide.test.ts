// "Hide this warning" and its restore (client issue 188, Codex's shape): what decides whether the
// hide is offered, the words said before the press, and each HideResult's handling.
import type { Hex } from '@efs/sdk';
import { type DiscardAdvisory, HIDE_WARNING_WORDS, type HideResult } from '@efs/sdk/actions';
import { describe, expect, it } from 'vitest';
import en from '../ui/messages/en.json' with { type: 'json' };
import { hiddenWarnings, hideAnswer, hideOffers, hideWarning } from './advisory-hide.ts';

const word = (k: number) => `0x${k.toString(16).padStart(64, '0')}` as Hex;
const LOCK = 'efs:31337:0x01:0x02:0x03';

type Attempt = DiscardAdvisory['attempts'][number];
const attempt = (planId: Hex, over: Partial<Attempt> = {}): Attempt => ({
  planId,
  discardedAt: 1,
  stage: 'SUBMITTED',
  proves: null,
  collision: { state: 'UNKNOWN' },
  outcome: 'UNKNOWN',
  ...over,
});
const advisory = (attempts: readonly Attempt[], active: readonly Hex[]): DiscardAdvisory => ({
  kind: 'efs.discardAdvisory',
  lock: LOCK,
  risk: attempts.some((a) => a.collision.state === 'UNKNOWN') ? 'UNKNOWN' : 'NONE',
  active,
  id: word(99),
  attempts,
});

const A = word(1);
const B = word(2);
const C = word(3);
const D = word(4);

describe('which warnings a hide is offered for', () => {
  it('each attempt whose warning shows and whose record proves nothing, one hide each', () => {
    const a = advisory(
      [
        attempt(A),
        // Proves its lookup: the check clears it from the ledger, so it is never hidden.
        attempt(B, { proves: { nonce: 3n, deadline: 9n } }),
        // Hidden already: not shown, so nothing to hide.
        attempt(C, { hidden: { at: 5 } }),
        attempt(D),
      ],
      [A, B, D],
    );
    expect(hideOffers(a).map((x) => x.planId)).toEqual([A, D]);
  });

  it('only what the line shows: an attempt missing from `active` is not offered (any case)', () => {
    const a = advisory([attempt(A), attempt(B)], [A.toUpperCase().replace('0X', '0x') as Hex]);
    expect(hideOffers(a).map((x) => x.planId)).toEqual([A]);
  });

  it('none with no advisory, an UNREAD one, or nothing active', () => {
    expect(hideOffers(undefined)).toEqual([]);
    expect(hideOffers({ ...advisory([], []), risk: 'UNREAD' })).toEqual([]);
    expect(hideOffers(advisory([attempt(A)], []))).toEqual([]);
  });

  it('the restore lists the hidden ones still at risk, and nothing else', () => {
    const a = advisory(
      [
        attempt(A, { hidden: { at: 5 } }),
        attempt(B),
        // Cleared from the ledger: nothing left to warn about, so nothing to turn back on.
        attempt(C, {
          hidden: { at: 6 },
          collision: {
            state: 'CLEARED',
            by: 'NONCE_TAKEN',
            at: { blockNumber: 1n, blockHash: word(7) },
          },
        }),
      ],
      [B],
    );
    expect(hiddenWarnings(a).map((x) => x.planId)).toEqual([A]);
    expect(hiddenWarnings(undefined)).toEqual([]);
  });
});

describe('the words before the hide press', () => {
  it("the SDK's first two sentences, then where to turn it back on (no save history here)", () => {
    const [first, second] = HIDE_WARNING_WORDS.split(/(?<=\.) /);
    expect(en['save.hideWords']).toBe(
      `${first} ${second} You can turn this warning back on in Settings under Data.`,
    );
    expect(en['save.hideWords']).not.toMatch(/save history/);
  });
});

describe('each answer to a hide or a restore', () => {
  const result = (status: HideResult['status']): HideResult =>
    status === 'REFUSED'
      ? {
          kind: 'efs.hideDiscardWarning',
          planId: A,
          status,
          reason: { code: 'INVALID', retry: 'never', detail: 'x' },
        }
      : ({ kind: 'efs.hideDiscardWarning', planId: A, status } as HideResult);

  it('HIDDEN and SHOWN say nothing (the advisory the SDK lists next decides the line)', () => {
    expect(hideAnswer(result('HIDDEN'), true)).toBeUndefined();
    expect(hideAnswer(result('SHOWN'), false)).toBeUndefined();
  });

  it("BUSY says it's busy elsewhere, and leaves the line (Settings names no save)", () => {
    expect(hideAnswer(result('BUSY'), true)).toBe('save.busyElsewhere');
    expect(hideAnswer(result('BUSY'), false)).toBe('settings.data.hidden.busy');
  });

  it('REFUSED says so plainly: hiding, or turning back on', () => {
    expect(hideAnswer(result('REFUSED'), true)).toBe('save.hideRefused');
    expect(hideAnswer(result('REFUSED'), false)).toBe('settings.data.hidden.refused');
    expect(en['save.hideRefused']).toBeTruthy();
    expect(en['settings.data.hidden.refused']).toBeTruthy();
  });

  it('the press calls the SDK once, then reads the advisory it lists next; a refusal reads nothing', async () => {
    const calls: string[] = [];
    const next = advisory([attempt(A, { hidden: { at: 5 } })], []);
    const writer = (status: HideResult['status']) => ({
      hideDiscardWarning: async (planId: Hex, o: { hidden: boolean }) => {
        calls.push(`hide ${planId === A} ${o.hidden}`);
        return result(status);
      },
      discardAdvisory: async () => {
        calls.push('read');
        return next;
      },
    });
    expect(await hideWarning(writer('HIDDEN'), A, true)).toEqual({ advisory: next });
    expect(calls).toEqual(['hide true true', 'read']);
    calls.length = 0;
    expect(await hideWarning(writer('BUSY'), A, true)).toEqual({ said: 'save.busyElsewhere' });
    expect(await hideWarning(writer('REFUSED'), A, false)).toEqual({
      said: 'settings.data.hidden.refused',
    });
    expect(calls).toEqual(['hide true true', 'hide true false']);
  });

  it('a read that fails after HIDDEN gives no advisory (the one shown stays: never patched here)', async () => {
    const got = await hideWarning(
      {
        hideDiscardWarning: async () => result('HIDDEN'),
        discardAdvisory: async () => {
          throw new Error('no journal');
        },
      },
      A,
      true,
    );
    expect(got).toEqual({});
  });
});
