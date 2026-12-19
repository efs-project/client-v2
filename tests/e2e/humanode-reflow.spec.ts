// The humanode library at phone widths, read from a live local chain (moved from layout.spec.ts).
// Live only for now: its replay missed a read in CI that the lead's recording didn't hold, the
// same class as tree-select (issue 171). Its Firefox and WebKit layout checks wait on issue 171.

import { expect, type Page, test } from '@playwright/test';
import { HUMANODE_CONTENT } from '../../tools/dev/humanode.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

test.skip(
  CHAIN_MODE !== 'live',
  'live only: its reads differ run to run, so replay misses; Firefox and WebKit wait on issue 171',
);
test.skip(({ browserName }) => browserName !== 'chromium', 'the live chain runs in Chromium only');

/** Two frames: what changed before this has been laid out, observed and measured. */
const frames = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );

/**
 * Phones never scroll sideways on the humanode library (WCAG 1.4.10; James, 2026-12-14: "the page
 * scrolls left and right on mobile"). The network indicator was one unwrappable button of 501 px
 * at 390 px (its name, " · Local anvil" at 20ch and the Test network tag): the header now drops
 * the endpoint's words below 48 rem and keeps the indicator's icon and the tag on phones, the
 * name in its accessible name (app.css). The tag shows at every width (PM gate).
 */
const REFLOW = 'client-humanode-reflow';
const HUMANODE_CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({
    ...n,
    testnet: true as const,
    lensList: [
      '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
      '0x90f79bf6eb2c4f870365e785982e1f101e93b906',
    ],
  })),
};
test('320 and 390 px: the humanode library, a file and a poll never scroll sideways; the header keeps the Test network tag', async ({
  page,
}) => {
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(REFLOW, 'The humanode demo seed; a guest at 390 px, then 320 px.');
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    chain.step('The two editors seed the humanode library');
    await chain.attach(page);
    await serveConfig(page, HUMANODE_CONFIG);
    await serveDeployment(page, chain.deployment);
    const indicator = page.locator('efs-network-indicator wa-button');
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      for (const [hash, what] of [
        ['#/humanode/', 'efs-files-listing .efs-entry'],
        ['#/humanode/botkiller.md', 'efs-files-preview'],
        ['#/humanode/talk/view/', 'efs-files-poll'],
      ] as const) {
        if (page.url().includes('#')) {
          await page.evaluate((h) => {
            location.hash = h;
          }, hash);
        } else {
          await page.goto(`./${hash}`);
          await booted(page);
        }
        await expect(page.locator(what).first()).toBeAttached();
        await expect(page.locator('[data-reading]')).toHaveCount(0);
        await frames(page);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
          `${width} px ${hash}`,
        ).toBeLessThanOrEqual(0);
        await expect(indicator.locator('.efs-testnet-tag')).toBeVisible();
        await expect(indicator).toContainText('Testnet');
        const box = await indicator.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
        chain.step(`${width} px ${hash}: no sideways scroll; the Test network tag shows`);
      }
    }
  } finally {
    await chain.finish();
  }
});
