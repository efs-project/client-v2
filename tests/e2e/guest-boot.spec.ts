import { expect, test } from '@playwright/test';
import { press } from './press.ts';
import {
  booted,
  distFiles,
  recordRequests,
  serveConfig,
  startupFiles,
  TEST_CONFIG,
  trapWallet,
  walletTouches,
} from './support.ts';

test('guest boot is wallet-free and requests only its own static files', async ({ page }) => {
  await trapWallet(page);
  const requests = recordRequests(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));

  await page.goto('./');
  await booted(page);
  await expect(page.getByRole('banner')).toContainText('File Browser');

  expect(await walletTouches(page)).toEqual([]);
  const origin = new URL(page.url()).origin;
  const shipped = new Set(['/', ...distFiles().map((f) => `/${f}`)]);
  for (const url of requests) {
    expect(url.origin, url.href).toBe(origin);
    expect(shipped.has(url.pathname), `${url.pathname} is not a shipped file`).toBe(true);
  }
  // The whole startup set is used, plus the operator config and the default app's lazy chunk.
  const paths = new Set(requests.map((u) => u.pathname));
  for (const file of startupFiles()) {
    const path = file === 'index.html' ? '/' : `/${file}`;
    expect(paths.has(path), file).toBe(true);
  }
  expect(paths.has('/efs.config.json')).toBe(true);
  expect([...paths].filter((p) => /^\/assets\/entry-[^/]+\.js$/.test(p))).toHaveLength(1);
  expect(errors).toEqual([]);
});

test('the route names the app; unknown apps get an honest message', async ({ page }) => {
  await page.goto('./#/~efs/app/files/some/folder');
  await booted(page);
  await expect(page.getByRole('banner')).toContainText('File Browser');
  // With no `home` configured, the EFS logo links to the root.
  await expect(
    page.getByRole('banner').getByRole('link', { name: 'EFS', exact: true }),
  ).toHaveAttribute('href', '#/');

  await page.evaluate(() => {
    location.hash = '#/~efs/app/no-such-app/';
  });
  const main = page.getByRole('main');
  await expect(main).toContainText("This link names an app this client doesn't have");
  await expect(main.locator('code')).toHaveText('no-such-app');
  await press(main.getByRole('link', { name: 'Open the File Browser' }));
  await expect(page.locator('efs-pane-host')).toBeVisible();
  // Home: the default realm's root, or (as here, with no networks) the bare root.
  expect(new URL(page.url()).hash).toBe('#/');
});

test("an address with no fragment opens on the operator's home link, and so does the logo; #/ is still the root", async ({
  page,
}) => {
  const home = '#/~efs/o/0x2622de76d5a50a625b5284237bd266b4e24676333fd24668acb5d62c8d359639';
  await serveConfig(page, { ...TEST_CONFIG, home });
  await page.goto('./');
  await booted(page);
  expect(new URL(page.url()).hash).toBe(home);
  // The root, asked for by its own link, stays the root across a reload.
  await page.goto(new URL('#/', page.url()).href);
  await page.reload();
  await booted(page);
  // (`#/`, or the default network's root it is shown as.)
  expect(new URL(page.url()).hash).toBe('#/');
  // The EFS logo goes home, not to the root.
  const logo = page.getByRole('banner').getByRole('link', { name: 'EFS', exact: true });
  await expect(logo).toHaveAttribute('href', home);
  await press(logo);
  await expect.poll(() => new URL(page.url()).hash).toBe(home);
});

test('the skip link moves focus to main without changing the route', async ({
  page,
  browserName,
}) => {
  await page.goto('./#/~efs/app/files/a/b');
  await booted(page);
  // macOS WebKit's Option+Tab path includes links regardless of the system Tab preference.
  const tabKey = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(tabKey);
  const skip = page.getByRole('link', { name: 'Skip to main content' });
  await expect(skip).toBeFocused();
  await expect(skip).toBeInViewport();
  await page.keyboard.press('Enter');
  await expect(page.locator('#efs-main')).toBeFocused();
  expect(new URL(page.url()).hash).toBe('#/~efs/app/files/a/b');
  // <main> is focusable only until focus leaves it: with a standing tabindex it took the focus of
  // every click on a pane's text, and Page Down and Space then scrolled nothing (app-layout.spec).
  // Back out of it: with no network the Data pane has nothing to focus after <main>, and the tree
  // is a drawer below 93 rem, so a forward Tab leaves the document, where Firefox keeps <main> as
  // the active element. Shift+Tab lands on the location row before it in every engine.
  await page.keyboard.press(`Shift+${tabKey}`);
  await expect(page.locator('#efs-main')).not.toBeFocused();
  await expect(page.locator('#efs-main')).not.toHaveAttribute('tabindex');
});
