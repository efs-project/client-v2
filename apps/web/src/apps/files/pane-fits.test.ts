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

/** The File Browser's three panes as the pane host sees them (entry.ts's descriptors). */
const WIKI: PaneFit = {
  min: MIN_REM.wiki,
  role: 'reading',
  max: PROSE_MAX_REM,
  ideal: IDEAL_REM.wiki,
};
const DATA: PaneFit = { min: MIN_REM.files, role: 'list', ideal: IDEAL_REM.files };
const SELECTED: PaneFit = { min: MIN_REM.preview, role: 'reading', ideal: IDEAL_REM.preview };
/** A folder with a Wiki and an item selected (a poll: the design case, James 2026-12-12). */
const ALL = [WIKI, DATA, SELECTED];

/** A 4px divider, at 16px to the rem. */
const DIVIDER = 4 / 16;
/** Every divider shown moves at least this far each way (shell/pane-host.ts). */
const TRAVEL = 4;
/** The tree's column (app.css `--menu-width`), shown from 93 rem (1488 px: shell.ts). */
const TREE = 15;
/** The main region at a window width in px: beside the tree where it is a column. */
const MAIN = (px: number) => px / 16 - (px >= 93 * 16 ? TREE : 0);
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

describe('the three panes by default at 1280, 1440, 1512, 1728 and 1920 px', () => {
  it('at the design width (1512 px, the tree a column): about 240 / 400 / 430 / 440 px', () => {
    const { slots, widths } = laidOut(ALL, 1512);
    expect(slots).toEqual([[0], [1], [2]]);
    // The tree 240 px; the Wiki 400, Data 432 and the Selected item 432, three dividers: 1512.
    expect(widths).toEqual([25, 27, 27]);
    expect(TREE * 16 + widths.reduce((a, b) => a + b, 0) * 16 + 2 * 4).toBe(1512);
  });

  it('Data is never the narrowest pane, wherever each has a pane of its own', () => {
    for (const px of [...WIDTHS, 1024, 900]) {
      const { slots, widths } = laidOut(ALL, px);
      if (slots.length < 3) continue;
      const [wiki = 0, data = 0, selected = 0] = widths;
      expect(data, `${px} px`).toBeGreaterThanOrEqual(Math.min(wiki, selected));
      expect(data, `${px} px: wider than the Wiki`).toBeGreaterThan(wiki);
    }
  });

  it('every width here: three panes of their own, at their ideals or more', () => {
    for (const px of WIDTHS) {
      const { slots, widths } = laidOut(ALL, px);
      expect(slots, `${px} px`).toEqual([[0], [1], [2]]);
      expect(widths[0], `${px} px: the Wiki`).toBe(IDEAL_REM.wiki);
      expect(widths[1], `${px} px: Data`).toBe(IDEAL_REM.files);
      expect(widths[2], `${px} px: the Selected item`).toBeGreaterThanOrEqual(IDEAL_REM.preview);
    }
    // 1280 px: the tree behind its button, 80 rem for the panes.
    expect(laidOut(ALL, 1280).widths).toEqual([25, 27, 27.5]);
  });

  it("the Wiki's themed box is at least 20 rem wide", () => {
    for (const px of WIDTHS) {
      const { widths } = laidOut(ALL, px);
      expect((widths[0] ?? 0) - PANE_PADDING_REM, `${px} px`).toBeGreaterThanOrEqual(20);
    }
  });

  it('every divider shown moves at least 4 rem each way, an item selected or not', () => {
    for (const panes of [ALL, [WIKI, DATA], [DATA, SELECTED]]) {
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
});

describe('narrower: the Wiki gives first', () => {
  it('1024 px: the Wiki down to its floor, Data keeps its ideal, the Selected item the rest', () => {
    expect(laidOut(ALL, 1024).widths).toEqual([16, 27, 20.5]);
  });

  it('900 px: the Wiki and the Selected item at their floors, Data the rest', () => {
    const { slots, widths } = laidOut(ALL, 900);
    expect(slots).toEqual([[0], [1], [2]]);
    expect(widths).toEqual([16, 23.75, 16]);
  });

  it('768 px: the Wiki and Data share a pane as tabs, the Selected item keeps its own', () => {
    const { slots, widths } = laidOut(ALL, 768);
    expect(slots).toEqual([[0, 1], [2]]);
    expect(widths).toEqual([27, 20.75]);
  });

  it('under 40 rem of pane area (a phone at 390 px), one pane at a time', () => {
    expect(arrangePanes(ALL, 390 / 16, DIVIDER, TRAVEL)).toEqual([[0, 1, 2]]);
    const pair = [WIKI, DATA];
    expect(arrangePanes(pair, ONE_PANE_UNDER_REM, DIVIDER, TRAVEL)).toEqual([[0], [1]]);
    expect(arrangePanes(pair, ONE_PANE_UNDER_REM - 0.25, DIVIDER, TRAVEL)).toEqual([[0, 1]]);
  });
});
