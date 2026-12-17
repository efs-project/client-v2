// The header's community links (shell/community-links.ts): EFS on Discord, X and GitHub, just
// before Connect on every page. Where the header has room, an icon link each, named and with a
// tooltip; narrower (app.css, the header's width under 58rem), one Community button whose menu
// lists the three. Each opens in a new tab with no referrer and no handle back on this page. Never
// followed here: the suite touches no outside site (any request to one fails the test).
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { press } from './press.ts';
import {
  booted,
  recordRequests,
  replayRpc,
  serveConfig,
  serveDeployment,
  TEST_CONFIG,
} from './support.ts';

const LINKS = [
  { id: 'discord', name: 'EFS on Discord', href: 'https://discord.gg/yREVdeC5U5' },
  { id: 'x', name: 'EFS on X', href: 'https://x.com/efs_project' },
  { id: 'github', name: 'EFS on GitHub', href: 'https://github.com/efs-project' },
] as const;

const OUTSIDE = /^https:\/\/([^/]*\.)?(discord\.gg|x\.com|github\.com)\//;

/** Refuses any request to the linked sites, and returns every request the page makes. */
async function noOutsideSites(page: Page): Promise<URL[]> {
  await page.context().route(OUTSIDE, (route) => route.abort());
  return recordRequests(page);
}

const outsideRequests = (urls: readonly URL[]) => urls.filter((u) => OUTSIDE.test(u.href));

/** The anchor Web Awesome draws inside a link's host (wa-button or wa-dropdown-item). */
const anchorOf = (host: ReturnType<Page['locator']>) =>
  host.evaluate((el) => {
    const a = el.shadowRoot?.querySelector('a');
    return a
      ? {
          href: a.getAttribute('href'),
          target: a.getAttribute('target'),
          rel: a.getAttribute('rel'),
        }
      : undefined;
  });

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const scheme of ['light', 'dark'] as const) {
  test(`1280 px (${scheme}): three named icon links just before Connect, each with its tooltip, opening a new tab with no referrer`, async ({
    page,
  }, info) => {
    const requests = await noOutsideSites(page);
    await page.emulateMedia({ colorScheme: scheme });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto('./#/~efs/app/files/');
    await booted(page);
    const header = page.getByRole('banner');
    await expect(header.getByRole('button', { name: 'Community' })).toBeHidden();
    const xs: number[] = [];
    for (const link of LINKS) {
      const a = header.getByRole('link', { name: link.name, exact: true });
      await expect(a).toBeVisible();
      const host = page.locator(`wa-button.efs-community-link[data-community="${link.id}"]`);
      expect(await anchorOf(host), link.name).toEqual({
        href: link.href,
        target: '_blank',
        rel: 'noopener noreferrer',
      });
      const box = await a.boundingBox();
      expect(
        Math.min(box?.width ?? 0, box?.height ?? 0),
        `${link.name}: 24 px a side`,
      ).toBeGreaterThanOrEqual(24);
      xs.push(box?.x ?? Number.NaN);
      // Its tooltip says the same, on focus.
      await a.focus();
      const tip = page.locator(`wa-tooltip[for="${await host.getAttribute('id')}"]`);
      await expect(tip).toHaveAttribute('open', '');
      await expect(tip).toHaveText(link.name);
    }
    await page.keyboard.press('Escape');
    // In order, and just before Connect.
    const wallet = await page.locator('efs-wallet wa-button.efs-wallet-button').boundingBox();
    const order = [...xs, wallet?.x ?? Number.NaN];
    expect(order, 'Discord, X, GitHub, then Connect').toEqual([...order].sort((a, b) => a - b));
    expect(await noSidewaysScroll(page)).toBeLessThanOrEqual(0);
    await page.locator('.efs-wordmark').hover();
    await page.screenshot({
      path: info.outputPath(`header-1280-${scheme}.png`),
      clip: { x: 0, y: 0, width: 1280, height: 120 },
    });
    expect(outsideRequests(requests), 'no request to the linked sites').toEqual([]);
  });
}

test('320 px: one Community button opens a menu of the three links; the header stays one row and nothing scrolls sideways', async ({
  page,
}, info) => {
  const requests = await noOutsideSites(page);
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  const header = page.getByRole('banner');
  for (const link of LINKS) {
    await expect(header.getByRole('link', { name: link.name })).toBeHidden();
  }
  const button = header.getByRole('button', { name: 'Community', exact: true });
  await expect(button).toBeVisible();
  const at = await button.boundingBox();
  expect(
    Math.min(at?.width ?? 0, at?.height ?? 0),
    'Community, 24 px a side',
  ).toBeGreaterThanOrEqual(24);
  // One row: Community beside the logo, Connect and Settings.
  const middle = async (selector: string) => {
    const box = await page.locator(selector).first().boundingBox();
    return (box?.y ?? 0) + (box?.height ?? 0) / 2;
  };
  const logo = await middle('.efs-wordmark');
  for (const selector of [
    '.efs-community-menu-button',
    'efs-wallet wa-button.efs-wallet-button',
    '.efs-settings-button',
  ]) {
    expect(
      Math.abs((await middle(selector)) - logo),
      `${selector} beside the logo`,
    ).toBeLessThanOrEqual(4);
  }
  expect(await noSidewaysScroll(page)).toBeLessThanOrEqual(0);

  await press(button);
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  // The items are the menu's slotted children (its role="menu" box is in the dropdown's shadow).
  const items = page.locator('wa-dropdown.efs-community-menu').getByRole('menuitem');
  await expect(items).toHaveText(LINKS.map((l) => l.name));
  for (const [i, link] of LINKS.entries()) {
    const item = page.locator(`wa-dropdown-item[data-community="${link.id}"]`);
    expect(await anchorOf(item), link.name).toEqual({
      href: link.href,
      target: '_blank',
      rel: 'noopener noreferrer',
    });
    await expect(item.locator('wa-icon')).toBeVisible();
    const box = await items.nth(i).boundingBox();
    expect(
      Math.min(box?.width ?? 0, box?.height ?? 0),
      `${link.name}: 24 px a side`,
    ).toBeGreaterThanOrEqual(24);
    // Inside the window.
    expect(
      (box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= 320,
      `${link.name} in view`,
    ).toBe(true);
  }
  expect(await noSidewaysScroll(page), 'menu open: no sideways scroll').toBeLessThanOrEqual(0);
  await page.screenshot({ path: info.outputPath('header-320-menu.png') });
  const axe = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    axe.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`),
    'axe, menu open',
  ).toEqual([]);
  // Escape closes it, and focus is back on the button.
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(button).toBeFocused();
  expect(outsideRequests(requests), 'no request to the linked sites').toEqual([]);
});

/** TEST_CONFIG's network, marked a public test network: the header's widest verified state. */
const TESTNET_CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({ ...n, testnet: true as const })),
};

// The phone header is one row in both looks with a public test network. The cypher (dark) look's
// monospace Test network tag is the widest (92 px in WebKit, 79 in the light look): on main and
// on da2e3fb1 the row wrapped under the logo in WebKit at 320 and 390 px (PM, 2026-12-17).
for (const scheme of ['light', 'dark'] as const) {
  test(`320 and 390 px (${scheme}), a public test network: the header is one row, the Test network tag shown`, async ({
    page,
  }, info) => {
    const requests = await noOutsideSites(page);
    await page.emulateMedia({ colorScheme: scheme });
    await serveConfig(page, TESTNET_CONFIG);
    await serveDeployment(page);
    await replayRpc(page, ['pin-verified']);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('./#/~efs/app/files/');
    await booted(page);
    const indicator = page.locator('efs-network-indicator wa-button');
    await expect(indicator).toHaveAttribute('data-status', 'PINNED');
    await expect(indicator, 'verified').toHaveAttribute('variant', 'neutral');
    const middle = async (selector: string) => {
      const box = await page.locator(selector).first().boundingBox();
      return (box?.y ?? Number.NaN) + (box?.height ?? 0) / 2;
    };
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(page.locator('efs-network-indicator .efs-testnet-tag')).toBeVisible();
      await expect(page.locator('efs-network-indicator .efs-testnet-tag')).toHaveText(
        'Test network',
      );
      const logo = await middle('.efs-wordmark');
      for (const selector of [
        '.efs-community-menu-button',
        'efs-wallet wa-button.efs-wallet-button',
        'efs-network-indicator wa-button',
        '.efs-settings-button',
      ]) {
        expect(
          Math.abs((await middle(selector)) - logo),
          `${width} px: ${selector} beside the logo`,
        ).toBeLessThanOrEqual(4);
      }
      // Connect is its icon here; its word is still its name.
      await expect(
        page.getByRole('banner').getByRole('button', { name: 'Connect', exact: true }),
      ).toBeVisible();
      expect(await noSidewaysScroll(page), `${width} px: no sideways scroll`).toBeLessThanOrEqual(
        0,
      );
      await page.screenshot({
        path: info.outputPath(`header-${width}-${scheme}-testnet.png`),
        clip: { x: 0, y: 0, width, height: 120 },
      });
    }
    expect(outsideRequests(requests), 'no request to the linked sites').toEqual([]);
  });
}

// An iPad in portrait, between the phone header and 58rem: the app's name is said, not shown, so
// the header is one row with a public test network in both looks (it took two at 809 to 842 px
// once the Community button came, and at 577 to 808 on main; PM, 2026-12-17).
for (const scheme of ['light', 'dark'] as const) {
  test(`768 and 820 px (${scheme}), a public test network: the header is one row, the app's name said, not shown`, async ({
    page,
  }, info) => {
    const requests = await noOutsideSites(page);
    await page.emulateMedia({ colorScheme: scheme });
    await serveConfig(page, TESTNET_CONFIG);
    await serveDeployment(page);
    await replayRpc(page, ['pin-verified']);
    await page.setViewportSize({ width: 820, height: 1180 });
    await page.goto('./#/~efs/app/files/');
    await booted(page);
    const indicator = page.locator('efs-network-indicator wa-button');
    await expect(indicator).toHaveAttribute('data-status', 'PINNED');
    await expect(indicator, 'verified').toHaveAttribute('variant', 'neutral');
    const middle = async (selector: string) => {
      const box = await page.locator(selector).first().boundingBox();
      return (box?.y ?? Number.NaN) + (box?.height ?? 0) / 2;
    };
    for (const width of [820, 768]) {
      await page.setViewportSize({ width, height: 1180 });
      await expect(page.locator('efs-network-indicator .efs-testnet-tag')).toBeVisible();
      const logo = await middle('.efs-wordmark');
      for (const selector of [
        '.efs-community-menu-button',
        'efs-wallet wa-button.efs-wallet-button',
        'efs-network-indicator wa-button',
        '.efs-settings-button',
      ]) {
        expect(
          Math.abs((await middle(selector)) - logo),
          `${width} px: ${selector} beside the logo`,
        ).toBeLessThanOrEqual(4);
      }
      await expect(
        page.getByRole('banner').getByRole('button', { name: 'Connect', exact: true }),
      ).toBeVisible();
      // The h1 leaves the view, not the accessibility tree.
      const title = page.getByRole('heading', { level: 1 });
      await expect(title).toHaveCount(1);
      await expect(title).toHaveAccessibleName('File Browser');
      expect(
        (await title.boundingBox())?.width ?? 0,
        `${width} px: the name not shown`,
      ).toBeLessThanOrEqual(1);
      expect(await noSidewaysScroll(page), `${width} px: no sideways scroll`).toBeLessThanOrEqual(
        0,
      );
      await page.screenshot({
        path: info.outputPath(`header-${width}-${scheme}-testnet.png`),
        clip: { x: 0, y: 0, width, height: 120 },
      });
    }
    expect(outsideRequests(requests), 'no request to the linked sites').toEqual([]);
  });
}
