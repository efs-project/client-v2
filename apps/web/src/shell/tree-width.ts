// The folder tree's column, where the window has room for it beside the panes (shell.ts): its
// width, in pixels, as the person dragged its divider, else the default.
//
// - Default 15rem: the column the shell was laid out for (NAVIGATION_ROOM_REM counts it beside
//   the File Browser's three panes at their default widths).
// - At least 12rem: a top-level folder still shows its icon and about a dozen characters of its
//   name; narrower, every name would be an ellipsis.
// - At most 30rem, and never more than half the window's width (app.css, the split's `--max`):
//   twice the default holds a name of about 30 characters six levels deep, and the other half
//   is left for the panes, which share one pane as tabs where they no longer fit side by side.
// In rem, so the limits follow the person's text size; a saved width is clamped to them on every
// read, so one saved on a larger text size or another window still lays out.

export const TREE_DEFAULT_REM = 15;
export const TREE_MIN_REM = 12;
export const TREE_MAX_REM = 30;

/** A width in pixels clamped to the tree's limits at a root font size of `rem` pixels. */
export function clampTreeWidth(px: number, rem: number): number {
  return Math.min(Math.max(px, TREE_MIN_REM * rem), TREE_MAX_REM * rem);
}

/** The tree's width: the saved one, clamped, else the default (all in pixels). */
export function treeWidth(saved: number | undefined, rem: number): number {
  return saved === undefined ? TREE_DEFAULT_REM * rem : clampTreeWidth(saved, rem);
}
