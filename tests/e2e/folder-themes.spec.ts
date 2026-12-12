// A folder's view poll in the real app (docs/design/themes.md): the poll's choice (no votes: the
// first listed, "Bold") themes the folder's own area only; the poll, its TEST mark and the
// Plain view switch stay in chrome; Plain view turns the theme off for this folder, is remembered
// on this device across a reload, and never touches the wallet or the chain.
//
// The pack (tests/e2e/theme-pack/) is seeded from Node as the two editors, the poll contracts
// included (local chain only). The sanitizer's rules themselves are tested in themes.spec.ts.

import { existsSync } from 'node:fs';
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
/** The Wiki pane's header actions (chrome, named by the pane), where Plain view is. */
const wikiActions = (page: Page) => page.getByRole('group', { name: 'Wiki', exact: true });
const plainSwitch = (page: Page) =>
  wikiActions(page).getByRole('checkbox', { name: 'Plain view', exact: true });
/**
 * Plain view sits in the Wiki pane's header row, at its inline end: the pane's own header side by
 * side, else the tab strip it shares (James, 2026-12-11). Its box top is within the row's box, it
 * is a 24px target, and no tab name runs under it.
 */
async function inHeaderRow(page: Page): Promise<void> {
  const row = await page.evaluate(() => {
    const pane = document.querySelector('efs-pane-host .efs-pane[data-view="wiki"]');
    const group = pane?.closest('wa-tab-group');
    const head = group
      ? group.shadowRoot?.querySelector('[part~="nav"]')
      : pane?.querySelector(':scope > .efs-pane-head');
    const tabs = group ? [...group.querySelectorAll(':scope > wa-tab')] : [];
    const r = head?.getBoundingClientRect();
    return r
      ? {
          top: r.top,
          bottom: r.bottom,
          right: r.right,
          tabs: tabs.map((t) => {
            const b = t.getBoundingClientRect();
            return { left: b.left, right: b.right };
          }),
        }
      : undefined;
  });
  expect(row).toBeDefined();
  const box = await plainSwitch(page).boundingBox();
  const target = await wikiActions(page).locator('label').boundingBox();
  const actions = await wikiActions(page).boundingBox();
  if (!row || !box || !target || !actions) throw new Error('Plain view or its header not laid out');
  expect(box.y).toBeGreaterThanOrEqual(row.top);
  expect(box.y).toBeLessThan(row.bottom);
  // At the inline end: the header actions' right edge near the row's (Edit README's pencil, when
  // there is one, comes last), Plain view among them.
  expect(row.right - (actions.x + actions.width)).toBeLessThan(40);
  expect(target.x).toBeGreaterThanOrEqual(actions.x);
  expect(target.x + target.width).toBeLessThanOrEqual(actions.x + actions.width + 0.5);
  expect(target.width).toBeGreaterThanOrEqual(24);
  expect(target.height).toBeGreaterThanOrEqual(24);
  for (const tab of row.tabs)
    expect(tab.right <= target.x || tab.left >= target.x + target.width).toBe(true);
}
/** The folder area's border colour: Bold's when themed. */
const border = (page: Page) =>
  page.evaluate(() => {
    const view = document
      .querySelector('efs-files-folder-view')
      ?.shadowRoot?.querySelector('.efs-view');
    return view ? getComputedStyle(view).borderTopColor : 'missing';
  });
const BOLD = 'rgb(10, 20, 30)';
/** The Wiki pane's share of the panes' width, side by side (0 when it isn't in view). */
const wikiShare = (page: Page) =>
  page.evaluate(() => {
    const host = document.querySelector('efs-pane-host');
    const pane = host?.querySelector('wa-split-panel .efs-pane[data-view="wiki"]');
    if (!host || !pane) return 0;
    return pane.getBoundingClientRect().width / host.getBoundingClientRect().width;
  });
/** Whether the folder's area (the host, and the area inside it) is wider than its box: a theme's
    text cut off at the pane's edge instead of wrapping (PM 2026-12-10, at 1280 and 1512 px). */
const areaOverflows = (page: Page) =>
  page.evaluate(() => {
    const host = document.querySelector('efs-files-folder-view');
    const view = host?.shadowRoot?.querySelector('.efs-view');
    if (!host || !view) return 'missing';
    return host.scrollWidth > host.clientWidth || view.scrollWidth > view.clientWidth;
  });
/** Whether the page scrolls sideways. */
const overflows = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
/** The outer divider (Overview and Wiki as tabs | the rest): its own, not a nested split's (a
    descendant locator pierces shadow roots and finds them all). */
const divider = (page: Page) =>
  page.locator('efs-pane-host > wa-split-panel[data-depth="0"] > [part~="divider"]');
/** The Files pane's width in CSS px, side by side (0 when panes are tabs). */
const entriesWidth = (page: Page) =>
  page.evaluate(() => {
    const pane = document.querySelector(
      'efs-pane-host wa-split-panel .efs-pane[data-view="files"]',
    );
    return pane ? pane.getBoundingClientRect().width : 0;
  });
/**
 * At 1440 px (72 rem beside the navigation) the Overview and the Wiki share a pane as tabs, beside
 * Governance and Files (James, 2026-12-10: no Preview with nothing previewed): the Wiki at its
 * ideal, 30 rem, about 0.42 of the panes.
 */
const READING = 0.36;
/** The window widths the layout is checked at by default (PM 2026-12-10). */
const SWEEP = [1280, 1440, 1512, 1728, 1920] as const;
/** At least this wide by default, in CSS px: the folder's themed box (20 rem). */
const BOX_PX = 20 * 16;
/** Every divider shown moves at least 4 rem each way (a pixel for rounding). */
const TRAVEL_PX = 4 * 16 - 1;
/** The panes in view, left to right: each one's view and width, the tabs beside it if any. */
const panesInView = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('efs-pane-host .efs-pane')]
      .filter((pane) => pane.getBoundingClientRect().width > 0)
      .map((pane) => {
        const group = pane.closest('wa-tab-group');
        const tabs = group
          ? [...group.querySelectorAll('wa-tab')].map((t) => t.textContent?.trim())
          : [];
        return {
          view: pane.dataset.view,
          px: Math.round(pane.getBoundingClientRect().width),
          tabs,
        };
      }),
  );
/** A divider's split (by depth), and the width of the slot before it. */
const split = (page: Page, depth: number) =>
  page.locator(`efs-pane-host wa-split-panel.efs-split[data-depth="${depth}"]`).first();
const handle = (page: Page, depth: number) =>
  page
    .locator(`efs-pane-host wa-split-panel.efs-split[data-depth="${depth}"] > [part~="divider"]`)
    .first();
const startPx = (page: Page, depth: number) =>
  split(page, depth).evaluate(
    (s) => s.querySelector(':scope > [slot="start"]')?.getBoundingClientRect().width ?? 0,
  );
/**
 * How far a divider moves each way from where it is, in px, by keyboard (Home and End go as far
 * as its clamp lets them); then it is put back.
 */
async function travel(page: Page, depth: number): Promise<{ shrink: number; grow: number }> {
  const at = await startPx(page, depth);
  const position = await split(page, depth).evaluate(
    (s) => (s as HTMLElement & { position: number }).position,
  );
  await handle(page, depth).focus();
  await page.keyboard.press('Home');
  await expect
    .poll(() => startPx(page, depth), `divider ${depth} toward its start`)
    .toBeLessThan(at - TRAVEL_PX);
  const least = await startPx(page, depth);
  await page.keyboard.press('End');
  await expect
    .poll(() => startPx(page, depth), `divider ${depth} away`)
    .toBeGreaterThan(at + TRAVEL_PX);
  const most = await startPx(page, depth);
  await split(page, depth).evaluate((s, p) => {
    (s as HTMLElement & { position: number }).position = p;
  }, position);
  await expect.poll(async () => Math.abs((await startPx(page, depth)) - at)).toBeLessThan(2);
  return { shrink: Math.round(at - least), grow: Math.round(most - at) };
}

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
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, chain);
    // At 1280 px the Overview and the Wiki share a pane as tabs, beside Governance and Files (the
    // link is the folder's, so Files is the pane it opens on): the folder has a README, so the
    // Wiki is the tab in front (PM 2026-12-10), the folder's area in it.
    await expect(page.getByRole('tab', { name: 'Wiki' })).toHaveAttribute('aria-selected', 'true');

    // Themed: the first choice listed, inside the folder's area only.
    await expect(page.locator('.efs-view-caption')).toContainText(/Theme:.*Bold/);
    // Nothing claims a verified person: the curators are made-up accounts, and the location never
    // calls one biomapped (only the SDK may decide that, and nothing here asks it).
    const location = page.locator('wa-breadcrumb:not(.efs-picker-location)');
    await expect(location).toBeVisible();
    await expect(location).not.toContainText(/biomapped/i);
    await expect(host(page)).toHaveAttribute('data-themed', '');
    await expect.poll(() => border(page)).toBe(BOLD);
    // The themed area reads as the page (James, 2026-12-11): no frame of the app's around it and
    // no caption above it. What confines the theme stays: the area is contained, isolated and
    // clipped, so nothing it draws leaves its box.
    const area = await host(page).evaluate((h) => {
      const s = getComputedStyle(h);
      return {
        frame: s.borderTopStyle,
        contain: s.contain,
        isolation: s.isolation,
        overflow: s.overflowX,
      };
    });
    expect(area.frame).toBe('none');
    // `layout paint style` is `content` (computed values may give either form), or wider.
    expect(area.contain).toMatch(/^(content|strict)$|(?=.*\blayout\b)(?=.*\bpaint\b)/);
    expect(area.isolation).toBe('isolate');
    expect(area.overflow).toBe('clip');
    await expect(page.getByText(/the folder's own look/)).toHaveCount(0);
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
    // The poll's four facts, in chrome (PM 2026-12-10): who asked (the poll entry's author, by
    // name where the network gives one, always with the short address), who can vote (the gate's
    // label), what it decides, and that it stands, with no end time anywhere.
    const poll = page.locator('efs-files-poll');
    await expect(poll.locator('.efs-poll-asked')).toHaveText(/0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}/);
    // A test poll's votes are not people: said once, in the who line (no gate sentence).
    await expect(poll.locator('.efs-poll-who')).toHaveText(
      'Anyone can let anyone vote (a test gate) · its votes are not people',
    );
    await expect(poll.locator('.efs-poll-gate')).toHaveCount(0);
    await expect(poll.locator('.efs-poll-decides')).toHaveText("This folder's look");
    await expect(poll.locator('.efs-poll-standing')).toHaveText(
      'The leading choice applies now. You can change your vote at any time.',
    );
    await expect(poll).not.toContainText(/\b(ends|ended|closes|closed|deadline)\b/i);
    // No verified-human mark beside who asked: a TEST gate on a local chain never has one.
    await expect(poll.locator('.efs-human-mark')).toHaveCount(0);
    expect(
      await page.evaluate(
        () =>
          !!document.querySelector('efs-files-poll') &&
          !document
            .querySelector('efs-files-folder-view')
            ?.contains(document.querySelector('efs-files-poll')),
      ),
    ).toBe(true);
    // Themed, the area wraps to its pane: nothing in it is wider than its box.
    await expect.poll(() => areaOverflows(page)).toBe(false);
    chain.step('Bold themes the folder area; the poll (TEST) and the switch are in chrome');

    // By default, at every width: a pane of its own only where every pane gets its ideal width,
    // else the Overview shares the Wiki's (then Governance too); the themed box at least 20 rem,
    // wrapped; every divider shown free to move 4 rem each way (PM 2026-12-10: at 1512 px four
    // panes sat at their floors, the Wiki 226 px, and a 190 px drag moved a divider 0). Nothing
    // is previewed (the link is the folder's), and the poll stays outside the box.
    for (const width of SWEEP) {
      await page.setViewportSize({ width, height: 900 });
      await expect(host(page)).toBeVisible();
      await expect(host(page)).toHaveAttribute('data-themed', '');
      await expect
        .poll(() => host(page).evaluate((h) => h.getBoundingClientRect().width))
        .toBeGreaterThanOrEqual(BOX_PX);
      await expect.poll(() => areaOverflows(page)).toBe(false);
      expect(await overflows(page)).toBe(false);
      const dividers = await page.locator('efs-pane-host wa-split-panel.efs-split').count();
      const moves = [];
      for (let depth = 0; depth < dividers; depth += 1) {
        const move = await travel(page, depth);
        const name = await handle(page, depth).getAttribute('aria-label');
        moves.push({ name, ...move });
      }
      console.log(
        `layout ${width}: ${JSON.stringify(await panesInView(page))} box ${Math.round(
          await host(page).evaluate((h) => h.getBoundingClientRect().width),
        )} travel ${JSON.stringify(moves)}`,
      );
      if (width === 1512 || width === 1728) {
        await page.screenshot({ path: test.info().outputPath(`folder-themes-${width}.png`) });
      }
    }
    // 1512 is 1440's layout with more room: the Overview and the Wiki as tabs, the Wiki in front.
    await page.setViewportSize({ width: 1512, height: 900 });
    await expect(page.getByRole('tab', { name: 'Wiki' })).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('efs-pane-host .efs-pane[data-view="governance"]')).toBeVisible();
    // Each divider is named by what it sits between.
    await expect(
      page.getByRole('separator', {
        name: /^Resize \u2068?Wiki\u2069? and \u2068?Governance\u2069?$/,
      }),
    ).toHaveCount(1);
    await expect(
      page.getByRole('separator', {
        name: /^Resize \u2068?Governance\u2069? and \u2068?Files\u2069?$/,
      }),
    ).toHaveCount(1);
    // Plain view is in the Wiki's header row, the tab strip's here, at its end, never over a tab
    // name and never in the themed area; Tab from the Wiki's tab lands on it before anything in
    // the folder's area. The same at 1280 × 720.
    for (const size of [
      { width: 1512, height: 900 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(size);
      await expect(page.getByRole('tab', { name: 'Wiki' })).toHaveAttribute(
        'aria-selected',
        'true',
      );
      await expect(plainSwitch(page)).toBeVisible();
      await expect(page.locator('efs-files-folder-view .efs-view-plain')).toHaveCount(0);
      await inHeaderRow(page);
      // Tab from the Wiki tab lands on Plain view. Asserted in Chromium and Linux WebKit (CI), not
      // in WebKit on macOS: there Tab skips checkboxes unless the system's full keyboard access is
      // on, a platform setting rather than the page's (PM 2026-12-11: the same miss on d568242
      // with Linux WebKit green). The rest of this step runs on every engine.
      await page.getByRole('tab', { name: 'Wiki' }).focus();
      await page.keyboard.press('Tab');
      if (!(test.info().project.name === 'webkit' && process.platform === 'darwin')) {
        await expect(plainSwitch(page)).toBeFocused();
      }
    }
    // The caption saying what the poll chose stays in the body, where the themed area starts.
    await expect(
      page.locator('efs-pane-host .efs-pane[data-view="wiki"] .efs-pane-body .efs-view-caption'),
    ).toContainText(/Theme:.*Bold/);
    // At 320 px the tabs and Plain view don't fit in one row: it takes a row just under the tabs,
    // with nothing scrolling sideways.
    await page.setViewportSize({ width: 320, height: 700 });
    await press(page.getByRole('tab', { name: 'Wiki' }));
    await expect(plainSwitch(page)).toBeVisible();
    await expect.poll(() => overflows(page)).toBe(false);

    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.locator('efs-pane-host .efs-pane[data-view="governance"]')).toBeVisible();
    await expect.poll(() => wikiShare(page)).toBeGreaterThan(READING);
    const filesAt1440 = await entriesWidth(page);
    expect(
      await page.evaluate(
        () =>
          !document
            .querySelector('efs-files-folder-view')
            ?.contains(document.querySelector('efs-files-poll')),
      ),
    ).toBe(true);
    chain.step(
      'At 1280 to 1920 px the themed box is 20 rem or more and every divider moves 4 rem each way',
    );

    // Plain view: off for this folder, at once, with nothing sent and no wallet asked.
    const wallet = chain.walletCalls.length;
    const sends = chain.rpcSends.length;
    await plainSwitch(page).check();
    await expect(host(page)).not.toHaveAttribute('data-themed', '');
    await expect.poll(() => border(page)).not.toBe(BOLD);
    await expect(page.locator('.efs-view-caption')).toContainText(/Plain view/);
    // Not themed: the same widths (a theme never changes the layout).
    await expect.poll(() => wikiShare(page)).toBeGreaterThan(READING);
    expect(Math.abs((await entriesWidth(page)) - filesAt1440)).toBeLessThan(2);
    chain.step('Plain view turns the theme off');

    // Remembered on this device: still plain after a reload.
    await page.reload();
    await booted(page);
    await press(page.getByRole('tab', { name: 'Wiki' }));
    await expect(plainSwitch(page)).toBeChecked();
    await expect(host(page)).not.toHaveAttribute('data-themed', '');
    await expect(page.locator('.efs-view-caption')).toContainText(/Plain view/);
    chain.step('After a reload the folder is still plain');

    // And back.
    await plainSwitch(page).uncheck();
    await expect(host(page)).toHaveAttribute('data-themed', '');
    await expect.poll(() => border(page)).toBe(BOLD);
    await expect.poll(() => wikiShare(page)).toBeGreaterThan(READING);

    // The person's own divider wins: moved by the keyboard (10% a press, from about 42%, down to
    // the Wiki's 16rem minimum, about 22%), it stays put when the theme goes off and on again.
    await divider(page).focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(() => wikiShare(page)).toBeLessThan(READING);
    const moved = await wikiShare(page);
    expect(moved).toBeGreaterThan(0.2);
    await plainSwitch(page).check();
    await expect(host(page)).not.toHaveAttribute('data-themed', '');
    expect(Math.abs((await wikiShare(page)) - moved)).toBeLessThan(0.01);
    await plainSwitch(page).uncheck();
    await expect(host(page)).toHaveAttribute('data-themed', '');
    expect(Math.abs((await wikiShare(page)) - moved)).toBeLessThan(0.01);
    chain.step('A divider the person moved stays where they put it');

    // 1024 px: the Overview, Wiki and Governance share one pane as tabs beside Files. The Wiki's
    // tab shows the folder still themed and confined, with nothing scrolling sideways.
    await page.setViewportSize({ width: 1024, height: 768 });
    await press(page.getByRole('tab', { name: 'Wiki' }));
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
    // that folder on its poll (Governance), still at 1024 px where it is a tab (PM, 2026-12-08;
    // James, 2026-12-10). Every other folder link keeps opening on Files (above, Wiki pressed).
    await serveConfig(page, {
      ...TEST_CONFIG,
      home: `#/${objectLink(chain.ids['pack.gallery'] as string)}`,
    });
    await page.goto('./');
    await booted(page);
    await expect(page).toHaveURL(/#\/~efs\/o\/0x[0-9a-f]{64}$/);
    await expect(page.getByRole('tab', { name: 'Governance' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(page.getByRole('region', { name: 'Poll' })).toBeVisible();
    expect(chain.walletCalls).toEqual([]);
    chain.step(
      'The start link, loaded fresh: the folder opens on its Governance, the poll in view',
    );
  } finally {
    await chain.finish();
  }
});

interface LookSample {
  /** 'frame': painted (an animation frame); 'change': a DOM change, painted or not. */
  readonly kind: string;
  readonly caption: string;
  /** The index of the choice the poll says is shown now. */
  readonly shown: string;
  readonly border: string;
}

/**
 * What the page shows of the look's change, sampled on every animation frame (what is painted)
 * and on every DOM change (what was ever there): the view bar's line, which choice the poll says is
 * shown now, and the folder area's border (Bold's while its sheet is on).
 */
async function watchLook(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as { __look: LookSample[]; __lookStop: boolean };
    w.__look = [];
    w.__lookStop = false;
    const sample = (kind: string) => {
      const caption =
        document
          .querySelector('efs-files-wiki .efs-view-bar .efs-view-caption')
          ?.textContent?.replace(/\s+/g, ' ')
          .trim() ?? '';
      const poll = document.querySelector('efs-files-poll');
      const shown = poll
        ? [...poll.querySelectorAll('.efs-poll-choice')]
            .filter((c) => c.querySelector('.efs-poll-shown'))
            .map((c) => c.getAttribute('data-index'))
            .join(',')
        : '';
      const view = document
        .querySelector('efs-files-folder-view')
        ?.shadowRoot?.querySelector('.efs-view');
      const border = view ? getComputedStyle(view).borderTopColor : 'missing';
      w.__look.push({ kind, caption, shown, border });
    };
    const frame = () => {
      if (w.__lookStop) return;
      sample('frame');
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
    const observer = new MutationObserver(() => {
      if (w.__lookStop) observer.disconnect();
      else sample('change');
    });
    observer.observe(document.body, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
    });
  });
}

const VOTE_CASE = 'client-folder-themes-vote';

test('a vote that changes the winner says at once that the new look is being read, the old theme on meanwhile, and never the old label beside the new "Shown now"', async ({
  page,
}) => {
  test.skip(
    CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${VOTE_CASE}.json`),
    `replay needs tests/e2e/transcripts/${VOTE_CASE}.json (pnpm transcripts:record)`,
  );
  test.setTimeout(Math.max(120_000, test.info().timeout));
  const chain = await testChain(
    VOTE_CASE,
    'The theme gallery (Bold applies, no votes); anvil #6, let in at the TEST gate, votes Quiet at 1280 px.',
  );
  try {
    await chain.seedPack(PACK);
    await chain.testPollGate();
    chain.step('Editor A seeds the theme gallery; anvil #6 is let in at the TEST gate');
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, chain);
    await expect(page.locator('.efs-view-caption')).toContainText(/Theme:.*Bold/);
    await expect.poll(() => border(page)).toBe(BOLD);
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(/Your wallet is on/);
    await page.keyboard.press('Escape');
    chain.step('At 1280 px: Bold applies; connected as anvil #6');

    // At 1280 px the poll is a tab beside the Wiki: the person chooses it and votes Quiet.
    await press(page.getByRole('tab', { name: 'Governance' }));
    const poll = page.locator('efs-files-poll');
    const quiet = poll.locator('.efs-poll-choice[data-index="1"]');
    await expect(poll.locator('.efs-poll-choice[data-index="0"] .efs-poll-shown')).toHaveCount(1);
    await press(quiet.locator('wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    await watchLook(page);
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(quiet).toContainText('1 vote');
    await expect(quiet.locator('.efs-poll-shown')).toHaveCount(1);
    // Read: Quiet names no theme, so the folder is shown plain, said with its label.
    await expect(page.locator('efs-files-wiki .efs-view-bar')).not.toHaveAttribute('data-next', '');
    await expect(page.locator('.efs-view-caption')).toContainText(/Quiet/);
    await expect.poll(() => border(page)).not.toBe(BOLD);
    const seen = await page.evaluate(() => {
      const w = window as unknown as { __look: LookSample[]; __lookStop: boolean };
      w.__lookStop = true;
      return w.__look;
    });
    // From the frame Quiet is shown now, the bar never names Bold as the look.
    const mixed = seen.filter(
      (s) => s.kind === 'frame' && s.shown === '1' && /Bold/.test(s.caption),
    );
    expect(mixed, 'a frame with Bold named beside "Shown now" on Quiet').toEqual([]);
    // It says the new look is being read, Bold's sheet still on, before Quiet's look applies.
    const reading = /^Reading the new look the poll chose \(.?Quiet.?\)…$/;
    const first = seen.findIndex((s) => reading.test(s.caption));
    expect(first, 'the "Reading the new look" line').toBeGreaterThanOrEqual(0);
    expect(seen[first]?.border).toBe(BOLD);
    const applied = seen.findIndex((s) => s.border !== BOLD && s.border !== 'missing');
    expect(first).toBeLessThan(applied);
    chain.step('Voted Quiet: "Reading the new look the poll chose (Quiet)…", Bold on, then Quiet');
  } finally {
    await chain.finish();
  }
});
