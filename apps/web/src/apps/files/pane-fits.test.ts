import { describe, expect, it } from 'vitest';
import {
  arrangePanes,
  dividerTravel,
  groupFit,
  ONE_PANE_UNDER_REM,
  type PaneFit,
  splitWidths,
} from '../../shell/pane-widths.ts';
import { IDEAL_REM, MIN_REM, PROSE_MAX_REM } from './pane-fits.ts';

/** The File Browser's panes as the pane host sees them (entry.ts's descriptors). */
const prose = (view: 'overview' | 'wiki' | 'governance'): PaneFit => ({
  min: MIN_REM[view],
  role: 'reading',
  max: PROSE_MAX_REM,
  ideal: IDEAL_REM[view],
});
const FILES: PaneFit = { min: MIN_REM.files, role: 'list', ideal: IDEAL_REM.files };
const PREVIEW: PaneFit = { min: MIN_REM.preview, role: 'reading', ideal: IDEAL_REM.preview };
const FOLDER = [prose('overview'), prose('wiki'), prose('governance'), FILES];
const FILE_OPEN = [...FOLDER, PREVIEW];

/** A 4px divider, at 16px to the rem. */
const DIVIDER = 4 / 16;
/** Every divider shown moves at least this far each way (shell/pane-host.ts). */
const TRAVEL = 4;
/** The main region beside the 18 rem navigation, in rem, at a window width in px. */
const MAIN = (px: number) => px / 16 - 18;
const WIDTHS = [1280, 1440, 1512, 1728, 1920] as const;
/** The Wiki pane's padding, both sides: what its themed box is narrower than the pane. */
const PANE_PADDING_REM = 2;

function laidOut(panes: readonly PaneFit[], px: number) {
  const width = MAIN(px);
  const slots = arrangePanes(panes, width, DIVIDER, TRAVEL);
  const fits = slots.map((slot) => groupFit(slot.map((i) => panes[i] as PaneFit)));
  return {
    slots,
    fits,
    widths: splitWidths(fits, width, DIVIDER),
    travel: dividerTravel(fits, width, DIVIDER),
  };
}

/** Whether every slot shown fits at its ideal (else the layout is squeezed). */
const idealsFit = (fits: readonly PaneFit[], px: number) =>
  fits.reduce((sum, f) => sum + (f.ideal ?? f.min), 0) + (fits.length - 1) * DIVIDER <= MAIN(px);

describe('the File Browser by default at 1280, 1440, 1512, 1728 and 1920 px', () => {
  it('a folder: the Overview shares the Wiki only where the four do not fit at their ideals', () => {
    const slots = Object.fromEntries(WIDTHS.map((px) => [px, laidOut(FOLDER, px).slots]));
    expect(slots).toEqual({
      1280: [[0, 1, 2], [3]],
      1440: [[0, 1], [2], [3]],
      // 1440's layout with more room (PM 2026-12-10), not four panes at their floors.
      1512: [[0, 1], [2], [3]],
      1728: [[0], [1], [2], [3]],
      1920: [[0], [1], [2], [3]],
    });
    expect(laidOut(FOLDER, 1440).widths).toEqual([30, 19, 22.5]);
    expect(laidOut(FOLDER, 1512).widths).toEqual([30, 19, 27]);
    expect(laidOut(FOLDER, 1728).widths).toEqual([17, 30, 19, 23.25]);
  });

  it("the Wiki's themed box is at least 20 rem wide", () => {
    for (const px of WIDTHS) {
      const { slots, widths } = laidOut(FOLDER, px);
      const wiki = slots.findIndex((slot) => slot.includes(1));
      expect((widths[wiki] ?? 0) - PANE_PADDING_REM, `${px} px`).toBeGreaterThanOrEqual(20);
    }
  });

  it('every divider shown moves at least 4 rem each way where the ideals fit, a file open or not', () => {
    for (const panes of [FOLDER, FILE_OPEN]) {
      for (const px of WIDTHS) {
        const { slots, fits, travel } = laidOut(panes, px);
        expect(travel).toHaveLength(slots.length - 1);
        if (!idealsFit(fits, px)) continue;
        for (const [i, move] of travel.entries()) {
          const at = `${panes.length} panes, ${px} px, divider ${i}`;
          expect(move.shrink, at).toBeGreaterThanOrEqual(TRAVEL);
          expect(move.grow, at).toBeGreaterThanOrEqual(TRAVEL);
        }
      }
    }
  });

  it('a minimum is only how far a drag goes: each ideal is at least 4 rem over it', () => {
    for (const view of Object.keys(MIN_REM) as (keyof typeof MIN_REM)[]) {
      expect(IDEAL_REM[view] - MIN_REM[view], view).toBeGreaterThanOrEqual(TRAVEL);
    }
  });

  it('with a file open, Files and the Preview keep a pane each wherever the floors fit', () => {
    const slots = Object.fromEntries(WIDTHS.map((px) => [px, laidOut(FILE_OPEN, px).slots]));
    expect(slots).toEqual({
      // Squeezed (PM 2026-12-11): the reading panes share one, Files and the Preview their own.
      1280: [[0, 1, 2], [3], [4]],
      1440: [[0, 1, 2], [3], [4]],
      1512: [[0, 1, 2], [3], [4]],
      1728: [[0, 1, 2], [3], [4]],
      1920: [[0, 1], [2], [3], [4]],
    });
  });
});

describe('squeezed (PM 2026-12-11): a README, a poll and a file open at 1280, 1366 and 1440 px', () => {
  const SQUEEZED = [1280, 1366, 1440] as const;

  it('Files and the Preview each have a pane; the reading panes share one at least 16 rem wide', () => {
    for (const px of SQUEEZED) {
      const { slots, widths } = laidOut(FILE_OPEN, px);
      expect(slots, `${px} px`).toEqual([[0, 1, 2], [3], [4]]);
      expect(widths[0], `${px} px: the reading panes`).toBeGreaterThanOrEqual(MIN_REM.wiki);
      expect(widths[1], `${px} px: Files`).toBeGreaterThanOrEqual(MIN_REM.files);
      expect(widths[2], `${px} px: the Preview`).toBeGreaterThanOrEqual(MIN_REM.preview);
    }
  });

  it('the shortage comes out of the reading panes first: Files and the Preview keep their ideals', () => {
    // 62 rem beside the navigation at 1280 px: 71 rem of ideals and two dividers, 9.5 short.
    expect(idealsFit(laidOut(FILE_OPEN, 1280).fits, 1280)).toBe(false);
    expect(laidOut(FILE_OPEN, 1280).widths).toEqual([20.5, 21, 20]);
    expect(laidOut(FILE_OPEN, 1366).widths).toEqual([25.875, 21, 20]);
    // 1440 px: the ideals fit; the Preview takes what is left.
    expect(laidOut(FILE_OPEN, 1440).widths).toEqual([30, 21, 20.5]);
  });

  it('then out of the Preview, then Files, each down to its floor', () => {
    const fits = [groupFit(FILE_OPEN.slice(0, 3)), FILES, PREVIEW];
    // 16 + 21 + 20, two dividers: 57.5 rem; 3 less comes out of the Preview, 8 less out of Files too.
    expect(splitWidths(fits, 54.5, DIVIDER)).toEqual([16, 21, 17]);
    expect(splitWidths(fits, 49.5, DIVIDER)).toEqual([16, 19, 14]);
  });

  it('squeezed, every divider shown still moves at least 2 rem one way', () => {
    // Not 4: travel never beats keeping Files and the Preview in their own panes (PM 2026-12-11),
    // and within a few rem of the floors a divider moves less (a folder with no README or poll and
    // a file open at 1024 px: 3.5 rem). 2 rem still fails a stuck divider.
    const SQUEEZED_TRAVEL = 2;
    const cases = [
      ...SQUEEZED.map((px) => ({ panes: FILE_OPEN, px })),
      { panes: [prose('overview'), FILES, PREVIEW], px: 1024 },
    ];
    for (const { panes, px } of cases) {
      const { slots, travel } = laidOut(panes, px);
      expect(slots.length, `${panes.length} panes, ${px} px`).toBe(3);
      for (const [i, move] of travel.entries()) {
        const at = `${panes.length} panes, ${px} px, divider ${i}`;
        expect(Math.max(move.shrink, move.grow), at).toBeGreaterThanOrEqual(SQUEEZED_TRAVEL);
      }
    }
    expect(laidOut([prose('overview'), FILES, PREVIEW], 1024).travel).toEqual([
      { shrink: 0, grow: 3.5 },
      { shrink: 3.5, grow: 0 },
    ]);
  });

  it('under 40 rem of pane area, one pane at a time; from 40 rem the floors decide', () => {
    // The Overview and Files: 12 + 16 rem of floors and a divider fit at 40 rem, side by side.
    const plain = [prose('overview'), FILES];
    expect(arrangePanes(plain, ONE_PANE_UNDER_REM, DIVIDER, TRAVEL)).toEqual([[0], [1]]);
    expect(arrangePanes(plain, ONE_PANE_UNDER_REM - 0.25, DIVIDER, TRAVEL)).toEqual([[0, 1]]);
    // 600 px with the navigation hidden (37.5 rem): every pane a tab.
    expect(arrangePanes(plain, 600 / 16, DIVIDER, TRAVEL)).toEqual([[0, 1]]);
    expect(arrangePanes(FILE_OPEN, 600 / 16, DIVIDER, TRAVEL)).toEqual([[0, 1, 2, 3, 4]]);
  });

  it('below the floors (1024 px, 46 rem): Files joins the tabs, the Preview keeps its own pane', () => {
    // The reading panes at 16, Files at 16 and the Preview at 14, two dividers: 46.5 rem.
    const { slots, widths, travel } = laidOut(FILE_OPEN, 1024);
    expect(slots).toEqual([[0, 1, 2, 3], [4]]);
    expect(widths).toEqual([30, 15.75]);
    expect(travel).toEqual([{ shrink: 14, grow: 1.75 }]);
    // A folder with no file open stays squeezed there: Files keeps its pane and its ideal.
    expect(laidOut(FOLDER, 1024).slots).toEqual([[0, 1, 2], [3]]);
    expect(laidOut(FOLDER, 1024).widths).toEqual([24.75, 21]);
  });
});
