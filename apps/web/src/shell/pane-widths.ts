// How panes share the width, as Material 3 lays out its panes: a list (the fixed pane) keeps a
// width of its own, 412 dp at large widths, and reading panes (the flexible ones) share what is
// left. Where the panes can't all sit side by side at their minimums, the first ones share one
// pane as tabs, so the later ones (the app puts its list and its detail last) keep a pane of their
// own the longest; too narrow even for that, every pane is a tab. In rem, so every width follows
// the person's text size. Pure: no DOM.

import type { PaneRole } from './apps.ts';

/** A list's own width: Material 3's fixed pane at large and extra-large widths, 412 dp. */
export const LIST_REM = 412 / 16;

/** One pane (or a group of panes shown as tabs) as the layout sees it: its floor and role, in rem. */
export interface PaneFit {
  readonly min: number;
  readonly role: PaneRole;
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

/** A group's fit: the widest floor of its members; a list only when it is one list alone. */
export function groupFit(members: readonly PaneFit[]): PaneFit {
  const [only] = members;
  return {
    min: Math.max(0, ...members.map((p) => p.min)),
    role: members.length === 1 && only ? only.role : 'reading',
  };
}

/**
 * Each pane's width, in rem, across `width` rem (what the dividers leave): a list takes its own
 * width (LIST_REM, or its minimum if wider), and the reading panes share what is left. Where the
 * reading panes would fall under their minimums, the lists give way first, down to theirs. With no
 * reading pane, the last list takes what is left. Pure, so the rule is tested on its own.
 */
export function paneWidths(panes: readonly PaneFit[], width: number): number[] {
  const widths = panes.map((p) => (p.role === 'list' ? Math.max(p.min, LIST_REM) : 0));
  const reading = panes.flatMap((p, i) => (p.role === 'reading' ? [i] : []));
  if (reading.length === 0) {
    const last = panes.length - 1;
    const used = widths.reduce((sum, w) => sum + w, 0);
    if (last >= 0) {
      widths[last] = Math.max(panes[last]?.min ?? 0, (widths[last] ?? 0) + width - used);
    }
    return widths;
  }
  const needed = reading.reduce((sum, i) => sum + (panes[i]?.min ?? 0), 0);
  let left = width - widths.reduce((sum, w) => sum + w, 0);
  // The lists give way, down to their minimums, so the reading panes keep theirs.
  for (const [i, p] of panes.entries()) {
    if (left >= needed) break;
    if (p.role !== 'list') continue;
    const give = Math.min((widths[i] ?? 0) - p.min, needed - left);
    if (give <= 0) continue;
    widths[i] = (widths[i] ?? 0) - give;
    left += give;
  }
  // Equal shares, except that a pane whose minimum is more than its share gets its minimum, and
  // the others share what is left after it (the largest minimums first).
  const order = [...reading].sort((x, y) => (panes[y]?.min ?? 0) - (panes[x]?.min ?? 0));
  let count = order.length;
  for (const i of order) {
    const w = Math.max(panes[i]?.min ?? 0, left / count);
    widths[i] = w;
    left -= w;
    count -= 1;
  }
  return widths;
}
