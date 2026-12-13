// The folder tree's column (shell.ts, shell/tree-width.ts; James, 2026-12-13: the tree "is going
// to get scrunched with just a few subitems"): where the window has room it has a divider of its
// own, Web Awesome's split as the panes have, dragged by pointer or moved with the arrow keys
// between 12rem and 30rem (and half the window); Home or a double click puts the default back;
// the width, and a pane divider's, is kept on this device across a reload, a saved width out of
// range clamped. A drive's name is never cut: it wraps between words, its whole name its
// accessible name and its tooltip (a folder's is cut with an ellipsis: folders.spec.ts). At 320 px
// the tree is in the drawer: no divider, nothing wider than the page.
//
// No chain: two networks whose nodes never answer, so the tree shows both drives by their labels
// (tree.ts: nothing of either can be read), and the pane case replays the SDK's own recorded
// traffic for a file link: nothing here depends on a client transcript.

import { AxeBuilder } from '@axe-core/playwright';
import { link } from '@efs/sdk';
import { expect, type Page, test } from '@playwright/test';
import { press } from './press.ts';
import {
  booted,
  replayRpc,
  rpcDown,
  serveConfig,
  serveDeployment,
  TEST_CONFIG,
  transcript,
} from './support.ts';

/** 63 characters: a network label is cut at 64 (settings/model.ts). */
const LONG = 'A second drive whose label is far too long for the tree column';
const CONFIG = {
  ...TEST_CONFIG,
  networks: [
    ...TEST_CONFIG.networks,
    { ...TEST_CONFIG.networks[0], id: 'second', label: LONG, chainId: 31338 },
  ],
};
/** 15rem, 12rem and 30rem at the default 16px root size. */
const DEFAULT = 240;
const MIN = 192;
const MAX = 480;
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/**
 * The tree's drawn width is the divider's position less half the 4px divider, or the limit it
 * stops at: within 2px of `want`.
 */
const near = async (page: Page, want: number) => {
  await expect
    .poll(async () => Math.abs((await treeWidth(page)) - want), { message: `near ${want}px` })
    .toBeLessThanOrEqual(3);
};

async function open(page: Page, width = 1512): Promise<void> {
  await page.setViewportSize({ width, height: 900 });
  await serveConfig(page, CONFIG);
  await serveDeployment(page);
  await rpcDown(page);
  await page.goto('./#/');
  await booted(page);
  if (width >= 1488) {
    await expect(divider(page)).toBeVisible();
    await near(page, DEFAULT);
  }
}

const split = (page: Page) => page.locator('wa-split-panel.efs-tree-split');
/** The tree split's own divider, by its name (a descendant locator would find the panes' too). */
const divider = (page: Page) => page.getByRole('separator', { name: 'Resize navigation' });
const treeWidth = (page: Page) =>
  page.evaluate(
    () =>
      document
        .querySelector('wa-split-panel.efs-tree-split > nav.efs-navigation')
        ?.getBoundingClientRect().width ?? 0,
  );
const focusDivider = (page: Page) =>
  page.evaluate(() => {
    const d = document
      .querySelector('wa-split-panel.efs-tree-split')
      ?.shadowRoot?.querySelector('[part~="divider"]') as HTMLElement | null;
    d?.focus();
    return d?.matches(':focus-visible, :focus') ?? false;
  });
/**
 * The settings record's saved `layout`, as the store keeps it (undefined: none yet). Never opens
 * the database before the app has made it: an open of a missing one would make it without its
 * store, and the app's own saves would then fail.
 */
const savedLayout = (page: Page) =>
  page.evaluate(async () => {
    const all = await indexedDB.databases();
    if (!all.some((d) => d.name === 'efs-client')) return undefined;
    return new Promise<{ tree?: number; panes?: Record<string, number> } | undefined>(
      (resolve, reject) => {
        const open = indexedDB.open('efs-client');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('settings')) {
            db.close();
            resolve(undefined);
            return;
          }
          const get = db.transaction('settings').objectStore('settings').get('user');
          get.onsuccess = () => {
            db.close();
            resolve(get.result?.layout);
          };
          get.onerror = () => reject(get.error);
        };
      },
    );
  });
const savedTree = async (page: Page) => (await savedLayout(page))?.tree;

async function drag(page: Page, by: number): Promise<void> {
  const found = await divider(page).boundingBox();
  if (!found) throw new Error('no tree divider');
  const box = { x: found.x + found.width / 2, y: found.y + found.height / 2 };
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x + by / 2, box.y, { steps: 4 });
  await page.mouse.move(box.x + by, box.y, { steps: 4 });
  await page.mouse.up();
}

test('the tree column has the panes’ divider: drag, keys, Home and double click, its name', async ({
  page,
}) => {
  await open(page);
  await expect(split(page)).not.toHaveAttribute('data-solo');
  await expect(divider(page)).toHaveCount(1);
  // Its divider: a separator with a name of its own, in the tab order, 24px to the pointer.
  const separator = await page.evaluate(() => {
    const d = document
      .querySelector('wa-split-panel.efs-tree-split')
      ?.shadowRoot?.querySelector('[part~="divider"]') as HTMLElement;
    const hit = getComputedStyle(d, '::after').width;
    return {
      role: d.getAttribute('role'),
      name: d.getAttribute('aria-label'),
      tabIndex: d.tabIndex,
      now: d.getAttribute('aria-valuenow'),
      min: d.getAttribute('aria-valuemin'),
      max: d.getAttribute('aria-valuemax'),
      hit,
    };
  });
  expect(separator).toMatchObject({
    role: 'separator',
    name: 'Resize navigation',
    tabIndex: 0,
    min: '0',
    max: '100',
  });
  expect(Number(separator.now)).toBeGreaterThan(0);
  await near(page, DEFAULT);

  // Dragged 160px wider, it stays there; the panes take the difference, the page doesn't scroll.
  await drag(page, 160);
  await near(page, DEFAULT + 160);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  // Dragged past either limit, it stops at it.
  await drag(page, 600);
  await near(page, MAX);
  await drag(page, -400);
  await near(page, MIN);

  // The keys: focus is visible on it, the arrows move it, End stops at the maximum, Home resets.
  expect(await focusDivider(page)).toBe(true);
  const before = await treeWidth(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(() => treeWidth(page)).toBeGreaterThan(before);
  await page.keyboard.press('End');
  await near(page, MAX);
  await page.keyboard.press('Home');
  await near(page, DEFAULT);

  // A double click puts the default back too.
  await drag(page, 100);
  await near(page, DEFAULT + 100);
  await press(divider(page), { clickCount: 2 });
  await near(page, DEFAULT);
});

test('the width is kept on this device across a reload; a saved width out of range is clamped', async ({
  page,
}) => {
  await open(page);
  await drag(page, 120);
  await expect
    .poll(async () => Math.abs(((await savedTree(page)) ?? 0) - (DEFAULT + 120)))
    .toBeLessThanOrEqual(4);
  const dragged = await treeWidth(page);
  await page.reload();
  await booted(page);
  await near(page, dragged);

  // A width saved out of range (a larger text size, an older client) lays out at the limit.
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('efs-client');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const store = open.result.transaction('settings', 'readwrite').objectStore('settings');
          const get = store.get('user');
          get.onsuccess = () => {
            const put = store.put({ ...get.result, layout: { tree: 99_999 } }, 'user');
            put.onsuccess = () => {
              open.result.close();
              resolve();
            };
            put.onerror = () => reject(put.error);
          };
        };
      }),
  );
  await page.reload();
  await booted(page);
  await near(page, MAX);
  // Home puts the default back, and the record forgets the width.
  expect(await focusDivider(page)).toBe(true);
  await page.keyboard.press('Home');
  await near(page, DEFAULT);
  await expect.poll(() => savedTree(page)).toBeUndefined();
});

test('a pane divider’s width is kept across a reload too', async ({ page }) => {
  // A file opened by its link, from recorded chain traffic (the SDK's own fixture): Data and the
  // Selected item side by side, with a divider between them.
  await page.setViewportSize({ width: 1512, height: 900 });
  await serveConfig(page);
  await serveDeployment(page);
  const replay = await replayRpc(page, ['pin-verified', 'open-inline']);
  const file = transcript('open-inline').ids.file as `0x${string}`;
  await page.goto(`./#/${link({ kind: 'object', subject: file })}`);
  await booted(page);
  await expect(page.locator('efs-pane-host wa-split-panel[data-depth="0"]')).toHaveCount(1);
  const first = () =>
    page.evaluate(
      () =>
        document
          .querySelector('efs-pane-host wa-split-panel[data-depth="0"] > [slot="start"]')
          ?.getBoundingClientRect().width ?? 0,
    );
  const before = await first();
  const paneDivider = page.getByRole('separator', { name: /^Resize .+ and / });
  await expect(paneDivider).toBeVisible();
  // The panes are laid out again once their widths are measured: the divider's box once it rests.
  await expect.poll(async () => (await paneDivider.boundingBox()) !== null).toBe(true);
  const box = await paneDivider.boundingBox();
  if (!box) throw new Error('no pane divider');
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 30, y, { steps: 4 });
  await page.mouse.move(x + 60, y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(first).toBeGreaterThan(before + 30);
  const moved = await first();
  // Saved once the dragging rests.
  await expect.poll(async () => Object.keys((await savedLayout(page))?.panes ?? {}).length).toBe(1);
  await page.reload();
  await booted(page);
  await expect.poll(async () => Math.abs((await first()) - moved)).toBeLessThanOrEqual(1);
  // Home on a pane's divider is that divider's own (to its floor), never the tree's reset: its key
  // passes through the tree's split on the way.
  await paneDivider.focus();
  await page.keyboard.press('Home');
  await expect.poll(first).toBeLessThan(moved - 30);
  await near(page, DEFAULT);
  expect(replay.misses).toEqual([]);
});

test('a drive’s name is never cut: it wraps between words, whole; its accessible name and tooltip too', async ({
  page,
}) => {
  // A folder's name is cut with an ellipsis instead (folders.spec.ts checks it on a real tree);
  // a network's label never is (PM 2026-12-11: "(Local)" must never read as the real network).
  await open(page);
  const item = page.locator(`efs-files-tree wa-tree-item[data-name="${LONG}"]`);
  const label = item.locator(':scope > span.efs-tree-label');
  await expect(label).toHaveText(LONG);
  const drawn = await label.evaluate((el) => {
    const s = getComputedStyle(el);
    const line = Number.parseFloat(s.lineHeight) || Number.parseFloat(s.fontSize) * 1.6;
    return {
      whole: el.scrollWidth <= el.clientWidth,
      wraps: el.getBoundingClientRect().height > line * 1.5,
      betweenWords: s.overflowWrap === 'normal' && s.wordBreak === 'normal',
    };
  });
  expect(drawn).toEqual({ whole: true, wraps: true, betweenWords: true });
  await expect(page.getByRole('treeitem').nth(1)).toHaveAccessibleName(LONG);
  // Pointed at, the tooltip shows the whole name.
  await label.hover();
  const tip = item.locator(':scope > wa-tooltip');
  await expect(tip).toHaveAttribute('open', '');
  await expect(tip).toHaveText(LONG);
});

for (const scheme of ['light', 'dark'] as const)
  test(`axe finds nothing with the tree divider shown (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme });
    await open(page);
    await expect(split(page)).not.toHaveAttribute('data-solo');
    const found = (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map(
      (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
    );
    expect(found).toEqual([]);
  });

test('at 320 px the tree is in the drawer: no divider, nothing wider than the page', async ({
  page,
}) => {
  await open(page, 320);
  await expect(split(page)).toHaveAttribute('data-solo', '');
  expect(
    await page.evaluate(() => {
      const d = document
        .querySelector('wa-split-panel.efs-tree-split')
        ?.shadowRoot?.querySelector('[part~="divider"]');
      return d ? getComputedStyle(d).display : 'none';
    }),
  ).toBe('none');
  await press(page.locator('wa-button.efs-nav-toggle'));
  await expect(page.locator('wa-page')).toHaveAttribute('nav-open', '');
  await expect(page.locator(`efs-files-tree wa-tree-item[data-name="${LONG}"]`)).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
  ).toBeLessThanOrEqual(0);
});
