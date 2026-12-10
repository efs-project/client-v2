// How panes share the width side by side, as Material 3 lays out its panes: a list (the fixed
// pane) keeps a width of its own, 412 dp at large widths, and reading panes (the flexible ones)
// share what is left. In rem, so every width follows the person's text size. Pure: no DOM.

import type { PaneRole } from './apps.ts';

/** A resting view's strip: its title, written down the strip. */
export const STRIP_REM = 2.5;
/** A list's own width: Material 3's fixed pane at large and extra-large widths, 412 dp. */
export const LIST_REM = 412 / 16;

/** One pane as the layout sees it: its floor and role, in rem. */
export interface PaneFit {
  readonly min: number;
  readonly role: PaneRole;
  readonly resting: boolean;
}

/**
 * Each pane's width, in rem, across `width` rem: a resting pane is a strip, a list takes its own
 * width (LIST_REM, or its minimum if wider), and the reading panes share what is left. Where the
 * reading panes would fall under their minimums, the lists give way first, down to theirs. With no
 * reading pane, the last list takes what is left. Pure, so the rule is tested on its own.
 */
export function paneWidths(panes: readonly PaneFit[], width: number): number[] {
  const own = (p: PaneFit) =>
    p.resting ? STRIP_REM : p.role === 'list' ? Math.max(p.min, LIST_REM) : 0;
  const widths = panes.map(own);
  const reading = panes.flatMap((p, i) => (!p.resting && p.role === 'reading' ? [i] : []));
  if (reading.length === 0) {
    const last = panes.findLastIndex((p) => !p.resting);
    const used = widths.reduce((sum, w) => sum + w, 0);
    if (last >= 0)
      widths[last] = Math.max(panes[last]?.min ?? 0, (widths[last] ?? 0) + width - used);
    return widths;
  }
  const needed = reading.reduce((sum, i) => sum + (panes[i]?.min ?? 0), 0);
  let left = width - widths.reduce((sum, w) => sum + w, 0);
  // The lists give way, down to their minimums, so the reading panes keep theirs.
  for (const [i, p] of panes.entries()) {
    if (left >= needed) break;
    if (p.resting || p.role !== 'list') continue;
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
    const share = left / count;
    const w = Math.max(panes[i]?.min ?? 0, share);
    widths[i] = w;
    left -= w;
    count -= 1;
  }
  return widths;
}
