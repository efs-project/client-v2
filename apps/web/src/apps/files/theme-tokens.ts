// The tokens a folder's theme may set (docs/design/themes.md): Web Awesome's own theming
// vocabulary, each with the one type its value must have. One list, read by both sides:
// - the applier (theme-file.ts themeCss) writes only these, from values checked by type;
// - the pin (theme-file.ts pinCss) puts the app's own value of every one of them, and of every
//   token Web Awesome's theme declares, back on `.efs-trusted` and on every dialog in the area, so
//   a vote, a cost, the gate's mark and a review look the same under any theme.
// Pure data: no DOM.

/** What a token's value must be. */
export type TokenType =
  /** An opaque colour, `#rgb` or `#rrggbb`: every surface, text and fill (the contrast floor reads them). */
  | 'color'
  /** A colour that may be see-through, `#rgba` or `#rrggbbaa`: a shadow only. */
  | 'color-alpha'
  /** One of the named system font stacks (FONT_STACKS): never a font file. */
  | 'font'
  /** A font weight, 100 to 900 in hundreds. */
  | 'weight'
  /** A unitless multiplier, within the token's own bounds (SCALE_BOUNDS). */
  | 'scale'
  /** A unitless line height, 1 to 3. */
  | 'line-height'
  /** A length in px, rem or em, 0 to 4rem (64px, 4em). */
  | 'length'
  /** A focus ring's width: as `length`, at least 2px (0.125rem), so focus stays visible. */
  | 'focus-width'
  /** A border style: solid, dashed, dotted, double or none. */
  | 'border-style'
  /** The focus ring's style: solid, dashed, dotted or double (never none). */
  | 'focus-style'
  /** A duration in ms, 0 to 1000. */
  | 'duration';

const tokens = <T extends TokenType>(type: T, ...names: string[]) =>
  names.map((name) => [name, type] as const);

const roles = ['brand', 'neutral', 'success', 'warning', 'danger'] as const;
const roleColors = roles.flatMap((role) =>
  ['fill', 'border', 'on'].flatMap((part) =>
    ['quiet', 'normal', 'loud'].map((level) => `--wa-color-${role}-${part}-${level}`),
  ),
);

/** Every token a theme may set, and its type. Anything else in a theme file is refused. */
export const THEME_TOKENS: ReadonlyMap<string, TokenType> = new Map<string, TokenType>([
  ...tokens(
    'color',
    '--wa-color-surface-default',
    '--wa-color-surface-raised',
    '--wa-color-surface-lowered',
    '--wa-color-surface-border',
    '--wa-color-text-normal',
    '--wa-color-text-quiet',
    '--wa-color-text-link',
    '--wa-color-focus',
    ...roleColors,
    '--wa-form-control-background-color',
    '--wa-form-control-border-color',
    '--wa-form-control-activated-color',
    '--wa-form-control-label-color',
    '--wa-form-control-value-color',
    '--wa-form-control-hint-color',
    '--wa-form-control-placeholder-color',
    '--wa-tooltip-background-color',
    '--wa-tooltip-border-color',
    '--wa-tooltip-content-color',
  ),
  ...tokens('color-alpha', '--wa-color-shadow'),
  ...tokens(
    'font',
    '--wa-font-family-body',
    '--wa-font-family-heading',
    '--wa-font-family-code',
    '--wa-font-family-longform',
  ),
  ...tokens(
    'weight',
    '--wa-font-weight-light',
    '--wa-font-weight-normal',
    '--wa-font-weight-semibold',
    '--wa-font-weight-bold',
    '--wa-font-weight-body',
    '--wa-font-weight-heading',
    '--wa-font-weight-code',
    '--wa-font-weight-longform',
    '--wa-font-weight-action',
    '--wa-form-control-label-font-weight',
  ),
  ...tokens(
    'scale',
    '--wa-font-size-scale',
    '--wa-space-scale',
    '--wa-border-width-scale',
    '--wa-border-radius-scale',
    '--wa-shadow-offset-x-scale',
    '--wa-shadow-offset-y-scale',
    '--wa-shadow-blur-scale',
    '--wa-shadow-spread-scale',
  ),
  ...tokens(
    'line-height',
    '--wa-line-height-condensed',
    '--wa-line-height-normal',
    '--wa-line-height-expanded',
  ),
  ...tokens(
    'length',
    '--wa-border-radius-s',
    '--wa-border-radius-m',
    '--wa-border-radius-l',
    '--wa-border-width-s',
    '--wa-border-width-m',
    '--wa-border-width-l',
    '--wa-panel-border-radius',
    '--wa-panel-border-width',
    '--wa-focus-ring-offset',
    '--wa-form-control-border-radius',
    '--wa-form-control-border-width',
    '--wa-tooltip-border-radius',
  ),
  ...tokens('focus-width', '--wa-focus-ring-width'),
  ...tokens(
    'border-style',
    '--wa-border-style',
    '--wa-panel-border-style',
    '--wa-form-control-border-style',
    '--wa-tooltip-border-style',
  ),
  ...tokens('focus-style', '--wa-focus-ring-style'),
  ...tokens('duration', '--wa-transition-slow', '--wa-transition-normal', '--wa-transition-fast'),
]);

/**
 * The colour tokens every set must give: what the contrast floor is computed from, so it is
 * computed from the theme's own values, never a mix of the theme's and the app's.
 */
export const REQUIRED_TOKENS: readonly string[] = [
  '--wa-color-surface-default',
  '--wa-color-surface-raised',
  '--wa-color-surface-lowered',
  '--wa-color-surface-border',
  '--wa-color-text-normal',
  '--wa-color-text-quiet',
  '--wa-color-text-link',
  '--wa-color-focus',
  '--wa-color-brand-fill-quiet',
  '--wa-color-brand-fill-normal',
  '--wa-color-brand-fill-loud',
  '--wa-color-brand-on-quiet',
  '--wa-color-brand-on-normal',
  '--wa-color-brand-on-loud',
  '--wa-color-neutral-fill-quiet',
  '--wa-color-neutral-on-quiet',
];

/** Each `scale` token's bounds: wide enough to be bold, narrow enough to keep the app usable. */
export const SCALE_BOUNDS: Readonly<Record<string, readonly [number, number]>> = {
  '--wa-font-size-scale': [0.875, 1.25],
  '--wa-space-scale': [0.75, 1.5],
  '--wa-border-width-scale': [0, 4],
  '--wa-border-radius-scale': [0, 8],
  '--wa-shadow-offset-x-scale': [-4, 4],
  '--wa-shadow-offset-y-scale': [-4, 4],
  '--wa-shadow-blur-scale': [0, 8],
  '--wa-shadow-spread-scale': [-4, 4],
};

/**
 * The font stacks a theme may name: system fonts only (the app loads no font, and `font-src
 * 'self'` would refuse an outside one). A theme names a stack, never a font.
 */
export const FONT_STACKS: Readonly<Record<string, string>> = {
  system: 'ui-sans-serif, system-ui, sans-serif',
  mono: 'ui-monospace, "SFMono-Regular", "Cascadia Mono", "Segoe UI Mono", Menlo, Consolas, "Liberation Mono", monospace',
  geometric:
    '"Avenir Next", Avenir, Futura, "Century Gothic", Montserrat, "Segoe UI", ui-sans-serif, system-ui, sans-serif',
  rounded:
    'ui-rounded, "SF Pro Rounded", "Hiragino Maru Gothic ProN", Quicksand, "Arial Rounded MT Bold", Nunito, ui-sans-serif, system-ui, sans-serif',
  humanist:
    'Seravek, "Gill Sans Nova", Ubuntu, Calibri, "DejaVu Sans", source-sans-pro, ui-sans-serif, sans-serif',
  serif: 'ui-serif, "Iowan Old Style", Charter, "Bitstream Charter", Georgia, serif',
  slab: 'Rockwell, "Rockwell Nova", "Roboto Slab", "DejaVu Serif", ui-serif, serif',
};

/**
 * Every token Web Awesome 3.15's default theme declares (styles/themes/default.css). A theme sets
 * only THEME_TOKENS, but the area re-derives the rest from them (it carries `wa-light` or
 * `wa-dark`), so the pin puts back all of them. `theme-tokens.test.ts` checks this list against
 * the installed stylesheet, so a Web Awesome upgrade that adds a token fails until it is here.
 */
export const WA_THEME_TOKENS: readonly string[] = `
--wa-border-radius-circle --wa-border-radius-l --wa-border-radius-m --wa-border-radius-pill
--wa-border-radius-s --wa-border-radius-scale --wa-border-radius-square --wa-border-style
--wa-border-width-l --wa-border-width-m --wa-border-width-s --wa-border-width-scale
--wa-button-transform-active --wa-button-transform-hover --wa-color-focus --wa-color-mix-active
--wa-color-mix-hover --wa-color-overlay-inline --wa-color-overlay-media --wa-color-overlay-modal
--wa-color-scheme --wa-color-shadow --wa-color-surface-border --wa-color-surface-default
--wa-color-surface-lowered --wa-color-surface-raised --wa-color-text-link --wa-color-text-normal
--wa-color-text-quiet --wa-content-spacing --wa-focus-ring-offset --wa-focus-ring-style
--wa-focus-ring-width --wa-focus-ring --wa-font-family-body --wa-font-family-code
--wa-font-family-heading --wa-font-family-longform --wa-font-size-2xl --wa-font-size-2xs
--wa-font-size-3xl --wa-font-size-3xs --wa-font-size-4xl --wa-font-size-5xl --wa-font-size-l
--wa-font-size-larger --wa-font-size-m --wa-font-size-s --wa-font-size-scale
--wa-font-size-smaller --wa-font-size-xl --wa-font-size-xs --wa-font-weight-action
--wa-font-weight-body --wa-font-weight-bold --wa-font-weight-code --wa-font-weight-heading
--wa-font-weight-light --wa-font-weight-longform --wa-font-weight-normal --wa-font-weight-semibold
--wa-form-control-activated-color --wa-form-control-background-color
--wa-form-control-border-color --wa-form-control-border-radius --wa-form-control-border-style
--wa-form-control-border-width --wa-form-control-height --wa-form-control-hint-color
--wa-form-control-hint-font-weight --wa-form-control-hint-line-height
--wa-form-control-label-color --wa-form-control-label-font-weight
--wa-form-control-label-line-height --wa-form-control-padding-block
--wa-form-control-padding-inline --wa-form-control-placeholder-color
--wa-form-control-required-content-color --wa-form-control-required-content-offset
--wa-form-control-required-content --wa-form-control-toggle-size --wa-form-control-value-color
--wa-form-control-value-font-weight --wa-form-control-value-line-height
--wa-line-height-condensed --wa-line-height-expanded --wa-line-height-normal
--wa-link-decoration-default --wa-link-decoration-hover --wa-panel-border-radius
--wa-panel-border-style --wa-panel-border-width --wa-shadow-blur-l --wa-shadow-blur-m
--wa-shadow-blur-s --wa-shadow-blur-scale --wa-shadow-l --wa-shadow-m --wa-shadow-offset-x-l
--wa-shadow-offset-x-m --wa-shadow-offset-x-s --wa-shadow-offset-x-scale --wa-shadow-offset-y-l
--wa-shadow-offset-y-m --wa-shadow-offset-y-s --wa-shadow-offset-y-scale --wa-shadow-s
--wa-shadow-spread-l --wa-shadow-spread-m --wa-shadow-spread-s --wa-shadow-spread-scale
--wa-space-2xl --wa-space-2xs --wa-space-3xl --wa-space-3xs --wa-space-4xl --wa-space-5xl
--wa-space-l --wa-space-m --wa-space-s --wa-space-scale --wa-space-xl --wa-space-xs
--wa-tooltip-arrow-size --wa-tooltip-background-color --wa-tooltip-border-color
--wa-tooltip-border-radius --wa-tooltip-border-style --wa-tooltip-border-width
--wa-tooltip-content-color --wa-tooltip-font-size --wa-tooltip-line-height
--wa-transition-easing --wa-transition-fast --wa-transition-normal --wa-transition-slow
`
  .trim()
  .split(/\s+/);

/** What the pin puts back: every token a theme sets, and every token the area re-derives. */
export const PINNED_TOKENS: readonly string[] = [
  ...new Set([...THEME_TOKENS.keys(), ...roleColors, ...WA_THEME_TOKENS]),
].sort();
