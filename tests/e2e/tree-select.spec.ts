// The folder tree marks exactly one row current (James, 2026-12-14: two rows highlighted at once).
// Opening a shared path puts it first among its siblings (opened paths, then the marked ones), so
// the rows below move. Each row's element must move with its key, and its selected state is set
// from the place on screen at every render: Web Awesome's own click selection lives on the
// element, so an element reused for another row carried it there before.
//
// The humanode demo seed: humanode/ holds four marked sub-paths (start-here, themes, front-pages,
// getting-started, in the test seed). Clicking one that is not first moves it to the top.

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
/** The keys of every selected row, by the element's own state (what Web Awesome draws). */
const selectedKeys = (page: Page) =>
  tree(page)
    .locator('wa-tree-item')
    .evaluateAll((items) =>
      items
        .filter((i) => (i as HTMLElement & { selected: boolean }).selected)
        .map((i) => (i as HTMLElement).dataset.key),
    );

test('the tree marks one row current: clicking a path that moves to the top leaves no other row selected', async ({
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
    chain.step('#/humanode/: its row alone is selected');

    // front-pages is not first under humanode/: opened, it moves to the top, and the rows below move.
    await press(pages.locator(':scope > .efs-tree-label'));
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/humanode/front-pages/');
    await expect(
      tree(page).locator('wa-tree-item[data-open="humanode"] > wa-tree-item').first(),
    ).toHaveAttribute('data-open', 'humanode/front-pages');
    await expect.poll(() => selectedKeys(page)).toEqual(['path:humanode/front-pages']);
    await expect(tree(page).locator('wa-tree-item[aria-selected="true"]')).toHaveCount(1);
    chain.step('Click front-pages in the tree: it moves first and is the one row selected');

    // Back by the browser: the place on screen decides again.
    await page.goBack();
    await expect.poll(() => page.evaluate(() => location.hash)).toBe('#/humanode/');
    await expect.poll(() => selectedKeys(page)).toEqual(['path:humanode']);
    chain.step('Back: humanode/ is the one row selected');
  } finally {
    await chain.finish();
  }
});
