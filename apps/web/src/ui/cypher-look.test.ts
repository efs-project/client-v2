// The cypher dark look's guarantees, computed from the CSS source itself (ui/cypher-look.css and
// ui/wa/efs-themes.css), so an edit to a colour or an opacity in either fails here:
// - legibility: every text colour keeps 4.5:1, and every state indicator 3:1 (WCAG 1.4.3, 1.4.11),
//   against the worst case behind the most see-through panel: the brightest grid line under a
//   falling glyph's head at its peak colour;
// - cheap motion: the backdrop's keyframes move only transform and opacity (composited), never a
//   background, its position or a filter (a repaint every frame, which stutters a screen share).
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const LOOK = read('./cypher-look.css');
const THEMES = read('./wa/efs-themes.css');
const PALETTE = read(
  '../../node_modules/@awesome.me/webawesome/dist/styles/color/palettes/default.css',
);

type Rgb = readonly [number, number, number];

/** Custom properties declared in the innermost blocks with `selector` in their list (any, if empty), first
 *  declaration winning (the reduced-transparency fallbacks come later in the file). */
function declarations(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [, head = '', body = ''] of plain.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    if (selector && !head.split(',').some((part) => part.trim() === selector)) continue;
    for (const [, name = '', value = ''] of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      // The first declaration is the theme's own; later ones are media-query fallbacks.
      if (!out.has(name)) out.set(name, value.trim());
    }
  }
  return out;
}

const theme = declarations(THEMES, '.efs-theme-cypher.wa-dark');
const look = declarations(LOOK, 'html.efs-theme-cypher.wa-dark');
const palette = declarations(PALETTE, '');

function hex(value: string | undefined, what: string): Rgb {
  const m = value?.match(/^#([0-9a-f]{6})\b/i);
  if (!m?.[1]) throw new Error(`${what} is not a #rrggbb colour: ${value}`);
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** A `var(--wa-…)` resolved through the theme, then the palette. */
function token(value: string | undefined, what: string): Rgb {
  const name = value?.match(/^var\((--[\w-]+)\)$/)?.[1];
  if (!name) return hex(value, what);
  return hex(theme.get(name) ?? palette.get(name), name);
}

/** `color-mix(in srgb, var(--x) N%, transparent)`: the colour and its alpha. */
function mix(name: string): { color: Rgb; alpha: number } {
  const value = look.get(name);
  const m = value?.match(/^color-mix\(in srgb,\s*(var\(--[\w-]+\))\s+([\d.]+)%,\s*transparent\)$/);
  if (!m?.[1] || !m[2]) throw new Error(`${name} is not a color-mix with transparent: ${value}`);
  return { color: token(m[1], name), alpha: Number(m[2]) / 100 };
}

const over = (top: { color: Rgb; alpha: number }, bottom: Rgb): Rgb =>
  [0, 1, 2].map((i) => top.color[i]! * top.alpha + bottom[i]! * (1 - top.alpha)) as unknown as Rgb;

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

describe('cypher dark look: legibility over the moving backdrop', () => {
  // Under the panels is the body's opaque surface; on it the grid line, then a glyph's head at its
  // peak (the streak's first gradient stop is the --efs-rain colour itself).
  const page = hex(theme.get('--wa-color-surface-default'), 'surface-default');
  const brightest = over(mix('--efs-rain'), over(mix('--efs-grid-line'), page));
  const glasses = ['--efs-glass', '--efs-glass-lowered'].map((name) => ({
    name,
    ...mix(name),
  }));
  const behind = glasses.map((g) => ({ name: g.name, color: over(g, brightest) }));

  it('reads every colour it measures from the source', () => {
    expect(glasses.every((g) => g.alpha > 0 && g.alpha < 1)).toBe(true);
    expect(mix('--efs-grid-line').alpha).toBeGreaterThan(0);
    expect(mix('--efs-rain').alpha).toBeGreaterThan(0);
  });

  it('keeps 4.5:1 for every text colour on the most see-through panel', () => {
    const texts = [
      '--wa-color-text-quiet',
      '--wa-color-text-normal',
      '--wa-color-text-link',
      '--wa-color-brand-on-quiet',
    ];
    const ratios = texts.flatMap((name) =>
      behind.map((b) => [`${name} on ${b.name}`, contrast(hex(theme.get(name), name), b.color)]),
    );
    const worst = Math.min(...ratios.map(([, r]) => r as number));
    expect(worst, JSON.stringify(Object.fromEntries(ratios))).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps 3:1 for every state indicator on the most see-through panel', () => {
    const indicators: [string, Rgb][] = [
      ['form-control outline', token(theme.get('--wa-form-control-border-color'), 'form-control')],
      [
        'selected folder outline',
        hex(theme.get('--wa-color-brand-border-loud'), 'brand-border-loud'),
      ],
      ['listing icons', token(look.get('--efs-entry-icon'), '--efs-entry-icon')],
    ];
    const ratios = indicators.flatMap(([what, color]) =>
      behind.map((b) => [`${what} on ${b.name}`, contrast(color, b.color)]),
    );
    const worst = Math.min(...ratios.map(([, r]) => r as number));
    expect(worst, JSON.stringify(Object.fromEntries(ratios))).toBeGreaterThanOrEqual(3);
  });

  it("keeps 3:1 for a divider's line against its bar, at rest and hovered, focused or dragged", () => {
    // The bar is the page's opaque surface (no glass, no backdrop): its line is the affordance.
    const bar = page;
    const ratios = ['--efs-divider-line', '--efs-divider-line-active'].map((name) => [
      name,
      contrast(token(look.get(name), name), bar),
    ]);
    const [rest, active] = ratios.map(([, r]) => r as number) as [number, number];
    expect(rest, JSON.stringify(Object.fromEntries(ratios))).toBeGreaterThanOrEqual(3);
    // Brighter when it is being used than at rest, so it stays discoverable but quiet.
    expect(active).toBeGreaterThan(rest);
  });
});

describe('cypher dark look: the backdrop moves only composited properties', () => {
  const plain = LOOK.replace(/\/\*[\s\S]*?\*\//g, '');
  const keyframes = [
    ...plain.matchAll(/@keyframes\s+([\w-]+)\s*\{((?:[^{}]*\{[^{}]*\})*[^{}]*)\}/g),
  ];

  it('has keyframes, and every animation in the file uses one of them', () => {
    const names = keyframes.map(([, name]) => name);
    expect(names.length).toBeGreaterThan(0);
    for (const [, value = ''] of plain.matchAll(/(?<![\w-])animation\s*:\s*([^;]+);/g)) {
      if (value.trim() === 'none') continue;
      expect(names, value).toContain(value.trim().split(/\s+/)[0]);
    }
  });

  it('animates only transform and opacity', () => {
    for (const [, name, body = ''] of keyframes) {
      const properties = [...body.matchAll(/([\w-]+)\s*:/g)].map(([, p]) => p);
      expect(properties.length, name).toBeGreaterThan(0);
      for (const p of properties) expect(['transform', 'opacity'], `${name}: ${p}`).toContain(p);
    }
  });
});
