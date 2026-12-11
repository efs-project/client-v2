import { describe, expect, it } from 'vitest';
import { arrangePanes, groupFit, LIST_REM, paneWidths } from './pane-widths.ts';

const reading = (min = 16) => ({ min, role: 'reading' as const });
const list = (min = 20) => ({ min, role: 'list' as const });

describe('paneWidths', () => {
  it('a list keeps its own width and the reading panes share the rest', () => {
    const [a, b, c] = paneWidths([reading(16), list(26), reading(18)], 100);
    expect(b).toBe(26); // its minimum, wider than 412 dp (25.75 rem)
    expect(a).toBeCloseTo((100 - 26) / 2);
    expect(c).toBeCloseTo((100 - 26) / 2);
    expect(paneWidths([reading(), list(20)], 80)[1]).toBe(LIST_REM);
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

describe('arrangePanes', () => {
  // The File Browser's: Overview, Wiki, Governance, Files, Preview.
  const five = [reading(15), reading(16), reading(16), list(26), reading(18)];
  /** A 4px divider at 16px to the rem. */
  const divider = 0.25;

  it('every pane its own where they all fit, dividers counted', () => {
    expect(arrangePanes(five, 100, divider)).toEqual([[0], [1], [2], [3], [4]]);
    // 91 rem of minimums and four dividers (1 rem): 91.5 is short, 92 fits.
    expect(arrangePanes(five, 92, divider)).toEqual([[0], [1], [2], [3], [4]]);
    expect(arrangePanes(five, 91.5, divider)).toEqual([[0, 1], [2], [3], [4]]);
  });

  it('the first panes share one tabbed pane, the fewest that make the rest fit', () => {
    // 1440 px beside the navigation: about 72 rem.
    expect(arrangePanes(five, 72, divider)).toEqual([[0, 1, 2], [3], [4]]);
    expect(arrangePanes(five, 85, divider)).toEqual([[0, 1], [2], [3], [4]]);
    // 1280 px: about 61 rem. The Overview, Wiki and Governance as tabs; Files and the Preview
    // keep their own (16 + 26 + 18 and two dividers: 60.5).
    expect(arrangePanes(five, 61, divider)).toEqual([[0, 1, 2], [3], [4]]);
    expect(arrangePanes(five, 60.25, divider)).toEqual([[0, 1, 2, 3], [4]]);
  });

  it('a folder with nothing but its Overview and Files: side by side at 1280 px', () => {
    expect(arrangePanes([reading(15), list(26)], 61, divider)).toEqual([[0], [1]]);
    expect(arrangePanes([reading(15), list(26), reading(18)], 61, divider)).toEqual([
      [0],
      [1],
      [2],
    ]);
    // 1024 px (about 46 rem): Overview and Files fit; with the Preview, they are all tabs but it.
    expect(arrangePanes([reading(15), list(26)], 46, divider)).toEqual([[0], [1]]);
    expect(arrangePanes([reading(15), list(26), reading(18)], 46, divider)).toEqual([[0, 1], [2]]);
  });

  it('every pane a tab where not even one group and the rest fit, or before measuring', () => {
    expect(arrangePanes(five, 40, divider)).toEqual([[0, 1, 2, 3, 4]]);
    expect(arrangePanes(five, 0, divider)).toEqual([[0, 1, 2, 3, 4]]);
    expect(arrangePanes([reading()], 10, divider)).toEqual([[0]]);
    expect(arrangePanes([], 10, divider)).toEqual([[]]);
  });

  it("a group's floor is its widest member's, and it reads", () => {
    expect(groupFit([reading(16), reading(18)])).toEqual({ min: 18, role: 'reading' });
    expect(groupFit([list(26)])).toEqual({ min: 26, role: 'list' });
    expect(groupFit([reading(15), list(26)])).toEqual({ min: 26, role: 'reading' });
  });
});
