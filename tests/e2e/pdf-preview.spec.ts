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
// The readme's author (anvil #0, first in the default Lens) writes each case's bytes from Node
// (live and record); the replay carries the result. Transcripts: client-preview-pdf,
// client-preview-pdf-refused, client-preview-pdf-load-it (recorded by the lead).

import { createHash } from 'node:crypto';
import { expect, type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { objectLink, preview } from './edit-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment } from './support.ts';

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
