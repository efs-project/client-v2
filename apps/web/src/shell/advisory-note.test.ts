import type { Hex } from '@efs/sdk';
import type { DiscardedAttempt } from '@efs/sdk/actions';
import { describe, expect, it } from 'vitest';
import { type HideControl, hideSaying } from './advisory-note.ts';

const A = `0x${'a1'.repeat(32)}` as Hex;
const B = `0x${'b2'.repeat(32)}` as Hex;
const offer = (planId: Hex) => ({ planId }) as unknown as DiscardedAttempt;

const control = (over: Partial<HideControl>): HideControl => ({
  offers: [offer(A)],
  allowed: true,
  working: false,
  locale: 'en',
  hide: () => {},
  ...over,
});

describe("the help's hide answer (hideSaying)", () => {
  it('the drift words show only while a hide is not allowed: a reconnect takes them away', () => {
    const drifted = { planId: A, id: 'save.hideDrifted' as const };
    expect(hideSaying(control({ allowed: false, said: drifted }))).toEqual(drifted);
    // Connected again as the line's account: the Hide is back, and the words that said it
    // couldn't be pressed are gone with the drift.
    expect(hideSaying(control({ allowed: true, said: drifted }))).toBeUndefined();
  });

  it('busy and refused answers stand while the line still offers that attempt, allowed or not', () => {
    for (const id of ['save.busyElsewhere', 'save.hideRefused', 'save.hideFailed'] as const) {
      expect(hideSaying(control({ said: { planId: A, id } }))).toEqual({ planId: A, id });
      expect(hideSaying(control({ allowed: false, said: { planId: A, id } }))).toEqual({
        planId: A,
        id,
      });
    }
  });

  it('an answer about an attempt no longer offered is not said; nothing said is nothing', () => {
    expect(hideSaying(control({ said: { planId: B, id: 'save.hideRefused' } }))).toBeUndefined();
    expect(hideSaying(control({}))).toBeUndefined();
    expect(
      hideSaying(control({ offers: [], said: { planId: A, id: 'save.hideRefused' } })),
    ).toBeUndefined();
  });
});
