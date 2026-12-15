// The saves notifications float over the app and move nothing (James, 2026-12-12: "Notifications
// push the whole page down which is obnoxious and against best practices"). They are Web Awesome
// toast items in the shell's own region, fixed at the bottom inline-end corner (full width on a
// phone), never taller than a third of the window (shell/saves-banner.ts, docs/design/writes.md).
//
// The rows here are other drives' lines ("N open on <chain>"): the notifications' real element,
// given a saves session that lists them, over the realm root's replayed listing. Rows of real
// saves, and their buttons, are driven by the save specs (edit, edit-failures, save-held, …),
// whose zero-shift checks measure the header as rows change.

import { expect, type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { fixtureAtRoot } from './folder-support.ts';
import { booted, openSaves, serveConfig, serveDeployment } from './support.ts';

/**
 * The chains these boots open, stopped after each test when live: each is an anvil of its own, and
 * one left running holds a port of the run's range. Live only: these boots borrow the folders
 * list's transcript, so finishing would check (replay) or overwrite (record) that whole case.
 */
const opened: TestChain[] = [];
test.afterEach(async () => {
  const live = opened.splice(0);
  if (CHAIN_MODE === 'live') for (const chain of live) await chain.finish();
});

/** Boots the realm root's listing (replayed) at `width` × `height`. */
async function boot(page: Page, width: number, height: number): Promise<void> {
  await page.setViewportSize({ width, height });
  const chain = await testChain('client-folders-list', 'The realm root lists its folders.');
  opened.push(chain);
  await fixtureAtRoot(chain);
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto('./');
  await booted(page);
  await expect(page.locator('efs-files-listing .efs-entry').first()).toBeVisible();
}

/**
 * Puts the notifications on the page with `lines` rows, as the shell does (after <wa-page>), or
 * takes them away (0). Each row is another drive's line: a link, two lines' room, like every row.
 */
async function showRows(page: Page, lines: number): Promise<void> {
  await page.evaluate((n) => {
    document.getElementById('efs-test-saves')?.remove();
    if (n === 0) return;
    const shell = document.querySelector('efs-shell') as HTMLElement & {
      translator: unknown;
      os: { network: { get(): unknown } };
    };
    const Banner = customElements.get('efs-saves-banner');
    if (!Banner) throw new Error('efs-saves-banner is not defined');
    const banner = new Banner() as HTMLElement & Record<string, unknown>;
    const drives = Array.from({ length: n }, (_, i) => ({
      id: `drive-${i}`,
      label: `Drive ${i + 1}`,
      route: '#/',
      inView: false,
    }));
    const signal = (value: unknown) => ({ get: () => value });
    banner.saves = {
      state: signal({ status: 'READY', saves: [] }),
      later: signal(new Set()),
      contents: signal(new Map()),
      elsewhere: signal(drives.map((d) => ({ drive: d.id, open: 2 }))),
    };
    banner.drives = drives;
    banner.translator = shell.translator;
    banner.network = shell.os.network.get();
    banner.id = 'efs-test-saves';
    document.body.append(banner);
  }, lines);
  if (lines > 0) await expect(page.locator('#efs-test-saves section.efs-saves')).toBeVisible();
  // Their slide-in done (where motion is allowed), then two frames: the observer's measure and
  // anything it changed are drawn. A cancelled animation is done too: its `finished` rejects with
  // an AbortError (the rows turning into one line at 320 px cancels the slide-in now and then),
  // which failed about one run in ten with nothing wrong on the page.
  await page.evaluate(() =>
    Promise.all(
      (document.getElementById('efs-test-saves')?.getAnimations({ subtree: true }) ?? []).map((a) =>
        a.finished.catch(() => undefined),
      ),
    ),
  );
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );
}

/** The boxes that must never move: the header, the location bar, the first pane, the main region. */
const boxes = (page: Page) =>
  page.evaluate(() =>
    ['header.efs-header', '.efs-subheader', '.efs-pane', 'main.efs-main'].map((selector) => {
      const el = document.querySelector(selector);
      if (!el) return `${selector}: none`;
      const r = el.getBoundingClientRect();
      return `${selector}: ${r.x},${r.y},${r.width},${r.height}`;
    }),
  );

/** What the notifications cover of the window's bottom, and what the page says they do. */
const insets = (page: Page) =>
  page.evaluate(() => {
    const banner = document.getElementById('efs-test-saves');
    const box = banner?.getBoundingClientRect();
    const said = getComputedStyle(document.documentElement)
      .getPropertyValue('--efs-saves-inset')
      .trim();
    return {
      covered: box && box.height > 0 ? Math.ceil(innerHeight - box.top) : 0,
      said: said === '' ? 0 : Number.parseFloat(said),
      height: box?.height ?? 0,
      third: innerHeight / 3,
      sideways: document.documentElement.scrollWidth > innerWidth,
    };
  });

for (const [width, height] of [
  [1512, 860],
  [390, 844],
] as const) {
  test(`${width}×${height}: appearing, growing past three rows, opening "N more" and going move nothing; the scroll padding follows their height`, async ({
    page,
  }) => {
    await boot(page, width, height);
    const before = await boxes(page);
    const scrolled = await page.evaluate(() => scrollY);

    await showRows(page, 1);
    expect(await boxes(page), 'one row').toEqual(before);
    const one = await insets(page);
    expect(one.covered).toBeGreaterThan(0);
    expect(one.said).toBe(one.covered);
    expect(one.height).toBeLessThanOrEqual(one.third + 1);
    expect(one.sideways).toBe(false);

    // Four rows: the newest three, and "1 more".
    await showRows(page, 4);
    expect(await boxes(page), 'four rows').toEqual(before);
    const banner = page.locator('#efs-test-saves');
    await expect(banner.locator(':scope .efs-saves-scroller > div > wa-toast-item')).toHaveCount(3);
    const more = banner.locator('wa-details.efs-saves-more');
    await expect(more).toHaveAttribute('summary', '1 more');
    const four = await insets(page);
    expect(four.said).toBe(four.covered);
    expect(four.height).toBeLessThanOrEqual(four.third + 1);

    // A row keeps its size while a pointer presses its link: anchored at the bottom, a row that
    // changed size on mouse-down (its text opening on focus) moved, and the mouse-up missed.
    const link = banner.locator('wa-toast-item a').first();
    const row = banner.locator('wa-toast-item').first();
    const at = await link.boundingBox();
    const rowBefore = await row.boundingBox();
    if (!at) throw new Error('no link box');
    await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2);
    // (Chromium and Firefox focus a link on mouse-down; WebKit doesn't, as Safari.)
    await page.mouse.down();
    expect(await row.boundingBox(), 'the row, the link pressed').toEqual(rowBefore);
    await page.mouse.up();

    await openSaves(page);
    await expect(more.locator('wa-toast-item')).toBeVisible();
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    expect(await boxes(page), '"1 more" open').toEqual(before);
    const open = await insets(page);
    expect(open.said).toBe(open.covered);
    expect(open.height, 'never taller than a third of the window').toBeLessThanOrEqual(
      open.third + 1,
    );

    // The scrolling regions end clear of them: a pane's body in the app layout, the page itself
    // where it scrolls as a document (a phone).
    const padding = await page.evaluate(() => ({
      root: getComputedStyle(document.documentElement).scrollPaddingBlockEnd,
      body: getComputedStyle(
        document.querySelector('.efs-pane-body, wa-tab-panel[active]') ?? document.body,
      ).scrollPaddingBlockEnd,
    }));
    expect(Number.parseFloat(padding.root)).toBeGreaterThanOrEqual(open.covered);
    if (width > 480) expect(Number.parseFloat(padding.body)).toBeGreaterThanOrEqual(open.covered);

    await showRows(page, 0);
    expect(await boxes(page), 'gone').toEqual(before);
    expect((await insets(page)).said).toBe(0);
    expect(await page.evaluate(() => scrollY)).toBe(scrolled);
  });
}

test('320×256 (400% zoom): one row does not fit a third of the window, so they are one line, opened and used by keyboard, still within the third', async ({
  page,
  browserName,
}) => {
  // Safari on macOS moves Tab past links unless Option is held (its default setting).
  const tabKey = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';
  await boot(page, 320, 256);
  const before = await boxes(page);
  await showRows(page, 2);
  expect(await boxes(page)).toEqual(before);
  const banner = page.locator('#efs-test-saves');
  const summary = banner.locator('wa-details.efs-saves-summary');
  await expect(summary).toBeVisible();
  await expect(summary).not.toHaveAttribute('open');
  // One line: the first row's words, and how many more.
  await expect(summary.locator('.efs-saves-line')).toContainText(/open on .*Drive 1/);
  await expect(summary.locator('.efs-saves-line-more')).toHaveText('1 more');
  const closed = await insets(page);
  expect(closed.height).toBeLessThanOrEqual(closed.third + 1);
  expect(closed.said).toBe(closed.covered);
  expect(closed.sideways).toBe(false);

  // By keyboard: its summary takes focus, Enter opens it, Tab reaches each row's link, each shown.
  await summary.locator('[part~="header"]').focus();
  await page.keyboard.press('Enter');
  await expect(summary).toHaveAttribute('open', '');
  const links = banner.locator('wa-toast-item a');
  await expect(links).toHaveCount(2);
  // First the list itself (Web Awesome's scroller: a region the keys scroll), then each link.
  await page.keyboard.press('Tab');
  await expect(summary.locator('wa-scroller').getByRole('region')).toBeFocused();
  for (const link of await links.all()) {
    await page.keyboard.press(tabKey);
    await expect(link).toBeFocused();
    await expect(link).toBeInViewport();
  }
  const opened = await insets(page);
  expect(opened.height, 'open, still within a third').toBeLessThanOrEqual(opened.third + 1);
  // The scroll padding follows the height it has now.
  expect(opened.said).toBe(opened.covered);
  expect(await boxes(page)).toEqual(before);
  // Focus isn't kept: Shift+Tab goes back the way it came.
  await page.keyboard.press(`Shift+${tabKey}`);
  await expect(links.first()).toBeFocused();
});

test('they sit under a dialog: shown while one is open (Settings, a drawer over their corner), it covers them; once it closes, they are there', async ({
  page,
}) => {
  await boot(page, 1512, 860);
  await page.evaluate(() =>
    (document.querySelector('efs-settings-panel') as HTMLElement & { open(): void }).open(),
  );
  const dialog = page.locator('efs-settings-panel wa-drawer');
  await expect(dialog).toHaveAttribute('open', '');
  await expect(dialog.locator('h2, [part~="title"]').first()).toBeVisible();
  await showRows(page, 1);
  const atRow = () =>
    page.locator('#efs-test-saves wa-toast-item').evaluate((row) => {
      const r = row.getBoundingClientRect();
      const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
      return hit?.closest('efs-saves-banner') ? 'notifications' : (hit?.localName ?? 'nothing');
    });
  // The dialog (modal, in the top layer) and its backdrop are over them.
  expect(await atRow()).not.toBe('notifications');
  await page.keyboard.press('Escape');
  await expect(dialog).not.toHaveAttribute('open');
  await expect(page.locator('#efs-test-saves wa-toast-item')).toBeVisible();
  expect(await atRow()).toBe('notifications');
});
