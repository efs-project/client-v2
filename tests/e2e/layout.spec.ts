import { link } from '@efs/sdk';
import { expect, type Page, test } from '@playwright/test';
import { testChain } from './chain.ts';
import { press } from './press.ts';
import {
  booted,
  distText,
  replayRpc,
  serveConfig,
  serveDeployment,
  transcript,
} from './support.ts';

const VIEWPORTS = [
  [320, 568],
  [390, 844],
  [768, 1024],
  [1280, 720],
  [2560, 1440],
] as const;

for (const [width, height] of VIEWPORTS) {
  test(`${width}×${height}: no horizontal overflow; panes and navigation adapt`, async ({
    page,
  }, info) => {
    await page.setViewportSize({ width, height });
    await page.goto('./#/~efs/app/files/');
    await booted(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
    ).toBeLessThanOrEqual(0);
    const host = page.locator('efs-pane-host');
    const toggle = page.locator('[data-toggle-nav]');
    // With nothing open only the Overview and Files have something to show (the other panes
    // aren't shown): side by side wherever both fit at their minimums (768 px up), else tabs.
    if (width >= 768) {
      await expect(host.locator('wa-split-panel').first()).toBeVisible();
      await expect(host.locator('wa-tab-group')).toHaveCount(0);
    } else {
      await expect(host.locator('wa-tab-group')).toBeVisible();
    }
    await expect(host.locator('.efs-pane')).toHaveCount(2);
    if (width >= 1280) {
      // Wide: navigation beside the panes.
      await expect(toggle).toBeHidden();
      const main = await page.getByRole('main').boundingBox();
      const nav = await page.getByRole('navigation', { name: 'App navigation' }).boundingBox();
      if (!main || !nav) throw new Error('layout boxes missing');
      expect(nav.x + nav.width).toBeLessThanOrEqual(main.x + 1);
    } else {
      // Narrow: navigation moves behind a toggle.
      await expect(toggle).toBeVisible();
      await press(toggle);
      await expect(page.getByRole('navigation', { name: 'App navigation' })).toBeVisible();
    }
    await page.screenshot({ path: info.outputPath(`layout-${width}.png`) });
  });
}

test('375 px: a file link opens on its Preview tab; the person can still switch tabs', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await serveConfig(page);
  await serveDeployment(page);
  const replay = await replayRpc(page, ['pin-verified', 'open-inline']);
  const { ids } = transcript('open-inline');
  await page.goto(`./#/${link({ kind: 'object', subject: ids.file as `0x${string}` })}`);
  await booted(page);
  const tab = (name: string) => page.getByRole('tab', { name });
  // Lands on the file, not on Overview: how a shared link first looks on a phone.
  await expect(tab('Preview')).toHaveAttribute('aria-selected', 'true');
  const text = page.locator('efs-files-preview .efs-preview-text');
  await expect(text).toHaveText('Meeting at 10:00.\n');
  await expect(text).toBeVisible();
  // The person's choice stands while the link stays the same.
  await press(tab('Overview'));
  await expect(tab('Overview')).toHaveAttribute('aria-selected', 'true');
  await expect(text).toBeHidden();
  // Arriving by the link again (back from another route) shows the file again.
  await page.evaluate(() => {
    location.hash = '#/~efs/app/files/';
  });
  await expect(text).toHaveCount(0);
  await page.goBack();
  await expect(tab('Preview')).toHaveAttribute('aria-selected', 'true');
  await expect(text).toBeVisible();
  expect(replay.misses).toEqual([]);
});

/**
 * Every pane tab's box, against the tab group's (PM, 2026-11-27: at 320 px "Overview" was cut to
 * "erview" under a scroll button). Fitting, the strip has no scroll buttons, and each tab lies
 * wholly inside the group.
 */
const paneTabs = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const group = document.querySelector('efs-pane-host wa-tab-group') as HTMLElement | null;
    if (!group) return null;
    const box = group.getBoundingClientRect();
    const scrollButtons = [...(group.shadowRoot?.querySelectorAll('.scroll-button') ?? [])].filter(
      (b) => (b as HTMLElement).getBoundingClientRect().width > 0,
    ).length;
    const tabs = [...group.querySelectorAll('wa-tab')].map((tab) => {
      const r = tab.getBoundingClientRect();
      return {
        label: tab.textContent?.trim() ?? '',
        active: tab.hasAttribute('active'),
        inside: r.left >= box.left - 0.5 && r.right <= box.right + 0.5,
        width: r.width,
        height: r.height,
      };
    });
    return { scrollButtons, tabs };
  });

for (const width of [320, 1280] as const) {
  test(`${width} px: ${
    width === 320 ? 'every pane tab fits in view; ' : ''
  }a file shows its badge, then its contents, then its facts in a closed Show details`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 720 });
    await serveConfig(page);
    await serveDeployment(page);
    const replay = await replayRpc(page, ['pin-verified', 'open-inline']);
    const { ids } = transcript('open-inline');
    await page.goto(`./#/${link({ kind: 'object', subject: ids.file as `0x${string}` })}`);
    await booted(page);
    const preview = page.locator('efs-files-preview');
    await expect(preview.locator('.efs-preview-text')).toHaveText('Meeting at 10:00.\n');
    const badge = preview.locator('efs-outcome').first();
    const facts = preview.locator('dl.efs-preview-facts');
    const details = preview.locator('details.efs-preview-more');
    if (width === 320) {
      const tabs = await paneTabs(page);
      expect(tabs?.scrollButtons, 'the three tabs fit: no scroll buttons').toBe(0);
      expect(tabs?.tabs.map((t) => t.label)).toEqual(['Overview', 'Files', 'Preview']);
      for (const tab of tabs?.tabs ?? []) {
        expect(tab.inside, `${tab.label}${tab.active ? ' (active)' : ''}: wholly inside`).toBe(
          true,
        );
        // The narrower padding keeps each tab's hit area at least 24×24 px (WCAG 2.5.8, rule 7).
        expect(Math.min(tab.width, tab.height), `${tab.label}: hit area`).toBeGreaterThanOrEqual(
          24,
        );
      }
    }
    // The badge, then the contents, then the facts, in a closed Show details (feedback 2), at
    // every width.
    await expect(details).toHaveCount(1);
    await expect(details).not.toHaveAttribute('open');
    await expect(details.locator(':scope > summary')).toHaveText('Show details');
    await expect(facts).toHaveCount(0);
    const top = async (l: import('@playwright/test').Locator) =>
      (await l.boundingBox())?.y ?? Number.NaN;
    const text = preview.locator('.efs-preview-text');
    expect(await top(badge)).toBeLessThan(await top(text));
    expect(await top(text)).toBeLessThan(await top(details));
    await press(details.locator(':scope > summary'));
    await expect(facts).toBeVisible();
    await expect(facts).toContainText('SHA-256');
    expect(replay.misses).toEqual([]);
  });
}

test('narrow panes switch by tab and keep each view mounted; a pane with nothing to show has no tab', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  // Nothing open: nothing to preview, no README, no poll (James, 2026-12-10).
  await expect(page.getByRole('tab')).toHaveText(['Overview', 'Files']);
  await expect(page.locator('efs-files-preview, efs-files-wiki, efs-files-governance')).toHaveCount(
    0,
  );
  await press(page.getByRole('tab', { name: 'Files' }));
  await expect(page.getByRole('tab', { name: 'Files' })).toHaveAttribute('aria-selected', 'true');
  const files = page.getByRole('tabpanel', { name: 'Files' });
  await expect(files).toBeVisible();
  await expect(files.getByRole('heading', { name: 'Files' })).toBeAttached();
  await press(page.getByRole('tab', { name: 'Overview' }));
  await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute(
    'aria-selected',
    'true',
  );
});

test.describe('touch device', () => {
  test.use({ hasTouch: true, isMobile: false, viewport: { width: 390, height: 844 } });
  test('interactive targets are at least 24×24 CSS px (WCAG 2.5.8)', async ({ page }) => {
    await page.goto('./#/~efs/app/files/');
    await booted(page);
    const targets = page.locator('efs-shell').locator('a, button, wa-button, wa-tab, [role="tab"]');
    for (const target of await targets.all()) {
      if (!(await target.isVisible())) continue;
      // Web Awesome's skip link is visually hidden until focused (then it is full size).
      if (await target.evaluate((e) => e.classList.contains('wa-visually-hidden'))) continue;
      const box = await target.boundingBox();
      if (!box) continue;
      expect(
        box.width,
        await target.evaluate((e) => e.outerHTML.slice(0, 80)),
      ).toBeGreaterThanOrEqual(24);
      expect(
        box.height,
        await target.evaluate((e) => e.outerHTML.slice(0, 80)),
      ).toBeGreaterThanOrEqual(24);
    }
  });
});

test('styles use dynamic viewport units and safe-area insets', () => {
  const css = distText(distText('index.html').match(/assets\/[^"]+\.css/)?.[0] ?? '');
  expect(css).toMatch(/100dvh/);
  expect(css).toMatch(/safe-area-inset/);
});

/**
 * Where the focused control sits against what stays stuck at the top: the deepest focused
 * element's top edge, and the bottom of the pane tab strip (the stack's last part at phone width).
 */
async function focusAgainstStack(page: Page) {
  return page.evaluate(() => {
    let focused = document.activeElement;
    // A menu's button (sort, kind) by its menu, a wa-radio (the List/Icons switch) by its group,
    // Add by its own name.
    const named = focused?.closest('wa-radio-group, wa-dropdown') ?? focused;
    const host =
      named && /^wa-(select|radio-group|dropdown)$/.test(named.localName)
        ? [...named.classList, ...(focused?.classList ?? [])].join(' ')
        : '';
    while (focused?.shadowRoot?.activeElement) focused = focused.shadowRoot.activeElement;
    const strip = document
      .querySelector('efs-pane-host wa-tab-group.efs-pane-tabs')
      ?.shadowRoot?.querySelector('[part~="nav"]');
    return {
      host,
      top: Math.round(focused?.getBoundingClientRect().top ?? -1),
      stack: Math.round(strip?.getBoundingClientRect().bottom ?? Number.NaN),
    };
  });
}

test('320 px: going back up by Shift+Tab, a control is scrolled clear of the sticky header, location bar and tab strip (WCAG 2.4.11)', async ({
  page,
}) => {
  // The realm root's listing (replayed) scrolls at 320 × 568, and the stack covers its top
  // 214 px. Sort and Kind took focus just under the stack's edge, where every engine counted them
  // as in view and left them hidden. The List/Icons switch (one tab stop) comes first, going up.
  const chain = await testChain('client-folders-list', 'The realm root lists its folders.');
  await page.setViewportSize({ width: 320, height: 568 });
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto('./');
  await booted(page);
  await press(page.locator('efs-pane-host wa-tab', { hasText: 'Files' }));
  const listing = page.locator('efs-files-listing');
  await expect(listing.locator('.efs-entry').first()).toBeVisible();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(150);
  await listing.locator('.efs-entry .efs-entry-open').first().focus();
  for (const select of [
    'efs-entries-layout',
    'efs-entries-filter',
    'efs-entries-sort',
    'efs-add',
  ]) {
    await page.keyboard.press('Shift+Tab');
    await expect.poll(async () => (await focusAgainstStack(page)).host).toContain(select);
    await expect
      .poll(async () => {
        const { top, stack } = await focusAgainstStack(page);
        return top >= stack;
      }, `${select} clear of the sticky stack`)
      .toBe(true);
  }

  // The measure is the stuck stack's own bottom. The saves banner scrolls away with the page
  // (PM, 2026-12-04), so one coming (as once there are saves) adds nothing to it.
  const inset = () =>
    page.evaluate(() =>
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--efs-sticky-inset'),
      ),
    );
  const offBy = async () => Math.abs((await inset()) - (await focusAgainstStack(page)).stack);
  await expect.poll(offBy).toBeLessThanOrEqual(1);
  const before = await inset();
  await page.evaluate(() => {
    const banner = document.createElement('div');
    banner.slot = 'banner';
    banner.className = 'efs-test-banner';
    banner.textContent = 'A banner';
    banner.style.blockSize = '3rem';
    document.querySelector('wa-page')?.append(banner);
  });
  await expect(page.locator('.efs-test-banner')).toBeAttached();
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
  await expect.poll(offBy).toBeLessThanOrEqual(1);
  expect(await inset()).toBe(before);
  await expect
    .poll(() => page.locator('.efs-test-banner').evaluate((b) => b.getBoundingClientRect().bottom))
    .toBeLessThanOrEqual(0);
});
