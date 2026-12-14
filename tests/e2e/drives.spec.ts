// Chains as drives: every network the site sets up is a drive at the top of the folder tree, named
// by its label, and the first crumb of the location bar names the drive in view, with a drive menu.
// One drive is open at a time; another opens by going to its root. Two full EFS networks, each an
// @efs/fixture chain with its own deployment: the test network (anvil, as every live case) and a
// second one on a dev chain id, its own RPC origin and deployment document.
//
// - Going back to a drive is instant: its pinned session is kept (shell/reader-state.ts, the
//   reader pool), so the page fetches neither its deployment document nor its pin reads again
//   (eth_chainId, eth_getStorageAt), as the RPC log shows.
// - Nothing of one drive shows under the other: the second drive has no docs/ folder, and neither
//   its listing nor its tree shows the first's.
// - A save still open on one drive is one line on the other ("1 open on Testnet"), linking back,
//   where the banner lists it in full (PM ruling).
//
// Live only: replay has no transcript of the second chain (the page reaches it through a route of
// its own, forwarded here).

import { AxeBuilder } from '@axe-core/playwright';
import type { FixtureChain } from '@efs/fixture';
import { type Page, test } from '@playwright/test';
import { CHAIN_IDS } from '../../tools/dev/identity.ts';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, save, sendRequests } from './edit-support.ts';
import {
  dialog,
  entries,
  fixtureAtRoot,
  row,
  send,
  treeAsColumn,
  withDocs,
} from './folder-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: the second chain is not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'the live chain runs in Chromium only');

const SECOND_RPC = /^https:\/\/rpc2\.example\.net\//;
const FIRST_RPC = /^https:\/\/rpc\.example\.net\//;
const SECOND_LABEL = 'Second drive';
/** A dev chain id (never a real network's), not the count-chain case's. */
const SECOND_CHAIN_ID = CHAIN_IDS.first + 1;
/** 150 KiB: a content part, then the name (two approvals). */
const TWO_PARTS = Buffer.from(`${'y'.repeat(150 * 1024 - 1)}\n`);

async function startSecond(): Promise<FixtureChain> {
  const { startFixtureChain } = await import('@efs/fixture');
  return startFixtureChain({
    chainId: SECOND_CHAIN_ID,
    ...(process.env.ANVIL_PATH ? { anvilPath: process.env.ANVIL_PATH } : {}),
  });
}

/** The test network as every case has it, and the second one beside it. */
function configWith(second: FixtureChain) {
  const ledger = String((second.deployment as { ledger: string }).ledger).toLowerCase();
  return {
    ...TEST_CONFIG,
    networks: [
      ...TEST_CONFIG.networks,
      {
        id: 'second',
        label: SECOND_LABEL,
        chainId: second.chainId,
        shortName: 'two',
        core: ledger,
        deployment: 'deployments/second.json',
        release: 'deployments/second-release.json',
        rpcs: [{ url: 'https://rpc2.example.net/', label: 'Second RPC' }],
        ipfsGateways: [],
        arweaveGateways: [],
        swarmGateways: [],
      },
    ],
  };
}

interface Log {
  /** JSON-RPC methods the page asked of each network, in order. */
  readonly first: string[];
  readonly second: string[];
  /** Deployment documents fetched, by path. */
  readonly deployments: string[];
}

const methodsOf = (body: string | null): string[] => {
  try {
    const parsed = JSON.parse(body ?? 'null') as unknown;
    return ([parsed].flat() as { method?: string }[]).flatMap((r) => (r?.method ? [r.method] : []));
  } catch {
    return [];
  }
};

/** Opens the test network's root with both drives set up; the second chain answers its own RPC. */
async function open(page: Page, chain: TestChain, second: FixtureChain): Promise<Log> {
  const log: Log = { first: [], second: [], deployments: [] };
  await fixtureAtRoot(chain);
  // The drives are in the tree: a column at 93 rem (narrower, a drawer).
  await treeAsColumn(page);
  page.on('request', (r) => {
    const url = r.url();
    if (FIRST_RPC.test(url)) log.first.push(...methodsOf(r.postData()));
    if (/\/deployments\/[a-z]+\.json$/.test(url)) log.deployments.push(new URL(url).pathname);
  });
  await chain.attach(page);
  // Through serveConfig: the test network's core follows the deployment served below (TEST_CONFIG
  // names the SDK's recorded ledger, which the vendored fixture chain does not deploy at).
  await serveConfig(page, configWith(second));
  await serveDeployment(page, chain.deployment);
  await page.route(/\/deployments\/second\.json$/, (route) =>
    route.fulfill({ contentType: 'application/json', body: JSON.stringify(second.deployment) }),
  );
  await page.route(SECOND_RPC, async (route) => {
    const body = route.request().postData() ?? 'null';
    log.second.push(...methodsOf(body));
    try {
      const answer = await fetch(second.rpcUrl, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body,
      });
      await route.fulfill({ json: JSON.parse(await answer.text()) });
    } catch {
      await route.abort('failed').catch(() => undefined);
    }
  });
  await page.goto('./#/');
  await booted(page);
  return log;
}

const tree = (page: Page) => page.locator('efs-files-tree');
const treeItem = (page: Page, name: string) =>
  tree(page).locator(`wa-tree-item[data-name="${name}"]`);
const firstCrumb = (page: Page) => page.locator('efs-files-view wa-breadcrumb-item').first();
const driveMenu = (page: Page) => firstCrumb(page).locator('wa-dropdown.efs-drive-menu');
const hash = (page: Page) => new URL(page.url()).hash;

test('two drives: both in the tree and the drive menu, nothing of one under the other, and back is instant', async ({
  page,
}) => {
  test.setTimeout(Math.max(150_000, test.info().timeout));
  const chain = await testChain(
    'client-drives',
    'Two networks as drives: the test network (with docs/) and a second fixture chain (without).',
  );
  let second: FixtureChain | undefined;
  try {
    second = await startSecond();
    await withDocs(chain);
    const log = await open(page, chain, second);

    // The drive in view is the root, named by its network's label; the other is beside it.
    await expect(row(page, 'docs')).toBeVisible();
    await expect(tree(page).locator('wa-tree-item.efs-drive-in-view')).toHaveAttribute(
      'data-name',
      'Testnet',
    );
    await expect(treeItem(page, SECOND_LABEL)).toHaveClass(/efs-drive/);
    await expect(treeItem(page, 'docs')).toBeVisible();
    await expect(firstCrumb(page).locator(':scope > span[translate="no"]')).toHaveText('Testnet');
    await expect(driveMenu(page).locator('wa-dropdown-item')).toHaveCount(2);
    const axe = await new AxeBuilder({ page })
      .include('efs-files-tree')
      .include('efs-files-view wa-breadcrumb')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    chain.step('The test network open: its root is "Testnet", the second drive beside it');

    // Open the second drive from the tree: its own root, and nothing of the first's.
    await press(treeItem(page, SECOND_LABEL).locator('span.efs-tree-label'));
    await expect.poll(() => hash(page)).toBe('#two/');
    await expect(tree(page).locator('wa-tree-item.efs-drive-in-view')).toHaveAttribute(
      'data-name',
      SECOND_LABEL,
    );
    // Its root is its own shared root, which nothing names on a bare fixture chain (the seed's
    // files are in its seeded Directory): empty, and none of the first drive's docs/.
    await expect(entries(page).locator('p.efs-entries-notice')).toHaveText('This folder is empty.');
    await expect(row(page, 'docs')).toHaveCount(0);
    // Its tree's root is read (a leaf: nothing is marked there), and no docs/ below it.
    await expect(tree(page).locator('.efs-tree-reading:visible')).toHaveCount(0);
    await expect(treeItem(page, 'docs')).toHaveCount(0);
    await expect(treeItem(page, 'Testnet')).toBeVisible();
    // Focus follows the choice to the new drive's node (the tree it was in is drawn again).
    await expect(tree(page).locator('wa-tree-item.efs-drive-in-view')).toBeFocused();
    expect(log.second).toContain('eth_chainId');
    expect(log.deployments.filter((d) => d.endsWith('/second.json'))).toHaveLength(1);
    chain.step('Second drive from the tree: its root, no docs/ in its listing or tree');

    // Back by the drive menu: in view at once from the pool, with no open or pin again.
    const before = { first: log.first.length, deployments: log.deployments.length };
    await press(driveMenu(page).locator('wa-button.efs-drive-menu-button'));
    await press(driveMenu(page).locator('wa-dropdown-item[value="testnet"]'));
    await expect.poll(() => hash(page)).toBe('#/');
    await expect(row(page, 'docs')).toBeVisible();
    await expect(treeItem(page, 'docs')).toBeVisible();
    await expect(treeItem(page, SECOND_LABEL)).toBeVisible();
    await expect(driveMenu(page).locator('wa-button.efs-drive-menu-button')).toBeFocused();
    const again = log.first.slice(before.first);
    expect(again, 'no pin read again').not.toContain('eth_chainId');
    expect(again, 'no pin read again').not.toContain('eth_getStorageAt');
    expect(log.deployments.slice(before.deployments), 'no deployment fetched again').toEqual([]);
    chain.step('Back to Testnet by the drive menu: no deployment fetch, no pin read');
  } finally {
    await second?.stop();
    await chain.finish();
  }
});

test('a save open on one drive is a line on the other, "1 open on Testnet", linking back to it', async ({
  page,
}) => {
  test.setTimeout(Math.max(150_000, test.info().timeout));
  const chain = await testChain(
    'client-drives-banner',
    'Upload big.txt (two parts) on the test network as anvil #6, part 2 declined: PARTIAL. On the second drive the banner says 1 open on Testnet, linking back.',
  );
  let second: FixtureChain | undefined;
  try {
    second = await startSecond();
    await open(page, chain, second);
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
      /Your wallet is on .*Testnet/,
    );
    await page.keyboard.press('Escape');
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({ name: 'big.txt', mimeType: 'text/plain', buffer: TWO_PARTS });
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    chain.refuseSend(2);
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(2);
    await expect(save(page, 'declined')).toBeVisible();
    chain.step('Upload on Testnet: part 1 sent, part 2 declined (PARTIAL)');

    await press(treeItem(page, SECOND_LABEL).locator('span.efs-tree-label'));
    await expect.poll(() => hash(page)).toBe('#two/');
    const line = page.locator('efs-saves-banner .efs-save-elsewhere');
    await expect(line).toHaveText(/^\W*1\W* open on \W*Testnet\W*$/);
    await expect(line.locator('a')).toHaveAttribute('href', '#/');
    // The drive in view lists only its own (none): the other's save is that one line.
    await expect(page.locator('efs-saves-banner .efs-save')).toHaveCount(0);
    chain.step('Second drive: the banner says "1 open on Testnet", linking to it');

    await press(line.locator('a'));
    await expect.poll(() => hash(page)).toBe('#/');
    // As the journal has it (as after a reload): partly saved, to continue or stop.
    await expect(page.locator('efs-saves-banner .efs-save')).toContainText(/Partially saved/);
    await expect(line).toHaveCount(0);
    chain.step('Its link: back on Testnet, the save in full, no line');
  } finally {
    await second?.stop();
    await chain.finish();
  }
});
