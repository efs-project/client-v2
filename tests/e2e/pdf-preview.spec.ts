// A verified PDF in the Preview (docs/design/untrusted-previews.md). In the browser's own viewer:
// headless Chromium and Firefox have no PDF viewer (navigator.pdfViewerEnabled is false) and
// headless WebKit draws nothing, so these pin the RULES, not the drawing: the frame gets a blob:
// URL of a Blob typed application/pdf holding exactly the verified bytes, it is revoked when the
// Preview moves on, nothing is framed for bytes that aren't a PDF or a file that declares another
// type, and a PDF over the picture default waits for "Load it". The viewer is said to be there by
// an init script (navigator.pdfViewerEnabled true) unless a case turns it off. A browser without
// one, or a touch screen whatever it reports, gets the sealed pdf.js page (pdf-view.ts), which IS
// drawn headless: a sandboxed frame of pdf.html, the page count, a drawn page; with pdf.js
// blocked, the could-not-show line and "Save a copy"; its pdf.js worker ends when the Preview moves
// on. The sealed page's own rules (pixels, no network, lazy pages): pdf-frame.spec.ts.
//
// A link in a PDF on a phone (issue 127, the sealed viewer): the frame only posts the address;
// the app takes it from that frame alone, https: only, shows it whole and opens it in a new tab
// with no opener only on Open; one prompt at a time, and none over another dialog or drawer.
//
// A sealed viewer whose pdf.js worker never answers (issue 164: a browser that runs pdf.js to a
// worker that says ready and then nothing): the could-not-show line and "Save a copy" once the page
// has been visible for PDF_ANSWER_MS after the hand-off, not before; on the page's fake clock.
//
// Drawing in a worker (issue 131): a draw past a second shows Stop at the end of the page-count
// line, without moving the frame; Stop removes the frame and both its workers, however busy, and
// "Show PDF again" draws it afresh; an ordinary file never shows Stop. An older pdf.html (one whose
// ready doesn't say it draws in a worker) is handed nothing: the line at once. The renderer is
// pdf-renderer-double.ts's stand-in, served in place of the build's.
//
// The readme's author (anvil #0, first in the default Lens) writes each case's bytes from Node
// (live and record); the replay carries the result. Transcripts: client-preview-pdf,
// client-preview-pdf-refused, client-preview-pdf-load-it, client-preview-pdf-links,
// client-preview-pdf-no-answer, client-preview-pdf-stop, client-preview-pdf-old-frame (recorded by
// the lead). A missing transcript fails the test (chain.ts requireRecorded): none of these skips.

import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { expect, type Frame, type Page, test } from '@playwright/test';
import { PDF_ANSWER_MS } from '../../apps/web/src/apps/files/pdf-model.ts';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { objectLink, preview } from './edit-support.ts';
import { LINKED_HTTPS, LINKED_REFUSED, makeLinkedPdf, makePdf } from './pdf-fixture.ts';
import { rendererDouble } from './pdf-renderer-double.ts';
import { press } from './press.ts';
import { booted, openSettings, serveConfig, serveDeployment } from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const utf8 = (s: string) => new TextEncoder().encode(s);
/** A small PDF: its signature, a binary comment line, one empty page. */
const PDF = utf8(
  '%PDF-1.4\n%âãÏÓ\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

/** The browser's own viewer: a frame of a blob: URL. */
const frame = (page: Page) =>
  preview(page).locator('iframe.efs-preview-pdf:not(.efs-preview-pdf-sealed)');
/** The sealed pdf.js viewer: a frame of pdf.html. */
const sealed = (page: Page) => preview(page).locator('iframe.efs-preview-pdf-sealed');
const saveCopy = (page: Page) => preview(page).locator('wa-button', { hasText: 'Save a copy' });

/**
 * Before the app loads: navigator.pdfViewerEnabled is true unless this tab's sessionStorage says
 * otherwise, `(pointer: coarse)` matches when it says so (a phone's touch screen), and every
 * blob: URL the page makes or revokes is recorded with its Blob's type.
 */
async function instrument(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'pdfViewerEnabled', {
      configurable: true,
      get: () => sessionStorage.getItem('efs-test-no-pdf-viewer') === null,
    });
    const match = window.matchMedia.bind(window);
    window.matchMedia = (query: string) =>
      sessionStorage.getItem('efs-test-coarse-pointer') !== null &&
      query.replace(/\s/g, '') === '(pointer:coarse)'
        ? match('all')
        : match(query);
    const made: { url: string; type: string }[] = [];
    const revoked: string[] = [];
    // The Blobs themselves, by URL: the page's connect-src has no blob:, so a test can't fetch one.
    const objects = new Map<string, Blob>();
    Object.defineProperty(window, '__efsBlobs', { value: { made, revoked } });
    Object.defineProperty(window, '__efsBlobObjects', { value: objects });
    const create = URL.createObjectURL.bind(URL);
    const revoke = URL.revokeObjectURL.bind(URL);
    URL.createObjectURL = (object: Blob | MediaSource) => {
      const url = create(object);
      made.push({ url, type: object instanceof Blob ? object.type : 'media-source' });
      if (object instanceof Blob) objects.set(url, object);
      return url;
    };
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
      revoke(url);
    };
  });
}
const blobs = (page: Page) =>
  page.evaluate(
    () =>
      (
        window as unknown as {
          __efsBlobs: { made: { url: string; type: string }[]; revoked: string[] };
        }
      ).__efsBlobs,
  );
const pdfBlobs = async (page: Page) =>
  (await blobs(page)).made.filter((b) => b.type === 'application/pdf');

/** The bytes of the Blob the page made a blob: URL for, as hex. */
const blobHex = (page: Page, url: string) =>
  page.evaluate(async (u) => {
    const objects = (window as unknown as { __efsBlobObjects: Map<string, Blob> }).__efsBlobObjects;
    const blob = objects.get(u);
    if (!blob) return 'none';
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  }, url);
const blobSize = (page: Page, url: string) =>
  page.evaluate((u) => {
    const objects = (window as unknown as { __efsBlobObjects: Map<string, Blob> }).__efsBlobObjects;
    return objects.get(u)?.size;
  }, url);
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex');

async function openWith(
  page: Page,
  chain: TestChain,
  bytes: Uint8Array,
  mediaType?: string,
): Promise<void> {
  await chain.editAs?.(0, bytes, mediaType === undefined ? {} : { mediaType });
  chain.step(`The readme's author saves new bytes into it (${mediaType ?? 'no type'})`);
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto(`./#/${objectLink(chain.ids.file as string)}`);
  await booted(page);
  chain.step('Open the readme by object link: pin, openFile, readBytes');
}

test('a verified PDF: a frame of a blob: URL typed application/pdf with exactly its bytes, revoked when the Preview moves on; no viewer: the sealed pdf.js viewer, or the line when pdf.js is blocked', async ({
  page,
}) => {
  const chain = await testChain(
    'client-preview-pdf',
    'The readme holds a small PDF declaring application/pdf.',
  );
  try {
    await instrument(page);
    await openWith(page, chain, PDF, 'application/pdf');
    await expect(frame(page)).toHaveCount(1);
    // The frame's address is the blob: URL plus "#view=FitH" (fit the page to the width).
    const framed = (await frame(page).getAttribute('src')) as string;
    expect(framed).toMatch(/^blob:[^#]+#view=FitH$/);
    const src = framed.replace(/#view=FitH$/, '');
    await expect(frame(page)).toHaveAttribute('title', 'PDF viewer');
    await expect(frame(page)).toHaveAttribute('referrerpolicy', 'no-referrer');
    // Unsandboxed on purpose: a sandbox turns browsers' PDF viewers off (the design note).
    expect(await frame(page).getAttribute('sandbox')).toBeNull();
    // The Blob is the app's: typed application/pdf, holding exactly the verified bytes.
    expect((await blobs(page)).made.filter((b) => b.url === src)).toEqual([
      { url: src, type: 'application/pdf' },
    ]);
    expect(await blobHex(page, src)).toBe(hex(PDF));
    await expect(saveCopy(page)).toBeVisible();
    chain.step('The PDF is framed from a blob: URL of its verified bytes');

    // The Preview moves on: the frame goes and its URL is revoked.
    await page.evaluate(() => {
      location.hash = '#/~efs/app/files/';
    });
    await expect(page.locator('iframe.efs-preview-pdf')).toHaveCount(0);
    await expect.poll(async () => (await blobs(page)).revoked).toContain(src);
    chain.step('Leave for the folder: the frame is gone and its URL revoked');

    // A browser without an inline viewer, with pdf.js blocked: the could-not-show line and Save a
    // copy, no frame of the browser's viewer and no PDF Blob.
    const before = (await pdfBlobs(page)).length;
    const pdfjs: string[] = [];
    await page.route(/\/assets\/pdf\.(worker\.)?min-[\w-]+\.mjs$/, (route) => {
      pdfjs.push(route.request().url());
      return route.abort();
    });
    await page.evaluate(
      (link) => {
        sessionStorage.setItem('efs-test-no-pdf-viewer', '1');
        location.hash = link;
      },
      `#/${objectLink(chain.ids.file as string)}`,
    );
    // The sealed viewer's failure says only that the file couldn't be shown (pdf.js not loading,
    // a damaged file and a password look alike from here), not that the browser has no viewer.
    await expect(preview(page).locator('.efs-preview-pdf-none')).toHaveText(
      "This browser couldn't show or play this file. Save a copy to open it.",
    );
    await expect(frame(page)).toHaveCount(0);
    await expect(sealed(page)).toHaveCount(0);
    await expect(saveCopy(page)).toBeVisible();
    expect(pdfjs.length).toBeGreaterThan(0);
    expect((await pdfBlobs(page)).length).toBe(before);
    chain.step(
      'Open it again in a browser with no PDF viewer, pdf.js blocked: the line, Save a copy',
    );

    // pdf.js loads again: the sealed viewer, a frame of pdf.html sandboxed with scripts alone,
    // draws it; still no PDF Blob or frame of the browser's viewer.
    await page.unroute(/\/assets\/pdf\.(worker\.)?min-[\w-]+\.mjs$/);
    await page.evaluate(() => {
      location.hash = '#/~efs/app/files/';
    });
    await expect(sealed(page)).toHaveCount(0);
    // pdf.js parses in a worker the sealed page starts, from a blob: URL of its opaque origin.
    const parser = page.waitForEvent('worker', (w) => w.url().startsWith('blob:null/'));
    await page.evaluate(
      (link) => {
        location.hash = link;
      },
      `#/${objectLink(chain.ids.file as string)}`,
    );
    await expect(sealed(page)).toHaveCount(1);
    await expect(sealed(page)).toHaveAttribute('sandbox', 'allow-scripts');
    await expect(sealed(page)).toHaveAttribute('title', 'PDF viewer');
    await expect(sealed(page)).toHaveAttribute('referrerpolicy', 'no-referrer');
    expect(await sealed(page).getAttribute('src')).toMatch(
      /^http:\/\/127\.0\.0\.1:\d+\/.*pdf\.html$/,
    );
    await expect(preview(page).locator('.efs-preview-pdf-count')).toHaveText(/^\s*1\W*page\s*$/);
    const inside = page.frames().find((f) => f.url().endsWith('/pdf.html'));
    expect(await inside?.evaluate(() => self.origin)).toBe('null');
    await expect
      .poll(() =>
        inside?.evaluate(
          () =>
            (document.querySelector('canvas[data-page="1"]') as HTMLCanvasElement | null)?.width ??
            0,
        ),
      )
      .toBeGreaterThan(0);
    await expect(preview(page).locator('.efs-preview-pdf-none')).toHaveCount(0);
    await expect(frame(page)).toHaveCount(0);
    await expect(saveCopy(page)).toBeVisible();
    expect((await pdfBlobs(page)).length).toBe(before);
    const worker = await parser;
    let parserGone = false;
    worker.on('close', () => {
      parserGone = true;
    });
    chain.step('Leave and open it again with pdf.js loading: the sealed viewer draws it');

    // A touch screen whose browser says it has a viewer (as Safari on iOS likely does, for a
    // top-level page only): still the sealed viewer, never a frame of a PDF Blob.
    await page.evaluate(() => {
      location.hash = '#/~efs/app/files/';
    });
    await expect(sealed(page)).toHaveCount(0);
    // The Preview moved on and its frame went: the browser ended the frame's worker with it.
    await expect.poll(() => parserGone).toBe(true);
    await page.evaluate(
      (link) => {
        sessionStorage.removeItem('efs-test-no-pdf-viewer');
        sessionStorage.setItem('efs-test-coarse-pointer', '1');
        location.hash = link;
      },
      `#/${objectLink(chain.ids.file as string)}`,
    );
    expect(await page.evaluate(() => navigator.pdfViewerEnabled)).toBe(true);
    await expect(sealed(page)).toHaveCount(1);
    await expect(preview(page).locator('.efs-preview-pdf-count')).toHaveText(/^\s*1\W*page\s*$/);
    await expect(frame(page)).toHaveCount(0);
    expect((await pdfBlobs(page)).length).toBe(before);
    chain.step('A touch screen that reports a viewer: the sealed viewer, no PDF Blob');

    // A phone's width: nothing scrolls sideways, the app or the frame. The narrow layout moves the
    // Preview (pane-host.ts), which loads its frame afresh: it is handed the file again and draws.
    await page.setViewportSize({ width: 375, height: 740 });
    await expect(sealed(page)).toBeVisible();
    const drawnWidth = async () => {
      const f = page.frames().find((x) => x.url().endsWith('/pdf.html'));
      try {
        return (
          (await f?.evaluate(() => {
            const list = document.getElementById('pages') as HTMLElement;
            const first = document.querySelector(
              'canvas[data-page="1"]',
            ) as HTMLCanvasElement | null;
            return (first?.width ?? 0) > 0 ? list.scrollWidth - list.clientWidth : -1;
          })) ?? -1
        );
      } catch {
        return -1; // detached while the layout moved it
      }
    };
    await expect.poll(drawnWidth).toBe(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);
  } finally {
    await chain.finish();
  }
});

test('nothing is framed for a PDF that declares another type, or for a file that declares application/pdf but is not one', async ({
  page,
}) => {
  const chain = await testChain(
    'client-preview-pdf-refused',
    'The readme holds a PDF declaring text/html; then an HTML page declaring application/pdf.',
  );
  try {
    await instrument(page);
    // %PDF- bytes that go on as an HTML page, declared text/html: the declared type stops it.
    const polyglot = utf8('%PDF-1.4\n<!doctype html><title>x</title><p>page</p>\n');
    await openWith(page, chain, polyglot, 'text/html');
    await expect(preview(page).locator('.efs-preview-mismatch')).toContainText(/text\/html/);
    await expect(preview(page).locator('iframe')).toHaveCount(0);
    expect(await pdfBlobs(page)).toEqual([]);
    await expect(saveCopy(page)).toBeVisible();
    chain.step('A PDF declaring text/html: the mismatch line, no frame');

    // Bytes without the signature, declared application/pdf: the declaration makes nothing a PDF.
    const notPdf = utf8('<!doctype html><title>x</title><p>not a pdf</p>\n');
    await chain.editAs?.(0, notPdf, { mediaType: 'application/pdf' });
    chain.step("The readme's author saves an HTML page declaring application/pdf");
    await page.reload();
    await booted(page);
    await expect(preview(page).locator('.efs-preview-text')).toContainText('not a pdf');
    await expect(preview(page).locator('iframe')).toHaveCount(0);
    expect(await pdfBlobs(page)).toEqual([]);
    chain.step('An HTML page declaring application/pdf: shown as text, no frame');
  } finally {
    await chain.finish();
  }
});

test('a PDF over the picture default waits for "Load it", then is framed', async ({ page }) => {
  // One byte over the default (10 MiB), stored on a web address the test serves: the chain
  // carries only its record. Its author is in the default Lens, but a publisher's own host is
  // still read only after "Load from" (reads.md).
  const size = 10 * 1024 * 1024 + 1;
  const big = new Uint8Array(size).fill(0x20);
  big.set(utf8('%PDF-1.4\n'), 0);
  const sha256 = `0x${createHash('sha256').update(big).digest('hex')}`;
  const locator = 'https://pdf.example/big.pdf';
  const chain = await testChain(
    'client-preview-pdf-load-it',
    'anvil #0 creates big.pdf at the realm root: 10 MiB + 1 byte, declared application/pdf, stored at https://pdf.example/big.pdf.',
  );
  try {
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save: done }) => {
      const review = (await done(
        await files.planCreateFile(efs, writer, {
          folder: root,
          name: 'big.pdf',
          content: {
            kind: 'external',
            length: BigInt(size),
            sha256: sha256 as `0x${string}`,
            locator,
            verify: false,
          },
          mediaType: 'application/pdf',
          lens,
        }),
      )) as { file: { subject: string } };
      return { big: review.file.subject };
    });
    chain.step('anvil #0 creates big.pdf, stored at a web address');
    await instrument(page);
    const hits: string[] = [];
    await page.route(/^https:\/\/pdf\.example\//, (route) => {
      hits.push(route.request().url());
      return route.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: { 'access-control-allow-origin': '*' },
        body: Buffer.from(big),
      });
    });
    await chain.attach(page);
    await serveConfig(page);
    await serveDeployment(page, chain.deployment);
    await page.goto(`./#/${objectLink(chain.ids.big as string)}`);
    await booted(page);
    await expect(preview(page)).toContainText(/10,485,761\W*bytes.*10,485,760\W*bytes/);
    expect(hits).toEqual([]);
    chain.step('Open big.pdf: over the default, it waits');

    await press(preview(page).locator('wa-button', { hasText: 'Load it' }));
    await press(preview(page).getByRole('button', { name: /Load from\W+pdf\.example/ }));
    await expect(frame(page)).toHaveCount(1);
    // The frame's address is the blob: URL plus "#view=FitH" (fit the page to the width).
    const framed = (await frame(page).getAttribute('src')) as string;
    expect(framed).toMatch(/^blob:[^#]+#view=FitH$/);
    const src = framed.replace(/#view=FitH$/, '');
    expect((await pdfBlobs(page)).map((b) => b.url)).toEqual([src]);
    expect(await blobSize(page, src)).toBe(size);
    expect(hits).toEqual([locator]);
    chain.step('Load it, then Load from pdf.example: framed');
  } finally {
    await chain.finish();
  }
});

const LINKS_CASE = 'client-preview-pdf-links';

test('a link in a PDF on a phone: the app shows the address alone and opens it in a new tab with no opener only on Open; nothing else gets through', async ({
  page,
}) => {
  const chain = await testChain(
    LINKS_CASE,
    'The readme holds the linked PDF (pdf-fixture.ts makeLinkedPdf), declaring application/pdf; a phone opens it in the sealed viewer.',
  );
  try {
    const context = page.context();
    // Nothing leaves this computer: the PDF's web address is answered here, and counted.
    const hits: string[] = [];
    await context.route(/^https?:\/\/example\.invalid\//, (route) => {
      hits.push(route.request().url());
      return route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<!doctype html><title>Outside</title><p>outside',
      });
    });
    await instrument(page);
    // A phone: its width, and a touch screen (the sealed viewer).
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => sessionStorage.setItem('efs-test-coarse-pointer', '1'));
    await openWith(page, chain, makeLinkedPdf(), 'application/pdf');
    await expect(sealed(page)).toHaveCount(1);
    await expect(sealed(page)).toHaveAttribute('sandbox', 'allow-scripts');
    const f = await sealedFrame(page);
    await expect
      .poll(() => f.evaluate(() => document.querySelectorAll('[role="link"]').length))
      .toBe(3);
    // The frame holds no a, and no href anywhere.
    expect(await f.evaluate(() => document.querySelectorAll('a, [href]').length)).toBe(0);
    // Live once page 1 is drawn (issue 131: never over a blank or unfinished sheet).
    await expect
      .poll(() =>
        f.evaluate(() => {
          const layer = document
            .querySelector('canvas[data-page="1"]')
            ?.parentElement?.querySelector('.links');
          return layer instanceof HTMLElement && !layer.hidden;
        }),
      )
      .toBe(true);
    // An ordinary draw never shows Stop (issue 131): it keeps its place, unseen.
    await page.waitForTimeout(1200);
    await expect(preview(page).locator('wa-button.efs-preview-pdf-stop')).toBeHidden();
    // The keyboard reaches each link, in reading order, from the page list.
    await f.locator('#pages').focus();
    const reached: string[] = [];
    for (let i = 0; i < 3; i++) {
      await page.keyboard.press('Tab');
      reached.push(
        await f.evaluate(() =>
          (document.activeElement?.getAttribute('aria-label') ?? '').replace(/[\u2068\u2069]/g, ''),
        ),
      );
    }
    expect(reached).toEqual([LINKED_HTTPS, 'Page 3', 'Page 4']);
    const address = page.url();
    const pages = context.pages().length;
    const prompt = page.locator('wa-dialog.efs-pdf-link-dialog');
    chain.step('A phone opens the linked PDF: the sealed viewer lays its three links');

    // A click asks first: the address alone, whole; nothing opens and the app stays where it is.
    await press(f.getByRole('link', { name: LINKED_HTTPS }));
    await expect(prompt).toHaveAttribute('open', '');
    await expect(prompt).toHaveAttribute('label', 'Open this link?');
    await expect(prompt.locator('.efs-pdf-link-address')).toHaveText(LINKED_HTTPS);
    await expect(prompt.locator('.efs-pdf-link-address bdi')).toHaveAttribute('dir', 'ltr');
    // No text from the PDF but the address: the dialog's own words, the address, its two buttons.
    expect((await prompt.innerText()).replace(/\s+/g, ' ').trim()).toBe(
      `${LINKED_HTTPS} Cancel Open (opens in a new tab)`,
    );
    await page.waitForTimeout(300);
    expect(page.url()).toBe(address);
    expect(context.pages().length).toBe(pages);
    expect(hits).toEqual([]);
    // One at a time: another request while it shows is dropped.
    await f.evaluate(() =>
      parent.postMessage({ type: 'efs-pdf-link', url: 'https://example.invalid/other' }, '*'),
    );
    await page.waitForTimeout(300);
    await expect(prompt).toHaveCount(1);
    await expect(prompt.locator('.efs-pdf-link-address')).toHaveText(LINKED_HTTPS);
    // Cancel: gone, and nothing opened.
    await press(prompt.locator('.efs-pdf-link-cancel'));
    await expect(prompt).toHaveCount(0);
    expect(context.pages().length).toBe(pages);
    expect(hits).toEqual([]);
    chain.step('Click the link: its address, asked about; Cancel opens nothing');

    // By keyboard, then Open: exactly one new page, the local route's, with no opener or referrer.
    await f.getByRole('link', { name: LINKED_HTTPS }).focus();
    await page.keyboard.press('Enter');
    await expect(prompt).toHaveAttribute('open', '');
    const opened = context.waitForEvent('page');
    await press(prompt.locator('.efs-pdf-link-open'));
    const tab = await opened;
    await tab.waitForLoadState();
    expect(tab.url()).toBe(LINKED_HTTPS);
    await expect(tab).toHaveTitle('Outside');
    expect(await tab.evaluate(() => window.opener)).toBeNull();
    expect(await tab.evaluate(() => document.referrer)).toBe('');
    await expect(prompt).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(context.pages().length).toBe(pages + 1);
    expect(hits).toEqual([LINKED_HTTPS]);
    expect(page.url()).toBe(address);
    await tab.close();
    chain.step('Enter on the link, then Open: one new tab at its address, no opener');

    // Every other address, from the frame itself: nothing asks, nothing opens.
    for (const url of [
      ...LINKED_REFUSED,
      'https://user:secret@example.invalid/',
      'blob:https://example.invalid/x',
      '/relative',
    ]) {
      await f.evaluate((url) => parent.postMessage({ type: 'efs-pdf-link', url }, '*'), url);
    }
    await page.waitForTimeout(500);
    await expect(prompt).toHaveCount(0);
    // A message from any other window: this page itself, and another sealed frame it didn't make.
    await page.evaluate((url) => postMessage({ type: 'efs-pdf-link', url }, '*'), LINKED_HTTPS);
    await page.evaluate(() => {
      const el = document.createElement('iframe');
      el.id = 'not-the-preview';
      el.setAttribute('sandbox', 'allow-scripts');
      el.src = new URL('pdf.html', document.baseURI).href;
      document.body.append(el);
    });
    await expect
      .poll(() => page.frames().filter((x) => x.url().endsWith('/pdf.html')).length)
      .toBe(2);
    const other = page.frames().find((x) => x.url().endsWith('/pdf.html') && x !== f) as Frame;
    await other.evaluate(
      (url) => parent.postMessage({ type: 'efs-pdf-link', url }, '*'),
      LINKED_HTTPS,
    );
    await page.waitForTimeout(500);
    await expect(prompt).toHaveCount(0);
    await page.evaluate(() => document.getElementById('not-the-preview')?.remove());
    expect(context.pages().length).toBe(pages);
    expect(hits).toEqual([LINKED_HTTPS]);
    chain.step('Refused addresses, and the same address from other windows: nothing');

    // While another dialog or drawer shows (Settings), a request is dropped, not kept for later.
    await openSettings(page);
    await f.evaluate((url) => parent.postMessage({ type: 'efs-pdf-link', url }, '*'), LINKED_HTTPS);
    await page.waitForTimeout(300);
    await page.keyboard.press('Escape');
    await expect(page.locator('wa-drawer.efs-settings')).not.toHaveAttribute('open');
    await page.waitForTimeout(500);
    await expect(prompt).toHaveCount(0);
    chain.step('A request while Settings is open: dropped');

    // A link to page 3 of the file scrolls the viewer there, and asks nothing.
    const topOf3 = () =>
      f.evaluate(() => {
        const list = (document.getElementById('pages') as HTMLElement).getBoundingClientRect();
        const sheet = document.querySelector('canvas[data-page="3"]')?.parentElement;
        return sheet ? Math.round(sheet.getBoundingClientRect().top - list.top) : 1e6;
      });
    expect(await topOf3()).toBeGreaterThan(100);
    // Its name is the app's "Page {$page}": the number in a bidi isolate.
    await press(f.getByRole('link', { name: /^Page\W*3\W*$/ }));
    await expect.poll(async () => Math.abs((await topOf3()) - 8) <= 1).toBe(true);
    await expect(prompt).toHaveCount(0);
    expect(page.url()).toBe(address);
    // Nothing scrolls sideways at this width, the app or the prompt.
    await press(f.getByRole('link', { name: LINKED_HTTPS }));
    await expect(prompt).toHaveAttribute('open', '');
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);
    await page.keyboard.press('Escape');
    await expect(prompt).toHaveCount(0);
    expect(context.pages().length).toBe(pages);
    chain.step('The page 3 link scrolls the viewer; Escape closes the prompt');
  } finally {
    await chain.finish();
  }
});

/** The sealed viewer's frame, pdf.html, once the Preview has made it. */
async function sealedFrame(page: Page): Promise<Frame> {
  await expect.poll(() => page.frames().some((f) => f.url().endsWith('/pdf.html'))).toBe(true);
  return page.frames().find((f) => f.url().endsWith('/pdf.html')) as Frame;
}

test('a sealed viewer whose pdf.js worker never answers: the could-not-show line and Save a copy after PDF_ANSWER_MS of a visible page, not before', async ({
  page,
}) => {
  const chain = await testChain(
    'client-preview-pdf-no-answer',
    'The readme holds a small PDF declaring application/pdf; a browser with no PDF viewer opens it, and its pdf.js worker says ready and never answers.',
  );
  try {
    // The page's clock, flowing as a real one until the test moves it.
    await page.clock.install();
    await instrument(page);
    await page.addInitScript(() => sessionStorage.setItem('efs-test-no-pdf-viewer', '1'));
    // pdf.js's worker, served as one that says ready and then never answers anything.
    const served: string[] = [];
    await page.route(/\/assets\/pdf\.worker\.min-[\w-]+\.mjs$/, (route) => {
      served.push(route.request().url());
      return route.fulfill({
        contentType: 'text/javascript',
        body: "postMessage({ action: 'ready' }); await new Promise(() => {});",
      });
    });
    // The worker the sealed page starts once it is handed the file (and the deadline is made).
    const parser = page.waitForEvent('worker', (w) => w.url().startsWith('blob:null/'));
    await openWith(page, chain, PDF, 'application/pdf');
    await expect(sealed(page)).toHaveCount(1);
    await parser;
    expect(served).toHaveLength(1);
    expect(await page.evaluate(() => document.visibilityState)).toBe('visible');

    // A second short of it: still the frame, no line, no page count.
    await page.clock.fastForward(PDF_ANSWER_MS - 1_000);
    await page.waitForTimeout(250);
    await expect(sealed(page)).toHaveCount(1);
    await expect(preview(page).locator('.efs-preview-pdf-none')).toHaveCount(0);
    await expect(preview(page).locator('.efs-preview-pdf-count')).toHaveCount(0);
    chain.step(
      'Its worker says ready and never answers: just short of the deadline, still the frame',
    );

    // The reader's keyboard in the frame when it is given up on (issue 177).
    const f = await sealedFrame(page);
    await f.locator('#pages').focus();
    await expect(sealed(page)).toBeFocused();

    // Past it: the could-not-show line, the frame gone, Save a copy, and focus on Save a copy,
    // never on the page's body.
    await page.clock.fastForward(1_000);
    await expect(preview(page).locator('.efs-preview-pdf-none')).toHaveText(
      "This browser couldn't show or play this file. Save a copy to open it.",
    );
    await expect(sealed(page)).toHaveCount(0);
    await expect(saveCopy(page)).toBeVisible();
    await expect(saveCopy(page)).toBeFocused();
    chain.step('Past the deadline: the could-not-show line and Save a copy');
  } finally {
    await chain.finish();
  }
});

const DIST = process.env.EFS_DIST ?? 'apps/web/dist';
/** The build's own pdf.js renderer file (tools/build/frame-scripts.ts), as text. */
const rendererText = () => {
  const name = readdirSync(`${DIST}/assets`).find((f) =>
    /^pdf\.renderer\.min-[\w-]+\.mjs$/.test(f),
  );
  if (!name) throw new Error('no renderer asset');
  return readFileSync(`${DIST}/assets/${name}`, 'utf8');
};
const RENDERER_ASSET = /\/assets\/pdf\.renderer\.min-[\w-]+\.mjs$/;
const stop = (page: Page) => preview(page).locator('wa-button.efs-preview-pdf-stop');
const again = (page: Page) => preview(page).locator('wa-button.efs-preview-pdf-again');

test('a draw past a second on a phone: Stop shows without moving the frame, removes it and both its workers however busy, and Show PDF again draws it afresh, Stop going once it is drawn', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const chain = await testChain(
    'client-preview-pdf-stop',
    'The readme holds a small four-page PDF declaring application/pdf; a phone opens it in the sealed viewer, whose renderer is first held in one costly operation.',
  );
  try {
    await instrument(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => sessionStorage.setItem('efs-test-coarse-pointer', '1'));
    // The renderer, blocked for 4 s when first asked to draw: a costly operation, by a busy loop.
    // pdf.js is fetched once per page (pdf-sources.ts), so each frame's renderer is this one.
    const real = rendererText();
    await page.route(RENDERER_ASSET, (route) =>
      route.fulfill({
        contentType: 'text/javascript',
        body: `${rendererDouble({ kind: 'busy', ms: 4_000 })}\n${real}`,
      }),
    );
    await openWith(page, chain, makePdf(4), 'application/pdf');
    await expect(sealed(page)).toHaveCount(1);
    await expect(preview(page).locator('.efs-preview-pdf-count')).toHaveText(/^\s*4\W*pages\s*$/);
    // Before a second: Stop keeps its place, unseen and out of reach.
    await expect(stop(page)).toHaveAttribute('inert', '');
    await expect(stop(page)).toBeHidden();
    const before = await sealed(page).boundingBox();
    // Past it: Stop, and the frame hasn't moved.
    await expect(stop(page)).toBeVisible({ timeout: 10_000 });
    await expect(stop(page)).toHaveText(/Stop drawing/);
    expect(await sealed(page).boundingBox()).toEqual(before);
    const target = (await stop(page).boundingBox()) as { width: number; height: number };
    expect(target.width).toBeGreaterThanOrEqual(24);
    expect(target.height).toBeGreaterThanOrEqual(24);
    expect(page.workers().length).toBe(2);
    chain.step('A draw past a second: Stop at the end of the page count, the frame unmoved');

    // Stop: the frame goes, and the browser ends both workers with it, busy as the renderer is.
    await press(stop(page));
    await expect(sealed(page)).toHaveCount(0);
    await expect(preview(page).locator('.efs-preview-pdf-stopped')).toHaveText('Drawing stopped.');
    await expect(again(page)).toHaveText('Show PDF again');
    await expect(again(page)).toBeFocused();
    await expect(saveCopy(page)).toBeVisible();
    await expect.poll(() => page.workers().length, { timeout: 10_000 }).toBe(0);
    // Nothing from the stopped frame comes back: no line, no Stop.
    await page.waitForTimeout(1500);
    await expect(preview(page).locator('.efs-preview-pdf-none')).toHaveCount(0);
    await expect(stop(page)).toHaveCount(0);
    chain.step('Stop: the frame and its workers are gone; the stopped line and Show PDF again');

    // Show PDF again: a fresh frame, whose renderer is busy as long again, then draws it; Stop
    // goes once nothing is drawing.
    await press(again(page));
    await expect(sealed(page)).toHaveCount(1);
    const f = await sealedFrame(page);
    // Slow again, and the reader's keyboard on Stop when the draw finishes: as Stop goes inert,
    // focus moves to the frame, never to the page's body.
    await expect(stop(page)).toBeVisible({ timeout: 10_000 });
    await stop(page).focus();
    await expect(stop(page)).toBeFocused();
    await expect
      .poll(
        () =>
          f.evaluate(
            () =>
              (document.querySelector('canvas[data-page="1"]') as HTMLElement | null)?.dataset
                .state,
          ),
        { timeout: 15_000 },
      )
      .toBe('drawn');
    await expect(stop(page)).toBeHidden();
    await expect(stop(page)).toHaveAttribute('inert', '');
    await expect(sealed(page)).toBeFocused();
    await expect(preview(page).locator('.efs-preview-pdf-stopped')).toHaveCount(0);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);

    // The whole file fails while the reader's keyboard is on Stop (issue 177). The frame says
    // what pdf.html says, a draw slow again and then the file failed: Stop and the frame go
    // together, and focus goes to the line's Save a copy, never to the page's body.
    await f.evaluate(() => parent.postMessage({ type: 'efs-pdf-slow', slow: true }, '*'));
    await expect(stop(page)).toBeVisible();
    await stop(page).focus();
    await expect(stop(page)).toBeFocused();
    await f.evaluate(() => parent.postMessage({ type: 'efs-pdf-failed' }, '*'));
    await expect(preview(page).locator('.efs-preview-pdf-none')).toHaveText(
      "This browser couldn't show or play this file. Save a copy to open it.",
    );
    await expect(sealed(page)).toHaveCount(0);
    await expect(stop(page)).toHaveCount(0);
    await expect(saveCopy(page)).toBeFocused();
    chain.step('Show PDF again: drawn afresh, and Stop goes once it is drawn');
  } finally {
    await chain.finish();
  }
});

test('an older pdf.html (its ready says nothing of drawing in a worker) is handed nothing: the could-not-show line at once', async ({
  page,
}) => {
  const chain = await testChain(
    'client-preview-pdf-old-frame',
    'The readme holds a small PDF declaring application/pdf; a browser with no PDF viewer frames a pdf.html from before drawing in a worker.',
  );
  try {
    await instrument(page);
    await page.addInitScript(() => sessionStorage.setItem('efs-test-no-pdf-viewer', '1'));
    // pdf.html as an older build would serve it: its ready without `draws`, its policy's hash made
    // to match, so the page runs and says ready.
    await page.route(
      (url) => url.pathname.endsWith('/pdf.html'),
      async (route) => {
        const response = await route.fetch();
        const html = await response.text();
        const older = html.replace(
          "say({ type: 'efs-pdf-ready', draws: 'worker' });",
          "say({ type: 'efs-pdf-ready' });",
        );
        if (older === html) throw new Error('ready not found');
        const script = older.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '';
        const hash = createHash('sha256').update(script).digest('base64');
        await route.fulfill({
          response,
          body: older.replace(/'sha256-[^']+=' blob:/, `'sha256-${hash}' blob:`),
        });
      },
    );
    const pdfjs: string[] = [];
    page.on('request', (r) => {
      if (/\/assets\/pdf\.(worker\.|renderer\.)?min-[\w-]+\.mjs$/.test(r.url()))
        pdfjs.push(r.url());
    });
    await openWith(page, chain, PDF, 'application/pdf');
    // The line well before a frame that says nothing would be given up on (2 s after its load).
    await expect(preview(page).locator('.efs-preview-pdf-none')).toHaveText(
      "This browser couldn't show or play this file. Save a copy to open it.",
      { timeout: 1500 },
    );
    await expect(sealed(page)).toHaveCount(0);
    await expect(saveCopy(page)).toBeVisible();
    // Focus wasn't in the frame: the line takes none (issue 177).
    await expect(saveCopy(page)).not.toBeFocused();
    // Nothing was handed: pdf.js never fetched, no worker started.
    expect(pdfjs).toEqual([]);
    expect(page.workers()).toEqual([]);
    chain.step('An older pdf.html says ready alone: handed nothing, the line at once');
  } finally {
    await chain.finish();
  }
});
