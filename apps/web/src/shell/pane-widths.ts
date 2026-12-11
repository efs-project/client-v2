// How panes share the width. Prose panes (a summary, a README, a poll) are capped near their
// measure: they never take more than they can use. The main pane takes the rest: the detail (a
// reading pane with no cap, the Preview) where there is one, with the list beside it at a width of
// its own, 412 dp, as Material 3's list-detail layout has it; else the list itself. Whatever is
// left after the caps goes to the main pane, never to a blank gap (James, 2026-12-10: Files was
// narrow beside a large empty space). Where the panes can't all sit side by side at their
// minimums, the first ones share one pane as tabs, so the later ones (the app puts its list and
// its detail last) keep a pane of their own the longest; too narrow even for that, every pane is a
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
   * Its width by default, in rem, when it is less than its cap: where the panes share the width
   * it takes no more than this, but the person can still drag it up to its cap (`max`).
   */
  readonly ideal?: number;
}

/**
 * The panes' arrangement across `width` rem, where each divider between two slots takes `divider`
 * rem: groups of pane indices, in order. A group of one is a pane of its own; a larger group is
 * one pane showing its members as tabs. The fewest panes are grouped: the first k share a pane
 * (its floor the widest of theirs), for the smallest k that fits. One group of every pane when
 * nothing else fits (or the width isn't known yet, 0).
 */
export function arrangePanes(panes: readonly PaneFit[], width: number, divider = 0): number[][] {
  const all = panes.map((_, i) => i);
  if (panes.length <= 1 || width <= 0) return [all];
  for (let k = 1; k < panes.length; k += 1) {
    const front = panes.slice(0, k);
    const rest = panes.slice(k);
    const needed =
      Math.max(...front.map((p) => p.min)) +
      rest.reduce((sum, p) => sum + p.min, 0) +
      rest.length * divider;
    if (needed <= width) return [all.slice(0, k), ...all.slice(k).map((i) => [i])];
  }
  return [all];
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
  if (!capped) return { min, role: 'reading' };
  const max = Math.max(min, ...(caps as number[]));
  // A tab may show any member: its default is the widest of theirs (a member with none: its cap).
  const ideal = Math.max(min, ...members.map((p) => p.ideal ?? p.max ?? 0));
  return ideal < max ? { min, role: 'reading', max, ideal } : { min, role: 'reading', max };
}

/**
 * Each pane's width, in rem, across `width` rem (what the dividers leave). Beside a detail (a
 * reading pane with no cap), a list takes its own width (LIST_REM, or its minimum if wider);
 * without one, the list is the main pane. The others share what is left equally, each between its
 * minimum and its cap, and the uncapped ones take what the caps leave. Where a pane would fall
 * under its minimum, the lists give way first, down to theirs. If every pane is capped, the last
 * takes what is left anyway: no blank gap. Pure, so the rule is tested on its own.
 */
/** What a pane takes by default where the panes share the width: its ideal, else its cap. */
const cap = (p: PaneFit | undefined): number | undefined => p?.ideal ?? p?.max;

export function paneWidths(panes: readonly PaneFit[], width: number): number[] {
  const widths = panes.map(() => 0);
  if (panes.length === 0) return widths;
  const detail = panes.some((p) => p.role !== 'list' && p.max === undefined);
  const fixed = panes.map((p) => detail && p.role === 'list');
  for (const [i, p] of panes.entries()) if (fixed[i]) widths[i] = Math.max(p.min, LIST_REM);
  const flexible = panes.flatMap((_, i) => (fixed[i] ? [] : [i]));
  const needed = flexible.reduce((sum, i) => sum + (panes[i]?.min ?? 0), 0);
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
    const floored = active.filter((i) => (panes[i]?.min ?? 0) > share);
    const capped = floored.length
      ? []
      : active.filter((i) => Math.max(panes[i]?.min ?? 0, cap(panes[i]) ?? share) < share);
    const settled = floored.length ? floored : capped;
    if (settled.length === 0) {
      for (const i of active) widths[i] = share;
      left = 0;
      break;
    }
    for (const i of settled) {
      const p = panes[i];
      const w = floored.length ? (p?.min ?? 0) : Math.max(p?.min ?? 0, cap(p) ?? 0);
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
