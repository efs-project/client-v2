// The Media View's gallery (James, 2026-12-14): in the Media View alone (data-views.ts
// loadsPictures) an image entry's tile shows its picture, read when the tile nears the viewport,
// through the Preview's read path and rule (a raster image from a blob: URL, SVG only from a
// data: URL in an <img>); any other entry keeps its type icon. The Files View, list or icons,
// draws no picture box and reads no picture (card.md beside card.svg keeps its plain icon). Each
// tile is the row's own link, so it opens the Preview. No tile fetches beyond the local app and
// chain. Anvil #0 (the
// default Lens) puts dot.png (a 1×1 PNG), mark.svg, card.md and card.svg at the shared root and makes /pics/inner/ (a folder with only a folder in it); the fixture seed's text
// files are there too. The test wallet is anvil #6. Live (the e2e-live-chain job) and, once its
// transcript is recorded (the lead records), replay.
//
// Replay-safe by shape: every act runs first, in the same order in every mode, and nothing it reads
// from Node is used afterwards; the page is at rest (chain.idle) before it navigates.

import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { AxeBuilder } from '@axe-core/playwright';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect, preview } from './edit-support.ts';
import {
  chooseView,
  entries,
  fixtureAtRoot,
  folderRow,
  openRoot,
  row,
  seededRandom,
} from './folder-support.ts';
import { press } from './press.ts';
import {
  booted,
  dialogsAtRest,
  openSettings,
  serveConfig,
  serveDeployment,
  TEST_CONFIG,
} from './support.ts';

const NAME = 'client-gallery';
const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

/** A 1×1 PNG, the smallest a browser draws (naturalWidth 1). */
const DOT_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const MARK_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="teal"/></svg>';

/** Goes to `hash` in the same page (a link followed in the app). */
const goTo = (page: Page, hash: string) =>
  page.evaluate((h) => {
    location.hash = h;
  }, hash);
const list = (page: Page) => entries(page).locator('ul.efs-entries');
const layout = (page: Page) => entries(page).locator('wa-radio-group.efs-entries-layout');
const picture = (page: Page, name: string) => row(page, name).locator('img.efs-gallery-image');
/**
 * The listing's end state before a step is sealed: every row named (no pending title) and no tile
 * read waiting, except the `waiting` tiles the test holds open on purpose; then the RPC quiet.
 */
const settled = async (page: Page, chain: { idle(ms?: number): Promise<void> }, waiting = 0) => {
  await expect(list(page).locator('.efs-title-pending')).toHaveCount(0);
  await expect(list(page).locator('.efs-gallery-icon[aria-busy="true"]')).toHaveCount(waiting);
  await chain.idle(500);
};
/** A tile's picture has drawn (decoded, non-zero width). */
const drawn = (page: Page, name: string) =>
  expect
    .poll(() =>
      picture(page, name).evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth),
    )
    .toBeGreaterThan(0);

test('The Media View is a gallery: image entries show their picture (PNG from blob:, SVG from data: in an <img>), others their icon, a tile opens the Preview; the Files View, list or icons, draws and reads no picture', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(NAME), 'not recorded yet: live only');
  const chain = await testChain(
    NAME,
    'anvil #0 puts dot.png and mark.svg at the shared root and makes /pics/inner/.',
  );
  try {
    // Every act first, in every mode (openRoot finds the fixture already named).
    await fixtureAtRoot(chain);
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save: done }) => {
      await done(
        await files.planCreateFile(efs, writer, {
          folder: root,
          name: 'dot.png',
          content: new Uint8Array(Buffer.from(DOT_PNG, 'base64')),
          lens,
        }),
      );
      await done(
        await files.planCreateFile(efs, writer, {
          folder: root,
          name: 'mark.svg',
          content: new TextEncoder().encode(MARK_SVG),
          lens,
        }),
      );
      // A demo card and its picture (the exact stem, the same author).
      await done(
        await files.planCreateFile(efs, writer, {
          folder: root,
          name: 'card.md',
          content: new TextEncoder().encode('# Card\n'),
          lens,
        }),
      );
      await done(
        await files.planCreateFile(efs, writer, {
          folder: root,
          name: 'card.svg',
          content: new TextEncoder().encode(MARK_SVG),
          lens,
        }),
      );
      const { planNewFolder } = await import('@efs/sdk/tags');
      await done(await planNewFolder(efs, writer, { path: ['pics', 'inner'] }));
    });
    chain.step('anvil #0 puts dot.png and mark.svg at the root and makes /pics/inner/');

    // A tile fetches nothing beyond the app and the person's RPC (the test's configured endpoint,
    // served by the test chain): no gateway, no other origin.
    const elsewhere: string[] = [];
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (/^(data|blob):$/.test(url.protocol)) return;
      if (url.origin === 'https://rpc.example.net') return;
      if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) elsewhere.push(r.url());
    });

    await openRoot(page, chain);
    await expect(row(page, 'dot.png')).toBeVisible();
    await expect(list(page)).toHaveAttribute('data-layout', 'list');
    // The list draws no picture boxes, and reads no picture.
    await expect(entries(page).locator('efs-files-gallery-thumb')).toHaveCount(0);

    // The Files View as icons: exactly as before the gallery. Plain type icons, no picture box, no
    // <img>, so no picture read (the box is the only thing that reads one); card.md keeps its icon.
    await press(layout(page).locator('wa-radio[value="icons"]'));
    await expect(list(page)).toHaveAttribute('data-layout', 'icons');
    await expect(list(page)).not.toHaveAttribute('data-gallery', /.*/);
    await expect(row(page, 'dot.png').locator('.efs-entry-open > wa-icon')).toBeVisible();
    await chain.idle(500);
    await expect(entries(page).locator('efs-files-gallery-thumb')).toHaveCount(0);
    await expect(list(page).locator('img.efs-gallery-image')).toHaveCount(0);
    await expect(row(page, 'card.md').locator('a.efs-gallery-link')).toHaveCount(0);
    chain.step('Files as icons: plain icons, no picture box, no picture read');

    // The Media View (its own grid, in the address's view slot): the pictures, images only.
    await chooseView(page, 'media');
    await expect(list(page)).toHaveAttribute('data-view', 'media');
    await expect(list(page)).toHaveAttribute('data-gallery', '');
    await expect(row(page, 'readme.txt')).toHaveCount(0);
    await expect(row(page, 'card.md')).toHaveCount(0);
    // A raster image from a blob: URL; SVG from a data: URL in an <img>, never inline. Empty alt:
    // the name beside it in the same link names the tile, said once.
    await expect(picture(page, 'dot.png')).toHaveAttribute('src', /^blob:/);
    await expect(picture(page, 'dot.png')).toHaveAttribute('alt', '');
    await expect(picture(page, 'mark.svg')).toHaveAttribute('alt', '');
    await expect(row(page, 'dot.png').getByRole('link')).toHaveAccessibleName('dot.png');
    await expect(row(page, 'mark.svg').getByRole('link')).toHaveAccessibleName('mark.svg');
    await expect(picture(page, 'mark.svg')).toHaveAttribute('src', /^data:image\/svg\+xml;base64,/);
    await expect(row(page, 'mark.svg').locator('svg circle')).toHaveCount(0);
    await expect(list(page).locator('iframe, object, embed')).toHaveCount(0);
    await drawn(page, 'dot.png');
    await drawn(page, 'mark.svg');
    await drawn(page, 'card.svg');
    // Square tiles, the picture covering its box (an SVG shown whole).
    const square = await row(page, 'dot.png').locator('.efs-gallery-box').boundingBox();
    expect(square?.width).toBeCloseTo(square?.height ?? 0, 0);
    await expect(picture(page, 'dot.png')).toHaveCSS('object-fit', 'cover');
    await expect(picture(page, 'mark.svg')).toHaveCSS('object-fit', 'contain');
    await chain.idle(500);
    await dialogsAtRest(page);
    const axe = await new AxeBuilder({ page })
      .include('efs-files-listing')
      .withTags(TAGS)
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    expect(elsewhere).toEqual([]);
    chain.step('The Media View: dot.png, mark.svg and card.svg show their pictures');

    // A tile is the row's link: it opens the Preview, which shows the same picture.
    await row(page, 'dot.png').getByRole('link').focus();
    await expect(row(page, 'dot.png').getByRole('link')).toBeFocused();
    await press(row(page, 'dot.png').getByRole('link'));
    await expect(preview(page).locator('img.efs-preview-media')).toBeVisible();
    await chain.idle(500);
    chain.step('A tile opens the Preview');

    // At 320 px the tiles fit: nothing scrolls sideways; a tile below the fold is read once near.
    await page.setViewportSize({ width: 320, height: 640 });
    await press(page.getByRole('tab', { name: 'Data' }));
    await expect(list(page)).toHaveAttribute('data-gallery', '');
    await row(page, 'dot.png').scrollIntoViewIfNeeded();
    await drawn(page, 'dot.png');
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
    await chain.idle(500);
    chain.step('The Media View at 320 px: nothing scrolls sideways');

    // Leaving the Media View takes every picture box with it: Files at the root, as icons.
    await page.setViewportSize({ width: 1512, height: 900 });
    await chooseView(page, 'files');
    await goTo(page, '#/');
    await expect(folderRow(page, 'pics')).toBeVisible();
    await expect(list(page)).toHaveAttribute('data-layout', 'icons');
    await expect(entries(page).locator('efs-files-gallery-thumb')).toHaveCount(0);
    await expect(list(page).locator('img')).toHaveCount(0);
    await chain.idle(500);
    chain.step('Back to Files: no picture box');

    // A folder with only a folder in it: the Folders group and "No files here yet." as in the list.
    await press(folderRow(page, 'pics').locator('button.efs-entry-open'));
    await expect(folderRow(page, 'inner')).toBeVisible();
    await expect(entries(page).locator('p.efs-entries-notice')).toHaveText('No files here yet.');
    await settled(page, chain);
    chain.step('In the icons layout, /pics/: its folder listed, "No files here yet."');
  } finally {
    await chain.finish();
  }
});

const GATEWAY_NAME = 'client-gallery-gateway';
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest();

/** `b` as a CIDv1 raw (sha2-256) in base32: a well-formed ipfs:// id for those bytes. */
function rawCid(b: Uint8Array): string {
  const data = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), sha256(b)]);
  const alphabet = 'abcdefghijklmnopqrstuvwxyz234567';
  let bits = 0;
  let value = 0;
  let out = 'b';
  for (const byte of data) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

/** Fifteen different pictures: the 1×1 PNG with a different trailer each (after IEND, ignored). */
const PICTURES = Array.from({ length: 15 }, (_, i) =>
  Buffer.concat([Buffer.from(DOT_PNG, 'base64'), Buffer.from(`#${i}`)]),
);
const pictureName = (i: number) => `p${String(i).padStart(2, '0')}.png`;

test("Tiles through gateways: a Files visit (list or icons) asks the gateway for nothing; in the Media View 15 ipfs:// pictures load through the reader's own gateway, once each; a publisher's https picture is never fetched, even with publisher addresses on; pictures off fetches nothing", async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(GATEWAY_NAME), 'not recorded yet: live only');
  let stub: Server | undefined;
  const chain = await testChain(
    GATEWAY_NAME,
    "anvil #0 links p00.png..p14.png at ipfs:// and web.png at a publisher's https:// address, at the shared root.",
  );
  try {
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save: done }) => {
      const link = async (name: string, content: Uint8Array, locator: string) =>
        done(
          await files.planCreateFile(efs, writer, {
            folder: root,
            name,
            content: {
              kind: 'external',
              length: BigInt(content.byteLength),
              sha256: `0x${sha256(content).toString('hex')}`,
              locator,
              verify: false,
            },
            mediaType: 'image/png',
            lens,
          }),
        );
      for (const [i, b] of PICTURES.entries()) await link(pictureName(i), b, `ipfs://${rawCid(b)}`);
      await link('web.png', PICTURES[0] as Buffer, 'https://pictures.example.com/web.png');
    });
    chain.step("anvil #0 links 15 pictures at ipfs:// and one at a publisher's https:// address");

    // The reader's own ipfs gateway, a stub on this computer (the only gateway its config lists):
    // each CID answers its bytes; the last picture's first ask is redirected within the gateway,
    // which a tile follows as the Preview does. (A local server, not page.route: Playwright does
    // not route the hop of a fulfilled redirect.)
    const byCid = new Map(PICTURES.map((b) => [rawCid(b), b]));
    const redirected = rawCid(PICTURES[PICTURES.length - 1] as Buffer);
    const gateway: string[] = [];
    const hops: string[] = [];
    stub = createServer((req, res) => {
      const url = req.url ?? '';
      const cid = [...byCid.keys()].find((c) => url.includes(c));
      const hop = url.endsWith('?hop=1');
      (hop ? hops : gateway).push(cid ?? url);
      const cors = { 'access-control-allow-origin': '*' };
      if (cid === redirected && !hop) {
        res.writeHead(302, { ...cors, location: `${url}?hop=1` }).end();
      } else if (cid) {
        res.writeHead(200, { ...cors, 'content-type': 'image/png' }).end(byCid.get(cid));
      } else {
        res.writeHead(404, cors).end();
      }
    });
    const server = stub;
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    const config = {
      ...TEST_CONFIG,
      networks: TEST_CONFIG.networks.map((n) => ({
        ...n,
        ipfsGateways: [{ url: `http://127.0.0.1:${port}/` }],
      })),
    };
    const publisher: string[] = [];
    await page.route(/^https:\/\/pictures\.example\.com\//, (route) => {
      publisher.push(route.request().url());
      return route.abort();
    });

    await page.setViewportSize({ width: 1512, height: 900 });
    await seededRandom(page);
    await chain.attach(page);
    await serveConfig(page, config);
    await serveDeployment(page, chain.deployment);
    await page.goto('./#/');
    await booted(page);
    await expect(row(page, 'p00.png')).toBeVisible();
    // Even with publishers' own addresses allowed (for the Preview), a tile never fetches one.
    await openSettings(page);
    await press(page.locator('wa-switch.efs-publisher-locations'));
    await expect(page.locator('wa-switch.efs-publisher-locations')).toHaveAttribute('checked', '');
    await page.keyboard.press('Escape');
    await expect(page.locator('wa-drawer.efs-settings')).not.toHaveAttribute('open');

    // A Files visit, as a list and as icons: no picture box, and not one gateway request.
    await press(layout(page).locator('wa-radio[value="icons"]'));
    await expect(list(page)).toHaveAttribute('data-layout', 'icons');
    await expect(entries(page).locator('efs-files-gallery-thumb')).toHaveCount(0);
    await settled(page, chain);
    expect(gateway).toEqual([]);
    expect(publisher).toEqual([]);
    chain.step('Files as icons: no picture box, no gateway request');

    await chooseView(page, 'media');
    await expect(list(page)).toHaveAttribute('data-view', 'media');
    for (let i = 0; i < PICTURES.length; i++) {
      await row(page, pictureName(i)).scrollIntoViewIfNeeded();
      await drawn(page, pictureName(i));
    }
    await row(page, 'web.png').scrollIntoViewIfNeeded();
    await expect(row(page, 'web.png').locator('.efs-gallery-icon')).toBeVisible();
    await chain.idle(500);
    // One gateway request per picture, each CID once (one redirect hop followed); nothing to the
    // publisher's host.
    expect(gateway.length).toBe(PICTURES.length);
    expect(new Set(gateway).size).toBe(PICTURES.length);
    expect(hops).toEqual([redirected]);
    expect(publisher).toEqual([]);
    chain.step(
      'The Media View: 15 pictures, one gateway request each, one redirect followed; web.png its icon, unfetched',
    );

    // Back to the Files View's icons: no picture, no new request; Media again reuses the reads.
    await chooseView(page, 'files');
    await expect(list(page)).toHaveAttribute('data-layout', 'icons');
    await expect(list(page).locator('img')).toHaveCount(0);
    await chooseView(page, 'media');
    await row(page, 'p00.png').scrollIntoViewIfNeeded();
    await drawn(page, 'p00.png');
    await chain.idle(500);
    expect(gateway.length).toBe(PICTURES.length);
    chain.step('Files and Media again: no new gateway request');

    // Pictures in listings off: icons, and nothing fetched for them (after a reload, too).
    await openSettings(page);
    await press(page.locator('wa-switch.efs-listing-pictures'));
    await expect(page.locator('wa-switch.efs-listing-pictures')).not.toHaveAttribute('checked');
    await page.keyboard.press('Escape');
    await expect(page.locator('wa-drawer.efs-settings')).not.toHaveAttribute('open');
    await expect(row(page, 'p00.png').locator('img')).toHaveCount(0);
    await chain.idle(500);
    gateway.length = 0;
    await page.reload();
    await booted(page);
    await chooseView(page, 'media');
    await expect(row(page, 'p00.png').locator('.efs-gallery-icon')).toBeVisible();
    await settled(page, chain);
    expect(gateway).toEqual([]);
    expect(publisher).toEqual([]);
    chain.step('Pictures off: icons, nothing fetched, after a reload too');
  } finally {
    await chain.finish();
    stub?.close();
  }
});

const FALLBACK_NAME = 'client-gallery-fallback';
/** Different pictures for the fallback case: the PNG with a different trailer each. */
const pic = (tag: string) => Buffer.concat([Buffer.from(DOT_PNG, 'base64'), Buffer.from(tag)]);

test("Media tiles fall back to the type's icon, quietly: a gateway that never answers, wrong bytes or a 504 leave the icon, no error text, no broken image, the same box; one attempt per visit, tried again on the next", async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(FALLBACK_NAME), 'not recorded yet: live only');
  let stub: Server | undefined;
  const held: ServerResponse[] = [];
  const chain = await testChain(
    FALLBACK_NAME,
    'anvil #0 links ok.png, hang.png, wrong.png, gone.png, card.png and lost.png at ipfs://, puts card.md and lost.md beside them and makes /away/, at the shared root.',
  );
  try {
    const PICS = {
      ok: pic('#ok'),
      hang: pic('#hang'),
      wrong: pic('#wrong'),
      gone: pic('#gone'),
      card: pic('#card'),
      lost: pic('#lost'),
    };
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save: done }) => {
      for (const [stem, b] of Object.entries(PICS)) {
        await done(
          await files.planCreateFile(efs, writer, {
            folder: root,
            name: `${stem}.png`,
            content: {
              kind: 'external',
              length: BigInt(b.byteLength),
              sha256: `0x${sha256(b).toString('hex')}`,
              locator: `ipfs://${rawCid(b)}`,
              verify: false,
            },
            mediaType: 'image/png',
            lens,
          }),
        );
      }
      for (const name of ['card.md', 'lost.md']) {
        await done(
          await files.planCreateFile(efs, writer, {
            folder: root,
            name,
            content: new TextEncoder().encode('# Card\n'),
            lens,
          }),
        );
      }
      const { planNewFolder } = await import('@efs/sdk/tags');
      await done(await planNewFolder(efs, writer, { path: ['away'] }));
    });
    chain.step('anvil #0 links six ipfs:// pictures, two cards and /away/');

    // The only gateway listed, a stub on this computer: ok and card answer; hang never answers;
    // wrong answers other bytes; gone and lost answer 504.
    const asks = new Map<string, number>();
    const mode = new Map<string, string>(
      Object.entries(PICS).map(([stem, b]) => [rawCid(b), stem]),
    );
    stub = createServer((req, res) => {
      const cid = [...mode.keys()].find((c) => (req.url ?? '').includes(c));
      const stem = cid ? mode.get(cid) : undefined;
      if (stem) asks.set(stem, (asks.get(stem) ?? 0) + 1);
      const cors = { 'access-control-allow-origin': '*' };
      if (stem === 'hang') {
        held.push(res);
        return;
      }
      if (stem === 'gone' || stem === 'lost' || !stem) {
        res.writeHead(stem ? 504 : 404, cors).end();
        return;
      }
      const body = stem === 'wrong' ? PICS.ok : PICS[stem as keyof typeof PICS];
      res.writeHead(200, { ...cors, 'content-type': 'image/png' }).end(body);
    });
    const server = stub;
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as AddressInfo;
    const config = {
      ...TEST_CONFIG,
      networks: TEST_CONFIG.networks.map((n) => ({
        ...n,
        ipfsGateways: [{ url: `http://127.0.0.1:${port}/` }],
      })),
    };

    await page.setViewportSize({ width: 1512, height: 900 });
    await seededRandom(page);
    await chain.attach(page);
    await serveConfig(page, config);
    await serveDeployment(page, chain.deployment);
    await page.goto('./#/');
    await booted(page);
    await expect(row(page, 'ok.png')).toBeVisible();
    await chooseView(page, 'media');
    await expect(list(page)).toHaveAttribute('data-gallery', '');

    await drawn(page, 'ok.png');
    await drawn(page, 'card.png');
    await expect
      .poll(() => (asks.get('wrong') ?? 0) + (asks.get('gone') ?? 0) + (asks.get('lost') ?? 0))
      .toBe(3);
    for (const name of ['wrong.png', 'gone.png', 'hang.png', 'lost.png']) {
      const tile = row(page, name).locator('.efs-gallery-box');
      await expect(tile.locator('.efs-gallery-icon')).toBeVisible();
      await expect(tile.locator('img')).toHaveCount(0);
      await expect(tile).toHaveText('');
    }
    // The same box as a drawn tile: nothing moves when a picture fails.
    const box = async (name: string) =>
      (await row(page, name).locator('.efs-gallery-box').boundingBox())?.height;
    expect(await box('gone.png')).toBeCloseTo((await box('ok.png')) ?? 0, 0);
    await chain.idle(500);
    chain.step('Media: the failures keep their icons, quietly, in the same boxes');

    // One attempt per visit: a View switch and back asks again for nothing.
    const before = new Map(asks);
    await chooseView(page, 'files');
    await expect(list(page)).not.toHaveAttribute('data-gallery', /.*/);
    await chooseView(page, 'media');
    await expect(list(page)).toHaveAttribute('data-gallery', '');
    await expect.poll(() => asks.get('hang')).toBe((before.get('hang') ?? 0) + 1);
    await chain.idle(500);
    // Each answered failure stands for the visit. hang.png's read was still open: leaving the
    // Media View stopped it (no tile waited), so it is not a miss and is asked once more.
    expect(asks).toEqual(new Map([...before, ['hang', (before.get('hang') ?? 0) + 1]]));
    chain.step('Files and back to Media: no new gateway request for any failed picture');

    // A later visit tries again: to /away/ (through Files, where its folder is listed) and back.
    await chooseView(page, 'files');
    await press(folderRow(page, 'away').locator('button.efs-entry-open'));
    await expect(entries(page).locator('p.efs-entries-notice')).toHaveText(/Nothing here/);
    // Leave only once /away/ has finished its own reads: its settings lookups run on after the
    // listing shows, and leaving mid-lookup records a different set of calls from run to run.
    await chain.idle(500);
    await goTo(page, '#/');
    await expect(row(page, 'gone.png')).toBeVisible();
    await chooseView(page, 'media');
    await expect(list(page)).toHaveAttribute('data-gallery', '');
    await expect.poll(() => asks.get('gone')).toBe((before.get('gone') ?? 0) + 1);
    await expect.poll(() => asks.get('wrong')).toBe((before.get('wrong') ?? 0) + 1);
    await expect(row(page, 'gone.png').locator('.efs-gallery-icon')).toBeVisible();
    // hang.png's read is held open by its gateway on purpose: its tile alone is still waiting.
    await expect(row(page, 'hang.png').locator('.efs-gallery-icon')).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await settled(page, chain, 1);
    chain.step('Away and back: each failed picture asked once more, its icon kept');
  } finally {
    for (const res of held) res.destroy();
    stub?.closeAllConnections();
    stub?.close();
    await chain.finish();
  }
});
