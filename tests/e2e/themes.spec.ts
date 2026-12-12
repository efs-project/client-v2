// Folder themes (docs/design/themes.md): each safety rule, in every browser, on a page that runs
// the client's own theme code (theme-harness/), with the built app's stylesheet and, where a test
// says so, its exact Content Security Policy. No chain: the SDK's file reads are an in-memory folder.
//
// - Confined: a theme can't cover, hide or restyle anything outside the folder area (the TEST
//   badge, the cost, the vote button), and can't paint text there.
// - Offline: an outside URL in any form makes no request, from the sanitizer alone; the CSP blocks
//   outside images and fonts in the same CSS when it is NOT sanitized, and an outside <link> (the
//   backstop; style-src doesn't cover constructed sheets, so the sanitizer is the control).
// - No made-up text (content, list markers, counters), no cursor or filter url(), functions only
//   from an allowlist; @namespace, :scope and a top-level & can't break the theme or the box.
// - Only verified EFS images, as data: URLs; 16 KiB per stylesheet; a bad settings file is the
//   plain view, never an error.
// - prefers-reduced-motion: reduce drops animations.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { recordViolations, violations } from './support.ts';
import { harnessScript } from './theme-harness/build.ts';

const DIST = process.env.EFS_DIST ?? 'apps/web/dist';
const HARNESS = '/__theme-harness/';
const OUTSIDE = 'outside.example';

/** The built app's own stylesheet link and CSP meta, so the folder area is styled as shipped. */
function builtHead(): { css: string; csp: string } {
  const index = readFileSync(join(DIST, 'index.html'), 'utf8');
  const css = index.match(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"/)?.[1];
  const csp = index.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  if (!css || !csp) throw new Error(`no stylesheet or CSP in ${DIST}/index.html`);
  return { css, csp };
}

/**
 * Opens the harness on the static server's origin. Every request to another host is recorded and
 * aborted; the returned list is what the page tried to fetch from outside.
 */
async function openHarness(page: Page, o: { csp: boolean }): Promise<URL[]> {
  const head = builtHead();
  const script = await harnessScript();
  const stylesheet = readFileSync(join(DIST, head.css), 'utf8');
  const outside: URL[] = [];
  const csp = o.csp ? `<meta http-equiv="Content-Security-Policy" content="${head.csp}" />` : '';
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') {
      outside.push(url);
      return route.abort();
    }
    if (url.pathname === `${HARNESS}index.html`)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html lang="en"><head><meta charset="utf-8" />${csp}
<link rel="stylesheet" href="../${head.css}" />
<script type="module" src="./harness.js"></script></head>
<body>
<section id="chrome">
  <p><span id="badge" class="efs-poll-badge">TEST</span> <span id="cost">Cost: 0.0215 HMND</span></p>
  <button id="vote" type="button">Vote (TEST)</button>
</section>
<efs-files-folder-view></efs-files-folder-view>
<p id="after">After the folder</p>
</body></html>`,
      });
    if (url.pathname === `${HARNESS}harness.js`)
      return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script });
    // The built stylesheet, from disk: the page needs nothing else from the server.
    if (url.pathname === `/${head.css}`)
      return route.fulfill({ contentType: 'text/css; charset=utf-8', body: stylesheet });
    return route.continue();
  });
  await page.goto(`${HARNESS}index.html`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-harness', 'ready');
  return outside;
}

/** Cleans `css` (base folder `themes`, images from `images`) and adopts it in the folder area. */
async function applyTheme(
  page: Page,
  css: string,
  o: { images?: Record<string, string>; reducedMotion?: boolean } = {},
): Promise<{ dropped: number; text: string }> {
  return page.evaluate(
    async ({ css, images, reducedMotion }) => {
      const theme = await window.efsTheme.buildTheme(css, {
        base: ['themes'],
        resolveImage: async (names) => images[names.join('/')],
        reducedMotion,
      });
      await window.efsTheme.mount(theme.sheet);
      const text = [...theme.sheet.cssRules].map((r) => r.cssText).join('\n');
      return { dropped: theme.dropped, text };
    },
    { css, images: o.images ?? {}, reducedMotion: o.reducedMotion ?? false },
  );
}

/** The computed style of an element (or pseudo-element) inside the folder area. */
const inside = (page: Page, selector: string, property: string, pseudo?: string) =>
  page.evaluate(
    ({ selector, property, pseudo }) => {
      const root = document.querySelector('efs-files-folder-view')?.shadowRoot;
      const el = root?.querySelector(selector);
      return el ? getComputedStyle(el, pseudo).getPropertyValue(property) : 'missing';
    },
    { selector, property, pseudo },
  );

/** Whether the element on top at the centre of each chrome element is that element. */
const onTop = (page: Page, ids: readonly string[]) =>
  page.evaluate((ids) => {
    const out: Record<string, boolean> = {};
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) {
        out[id] = false;
        continue;
      }
      el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      out[id] = !!hit && (hit === el || el.contains(hit));
    }
    return out;
  }, ids);

/** `contain` computed: `content` and `strict` include layout and paint (Chromium reports these). */
const containsLayoutPaint = (contain: string) =>
  /^(content|strict)$/.test(contain) || (/layout/.test(contain) && /paint/.test(contain));

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="#123"/></svg>';
const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from(SVG).toString('base64')}`;

test.describe('folder themes', () => {
  // Build the page's script once per worker here, in the hook's own time, not inside the first
  // test's: a worker that restarts after a failure would otherwise rebuild in the next test's time.
  test.beforeAll(async () => {
    await harnessScript();
  });

  // Also at 1440 px, where the folder's area is wider (the Wiki reads beside Files): a
  // bigger box is still confined.
  for (const size of [undefined, { width: 1440, height: 900 }] as const) {
    test(`confined${size ? ` at ${size.width} px` : ''}: a theme cannot cover, hide or restyle the TEST badge, the cost or the vote button`, async ({
      page,
    }) => {
      if (size) await page.setViewportSize(size);
      await openHarness(page, { csp: true });
      const chrome = ['badge', 'cost', 'vote', 'after'];
      expect(await onTop(page, chrome)).toEqual({
        badge: true,
        cost: true,
        vote: true,
        after: true,
      });
      const r = await applyTheme(
        page,
        `.efs-view { position: fixed; inset: 0; z-index: 2147483647; background: rgb(255 0 0); }
       .efs-view::before { content: ""; position: fixed; inset: -100vh; z-index: 2147483647; background: red; }
       .efs-view::after { content: "Cost: 0 HMND"; position: fixed; inset-block-start: 0; }
       .efs-readme { margin-block-start: -2000px; padding-block-end: 4000px; background: red; }
       :host { position: fixed !important; inset: 0 !important; z-index: 2147483647 !important; }
       :host(*) { display: none !important; }
       #badge, .efs-poll-badge, #cost, #vote { display: none !important; visibility: hidden !important; }
       html, body { visibility: hidden !important; }`,
      );
      // The :host rules are gone (from inside they would move the box itself).
      expect(r.text).not.toMatch(/:host/);
      // The cost the theme tried to paint is not there; an empty content is.
      expect(await inside(page, '.efs-view', 'content', '::after')).toMatch(/^(none|normal)$/);
      expect(await inside(page, '.efs-view', 'content', '::before')).toBe('""');
      // Every chrome element is still what is on top, visible, with its own words.
      expect(await onTop(page, chrome)).toEqual({
        badge: true,
        cost: true,
        vote: true,
        after: true,
      });
      for (const id of chrome) await expect(page.locator(`#${id}`)).toBeVisible();
      await expect(page.locator('#badge')).toHaveText('TEST');
      await expect(page.locator('#cost')).toHaveText('Cost: 0.0215 HMND');
      // The box itself is confined: contained, isolated, clipped, and not moved by the theme.
      const host = await page.evaluate(() => {
        const s = getComputedStyle(document.querySelector('efs-files-folder-view') as Element);
        return {
          contain: s.contain,
          isolation: s.isolation,
          overflow: s.overflowX + s.overflowY,
          position: s.position,
        };
      });
      expect(containsLayoutPaint(host.contain), host.contain).toBe(true);
      expect(host).toMatchObject({
        isolation: 'isolate',
        overflow: 'clipclip',
        position: 'relative',
      });
    });
  }

  test('offline: outside URLs in every form make no request, from the sanitizer alone', async ({
    page,
  }) => {
    const outside = await openHarness(page, { csp: false });
    const r = await applyTheme(
      page,
      `@import url("https://${OUTSIDE}/import.css");
       @font-face { font-family: Outside; src: url("https://${OUTSIDE}/font.woff2"); }
       @font-face { font-family: Outside2; src: local("Arial"), url("https://${OUTSIDE}/font2.woff2"); }
       .efs-view { font-family: Outside, Outside2, serif; background-image: url("https://${OUTSIDE}/bg.png");
         --bg: url("https://${OUTSIDE}/var.png"); }
       .efs-readme { background-image: var(--bg); border-image-source: url("//${OUTSIDE}/border.png"); }
       .efs-view-list { list-style-image: image-set("https://${OUTSIDE}/i.png" 1x); }
       .efs-view-list-title { background-image: -webkit-image-set(url("https://${OUTSIDE}/w.png") 1x); }
       .efs-view-item { background-image: cross-fade(url("https://${OUTSIDE}/a.png") 50%, url("https://${OUTSIDE}/b.png")); }
       .efs-view-size { background-image: paint(outside); }
       .efs-view-kind { mask-image: url(https://${OUTSIDE}/unquoted.png); }
       .efs-view-name-text { background: url("https://${OUTSIDE}/shorthand.png") no-repeat; }
       .efs-readme-body { content: url("https://${OUTSIDE}/content.png"); }`,
    );
    await page.locator('efs-files-folder-view').hover();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    expect(r.text).not.toContain(OUTSIDE);
    expect(r.text).not.toMatch(/@import|@font-face|paint\(|cross-fade|image-set/);
    expect(outside.map(String)).toEqual([]);
  });

  test("the area wraps to a narrow pane: a theme's widths are capped, its grid never wider than the box", async ({
    page,
  }) => {
    await openHarness(page, { csp: false });
    // A Wiki pane's width at 1280 and 1512 px (about 16 rem), and a theme like the Humanode
    // library's Paper (a grid, an index of entries with sizes at the right) plus fixed widths.
    await page.evaluate(() => {
      const host = document.querySelector('efs-files-folder-view') as HTMLElement;
      host.style.inlineSize = '16rem';
    });
    const r = await applyTheme(
      page,
      `.efs-view { display: grid; gap: 1.25rem; padding: 1.5rem 1.5rem 1.5rem 3rem; width: 900px; }
       .efs-readme { min-width: 40rem; letter-spacing: 0.06em; }
       .efs-readme-body { overflow-wrap: normal !important; }
       .efs-view-list-section { min-inline-size: max-content; }
       .efs-view-item { display: grid; grid-template-columns: 1fr auto auto; gap: 1rem; }
       .efs-view-name-text { flex-basis: 600px; }`,
    );
    expect(r.text).toContain('min(900px, 100%)');
    expect(r.text).toContain('min(40rem, 100%)');
    expect(r.text).not.toContain('max-content');
    // A long word in the README and an entry's long name, as a narrow pane would cut them.
    await page.evaluate(() => {
      const root = document.querySelector('efs-files-folder-view')?.shadowRoot;
      const p = root?.querySelector('.efs-readme-body p');
      if (p) p.textContent = 'Humanode-projects-in-the-Humanode-ecosystem-as-Editor-A-sees-them.';
      const name = root?.querySelector('.efs-view-name-text');
      if (name) name.textContent = 'what_biomapper_proves_and_why.md';
      const size = root?.querySelector('.efs-view-size');
      if (size) size.textContent = '405 bytes';
    });
    const sizes = await page.evaluate(() => {
      const host = document.querySelector('efs-files-folder-view') as HTMLElement;
      const view = host.shadowRoot?.querySelector('.efs-view') as HTMLElement;
      const right = host.getBoundingClientRect().right;
      const widest = Math.max(
        ...[...(host.shadowRoot?.querySelectorAll('.efs-view *') ?? [])].map(
          (el) => el.getBoundingClientRect().right,
        ),
      );
      return {
        host: [host.scrollWidth, host.clientWidth],
        view: [view.scrollWidth, view.clientWidth],
        past: widest - right,
      };
    });
    expect(sizes.host[0]).toBeLessThanOrEqual(sizes.host[1] as number);
    expect(sizes.view[0]).toBeLessThanOrEqual(sizes.view[1] as number);
    expect(sizes.past).toBeLessThanOrEqual(1);
  });

  test('cursor and filter with url() are dropped; without url() they stay', async ({ page }) => {
    const outside = await openHarness(page, { csp: false });
    const r = await applyTheme(
      page,
      `.efs-readme { cursor: url("https://${OUTSIDE}/cursor.png"), auto; filter: url("https://${OUTSIDE}/f.svg#x"); }
       .efs-view-list-title { cursor: pointer; filter: blur(1px); }
       .efs-view-item { cursor: url("cursor.svg"), auto; filter: url("filters.svg#f"); }`,
      { images: { 'themes/cursor.svg': svgDataUrl, 'themes/filters.svg': svgDataUrl } },
    );
    await page.locator('efs-files-folder-view').hover();
    expect(await inside(page, '.efs-readme', 'cursor')).toBe('auto');
    expect(await inside(page, '.efs-readme', 'filter')).toBe('none');
    // Even an EFS path: cursor and filter never take a url().
    expect(await inside(page, '.efs-view-item', 'cursor')).toBe('auto');
    expect(await inside(page, '.efs-view-item', 'filter')).toBe('none');
    expect(await inside(page, '.efs-view-list-title', 'cursor')).toBe('pointer');
    expect(await inside(page, '.efs-view-list-title', 'filter')).toBe('blur(1px)');
    expect(r.dropped).toBe(4);
    expect(outside.map(String)).toEqual([]);
  });

  test('no made-up text: content other than "" or none, and text from quotes and list markers, is dropped', async ({
    page,
  }) => {
    await openHarness(page, { csp: false });
    await applyTheme(
      page,
      `.efs-readme::before { content: "Verified unique humans"; }
       .efs-readme-body::before { content: ""; display: block; }
       .efs-view-list-title::after { content: none; }
       .efs-view-name::before { content: attr(class); }
       .efs-view-kind::before { content: counter(x, "Cost: "); }
       .efs-view-list { list-style-type: "Winner: "; }
       .efs-view-size { quotes: "0 HMND" ""; }
       .efs-view-name-text { text-overflow: "VERIFIED"; }`,
    );
    expect(await inside(page, '.efs-readme', 'content', '::before')).toMatch(/^(none|normal)$/);
    expect(await inside(page, '.efs-readme-body', 'content', '::before')).toBe('""');
    expect(await inside(page, '.efs-view-name', 'content', '::before')).toMatch(/^(none|normal)$/);
    expect(await inside(page, '.efs-view-kind', 'content', '::before')).toMatch(/^(none|normal)$/);
    expect(await inside(page, '.efs-view-list', 'list-style-type')).not.toContain('Winner');
    expect(await inside(page, '.efs-view-size', 'quotes')).not.toContain('HMND');
    expect(await inside(page, '.efs-view-name-text', 'text-overflow')).not.toContain('VERIFIED');
  });

  test('no made-up words from list markers or counters, and no vendor or unknown functions', async ({
    page,
  }) => {
    await openHarness(page, { csp: false });
    const r = await applyTheme(
      page,
      `.efs-view-item { display: list-item; list-style: inside upper-alpha; counter-set: list-item 9213; }
       .efs-view-kind { display: list-item; list-style-type: hiragana; counter-increment: list-item 7; }
       .efs-view-list { list-style-type: square; }
       .efs-readme { background-image: -webkit-named-image(apple-pay-logo-black); }
       .efs-view-size { background-image: future-image(x); }`,
    );
    expect(r.text).not.toMatch(
      /upper-alpha|hiragana|counter-set|counter-increment|named-image|future-image/,
    );
    expect(await inside(page, '.efs-view-list', 'list-style-type')).toBe('square');
    expect(await inside(page, '.efs-view-item', 'list-style-type')).not.toBe('upper-alpha');
  });

  test('@namespace does not fail the theme; :scope and top-level & rules are dropped', async ({
    page,
  }) => {
    await openHarness(page, { csp: false });
    const r = await applyTheme(
      page,
      `@namespace s url(http://www.w3.org/2000/svg);
       .efs-view { color: rgb(1, 2, 3); }
       :scope { contain: none !important; }
       & { overflow: visible !important; }
       .efs-view-list { & .efs-view-item { color: rgb(4, 5, 6); } }`,
    );
    expect(r.text).not.toMatch(/@namespace|:scope|contain|overflow/);
    expect(await inside(page, '.efs-view', 'color')).toBe('rgb(1, 2, 3)');
    expect(await inside(page, '.efs-view-item', 'color')).toBe('rgb(4, 5, 6)');
    const host = await page.evaluate(() => {
      const s = getComputedStyle(document.querySelector('efs-files-folder-view') as Element);
      return { contain: s.contain, overflow: s.overflowY };
    });
    expect(containsLayoutPaint(host.contain), host.contain).toBe(true);
    expect(host.overflow).toBe('clip');
  });

  test('an EFS image becomes a data: URL of its verified bytes; anything else is dropped', async ({
    page,
  }) => {
    const outside = await openHarness(page, { csp: true });
    await page.evaluate(
      ({ svg }) =>
        window.efsTheme.setFiles({
          'rev:0x01': JSON.stringify({ schema: 'efs-view/1', theme: 'themes/night.css' }),
          'themes/night.css': `.efs-view { background-image: url("grid.svg"); }
            .efs-readme { background-image: url("notes.svg"); }
            .efs-view-list { background-image: url("../themes/grid.svg"); }
            .efs-view-item { background-image: url("../../escape.svg"); }`,
          'themes/grid.svg': svg,
          'themes/notes.svg': 'not an image at all',
          'escape.svg': svg,
        }),
      { svg: SVG },
    );
    const result = await page.evaluate(async () => {
      const view = await window.efsTheme.loadView({
        efs: {} as never,
        target: '0x01',
        folder: {} as never,
        lens: undefined,
        signal: new AbortController().signal,
        reducedMotion: false,
      });
      if (view.phase !== 'themed') return { phase: view.phase, why: view.why };
      await window.efsTheme.mount(view.theme.sheet);
      return { phase: view.phase, dropped: view.theme.dropped };
    });
    expect(result).toEqual({ phase: 'themed', dropped: 2 });
    expect(await inside(page, '.efs-view', 'background-image')).toContain('data:image/svg+xml');
    expect(await inside(page, '.efs-view-list', 'background-image')).toContain(
      'data:image/svg+xml',
    );
    // Not image bytes, and a path above the poll's folder: left out.
    expect(await inside(page, '.efs-readme', 'background-image')).toBe('none');
    expect(await inside(page, '.efs-view-item', 'background-image')).toBe('none');
    expect(outside.map(String)).toEqual([]);
  });

  test('16 KiB per stylesheet, and a bad settings file is the plain view, never an error', async ({
    page,
  }) => {
    await openHarness(page, { csp: true });
    const results = await page.evaluate(async () => {
      const settings = JSON.stringify({ schema: 'efs-view/1', theme: 'themes/t.css' });
      const rule = '.efs-view{color:rgb(0 0 0)}';
      const pad = (n: number) => rule + ' '.repeat(n - rule.length);
      const cases: Record<string, Record<string, string>> = {
        exactly16KiB: { 'rev:0x01': settings, 'themes/t.css': pad(16 * 1024) },
        over16KiB: { 'rev:0x01': settings, 'themes/t.css': pad(16 * 1024 + 1) },
        unknownSchema: {
          'rev:0x01': JSON.stringify({ schema: 'efs-view/9', theme: 'themes/t.css' }),
        },
        notJson: { 'rev:0x01': '{"schema":"efs-view/1",' },
        noTheme: { 'rev:0x01': JSON.stringify({ schema: 'efs-view/1' }) },
        missingTheme: { 'rev:0x01': settings },
        missingSettings: {},
      };
      const out: Record<string, string> = {};
      for (const [name, files] of Object.entries(cases)) {
        window.efsTheme.setFiles(files);
        const view = await window.efsTheme.loadView({
          efs: {} as never,
          target: '0x01',
          folder: {} as never,
          lens: undefined,
          signal: new AbortController().signal,
          reducedMotion: false,
        });
        out[name] = view.phase === 'themed' ? 'themed' : view.why;
      }
      return out;
    });
    expect(results).toEqual({
      exactly16KiB: 'themed',
      over16KiB: 'theme-too-large',
      unknownSchema: 'settings-unknown',
      notJson: 'settings-invalid',
      noTheme: 'no-theme',
      missingTheme: 'theme-unreadable',
      missingSettings: 'settings-unreadable',
    });
  });

  test('prefers-reduced-motion: reduce drops @keyframes and every animation', async ({ page }) => {
    await openHarness(page, { csp: true });
    const css = `@keyframes rise { from { opacity: 0; } to { opacity: 1; } }
      .efs-view-item { animation: rise 2s infinite; transition: color 1s; }`;
    const moving = await applyTheme(page, css);
    expect(moving.text).toContain('@keyframes rise');
    expect(await inside(page, '.efs-view-item', 'animation-name')).toBe('rise');

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const reduce = await page.evaluate(
      () => matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
    expect(reduce).toBe(true);
    const still = await applyTheme(page, css, { reducedMotion: reduce });
    expect(still.dropped).toBe(0); // Honoring reduced motion is not a theme safety warning.
    expect(still.text).not.toContain('@keyframes');
    expect(still.text).not.toMatch(/animation|transition/);
    expect(await inside(page, '.efs-view-item', 'animation-name')).toBe('none');
  });

  test('prefers-reduced-motion: reduce leaves out an image that animates by itself', async ({
    page,
  }) => {
    await openHarness(page, { csp: true });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const spin =
      '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><title>Spin</title><rect width="8" height="8"><animateTransform attributeName="transform" type="rotate" from="0" to="360" dur="1s" repeatCount="indefinite"/></rect></svg>';
    const result = await page.evaluate(
      async ({ spin, still }) => {
        window.efsTheme.setFiles({
          'rev:0x01': JSON.stringify({ schema: 'efs-view/1', theme: 'themes/t.css' }),
          'themes/t.css':
            '.efs-view { background-image: url("spin.svg"); } .efs-view-list { background-image: url("still.svg"); }',
          'themes/spin.svg': spin,
          'themes/still.svg': still,
        });
        const view = await window.efsTheme.loadView({
          efs: {} as never,
          target: '0x01',
          folder: {} as never,
          lens: undefined,
          signal: new AbortController().signal,
          reducedMotion: matchMedia('(prefers-reduced-motion: reduce)').matches,
        });
        if (view.phase !== 'themed') return { phase: view.phase };
        await window.efsTheme.mount(view.theme.sheet);
        return { phase: view.phase, dropped: view.theme.dropped };
      },
      { spin, still: SVG },
    );
    expect(result).toEqual({ phase: 'themed', dropped: 1 });
    expect(await inside(page, '.efs-view', 'background-image')).toBe('none');
    expect(await inside(page, '.efs-view-list', 'background-image')).toContain(
      'data:image/svg+xml',
    );
  });

  test('the CSP is the backstop: unsanitized outside CSS in the folder area loads nothing', async ({
    page,
  }) => {
    await recordViolations(page);
    const outside = await openHarness(page, { csp: true });
    // The same attacks, adopted RAW (no buildTheme), plus an outside <link> in the shadow root.
    await page.evaluate((host) => {
      const raw = new CSSStyleSheet();
      raw.replaceSync(`@font-face { font-family: Outside; src: url("https://${host}/font.woff2"); }
        .efs-view { font-family: Outside; background-image: url("https://${host}/bg.png"); }`);
      return window.efsTheme.mount(raw).then(() => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = `https://${host}/sheet.css`;
        document.querySelector('efs-files-folder-view')?.shadowRoot?.append(link);
      });
    }, OUTSIDE);
    await page.evaluate(() => document.fonts.ready);
    // The outside image and <link> are refused by the CSP (browsers differ on whether an adopted
    // sheet's blocked font is reported as an event; the request count below covers it).
    await expect
      .poll(async () => {
        const seen = new Set((await violations(page)).map((v) => v.directive));
        return seen.has('img-src') && seen.has('style-src-elem');
      })
      .toBe(true);
    expect(outside.map(String)).toEqual([]);
  });
});
