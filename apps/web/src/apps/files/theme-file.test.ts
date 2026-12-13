import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  contrast,
  floorMiss,
  floorPairs,
  parseThemeFile,
  readThemeFile,
  SCHEMES,
  type ThemeFile,
  TRUSTED_DERIVED,
  themeCss,
  themeImages,
} from './theme-file.ts';
import { REQUIRED_TOKENS } from './theme-tokens.ts';

/** A set that holds the floor: dark text on light surfaces. */
const lightTokens = (): Record<string, unknown> => ({
  '--wa-color-surface-default': '#ffffff',
  '--wa-color-surface-raised': '#ffffff',
  '--wa-color-surface-lowered': '#f2f2f2',
  '--wa-color-surface-border': '#cccccc',
  '--wa-color-text-normal': '#111111',
  '--wa-color-text-quiet': '#555555',
  '--wa-color-text-link': '#0b5cad',
  '--wa-color-focus': '#0b5cad',
  '--wa-color-brand-fill-quiet': '#e8f0fb',
  '--wa-color-brand-fill-normal': '#d0e0f7',
  '--wa-color-brand-fill-loud': '#0b5cad',
  '--wa-color-brand-on-quiet': '#111111',
  '--wa-color-brand-on-normal': '#111111',
  '--wa-color-brand-on-loud': '#ffffff',
  '--wa-color-neutral-fill-quiet': '#eeeeee',
  '--wa-color-neutral-on-quiet': '#111111',
});
/** The same, inverted: light text on dark surfaces. */
const darkTokens = (): Record<string, unknown> => ({
  '--wa-color-surface-default': '#111111',
  '--wa-color-surface-raised': '#1a1a1a',
  '--wa-color-surface-lowered': '#0a0a0a',
  '--wa-color-surface-border': '#333333',
  '--wa-color-text-normal': '#f5f5f5',
  '--wa-color-text-quiet': '#bbbbbb',
  '--wa-color-text-link': '#8ec5ff',
  '--wa-color-focus': '#8ec5ff',
  '--wa-color-brand-fill-quiet': '#16263a',
  '--wa-color-brand-fill-normal': '#1f3553',
  '--wa-color-brand-fill-loud': '#8ec5ff',
  '--wa-color-brand-on-quiet': '#f5f5f5',
  '--wa-color-brand-on-normal': '#f5f5f5',
  '--wa-color-brand-on-loud': '#111111',
  '--wa-color-neutral-fill-quiet': '#222222',
  '--wa-color-neutral-on-quiet': '#f5f5f5',
});
const theme = (o: { light?: object; dark?: object; top?: object } = {}) => ({
  schema: 'efs-theme/1',
  light: { tokens: lightTokens(), backdrop: { color: '#ffffff' }, ...o.light },
  dark: { tokens: darkTokens(), backdrop: { color: '#000000' }, ...o.dark },
  ...o.top,
});
const ok = (v: unknown): ThemeFile => {
  const r = readThemeFile(v);
  if (r.status !== 'OK') throw new Error(JSON.stringify(r));
  return r.theme;
};
const invalidAt = (v: unknown) => {
  const r = readThemeFile(v);
  return r.status === 'INVALID' ? r.at : r.status;
};

describe('a theme file (efs-theme/1): data, never CSS', () => {
  it('reads a light and a dark set of tokens, each value written from its type', () => {
    const t = ok(
      theme({
        light: {
          tokens: {
            ...lightTokens(),
            '--wa-font-family-body': 'mono',
            '--wa-border-radius-scale': 0,
            '--wa-panel-border-style': 'dashed',
            '--wa-panel-border-radius': '20px',
            '--wa-font-weight-heading': 700,
            '--wa-transition-fast': 50,
            '--wa-color-shadow': '#11223344',
            '--wa-color-text-normal': '#ABC',
          },
        },
      }),
    );
    const tokens = t.light.tokens;
    expect(tokens.get('--wa-font-family-body')).toMatch(/^ui-monospace,/);
    expect(tokens.get('--wa-border-radius-scale')).toBe('0');
    expect(tokens.get('--wa-panel-border-style')).toBe('dashed');
    expect(tokens.get('--wa-panel-border-radius')).toBe('20px');
    expect(tokens.get('--wa-font-weight-heading')).toBe('700');
    expect(tokens.get('--wa-transition-fast')).toBe('50ms');
    expect(tokens.get('--wa-color-shadow')).toBe('#11223344');
    expect(tokens.get('--wa-color-text-normal')).toBe('#aabbcc');
    expect(t.dark.tokens.get('--wa-color-text-normal')).toBe('#f5f5f5');
  });

  it('refuses an unknown key anywhere, naming where', () => {
    expect(invalidAt(theme({ top: { css: 'body{}' } }))).toBe('$.css');
    expect(
      invalidAt(theme({ light: { tokens: { ...lightTokens(), '--wa-color-red-50': '#ff0000' } } })),
    ).toBe('$.light.tokens.--wa-color-red-50');
    expect(invalidAt(theme({ light: { tokens: { ...lightTokens(), color: '#ff0000' } } }))).toBe(
      '$.light.tokens.color',
    );
    expect(invalidAt(theme({ dark: { selector: '.efs-trusted' } }))).toBe('$.dark.selector');
    expect(
      invalidAt(theme({ dark: { backdrop: { color: '#000000', layers: [{ css: 'x' }] } } })),
    ).toBe('$.dark.backdrop.layers[0].css');
  });

  it('refuses a value of the wrong type: never raw CSS', () => {
    const bad = (token: string, value: unknown) =>
      invalidAt(theme({ light: { tokens: { ...lightTokens(), [token]: value } } }));
    // Colours: hex only, and opaque wherever text or a surface is (the floor reads them exactly).
    expect(bad('--wa-color-surface-default', 'red')).toMatch(/surface-default$/);
    expect(bad('--wa-color-surface-default', '#ffffff80')).toMatch(/surface-default$/);
    expect(bad('--wa-color-text-normal', 'rgb(0 0 0)')).toMatch(/text-normal$/);
    expect(bad('--wa-color-text-normal', 'var(--wa-color-surface-default)')).toMatch(/normal$/);
    expect(bad('--wa-color-text-normal', '#000;}*{display:none')).toMatch(/normal$/);
    // A font is a named system stack, never a font.
    expect(bad('--wa-font-family-body', 'Comic Sans MS')).toMatch(/body$/);
    expect(bad('--wa-font-family-body', 'url(x.woff2)')).toMatch(/body$/);
    // Lengths, scales and weights within bounds.
    expect(bad('--wa-panel-border-radius', '10vw')).toMatch(/radius$/);
    expect(bad('--wa-panel-border-radius', '900px')).toMatch(/radius$/);
    expect(bad('--wa-panel-border-radius', 'calc(1px + 1px)')).toMatch(/radius$/);
    expect(bad('--wa-font-size-scale', 0.2)).toMatch(/scale$/);
    expect(bad('--wa-space-scale', '1')).toMatch(/scale$/);
    expect(bad('--wa-font-weight-body', 450)).toMatch(/body$/);
    // Focus stays visible: never no style, never under 2px.
    expect(bad('--wa-focus-ring-style', 'none')).toMatch(/style$/);
    expect(bad('--wa-focus-ring-width', '1px')).toMatch(/width$/);
    expect(bad('--wa-focus-ring-width', '0')).toMatch(/width$/);
  });

  it('refuses a set missing a colour the floor needs', () => {
    for (const token of REQUIRED_TOKENS) {
      const tokens = lightTokens();
      delete tokens[token];
      expect(invalidAt(theme({ light: { tokens } }))).toBe(`$.light.tokens.${token}`);
    }
    expect(invalidAt({ schema: 'efs-theme/1', light: theme().light })).toBe('$.dark');
  });

  it('an unknown schema or a broken file is never a crash', () => {
    expect(readThemeFile({ schema: 'efs-theme/2' })).toEqual({ status: 'UNKNOWN_SCHEMA' });
    expect(readThemeFile({ schema: 'efs-view/1', theme: 'x.css' })).toEqual({
      status: 'UNKNOWN_SCHEMA',
    });
    expect(readThemeFile([])).toEqual({ status: 'INVALID', at: '$' });
    expect(parseThemeFile(new Uint8Array([0xff, 0xfe]))).toEqual({ status: 'INVALID', at: '$' });
    expect(parseThemeFile(new TextEncoder().encode('{nope'))).toEqual({
      status: 'INVALID',
      at: '$',
    });
    const big = new TextEncoder().encode(JSON.stringify({ ...theme(), about: 'x'.repeat(17_000) }));
    expect(parseThemeFile(big)).toEqual({ status: 'INVALID', at: '$' });
    // A leading BOM is fine.
    const bom = new Uint8Array([
      0xef,
      0xbb,
      0xbf,
      ...new TextEncoder().encode(JSON.stringify(theme())),
    ]);
    expect(parseThemeFile(bom).status).toBe('OK');
  });

  it('a backdrop is gradients and EFS images, each checked', () => {
    const t = ok(
      theme({
        dark: {
          backdrop: {
            color: '#06060a',
            layers: [
              { image: 'themes/stars.svg', size: ['24rem', '24rem'], tile: 'repeat' },
              {
                gradient: {
                  type: 'radial',
                  shape: 'circle',
                  extent: 'closest-side',
                  at: ['50%', '0%'],
                  stops: [{ color: '#f2a65a40' }, { color: '#00000000', at: '70%' }],
                },
                position: ['96%', '-6rem'],
                tile: 'no-repeat',
              },
            ],
          },
          rule: {
            width: '3px',
            gradient: {
              type: 'linear',
              angle: 90,
              stops: [{ color: '#f2a65a' }, { color: '#7b4bd6' }],
            },
          },
        },
      }),
    );
    expect(themeImages(t)).toEqual([['themes', 'stars.svg']]);
    const bad = (layer: unknown) =>
      invalidAt(theme({ dark: { backdrop: { color: '#000000', layers: [layer] } } }));
    expect(bad({ image: 'https://example.com/a.png' })).toMatch(/image$/);
    expect(bad({ image: '../a.png' })).toMatch(/image$/);
    expect(bad({ image: '/a.png' })).toMatch(/image$/);
    expect(bad({ image: 'data:image/png;base64,AAAA' })).toMatch(/image$/);
    expect(bad({ image: 'a.png', gradient: {} })).toMatch(/layers\[0\]$/);
    expect(bad({ gradient: { type: 'conic', stops: [] } })).toMatch(/type$/);
    expect(
      bad({ gradient: { type: 'linear', stops: [{ color: 'red' }, { color: '#000' }] } }),
    ).toMatch(/color$/);
    expect(bad({ gradient: { type: 'linear', stops: [{ color: '#000' }] } })).toMatch(/stops$/);
    expect(
      bad({
        gradient: { type: 'linear', stops: [{ color: '#000' }, { color: '#fff' }] },
        tile: 'fixed',
      }),
    ).toMatch(/tile$/);
    // The backdrop's own colour is opaque.
    expect(invalidAt(theme({ dark: { backdrop: { color: '#00000000' } } }))).toBe(
      '$.dark.backdrop.color',
    );
  });
});

describe('the contrast floor, computed from the theme’s own tokens', () => {
  it('computes WCAG contrast', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrast('#777777', '#ffffff')).toBeCloseTo(4.48, 2);
    expect(contrast('#ffffff', '#ffffff')).toBe(1);
  });

  it('holds for a readable theme', () => {
    expect(floorMiss(ok(theme()))).toBeUndefined();
  });

  it('refuses faint text (4.5:1) on any surface, in either set', () => {
    const faint = ok(
      theme({ dark: { tokens: { ...darkTokens(), '--wa-color-text-quiet': '#444444' } } }),
    );
    expect(floorMiss(faint)).toMatchObject({
      scheme: 'dark',
      pair: { fg: '--wa-color-text-quiet', bg: '--wa-color-surface-default', need: 4.5 },
    });
    // Text that hides itself: the surface's own colour.
    const hidden = ok(
      theme({ light: { tokens: { ...lightTokens(), '--wa-color-text-normal': '#ffffff' } } }),
    );
    expect(floorMiss(hidden)?.pair.fg).toBe('--wa-color-text-normal');
    // On a selected row's fill.
    const selected = ok(
      theme({
        light: { tokens: { ...lightTokens(), '--wa-color-brand-fill-quiet': '#555555' } },
      }),
    );
    expect(floorMiss(selected)?.pair.bg).toBe('--wa-color-brand-fill-quiet');
  });

  it("refuses a role's label under 4.5:1 on its own fill (a button that hides its words)", () => {
    const t = ok(
      theme({ light: { tokens: { ...lightTokens(), '--wa-color-brand-on-loud': '#0b5cad' } } }),
    );
    expect(floorMiss(t)?.pair).toEqual({
      fg: '--wa-color-brand-on-loud',
      bg: '--wa-color-brand-fill-loud',
      need: 4.5,
    });
    const danger = ok(
      theme({
        light: {
          tokens: {
            ...lightTokens(),
            '--wa-color-danger-fill-loud': '#ff0000',
            '--wa-color-danger-on-loud': '#ff1111',
          },
        },
      }),
    );
    expect(floorMiss(danger)?.pair.fg).toBe('--wa-color-danger-on-loud');
  });

  it("a role's label and fill are given together; a control's colour alone is checked against what it falls back to", () => {
    expect(
      invalidAt(
        theme({ light: { tokens: { ...lightTokens(), '--wa-color-danger-on-loud': '#ffffff' } } }),
      ),
    ).toBe('$.light.tokens.--wa-color-danger-fill-loud');
    expect(
      invalidAt(
        theme({
          dark: { tokens: { ...darkTokens(), '--wa-color-success-fill-quiet': '#003300' } },
        }),
      ),
    ).toBe('$.dark.tokens.--wa-color-success-on-quiet');
    // A form control's value colour, its background left to Web Awesome (the default surface).
    const faint = ok(
      theme({
        light: { tokens: { ...lightTokens(), '--wa-form-control-value-color': '#eeeeee' } },
      }),
    );
    expect(floorMiss(faint)?.pair).toEqual({
      fg: '--wa-form-control-value-color',
      bg: '--wa-color-surface-default',
      need: 4.5,
    });
    // A tooltip's background alone, its text left to Web Awesome (the default surface).
    const tip = ok(
      theme({
        light: { tokens: { ...lightTokens(), '--wa-tooltip-background-color': '#ffffff' } },
      }),
    );
    expect(floorMiss(tip)?.pair).toMatchObject({ bg: '--wa-tooltip-background-color' });
  });

  it('refuses a focus ring or a selected mark under 3:1', () => {
    const t = ok(theme({ light: { tokens: { ...lightTokens(), '--wa-color-focus': '#eeeeee' } } }));
    expect(floorMiss(t)?.pair).toMatchObject({ fg: '--wa-color-focus', need: 3 });
  });

  it("checks what a trusted block draws: a filled button's edge 3:1, a plain button's words 4.5:1", () => {
    // Given by the theme: its own neutral role.
    const edge = ok(
      theme({
        light: {
          tokens: {
            ...lightTokens(),
            '--wa-color-neutral-fill-loud': '#f4f4f4',
            '--wa-color-neutral-on-loud': '#111111',
          },
        },
      }),
    );
    expect(floorMiss(edge)?.pair).toMatchObject({
      fg: '--wa-color-neutral-fill-loud',
      bg: '--wa-color-surface-default',
      need: 3,
    });
    // A plain button's words (neutral on quiet) are checked on each surface, at 4.5:1.
    for (const bg of [
      '--wa-color-surface-default',
      '--wa-color-surface-raised',
      '--wa-color-surface-lowered',
    ])
      expect(floorPairs(ok(theme()).light.tokens)).toContainEqual({
        fg: '--wa-color-neutral-on-quiet',
        bg,
        need: 4.5,
      });
  });

  it('a neutral role the theme leaves out is derived, for a trusted block, from the colours it must give', () => {
    const pairs = floorPairs(ok(theme()).light.tokens);
    // The derivation is checked as drawn: the loud fill is the text colour, on each surface.
    expect(pairs).toContainEqual({
      fg: TRUSTED_DERIVED['--wa-color-neutral-fill-loud'],
      bg: '--wa-color-surface-raised',
      need: 3,
    });
    const { css } = themeCss(ok(theme()), 't1', new Map());
    expect(css).toContain(':where(.efs-area[data-efs-theme="t1"].wa-light .efs-trusted) {');
    expect(css).toContain('--wa-color-neutral-fill-loud: var(--wa-color-text-normal);');
    // What the set gives is never overwritten by a derivation.
    expect(css).not.toContain('--wa-color-neutral-fill-quiet: var(--wa-color-surface-lowered);');
    for (const [token, from] of Object.entries(TRUSTED_DERIVED))
      expect(REQUIRED_TOKENS, `${token} derives from ${from}`).toContain(from);
  });

  it('every seeded theme holds the floor in both sets', () => {
    for (const name of ['cypherpunk', 'humanode', 'solarpunk']) {
      const bytes = readFileSync(
        new URL(
          `../../../../../tools/seed/content/humanode-library/${name}.theme.json`,
          import.meta.url,
        ),
      );
      const r = parseThemeFile(bytes);
      expect(r.status, name).toBe('OK');
      if (r.status === 'OK') expect(floorMiss(r.theme), name).toBeUndefined();
    }
  });
});

describe('the CSS a theme becomes', () => {
  const t = ok(
    theme({
      dark: {
        backdrop: {
          color: '#06060a',
          layers: [
            { image: 'themes/stars.svg', size: ['24rem', '24rem'] },
            { image: 'themes/gone.png' },
            {
              gradient: {
                type: 'linear',
                repeating: true,
                angle: 90,
                stops: [
                  { color: '#ffffff14', at: '0px' },
                  { color: '#ffffff00', at: '1px' },
                ],
              },
            },
          ],
        },
        rule: {
          width: '3px',
          gradient: {
            type: 'linear',
            angle: 90,
            stops: [{ color: '#f2a65a' }, { color: '#7b4bd6' }],
          },
        },
      },
    }),
  );
  const images = new Map([['themes/stars.svg', 'data:image/svg+xml;base64,PHN2Zy8+']]);

  it('leaves out an image stilled for reduced motion without counting it', () => {
    const stilled = new Set(themeImages(t).map((names) => names.join('/')));
    const { css, dropped } = themeCss(t, 't1', new Map(), stilled);
    expect(dropped).toBe(0);
    expect(css).not.toContain('url(');
  });

  it('puts each set under its own scheme on the area only, and counts an image it lacks', () => {
    const { css, dropped } = themeCss(t, 't1', images);
    expect(dropped).toBe(1);
    for (const scheme of SCHEMES)
      expect(css).toContain(`.efs-area[data-efs-theme="t1"].wa-${scheme} {`);
    expect(css).toContain('--wa-color-text-normal: #f5f5f5;');
    expect(css).toContain(
      'background-image: url("data:image/svg+xml;base64,PHN2Zy8+"), repeating-linear-gradient(90deg, #ffffff14 0px, #ffffff00 1px);',
    );
    expect(css).toContain('background-size: 24rem 24rem, auto;');
    expect(css).toContain('border-image: linear-gradient(90deg, #f2a65a, #7b4bd6) 1;');
    // Every rule's selector is the area's (or the pin's :root keep): nothing else is selected.
    const selectors = [...css.matchAll(/^([^\s@}][^{]*)\{/gm)].map((m) => (m[1] as string).trim());
    for (const s of selectors) expect(s).toMatch(/^(:where\()?\.efs-area\[data-efs-theme|^:root$/);
    // No url() but the data: URL made from verified bytes.
    expect([...css.matchAll(/url\(/g)].length).toBe(1);
  });

  it('refuses an area id it did not make', () => {
    expect(() => themeCss(t, 'x"] *{', images)).toThrow();
  });
});
