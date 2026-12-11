// How panes share the width. Prose panes (a summary, a README, a poll) are capped near their
// measure: they never take more than they can use. The main pane takes the rest: the detail (a
// reading pane with no cap, the Preview) where there is one, with the list beside it at a width of
// its own, 412 dp, as Material 3's list-detail layout has it; else the list itself. Whatever is
// left after the caps goes to the main pane, never to a blank gap (James, 2026-12-10: Files was
// narrow beside a large empty space). A reading pane stands alone only where every pane then on
// screen gets its ideal width (PM 2026-12-10: at 1512 px the four panes sat at their minimums, the
// Wiki narrowest of any width and the dividers stuck); where they don't all fit at their ideals,
// the first ones share one pane as tabs. The panes the person works in (the app puts its list and
// its detail last) keep a pane of their own while every pane fits at its floor, the reading panes'
// shared one giving way first (PM 2026-12-11: at 1280 px a file open put Files behind the Wiki's
// tab); below their floors they join the tabs too, and too narrow even for that, every pane is a
// tab. In rem, so every width follows the person's text size. Pure: no DOM.

import type { PaneRole } from './apps.ts';

/** A list's own width beside a detail: Material 3's fixed pane at large widths, 412 dp. */
export const LIST_REM = 412 / 16;

/**
 * One pane (or a group of panes shown as tabs) as the layout sees it, in rem: its floor, its role
 * and its cap (`max`; none for a pane that may take whatever is left).
 */
export interface PaneFit {
  readonly min: number;
  readonly role: PaneRole;
  readonly max?: number;
  /**
   * Its width by default, in rem: what it needs to stand alone (arrangePanes), and where the
   * panes share the width it takes at least this, and no more when it is capped (the main pane
   * takes the rest). A drag still reaches its floor (`min`) and its cap (`max`). None: its floor.
   */
  readonly ideal?: number;
}

/**
 * Under this pane area, in rem, one pane at a time: every pane a tab. Two panes under 40 rem
 * leave neither readable; Material's compact class, under 600 dp, is one pane (PM 2026-12-11).
 * From here up, the floors decide (arrangePanes).
 */
export const ONE_PANE_UNDER_REM = 40;

/** Rounding slack, in rem, when a travel is compared with the travel asked for. */
const EPSILON = 1e-9;

/** The width a pane needs by default: its ideal, else its floor. */
export const idealOf = (p: PaneFit | undefined): number => p?.ideal ?? p?.min ?? 0;

/**
 * The panes' arrangement across `width` rem, where each divider between two slots takes `divider`
 * rem: groups of pane indices, in order. A group of one is a pane of its own; a larger group is
 * one pane showing its members as tabs. The reading panes are the capped ones the app puts first
 * (the File Browser's Overview, Wiki and Governance; at least the first pane); the ones after them
 * (its Files and Preview) are what the person works in. In turn (PM 2026-12-11):
 * 1. The first k share a pane (needing the widest ideal of theirs), for the smallest k up to the
 *    reading panes with every slot at its ideal and every divider free to move `travel` rem each
 *    way.
 * 2. Else the reading panes share one pane and the shortage comes out of it, down to its floor,
 *    then out of the others (paneWidths), wherever every slot fits at its floor. Ideals decide
 *    who has a pane of its own; floors are the last resort before a pane the person works in goes
 *    behind a tab.
 * 3. Else the narrow layout: the fewest first panes beyond the reading ones share a pane, at
 *    their floors.
 * One group of every pane when nothing else fits, under ONE_PANE_UNDER_REM, or before the width is
 * known (0).
 */
export function arrangePanes(
  panes: readonly PaneFit[],
  width: number,
  divider = 0,
  travel = 0,
): number[][] {
  const all = panes.map((_, i) => i);
  if (panes.length <= 1 || width < ONE_PANE_UNDER_REM) return [all];
  const grouped = (k: number) => [all.slice(0, k), ...all.slice(k).map((i) => [i])];
  const fitsOf = (k: number) => [groupFit(panes.slice(0, k)), ...panes.slice(k)];
  const total = (fits: readonly PaneFit[], of: (p: PaneFit) => number) =>
    fits.reduce((sum, p) => sum + of(p), 0) + (fits.length - 1) * divider;
  const leading = panes.findIndex((p) => p.max === undefined);
  const reading = Math.max(1, leading === -1 ? panes.length : leading);
  // 1. At their ideals, every divider free both ways.
  for (let k = 1; k <= Math.min(reading, panes.length - 1); k += 1) {
    const fits = fitsOf(k);
    if (total(fits, idealOf) > width) continue;
    const moves = dividerTravel(fits, width, divider);
    if (moves.every((m) => m.shrink >= travel - EPSILON && m.grow >= travel - EPSILON)) {
      return grouped(k);
    }
  }
  // 2. Squeezed: the reading panes as one, every slot at least its floor. Never gated on travel
  // (PM 2026-12-11: travel never beats keeping Files and the Preview in their own panes): within a
  // few rem of the floors a divider moves less than `travel` (pane-fits tests ask for 2 rem).
  if (reading < panes.length && total(fitsOf(reading), (p) => p.min) <= width) {
    return grouped(reading);
  }
  // 3. Narrow: the panes the person works in join the tabs too, the fewest that fit at floors.
  const from = reading < panes.length ? reading + 1 : 1;
  for (let k = from; k < panes.length; k += 1) {
    if (total(fitsOf(k), (p) => p.min) <= width) return grouped(k);
  }
  return [all];
}

/**
 * The first slot's width by default where `fits` sit side by side across `width` rem, as the pane
 * host nests them (the first slot, then a divider and the rest): its share of the width, no less
 * than its floor, and no more than leaves the rest theirs.
 */
export function firstWidth(fits: readonly PaneFit[], width: number, divider = 0): number {
  const [first, ...rest] = fits;
  if (!first) return 0;
  if (rest.length === 0) return width;
  const floorRest = rest.reduce((sum, f) => sum + f.min, 0) + (rest.length - 1) * divider;
  const share = paneWidths(fits, width - divider * rest.length)[0] ?? 0;
  return Math.min(Math.max(share, first.min), width - divider - floorRest);
}

/** Every slot's width by default, as the pane host nests them (firstWidth at each level). */
export function splitWidths(fits: readonly PaneFit[], width: number, divider = 0): number[] {
  const widths: number[] = [];
  let left = width;
  for (let i = 0; i < fits.length; i += 1) {
    const w = firstWidth(fits.slice(i), left, divider);
    widths.push(w);
    left -= w + divider;
  }
  return widths;
}

/**
 * How far each divider can move from where it starts, in rem: `shrink`, toward its start (the
 * slot before it down to its floor), and `grow`, away (that slot up to its cap, the slots after it
 * down to theirs). A drag moves one divider; the ones before it stay.
 */
export function dividerTravel(
  fits: readonly PaneFit[],
  width: number,
  divider = 0,
): { shrink: number; grow: number }[] {
  const widths = splitWidths(fits, width, divider);
  const moves: { shrink: number; grow: number }[] = [];
  let left = width;
  for (let i = 0; i < fits.length - 1; i += 1) {
    const fit = fits[i] as PaneFit;
    const w = widths[i] ?? 0;
    const rest = fits.slice(i + 1);
    const floorRest = rest.reduce((sum, f) => sum + f.min, 0) + (rest.length - 1) * divider;
    moves.push({
      shrink: w - fit.min,
      grow: Math.min((fit.max ?? Number.POSITIVE_INFINITY) - w, left - divider - floorRest - w),
    });
    left -= w + divider;
  }
  return moves;
}

/**
 * A group's fit: the widest floor of its members, a list only when it is one list alone, and
 * capped only when every member is (at the widest cap): a tab may show the main pane.
 */
export function groupFit(members: readonly PaneFit[]): PaneFit {
  const [only] = members;
  if (members.length === 1 && only) return only;
  const min = Math.max(0, ...members.map((p) => p.min));
  const caps = members.map((p) => p.max);
  const capped = caps.every((cap) => cap !== undefined);
  if (!capped) {
    const ideal = Math.max(...members.map(idealOf));
    return ideal > min ? { min, role: 'reading', ideal } : { min, role: 'reading' };
  }
  const max = Math.max(min, ...(caps as number[]));
  // A tab may show any member: its default is the widest of theirs (a member with none: its cap).
  const ideal = Math.max(min, ...members.map((p) => p.ideal ?? p.max ?? 0));
  return ideal < max ? { min, role: 'reading', max, ideal } : { min, role: 'reading', max };
}

/** What a capped pane takes by default where the panes share the width: its ideal, else its cap. */
const cap = (p: PaneFit | undefined): number | undefined =>
  p?.max === undefined ? undefined : (p.ideal ?? p.max);

/**
 * Each pane's width, in rem, across `width` rem (what the dividers leave). Beside a detail (a
 * reading pane with no cap), a list takes its own width (its ideal, else LIST_REM or its minimum
 * if wider); without one, the list is the main pane. The others share what is left equally, each
 * at least its ideal (its minimum where they don't all fit at their ideals) and a capped one at
 * most its ideal (else its cap); the uncapped ones take what the caps leave. Where a pane would
 * fall under its floor, the lists give way first, down to their minimums. If every pane is
 * capped, the last takes what is left anyway: no blank gap. Where the ideals don't all fit but the
 * floors do, the shortage comes out of the capped panes first (squeezed, below). Pure, so the rule
 * is tested on its own.
 */
export function paneWidths(panes: readonly PaneFit[], width: number): number[] {
  const widths = panes.map(() => 0);
  if (panes.length === 0) return widths;
  const detail = panes.some((p) => p.role !== 'list' && p.max === undefined);
  const fixed = panes.map((p) => detail && p.role === 'list');
  const ideals = panes.reduce((sum, p) => sum + idealOf(p), 0);
  const floors = panes.reduce((sum, p) => sum + p.min, 0);
  if (ideals > width && floors <= width) return squeezed(panes, width);
  // Each pane's floor here: its ideal where every pane fits at its ideal, else its minimum.
  const atIdeal = panes.reduce((sum, p) => sum + idealOf(p), 0) <= width;
  const floor = (p: PaneFit | undefined) => (atIdeal ? idealOf(p) : (p?.min ?? 0));
  for (const [i, p] of panes.entries())
    if (fixed[i]) widths[i] = p.ideal ?? Math.max(p.min, LIST_REM);
  const flexible = panes.flatMap((_, i) => (fixed[i] ? [] : [i]));
  const needed = flexible.reduce((sum, i) => sum + floor(panes[i]), 0);
  let left = width - widths.reduce((sum, w) => sum + w, 0);
  // The lists give way, down to their minimums, so the other panes keep theirs.
  for (const [i, p] of panes.entries()) {
    if (left >= needed) break;
    if (!fixed[i]) continue;
    const give = Math.min((widths[i] ?? 0) - p.min, needed - left);
    if (give <= 0) continue;
    widths[i] = (widths[i] ?? 0) - give;
    left += give;
  }
  // Equal shares, but a pane whose minimum is more than its share gets its minimum, and one whose
  // cap is less gets its cap; the others share what is left after them.
  let active = flexible;
  while (active.length > 0) {
    const share = left / active.length;
    const floored = active.filter((i) => floor(panes[i]) > share);
    const capped = floored.length
      ? []
      : active.filter((i) => Math.max(floor(panes[i]), cap(panes[i]) ?? share) < share);
    const settled = floored.length ? floored : capped;
    if (settled.length === 0) {
      for (const i of active) widths[i] = share;
      left = 0;
      break;
    }
    for (const i of settled) {
      const p = panes[i];
      const w = floored.length ? floor(p) : Math.max(floor(p), cap(p) ?? 0);
      widths[i] = w;
      left -= w;
    }
    active = active.filter((i) => !settled.includes(i));
  }
  // Every pane capped (no main pane): the last takes the rest, so nothing is left blank.
  const last = panes.length - 1;
  if (left > 0) widths[last] = (widths[last] ?? 0) + left;
  return widths;
}

/**
 * The panes' widths where their ideals don't all fit but their floors do (PM 2026-12-11): each
 * starts at its ideal and the shortage comes out of the capped (reading) panes first, then the
 * uncapped reading panes (the Preview; the last first), then the lists (Files), each down to its
 * floor.
 */
function squeezed(panes: readonly PaneFit[], width: number): number[] {
  const widths = panes.map(idealOf);
  let short = widths.reduce((sum, w) => sum + w, 0) - width;
  const indices = panes.map((_, i) => i);
  const order = [
    ...indices.filter((i) => panes[i]?.max !== undefined),
    ...indices.filter((i) => panes[i]?.max === undefined && panes[i]?.role !== 'list').reverse(),
    ...indices.filter((i) => panes[i]?.max === undefined && panes[i]?.role === 'list'),
  ];
  for (const i of order) {
    if (short <= 0) break;
    const give = Math.min((widths[i] ?? 0) - (panes[i]?.min ?? 0), short);
    if (give <= 0) continue;
    widths[i] = (widths[i] ?? 0) - give;
    short -= give;
  }
  return widths;
}
