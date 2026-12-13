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

/** How many files the root gets: more than Data shows at once at 1440 × 600. */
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

/** A view's scroller where it is shown: its tab panel as a tab, else its pane's body. */
const scrollOf = (page: Page, view: string) =>
  page.evaluate((v) => {
    const pane = document.querySelector(`efs-pane-host .efs-pane[data-view="${v}"]`);
    const scroller = (pane?.closest('wa-tab-panel') ??
      pane?.querySelector(':scope > .efs-pane-body')) as HTMLElement | null | undefined;
    if (!scroller) throw new Error(`${v} is not shown`);
    const box = scroller.getBoundingClientRect();
    return {
      top: scroller.scrollTop,
      /** How far it has left to scroll down. */
      left: scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop,
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
    };
  }, view);
const scrollTop = async (page: Page, view: string) => (await scrollOf(page, view)).top;
/** Where `views` are scrolled to, each. */
const tops = (page: Page, views: readonly string[]) =>
  Promise.all(views.map((view) => scrollTop(page, view)));
/**
 * Back to the top, by script: where each step starts, not what it tests. Once every smooth scroll
 * has finished: Chromium let one still running (a Space's, say) carry on past the reset, and the
 * next key then did nothing.
 */
async function toTop(page: Page, views: readonly string[]): Promise<void> {
  let last = '';
  await expect
    .poll(async () => {
      const now = JSON.stringify(await tops(page, views));
      const still = now === last;
      last = now;
      return still;
    })
    .toBe(true);
  await page.evaluate((vs) => {
    for (const v of vs) {
      const pane = document.querySelector(`efs-pane-host .efs-pane[data-view="${v}"]`);
      const scroller =
        pane?.closest('wa-tab-panel') ?? pane?.querySelector(':scope > .efs-pane-body');
      if (scroller) scroller.scrollTop = 0;
    }
  }, views);
  expect(await tops(page, views)).toEqual(views.map(() => 0));
}
/** How far the document scrolls, and has scrolled: 0 and 0 in the app layout. */
const pageScrolled = (page: Page) =>
  page.evaluate(() => ({
    room: document.documentElement.scrollHeight - innerHeight,
    at: scrollY,
  }));

/**
 * The mouse wheel over `view` scrolls that view, and nothing else: not the panes in `others` (the
 * views beside it), and, once the view is at its end, neither they nor the page take the rest.
 */
async function wheelScrollsOnly(page: Page, view: string, others: readonly string[]) {
  await toTop(page, [view, ...others]);
  const start = await scrollOf(page, view);
  expect(start.left, `${view} has more than its pane shows`).toBeGreaterThan(0);
  await page.mouse.move(start.x, start.y);
  await page.mouse.wheel(0, 120);
  await expect.poll(() => scrollTop(page, view)).toBeGreaterThan(0);
  for (const other of others) expect(await scrollTop(page, other), other).toBe(0);
  // To its end (a notch at a time: Firefox scrolls one wheel event a page at most), and on past it.
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 300);
      return (await scrollOf(page, view)).left;
    })
    .toBeLessThanOrEqual(1);
  await page.mouse.wheel(0, 400);
  await page.mouse.wheel(0, 400);
  // Nothing should move now, so there is no change to wait for: a short settle for a smooth
  // scroll handed on to start (the pane beside it is never in the wheel's chain; the page is).
  await page.waitForTimeout(400);
  expect((await scrollOf(page, view)).left).toBeLessThanOrEqual(1);
  for (const other of others) expect(await scrollTop(page, other), other).toBe(0);
  expect(await pageScrolled(page)).toEqual({ room: 0, at: 0 });
}

/**
 * The keys that scroll a page scroll `view`: after a click on its plain text (`text`), Page Down
 * and Space; and with focus on a control in it (`tabToControl` takes it there by Tab), Page Down.
 * Each moves it by most of a pane (over 100 px; a click may first bring the text a few px into
 * view). `others` (the views beside it) don't move.
 */
async function keysScroll(
  page: Page,
  view: string,
  text: Locator,
  tabToControl: () => Promise<void>,
  others: readonly string[],
) {
  for (const key of ['PageDown', ' ']) {
    await toTop(page, [view, ...others]);
    await press(text);
    const clicked = await scrollTop(page, view);
    await page.keyboard.press(key);
    await expect
      .poll(() => scrollTop(page, view), `${key} after a click on text`)
      .toBeGreaterThan(clicked + 100);
    for (const other of others) expect(await scrollTop(page, other), other).toBe(0);
  }
  await toTop(page, [view, ...others]);
  await tabToControl();
  const tabbed = await scrollTop(page, view);
  await page.keyboard.press('PageDown');
  await expect
    .poll(() => scrollTop(page, view), 'PageDown on a control')
    .toBeGreaterThan(tabbed + 100);
  for (const other of others) expect(await scrollTop(page, other), other).toBe(0);
  expect(await pageScrolled(page)).toEqual({ room: 0, at: 0 });
}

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

// QUARANTINE 2026-12-12: (James: drop timing-flaky tests) the wheel scroll and the divider drag
// measure before the layout settles on a slow runner (PR #78's red; WebKit under load).
test('an app, not a page: no page scroll, Data scrolls inside, every divider drags and stays', async ({
  page,
  browserName,
}) => {
  test.fixme(true, 'QUARANTINE 2026-12-12: measures before the layout settles on a slow runner');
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
    // List or Icons ("Show as") is at the top of Data, in view without scrolling.
    await expect(entries(page).getByRole('radio', { name: 'Icons' })).toBeInViewport();
    // Data scrolls inside its own pane (its body), and the page doesn't move.
    const body = page.locator('efs-pane-host .efs-pane[data-view="files"] > .efs-pane-body');
    await expect.poll(() => body.evaluate((b) => b.scrollHeight > b.clientHeight)).toBe(true);
    await row(page, name(MANY - 1)).scrollIntoViewIfNeeded();
    await expect.poll(() => body.evaluate((b) => b.scrollTop)).toBeGreaterThan(0);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    expect(await pageScroll()).toBe(0);
    chain.step('At 1440 px the page never scrolls; Data scrolls in its own pane');

    // Scrolling by wheel and by keyboard, in every arrangement: a view scrolls itself, never the
    // pane beside it or the page (James 2026-12-11: the wheel didn't scroll a tabbed view, a body
    // inside the tab panel holding the wheel's scroll chain; PM 2026-12-11: nor did Page Down or
    // Space after a click on a view's text, <main> taking that click's focus). The Wiki shows the
    // root's README and its file list, taller than its pane at 600 px high.
    const wiki = page.locator('efs-pane-host .efs-pane[data-view="wiki"]');
    const wikiText = wiki.getByText('What this place holds.');
    const editReadme = wiki.getByRole('button', { name: 'Edit wiki page' });
    // macOS WebKit's Tab skips buttons unless the system says otherwise; Option+Tab doesn't.
    const tabKey = browserName === 'webkit' && process.platform === 'darwin' ? 'Alt+Tab' : 'Tab';

    // Tab from the Wiki's tab to Edit README: the app adds no stop between them. Firefox stops
    // first on the tab panel itself, as it does on any box that scrolls (its own rule: a pane's
    // body side by side is a stop there too).
    const tabFromWikiTab = async () => {
      await page.getByRole('tab', { name: 'Wiki' }).focus();
      await page.keyboard.press(tabKey);
      if (browserName === 'firefox') {
        await expect(page.locator('efs-pane-host wa-tab-panel[name="pane-wiki"]')).toBeFocused();
        await page.keyboard.press(tabKey);
      }
      await expect(editReadme).toBeFocused();
    };

    // A control inside the view: Edit README is in the pane's header now (headerActions, outside
    // what scrolls), so the README's own link stands in, reached by Tab from the stop before it.
    const readmeLink = wiki.getByRole('link', { name: 'README.md' }).first();
    const tabToReadmeLink = async () => {
      await readmeLink.focus();
      await page.keyboard.press(`Shift+${tabKey}`);
      await page.keyboard.press(tabKey);
      await expect(readmeLink).toBeFocused();
    };

    // Side by side (1440 × 600: Wiki | Data; the tree behind its button).
    await expect(page.locator('efs-pane-host wa-tab-group')).toHaveCount(0);
    await wheelScrollsOnly(page, 'files', ['wiki']);
    await wheelScrollsOnly(page, 'wiki', ['files']);
    await keysScroll(page, 'wiki', wikiText, tabToReadmeLink, ['files']);
    chain.step('Side by side, the wheel and the keys scroll the view they are in, and only it');

    // Every view a tab (600 px: one pane at a time). With a README the Wiki is in front.
    await page.setViewportSize({ width: 600, height: 600 });
    await expect(page.getByRole('tab', { name: 'Wiki' })).toHaveAttribute('aria-selected', 'true');
    await wheelScrollsOnly(page, 'wiki', []);
    await tabFromWikiTab();
    await keysScroll(page, 'wiki', wikiText, tabToReadmeLink, []);
    await press(page.getByRole('tab', { name: 'Data' }));
    await wheelScrollsOnly(page, 'files', []);
    chain.step('Every view a tab, the wheel and the keys scroll the view in front');

    // 1512 px, the design width: the tree a column, then Wiki | Data. The Wiki at its ideal
    // (25rem), Data the rest and never the narrower; the divider drags both ways (James: a pane
    // that "literally can't be resized").
    await page.setViewportSize({ width: 1512, height: 900 });
    await expect(page.locator('efs-pane-host .efs-pane')).toHaveCount(2);
    const at1512 = { wiki: await width(page, 'wiki'), files: await width(page, 'files') };
    expect(Math.abs(at1512.wiki - 25 * 16)).toBeLessThan(2);
    expect(at1512.files).toBeGreaterThan(at1512.wiki);
    await drag(page, divider(page, 0), 80);
    await expect.poll(() => width(page, 'wiki')).toBeGreaterThan(at1512.wiki + 60);
    await drag(page, divider(page, 0), -160);
    await expect.poll(() => width(page, 'files')).toBeGreaterThan(at1512.files + 60);
    expect(await pageScroll()).toBe(0);
    chain.step('At 1512 px the Wiki is at its ideal and Data takes the rest; the divider drags');

    // 1920 px: Wiki | Data. The Wiki sits under its cap (42rem), Data takes the rest.
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect(page.locator('efs-pane-host wa-tab-group')).toHaveCount(0);
    await expect(page.locator('efs-pane-host .efs-pane')).toHaveCount(2);
    expect(await pageScroll()).toBe(0);
    const before = { wiki: await width(page, 'wiki'), files: await width(page, 'files') };
    expect(before.wiki).toBeLessThanOrEqual(42 * 16 + 1);
    // By pointer: 80px wider Wiki, narrower Data.
    await drag(page, divider(page, 0), 80);
    await expect.poll(() => width(page, 'wiki')).toBeGreaterThan(before.wiki + 60);
    const wikiWidth = await width(page, 'wiki');
    // And by keyboard: one press right.
    await divider(page, 0).focus();
    await page.keyboard.press('ArrowRight');
    await expect.poll(() => width(page, 'wiki')).toBeGreaterThan(wikiWidth + 4);
    const keyed = await width(page, 'wiki');
    chain.step('At 1920 px the divider moves by pointer, and by keyboard');

    // A re-render (the window a little narrower, then back) keeps it where it was put.
    await page.setViewportSize({ width: 1900, height: 1080 });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect.poll(() => width(page, 'wiki')).toBeCloseTo(keyed, -1);
    // A prose pane stops at its cap: dragged far right, the Wiki is 42rem at most.
    await drag(page, divider(page, 0), 600);
    await expect.poll(() => width(page, 'wiki')).toBeLessThanOrEqual(42 * 16 + 1);
    expect(await pageScroll()).toBe(0);
    chain.step('A moved divider stays after a re-render; the Wiki stops at its cap');
  } finally {
    await chain.finish();
  }
});
