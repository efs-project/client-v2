// The shell as an app, not a document (James, 2026-12-10): the page never scrolls down at desktop
// sizes; a pane with a long list scrolls inside itself; every divider moves, by pointer and by
// keyboard, within the floors and caps of the panes on its sides, and stays where it was put.

import { type Locator, type Page, test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect } from './edit-support.ts';
import { entries, openRootAsGuest, row } from './folder-support.ts';
import { press } from './press.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

/** How many files the root gets: more than Files shows at once at 1440 × 600. */
const MANY = 16;
const name = (i: number) => `note-${String(i).padStart(2, '0')}.txt`;

/** The divider of the split at `depth` (its own: a descendant locator pierces shadow roots). */
const divider = (page: Page, depth: number) =>
  page.locator(`efs-pane-host wa-split-panel[data-depth="${depth}"] > [part~="divider"]`).first();
/** A pane's width in CSS px, side by side. */
const width = (page: Page, view: string) =>
  page.evaluate(
    (v) =>
      document
        .querySelector(`efs-pane-host wa-split-panel .efs-pane[data-view="${v}"]`)
        ?.getBoundingClientRect().width ?? 0,
    view,
  );

/** Drags a divider by `dx` CSS px with the mouse, from its middle. */
async function drag(page: Page, handle: Locator, dx: number): Promise<void> {
  const box = await handle.boundingBox();
  if (!box) throw new Error('divider not laid out');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y, { steps: 4 });
  await page.mouse.move(x + dx, y, { steps: 4 });
  await page.mouse.up();
}

test('an app, not a page: no page scroll, Files scrolls inside, every divider drags and stays', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const chain = await testChain(
    'client-app-layout',
    `README.md and ${MANY} text files at the realm root, by anvil #0.`,
  );
  try {
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save: done }) => {
      const put = async (file: string, text: string) =>
        done(
          await files.planCreateFile(efs, writer, {
            folder: root,
            name: file,
            content: new TextEncoder().encode(text),
            lens,
          }),
        );
      await put('README.md', '# The root\n\nWhat this place holds.\n');
      for (let i = 0; i < MANY; i += 1) await put(name(i), `Note ${i}.\n`);
      return {};
    });
    await page.setViewportSize({ width: 1440, height: 600 });
    await openRootAsGuest(page, chain);
    await expect(row(page, name(MANY - 1))).toBeAttached();

    // No page scroll: the document is exactly the window's height, and stays so.
    const pageScroll = () =>
      page.evaluate(() => document.documentElement.scrollHeight - innerHeight);
    expect(await pageScroll()).toBe(0);
    // List or Icons ("Show as") is at the top of Files, in view without scrolling.
    await expect(entries(page).getByRole('radio', { name: 'Icons' })).toBeInViewport();
    // Files scrolls inside its own pane (its body), and the page doesn't move.
    const body = page.locator('efs-pane-host .efs-pane[data-view="files"] > .efs-pane-body');
    await expect.poll(() => body.evaluate((b) => b.scrollHeight > b.clientHeight)).toBe(true);
    await row(page, name(MANY - 1)).scrollIntoViewIfNeeded();
    await expect.poll(() => body.evaluate((b) => b.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    expect(await pageScroll()).toBe(0);
    chain.step('At 1440 px the page never scrolls; Files scrolls in its own pane');

    // As tabs (600 px: one pane at a time), the mouse wheel over a tabbed view scrolls it (James
    // 2026-12-11: it didn't, a body inside the tab panel holding the wheel's scroll chain).
    await page.setViewportSize({ width: 600, height: 600 });
    await press(page.getByRole('tab', { name: 'Files' }));
    const panel = page.locator('efs-pane-host wa-tab-panel[active]');
    await expect.poll(() => panel.evaluate((p) => p.scrollHeight > p.clientHeight)).toBe(true);
    const box = await panel.boundingBox();
    if (!box) throw new Error('tab panel not laid out');
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 400);
    await expect.poll(() => panel.evaluate((p) => p.scrollTop)).toBeGreaterThan(0);
    expect(await pageScroll()).toBe(0);
    chain.step('As tabs, the mouse wheel scrolls the view in front');

    // 1512 px: Overview | Wiki | Files, each at its ideal width or more. By default the Overview
    // (a couple of lines) is narrow and the Wiki wide (PM 2026-12-10), yet both dividers drag:
    // neither default is a cap or a floor (James: a pane that "literally can't be resized").
    await page.setViewportSize({ width: 1512, height: 900 });
    await expect(page.locator('efs-pane-host .efs-pane')).toHaveCount(3);
    const at1512 = { overview: await width(page, 'overview') };
    expect(await width(page, 'wiki')).toBeGreaterThan(at1512.overview + 100);
    await drag(page, divider(page, 0), 80);
    await expect.poll(() => width(page, 'overview')).toBeGreaterThan(at1512.overview + 60);
    // The rest is laid out again across what the Overview left: Files from there.
    const files1512 = await width(page, 'files');
    await drag(page, divider(page, 1), -80);
    await expect.poll(() => width(page, 'files')).toBeGreaterThan(files1512 + 60);
    expect(await pageScroll()).toBe(0);
    chain.step('At 1512 px the Wiki is wider than the Overview by default; both dividers drag');

    // 1920 px: Overview | Wiki | Files, side by side. The prose panes sit under their cap (42rem)
    // and Files takes the rest.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect(page.locator('efs-pane-host wa-tab-group')).toHaveCount(0);
    await expect(page.locator('efs-pane-host .efs-pane')).toHaveCount(3);
    expect(await pageScroll()).toBe(0);
    const before = {
      overview: await width(page, 'overview'),
      wiki: await width(page, 'wiki'),
      files: await width(page, 'files'),
    };
    expect(before.overview).toBeLessThanOrEqual(42 * 16 + 1);
    expect(before.wiki).toBeLessThanOrEqual(42 * 16 + 1);

    // The divider right of a prose pane (Overview | the rest), by pointer: 80px wider.
    await drag(page, divider(page, 0), 80);
    await expect.poll(() => width(page, 'overview')).toBeGreaterThan(before.overview + 60);
    const overview = await width(page, 'overview');
    // The divider left of Files (Wiki | Files), by pointer: 80px narrower Wiki, wider Files.
    await drag(page, divider(page, 1), -80);
    await expect.poll(() => width(page, 'files')).toBeGreaterThan(before.files - 80 + 60);
    const files = await width(page, 'files');
    expect(Math.abs((await width(page, 'overview')) - overview)).toBeLessThan(2);
    // And by keyboard: the Wiki | Files divider, one press right.
    await divider(page, 1).focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => width(page, 'files')).toBeLessThan(files - 4);
    const keyed = await width(page, 'files');
    chain.step('At 1920 px both dividers move by pointer, and by keyboard');

    // A re-render (the window a little narrower, then back) keeps both where they were put.
    await page.setViewportSize({ width: 1900, height: 1080 });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect.poll(() => width(page, 'overview')).toBeCloseTo(overview, -1);
    await expect.poll(() => width(page, 'files')).toBeCloseTo(keyed, -1);
    // A prose pane stops at its cap: dragged far right, the Overview is 42rem at most.
    await drag(page, divider(page, 0), 600);
    await expect.poll(() => width(page, 'overview')).toBeLessThanOrEqual(42 * 16 + 1);
    expect(await pageScroll()).toBe(0);
    chain.step('Moved dividers stay after a re-render; a prose pane stops at its cap');
  } finally {
    await chain.finish();
  }
});
