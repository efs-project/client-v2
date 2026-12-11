import { describe, expect, it } from 'vitest';
import {
  arrangePanes,
  dividerTravel,
  groupFit,
  LIST_REM,
  ONE_PANE_UNDER_REM,
  type PaneFit,
  paneWidths,
} from './pane-widths.ts';

const reading = (min = 16) => ({ min, role: 'reading' as const });
const list = (min = 20) => ({ min, role: 'list' as const });
/** A prose pane (the Overview, the Wiki, Governance): capped near its measure, 42 rem. */
const prose = (min = 16) => ({ min, role: 'reading' as const, max: 42 });

/** A 4px divider at 16px to the rem. */
const DIVIDER = 0.25;
/**
 * The File Browser's main region beside the navigation (about 19 rem) at each window width, in
 * rem: 1280, 1440, 1920 and 2560 px.
 */
const MAIN = { 1280: 61, 1440: 72, 1920: 101, 2560: 141 } as const;

/** The widths side by side as the pane host lays them out: arranged, then what dividers leave. */
function laidOut(
  panes: readonly PaneFit[],
  width: number,
): { slots: number[][]; widths: number[] } {
  const slots = arrangePanes(panes, width, DIVIDER);
  const fits = slots.map((slot) => groupFit(slot.map((i) => panes[i] as PaneFit)));
  return { slots, widths: paneWidths(fits, width - DIVIDER * (slots.length - 1)) };
}

const sum = (values: readonly number[]) => values.reduce((a, b) => a + b, 0);

describe('paneWidths', () => {
  it('beside a detail, a list keeps its own width and the others share the rest', () => {
    const [a, b, c] = paneWidths([reading(16), list(26), reading(18)], 100);
    expect(b).toBe(26); // its minimum, wider than 412 dp (25.75 rem)
    expect(a).toBeCloseTo((100 - 26) / 2);
    expect(c).toBeCloseTo((100 - 26) / 2);
    expect(paneWidths([reading(), list(20)], 80)[1]).toBe(LIST_REM);
  });

  it('the list gives way, down to its minimum, before another pane falls under its own', () => {
    const [a, b, c] = paneWidths([reading(16), list(20), reading(18)], 56);
    expect(b).toBe(22); // 25.75 asked, 56 - 16 - 18 left
    // 34 left: the Preview's minimum (18) is more than half, so it gets that and the other 16.
    expect(a).toBeCloseTo(16);
    expect(c).toBeCloseTo(18);
  });

  it('a prose pane never takes more than its cap: the main pane takes what it leaves', () => {
    // With a detail: the list at its own width, the detail the rest.
    expect(paneWidths([prose(15), list(26), reading(18)], 140)).toEqual([42, 26, 72]);
    // With no detail, the list is the main pane.
    expect(paneWidths([prose(15), list(26)], 140)).toEqual([42, 98]);
    // Under the cap, equal shares.
    const [a, b] = paneWidths([prose(15), list(26)], 60);
    expect(a).toBeCloseTo(30);
    expect(b).toBeCloseTo(30);
  });

  it("a pane's ideal is its width by default; its cap stays what a drag may reach", () => {
    // The File Browser at 1512 px (76.5 rem less three dividers): Overview | Wiki | Governance |
    // Files. The Overview takes its ideal (its floor), the Wiki and Governance share what Files
    // (the main pane, at its floor) leaves: the Wiki wider than the Overview.
    const summary = { min: 15, role: 'reading' as const, max: 42, ideal: 15 };
    const [o, w, g, f] = paneWidths([summary, prose(16), prose(16), list(26)], 75.75);
    expect(o).toBe(15);
    expect(f).toBe(26);
    expect(w).toBeCloseTo((75.75 - 15 - 26) / 2);
    expect(g).toBeCloseTo((75.75 - 15 - 26) / 2);
    // At 1920 px (Overview | Wiki | Files): the Wiki at its cap, Files the rest.
    const [o2, w2, f2] = paneWidths([summary, prose(16), list(26)], 100.5);
    expect([o2, w2, f2]).toEqual([15, 42, 43.5]);
    // A tab group's default is its widest member's (here the Wiki's cap), its cap unchanged.
    expect(groupFit([summary, prose(16)])).toEqual({ min: 16, role: 'reading', max: 42 });
    expect(groupFit([summary, summary])).toEqual({ min: 15, role: 'reading', max: 42, ideal: 15 });
  });

  it('never a blank gap: with every pane capped, the last takes the rest', () => {
    expect(paneWidths([prose(15), prose(16)], 100)).toEqual([42, 58]);
    expect(paneWidths([list(20), list(20)], 70)).toEqual([35, 35]);
  });
});

describe('the File Browser at 1280, 1440, 1920 and 2560 px', () => {
  // Overview, Wiki, Governance, Files, Preview (apps/files/entry.ts).
  const five = [prose(15), prose(16), prose(16), list(26), reading(18)];
  const noPreview = [prose(15), prose(16), prose(16), list(26)];
  const plain = [prose(15), list(26)];

  it('with a file open, Files keeps 412 px (its 26 rem floor) and the Preview the rest', () => {
    const at1280 = laidOut(five, MAIN[1280]);
    expect(at1280.slots).toEqual([[0, 1, 2], [3], [4]]);
    expect(at1280.widths).toEqual([16.5, 26, 18]);
    const at1440 = laidOut(five, MAIN[1440]);
    expect(at1440.slots).toEqual([[0, 1, 2], [3], [4]]);
    expect(at1440.widths).toEqual([22.75, 26, 22.75]);
    const at1920 = laidOut(five, MAIN[1920]);
    expect(at1920.slots).toEqual([[0], [1], [2], [3], [4]]);
    expect(at1920.widths).toEqual([18.5, 18.5, 18.5, 26, 18.5]);
    const at2560 = laidOut(five, MAIN[2560]);
    expect(at2560.widths).toEqual([28.5, 28.5, 28.5, 26, 28.5]);
    // The Overview and Files alone with a file open: the Overview capped, the Preview the rest.
    expect(laidOut([prose(15), list(26), reading(18)], MAIN[2560]).widths).toEqual([42, 26, 72.5]);
  });

  it('with no file open, Files takes what the prose panes leave', () => {
    expect(laidOut(noPreview, MAIN[1280]).slots).toEqual([[0, 1], [2], [3]]);
    expect(laidOut(noPreview, MAIN[1280]).widths).toEqual([17.25, 17.25, 26]);
    const at1920 = laidOut(noPreview, MAIN[1920]);
    expect(at1920.slots).toEqual([[0], [1], [2], [3]]);
    expect(at1920.widths[3]).toBe(26);
    for (const w of at1920.widths.slice(0, 3)) expect(w).toBeCloseTo(74.25 / 3);
    for (const w of laidOut(noPreview, MAIN[2560]).widths) expect(w).toBeCloseTo(140.25 / 4);
    // Only the Overview: capped, and Files the rest, from 1920 px up.
    expect(laidOut(plain, MAIN[1440]).widths).toEqual([35.875, 35.875]);
    expect(laidOut(plain, MAIN[1920]).widths).toEqual([42, 58.75]);
    expect(laidOut(plain, MAIN[2560]).widths).toEqual([42, 98.75]);
  });

  it('every width fills the main region exactly: no blank gap, nothing past it', () => {
    for (const width of Object.values(MAIN)) {
      for (const panes of [five, noPreview, plain]) {
        const { slots, widths } = laidOut(panes, width);
        if (slots.length < 2) continue;
        expect(sum(widths) + DIVIDER * (slots.length - 1)).toBeCloseTo(width);
        for (const [i, slot] of slots.entries()) {
          expect(widths[i]).toBeGreaterThanOrEqual(
            Math.max(...slot.map((p) => (panes[p] as PaneFit).min)),
          );
        }
      }
    }
  });
});

describe('arrangePanes', () => {
  // The File Browser's: Overview, Wiki, Governance, Files, Preview.
  const five = [reading(15), reading(16), reading(16), list(26), reading(18)];

  it('every pane its own where they all fit, dividers counted', () => {
    expect(arrangePanes(five, 100, DIVIDER)).toEqual([[0], [1], [2], [3], [4]]);
    // 91 rem of minimums and four dividers (1 rem): 91.5 is short, 92 fits.
    expect(arrangePanes(five, 92, DIVIDER)).toEqual([[0], [1], [2], [3], [4]]);
    expect(arrangePanes(five, 91.5, DIVIDER)).toEqual([[0, 1], [2], [3], [4]]);
  });

  it('the first panes share one tabbed pane, the fewest that make the rest fit', () => {
    // 1440 px beside the navigation: about 72 rem.
    expect(arrangePanes(five, 72, DIVIDER)).toEqual([[0, 1, 2], [3], [4]]);
    expect(arrangePanes(five, 85, DIVIDER)).toEqual([[0, 1], [2], [3], [4]]);
    // 1280 px: about 61 rem. The Overview, Wiki and Governance as tabs; Files and the Preview
    // keep their own (16 + 26 + 18 and two dividers: 60.5).
    expect(arrangePanes(five, 61, DIVIDER)).toEqual([[0, 1, 2], [3], [4]]);
    expect(arrangePanes(five, 60.25, DIVIDER)).toEqual([[0, 1, 2, 3], [4]]);
  });

  it('a folder with nothing but its Overview and Files: side by side at 1280 px', () => {
    expect(arrangePanes([reading(15), list(26)], 61, DIVIDER)).toEqual([[0], [1]]);
    expect(arrangePanes([reading(15), list(26), reading(18)], 61, DIVIDER)).toEqual([
      [0],
      [1],
      [2],
    ]);
    // 1024 px (about 46 rem): Overview and Files fit; with the Preview, they are all tabs but it.
    expect(arrangePanes([reading(15), list(26)], 46, DIVIDER)).toEqual([[0], [1]]);
    expect(arrangePanes([reading(15), list(26), reading(18)], 46, DIVIDER)).toEqual([[0, 1], [2]]);
  });

  it('built from ideals, not floors; a divider that could not move 4 rem each way is not shown', () => {
    const a = { min: 12, role: 'reading' as const, max: 42, ideal: 17 };
    const b = { min: 16, role: 'reading' as const, max: 42, ideal: 30 };
    const c = { min: 16, role: 'list' as const, ideal: 21 };
    // 68.5 rem of ideals: their floors (44) would fit at 60, their ideals don't.
    expect(arrangePanes([a, b, c], 68.5, DIVIDER, 4)).toEqual([[0], [1], [2]]);
    expect(arrangePanes([a, b, c], 60, DIVIDER, 4)).toEqual([[0, 1], [2]]);
    // At its ideal, a pane whose floor is its ideal can't narrow: it shares a pane instead.
    const stuck = { ...a, min: 17 };
    expect(arrangePanes([stuck, b, c], 80, DIVIDER, 4)).toEqual([[0, 1], [2]]);
    expect(dividerTravel([stuck, b, c], 80, DIVIDER)[0]).toEqual({ shrink: 0, grow: 25 });
  });

  describe('the panes the person works in (PM 2026-12-11)', () => {
    // Two capped reading panes, then a list and a detail: ideals 17 + 30 + 21 + 20.
    const a = { min: 12, role: 'reading' as const, max: 42, ideal: 17 };
    const b = { min: 16, role: 'reading' as const, max: 42, ideal: 30 };
    const files = { min: 16, role: 'list' as const, ideal: 21 };
    const detail = { min: 14, role: 'reading' as const, ideal: 20 };
    const four = [a, b, files, detail];

    it('1. the reading panes share one while the ideals do not all fit', () => {
      // 88 rem of ideals and three dividers: 88.75 fits; under it the reading panes share one.
      expect(arrangePanes(four, 88.75, DIVIDER, 4)).toEqual([[0], [1], [2], [3]]);
      expect(arrangePanes(four, 72, DIVIDER, 4)).toEqual([[0, 1], [2], [3]]);
    });

    it('2. squeezed: the list and the detail keep their own panes while every floor fits', () => {
      // 30 + 21 + 20 and two dividers is 71.5; under it, down to 16 + 16 + 14 + 0.5 = 46.5.
      for (const width of [71, 62, 50, 46.5]) {
        expect(arrangePanes(four, width, DIVIDER, 4), `${width} rem`).toEqual([[0, 1], [2], [3]]);
      }
      // The shortage out of the reading panes' shared one first, then the detail, then the list.
      const fits = [groupFit([a, b]), files, detail];
      expect(paneWidths(fits, 61.5)).toEqual([20.5, 21, 20]);
      expect(paneWidths(fits, 54)).toEqual([16, 21, 17]);
      expect(paneWidths(fits, 49)).toEqual([16, 19, 14]);
    });

    it('3. below the floors, the list joins the tabs: the narrow layout', () => {
      expect(arrangePanes(four, 46.25, DIVIDER, 4)).toEqual([[0, 1, 2], [3]]);
      // 16 + 14 and a divider fit at 40 rem, the narrowest that is ever more than one pane.
      expect(arrangePanes(four, ONE_PANE_UNDER_REM, DIVIDER, 4)).toEqual([[0, 1, 2], [3]]);
    });

    it('4. under 40 rem of pane area, one pane at a time, even where the floors fit', () => {
      expect(arrangePanes(four, ONE_PANE_UNDER_REM - 0.01, DIVIDER, 4)).toEqual([[0, 1, 2, 3]]);
      // A floor of 12 and one of 16 would fit at 30 rem: still one pane at a time.
      expect(arrangePanes([a, files], ONE_PANE_UNDER_REM, DIVIDER, 4)).toEqual([[0], [1]]);
      expect(arrangePanes([a, files], 30, DIVIDER, 4)).toEqual([[0, 1]]);
    });
  });

  it('every pane a tab where not even one group and the rest fit, or before measuring', () => {
    expect(arrangePanes(five, 40, DIVIDER)).toEqual([[0, 1, 2, 3, 4]]);
    expect(arrangePanes(five, 0, DIVIDER)).toEqual([[0, 1, 2, 3, 4]]);
    expect(arrangePanes([reading()], 10, DIVIDER)).toEqual([[0]]);
    expect(arrangePanes([], 10, DIVIDER)).toEqual([[]]);
  });

  it("a group's floor is its widest member's, and it reads", () => {
    expect(groupFit([reading(16), reading(18)])).toEqual({ min: 18, role: 'reading' });
    expect(groupFit([list(26)])).toEqual({ min: 26, role: 'list' });
    expect(groupFit([reading(15), list(26)])).toEqual({ min: 26, role: 'reading' });
  });
});

describe('groupFit caps', () => {
  it('a group is capped only when every member is, at the widest cap', () => {
    expect(groupFit([prose(15), prose(16)])).toEqual({ min: 16, role: 'reading', max: 42 });
    expect(groupFit([prose(15), list(26)])).toEqual({ min: 26, role: 'reading' });
    expect(groupFit([prose(15)])).toEqual(prose(15));
  });
});
