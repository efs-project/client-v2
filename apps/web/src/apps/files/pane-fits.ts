// The File Browser's panes side by side: how far a drag may narrow each, its width by default, and
// the prose panes' cap, in rem (laid out by shell/pane-widths.ts). Pure: tested on its own.

/**
 * How far a drag may narrow each pane, in rem: never what the layout is built from (IDEAL_REM is).
 * Files, 16: a short name with its kind and size (it was 26, 416 px, so Files couldn't be
 * narrowed at all: PM 2026-12-10).
 */
export const MIN_REM = { overview: 12, wiki: 16, governance: 14, files: 20, preview: 16 } as const;

/**
 * Each pane's width by default side by side, in rem: a pane has a pane of its own only where every
 * pane on screen gets this (shell/pane-widths.ts); else the Overview shares one with the Wiki as
 * tabs, then Governance too. Each is at least 4 rem over its floor, so every divider can move.
 * Wiki, 30: a README, themed, at a readable measure (PM 2026-12-10: at 1512 px it was 226 px
 * wide beside three panes at their floors). Overview, 17: a summary of a couple of lines.
 * Governance, 19: a poll. Files, 21: a name of about 18 characters with its kind and size; it
 * takes what the others leave. Preview, 20: it too takes the rest. Beside the navigation: at 1440
 * px (72 rem) Overview and Wiki share a pane beside Governance and Files; at 1728 px (90 rem) all
 * four have their own. With a file open, Files and the Preview each have one wherever the reading
 * panes' shared one (16, the Wiki's floor), Files (16) and the Preview (14) fit at their floors:
 * from 1032 px, squeezed below 1440 px (PM 2026-12-11).
 */
export const IDEAL_REM = {
  overview: 17,
  wiki: 25,
  governance: 19,
  files: 27,
  preview: 26,
} as const;

/**
 * The prose panes' cap side by side, in rem: a 70ch line (app.css) and the pane's padding. Never
 * more than they can use (James, 2026-12-10: Files sat narrow beside empty space): where they are
 * capped, Files (or the Preview, with a file open) takes the rest.
 */
export const PROSE_MAX_REM = 42;
