import { describe, expect, it } from 'vitest';
import {
  arrangePanes,
  dividerTravel,
  groupFit,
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
    widths: splitWidths(fits, width, DIVIDER),
    travel: dividerTravel(fits, width, DIVIDER),
  };
}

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

  it('every divider shown moves at least 4 rem each way, a file open or not', () => {
    for (const panes of [FOLDER, FILE_OPEN]) {
      for (const px of WIDTHS) {
        const { slots, travel } = laidOut(panes, px);
        expect(travel).toHaveLength(slots.length - 1);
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

  it('with a file open, Files and the Preview keep a pane each from 1440 px', () => {
    const slots = Object.fromEntries(WIDTHS.map((px) => [px, laidOut(FILE_OPEN, px).slots]));
    expect(slots).toEqual({
      1280: [[0, 1, 2, 3], [4]],
      1440: [[0, 1, 2], [3], [4]],
      1512: [[0, 1, 2], [3], [4]],
      1728: [[0, 1, 2], [3], [4]],
      1920: [[0, 1], [2], [3], [4]],
    });
  });
});
