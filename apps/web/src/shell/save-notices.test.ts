import type { Reason } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import en from '../ui/messages/en.json' with { type: 'json' };
import { gweiOf, noticeCopy, noticeLines } from './save-notices.ts';

// Only shapes the SDK emits (sdk-v2 8d7002c, 585b940): a notice is never a stop.
const tip = (suggested: bigint, ceiling = 100_000_000_000n) =>
  ({
    code: 'TIP_OVER_CEILING',
    retry: 'never',
    detail: 'the node asked … gwei; offered the 100 gwei ceiling',
    tip: { suggested, ceiling, used: ceiling },
  }) as unknown as Reason;
const fee = {
  code: 'FIXED_FEE_CHANGED',
  retry: 'never',
  detail: 'wei figures',
} as unknown as Reason;

describe('save notices', () => {
  it('gwei from wei: whole exactly, fractions kept', () => {
    expect(gweiOf(250_000_000_000n)).toBe(250);
    expect(gweiOf(1_500_000_000n)).toBe(1.5);
    expect(gweiOf(0n)).toBe(0);
  });

  it("a tip over the ceiling names the node's ask and the ceiling, from the reason's figures", () => {
    expect(noticeCopy(tip(250_000_000_000n))).toEqual({
      id: 'save.noticeTip',
      values: { suggested: 250, ceiling: 100 },
    });
    // No figures: nothing said rather than a line with holes.
    expect(
      noticeCopy({ code: 'TIP_OVER_CEILING', retry: 'never' } as unknown as Reason),
    ).toBeUndefined();
  });

  it("a fixed fee that changed says the operator's settings need updating", () => {
    expect(noticeCopy(fee)).toEqual({ id: 'save.noticeFee', values: {} });
  });

  it("other codes aren't notices here; each line once, in the SDK's order", () => {
    expect(noticeCopy({ code: 'BUSY', retry: 'transient' } as unknown as Reason)).toBeUndefined();
    expect(noticeLines(undefined)).toEqual([]);
    expect(
      noticeLines([fee, tip(250_000_000_000n), tip(250_000_000_000n), tip(5_000_000_000_000n)]).map(
        (l) => [l.id, l.values],
      ),
    ).toEqual([
      ['save.noticeFee', {}],
      ['save.noticeTip', { suggested: 250, ceiling: 100 }],
      ['save.noticeTip', { suggested: 5000, ceiling: 100 }],
    ]);
  });

  it("uses the PM's words, never the SDK's English", () => {
    expect(en['save.noticeTip']).toBe(
      'Your network asked for a priority fee of {$suggested :number} gwei; this save offered the {$ceiling :number} gwei ceiling, so it may take longer to be included.',
    );
    expect(en['save.noticeFee']).toBe(
      "This network's fee changed. Writes still work; the site's operator needs to update its network settings.",
    );
  });
});
