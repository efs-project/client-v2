// The settled saves row's contrast in the cypher look, light and dark, computed from the CSS source
// (ui/app.css, ui/wa/efs-themes.css and Web Awesome's own variant and palette files), so an edit to
// a colour fails here, not only in an axe run that happens to catch it:
// - every text colour a row shows keeps 4.5:1 on the row's surface (WCAG 1.4.3): the message
//   (text-normal), a notice and "N more" (text-quiet, `.efs-quiet`), a link (text-link);
// - every row's state indicator (Web Awesome's accent bar and icon, `--wa-color-<variant>-fill-loud`
//   for each variant the banner uses) keeps 3:1 on it (WCAG 1.4.11);
// - the surface is opaque and is the one app.css gives every row, so nothing behind it (a pane
//   card, a folder's theme, the moving backdrop) changes these numbers.
// An axe check that samples a row while it slides in (opacity under 1) measures blended colours;
// the e2e tests wait for the row's own animation to end (a11y-writes.spec.ts) for that reason.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const WA = '../../node_modules/@awesome.me/webawesome/dist/styles';
const APP = read('./app.css').replace(/\/\*[\s\S]*?\*\//g, '');
const THEMES = read('./wa/efs-themes.css');
const VARIANTS = ['brand', 'success', 'warning', 'danger'] as const;
const DEFAULT_THEME = read(`${WA}/themes/default.css`);
const VARIANT_FILES = ['success', 'warning', 'danger'].map((v) =>
  read(`${WA}/color/variants/${v}.css`),
);
const BRAND = read(`${WA}/color/variants/brand.css`);
const PALETTE = read(`${WA}/color/palettes/default.css`);

type Rgb = readonly [number, number, number];

/** Custom properties of the innermost blocks whose selector list holds `selector`, first wins. */
function declarations(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, head = '', body = ''] of plain.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    if (selector && !head.split(',').some((part) => part.trim() === selector)) continue;
    for (const [, name = '', value = ''] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      if (!out.has(name)) out.set(name, value.trim());
    }
  }
  return out;
}

/** The cascade the page has, nearest first: the cypher scheme, Web Awesome's theme for the scheme,
    the variants (the html element is `wa-brand-green`), then the palette. */
function cascade(scheme: 'light' | 'dark'): (name: string) => string | undefined {
  const layers = [
    declarations(THEMES, `.efs-theme-cypher.wa-${scheme}`),
    declarations(DEFAULT_THEME, scheme === 'light' ? '.wa-light' : '.wa-dark'),
    ...VARIANT_FILES.map((css) => declarations(css, ':where(:root)')),
    declarations(BRAND, '.wa-brand-green'),
    declarations(PALETTE, ''),
  ];
  return (name) => layers.find((l) => l.has(name))?.get(name);
}

function resolve(scheme: 'light' | 'dark', value: string): Rgb {
  const get = cascade(scheme);
  let v = value.trim();
  for (let i = 0; i < 10; i++) {
    const ref = v.match(/^var\((--[\w-]+)\)$/)?.[1];
    if (!ref) break;
    const next = get(ref);
    if (!next) throw new Error(`${ref} is not declared (${scheme})`);
    v = next.trim();
  }
  if (v === 'white') return [255, 255, 255];
  const m = v.match(/^#([0-9a-f]{6})\b/i);
  if (!m?.[1]) throw new Error(`${value} does not resolve to an opaque #rrggbb colour: ${v}`);
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

const luminance = (c: Rgb) => {
  const f = (v: number) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
};
const contrast = (a: Rgb, b: Rgb) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
};

describe('saves row: contrast on its own surface, cypher look', () => {
  it('gives every row, "N more" and the one line the raised surface, from app.css', () => {
    const item = APP.match(/\.efs-saves wa-toast-item\s*\{[\s\S]*?background:\s*([^;]+);/)?.[1];
    expect(item?.trim()).toBe('var(--wa-color-surface-raised)');
    const more = APP.match(/\.efs-saves-more,\s*\.efs-saves-summary\s*\{\s*background:\s*([^;]+);/);
    expect(more?.[1]?.trim()).toBe('var(--wa-color-surface-raised)');
    expect(APP).toMatch(/\.efs-quiet\s*\{\s*color:\s*var\(--wa-color-text-quiet\);/);
  });

  for (const scheme of ['light', 'dark'] as const) {
    const surface = resolve(scheme, 'var(--wa-color-surface-raised)');

    it(`keeps 4.5:1 for every text colour a row shows (${scheme})`, () => {
      const ratios = ['text-normal', 'text-quiet', 'text-link'].map((t) => [
        t,
        contrast(resolve(scheme, `var(--wa-color-${t})`), surface),
      ]);
      const worst = Math.min(...ratios.map(([, r]) => r as number));
      expect(worst, JSON.stringify(Object.fromEntries(ratios))).toBeGreaterThanOrEqual(4.5);
    });

    it(`keeps 3:1 for every row's state indicator (${scheme})`, () => {
      const ratios = VARIANTS.map((v) => [
        v,
        contrast(resolve(scheme, `var(--wa-color-${v}-fill-loud)`), surface),
      ]);
      const worst = Math.min(...ratios.map(([, r]) => r as number));
      expect(worst, JSON.stringify(Object.fromEntries(ratios))).toBeGreaterThanOrEqual(3);
    });
  }
});
