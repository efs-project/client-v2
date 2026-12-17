// The default public gateways (James, 2026-12-08: set up and used automatically, reads only;
// supersedes D14). A site whose config names no gateway lists reads files stored on Swarm, IPFS
// and Arweave with no setup, through the client's defaults in order: the Swarm Foundation, then
// bzz.limo; Filebase, then Pinata; arweave.net, then ArDrive. Every gateway here is a mock on its
// real origin (page.route): no live gateway is ever asked. While a read waits, the Preview names
// the gateway ("Fetching from Filebase…", "Trying Pinata…"); when none gives the file it says
// what each did, in plain words, never a status code. Settings lists them by name, says a
// gateway can see which files you open, and offers Reset once the person changes a list.
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mockBee } from '@efs/sdk/testing';
import { type Route, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, preview } from './edit-support.ts';
import { fixtureAtRoot, row, seededRandom } from './folder-support.ts';
import { press } from './press.ts';
import { booted, openSettings, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const TALK = 'A paper kite crosses a blue sky.\n';
const NOTE = 'Read through the second gateway.\n';
const PAGE = '<!doctype html><title>A page</title><p>Hello.</p>\n';
const OLD = 'Kept on Arweave.\n';
const CORS = { 'access-control-allow-origin': '*' };

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest();
const bytes = (s: string) => new TextEncoder().encode(s);

/** `b` as a CIDv1 raw (sha2-256) in base32: a well-formed ipfs:// id for those bytes. */
function rawCid(b: Uint8Array): string {
  const data = Buffer.concat([Buffer.from([0x01, 0x55, 0x12, 0x20]), sha(b)]);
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

/** A well-formed 43-character Arweave id (base64url of 32 bytes). */
const arId = (b: Uint8Array) => sha(b).toString('base64url');

/** The site's config with no gateway lists: the client's defaults apply. */
const NO_LISTS = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map(
    ({ ipfsGateways, arweaveGateways, swarmGateways, ...network }) => network,
  ),
};

async function linked(
  chain: TestChain,
  files: readonly (readonly [string, string, Uint8Array, string])[],
) {
  await chain.actAs?.(0, async ({ files: planners, root, lens, writer, efs, save }) => {
    for (const [name, locator, content, mediaType] of files) {
      await save(
        await planners.planCreateFile(efs, writer, {
          folder: root,
          name,
          content: {
            kind: 'external',
            length: BigInt(content.byteLength),
            sha256: `0x${sha(content).toString('hex')}`,
            locator,
            verify: false,
          },
          mediaType,
          lens,
        }),
      );
    }
  });
}

/** A route handler that waits until `release()` is called, then answers with `answer`. */
function held(answer: (route: Route) => Promise<void>) {
  let release = () => {};
  const go = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    release: () => release(),
    handle: async (route: Route) => {
      await go;
      await answer(route);
    },
  };
}

test('default public gateways: Swarm, IPFS and Arweave files read with no setup; the Preview names the gateway it waits on, and what each did when none gives the file; Settings lists them by name', async ({
  page,
}) => {
  const chain = await testChain(
    'client-default-gateways',
    'anvil #0 (the default view) links read.txt at bzz://…, note.txt and page.html at ipfs://…, old.txt at ar://… (Node side, unchecked). The site config names no gateway lists, so the reader uses the defaults (each mocked on its own origin).',
  );
  try {
    const asked: string[] = [];
    const ask = (route: Route) => {
      const url = new URL(route.request().url());
      asked.push(`${route.request().method()} ${url.host}`);
    };

    // Swarm: the Swarm Foundation's gateway serves read.txt (bzz.limo is never needed).
    const bee = mockBee({ origin: 'https://api.gateway.ethswarm.org' });
    const up = await bee.handle({
      method: 'POST',
      url: '/bzz?name=read.txt',
      headers: { 'content-type': 'text/plain' },
      body: bytes(TALK),
    });
    const { reference } = JSON.parse(new TextDecoder().decode(up.body)) as { reference: string };
    await page.route(/^https:\/\/api\.gateway\.ethswarm\.org\//, async (route) => {
      ask(route);
      const request = route.request();
      const url = new URL(request.url());
      const res = await bee.handle({
        method: request.method(),
        url: url.pathname + url.search,
        headers: request.headers(),
        body: null,
      });
      await route.fulfill({
        status: res.status,
        headers: res.headers,
        body: Buffer.from(res.body),
      });
    });
    await page.route(/^https:\/\/bzz\.limo\//, (route) => {
      ask(route);
      return route.abort();
    });

    // IPFS: note.txt is busy at Filebase (held, so the Preview's line can be read), then
    // served by Pinata (held too). page.html: Filebase doesn't have it, Pinata refuses web pages.
    const note = rawCid(bytes(NOTE));
    const web = rawCid(bytes(PAGE));
    const filebaseNote = held((route) => route.fulfill({ status: 429, headers: CORS, body: '' }));
    const pinataNote = held((route) =>
      route.fulfill({
        status: 200,
        headers: { ...CORS, 'content-type': 'text/plain' },
        body: NOTE,
      }),
    );
    await page.route(/^https:\/\/ipfs\.filebase\.io\//, async (route) => {
      ask(route);
      if (route.request().url().includes(note)) return filebaseNote.handle(route);
      return route.fulfill({ status: 404, headers: CORS, body: 'not found' });
    });
    await page.route(/^https:\/\/gateway\.pinata\.cloud\//, async (route) => {
      ask(route);
      if (route.request().url().includes(note)) return pinataNote.handle(route);
      return route.fulfill({
        status: 403,
        headers: CORS,
        body: 'For security reasons, HTML content cannot be served through the pinata public gateway.',
      });
    });

    // Arweave: arweave.net serves old.txt.
    const old = arId(bytes(OLD));
    await page.route(/^https:\/\/arweave\.net\//, (route) => {
      ask(route);
      return route.fulfill({
        status: 200,
        headers: { ...CORS, 'content-type': 'text/plain' },
        body: OLD,
      });
    });
    await page.route(/^https:\/\/ardrive\.net\//, (route) => {
      ask(route);
      return route.abort();
    });

    await linked(chain, [
      ['read.txt', `bzz://${reference}/`, bytes(TALK), 'text/plain'],
      ['note.txt', `ipfs://${note}`, bytes(NOTE), 'text/plain'],
      ['page.html', `ipfs://${web}`, bytes(PAGE), 'text/html'],
      ['old.txt', `ar://${old}`, bytes(OLD), 'text/plain'],
    ]);
    chain.step('#0 links read.txt (bzz), note.txt and page.html (ipfs), old.txt (ar)');

    await seededRandom(page);
    await chain.attach(page);
    await serveConfig(page, NO_LISTS);
    await serveDeployment(page, chain.deployment);
    await page.goto('./#/');
    await booted(page);
    // Booting asks no gateway: they're used only when a file stored there is opened.
    expect(asked).toEqual([]);
    chain.step('Open the realm root: no gateway asked');

    // Swarm, with no setup: no offer, read and verified through the Swarm Foundation.
    await press(row(page, 'read.txt').locator('a.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(TALK, { timeout: 20_000 });
    await expect(preview(page).locator('.efs-gateway-offer')).toHaveCount(0);
    expect(asked).toContain('GET api.gateway.ethswarm.org');
    expect(asked).not.toContain('GET bzz.limo');
    chain.step('read.txt: read through the Swarm Foundation with no setup');

    // IPFS: the Preview names the gateway it waits on, then the next one.
    await press(row(page, 'note.txt').locator('a.efs-entry-open'));
    await expect(preview(page)).toContainText(/Fetching from\W+Filebase/, { timeout: 20_000 });
    filebaseNote.release();
    await expect(preview(page)).toContainText(/Trying\W+Pinata/);
    pinataNote.release();
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(NOTE, { timeout: 20_000 });
    chain.step('note.txt: "Fetching from Filebase…", then "Trying Pinata…", then read');

    // No gateway gives page.html: each one named, in plain words; the codes only under details.
    await press(row(page, 'page.html').locator('a.efs-entry-open'));
    const tries = preview(page).locator('.efs-gateway-tries');
    await expect(tries).toContainText('No gateway gave this file:', { timeout: 20_000 });
    await expect(tries.locator('li')).toHaveText([
      /Filebase\W+doesn't have this file\./,
      /Pinata\W+doesn't serve web pages on its free gateway\./,
    ]);
    await expect(tries).not.toContainText('403');
    await expect(tries).not.toContainText('404');
    // The SDK's own attempt list waits under the closed Show details.
    await expect(preview(page).locator('.efs-preview-technical')).toHaveCount(0);
    chain.step("page.html: Filebase doesn't have it; Pinata doesn't serve web pages");

    // Arweave, with no setup.
    await press(row(page, 'old.txt').locator('a.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(OLD, { timeout: 20_000 });
    expect(asked).toContain('GET arweave.net');
    chain.step('old.txt: read through arweave.net with no setup');

    // Settings: by name, with the privacy line; a changed list can be reset to the defaults.
    await openSettings(page);
    const settings = page.locator('wa-drawer.efs-settings');
    await expect(settings.locator('.efs-gateway-privacy')).toContainText(
      'A gateway can see which files you open.',
    );
    const ipfsList = settings.locator('efs-endpoint-list').filter({ hasText: 'IPFS gateways' });
    await expect(ipfsList.locator('li')).toHaveText([/Filebase/, /Pinata/]);
    await expect(
      settings.locator('efs-endpoint-list').filter({ hasText: 'Swarm gateways' }).locator('li'),
    ).toHaveText([/Swarm Foundation/, /bzz\.limo/]);
    await expect(
      settings.locator('efs-endpoint-list').filter({ hasText: 'Arweave gateways' }).locator('li'),
    ).toHaveText([/arweave\.net/, /ArDrive/]);
    const reset = ipfsList.getByRole('button', { name: "Reset to this site's defaults" });
    await expect(reset).toHaveCount(0);
    await press(ipfsList.getByRole('button', { name: /Remove\W+Pinata/ }));
    await expect(ipfsList.locator('li')).toHaveText([/Filebase/]);
    await press(reset);
    await expect(ipfsList.locator('li')).toHaveText([/Filebase/, /Pinata/]);
    chain.step('Settings: the defaults by name, the privacy line, Reset brings them back');

    // Nothing was sent: reads only.
    expect(chain.walletCalls).toEqual([]);
    await chain.idle(500);
  } finally {
    await chain.finish();
  }
});

const SAME_CHIP = 'client-carrier-chip-cached';
const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);

test("a file on IPFS opened twice in one tab: the chip says IPFS both times, where the record keeps it, though the second read comes from the browser's own copy", async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(SAME_CHIP), 'not recorded yet: live only');
  const chain = await testChain(
    SAME_CHIP,
    "anvil #0 (the default view) links note.txt at ipfs://… (Node side, unchecked) beside the fixture seed's files. The site's own IPFS gateway (TEST_CONFIG's, a mock on its origin) serves it.",
  );
  try {
    const note = rawCid(bytes(NOTE));
    const asked: string[] = [];
    await page.route(/^https:\/\/ipfs\.example\.net\//, async (route) => {
      asked.push(new URL(route.request().url()).pathname);
      if (!route.request().url().includes(note)) {
        return route.fulfill({ status: 404, headers: CORS, body: 'not found' });
      }
      return route.fulfill({
        status: 200,
        headers: { ...CORS, 'content-type': 'text/plain' },
        body: NOTE,
      });
    });
    await fixtureAtRoot(chain);
    await linked(chain, [['note.txt', `ipfs://${note}`, bytes(NOTE), 'text/plain']]);
    chain.step('#0 links note.txt at ipfs://');

    await seededRandom(page);
    await chain.attach(page);
    await serveConfig(page, TEST_CONFIG);
    await serveDeployment(page, chain.deployment);
    await page.goto('./#/');
    await booted(page);
    const chip = page.locator('.efs-selected-head:not([hidden]) .efs-preview-carrier');

    await press(row(page, 'note.txt').locator('a.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(NOTE, { timeout: 20_000 });
    await expect(chip).toHaveText('IPFS');
    expect(asked).toHaveLength(1);
    chain.step('note.txt: read through the gateway; the chip says IPFS');

    // Another file, then note.txt again: its bytes come from the SDK's own copy (no gateway asked),
    // and the chip still names where the record keeps them, never "Elsewhere".
    await press(row(page, 'readme.txt').locator('a.efs-entry-open'));
    await expect(chip).toHaveText('On chain');
    await press(row(page, 'note.txt').locator('a.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(NOTE, { timeout: 20_000 });
    await expect(chip).toHaveText('IPFS');
    expect(asked).toHaveLength(1);
    chain.step('readme.txt, then note.txt again: from the cache, and the chip still says IPFS');

    expect(chain.walletCalls).toEqual([]);
    await chain.idle(500);
  } finally {
    await chain.finish();
  }
});
