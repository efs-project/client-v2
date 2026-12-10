// A folder's view poll in the real app (docs/design/themes.md): the poll's choice (no votes: the
// curator's first, "Bold") themes the folder's own area only; the poll, its TEST mark and the
// Plain view switch stay in chrome; Plain view turns the theme off for this folder, is remembered
// on this device across a reload, and never touches the wallet or the chain.
//
// The pack (tests/e2e/theme-pack/) is seeded from Node as the two editors, the poll contracts
// included (local chain only). The sanitizer's rules themselves are tested in themes.spec.ts.

import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect as baseExpect, objectLink } from './edit-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

const PACK = new URL('./theme-pack/', import.meta.url).pathname;
// Recording only (never in CI, which replays or runs live): a loaded machine's anvil can take
// minutes to answer the first folder read, so a recording waits longer for each step. Replay and
// live keep the config's expect timeout.
const expect = CHAIN_MODE === 'record' ? baseExpect.configure({ timeout: 180_000 }) : baseExpect;

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const host = (page: Page) => page.locator('efs-files-folder-view');
const plainSwitch = (page: Page) =>
  page.locator('.efs-view-plain').getByRole('checkbox', { name: 'Plain view' });
/** The folder area's border colour: Bold's when themed. */
const border = (page: Page) =>
  page.evaluate(() => {
    const view = document
      .querySelector('efs-files-folder-view')
      ?.shadowRoot?.querySelector('.efs-view');
    return view ? getComputedStyle(view).borderTopColor : 'missing';
  });
const BOLD = 'rgb(10, 20, 30)';
/** The Overview pane's share of the panes' width, side by side (0 when panes are tabs). */
const overviewShare = (page: Page) =>
  page.evaluate(() => {
    const host = document.querySelector('efs-pane-host');
    const pane = host?.querySelector('wa-split-panel .efs-pane[data-view="overview"]');
    if (!host || !pane) return 0;
    return pane.getBoundingClientRect().width / host.getBoundingClientRect().width;
  });
/** Whether the page scrolls sideways. */
const overflows = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
/** The outer divider (Overview | the rest): its own, not the nested split's (a descendant
    locator pierces shadow roots and finds both). */
const divider = (page: Page) =>
  page.locator('efs-pane-host > wa-split-panel[data-depth="0"] > [part~="divider"]');
/** The Entries pane's width in CSS px, side by side (0 when panes are tabs). */
const entriesWidth = (page: Page) =>
  page.evaluate(() => {
    const pane = document.querySelector(
      'efs-pane-host wa-split-panel .efs-pane[data-view="entries"]',
    );
    return pane ? pane.getBoundingClientRect().width : 0;
  });
/** Entries is the list pane: Material 3's fixed pane at large widths, 412 px (25.75rem), or its
    26rem minimum; the pane's border adds a pixel. Themed or plain, the same. */
const LIST_PX = [412, 420] as const;
/** At 1440 px the Overview reads in what Entries and the resting Preview leave (about 0.6). */
const READING = 0.55;

async function open(page: Page, chain: TestChain): Promise<void> {
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto(`./#/${objectLink(chain.ids['pack.gallery'] as string)}`);
  await booted(page);
}

test("the poll's theme styles the folder's area only; Plain view turns it off, remembered, with no wallet", async ({
  page,
}) => {
  // Like mvp-tour's: the seed is two contract deploys and eight saves from Node before the page
  // opens (live and record); replay is quick. A longer --timeout on the command line (a recording
  // on a loaded machine) still applies; the config's timeout is unchanged.
  test.setTimeout(Math.max(120_000, test.info().timeout));
  const chain = await testChain(
    'client-folder-themes',
    'A folder with a view poll over two themes (TEST gate, no votes): Bold applies; Plain view.',
  );
  try {
    await chain.seedPack(PACK);
    chain.step('Editor A seeds the theme gallery: README, themes/, and its view poll (TEST)');
    await open(page, chain);

    // Themed: the curator's first choice, inside the folder's area only.
    await expect(page.locator('.efs-view-caption')).toContainText(/Theme:.*Bold/);
    // Nothing claims a verified person: the curators are made-up accounts, and the location never
    // calls one biomapped (only the SDK may decide that, and nothing here asks it).
    const location = page.locator('wa-breadcrumb:not(.efs-picker-location)');
    await expect(location).toBeVisible();
    await expect(location).not.toContainText(/biomapped/i);
    await expect(host(page)).toHaveAttribute('data-themed', '');
    await expect.poll(() => border(page)).toBe(BOLD);
    // The theme's url("grid.svg") is the verified file, as a data: URL; its made-up cost is not.
    const inside = await page.evaluate(() => {
      const root = document.querySelector('efs-files-folder-view')?.shadowRoot;
      const list = root?.querySelector('.efs-view-list');
      const view = root?.querySelector('.efs-view');
      return {
        list: list ? getComputedStyle(list).backgroundImage : 'missing',
        after: view ? getComputedStyle(view, '::after').content : 'missing',
      };
    });
    expect(inside.list).toContain('data:image/svg+xml');
    expect(inside.after).toMatch(/^(none|normal)$/);
    await expect(page.locator('.efs-view-dropped')).toBeVisible();
    // The README and the list are in the themed area; the poll and its TEST mark are not.
    await expect(host(page).locator('.efs-readme-body')).toContainText('Theme gallery');
    await expect(host(page).locator('.efs-view-item')).not.toHaveCount(0);
    // The SDK's label is TEST; the badge says it in words (files.poll.mark.test).
    await expect(page.locator('efs-files-poll .efs-poll-mark-result')).toHaveText('Test');
    expect(
      await page.evaluate(
        () =>
          !!document.querySelector('efs-files-poll') &&
          !document
            .querySelector('efs-files-folder-view')
            ?.contains(document.querySelector('efs-files-poll')),
      ),
    ).toBe(true);
    chain.step('Bold themes the folder area; the poll (TEST) and the switch are in chrome');

    // Wide: with nothing previewed (the link is the folder's), Entries keeps its list width and
    // the Overview, where the folder's area is, reads in the rest; the poll stays outside the box.
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect.poll(() => overviewShare(page)).toBeGreaterThan(READING);
    expect(await entriesWidth(page)).toBeGreaterThanOrEqual(LIST_PX[0]);
    expect(await entriesWidth(page)).toBeLessThanOrEqual(LIST_PX[1]);
    expect(await overflows(page)).toBe(false);
    await expect(host(page)).toHaveAttribute('data-themed', '');
    expect(
      await page.evaluate(
        () =>
          !document
            .querySelector('efs-files-folder-view')
            ?.contains(document.querySelector('efs-files-poll')),
      ),
    ).toBe(true);
    chain.step('At 1440 px Entries keeps its list width and the themed folder reads in the rest');

    // Plain view: off for this folder, at once, with nothing sent and no wallet asked.
    const wallet = chain.walletCalls.length;
    const sends = chain.rpcSends.length;
    await plainSwitch(page).check();
    await expect(host(page)).not.toHaveAttribute('data-themed', '');
    await expect.poll(() => border(page)).not.toBe(BOLD);
    await expect(page.locator('.efs-view-caption')).toContainText(/Plain view/);
    // Not themed: the same widths (a theme never changes the layout).
    await expect.poll(() => overviewShare(page)).toBeGreaterThan(READING);
    expect(await entriesWidth(page)).toBeLessThanOrEqual(LIST_PX[1]);
    chain.step('Plain view turns the theme off');

    // Remembered on this device: still plain after a reload.
    await page.reload();
    await booted(page);
    await expect(plainSwitch(page)).toBeChecked();
    await expect(host(page)).not.toHaveAttribute('data-themed', '');
    await expect(page.locator('.efs-view-caption')).toContainText(/Plain view/);
    chain.step('After a reload the folder is still plain');

    // And back.
    await plainSwitch(page).uncheck();
    await expect(host(page)).toHaveAttribute('data-themed', '');
    await expect.poll(() => border(page)).toBe(BOLD);
    await expect.poll(() => overviewShare(page)).toBeGreaterThan(READING);

    // The person's own divider wins: moved by the keyboard (10% a press, from about 60%), it
    // stays put when the theme goes off and on again.
    await divider(page).focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(() => overviewShare(page)).toBeLessThan(0.45);
    const moved = await overviewShare(page);
    expect(moved).toBeGreaterThan(0.3);
    await plainSwitch(page).check();
    await expect(host(page)).not.toHaveAttribute('data-themed', '');
    expect(Math.abs((await overviewShare(page)) - moved)).toBeLessThan(0.01);
    await plainSwitch(page).uncheck();
    await expect(host(page)).toHaveAttribute('data-themed', '');
    expect(Math.abs((await overviewShare(page)) - moved)).toBeLessThan(0.01);
    chain.step('A divider the person moved stays where they put it');

    // 1024 px: too narrow for three panes side by side, so they are tabs. The Overview's tab shows
    // the folder still themed and confined, with nothing scrolling sideways.
    await page.setViewportSize({ width: 1024, height: 768 });
    await press(page.getByRole('tab', { name: 'Overview' }));
    await expect(host(page)).toBeVisible();
    await expect(host(page)).toHaveAttribute('data-themed', '');
    await expect.poll(() => overflows(page)).toBe(false);
    const box = await host(page).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 1024).toBe(true);
    expect(chain.walletCalls.length).toBe(wallet);
    expect(chain.rpcSends.length).toBe(sends);
    expect(chain.walletCalls).toEqual([]);
    chain.step('Turning Plain view off themes it again; no wallet call, nothing sent');

    // The operator's start link (efs.config.json `home`): a fresh load of the bare address opens
    // that folder on its Overview, the poll in view, still at 1024 px where the panes are tabs
    // (PM, 2026-12-08). Every other folder link keeps opening on Entries (above, Overview pressed).
    await serveConfig(page, {
      ...TEST_CONFIG,
      home: `#/${objectLink(chain.ids['pack.gallery'] as string)}`,
    });
    await page.goto('./');
    await booted(page);
    await expect(page).toHaveURL(/#\/~efs\/o\/0x[0-9a-f]{64}$/);
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByRole('region', { name: 'Poll' })).toBeVisible();
    expect(chain.walletCalls).toEqual([]);
    chain.step('The start link, loaded fresh: the folder opens on its Overview, the poll in view');
  } finally {
    await chain.finish();
  }
});
