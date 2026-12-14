// The folder tree marks exactly one row current, and opening a row never moves it (James,
// 2026-12-14: two rows highlighted at once, history and cypherpunk swapped). Opened paths were
// listed before the marked ones, so an opened row jumped to the top of its siblings and an element
// reused for another row carried Web Awesome's click selection there. Now siblings keep their
// listed order whatever is open; each row's element moves with its key, and its selected state is
// set from the place on screen at every render.
//
// The humanode demo seed: humanode/ holds four marked sub-paths (start-here, themes, front-pages,
// getting-started, in the test seed).

import { existsSync } from 'node:fs';
import { type Page, test } from '@playwright/test';
import { HUMANODE_CONTENT } from '../../tools/dev/humanode.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect } from './edit-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

/** The seed's curators (anvil #1 and #3): the site's lens list, as `pnpm demo:humanode` sets it. */
const CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({
    ...n,
    lensList: [
      '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
      '0x90f79bf6eb2c4f870365e785982e1f101e93b906',
    ],
  })),
};
const NAME = 'client-tree-one-selected';
const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);

const tree = (page: Page) => page.locator('efs-files-tree');
const pathRow = (page: Page, words: string) =>
  tree(page).locator(`wa-tree-item[data-action="path"][data-open="${words}"]`);
/** The order of the path rows directly under a row (the drive's root, or a path). */
const childOrder = (page: Page, parent: string) =>
  tree(page)
    .locator(`${parent} > wa-tree-item[data-action="path"]`)
    .evaluateAll((items) => items.map((i) => (i as HTMLElement).dataset.open));
const ROOT = 'wa-tree-item.efs-drive-in-view';
const HUMANODE = 'wa-tree-item[data-open="humanode"]';
/** The keys of every selected row, by the element's own state (what Web Awesome draws). */
const selectedKeys = (page: Page) =>
  tree(page)
    .locator('wa-tree-item')
    .evaluateAll((items) =>
      items
        .filter((i) => (i as HTMLElement & { selected: boolean }).selected)
        .map((i) => (i as HTMLElement).dataset.key),
    );

test('the tree marks one row current, and opening a row leaves its siblings in their order', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(NAME), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(NAME, 'The humanode demo seed; a guest at 1600 px uses the tree.');
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    chain.step('The two editors seed the humanode library');
    await chain.attach(page);
    await serveConfig(page, CONFIG);
    await serveDeployment(page, chain.deployment);
    // Wide enough for the tree to sit beside the panes (wa-page's mobile breakpoint is 93rem).
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('./#/humanode/');
    await booted(page);
    const pages = pathRow(page, 'humanode/front-pages');
    await expect(pages).toBeVisible();
    await expect.poll(() => selectedKeys(page)).toEqual(['path:humanode']);
    await expect.poll(() => childOrder(page, HUMANODE)).toContain('humanode/front-pages');
    const roots = await childOrder(page, ROOT);
    const below = await childOrder(page, HUMANODE);
    expect(below.indexOf('humanode/front-pages')).toBeGreaterThan(0);
    chain.step('#/humanode/: its row alone is selected');

    // front-pages is not first under humanode/: opened, it stays where it is listed.
    await press(pages.locator(':scope > .efs-tree-label'));
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/humanode/front-pages/');
    await expect.poll(() => selectedKeys(page)).toEqual(['path:humanode/front-pages']);
    await expect(tree(page).locator('wa-tree-item[aria-selected="true"]')).toHaveCount(1);
    expect(await childOrder(page, HUMANODE)).toEqual(below);
    expect(await childOrder(page, ROOT)).toEqual(roots);
    chain.step('Click front-pages in the tree: it is the one row selected, and no row moved');

    // The last path at the root, opened: it stays last.
    const last = roots.at(-1) as string;
    await press(pathRow(page, last).locator(':scope > .efs-tree-label'));
    await expect.poll(() => page.evaluate(() => location.hash)).toBe(`#/${last}/`);
    await expect.poll(() => selectedKeys(page)).toEqual([`path:${last}`]);
    expect(await childOrder(page, ROOT)).toEqual(roots);
    chain.step('Click the last path at the root: it is the one row selected, and no row moved');

    // Back twice by the browser: the place on screen decides again.
    await page.goBack();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/humanode/front-pages/');
    await page.goBack();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/humanode/');
    await expect.poll(() => selectedKeys(page)).toEqual(['path:humanode']);
    expect(await childOrder(page, ROOT)).toEqual(roots);
    chain.step('Back twice: humanode/ is the one row selected');
  } finally {
    await chain.finish();
  }
});
