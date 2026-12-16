// The sealed PDF page (apps/web/public/pdf.html; docs/design/untrusted-previews.md, "PDF in the
// sealed viewer"), framed as the Preview frames it, inside the built app page under its own policy,
// and handed pdf.js and a PDF exactly as pdf-view.ts does. No chain: the frame and its hand-off
// only, so it runs in every browser. The Preview's own use of it is pdf-preview.spec.ts.
//
// Pinned: it draws (a canvas with dark pixels, the page count back); its origin is opaque; it
// makes no request of its own and its policy refuses one; pages are placed and drawn as they near
// the view, not all at once; a link in the PDF is never a live link; the page list scrolls by
// keyboard; no horizontal scroll at 320 px; and opened top-level, or framed without its sandbox,
// it does nothing.

import { readdirSync, readFileSync } from 'node:fs';
import { expect, type Frame, type Page, test } from '@playwright/test';
import { makePdf } from './pdf-fixture.ts';
import { booted } from './support.ts';

const DIST = process.env.EFS_DIST ?? 'apps/web/dist';
const PORT = Number(process.env.EFS_E2E_ROOT_PORT ?? 41730);
const ORIGIN = `http://127.0.0.1:${PORT}`;
/** pdf.js as the build ships it (tools/build/frame-scripts.ts): its two hashed assets. */
const asset = (re: RegExp) => {
  const name = readdirSync(`${DIST}/assets`).find((f) => re.test(f));
  if (!name) throw new Error(`no asset ${re}`);
  return `assets/${name}`;
};
const LIB = asset(/^pdf\.min-[\w-]+\.mjs$/);
const WORKER = asset(/^pdf\.worker\.min-[\w-]+\.mjs$/);
const PAGES = 30;
const PDF = makePdf(PAGES);

/**
 * In the built app's page (its own policy): frames pdf.html with `sandbox` (null: none at all) and
 * hands it pdf.js and `bytes` when it says ready, as pdf-view.ts does. Messages back are kept in
 * window.__pdfSaid.
 */
async function frame(page: Page, bytes: Uint8Array, sandbox: string | null = 'allow-scripts') {
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await page.evaluate(
    async ({ lib, worker, bytes, sandbox }) => {
      const said: unknown[] = [];
      Object.defineProperty(window, '__pdfSaid', { value: said });
      const blob = async (url: string) =>
        new Blob([await (await fetch(url)).arrayBuffer()], { type: 'text/javascript' });
      const sources = { lib: await blob(lib), worker: await blob(worker) };
      const el = document.createElement('iframe');
      el.id = 'pdf';
      if (sandbox !== null) el.setAttribute('sandbox', sandbox);
      el.title = 'PDF viewer';
      el.style.inlineSize = '100%';
      el.style.blockSize = '75dvh';
      addEventListener('message', (e) => {
        if (e.source !== el.contentWindow) return;
        said.push(e.data);
        if ((e.data as { type?: string })?.type === 'efs-pdf-ready') {
          const copy = new Uint8Array(bytes).buffer;
          el.contentWindow?.postMessage(
            { type: 'efs-pdf', ...sources, bytes: copy, label: 'PDF pages' },
            '*',
            [copy],
          );
        }
      });
      el.src = new URL('pdf.html', document.baseURI).href;
      document.body.prepend(el);
    },
    { lib: LIB, worker: WORKER, bytes: [...bytes], sandbox },
  );
}

const said = (page: Page) =>
  page.evaluate(() => (window as unknown as { __pdfSaid: { type: string }[] }).__pdfSaid);

async function pdfFrame(page: Page): Promise<Frame> {
  await expect.poll(() => page.frames().some((f) => f.url().endsWith('/pdf.html'))).toBe(true);
  return page.frames().find((f) => f.url().endsWith('/pdf.html')) as Frame;
}

/** Dark pixels on the first page's canvas (its black square, and its line of text). */
const darkPixels = (f: Frame) =>
  f.evaluate(() => {
    const canvas = document.querySelector('canvas[data-page="1"]') as HTMLCanvasElement | null;
    if (!canvas || canvas.width === 0) return 0;
    const ctx = canvas.getContext('2d');
    const data = ctx?.getImageData(0, 0, canvas.width, canvas.height).data ?? [];
    let dark = 0;
    for (let i = 0; i < data.length; i += 4) if ((data[i] ?? 255) < 64) dark += 1;
    return dark;
  });

test('it draws a PDF: the page count back, dark pixels on page one, an opaque origin, no request of its own', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (r) => {
    if (r.frame().url().endsWith('/pdf.html') && !r.url().endsWith('/pdf.html'))
      requests.push(r.url());
  });
  await frame(page, PDF);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-pages', count: PAGES });
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  expect(await f.evaluate(() => self.origin)).toBe('null');
  await expect.poll(() => darkPixels(f)).toBeGreaterThan(1000);
  expect(await f.evaluate(() => document.getElementById('pages')?.getAttribute('aria-label'))).toBe(
    'PDF pages',
  );
  // pdf.js came in as Blobs: nothing fetched from the frame (blob: aside), then or since.
  expect(requests.filter((u) => !u.startsWith('blob:'))).toEqual([]);
  expect(await said(page)).not.toContainEqual({ type: 'efs-pdf-failed' });
});

test('its own policy refuses any request, and it holds no live link from the PDF', async ({
  page,
}) => {
  const hits: string[] = [];
  await page.route(/^https:\/\/elsewhere\.example\//, (route) => {
    hits.push(route.request().url());
    return route.fulfill({ status: 200, body: 'x' });
  });
  await frame(page, PDF);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  const tried = await f.evaluate(async () => {
    const blocked: string[] = [];
    document.addEventListener('securitypolicyviolation', (e) => blocked.push(e.effectiveDirective));
    let fetched = 'refused';
    try {
      await fetch('https://elsewhere.example/fetch');
      fetched = 'fetched';
    } catch {}
    const img = new Image();
    img.src = 'https://elsewhere.example/img.png';
    await new Promise((r) => setTimeout(r, 500));
    return { fetched, blocked };
  });
  expect(tried.fetched).toBe('refused');
  expect(tried.blocked).toEqual(expect.arrayContaining(['connect-src', 'img-src']));
  // Pixels only: no link, no text layer, nothing to follow or select.
  expect(
    await f.evaluate(() => document.querySelectorAll('a, [href], span, input, iframe').length),
  ).toBe(0);
  expect(hits).toEqual([]);
});

test('pages are placed and drawn as they near the view, not all at once; the list scrolls by keyboard', async ({
  page,
}) => {
  await frame(page, PDF);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  const counts = () =>
    f.evaluate(() => ({
      placed: document.querySelectorAll('canvas').length,
      drawn: [...document.querySelectorAll('canvas')].filter((c) => c.width > 0).length,
      top: document.getElementById('pages')?.scrollTop ?? 0,
    }));
  const before = await counts();
  expect(before.placed).toBeGreaterThan(0);
  expect(before.placed).toBeLessThan(PAGES);
  expect(before.drawn).toBeLessThanOrEqual(before.placed);
  // Keyboard: the page list takes focus and scrolls by keys.
  await f.locator('#pages').focus();
  for (let i = 0; i < 40; i++) await f.locator('#pages').press('PageDown');
  await expect.poll(async () => (await counts()).top).toBeGreaterThan(before.top);
  await f.locator('#pages').press('End');
  await expect
    .poll(async () => (await counts()).placed, { timeout: 15_000 })
    .toBeGreaterThan(before.placed);
  // Far from the top now: page one is cleared again (its bitmap freed), its place kept.
  await f.locator('#pages').press('End');
  await expect
    .poll(
      () =>
        f.evaluate(
          () => (document.querySelector('canvas[data-page="1"]') as HTMLCanvasElement).width,
        ),
      {
        timeout: 15_000,
      },
    )
    .toBe(0);
});

test('no horizontal scroll at 320 px', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await frame(page, PDF);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  const wide = await f.evaluate(() => {
    const pages = document.getElementById('pages') as HTMLElement;
    return {
      list: pages.scrollWidth - pages.clientWidth,
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  });
  expect(wide).toEqual({ list: 0, doc: 0 });
});

test('bytes pdf.js cannot read: it says failed, and draws nothing', async ({ page }) => {
  await frame(page, new TextEncoder().encode('%PDF-1.4\nnot really a pdf at all\n'));
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-failed' });
  const f = await pdfFrame(page);
  expect(await f.evaluate(() => document.querySelectorAll('canvas').length)).toBe(0);
});

test('framed without its sandbox (its origin not opaque), it does nothing', async ({ page }) => {
  await frame(page, PDF, null);
  const f = await pdfFrame(page);
  await f.waitForLoadState('load');
  await page.waitForTimeout(500);
  expect(await said(page)).toEqual([]);
  expect(await f.evaluate(() => document.querySelectorAll('canvas').length)).toBe(0);
});

test('opened as a top-level page, it takes no hand-off', async ({ page }) => {
  await page.goto(`${ORIGIN}/pdf.html`);
  const text = readFileSync(`${DIST}/pdf.html`, 'utf8');
  expect(text).toContain('<main id="pages"');
  await page.evaluate(() =>
    postMessage(
      {
        type: 'efs-pdf',
        lib: new Blob(),
        worker: new Blob(),
        bytes: new ArrayBuffer(1),
        label: 'x',
      },
      '*',
    ),
  );
  await page.waitForTimeout(300);
  expect(
    await page.evaluate(() => document.getElementById('pages')?.getAttribute('aria-label')),
  ).toBeNull();
});
