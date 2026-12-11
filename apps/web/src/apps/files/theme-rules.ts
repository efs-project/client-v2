// What a folder theme may say, one declaration at a time: pure, no DOM (theme.ts walks the
// browser's own parse of the CSS and asks these). The values are the CSSOM's serializations, so
// escapes are already resolved in known properties; a backslash left in a value means an escape
// the browser kept (custom properties, var() values), and is refused.
//
// The rules (PM, 2026-12-08, James's ruling ca138c3):
// - Offline: url() only for an EFS path, in an image property, rewritten by the caller to a data:
//   URL of verified image bytes. Functions are an allowlist (colours, gradients, maths, transforms,
//   filters, shapes, grid tracks): image-set(), cross-fade(), element(), paint(), src(), image(),
//   attr(), expression(), -webkit-named-image() and any function this list doesn't name are
//   refused, as are behavior, -moz-binding, and cursor/filter with url().
// - No fake text: `content` only "" / none / normal; no strings in the other properties that
//   paint text (quotes, text-overflow, hyphenate-character, text-emphasis); list markers only as
//   shapes (none, disc, circle, square, disclosure-*), never numbers or letters; counters only
//   `none` (a counter set to 9213 draws "MPA." in upper-alpha).
// - Confined: nothing that leaves the folder's box (view transitions, anchors) or registers
//   anything page-wide (theme.ts drops @property, @font-face and the like as rules).

export type Verdict =
  | { readonly kind: 'keep' }
  | { readonly kind: 'drop'; readonly why: string }
  /** Keep once each url() (in order) is rewritten to a verified image's data: URL. */
  | { readonly kind: 'rewrite'; readonly urls: readonly string[] };

const KEEP: Verdict = { kind: 'keep' };
const drop = (why: string): Verdict => ({ kind: 'drop', why });

/** Properties that may hold an EFS image url() (longhands, as the CSSOM lists them). */
const URL_PROPERTIES: ReadonlySet<string> = new Set([
  'background-image',
  'list-style-image',
  'border-image-source',
  'mask-image',
  '-webkit-mask-image',
  'mask-border-source',
  '-webkit-mask-box-image-source',
]);

/** Never allowed, whatever the value. */
const BANNED_PROPERTIES: ReadonlySet<string> = new Set([
  'behavior',
  '-moz-binding',
  'view-transition-name',
  'view-transition-class',
  'anchor-name',
  'anchor-scope',
  'position-anchor',
  'position-area',
  'position-try',
  'position-try-fallbacks',
  'position-try-order',
  'position-visibility',
]);

/** Properties whose values can paint text: no strings, no var() (a string could come through it). */
const TEXT_PROPERTIES: ReadonlySet<string> = new Set([
  'quotes',
  'text-overflow',
  'hyphenate-character',
  '-webkit-hyphenate-character',
  'text-emphasis-style',
  '-webkit-text-emphasis-style',
]);

/** List markers that are shapes: no counter style can spell a word or a number. */
const MARKER_SHAPES = /^(none|disc|circle|square|disclosure-open|disclosure-closed)$/i;

/**
 * The functions a theme's values may use (url() is then checked on its own). Everything else is
 * refused, so a function a browser adds later (or a vendor's, like -webkit-named-image) can't load
 * or paint anything.
 */
const ALLOWED_FUNCTIONS: ReadonlySet<string> = new Set([
  'url',
  'var',
  // Colours.
  'rgb',
  'rgba',
  'hsl',
  'hsla',
  'hwb',
  'lab',
  'lch',
  'oklab',
  'oklch',
  'color',
  'color-mix',
  'light-dark',
  // Gradients.
  'linear-gradient',
  'radial-gradient',
  'conic-gradient',
  'repeating-linear-gradient',
  'repeating-radial-gradient',
  'repeating-conic-gradient',
  // Maths.
  'calc',
  'min',
  'max',
  'clamp',
  'round',
  'mod',
  'rem',
  'abs',
  'sign',
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'atan2',
  'pow',
  'sqrt',
  'hypot',
  'log',
  'exp',
  // Transforms.
  'translate',
  'translatex',
  'translatey',
  'translatez',
  'translate3d',
  'rotate',
  'rotatex',
  'rotatey',
  'rotatez',
  'rotate3d',
  'scale',
  'scalex',
  'scaley',
  'scalez',
  'scale3d',
  'skew',
  'skewx',
  'skewy',
  'matrix',
  'matrix3d',
  'perspective',
  // Filters (no url()).
  'blur',
  'brightness',
  'contrast',
  'drop-shadow',
  'grayscale',
  'hue-rotate',
  'invert',
  'opacity',
  'saturate',
  'sepia',
  // Timing.
  'cubic-bezier',
  'steps',
  'linear',
  // Grid tracks and shapes.
  'repeat',
  'minmax',
  'fit-content',
  'inset',
  'circle',
  'ellipse',
  'polygon',
  'rect',
  'xywh',
]);
const FUNCTION_NAMES = /([-\w]+)\s*\(/g;
const URL_FUNCTION = /(^|[^\w-])url\s*\(/i;

/** A function the value uses that a theme may not, or undefined. */
export function refusedFunction(value: string): string | undefined {
  for (const m of value.matchAll(FUNCTION_NAMES)) {
    const name = (m[1] ?? '').toLowerCase();
    if (!ALLOWED_FUNCTIONS.has(name)) return name;
  }
  // A bare "(" not after a name (a function name hidden some other way): refused too.
  const opens = (value.match(/\(/g) ?? []).length;
  const named = [...value.matchAll(FUNCTION_NAMES)].length;
  return opens === named ? undefined : '(';
}

/**
 * The url() arguments of a CSSOM-serialized value: each must be `url("…")` with no quote inside
 * (the serializer quotes every url; a value with a backslash was refused before this runs).
 * Undefined when any url() isn't in that form.
 */
export function urlArguments(value: string): string[] | undefined {
  const out: string[] = [];
  const re = /url\(/gi;
  let at = 0;
  for (;;) {
    re.lastIndex = at;
    const m = re.exec(value);
    if (!m) break;
    const start = m.index + m[0].length;
    if (value[start] !== '"') return undefined;
    const end = value.indexOf('"', start + 1);
    if (end < 0 || value[end + 1] !== ')') return undefined;
    out.push(value.slice(start + 1, end));
    at = end + 2;
  }
  return out;
}

/** What to do with one declaration: its (lowercase) property name and serialized value. */
export function declarationVerdict(property: string, value: string): Verdict {
  const name = property.toLowerCase();
  const v = value.trim();
  // A shorthand that used var() leaves its longhands "pending substitution": an empty value here.
  // The text it would substitute can't be checked, so the declaration goes.
  if (v === '') return drop('pending');
  if (BANNED_PROPERTIES.has(name)) return drop('banned');
  if (v.includes('\\')) return drop('escape');
  if (refusedFunction(v) !== undefined) return drop('function');
  if (name.startsWith('--')) {
    // A custom property may carry anything into var(): nothing that loads, ever.
    return URL_FUNCTION.test(v) ? drop('url') : KEEP;
  }
  if (name === 'content') {
    return /^(none|normal|""|'')$/i.test(v) ? KEEP : drop('text');
  }
  if (TEXT_PROPERTIES.has(name) && (/["']/.test(v) || /var\s*\(/i.test(v))) return drop('text');
  if (name === 'list-style-type' && !MARKER_SHAPES.test(v)) return drop('text');
  if (name.startsWith('counter-') && !/^none$/i.test(v)) return drop('text');
  if (!URL_FUNCTION.test(v)) return KEEP;
  if (!URL_PROPERTIES.has(name)) return drop('url');
  if (/var\s*\(/i.test(v)) return drop('url');
  const urls = urlArguments(v);
  return urls && urls.length > 0 ? { kind: 'rewrite', urls } : drop('url');
}

/** A value with each url("…") replaced, in order, by its data: URL. */
export function rewriteUrls(value: string, dataUrls: readonly string[]): string {
  let i = 0;
  return value.replace(/url\("[^"]*"\)/gi, (whole) => {
    const next = dataUrls[i++];
    return next === undefined ? whole : `url("${next}")`;
  });
}

/** Whether every url() in a rewritten value is a data: image URL (the check after setProperty). */
export function onlyDataImages(value: string): boolean {
  const all = value.match(/url\(/gi)?.length ?? 0;
  const data = value.match(/url\("data:image\/(svg\+xml|png|webp);base64,[A-Za-z0-9+/=]*"\)/gi);
  return all > 0 && all === (data?.length ?? 0);
}

/** Under prefers-reduced-motion: reduce, animations, transitions and smooth scrolling go. */
export function motionProperty(property: string): boolean {
  const name = property.toLowerCase();
  return (
    name.startsWith('animation') || name.startsWith('transition') || name === 'scroll-behavior'
  );
}

/** The widths a theme may set: each capped at its container's, so the folder's area wraps. */
const WIDTH_PROPERTIES: ReadonlySet<string> = new Set([
  'width',
  'min-width',
  'inline-size',
  'min-inline-size',
  'flex-basis',
]);

/**
 * Whether a theme's cascade layer name is ours (`efs-…`, any part of a dotted name): such a
 * layer goes, with everything in it. A theme writing `@layer efs-folder-floor { … !important }`
 * would join the client's wrap floor (folder-view.ts) later in order and beat it, and a sublayer
 * (`efs-folder-floor.x`) would outrank its important rules too (PM 2026-12-10).
 */
export function reservedLayer(name: string): boolean {
  return name.split('.').some((part) => /^efs-/i.test(part.trim()));
}

/**
 * A kept width, capped at its container (PM 2026-12-10: the README was cut off mid-word in a
 * narrow Wiki pane; a theme's own width must never do that): `min(value, 100%)`. Undefined: not a
 * width, or nothing to cap (auto, none, 0, a CSS-wide keyword). Null: a size by content
 * (min-content, max-content, fit-content, stretch, content), which can be wider than the pane and
 * can't be capped: refused.
 */
export function cappedWidth(property: string, value: string): string | null | undefined {
  if (!WIDTH_PROPERTIES.has(property.toLowerCase())) return undefined;
  const v = value.trim();
  if (/^(auto|none|0|0px|initial|inherit|unset|revert|revert-layer)$/i.test(v)) return undefined;
  if (/(^|[^\w-])(min-content|max-content|fit-content|stretch|content)([^\w-]|$)/i.test(v))
    return null;
  return `min(${v}, 100%)`;
}
