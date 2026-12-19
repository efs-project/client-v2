import { existsSync } from 'node:fs';
import { link } from '@efs/sdk';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { HUMANODE_CONTENT } from '../../tools/dev/humanode.ts';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import {
  entries,
  fileAtRoot,
  fixtureAtRoot,
  openRoot,
  row,
  seededRandom,
} from './folder-support.ts';
import { press } from './press.ts';
import {
  booted,
  DEPLOYMENT,
  distText,
  replayRpc,
  rpcDown,
  serveConfig,
  serveDeployment,
  TEST_CONFIG,
  transcript,
} from './support.ts';

const VIEWPORTS = [
  [320, 568],
  [390, 844],
  [768, 1024],
  [1280, 720],
  [1512, 860],
  [2560, 1440],
] as const;

/** Where the tree is a column beside the panes (shell.ts NAVIGATION_ROOM_REM, 93 rem). */
const TREE_COLUMN_PX = 93 * 16;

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
    const nav = page.getByRole('navigation', { name: 'App navigation' });
    // With no network set up there is no folder: only the Data pane, with nothing to read.
    await expect(host.locator('.efs-pane')).toHaveCount(1);
    await expect(host.locator('wa-tab-group, wa-split-panel')).toHaveCount(0);
    // Narrower than the tree's column, the tree is behind its button, focus coming back to it
    // (the button at the design width: data-views.spec.ts, with a network and its tree).
    if (width < TREE_COLUMN_PX) {
      await expect(toggle).toBeVisible();
      await expect(toggle).toHaveAttribute('aria-expanded', 'false');
      await expect(nav).toBeHidden();
      await press(toggle);
      await expect(nav).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(nav).toBeHidden();
      await expect(toggle).toBeFocused();
    }
    await page.screenshot({ path: info.outputPath(`layout-${width}.png`) });
  });
}

test('375 px: a file link opens on its Selected item tab; the person can still switch tabs', async ({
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
  // Lands on the file, not on Data: how a shared link first looks on a phone.
  await expect(tab('Selected item')).toHaveAttribute('aria-selected', 'true');
  const text = page.locator('efs-files-preview .efs-preview-text');
  await expect(text).toHaveText('Meeting at 10:00.\n');
  await expect(text).toBeVisible();
  // The person's choice stands while the link stays the same.
  await press(tab('Data'));
  await expect(tab('Data')).toHaveAttribute('aria-selected', 'true');
  await expect(text).toBeHidden();
  // Arriving by the link again (back from another route) shows the file again.
  await page.evaluate(() => {
    location.hash = '#/~efs/app/files/';
  });
  await expect(text).toHaveCount(0);
  await page.goBack();
  await expect(tab('Selected item')).toHaveAttribute('aria-selected', 'true');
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
    // The row: the name, the verified check and the chips (opened by its link: the Preview's own).
    const badge = preview.locator('.efs-preview-head');
    const facts = preview.locator('dl.efs-preview-facts');
    const details = preview.locator('wa-details.efs-preview-more');
    if (width === 320) {
      const tabs = await paneTabs(page);
      expect(tabs?.scrollButtons, 'the three tabs fit: no scroll buttons').toBe(0);
      expect(tabs?.tabs.map((t) => t.label)).toEqual(['Data', 'Selected item']);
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
    await expect(details.locator(':scope > [slot="summary"]')).toHaveText('Show details');
    await expect(facts).toHaveCount(0);
    const top = async (l: import('@playwright/test').Locator) =>
      (await l.boundingBox())?.y ?? Number.NaN;
    const text = preview.locator('.efs-preview-text');
    expect(await top(badge)).toBeLessThan(await top(text));
    expect(await top(text)).toBeLessThan(await top(details));
    await press(details.locator(':scope > [slot="summary"]'));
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
  // The realm root, replayed: a folder with no front page and nothing selected. The Wiki is
  // always there (James, 2026-12-12), one quiet line; nothing to show as the Selected item.
  const chain = await testChain('client-folders-list', 'The realm root lists its folders.');
  opened.push(chain);
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto('./');
  await booted(page);
  await expect(page.getByRole('tab')).toHaveText(['Wiki', 'Data']);
  await expect(page.locator('efs-files-preview')).toHaveCount(0);
  // No front page: Data is in front, not the one quiet line.
  await expect(page.getByRole('tab', { name: 'Data' })).toHaveAttribute('aria-selected', 'true');
  await press(page.getByRole('tab', { name: 'Wiki' }));
  await expect(page.getByRole('tab', { name: 'Wiki' })).toHaveAttribute('aria-selected', 'true');
  const wiki = page.getByRole('tabpanel', { name: 'Wiki' });
  await expect(wiki).toContainText('This folder has no front page yet.');
  await press(page.getByRole('tab', { name: 'Data' }));
  const data = page.getByRole('tabpanel', { name: 'Data' });
  await expect(data).toBeVisible();
  await expect(data.getByRole('heading', { name: 'Data' })).toBeAttached();
  // Each view stays mounted: the Wiki's element is the same when it comes back.
  await expect(page.locator('efs-files-wiki')).toHaveCount(1);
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
  // The realm root's listing (replayed) scrolls at 320 px, and the stack covered its top 214 px
  // (178 since issue 128's one-row header and two-row location bar). Sort and Kind took focus just
  // under the stack's edge, where every engine counted them as in view and left them hidden. The
  // List/Icons switch (one tab stop) comes first, going up. 380 px tall: since issue 130 its rows
  // are one line each, and the whole listing fits a 568 px screen, with nothing to scroll.
  const chain = await testChain('client-folders-list', 'The realm root lists its folders.');
  opened.push(chain);
  await fixtureAtRoot(chain);
  await page.setViewportSize({ width: 320, height: 380 });
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto('./');
  await booted(page);
  // No front page at the root: Data is the tab in front.
  await expect(page.locator('efs-pane-host wa-tab', { hasText: 'Data' })).toHaveAttribute('active');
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
    'efs-data-view',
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

  // The measure is the stuck stack's own bottom. The saves notifications float over the bottom
  // of the window, outside <wa-page> (2026-12-12), so they add nothing to it
  // (saves-no-shift.spec.ts measures their own end inset).
  const inset = () =>
    page.evaluate(() =>
      Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--efs-sticky-inset'),
      ),
    );
  const offBy = async () => Math.abs((await inset()) - (await focusAgainstStack(page)).stack);
  await expect.poll(offBy).toBeLessThanOrEqual(1);

  // And the stack itself stays small (issue 128): at most a third of a 568 px screen, so most
  // of it is the page. 178 px in every engine since the header became one row and the location
  // bar two (header 49, location bar 85, tab strip 44); 214 before.
  await page.setViewportSize({ width: 320, height: 568 });
  await frames(page);
  expect(
    (await stack(page)).bottom,
    'the sticky stack, at most a third of the screen',
  ).toBeLessThanOrEqual(568 / 3);
});

/** The small PDF of pdf-preview.spec.ts's first case, whose transcript the phone test borrows. */
const SMALL_PDF = new TextEncoder().encode(
  '%PDF-1.4\n%âãÏÓ\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n',
);

/**
 * Issue 128: on a phone an open file started about two thirds of the way down the first screen
 * (458 px at 390 × 664), under a header of two rows, a location bar of three, a tall gap under
 * the tabs and the file's heading. A verified PDF opened by its link, as a guest on a test
 * network, at an iPhone 14's 390 × 664 and at 320 × 568.
 */
test('phone: an open PDF starts in the top half of the screen, under a one-row header that keeps the Test network tag; nothing scrolls sideways at 320 px', async ({
  page,
}) => {
  // The first case of pdf-preview.spec.ts, borrowed (replay only, as BOOTS above: finishing
  // would check that whole case): the readme's author saves the PDF, then the page opens it.
  const chain = await testChain(
    'client-preview-pdf',
    'The readme holds a small PDF declaring application/pdf.',
  );
  opened.push(chain);
  await chain.editAs?.(0, SMALL_PDF, { mediaType: 'application/pdf' });
  await page.setViewportSize({ width: 390, height: 664 });
  await chain.attach(page);
  await serveConfig(page, TESTNET_CONFIG);
  await serveDeployment(page, chain.deployment);
  await page.goto(`./#/${link({ kind: 'object', subject: chain.ids.file as `0x${string}` })}`);
  await booted(page);
  // The browser's own viewer or the sealed pdf.js one (a phone's coarse pointer, or no viewer):
  // a frame either way, and its top is where the document starts.
  const frame = page.locator('efs-files-preview iframe.efs-preview-pdf');
  await expect(frame).toBeVisible();
  await expect(page.locator('efs-files-preview .efs-preview-verified')).toBeVisible();
  await frames(page);
  const top = await frame.evaluate((el) => el.getBoundingClientRect().top + scrollY);
  // The bound: half the screen (332 px of 664), so the document has at least the lower half of
  // the first screen. Measured after this change: 251 px in Chromium and WebKit, 282 in Firefox
  // (its fonts wrap the file's chips), under a sticky stack of 178 (header 49, location bar 85,
  // tab strip 44); 458 before (the issue's own measure of the live site).
  expect(top, 'the PDF starts in the top half of a 390 × 664 screen').toBeLessThanOrEqual(332);

  // The header is one row: the logo, Connect, the network (its check and the Test network tag)
  // and Settings share a line.
  const middle = (selector: string) =>
    page
      .locator(selector)
      .first()
      .evaluate((el) => {
        const box = el.getBoundingClientRect();
        return box.top + box.height / 2;
      });
  const tag = page.locator('efs-network-indicator .efs-testnet-tag');
  for (const [width, height] of [
    [390, 664],
    [320, 568],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(frame).toBeVisible();
    await frames(page);
    await expect(tag, `${width} px: the Test network tag`).toBeVisible();
    await expect(tag).toHaveText('Test network');
    const logo = await middle('.efs-wordmark');
    for (const selector of [
      'efs-wallet wa-button.efs-wallet-button',
      'efs-network-indicator wa-button',
      '.efs-settings-button',
    ]) {
      expect(
        Math.abs((await middle(selector)) - logo),
        `${width} px: ${selector} beside the logo`,
      ).toBeLessThanOrEqual(4);
    }
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
      `${width} px: no sideways scroll`,
    ).toBeLessThanOrEqual(0);
  }
});

/** Phone sizes: an iPhone 14's screen under Safari's bars, and the narrowest reflow width. */
const PHONES = [
  [390, 664],
  [320, 568],
] as const;

/**
 * Where `target` is drawn: whole inside the viewport (and inside `within`'s box, if named), its
 * words whole inside its own box (a button's base clips them), its size, and whether a press at
 * its middle reaches it (nothing drawn over it there).
 */
const drawn = (target: Locator, within?: string) =>
  target.evaluate((el, within) => {
    const box = el.getBoundingClientRect();
    const [hostSelector, part] = within?.split(' ') ?? [];
    const host = hostSelector ? el.closest(hostSelector) : null;
    const bounds = host
      ? ((part && host.shadowRoot?.querySelector(part)) || host).getBoundingClientRect()
      : new DOMRect(0, 0, document.documentElement.clientWidth, innerHeight);
    const own = (el.shadowRoot?.querySelector('[part~="base"]') ?? el).getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const inside = (b: DOMRect, a: DOMRect) =>
      b.left >= a.left - 0.5 &&
      b.top >= a.top - 0.5 &&
      b.right <= Math.min(a.right, document.documentElement.clientWidth) + 0.5 &&
      b.bottom <= Math.min(a.bottom, innerHeight) + 0.5;
    // Every line box of its shown words, too: a line can stick out of a box that fits, or be
    // clipped by it. Words only said (visually hidden, in a 1 px box) are not drawn.
    const lines: DOMRect[] = [];
    const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      if (!node.textContent?.trim()) continue;
      let said = false;
      for (let up = node.parentElement; up && up !== el.parentElement; up = up.parentElement) {
        const b = up.getBoundingClientRect();
        if (b.width <= 1 && b.height <= 1) said = true;
      }
      if (said) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      lines.push(...[...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0));
    }
    return {
      whole: inside(box, bounds) && lines.every((r) => inside(r, bounds) && inside(r, own)),
      onTop: hit !== null && (hit === el || el.contains(hit)),
      width: Math.round(box.width),
      height: Math.round(box.height),
    };
  }, within);

/** The header's controls, each drawn whole, at least 24 px a side, a press away; no sideways scroll. */
async function headerWhole(page: Page, width: number): Promise<void> {
  for (const selector of ['efs-wallet wa-button.efs-wallet-button', '.efs-settings-button']) {
    const at = await drawn(page.locator(selector));
    expect({ whole: at.whole, onTop: at.onTop }, `${width} px: ${selector}`).toEqual({
      whole: true,
      onTop: true,
    });
    expect(
      Math.min(at.width, at.height),
      `${width} px: ${selector}, 24 px a side`,
    ).toBeGreaterThanOrEqual(24);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    ),
    `${width} px: no sideways scroll`,
  ).toBeLessThanOrEqual(0);
}

/** TEST_CONFIG's network, marked a public test network: the header's widest verified state. */
const TESTNET_CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({ ...n, testnet: true as const })),
};

/**
 * A wallet on another chain than the page's network: anything sent would go to the wrong chain,
 * so its warning must be seen whole at phone width (the header got tighter for issue 128). The
 * wallet button turns warning (its triangle stays when the account's name is hidden), and the
 * wallet dialog says which chain each is on, with the switch a press away.
 */
test('phone: a wallet on another network shows its warning whole in the header and the wallet dialog; nothing scrolls sideways', async ({
  page,
}, info) => {
  // client-folder-create's opening, borrowed (replay only, as BOOTS above: finishing would check
  // that whole case): the realm root, connected as anvil #6. The wallet then says it is on
  // Sepolia (chainChanged), which the page takes as said, with no read.
  const chain = await testChain('client-folder-create', 'The realm root, then a new folder.');
  opened.push(chain);
  await fixtureAtRoot(chain);
  await page.setViewportSize({ width: 390, height: 664 });
  await seededRandom(page);
  await chain.attach(page);
  await serveConfig(page, TESTNET_CONFIG);
  await serveDeployment(page, chain.deployment);
  await page.goto('./#/');
  await booted(page);
  const button = page.locator('efs-wallet wa-button.efs-wallet-button');
  const dialog = page.locator('wa-dialog.efs-wallet-dialog');
  await press(button);
  await expect(dialog).toContainText(/Your wallet is on .*Testnet/);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toHaveAttribute('open');
  await expect(button).toBeFocused();
  chain.walletChainId('0xaa36a7');
  await chain.walletEmits(page, 'chainChanged', '0xaa36a7');
  await expect(button).toHaveAttribute('variant', 'warning');

  const callout = dialog.locator('wa-callout[variant="warning"]');
  const words = callout.locator('p').first();
  const sw = callout.locator('wa-button');
  for (const [width, height] of PHONES) {
    await page.setViewportSize({ width, height });
    await frames(page);
    // The header: the warning button, its triangle drawn, its words said; Settings beside it.
    await expect(button).toHaveAttribute('variant', 'warning');
    await expect(
      button.locator('[slot="start"] wa-icon[name="triangle-exclamation"]'),
    ).toBeVisible();
    await expect(button).toContainText('Wallet on a different network');
    await expect(page.locator('efs-network-indicator .efs-testnet-tag')).toBeVisible();
    await headerWhole(page, width);
    await page.screenshot({ path: info.outputPath(`wrong-network-${width}-header.png`) });

    // The dialog: which chain each is on, and the switch, each line whole inside both the
    // callout (it clips what overflows it) and the dialog's body.
    await press(button);
    await expect(callout).toBeVisible();
    await expect(words).toHaveText(
      /^\s*This page uses \W*Testnet\W* \(chain \W*31337\W*\), but your wallet is on chain \W*11155111\W*\. Saving needs the same network\.\s*$/,
    );
    await expect(sw).toContainText(/Switch wallet to \W*Testnet/);
    const BODY = 'wa-dialog [part~="body"]';
    const CALLOUT = 'wa-callout [part~="message"]';
    await words.scrollIntoViewIfNeeded();
    expect((await drawn(words, BODY)).whole, `${width} px: the callout's words`).toBe(true);
    expect((await drawn(words, CALLOUT)).whole, `${width} px: the callout's words`).toBe(true);
    await sw.scrollIntoViewIfNeeded();
    expect((await drawn(sw, CALLOUT)).whole, `${width} px: Switch, its words whole`).toBe(true);
    const at = await drawn(sw, BODY);
    expect({ whole: at.whole, onTop: at.onTop }, `${width} px: Switch, a press away`).toEqual({
      whole: true,
      onTop: true,
    });
    expect(
      Math.min(at.width, at.height),
      `${width} px: Switch, 24 px a side`,
    ).toBeGreaterThanOrEqual(24);
    await page.screenshot({ path: info.outputPath(`wrong-network-${width}-dialog.png`) });
    await page.keyboard.press('Escape');
    await expect(dialog).not.toHaveAttribute('open');
  }
});

/**
 * A network that is not verified (a deployment that isn't here, or for another chain, or
 * unexpected, or an endpoint down) keeps its words at phone width, wrapped (app.css, the header's
 * container query): each line drawn whole, with Connect and Settings still whole beside it.
 */
const NOT_VERIFIED: Record<string, { says: RegExp; serve: (page: Page) => Promise<void> }> = {
  noDeployment: {
    says: /^\W*Testnet\W* · no EFS deployment$/,
    async serve(page) {
      // The fixture chain's recording (folders.spec.ts, header-stable.spec.ts): no code at
      // LedgerReads. Only its first pin is used, so no finish().
      const chain = await testChain('client-pin-no-code', 'No code at LedgerReads.');
      const doc = JSON.parse(chain.deployment) as { readers: { ledgerReads: string } };
      doc.readers.ledgerReads = '0x000000000000000000000000000000000000dEaD';
      await chain.attach(page);
      await serveConfig(page, TESTNET_CONFIG);
      await serveDeployment(page, JSON.stringify(doc));
    },
  },
  deploymentProblem: {
    says: /^\W*Testnet\W* · setup problem$/,
    async serve(page) {
      // A deployment document for another chain: refused before any RPC.
      await serveConfig(page, {
        ...TESTNET_CONFIG,
        networks: TESTNET_CONFIG.networks.map((n) => ({ ...n, chainId: 11155111 })),
      });
      await serveDeployment(page);
      await rpcDown(page);
    },
  },
  mismatch: {
    says: /^\W*Testnet\W* · unexpected deployment$/,
    async serve(page) {
      const forged = JSON.parse(DEPLOYMENT) as Record<string, unknown>;
      forged.layoutId = `0x${'11'.repeat(32)}`;
      await serveConfig(page, TESTNET_CONFIG);
      await serveDeployment(page, JSON.stringify(forged));
      await replayRpc(page, ['pin-verified']);
    },
  },
  unreachable: {
    says: /^\W*Testnet\W* · unreachable$/,
    async serve(page) {
      await serveConfig(page, TESTNET_CONFIG);
      await serveDeployment(page);
      await rpcDown(page);
    },
  },
};

test('phone: a network that is not verified keeps its words whole in the header, wrapped; nothing scrolls sideways', async ({
  page,
}, info) => {
  const words = page.locator('efs-network-indicator .efs-network-text');
  for (const [state, { says, serve }] of Object.entries(NOT_VERIFIED)) {
    await page.goto('about:blank');
    await page.unrouteAll({ behavior: 'wait' });
    await page.setViewportSize({ width: 390, height: 664 });
    await serve(page);
    await page.goto('./#/~efs/app/files/');
    await booted(page);
    await expect(words, state).toHaveText(says);
    for (const [width, height] of PHONES) {
      await page.setViewportSize({ width, height });
      await frames(page);
      await expect(words).toBeVisible();
      // The button and each line of its words, inside the header and inside the button's base.
      const at = await drawn(page.locator('efs-network-indicator wa-button'), '.efs-header');
      expect(at.whole, `${state}, ${width} px: the network's words whole`).toBe(true);
      await expect(page.locator('efs-network-indicator .efs-testnet-tag')).toBeVisible();
      await headerWhole(page, width);
      await page.screenshot({ path: info.outputPath(`not-verified-${state}-${width}.png`) });
    }
  }
});

/**
 * Why the Data pane can't read is said once (notice.ts readerNotice): the pane's head says it, and
 * the listing, tag list and word page under it draw nothing in its place. On main the slim
 * Overview head and the listing each drew it, two callouts stacked (three at a tag's Tagged View,
 * with its list and word page). Each state not verified, plus "connecting", at the root, a tag
 * and that tag's Tagged View, at the desktop width and at 390 px.
 */
const DATA_NOTICE: Record<string, { says: RegExp; serve: (page: Page) => Promise<void> }> = {
  noDeployment: {
    says: /There's no EFS deployment at this address on/,
    serve: NOT_VERIFIED.noDeployment?.serve as (page: Page) => Promise<void>,
  },
  problem: {
    says: /setup for\W*Testnet\W*has a problem/,
    serve: NOT_VERIFIED.deploymentProblem?.serve as (page: Page) => Promise<void>,
  },
  mismatch: {
    says: /doesn't have the expected EFS deployment/,
    serve: NOT_VERIFIED.mismatch?.serve as (page: Page) => Promise<void>,
  },
  unreachable: {
    says: /Couldn't reach\W*Testnet/,
    serve: NOT_VERIFIED.unreachable?.serve as (page: Page) => Promise<void>,
  },
  connecting: {
    says: /^\s*Connecting to\W*Testnet\W*…\s*$/,
    async serve(page) {
      // The RPC never answers while the state is looked at: the pin stays in flight.
      await serveConfig(page, TESTNET_CONFIG);
      await serveDeployment(page);
      await page.route(/^https:\/\/rpc\.example\.net\//, () => new Promise<void>(() => {}));
    },
  },
};

// One test per state and place: a fresh page each (the test chain attaches once per page).
for (const [state, { says, serve }] of Object.entries(DATA_NOTICE)) {
  for (const at of ['', 'humanode/', 'humanode/;tagged']) {
    test(`${state} at #/${at}: the Data pane says why it can't read once, desktop and 390 px`, async ({
      page,
    }, info) => {
      const data = page.locator('efs-pane-host .efs-pane[data-view="files"]');
      const notices = data.locator('.efs-reader-notice');
      const shot = `data-notice-${state}-${at.replace(/[^a-z]+/g, '-') || 'root'}`;
      await page.setViewportSize({ width: 1280, height: 800 });
      await serve(page);
      await page.goto(`./#/${at}`);
      await booted(page);
      await expect(notices).toHaveCount(1);
      await expect(notices).toBeVisible();
      await expect(notices).toContainText(says);
      if (state === 'noDeployment') {
        // Its buttons still work: Check again pins again, and the one notice stays one.
        await expect(notices.locator('wa-button')).toHaveCount(2);
        await press(notices.locator('wa-button.efs-reader-retry'));
        await expect(notices).toContainText(says);
      }
      await frames(page);
      await expect(notices, 'after a settle').toHaveCount(1);
      await page.screenshot({ path: info.outputPath(`${shot}-1280.png`) });
      await page.setViewportSize({ width: 390, height: 664 });
      const tab = page.getByRole('tab', { name: 'Data' });
      if ((await tab.count()) > 0) await press(tab);
      await frames(page);
      await expect(notices, '390 px').toHaveCount(1);
      await expect(notices, '390 px').toBeVisible();
      await expect(notices, '390 px').toContainText(says);
      await page.screenshot({ path: info.outputPath(`${shot}-390.png`) });
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    });
  }
}

/**
 * The sticky stack as the page lays it out now, measured here on its own: the stuck parts'
 * heights summed, where the lowest one ends, and the root's --efs-sticky-inset
 * (shell/sticky-inset.ts).
 */
const stack = (page: Page) =>
  page.evaluate(() => {
    const wa = document.querySelector('wa-page');
    const parts = [
      ...(wa?.shadowRoot?.querySelectorAll(
        '[part~="banner"], [part~="header"], [part~="subheader"]',
      ) ?? []),
    ];
    const strip = wa
      ?.querySelector('efs-pane-host wa-tab-group.efs-pane-tabs')
      ?.shadowRoot?.querySelector('[part~="nav"]');
    if (strip) parts.push(strip);
    const stuck = parts.filter((part) => getComputedStyle(part).position === 'sticky');
    const boxes = stuck.map((part) => part.getBoundingClientRect());
    return {
      sum: boxes.reduce((sum, box) => sum + box.height, 0),
      bottom: Math.max(0, ...boxes.map((box) => box.bottom)),
      inset: Number.parseFloat(
        getComputedStyle(document.documentElement).getPropertyValue('--efs-sticky-inset'),
      ),
    };
  });
/** How far --efs-sticky-inset is from the stack it stands for, in CSS px (NaN while unset). */
const insetOff = async (page: Page) => {
  const { sum, inset } = await stack(page);
  return sum > 0 ? Math.abs(inset - sum) : Number.NaN;
};
/** Two frames: what changed before this has been laid out, observed and measured. */
const frames = (page: Page) =>
  page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  );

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

/** A fresh boot: a guest with nothing set up, or the realm root's listing (replayed). */
const BOOTS: Record<string, (page: Page) => Promise<void>> = {
  guest: async () => {},
  listing: async (page) => {
    const chain = await testChain('client-folders-list', 'The realm root lists its folders.');
    opened.push(chain);
    await fixtureAtRoot(chain);
    await chain.attach(page);
    await serveConfig(page);
    await serveDeployment(page, chain.deployment);
  },
};

for (const [width, height] of [
  [1280, 800],
  [320, 568],
] as const) {
  for (const [boot, setUp] of Object.entries(BOOTS)) {
    test(`${width}×${height}, fresh boot (${boot}): the sticky inset is the sticky stack's size, and stays so as the location bar fills (WCAG 2.4.11)`, async ({
      page,
    }) => {
      // The shell measured the stack in the middle of a render, as it put the Files path bar into
      // the location bar in place of the lens chip, before the bar's elements had drawn: 69 px
      // for 107 at 1280 px. They drew before the next frame, so its ResizeObserver saw nothing
      // change, and the 69 stayed until the window changed size (every guest boot in Chromium
      // and Firefox, some in WebKit). The page's scroll-padding was then short of the stack.
      await page.setViewportSize({ width, height });
      await setUp(page);
      await page.goto('./');
      await booted(page);
      await expect.poll(() => insetOff(page), 'right after boot').toBeLessThanOrEqual(1);
      await page.evaluate(() => document.fonts.ready.then(() => undefined));
      await frames(page);
      await expect.poll(() => insetOff(page), 'once fonts settle').toBeLessThanOrEqual(1);
      await expect(page.locator('wa-page efs-files-view wa-breadcrumb-item').first()).toBeVisible();
      if (boot === 'listing') {
        await expect(page.locator('efs-files-listing .efs-entry').first()).toBeAttached();
      }
      await frames(page);
      await expect.poll(() => insetOff(page), 'once the path bar fills').toBeLessThanOrEqual(1);
      // And it stays: nothing later moves it off the stack.
      await frames(page);
      expect(await insetOff(page)).toBeLessThanOrEqual(1);
    });
  }
}

test('the sticky inset follows the pane tab strip in and out of the stack as the panes change arrangement (WCAG 2.4.11)', async ({
  page,
}) => {
  // Side by side there is no tab strip; at phone width the panes become tabs and their strip
  // sticks under the location bar. It comes (and goes) a render after the width changes, once the
  // pane host has laid the panes out again.
  await page.setViewportSize({ width: 1280, height: 800 });
  await BOOTS.listing?.(page);
  await page.goto('./');
  await booted(page);
  await expect(page.locator('efs-files-listing .efs-entry').first()).toBeAttached();
  const strip = page.locator('efs-pane-host wa-tab-group.efs-pane-tabs');
  for (const [width, height, tabs] of [
    [320, 568, 1],
    [1280, 800, 0],
    [390, 844, 1],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(strip).toHaveCount(tabs);
    await frames(page);
    await expect.poll(() => insetOff(page), `${width} px`).toBeLessThanOrEqual(1);
    await frames(page);
    expect(await insetOff(page)).toBeLessThanOrEqual(1);
  }
});

/**
 * Scrolls the page until `target` sits just under the stack's bottom edge, covered by it, then
 * focuses it as a script or an app would (a dialog giving focus back, say); then where both are.
 */
async function focusUnderStack(page: Page, target: Locator) {
  const { bottom } = await stack(page);
  const box = await target.evaluate((element) => element.getBoundingClientRect().toJSON());
  await page.evaluate((by) => scrollBy(0, by), box.bottom - (bottom - 1));
  // Placed as asked: its bottom 1 px above the stack's, as after a scroll.
  const placed = await target.evaluate((element) => element.getBoundingClientRect().bottom);
  expect(Math.abs(placed - (bottom - 1))).toBeLessThanOrEqual(1);
  await target.evaluate((element) => (element as HTMLElement).focus());
  await expect(target).toBeFocused();
  return {
    top: await target.evaluate((element) => element.getBoundingClientRect().top),
    bottom: (await stack(page)).bottom,
  };
}

test('320 × 568, fresh boot: a control focused just under the sticky stack after a scroll comes out clear of it (WCAG 2.4.11)', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await BOOTS.listing?.(page);
  await page.goto('./');
  await booted(page);
  await expect(page.locator('efs-pane-host wa-tab', { hasText: 'Data' })).toHaveAttribute('active');
  const open = page.locator('efs-files-listing .efs-entry .efs-entry-open').nth(2);
  await expect(open).toBeVisible();
  // Room to scroll it under the stack whatever the listing's length: recording, the root lists
  // what the shared chain holds by then (four files, not the transcript's folders), and the page
  // ended before the third row could reach the stack (72.5 px short). The test is the stack's
  // scroll padding, not the listing's length.
  await page.evaluate(() => {
    document.body.style.paddingBlockEnd = '100vh';
  });
  await frames(page);
  const { top, bottom } = await focusUnderStack(page, open);
  expect(top).toBeGreaterThanOrEqual(bottom);
});

test('1280 × 400, fresh boot: a control focused just under the sticky stack after a scroll comes out clear of it (WCAG 2.4.11)', async ({
  page,
}) => {
  // Under 30rem tall (a laptop at 200% zoom, say) the page scrolls as a document under the stack.
  // A block after the shell makes room to scroll, touching neither the page nor the stack: the
  // inset stays what boot left it. A row's open link is the control: short, so it can come out
  // whole (the divider between the Wiki and Data runs the panes' full 421 px, taller than what
  // shows under the stack, so no scroll could bring all of it clear).
  await page.setViewportSize({ width: 1280, height: 400 });
  await BOOTS.listing?.(page);
  await page.goto('./');
  await booted(page);
  const open = page.locator('efs-files-listing .efs-entry .efs-entry-open').first();
  await expect(open).toBeVisible();
  await expect(page.locator('wa-page efs-files-view wa-breadcrumb-item').first()).toBeVisible();
  await frames(page);
  await page.evaluate(() => {
    const room = document.createElement('div');
    room.style.blockSize = '100vh';
    document.body.append(room);
  });
  const { top, bottom } = await focusUnderStack(page, open);
  expect(top).toBeGreaterThanOrEqual(bottom);
});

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
  test.skip(
    CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${REFLOW}.json`),
    'not recorded yet: live only',
  );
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

/**
 * Where a folder's parts are drawn at a phone's width (issue 130): the View buttons' and the
 * toolbar's tops and middles, and each row's height, name, facts and "More" button.
 */
const folderLayout = (page: Page) =>
  page.evaluate(() => {
    const middle = (el: Element | null | undefined) => {
      const b = el?.getBoundingClientRect();
      return b && b.height > 0 ? b.top + b.height / 2 : Number.NaN;
    };
    const listing = document.querySelector('efs-files-listing');
    const tools = [
      'wa-button.efs-add',
      'wa-button.efs-entries-sort-button',
      'wa-button.efs-entries-filter-button',
      'wa-radio-group.efs-entries-layout',
    ].map((selector) => middle(listing?.querySelector(selector)));
    const views = [...document.querySelectorAll('wa-radio.efs-data-view')].map((v) =>
      Math.round(v.getBoundingClientRect().top),
    );
    const rows = [...(listing?.querySelectorAll('.efs-entries > li.efs-entry') ?? [])].map((li) => {
      const box = li.getBoundingClientRect();
      const more = li.querySelector('wa-button.efs-card-more')?.getBoundingClientRect();
      return {
        name: li.querySelector('.efs-entry-name')?.textContent?.trim() ?? '',
        // Its icon's inline start: every row's the same, with or without a select box.
        icon: Math.round(
          li.querySelector('.efs-entry-open > wa-icon')?.getBoundingClientRect().left ?? Number.NaN,
        ),
        top: Math.round(box.top),
        height: Math.round(box.height),
        // The name and its facts on one line: their middles level.
        oneLine:
          Math.abs(
            middle(li.querySelector('.efs-entry-name')) -
              middle(li.querySelector('.efs-entry-meta')),
          ) <= 6,
        // Else its facts on the next line, lined up under the name (the hanging indent).
        factsUnderName:
          Math.abs(
            (li.querySelector('.efs-entry-name')?.getBoundingClientRect().left ?? Number.NaN) -
              (li.querySelector('.efs-entry-meta')?.getBoundingClientRect().left ?? Number.NaN),
          ) <= 1,
        buttons: li.querySelectorAll('.efs-entry-actions > wa-button').length,
        more: more
          ? {
              inside: more.top >= box.top - 0.5 && more.bottom <= box.bottom + 0.5,
              width: Math.round(more.width),
              height: Math.round(more.height),
            }
          : undefined,
      };
    });
    return {
      tools,
      views,
      viewsBottom: Math.max(
        ...[...document.querySelectorAll('wa-radio.efs-data-view')].map(
          (v) => v.getBoundingClientRect().bottom,
        ),
      ),
      toolsTop: Math.min(
        ...[...(listing?.querySelectorAll('.efs-listing-toolbar > *') ?? [])]
          .map((el) => el.getBoundingClientRect())
          .filter((b) => b.height > 0)
          .map((b) => b.top),
      ),
      rows,
      showRemovedSwitch: listing?.querySelectorAll('wa-switch.efs-show-removed').length ?? 0,
      sideways: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      innerHeight,
    };
  });

/**
 * Issue 130: on a phone a folder's toolbar took four rows (the Views; Add and the sort; the
 * filter and List or Icons; Show removed) and each entry two lines (its actions on a line of
 * their own), so the first entry started at 56% of the screen (373 px of 664 in a folder of six,
 * connected; 424 px of 568 at 320 px). Now the Views are one row and the toolbar one more (Show
 * removed in the filter's menu), and each entry one line, its actions behind its "More" menu.
 * The realm root connected as anvil #6, with its own a.txt and b.txt and the fixture's four files.
 */
test("phone: a folder's toolbar is one row under the View buttons, each entry one line with its actions in its More menu; desktop keeps its row buttons", async ({
  page,
}) => {
  // client-a11y-select's opening, borrowed (replay only, as BOOTS above: finishing would check
  // that whole case): a.txt and b.txt by anvil #6 at the root, then the root opened, connected.
  const chain = await testChain('client-a11y-select', 'a.txt and b.txt by anvil #6 at the root.');
  opened.push(chain);
  await fileAtRoot(chain, 6, 'a.txt', 'a\n');
  await fileAtRoot(chain, 6, 'b.txt', 'b\n');
  await page.setViewportSize({ width: 390, height: 664 });
  await openRoot(page, chain);
  await expect(row(page, 'a.txt')).toBeVisible();
  // Measured after this change, in every engine: the first entry at 301 px at all three widths
  // (each row 43 px); 373 px at 390 and 424 at 320 before, in a folder of six. The bounds: the
  // top half of a 390 × 664 or 412 × 732 screen, and 320 px of 568.
  for (const [width, height, firstBelow] of [
    [390, 664, 332],
    [320, 568, 320],
    [412, 732, 366],
  ] as const) {
    await page.setViewportSize({ width, height });
    await expect(row(page, 'a.txt').locator('wa-button.efs-card-more')).toBeVisible();
    await frames(page);
    const at = await folderLayout(page);
    expect(at.sideways, `${width} px: no sideways scroll`).toBeLessThanOrEqual(0);
    // The Views on one row, and Add, the sort, the filter and List or Icons on one row under it.
    expect(new Set(at.views).size, `${width} px: the View buttons on one row`).toBe(1);
    expect(at.toolsTop, `${width} px: the toolbar under the View buttons`).toBeGreaterThanOrEqual(
      at.viewsBottom - 0.5,
    );
    const [first, ...rest] = at.tools;
    for (const [i, m] of rest.entries()) {
      expect(
        Math.abs(m - (first ?? Number.NaN)),
        `${width} px: tool ${i + 1} beside Add`,
      ).toBeLessThanOrEqual(4);
    }
    // Show removed is in the filter's menu, not a switch of its own on a third row.
    expect(at.showRemovedSwitch, `${width} px: no Show removed switch`).toBe(0);
    // Each entry one line: its name and facts level (the names here are short), no row buttons,
    // one "More" button inside the row, at least 24 px a side (WCAG 2.5.8).
    expect(at.rows.length).toBe(6);
    for (const r of at.rows) {
      expect(r.buttons, `${width} px ${r.name}: no row buttons`).toBe(0);
      expect(r.more?.inside, `${width} px ${r.name}: its More inside the row`).toBe(true);
      expect(
        Math.min(r.more?.width ?? 0, r.more?.height ?? 0),
        `${width} px ${r.name}: More, 24 px a side`,
      ).toBeGreaterThanOrEqual(24);
      // At 320 px a row without a box keeps the box's room (so the icons line up), and a long
      // name with a picture in its facts (readme.txt, remote.txt) takes two lines there, its
      // facts under its name.
      if (width === 320 && !r.oneLine) {
        expect(r.factsUnderName, `${width} px ${r.name}: facts under the name`).toBe(true);
        expect(r.height, `${width} px ${r.name}: two lines at most`).toBeLessThanOrEqual(72);
      } else {
        expect(r.oneLine, `${width} px ${r.name}: name and facts on one line`).toBe(true);
        expect(r.height, `${width} px ${r.name}: one line`).toBeLessThanOrEqual(48);
      }
    }
    expect(at.rows[0]?.top, `${width} px: the first entry`).toBeLessThanOrEqual(firstBelow);
    // a.txt and b.txt (yours) have a select box, the fixture's four (anvil #0's) none: their
    // icons and names still share one edge.
    expect(new Set(at.rows.map((r) => r.icon)).size, `${width} px: icons line up`).toBe(1);
  }

  // A sort order other than "As listed" shows the filter's dot, the order said only to screen
  // readers here; back to "As listed", no dot.
  await page.setViewportSize({ width: 390, height: 664 });
  const sort = entries(page).locator('wa-dropdown.efs-entries-sort');
  const sortButton = sort.locator('wa-button.efs-entries-sort-button');
  await expect(sortButton.locator('.efs-filter-dot')).toHaveCount(0);
  await press(sortButton);
  await press(sort.locator('wa-dropdown-item.efs-sort-option[value="name"]'));
  await expect(sortButton.locator('.efs-filter-dot')).toHaveCount(1);
  await expect(sortButton).toContainText('Name, A to Z');
  await expect(sort).not.toHaveAttribute('open');
  await press(sortButton);
  await press(sort.locator('wa-dropdown-item.efs-sort-option[value="listed"]'));
  await expect(sortButton.locator('.efs-filter-dot')).toHaveCount(0);
  await expect(sort).not.toHaveAttribute('open');

  // By keyboard, at 320 px: the row's More menu holds what its buttons did, and Escape gives
  // focus back to it.
  await page.setViewportSize({ width: 320, height: 568 });
  const more = row(page, 'a.txt').locator('wa-button.efs-card-more');
  await expect(more).toContainText(/More for\W+a\.txt/);
  await more.focus();
  await expect(more).toBeFocused();
  await page.keyboard.press('Enter');
  const menu = row(page, 'a.txt').locator('wa-dropdown.efs-card-menu');
  await expect(menu.locator('wa-dropdown-item')).toHaveText(['Tag', 'Rename', 'Move', 'Remove']);
  await expect(menu.locator('.efs-card-menu-who')).toHaveText('yours');
  // Open, with focus on its first item, as a person sees it before pressing Escape.
  await expect(menu.locator('wa-dropdown-item').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).not.toHaveAttribute('open');
  await expect(more).toBeFocused();
  // Someone else's entry: Tag, and adding its author to the view.
  const theirs = row(page, 'readme.txt').locator('wa-dropdown.efs-card-menu');
  await press(theirs.locator('wa-button.efs-card-more'));
  await expect(theirs.locator('wa-dropdown-item.efs-card-tag')).toBeVisible();
  await page.keyboard.press('Escape');
  // Closed, focus back on its button (after the menu's closing animation), before the next.
  await expect(theirs.locator('wa-button.efs-card-more')).toBeFocused();
  // The filter's menu holds Show removed, as a checkbox, after the kinds.
  const filter = entries(page).locator('wa-dropdown.efs-entries-filter');
  await filter.locator('wa-button.efs-entries-filter-button').focus();
  await expect(filter.locator('wa-button.efs-entries-filter-button')).toBeFocused();
  await page.keyboard.press('Enter');
  const removed = filter.locator('wa-dropdown-item.efs-filter-removed');
  await expect(removed).toBeVisible();
  await expect(removed).toHaveText('Show removed');
  await expect(removed).toHaveAttribute('type', 'checkbox');
  await expect(filter.locator('wa-dropdown-item').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(filter).not.toHaveAttribute('open');

  // Desktop as it was: the row buttons, the sort's words, and the Show removed switch.
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(row(page, 'a.txt').locator('wa-button.efs-entry-rename')).toBeVisible();
  await expect(row(page, 'a.txt').locator('wa-button.efs-card-more')).toHaveCount(0);
  await expect(entries(page).locator('wa-switch.efs-show-removed')).toBeVisible();
  await expect(entries(page).locator('wa-dropdown-item.efs-filter-removed')).toHaveCount(0);
  await expect(entries(page).locator('.efs-sort-current')).toBeVisible();
  const wide = await folderLayout(page);
  for (const r of wide.rows) expect(r.more, `1280 px ${r.name}: no More menu`).toBeUndefined();
  expect(new Set(wide.rows.map((r) => r.icon)).size, '1280 px: icons line up').toBe(1);
  // The order is written on the button here: no dot.
  await press(sort.locator('wa-button.efs-entries-sort-button'));
  await press(sort.locator('wa-dropdown-item.efs-sort-option[value="name"]'));
  await expect(sort.locator('.efs-sort-current')).toHaveText('Name, A to Z');
  await expect(sort.locator('.efs-filter-dot')).toHaveCount(0);
});

test("phone: Show removed, from the filter's menu, lists the person's removed entries", async ({
  page,
}) => {
  // client-folder-show-removed's opening, borrowed (replay only, as BOOTS above): outer/ by
  // anvil #6 at the root, holding old.txt and inner/, both removed; the root, connected.
  const chain = await testChain(
    'client-folder-show-removed',
    'outer/ by anvil #6 at the root, holding old.txt and inner/, both removed by anvil #6.',
  );
  opened.push(chain);
  await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: done }) => {
    const outer = (
      (await done(
        await files.planCreateFolder(efs, writer, { folder: root, name: 'outer', lens }),
      )) as { created: import('@efs/sdk/files').FolderRef }
    ).created;
    await done(
      await files.planCreateFile(efs, writer, {
        folder: outer,
        name: 'old.txt',
        content: new TextEncoder().encode('old\n'),
        lens,
      }),
    );
    await done(await files.planCreateFolder(efs, writer, { folder: outer, name: 'inner', lens }));
    await done(
      await files.planRemoveEntries(efs, writer, {
        entries: [
          { folder: outer, name: 'old.txt' },
          { folder: outer, name: 'inner' },
        ],
        lens,
      }),
    );
    return { outer: outer.directory };
  });
  await page.setViewportSize({ width: 390, height: 664 });
  await openRoot(page, chain);
  await expect(entries(page).locator('wa-switch.efs-show-removed')).toHaveCount(0);
  const filter = entries(page).locator('wa-dropdown.efs-entries-filter');
  await press(filter.locator('wa-button.efs-entries-filter-button'));
  await press(filter.locator('wa-dropdown-item.efs-filter-removed'));
  // Said only because the whole list was read (COMPLETE): outer/ is yours, and still here.
  await expect(page.locator('efs-files-removed')).toContainText(
    "You haven't removed anything here.",
  );
  // The menu says it is on, and choosing it again turns it off.
  if (!(await filter.evaluate((d) => d.hasAttribute('open')))) {
    await press(filter.locator('wa-button.efs-entries-filter-button'));
  }
  await expect(filter.locator('wa-dropdown-item.efs-filter-removed')).toHaveJSProperty(
    'checked',
    true,
  );
  await press(filter.locator('wa-dropdown-item.efs-filter-removed'));
  await expect(page.locator('efs-files-removed')).toHaveCount(0);
});
