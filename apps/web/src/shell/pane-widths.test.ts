import { describe, expect, it } from 'vitest';
import { LIST_REM, paneWidths, STRIP_REM } from './pane-widths.ts';

const reading = (min = 16) => ({ min, role: 'reading' as const, resting: false });
const list = (min = 20) => ({ min, role: 'list' as const, resting: false });

describe('paneWidths', () => {
  it('a list keeps its own width and the reading panes share the rest', () => {
    const [a, b, c] = paneWidths([reading(16), list(26), reading(18)], 100);
    expect(b).toBe(26 * 1); // its minimum, wider than 412 dp (25.75 rem)
    expect(a).toBeCloseTo((100 - 26) / 2);
    expect(c).toBeCloseTo((100 - 26) / 2);
    expect(paneWidths([reading(), list(20)], 80)[1]).toBe(LIST_REM);
  });

  it('a resting pane is a strip, and its width goes to the reading panes', () => {
    expect(paneWidths([reading(16), list(26), { ...reading(18), resting: true }], 72)).toEqual([
      72 - 26 - STRIP_REM,
      26,
      STRIP_REM,
    ]);
  });

  it('the list gives way, down to its minimum, before a reading pane falls under its own', () => {
    const [a, b, c] = paneWidths([reading(16), list(20), reading(18)], 56);
    expect(b).toBe(22); // 25.75 asked, 56 - 16 - 18 left
    // 34 left: the Preview's minimum (18) is more than half, so it gets that and the other 16.
    expect(a).toBeCloseTo(16);
    expect(c).toBeCloseTo(18);
  });

  it('with no reading pane, the last list takes what is left', () => {
    expect(paneWidths([list(20), list(20)], 70)).toEqual([LIST_REM, 70 - LIST_REM]);
  });
});
