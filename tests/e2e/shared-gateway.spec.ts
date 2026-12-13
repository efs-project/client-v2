// A shared path gateway serves every site it hosts from one origin, so there the app runs
// read-only (docs/design/offline-brief.md §2): settings last for the tab, nothing is stored, no
// wallet is touched, and saving points to an isolated copy. The prefix servers in
// playwright.config.ts are exactly those shapes, on an IP host: an IPFS path gateway
// (`/ipfs/<cid>/deep/path/`) and a Swarm (Bee) one serving the app as a collection
// (`/bzz/<ref>/`, docs/design/hosting-swarm.md).
// Also: the install manifest is linked only on the operator's stable origin (§7).

import { link } from '@efs/sdk';
import { expect, type Page, test } from '@playwright/test';
import { PREFIX, SWARM_PREFIX } from '../../playwright.config.ts';
import { choose, press } from './press.ts';
import {
  booted,
  buttonSeen,
  openSettings,
  recordButton,
  replayRpc,
  serveConfig,
  serveDeployment,
  TEST_CONFIG,
  transcript,
  trapWallet,
  walletTouches,
} from './support.ts';

const AT = `http://127.0.0.1:${process.env.EFS_E2E_PREFIX_PORT ?? 41731}${PREFIX}`;
const SWARM_AT = `http://127.0.0.1:${process.env.EFS_E2E_SWARM_PORT ?? 41732}${SWARM_PREFIX}`;
/** Both shared gateway shapes: what holds on one holds on the other. */
const GATEWAYS = [
  ['IPFS', AT],
  ['Swarm', SWARM_AT],
] as const;
const html = (page: Page) => page.locator('html');

const stored = (page: Page) =>
  page.evaluate(async () => ({
    databases: 'databases' in indexedDB ? (await indexedDB.databases()).map((d) => d.name) : [],
    localStorage: localStorage.length,
  }));

for (const [kind, at] of GATEWAYS) {
  test(`settings last for the tab on a shared ${kind} gateway, and nothing is stored`, async ({
    page,
  }) => {
    await page.goto(`${at}#/~efs/app/files/`);
    await booted(page);
    await openSettings(page);
    await expect(page.locator('[data-section="data"]')).toContainText(
      'served from a shared gateway (IPFS or Swarm)',
    );
    await choose(
      page.locator('wa-select[label="Theme"]'),
      page.locator('wa-option[value="paper"]'),
    );
    await expect(html(page)).toHaveClass(/\befs-theme-paper\b/);
    // Applied for this tab, written nowhere: no settings database, no appearance mirror.
    expect(await stored(page)).toEqual({ databases: [], localStorage: 0 });
    await page.reload();
    await booted(page);
    await expect(html(page)).toHaveClass(/\befs-theme-cypher\b/);
  });

  test(`Connect on a shared ${kind} gateway explains why saving is off and touches no wallet`, async ({
    page,
  }) => {
    await trapWallet(page);
    await page.goto(`${at}#/~efs/app/files/`);
    await booted(page);
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    const dialog = page.locator('wa-dialog.efs-wallet-dialog');
    await expect(dialog).toContainText("Saving is off on this copy: it's served from a shared");
    // An IP-address host can't carry a subdomain copy, and no copy is configured: no link.
    await expect(dialog.locator('a.efs-shared-isolated')).toHaveCount(0);
    await expect(dialog).toContainText('open this app from its own address');
    expect(await walletTouches(page)).toEqual([]);
  });
}

test("a shared gateway's Preview reads, offers the configured isolated copy instead of Edit, and opens no journal", async ({
  page,
}) => {
  await trapWallet(page);
  await serveConfig(page, { ...TEST_CONFIG, delivery: { isolatedCopy: 'https://efs.example/' } });
  await serveDeployment(page);
  const replay = await replayRpc(page, ['pin-verified', 'open-inline']);
  const { ids } = transcript('open-inline');
  const file = link({ kind: 'object', subject: ids.file as `0x${string}` });
  await page.goto(`${AT}#/${file}`);
  await booted(page);
  const preview = page.locator('efs-files-preview');
  await expect(preview.locator('.efs-preview-text')).toHaveText('Meeting at 10:00.\n');
  await expect(preview.locator('wa-button.efs-edit-start')).toHaveCount(0);
  await expect(preview.locator('a.efs-shared-isolated')).toHaveAttribute(
    'href',
    'https://efs.example/',
  );
  expect(await stored(page)).toEqual({ databases: [], localStorage: 0 });
  expect(await walletTouches(page)).toEqual([]);
  expect(replay.misses).toEqual([]);
});

// Each case gets a fresh page: a config fetched once may be served from the browser's memory
// cache on the next navigation, past the test's route.
test('no delivery config: no install manifest', async ({ page }) => {
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
});

test('this origin named as the stable origin: the manifest is linked, with the fixed id', async ({
  page,
  baseURL,
}) => {
  await serveConfig(page, {
    ...TEST_CONFIG,
    delivery: { stableOrigin: new URL(baseURL as string).origin },
  });
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(1);
  const body = await page.evaluate(async () => {
    const href = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.href ?? '';
    return (await fetch(href)).json();
  });
  expect(body).toMatchObject({ id: '/', scope: './', start_url: './' });
});

test('another origin named as the stable origin: no manifest here', async ({ page }) => {
  await serveConfig(page, { ...TEST_CONFIG, delivery: { stableOrigin: 'https://efs.example' } });
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
});

test('a shared gateway never links the manifest, even if config names its origin', async ({
  page,
}) => {
  await serveConfig(page, { ...TEST_CONFIG, delivery: { stableOrigin: new URL(AT).origin } });
  await page.goto(`${AT}#/~efs/app/files/`);
  await booted(page);
  await expect(page.locator('link[rel="manifest"]')).toHaveCount(0);
});

for (const [kind, at] of GATEWAYS) {
  test(`a shared ${kind} gateway never restores a remembered wallet: no wallet is touched`, async ({
    page,
  }) => {
    // Even with a remembered connection in this origin's storage (another site on the gateway
    // could write one), the app reads none there and asks no wallet.
    await page.addInitScript(() =>
      localStorage.setItem('efs-wallet', JSON.stringify({ rdns: 'test.wallet' })),
    );
    await trapWallet(page);
    await recordButton(page);
    await page.goto(`${at}#/~efs/app/files/`);
    await booted(page);
    await expect(page.locator('efs-wallet wa-button.efs-wallet-button')).toHaveAttribute(
      'data-status',
      'DISCONNECTED',
    );
    // "Connect" from the first render, never "Reconnecting": the remembered key was never read.
    expect(await buttonSeen(page)).toEqual(['DISCONNECTED:Connect']);
    expect(await walletTouches(page)).toEqual([]);
  });
}
