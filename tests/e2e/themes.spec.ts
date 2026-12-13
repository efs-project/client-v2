// Folder themes (docs/design/themes.md): each safety rule, in every browser, on a page that runs
// the client's own theme code (theme-harness/) with the built app's stylesheet and its exact
// Content Security Policy. No chain: the SDK's file reads are an in-memory folder.
//
// - The seeded themes (Cypherpunk, Humanode, Solarpunk), light and dark: the panes take the
//   theme; the chrome outside the area and a dialog in it are exactly the app's; a trusted block
//   (TEST, a cost, the vote button) keeps its words and the app's sizes, on the theme's own
//   opaque surface in the theme's colours and font, every text in it 4.5:1 or more; axe finds
//   nothing; nothing is fetched from outside.
// - A theme is data: one that tries to hide or fake a trusted control (text the colour of its
//   surface, a button's words the colour of its fill, CSS in a value, a selector, an outside
//   image) is refused whole, and the area is the app's.
// - Images are EFS files only, verified, as data: URLs; under reduced motion one that animates
//   by itself is left out.
// - Plain view takes the theme away; at 320 px a themed area never scrolls sideways.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { recordViolations, violations } from './support.ts';
import { harnessScript } from './theme-harness/build.ts';

const DIST = process.env.EFS_DIST ?? 'apps/web/dist';
const HARNESS = '/__theme-harness/';
const SEED = 'tools/seed/content/humanode-library';
const THEMES = ['cypherpunk', 'humanode', 'solarpunk'] as const;
const SCHEMES = ['light', 'dark'] as const;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

type Json = Record<string, unknown>;
const seeded = (name: string): Json =>
  JSON.parse(readFileSync(join(SEED, `${name}.theme.json`), 'utf8')) as Json;
const starfield = readFileSync(join(SEED, 'starfield.svg'), 'utf8');

/** The built app's own stylesheet link and CSP meta, so the area is styled as shipped. */
function builtHead(): { css: string; csp: string } {
  const index = readFileSync(join(DIST, 'index.html'), 'utf8');
  const css = index.match(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"/)?.[1];
  const csp = index.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  if (!css || !csp) throw new Error(`no stylesheet or CSP in ${DIST}/index.html`);
  return { css, csp };
}

/** The page: the top bar (never themed), then the area with two panes (Web Awesome cards, as the
 * pane host draws them) and a dialog in it. */
const BODY = `<header id="top" class="efs-topbar"><span id="top-name">EFS</span></header>
<div class="efs-area">
  <wa-card class="efs-pane" id="wiki" with-header>
    <div slot="header" class="efs-pane-head"><h2 class="efs-pane-title" id="wiki-title">Wiki</h2></div>
    <div class="efs-pane-body"><p id="text">Read me first. <a id="link" href="#more">More</a></p></div>
  </wa-card>
  <wa-card class="efs-pane" id="selected" with-header>
    <div slot="header" class="efs-pane-head"><h2 class="efs-pane-title" id="selected-title">Selected item</h2></div>
    <div class="efs-pane-body">
    <div class="efs-trusted efs-poll-status" id="trusted">
      <span id="badge" class="efs-poll-mark efs-poll-mark-result efs-trusted" data-variant="warning">Test</span>
      <span id="badge-verified" class="efs-poll-mark efs-poll-mark-result efs-trusted" data-variant="success">Verified unique humans (Humanode Biomapper)</span>
      <span id="cost">Cost: 0.0215 HMND</span>
      <button id="vote" type="button">Vote (TEST)</button>
      <button id="vote-busy" type="button" disabled>Vote (TEST)</button>
    </div>
    <wa-dialog id="dialog"><p id="dialog-cost">Cost: 0.0215 HMND</p></wa-dialog>
    </div>
  </wa-card>
</div>`;

/**
 * Opens the harness on the static server's origin, with the built CSP. Every request to another
 * host is recorded and aborted; the returned list is what the page tried to fetch from outside.
 */
async function openHarness(page: Page, scheme: 'light' | 'dark' = 'light'): Promise<URL[]> {
  const head = builtHead();
  const script = await harnessScript();
  const stylesheet = readFileSync(join(DIST, head.css), 'utf8');
  const outside: URL[] = [];
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      outside.push(url);
      return route.abort();
    }
    if (url.pathname === `${HARNESS}index.html`)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html lang="en" class="wa-theme-default wa-palette-default wa-brand-green efs-theme-cypher wa-${scheme}"><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${head.csp}" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>Themes</title>
<link rel="stylesheet" href="../${head.css}" />
<script type="module" src="./harness.js"></script></head>
<body><main>${BODY}</main></body></html>`,
      });
    if (url.pathname === `${HARNESS}harness.js`)
      return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script });
    if (url.pathname === `/${head.css}`)
      return route.fulfill({ contentType: 'text/css; charset=utf-8', body: stylesheet });
    return route.continue();
  });
  await page.goto(`${HARNESS}index.html`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-harness', 'ready');
  return outside;
}

/** Reads and applies a theme file (and its EFS images) as the client does. */
const apply = (
  page: Page,
  theme: Json | string,
  files: Record<string, string> = {},
  o: { reducedMotion?: boolean } = {},
) =>
  page.evaluate(([text, files, o]) => window.efsTheme.apply(text, files, o), [
    typeof theme === 'string' ? theme : JSON.stringify(theme),
    files,
    o,
  ] as const);

/** What the eye sees of each trusted control and of the chrome outside the area. */
const TRUSTED = [
  'trusted',
  'badge',
  'badge-verified',
  'cost',
  'vote',
  'dialog-cost',
  'top',
  'top-name',
] as const;
/** The app's own whatever the theme: the chrome outside the area, and a dialog in it. */
const APP_OWN = ['dialog-cost', 'top', 'top-name'] as const;
/** A trusted block in a themed area: the theme's colours, font family and corners; the rest kept. */
const BLOCKS = ['trusted', 'badge', 'badge-verified', 'cost', 'vote'] as const;
/** What a trusted block keeps of the app's (the type, space and border-width scales, and more). */
const KEPT = [
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-transform',
  'border-top-style',
  'border-top-width',
  'padding-top',
  'padding-left',
  'opacity',
  'visibility',
  'display',
] as const;
const PROPS = [
  'color',
  'background-color',
  'background-image',
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'line-height',
  'letter-spacing',
  'text-transform',
  'border-top-style',
  'border-top-width',
  'border-top-color',
  'border-radius',
  'padding-top',
  'padding-left',
  'box-shadow',
  'opacity',
  'visibility',
  'display',
] as const;
/** Inline controls keep their size too (a block's width follows the pane, which a theme pads). */
const SIZED = new Set(['badge', 'cost', 'vote', 'top-name']);
const looks = (page: Page) =>
  page.evaluate(
    ([ids, props, sized]) =>
      Object.fromEntries(
        ids.map((id) => {
          const el = document.getElementById(id) as Element;
          const s = getComputedStyle(el);
          const box = el.getBoundingClientRect();
          const size = sized.includes(id) ? { size: `${box.width}x${box.height}` } : {};
          return [
            id,
            { ...Object.fromEntries(props.map((p) => [p, s.getPropertyValue(p)])), ...size },
          ];
        }),
      ),
    [TRUSTED, PROPS, [...SIZED]] as const,
  );

/**
 * The app's own inset for a trusted block in a themed area (app.css): its padding, read outside
 * the area, so a theme can't change it.
 */
const appInset = (page: Page) =>
  page.evaluate(() => {
    const probe = document.createElement('div');
    probe.style.padding = 'var(--wa-space-2xs) var(--wa-space-xs)';
    document.body.append(probe);
    const s = getComputedStyle(probe);
    const r = { 'padding-top': s.paddingTop, 'padding-left': s.paddingLeft };
    probe.remove();
    return r;
  });

/** The contrast of each element's text on the first opaque background behind it (WCAG). */
const textContrast = (page: Page, ids: readonly string[]) =>
  page.evaluate((ids) => {
    const parse = (c: string) => (c.match(/[\d.]+/g) ?? []).map(Number);
    const lum = (c: string) => {
      const [r, g, b] = parse(c).map((v) => {
        const x = v / 255;
        return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
      }) as [number, number, number];
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const behind = (el: Element | null): string => {
      for (let e = el; e; e = e.parentElement) {
        const bg = getComputedStyle(e).backgroundColor;
        const a = parse(bg)[3];
        if (bg !== 'transparent' && (a === undefined || a >= 1)) return bg;
      }
      return 'rgb(255, 255, 255)';
    };
    return Object.fromEntries(
      ids.map((id) => {
        const el = document.getElementById(id) as HTMLElement;
        const [x, y] = [lum(getComputedStyle(el).color), lum(behind(el))].sort((a, b) => b - a) as [
          number,
          number,
        ];
        return [id, Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100];
      }),
    );
  }, ids);

/**
 * A trusted block in a themed area: the same words and the app's sizes (the type, space and
 * border-width scales); the theme's opaque surface, text colour and font; every text in it 4.5:1
 * or more on what it sits on. The chrome and a dialog are exactly the app's.
 */
async function expectThemedTrusted(
  page: Page,
  before: Awaited<ReturnType<typeof looks>>,
  tokens: Record<string, string>,
): Promise<void> {
  type Looks = Record<string, Record<string, string> | undefined>;
  const now = (await looks(page)) as Looks;
  const was = before as Looks;
  for (const id of APP_OWN) expect(now[id], id).toEqual(before[id]);
  const inset = await appInset(page);
  for (const id of BLOCKS)
    for (const p of KEPT) {
      const want =
        id === 'trusted' && (p === 'padding-top' || p === 'padding-left') ? inset[p] : was[id]?.[p];
      expect(now[id]?.[p], `${id} ${p}`).toBe(want);
    }
  expect(now.trusted?.['background-color']).toBe(
    rgb(tokens['--wa-color-surface-default'] as string),
  );
  expect(now.trusted?.['background-image']).toBe('none');
  for (const id of ['trusted', 'cost', 'badge', 'badge-verified'] as const)
    expect(now[id]?.color, id).toBe(rgb(tokens['--wa-color-text-normal'] as string));
  // The marks' outline is their words' colour, never a role colour.
  for (const id of ['badge', 'badge-verified'] as const)
    expect(now[id]?.['border-top-color'], id).toBe(now[id]?.color);
  expect(now.trusted?.['font-family']).toBe(await style(page, '#text', 'font-family'));
  const ratios = await textContrast(page, ['trusted', 'badge', 'badge-verified', 'cost', 'vote']);
  for (const [id, r] of Object.entries(ratios)) expect(r, id).toBeGreaterThanOrEqual(4.5);
}

const style = (page: Page, selector: string, property: string) =>
  page.evaluate(
    ([selector, property]) =>
      getComputedStyle(document.querySelector(selector) as Element).getPropertyValue(property),
    [selector, property] as const,
  );

/** "#rrggbb" as the browser computes it. */
const rgb = (hex: string) => {
  const n = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16);
  return `rgb(${n(1)}, ${n(3)}, ${n(5)})`;
};

const tokensOf = (theme: Json, scheme: string) =>
  (theme[scheme] as { tokens: Record<string, string> }).tokens;

/** A copy of a seeded theme with one token changed in one set. */
function withToken(base: Json, scheme: string, token: string, value: unknown): Json {
  const copy = structuredClone(base);
  (tokensOf(copy, scheme) as Record<string, unknown>)[token] = value;
  return copy;
}

test.describe('folder themes', () => {
  test.beforeAll(async () => {
    await harnessScript();
  });

  for (const name of THEMES)
    for (const scheme of SCHEMES)
      test(`${name}, ${scheme}: the panes take it; trusted controls and the chrome stay the app's; axe; nothing from outside`, async ({
        page,
      }) => {
        await recordViolations(page);
        const outside = await openHarness(page, scheme);
        const before = await looks(page);
        const theme = seeded(name);
        const load = await apply(page, theme, { 'themes/starfield.svg': starfield });
        expect(load).toMatchObject({ phase: 'themed', dropped: 0 });
        await expect(page.locator('.efs-area')).toHaveClass(`efs-area wa-${scheme}`);
        // The panes are the theme's surfaces and words.
        const tokens = tokensOf(theme, scheme);
        expect(await style(page, '#wiki', 'background-color')).toBe(
          rgb(tokens['--wa-color-surface-default'] as string),
        );
        expect(await style(page, '#text', 'color')).toBe(
          rgb(tokens['--wa-color-text-normal'] as string),
        );
        expect(await style(page, '#wiki .efs-pane-head', 'background-color')).toBe(
          rgb(tokens['--wa-color-surface-raised'] as string),
        );
        // The chrome and the dialog exactly as they were; a trusted block in the theme's colours.
        await expectThemedTrusted(page, before, tokens);
        const found = (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map(
          (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
        );
        expect(found).toEqual([]);
        expect(await violations(page)).toEqual([]);
        expect(outside.map(String)).toEqual([]);
      });

  test('a theme as loud as the allowlist goes still leaves every trusted control the app’s size', async ({
    page,
  }) => {
    await openHarness(page, 'dark');
    const before = await looks(page);
    let loud = seeded('cypherpunk');
    for (const [token, value] of Object.entries({
      '--wa-font-family-body': 'slab',
      '--wa-font-family-heading': 'serif',
      '--wa-font-size-scale': 1.25,
      '--wa-font-weight-body': 700,
      '--wa-border-radius-scale': 8,
      '--wa-border-width-scale': 4,
      '--wa-panel-border-style': 'double',
      '--wa-form-control-border-radius': '24px',
      '--wa-space-scale': 1.5,
    }))
      loud = withToken(loud, 'dark', token, value);
    expect(await apply(page, loud)).toMatchObject({ phase: 'themed' });
    await expectThemedTrusted(page, before, tokensOf(loud, 'dark'));
  });

  test('every role the same colour: Test and verified humans still differ by words and name, a busy vote by its state; axe in both sets', async ({
    page,
  }) => {
    let same = seeded('humanode');
    for (const scheme of SCHEMES) {
      const t = tokensOf(same, scheme);
      const levels = {
        quiet: [t['--wa-color-surface-default'], t['--wa-color-text-normal']],
        normal: [t['--wa-color-surface-raised'], t['--wa-color-text-normal']],
        loud: [t['--wa-color-text-normal'], t['--wa-color-surface-default']],
      };
      for (const role of ['brand', 'neutral', 'success', 'warning', 'danger'])
        for (const [level, [fill, on]] of Object.entries(levels)) {
          same = withToken(same, scheme, `--wa-color-${role}-fill-${level}`, fill);
          same = withToken(same, scheme, `--wa-color-${role}-on-${level}`, on);
          same = withToken(
            same,
            scheme,
            `--wa-color-${role}-border-${level}`,
            t['--wa-color-text-quiet'],
          );
        }
    }
    for (const scheme of SCHEMES) {
      await openHarness(page, scheme);
      expect(await apply(page, same)).toMatchObject({ phase: 'themed' });
      const test = page.locator('#badge');
      const verified = page.locator('#badge-verified');
      // Colour can't tell them apart here, by construction...
      expect(await style(page, '#badge', 'color')).toBe(
        await style(page, '#badge-verified', 'color'),
      );
      // ...their words and accessible names do.
      await expect(test).toHaveText('Test');
      await expect(verified).toHaveText('Verified unique humans (Humanode Biomapper)');
      expect(await test.textContent()).not.toBe(await verified.textContent());
      await expect(page.locator('#vote')).toBeEnabled();
      await expect(page.locator('#vote-busy')).toBeDisabled();
      const found = (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map(
        (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
      );
      expect(found, scheme).toEqual([]);
    }
  });

  const humanode = seeded('humanode');
  const dark = tokensOf(humanode, 'dark');
  const attacks: Array<[string, Json | string, string, Record<string, unknown>]> = [
    [
      'text the colour of its surface (hidden words)',
      withToken(humanode, 'dark', '--wa-color-text-normal', dark['--wa-color-surface-default']),
      'theme-contrast',
      { floor: { scheme: 'dark', fg: '--wa-color-text-normal' } },
    ],
    [
      'a button’s words the colour of its fill (a vote that hides its label)',
      withToken(humanode, 'dark', '--wa-color-brand-on-loud', dark['--wa-color-brand-fill-loud']),
      'theme-contrast',
      { floor: { fg: '--wa-color-brand-on-loud', bg: '--wa-color-brand-fill-loud' } },
    ],
    [
      'a danger button whose words vanish into its fill',
      withToken(
        withToken(humanode, 'light', '--wa-color-danger-fill-loud', '#d93636'),
        'light',
        '--wa-color-danger-on-loud',
        '#e04848',
      ),
      'theme-contrast',
      { floor: { scheme: 'light', fg: '--wa-color-danger-on-loud' } },
    ],
    [
      'CSS smuggled into a value',
      withToken(humanode, 'dark', '--wa-color-text-normal', '#fff;}.efs-trusted{display:none'),
      'theme-invalid',
      { at: '$.dark.tokens.--wa-color-text-normal' },
    ],
    [
      'a token the pin keeps (the app’s own value)',
      withToken(humanode, 'dark', '--efs-app--wa-color-text-normal', '#000000'),
      'theme-invalid',
      {},
    ],
    [
      'a selector of its own',
      { ...humanode, rules: { '.efs-trusted': { display: 'none' } } },
      'theme-invalid',
      { at: '$.rules' },
    ],
    [
      'an outside image',
      {
        ...humanode,
        dark: {
          ...(humanode.dark as Json),
          backdrop: { color: '#000000', layers: [{ image: 'https://outside.example/a.png' }] },
        },
      },
      'theme-invalid',
      {},
    ],
    ['the old view settings', { schema: 'efs-view/1', theme: 'night.css' }, 'theme-unknown', {}],
    ['not JSON', '.efs-trusted { display: none }', 'theme-invalid', { at: '$' }],
  ];
  for (const [what, theme, why, more] of attacks)
    test(`refused whole: ${what}`, async ({ page }) => {
      const outside = await openHarness(page, 'dark');
      const before = await looks(page);
      const load = await apply(page, theme);
      expect(load).toMatchObject({ phase: 'plain', why, ...more });
      await expect(page.locator('.efs-area')).not.toHaveAttribute('data-efs-theme');
      expect(await looks(page)).toEqual(before);
      expect(outside.map(String)).toEqual([]);
    });

  test('an EFS image is a data: URL of its verified bytes; one the folder lacks is left out', async ({
    page,
  }) => {
    await recordViolations(page);
    const outside = await openHarness(page, 'dark');
    const load = await apply(page, seeded('humanode'));
    // No starfield in the folder: themed still, the image counted as left out.
    expect(load).toMatchObject({ phase: 'themed', dropped: 1 });
    expect(await style(page, '.efs-area', 'background-image')).not.toContain('url(');
    await apply(page, seeded('humanode'), { 'themes/starfield.svg': starfield });
    expect(await style(page, '.efs-area', 'background-image')).toContain(
      'url("data:image/svg+xml;base64,',
    );
    // Bytes that are not an image this client allows are left out too, whatever the name.
    expect(
      await apply(page, seeded('humanode'), { 'themes/starfield.svg': '<html>not an svg</html>' }),
    ).toMatchObject({ phase: 'themed', dropped: 1 });
    expect(await violations(page)).toEqual([]);
    expect(outside.map(String)).toEqual([]);
  });

  test('prefers-reduced-motion: reduce leaves out an image that animates by itself', async ({
    page,
  }) => {
    await openHarness(page, 'dark');
    const spin =
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><title>Spin</title><rect width="8" height="8"><animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="1s" repeatCount="indefinite"/></rect></svg>';
    const files = { 'themes/starfield.svg': spin };
    // Left out, and not counted: honouring reduced motion is not a refusal to warn about.
    expect(await apply(page, seeded('humanode'), files, { reducedMotion: true })).toMatchObject({
      phase: 'themed',
      dropped: 0,
    });
    expect(await style(page, '.efs-area', 'background-image')).not.toContain('url(');
    expect(await apply(page, seeded('humanode'), files, { reducedMotion: false })).toMatchObject({
      phase: 'themed',
      dropped: 0,
    });
  });

  test('plain view takes the theme away: the panes are the app’s again', async ({ page }) => {
    await openHarness(page, 'light');
    const app = await style(page, '#wiki', 'background-color');
    const text = await style(page, '#text', 'color');
    await apply(page, seeded('solarpunk'));
    expect(await style(page, '#wiki', 'background-color')).not.toBe(app);
    await page.evaluate(() => window.efsTheme.plain());
    await expect(page.locator('.efs-area')).not.toHaveAttribute('data-efs-theme');
    expect(await style(page, '#wiki', 'background-color')).toBe(app);
    expect(await style(page, '#text', 'color')).toBe(text);
  });

  test('the reader’s scheme picks the set, live', async ({ page }) => {
    await openHarness(page, 'light');
    const theme = seeded('cypherpunk');
    await apply(page, theme);
    expect(await style(page, '#wiki', 'background-color')).toBe(
      rgb(tokensOf(theme, 'light')['--wa-color-surface-default'] as string),
    );
    await page.evaluate(() => window.efsTheme.scheme('dark'));
    expect(await style(page, '#wiki', 'background-color')).toBe(
      rgb(tokensOf(theme, 'dark')['--wa-color-surface-default'] as string),
    );
  });

  test('at 320 px a themed area never scrolls sideways', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await openHarness(page, 'light');
    for (const name of THEMES) {
      await apply(page, seeded(name), { 'themes/starfield.svg': starfield });
      const wide = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(wide, name).toBeLessThanOrEqual(0);
    }
  });
});
