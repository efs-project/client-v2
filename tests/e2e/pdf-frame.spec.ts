// The sealed PDF page (apps/web/public/pdf.html; docs/design/untrusted-previews.md, "PDF in the
// sealed viewer"), framed as the Preview frames it, inside the built app page under its own policy,
// and handed pdf.js and a PDF exactly as pdf-view.ts does. No chain: the frame and its hand-off
// only, so it runs in every browser. The Preview's own use of it is pdf-preview.spec.ts.
//
// Pinned: it draws (a canvas with dark pixels, the page count back); its origin is opaque; it
// makes no request of its own and its policy refuses one; pages are placed and drawn as they near
// the view, not all at once; a link in the PDF is never a live link; the page list scrolls by
// keyboard; no horizontal scroll at 320 px; and opened top-level, or framed without its sandbox,
// it does nothing. pdf.js parses in a worker the page starts (issue 131), which ends with the frame.
// Links (issue 127): a named, focusable target with no href over each link to a page of the file
// or to an https: address, and over no other; a page link scrolls the list there, a web link only
// posts its address to the app (what the app does with it: pdf-preview.spec.ts). On a floor browser
// (what pdf.js's standard build uses above the floor taken away in the page and its worker) pdf.js's
// legacy build still draws every page and lays every link, and the page says "working" when its
// worker first answers, which the app's deadline waits for (issue 164).

import { readdirSync, readFileSync } from 'node:fs';
import { expect, type Frame, type Page, test } from '@playwright/test';
import {
  LINKED_HTTPS,
  LINKED_REFUSED,
  makeLinkedPdf,
  makePdf,
  makeSlowParsePdf,
} from './pdf-fixture.ts';
import { press } from './press.ts';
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
/** The same, each page drawing 4,000 small squares besides: a draw spans many tasks. */
const HEAVY = makePdf(PAGES, undefined, 4_000);
/** One page whose content is 40 million operators to read (pdf-fixture.ts): seconds of parsing. */
const slow = () => makeSlowParsePdf(40_000_000);

/**
 * In the built app's page (its own policy): frames pdf.html with `sandbox` (null: none at all) and
 * hands it pdf.js and `bytes` when it says ready, as pdf-view.ts does. Messages back are kept in
 * window.__pdfSaid.
 */
async function frame(
  page: Page,
  bytes: Uint8Array,
  sandbox: string | null = 'allow-scripts',
  instrument = false,
  /** Hand over the words around a page's number, as pdf-view.ts does (false: an older app). */
  words = true,
  /** Code run first in the worker: put before the worker module's own text (a test's own copy). */
  workerFirst = '',
) {
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await page.evaluate(
    async ({ lib, worker, bytes, sandbox, instrument, words, workerFirst }) => {
      const said: unknown[] = [];
      Object.defineProperty(window, '__pdfSaid', { value: said });
      const blob = async (url: string) =>
        new Blob([await (await fetch(url)).arrayBuffer()], { type: 'text/javascript' });
      // Instrumented (a test's own copy of pdf.js, never the app's): getPage for pages after the
      // first waits for globalThis.__efsGate (a promise) when one is set, and each page's
      // cleanup() is counted in globalThis.__efsCleanups, by page number.
      const instrumented = async (url: string) => {
        const text = await (await fetch(url)).text();
        const at = text.lastIndexOf(',getDocument,');
        if (at < 0) throw new Error('pdf.js export not found');
        const wrapper =
          '\nfunction __efsGetDocument(src){const task=getDocument(src);return{promise:task.promise.then(doc=>{' +
          'const get=doc.getPage.bind(doc);doc.getPage=async n=>{const g=globalThis.__efsGate;' +
          'const r=(globalThis.__efsGets??={});r[n]=(r[n]||0)+1;if(g&&n>1)await g;const p=await get(n);if(!p.__efs){p.__efs=1;' +
          'const c=p.cleanup.bind(p);p.cleanup=(...a)=>{const k=(globalThis.__efsCleanups??={});' +
          'k[n]=(k[n]||0)+1;return c(...a);};const d=p.render.bind(p);p.render=(...a)=>{' +
          'const k=(globalThis.__efsRenders??={});k[n]=(k[n]||0)+1;return d(...a);};}return p;};return doc;})};}\n';
        const code = `${text.slice(0, at)},__efsGetDocument as getDocument,${text.slice(at + 13)}${wrapper}`;
        return new Blob([code], { type: 'text/javascript' });
      };
      const sources = {
        lib: instrument ? await instrumented(lib) : await blob(lib),
        worker: workerFirst
          ? new Blob([`${workerFirst}\n${await (await fetch(worker)).text()}`], {
              type: 'text/javascript',
            })
          : await blob(worker),
      };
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
            {
              type: 'efs-pdf',
              ...sources,
              bytes: copy,
              label: 'PDF pages',
              ...(words ? { pageLabel: ['Page ', ''] } : {}),
            },
            '*',
            [copy],
          );
        }
      });
      el.src = new URL('pdf.html', document.baseURI).href;
      document.body.prepend(el);
    },
    { lib: LIB, worker: WORKER, bytes: [...bytes], sandbox, instrument, words, workerFirst },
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
  // Pixels, and no text layer: nothing to select, and no link to follow (a link's target has no
  // href, and only posts its address to the app: the links tests below).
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

/** In the frame: page `n`'s top within the scrolling list, and a scroll there. */
const scrollTo = (f: Frame, n: number | 'top') =>
  f.evaluate(async (n) => {
    const list = document.getElementById('pages') as HTMLElement;
    const canvas = document.querySelector(`canvas[data-page="${n}"]`) as HTMLElement | null;
    list.scrollTop = n === 'top' || !canvas ? 0 : canvas.offsetTop - list.offsetTop;
    // Two frames: the observer has seen the move.
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    await new Promise((r) => setTimeout(r, 50));
  }, n);

const placeAtLeast = async (f: Frame, count: number) => {
  for (let i = 0; i < 40; i++) {
    const placed = await f.evaluate(() => document.querySelectorAll('canvas').length);
    if (placed >= count) return;
    await f.evaluate(() => {
      const list = document.getElementById('pages') as HTMLElement;
      list.scrollTop = list.scrollHeight;
    });
    await f.waitForTimeout(100);
  }
  throw new Error(`fewer than ${count} pages placed`);
};

const stateOf = (f: Frame, n: number) =>
  f.evaluate(
    (n) =>
      (document.querySelector(`canvas[data-page="${n}"]`) as HTMLCanvasElement | null)?.dataset
        .state ?? 'none',
    n,
  );

test('a page that leaves and comes back while its first read is pending is drawn once, not failed', async ({
  page,
}) => {
  test.setTimeout(90_000);
  // Heavy pages: a draw takes long enough that a second one on the same canvas overlaps it.
  await frame(page, HEAVY, 'allow-scripts', true);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  await placeAtLeast(f, 14);
  await scrollTo(f, 'top');
  await expect.poll(() => stateOf(f, 12)).toBe('none');
  // Every read of a page after the first now waits at a gate: page 12 comes into view, leaves
  // and comes back, all while its first read is pending; then both reads answer at once.
  await f.evaluate(() => {
    const g = globalThis as unknown as {
      __efsGate: Promise<void>;
      __efsOpen: () => void;
      __efsGets: Record<string, number>;
      __efsRenders: Record<string, number>;
    };
    g.__efsGets = {};
    g.__efsRenders = {};
    g.__efsGate = new Promise((open) => {
      g.__efsOpen = open;
    });
  });
  await scrollTo(f, 12);
  await scrollTo(f, 'top');
  await scrollTo(f, 12);
  // Two reads of page 12 were in flight at the gate.
  expect(
    await f.evaluate(
      () => (globalThis as unknown as { __efsGets: Record<string, number> }).__efsGets['12'],
    ),
  ).toBe(2);
  await f.evaluate(() => (globalThis as unknown as { __efsOpen: () => void }).__efsOpen());
  await expect.poll(() => stateOf(f, 12), { timeout: 10_000 }).toBe('drawn');
  // And it stays drawn: no second draw lands on the same canvas afterwards.
  await f.waitForTimeout(1500);
  expect(await stateOf(f, 12)).toBe('drawn');
  expect(
    await f.evaluate(
      () => (document.querySelector('canvas[data-page="12"]') as HTMLCanvasElement).width,
    ),
  ).toBeGreaterThan(0);
  // One draw, by the read that is still current; the stale one stops.
  expect(
    await f.evaluate(
      () => (globalThis as unknown as { __efsRenders: Record<string, number> }).__efsRenders['12'],
    ),
  ).toBe(1);
});

test('a page far from the view is cleared and its pdf.js page cleaned up (memory follows the view)', async ({
  page,
}) => {
  await frame(page, PDF, 'allow-scripts', true);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  await expect.poll(() => stateOf(f, 1)).toBe('drawn');
  await placeAtLeast(f, 14);
  await scrollTo(f, 14);
  await expect.poll(() => stateOf(f, 1)).toBe('none');
  await expect
    .poll(() =>
      f.evaluate(
        () =>
          (globalThis as unknown as { __efsCleanups?: Record<string, number> }).__efsCleanups?.[
            '1'
          ] ?? 0,
      ),
    )
    .toBeGreaterThan(0);
});

test("pdf.js parses in the page's own worker, and removing the frame stops that worker, busy or not", async ({
  page,
}) => {
  test.setTimeout(60_000);
  const started = page.waitForEvent('worker');
  // Slow to parse: page 1's content is tens of millions of operators, read in the worker.
  await frame(page, slow());
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-pages', count: 1 });
  const worker = await started;
  expect(worker.url()).toMatch(/^blob:null\//);
  expect(page.workers()).toEqual([worker]);
  let closed = false;
  worker.on('close', () => {
    closed = true;
  });
  // Mid-parse: the worker is busy, and the frame's own thread still answers.
  await page.waitForTimeout(300);
  expect(await said(page)).not.toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  expect(await f.evaluate(() => document.getElementById('pages')?.tagName)).toBe('MAIN');
  // As the Preview does when it closes, opens another file or goes Back: the frame is removed.
  await page.evaluate(() => document.getElementById('pdf')?.remove());
  // The browser ends the worker with its frame: the engine reports it gone, and it answers no
  // more. Firefox and WebKit end it at once; Chromium lets a busy worker run up to 2 s first
  // (measured 2026-12-17, docs/design/untrusted-previews.md), so the wait allows that.
  await expect.poll(() => closed, { timeout: 10_000 }).toBe(true);
  await expect(worker.evaluate(() => 1 + 1)).rejects.toThrow();
  expect(page.workers()).toEqual([]);
});

const LINKED = makeLinkedPdf();

/** The frame's link targets, in document order: their names and tab stops. */
const targets = (f: Frame) =>
  f.evaluate(() =>
    [...document.querySelectorAll('[role="link"]')].map((el) => ({
      name: el.getAttribute('aria-label'),
      tabIndex: (el as HTMLElement).tabIndex,
    })),
  );
/** Until the page list's scroll position holds still over three pairs of frames (bounded). */
const listAtRest = (f: Frame) =>
  f.evaluate(async () => {
    const pages = document.getElementById('pages') as HTMLElement;
    const frame = () => new Promise((done) => requestAnimationFrame(() => done(null)));
    let last = pages.scrollTop;
    for (let i = 0, steady = 0; i < 200 && steady < 3; i++) {
      await frame();
      await frame();
      steady = pages.scrollTop === last ? steady + 1 : 0;
      last = pages.scrollTop;
    }
  });
const linkSaid = async (page: Page) =>
  (await said(page)).filter((m) => (m as { type?: string })?.type === 'efs-pdf-link');

test('links: a named, focusable target with no href over each link to a page or an https: address, and the keyboard reaches each', async ({
  page,
}) => {
  await frame(page, LINKED);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  // Three: the https: address, page 3, page 4 by name. None for http:, javascript: or data:.
  await expect
    .poll(() => targets(f))
    .toEqual([
      { name: LINKED_HTTPS, tabIndex: 0 },
      { name: 'Page 3', tabIndex: 0 },
      { name: 'Page 4', tabIndex: 0 },
    ]);
  expect(await f.evaluate(() => document.querySelectorAll('a, [href], iframe, form').length)).toBe(
    0,
  );
  // Each lies over its own line of the first page.
  const inside = await f.evaluate(() => {
    const canvas = (
      document.querySelector('canvas[data-page="1"]') as HTMLElement
    ).getBoundingClientRect();
    return [...document.querySelectorAll('[role="link"]')].map((el) => {
      const r = el.getBoundingClientRect();
      return (
        r.width > 0 &&
        r.height > 0 &&
        r.left >= canvas.left - 0.5 &&
        r.right <= canvas.right + 0.5 &&
        r.top >= canvas.top - 0.5 &&
        r.bottom <= canvas.bottom + 0.5
      );
    });
  });
  expect(inside).toEqual([true, true, true]);
  // Tab from the page list reaches each, in reading order.
  await f.locator('#pages').focus();
  const names: (string | null)[] = [];
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    names.push(await f.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null));
  }
  expect(names).toEqual([LINKED_HTTPS, 'Page 3', 'Page 4']);
  // A visible focus ring on the target that has focus.
  expect(
    await f.evaluate(() => getComputedStyle(document.activeElement as Element).outlineStyle),
  ).toBe('solid');
});

test('links: a web link posts its address and nothing else, by click or Enter; the refused ones post nothing and request nothing', async ({
  page,
}) => {
  const hits: string[] = [];
  await page.route(/example\.invalid/, (route) => {
    hits.push(route.request().url());
    return route.fulfill({ status: 200, body: 'x' });
  });
  await frame(page, LINKED);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  await expect.poll(async () => (await targets(f)).length).toBe(3);
  const pages = page.context().pages().length;
  await press(f.getByRole('link', { name: LINKED_HTTPS }));
  await expect.poll(() => linkSaid(page)).toEqual([{ type: 'efs-pdf-link', url: LINKED_HTTPS }]);
  await f.getByRole('link', { name: LINKED_HTTPS }).press('Enter');
  await expect.poll(async () => (await linkSaid(page)).length).toBe(2);
  // Where each refused link is drawn (lines 4 to 6 of page one): a click there does nothing.
  const canvas = f.locator('canvas[data-page="1"]');
  const box = (await canvas.boundingBox()) as { width: number; height: number };
  for (let i = 0; i < LINKED_REFUSED.length; i++) {
    const y = 660 - (3 + i) * 40 + 6;
    await press(canvas, {
      position: { x: (200 / 612) * box.width, y: ((792 - y) / 792) * box.height },
    });
  }
  await page.waitForTimeout(300);
  expect(await linkSaid(page)).toHaveLength(2);
  expect(page.context().pages().length).toBe(pages);
  expect(hits).toEqual([]);
  expect(page.url()).toMatch(/#\/~efs\/app\/files\/$/);
});

test('links: a link to another page scrolls the list there and moves focus to that page', async ({
  page,
}) => {
  await frame(page, LINKED);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  await expect.poll(async () => (await targets(f)).length).toBe(3);
  /** Page `n`'s top, from the list's top edge, in CSS pixels (8: the list's padding). */
  const topOf = (n: number) =>
    f.evaluate((n) => {
      const list = (document.getElementById('pages') as HTMLElement).getBoundingClientRect();
      const sheet = document.querySelector(`canvas[data-page="${n}"]`)?.parentElement;
      return sheet ? Math.round(sheet.getBoundingClientRect().top - list.top) : undefined;
    }, n);
  const focused = () =>
    f.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);
  expect(await topOf(3)).toBeGreaterThan(100);
  await press(f.getByRole('link', { name: 'Page 3' }));
  const atTop = async (n: number) => Math.abs(((await topOf(n)) ?? 1e6) - 8) <= 1;
  await expect.poll(() => atTop(3)).toBe(true);
  await expect.poll(focused).toBe('Page 3');
  // Back to the top; the named destination, by keyboard: page 4.
  await f.evaluate(() => {
    (document.getElementById('pages') as HTMLElement).scrollTop = 0;
  });
  // Focused, then the list at rest, then Enter: never one press(). WebKit scrolls a focus() into
  // view a task later, to whatever has focus by then, so an Enter in that gap had page 4 (focused
  // by the link) scrolled flush to the list's edge, 8 px past its place (issue 173).
  await f.getByRole('link', { name: 'Page 4' }).focus();
  await listAtRest(f);
  await page.keyboard.press('Enter');
  await expect.poll(() => atTop(4)).toBe(true);
  await expect.poll(focused).toBe('Page 4');
  // Neither said anything to the app.
  expect(await linkSaid(page)).toEqual([]);
});

test('links: an app that hands over no words for a page (another build at a player origin) still gets its web link; no page link is laid unnamed', async ({
  page,
}) => {
  await frame(page, LINKED, 'allow-scripts', false, false);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  await expect.poll(() => targets(f)).toEqual([{ name: LINKED_HTTPS, tabIndex: 0 }]);
  expect(await f.evaluate(() => document.querySelectorAll('[role="group"]').length)).toBe(0);
  await press(f.getByRole('link', { name: LINKED_HTTPS }));
  await expect.poll(() => linkSaid(page)).toEqual([{ type: 'efs-pdf-link', url: LINKED_HTTPS }]);
});

test('links: malformed link annotations first on the page are skipped and the later links are still laid, with no URL.parse when the page starts', async ({
  page,
}) => {
  // URL.parse (Chrome 126, Firefox 126, Safari 18) is newer than the browser floor (Chrome 120,
  // Firefox 124, Safari 17.4): taken away in the sealed page before its script runs. The page's
  // own code parses with new URL() in a try; pdf.js's legacy build then brings its own (core-js),
  // in the page and in its worker (the floor test below).
  await page.addInitScript(() => {
    if (self.origin !== 'null') return;
    delete (URL as unknown as { parse?: unknown }).parse;
    Object.defineProperty(self, '__efsParseAtStart', {
      value: typeof (URL as unknown as { parse?: unknown }).parse,
    });
  });
  await frame(page, makeLinkedPdf({ malformedFirst: true }));
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  expect(
    await f.evaluate(() => (self as unknown as { __efsParseAtStart: string }).__efsParseAtStart),
  ).toBe('undefined');
  await expect
    .poll(() => targets(f))
    .toEqual([
      { name: LINKED_HTTPS, tabIndex: 0 },
      { name: 'Page 3', tabIndex: 0 },
      { name: 'Page 4', tabIndex: 0 },
    ]);
  await press(f.getByRole('link', { name: LINKED_HTTPS }));
  await expect.poll(() => linkSaid(page)).toEqual([{ type: 'efs-pdf-link', url: LINKED_HTTPS }]);
});

/**
 * Takes away, in the realm it runs in, what pdf.js 6.5.438's standard build uses that every floor
 * browser (Chrome 120, Firefox 124, Safari 17.4) lacks (MDN browser-compat-data; issue 164): the
 * global Iterator (Chrome 122, Firefox 131, Safari 18.4), Promise.try (128, 134, 18.2), Uint8Array's
 * base64 and hex methods (140, 133, 18.2), Map's and WeakMap's getOrInsert and getOrInsertComputed
 * (145, 144, 26.2), Math.sumPrecise (147, 137, 26.2) and URL.parse (126, 126, 18); then records,
 * in globalThis.__efsTakenAway, what each is right after. Self-contained: it is run as source
 * text, in the sealed page and at the head of the worker module, before pdf.js.
 */
function takeAwayAboveFloor() {
  const g = globalThis as unknown as Record<string, Record<string, unknown>>;
  const drop = (on: Record<string, unknown> | undefined, ...names: string[]) => {
    for (const name of names) if (on) delete on[name];
  };
  drop(g, 'Iterator');
  drop(g.Promise, 'try');
  drop(g.Uint8Array, 'fromBase64', 'fromHex');
  drop(
    g.Uint8Array?.prototype as Record<string, unknown>,
    'toBase64',
    'toHex',
    'setFromBase64',
    'setFromHex',
  );
  drop(g.Map?.prototype as Record<string, unknown>, 'getOrInsert', 'getOrInsertComputed');
  drop(g.WeakMap?.prototype as Record<string, unknown>, 'getOrInsert', 'getOrInsertComputed');
  drop(g.Math, 'sumPrecise');
  drop(g.URL, 'parse');
  Object.defineProperty(globalThis, '__efsTakenAway', { value: takenAway() });
  function takenAway() {
    const u8 = g.Uint8Array as unknown as { fromBase64?: unknown; prototype: { toHex?: unknown } };
    return [
      typeof g.Iterator,
      typeof (g.Promise as { try?: unknown }).try,
      typeof u8.fromBase64,
      typeof u8.prototype.toHex,
      typeof (g.Map as unknown as { prototype: { getOrInsertComputed?: unknown } }).prototype
        .getOrInsertComputed,
      typeof (g.Math as { sumPrecise?: unknown }).sumPrecise,
      typeof (g.URL as { parse?: unknown }).parse,
    ];
  }
}
/** A frame or a worker: what both can do here. */
type Realm = { evaluate<R>(fn: () => R): Promise<R> };
const takenAway = (realm: Realm) =>
  realm.evaluate(() => (globalThis as unknown as { __efsTakenAway: string[] }).__efsTakenAway);

test("on a floor browser (what pdf.js's standard build needs above the floor taken away in the page and its worker), pdf.js's legacy build draws every page and lays every link", async ({
  page,
}) => {
  const hits: string[] = [];
  await page.route(/example\.invalid|elsewhere\.example/, (route) => {
    hits.push(route.request().url());
    return route.abort();
  });
  // In the sealed page before its script runs, and in the worker before pdf.js's module body.
  await page.addInitScript({
    content: `if (self.origin === 'null') (${takeAwayAboveFloor})();`,
  });
  const started = page.waitForEvent('worker');
  await frame(page, LINKED, 'allow-scripts', false, true, `(${takeAwayAboveFloor})();`);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const f = await pdfFrame(page);
  const worker = await started;
  // Gone in both realms before pdf.js ran.
  const none = Array(7).fill('undefined');
  expect(await takenAway(f)).toEqual(none);
  expect(await takenAway(worker)).toEqual(none);
  // Every page draws, as each comes into view.
  for (let n = 1; n <= 4; n++) {
    await f.evaluate((n) => {
      document.querySelector(`canvas[data-page="${n}"]`)?.scrollIntoView();
    }, n);
    await expect
      .poll(() =>
        f.evaluate((n) => {
          const canvas = document.querySelector(`canvas[data-page="${n}"]`) as HTMLElement | null;
          return canvas?.dataset.state;
        }, n),
      )
      .toBe('drawn');
  }
  // Every link is laid, the web one with it, and it posts its address.
  await expect
    .poll(() => targets(f))
    .toEqual([
      { name: LINKED_HTTPS, tabIndex: 0 },
      { name: 'Page 3', tabIndex: 0 },
      { name: 'Page 4', tabIndex: 0 },
    ]);
  await press(f.getByRole('link', { name: LINKED_HTTPS }));
  await expect.poll(() => linkSaid(page)).toEqual([{ type: 'efs-pdf-link', url: LINKED_HTTPS }]);
  expect((await said(page)).some((m) => m.type === 'efs-pdf-failed')).toBe(false);
  expect(hits).toEqual([]);
});

/** Put at the head of the worker module: says pdf.js's ready, then never answers anything. */
const NEVER_ANSWERS = "postMessage({ action: 'ready' }); await new Promise(() => {});";

/**
 * Put at the head of the worker module: lets its ready through, then holds everything it sends
 * for `ms`, and sends it all, in order, after.
 */
const answersAfter = (ms: number) => `(() => {
  const post = self.postMessage.bind(self);
  let sent = 0;
  let held = [];
  self.postMessage = (...args) => {
    sent += 1;
    if (sent === 1 || held === null) return post(...args);
    if (held.length === 0)
      setTimeout(() => {
        for (const a of held) post(...a);
        held = null;
      }, ${ms});
    held.push(args);
  };
})();`;

/** One message in or out of pdf.js's worker, as RECORD_WORKER_TRAFFIC keeps it. */
type Traffic = { dir: 'in' | 'out'; action?: string; callbackId?: number };
/** Put at the head of the worker module: keeps each message's direction, action and callback id. */
const RECORD_WORKER_TRAFFIC = `(() => {
  const traffic = [];
  Object.defineProperty(globalThis, '__efsTraffic', { value: traffic });
  const keep = (dir, m) =>
    traffic.push({ dir, action: m?.action, callbackId: m?.callbackId });
  const post = self.postMessage.bind(self);
  self.postMessage = (m, ...rest) => {
    keep('out', m);
    return post(m, ...rest);
  };
  self.addEventListener('message', (e) => keep('in', e.data));
})();`;

// The "working" signal (pdf.html) takes the worker's first message after its ready to be pdf.js's
// reply to the document request. If this fails after a pdf.js bump, its worker may now send
// something unasked first: check what, before trusting "working" (and the app's deadline) again.
test("pdf.js bump check: the worker's first message after its ready is its reply to the document request, so the page says working once, before the page count", async ({
  page,
}) => {
  const started = page.waitForEvent('worker');
  await frame(page, PDF, 'allow-scripts', false, true, RECORD_WORKER_TRAFFIC);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  // In the worker: what it sent and was sent, in order, up to its first reply.
  const traffic = await (await started).evaluate(
    () => (globalThis as unknown as { __efsTraffic: Traffic[] }).__efsTraffic,
  );
  const out = traffic.filter((m) => m.dir === 'out');
  expect(out[0]).toMatchObject({ action: 'ready' });
  const asked = traffic.find((m) => m.dir === 'in' && m.action === 'GetDocRequest');
  expect(asked?.callbackId).toBeDefined();
  // Its next message out is the reply to that request: nothing unasked comes between.
  expect(out[1]).toMatchObject({ action: undefined, callbackId: asked?.callbackId });
  const types = (await said(page)).map((m) => m.type);
  expect(types.slice(0, 4)).toEqual([
    'efs-pdf-ready',
    'efs-pdf-working',
    'efs-pdf-pages',
    'efs-pdf-drawn',
  ]);
  expect(types.filter((t) => t === 'efs-pdf-working')).toHaveLength(1);
});

test("liveness: a worker that says ready and never answers: the page says nothing more (not working, not failed), so only the app's deadline ends it", async ({
  page,
}) => {
  await frame(page, PDF, 'allow-scripts', false, true, NEVER_ANSWERS);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-ready' });
  await page.waitForTimeout(1500);
  expect((await said(page)).map((m) => m.type)).toEqual(['efs-pdf-ready']);
  const f = await pdfFrame(page);
  expect(await f.evaluate(() => document.querySelectorAll('canvas').length)).toBe(0);
});

test('liveness: a worker whose first answer is late (1.5 s), then a long draw: working comes with that answer, then every message, and nothing fails', async ({
  page,
}) => {
  await frame(page, HEAVY, 'allow-scripts', false, true, answersAfter(1500));
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-ready' });
  const ready = Date.now();
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-working' });
  expect(Date.now() - ready).toBeGreaterThanOrEqual(1000);
  await expect.poll(() => said(page)).toContainEqual({ type: 'efs-pdf-drawn' });
  const types = (await said(page)).map((m) => m.type);
  expect(types.slice(0, 4)).toEqual([
    'efs-pdf-ready',
    'efs-pdf-working',
    'efs-pdf-pages',
    'efs-pdf-drawn',
  ]);
  expect(types).not.toContain('efs-pdf-failed');
});
