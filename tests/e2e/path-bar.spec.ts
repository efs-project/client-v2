// The path bar (the Files location bar, apps/files/views.ts; docs/design/shell.md): at rest a
// breadcrumb of links, Copy link and an edit button; editing, the place's link as text with Go,
// checked by the SDK's parser before anything opens. Shared paths with the RPC down: the bar needs
// no chain, and nothing here reads one.

import { mkdirSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { press } from './press.ts';
import { booted, rpcDown, serveConfig } from './support.ts';

const hash = (page: Page) => new URL(page.url()).hash;
const bar = (page: Page) => page.getByRole('navigation', { name: 'Location' });
const crumbs = (page: Page) => page.locator('efs-files-view wa-breadcrumb > wa-breadcrumb-item');
const editButton = (page: Page) => bar(page).getByRole('button', { name: 'Type a link' });
const input = (page: Page) => bar(page).getByRole('textbox', { name: 'Link to open' });
const DEEP = '#/humanode/docs/guides/';
/** The link the bar holds (and copies) for a path: this page's address, with the chain's head. */
const shared = (page: Page, path: string) => new URL(`#31337/${path}`, page.url()).href;

async function open(page: Page, at: string): Promise<void> {
  await serveConfig(page);
  await rpcDown(page);
  await page.goto(`./${at}`);
  await booted(page);
  await expect(crumbs(page).last()).toHaveAttribute('aria-current', 'page');
}

/** Whether the bar's input is in front with all of its text selected. */
const selectedAll = (page: Page) =>
  page.evaluate(() => {
    const host = document.querySelector('wa-input.efs-pathbar-input');
    const inner = host?.shadowRoot?.querySelector('input');
    return (
      inner !== null &&
      inner !== undefined &&
      inner.value.length > 0 &&
      inner.selectionStart === 0 &&
      inner.selectionEnd === inner.value.length
    );
  });

const axe = async (page: Page) =>
  (
    await new AxeBuilder({ page })
      .include('efs-files-view')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze()
  ).violations.map((v) => `${v.id}: ${v.help}`);

test('at rest: a breadcrumb of links in a Location landmark; a segment opens its place', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, DEEP);
  await expect(bar(page)).toHaveCount(1);
  await expect(crumbs(page)).toHaveText(['humanode', 'docs', 'guides']);
  // Names are data: never translated.
  await expect(crumbs(page).first().locator('[translate="no"]')).toHaveText('humanode');
  // Each segment is a link to its place (so it opens in a new tab too); the last is this page.
  await expect(bar(page).getByRole('link', { name: 'docs' })).toHaveAttribute(
    'href',
    '#/humanode/docs/',
  );
  await expect(bar(page).getByRole('button', { name: 'Copy link' })).toBeVisible();
  // The shell's view control at the bar's inline end (PM ruling A), and nowhere else.
  await expect(bar(page).locator('.efs-pathbar-end wa-button.efs-lens-button')).toBeVisible();
  await expect(page.locator('efs-lens-control')).toHaveCount(1);
  expect(await axe(page)).toEqual([]);
  await press(crumbs(page).first());
  await expect.poll(() => hash(page)).toBe('#/humanode/');
  await expect(crumbs(page)).toHaveText(['humanode']);
});

test('editing: the link selected, a typed link and Enter opens it; focus back on the edit button', async ({
  page,
}) => {
  await open(page, DEEP);
  await press(editButton(page));
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue(shared(page, 'humanode/docs/guides/'));
  await expect.poll(() => selectedAll(page)).toBe(true);
  await expect(crumbs(page)).toHaveCount(0);
  expect(await axe(page)).toEqual([]);
  await page.keyboard.type('humanode/docs/');
  await page.keyboard.press('Enter');
  await expect.poll(() => hash(page)).toBe('#/humanode/docs/');
  await expect(crumbs(page)).toHaveText(['humanode', 'docs']);
  await expect(editButton(page)).toBeFocused();

  // Go works too, and a copied link (with its head) opens as it is.
  await press(editButton(page));
  await input(page).fill(shared(page, 'humanode/'));
  await press(bar(page).getByRole('button', { name: 'Go' }));
  await expect.poll(() => hash(page)).toBe('#/humanode/');
});

test("a link that doesn't parse says so under the input, keeps the text and opens nothing", async ({
  page,
}) => {
  await open(page, DEEP);
  await press(editButton(page));
  await input(page).fill('~efs/zz');
  await page.keyboard.press('Enter');
  const error = bar(page).getByRole('alert');
  await expect(error).toContainText("That isn't a link this app can open.");
  await expect(input(page)).toHaveValue('~efs/zz');
  await expect(input(page)).toBeFocused();
  expect(hash(page)).toBe(DEEP);
  expect(await axe(page)).toEqual([]);
  // Typing again clears it; an empty field says what to do.
  await input(page).fill('');
  await expect(error).toHaveCount(0);
  await page.keyboard.press('Enter');
  await expect(bar(page).getByRole('alert')).toContainText('Type a link to open');
  expect(hash(page)).toBe(DEEP);
});

test('Escape, or leaving the field, goes back to the breadcrumb without opening anything', async ({
  page,
}) => {
  await open(page, DEEP);
  await press(editButton(page));
  await page.keyboard.type('humanode/');
  await page.keyboard.press('Escape');
  await expect(crumbs(page)).toHaveText(['humanode', 'docs', 'guides']);
  await expect(editButton(page)).toBeFocused();
  expect(hash(page)).toBe(DEEP);

  // A click on the bar's empty area edits too; a click elsewhere leaves.
  const box = await page.locator('.efs-pathbar-crumbs').boundingBox();
  if (!box) throw new Error('no breadcrumb box');
  await press(page.locator('.efs-pathbar-crumbs'), {
    position: { x: box.width - 4, y: box.height / 2 },
  });
  await expect(input(page)).toBeFocused();
  await page.keyboard.type('humanode/');
  await press(page.locator('efs-pane-host'), { position: { x: 10, y: 10 } });
  await expect(crumbs(page)).toHaveText(['humanode', 'docs', 'guides']);
  expect(hash(page)).toBe(DEEP);
});

test('Copy link puts the link with its chain head on the clipboard @chromium-only', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page, DEEP);
  await press(bar(page).getByRole('button', { name: 'Copy link' }));
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe(shared(page, 'humanode/docs/guides/'));
});

test('a copy the browser refuses opens the link, selected, to copy by hand', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('refused')) },
    });
  });
  await open(page, DEEP);
  await press(bar(page).getByRole('button', { name: 'Copy link' }));
  await expect(input(page)).toBeFocused();
  await expect(input(page)).toHaveValue(shared(page, 'humanode/docs/guides/'));
  await expect.poll(() => selectedAll(page)).toBe(true);
  await expect(bar(page)).toContainText('The link is selected here');
});

test('at 320 px: no horizontal scroll, and the middle segments fold into a "…" menu', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await open(page, DEEP);
  // The view control shares the bar, compact, and still nothing scrolls sideways.
  await expect(bar(page).locator('.efs-pathbar-end wa-button.efs-lens-button')).toBeVisible();
  const scrolls = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
  expect(await scrolls()).toBe(false);
  // humanode, "…", guides: docs is in the menu, never dropped.
  await expect(crumbs(page)).toHaveCount(3);
  await expect(crumbs(page).first()).toHaveText('humanode');
  await expect(crumbs(page).last()).toHaveText('guides');
  await expect(crumbs(page).nth(1)).toHaveClass(/efs-crumb-more/);
  const more = bar(page).getByRole('button', { name: 'More folders' });
  await expect(more).toBeVisible();
  const box = await more.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(24);
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(24);
  expect(await axe(page)).toEqual([]);
  await press(more);
  await press(page.getByRole('menuitem', { name: 'docs' }));
  await expect.poll(() => hash(page)).toBe('#/humanode/docs/');

  // Editing fits too, with its error.
  await press(editButton(page));
  await input(page).fill('~efs/zz');
  await page.keyboard.press('Enter');
  await expect(bar(page).getByRole('alert')).toBeVisible();
  expect(await scrolls()).toBe(false);
});

/** A crumb's label: its height against one line box of its own text (a crumb broken inside a word is taller). */
const lines = (crumb: ReturnType<typeof crumbs>) =>
  crumb.evaluate((item) => {
    const label = item.shadowRoot?.querySelector<HTMLElement>('.label') ?? (item as HTMLElement);
    const style = getComputedStyle(label);
    const line =
      Number.parseFloat(style.lineHeight) || Number.parseFloat(style.fontSize) * 1.5 || 24;
    return label.getBoundingClientRect().height / line;
  });

for (const width of [390, 320]) {
  test(`narrow (${width} px): the crumbs have the row, the actions a line below; "humanode" on one line`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    await open(page, DEEP);
    const scrolls = () =>
      page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
    // PM 2026-12-11: "humanod" / "e" at 390 px, three lines at 320, while the crumbs shared their row.
    await expect(crumbs(page).first()).toHaveText('humanode');
    expect(await lines(crumbs(page).first()), 'one line box').toBeLessThan(1.5);
    // Copy link, the pencil and the view control: one line, below the crumbs.
    const trail = await bar(page).locator('.efs-pathbar-crumbs').boundingBox();
    for (const action of [
      bar(page).getByRole('button', { name: 'Copy link' }),
      editButton(page),
      bar(page).locator('.efs-pathbar-end wa-button.efs-lens-button'),
    ]) {
      await expect(action).toBeVisible();
      const box = await action.boundingBox();
      expect(box?.y ?? 0).toBeGreaterThanOrEqual((trail?.y ?? 0) + (trail?.height ?? 0) - 1);
    }
    expect(await scrolls()).toBe(false);
    // Editing: the field has the row too, and still nothing scrolls sideways.
    await press(editButton(page));
    await expect(input(page)).toBeFocused();
    expect(await scrolls()).toBe(false);
  });
}

// Screenshots for review, not a test: EFS_SHOTS_DIR=<dir> pnpm exec playwright test
// tests/e2e/path-bar --project=chromium -g screenshots
test('path bar screenshots @chromium-only', async ({ page }) => {
  test.skip(!process.env.EFS_SHOTS_DIR, 'screenshots only: EFS_SHOTS_DIR=<dir>');
  const out = `${process.env.EFS_SHOTS_DIR}/`;
  mkdirSync(out, { recursive: true });
  for (const [size, viewport] of [
    ['1440', { width: 1440, height: 900 }],
    ['320', { width: 320, height: 720 }],
  ] as const) {
    await page.setViewportSize(viewport);
    await page.goto('about:blank');
    await open(page, DEEP);
    const shot = (state: string) =>
      page.screenshot({ path: `${out}${state}-${size}.png`, clip: clipOf(viewport.width) });
    await shot('rest');
    await press(editButton(page));
    await expect(input(page)).toBeFocused();
    await shot('editing');
    await input(page).fill('efs://whitepapers');
    await page.keyboard.press('Enter');
    await expect(bar(page).getByRole('alert')).toBeVisible();
    await shot('error');
  }
});

const clipOf = (width: number) => ({ x: 0, y: 0, width, height: 260 });
