// The File Browser's three panes side by side (the Wiki, Data and the Selected item): how far a drag may narrow each, its width by default, and
// the prose panes' cap, in rem (laid out by shell/pane-widths.ts). Pure: tested on its own.

/**
 * How far a drag may narrow each pane, in rem: never what the layout is built from (IDEAL_REM is).
 * Data, 20: a row with its name, kind and size, and the View buttons above it.
 */
export const MIN_REM = { wiki: 16, files: 20, preview: 16 } as const;

/**
 * Each pane's width by default side by side, in rem: a pane has a pane of its own only where every
 * pane on screen gets this (shell/pane-widths.ts); else the Wiki shares one with Data as tabs. Each
 * is at least 4 rem over its floor, so every divider can move. The design width is 1512 px with
 * the tree beside the panes (James, 2026-12-12): 15 rem of tree and about 25 / 27 / 26 rem, the
 * Selected item taking the rest. Data, 27, is never the narrowest: the Wiki (a README at a
 * readable measure) gives first. At 1280 px the tree goes behind its button (shell.ts) and the
 * three panes keep these widths.
 */
export const IDEAL_REM = { wiki: 25, files: 27, preview: 26 } as const;

/**
 * The prose panes' cap side by side, in rem: a 70ch line (app.css) and the pane's padding. Never
 * more than they can use (James, 2026-12-10: Files sat narrow beside empty space): where they are
 * capped, Files (or the Preview, with a file open) takes the rest.
 */
export const PROSE_MAX_REM = 42;
