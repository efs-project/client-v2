// A verified PDF in the Preview, in the browser's own viewer (docs/design/untrusted-previews.md).
// Headless Chromium and Firefox have no PDF viewer (navigator.pdfViewerEnabled is false) and
// headless WebKit draws nothing, so these pin the RULES, not the drawing: the frame gets a blob:
// URL of a Blob typed application/pdf holding exactly the verified bytes, it is revoked when the
// Preview moves on, nothing is framed for bytes that aren't a PDF or a file that declares another
// type, a PDF over the picture default waits for "Load it", and a browser without a viewer gets a
// line and "Save a copy" instead of a frame. The viewer is said to be there by an init script
// (navigator.pdfViewerEnabled true) unless a case turns it off.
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

const frame = (page: Page) => preview(page).locator('iframe.efs-preview-pdf');
const saveCopy = (page: Page) => preview(page).locator('wa-button', { hasText: 'Save a copy' });

/**
 * Before the app loads: navigator.pdfViewerEnabled is true unless this tab's sessionStorage says
 * otherwise, and every blob: URL the page makes or revokes is recorded with its Blob's type.
 */
async function instrument(page: Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'pdfViewerEnabled', {
      configurable: true,
      get: () => sessionStorage.getItem('efs-test-no-pdf-viewer') === null,
    });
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

test('a verified PDF: a frame of a blob: URL typed application/pdf with exactly its bytes, revoked when the Preview moves on; no viewer, no frame', async ({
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

    // A browser without an inline viewer: a line and Save a copy, no frame and no PDF Blob.
    const before = (await pdfBlobs(page)).length;
    await page.evaluate(
      (link) => {
        sessionStorage.setItem('efs-test-no-pdf-viewer', '1');
        location.hash = link;
      },
      `#/${objectLink(chain.ids.file as string)}`,
    );
    await expect(preview(page).locator('.efs-preview-pdf-none')).toHaveText(
      "This browser doesn't show PDFs inside a page. Save a copy to open it.",
    );
    await expect(frame(page)).toHaveCount(0);
    await expect(saveCopy(page)).toBeVisible();
    expect((await pdfBlobs(page)).length).toBe(before);
    chain.step('Open it again in a browser with no PDF viewer: no frame, Save a copy');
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
