// A folder's view poll in the real app (docs/design/themes.md): with no votes it sets nothing, and
// the folder keeps the app's look (James 2026-12-13); one vote for "Bold" (a theme file, from Node)
// and its choice themes the area of the three panes, never the top bar, the
// location bar or the tree; the poll's TEST mark keeps the app's size inside it, in the theme's
// colours on the pane's own surface; Plain view turns
// the theme off for this folder, is remembered on this device across a reload, and never touches
// the wallet or the chain. A theme never moves a divider or changes a pane's width.
//
// The pack (tests/e2e/theme-pack/) is seeded from Node as the two editors, the poll contracts
// included (local chain only). The theme file's rules themselves (allowlist, floor, pin) are
// tested in themes.spec.ts and the unit tests.

import { readFileSync } from 'node:fs';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect as baseExpect, objectLink } from './edit-support.ts';
import { openPoll, selectedPoll } from './folder-support.ts';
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
/** The area of the three panes, which wears the theme (shell.ts). */
const area = (page: Page) => page.locator('.efs-area');
const THEMED = /^t\d+$/;
/** The Wiki pane's header actions (chrome, named by the pane), where Plain view is. */
const wikiActions = (page: Page) => page.getByRole('group', { name: 'Wiki', exact: true });
const plainSwitch = (page: Page) =>
  wikiActions(page).getByRole('switch', { name: 'Plain view', exact: true });
/**
 * Turns Plain view on or off as a person does: a press on the Web Awesome switch (its inner input
 * is visually hidden, so Playwright's check() never finds it actionable), then its state.
 */
async function setPlain(page: Page, on: boolean): Promise<void> {
  await press(wikiActions(page).locator('wa-switch.efs-view-plain'));
  if (on) await expect(plainSwitch(page)).toBeChecked();
  else await expect(plainSwitch(page)).not.toBeChecked();
}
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
  const target = await wikiActions(page).locator('wa-switch.efs-view-plain').boundingBox();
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
/** The Wiki pane's card colour: Bold's surface when themed. */
const border = (page: Page) =>
  page.evaluate(() => {
    const pane = document.querySelector('efs-pane-host .efs-pane[data-view="wiki"]');
    return pane ? getComputedStyle(pane).backgroundColor : 'missing';
  });
const BOLD = 'rgb(10, 20, 30)';
/** Quiet's card colour (theme-pack/quiet.theme.json). */
const QUIET = 'rgb(253, 252, 248)';
const pack = (name: string) => readFileSync(new URL(`./theme-pack/${name}`, import.meta.url));
const QUIET_BYTES = [...pack('quiet.theme.json')];
/** Bold with its words the colour of its cards: under the contrast floor. */
const DIM_BYTES = [
  ...Buffer.from(
    pack('bold.theme.json')
      .toString('utf8')
      .replaceAll('"--wa-color-text-normal": "#ffffff"', '"--wa-color-text-normal": "#0b1520"'),
  ),
];

type Frame = { theme: string; wiki: string; seen: boolean; line: string; look: string };
/**
 * Added before a load: every animation frame (for about three seconds) in which the panes are
 * drawn, what the area wears, the Wiki pane's card colour, and whether the Wiki shows a page last
 * seen, what the vote line says (data-state) and which look it vouches for (data-look). The first
 * entry is what a person sees first.
 */
function sampleFrames(): void {
  const list: Frame[] = [];
  (window as unknown as { __efsFrames: Frame[] }).__efsFrames = list;
  const tick = () => {
    const pane = document.querySelector('efs-pane-host .efs-pane[data-view="wiki"]');
    if (pane)
      list.push({
        theme: document.querySelector('.efs-area')?.getAttribute('data-efs-theme') ?? '',
        wiki: getComputedStyle(pane).backgroundColor,
        seen: !!document
          .querySelector('efs-files-folder-view')
          ?.shadowRoot?.querySelector('[data-last-seen]'),
        line:
          document.querySelector('efs-files-wiki .efs-vote-line')?.getAttribute('data-state') ?? '',
        look:
          document.querySelector('efs-files-wiki .efs-view-bar')?.getAttribute('data-look') ?? '',
      });
    if (list.length < 180) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
const frames = (page: Page) =>
  page.evaluate(() => (window as unknown as { __efsFrames: Frame[] }).__efsFrames);
async function firstFrame(page: Page): Promise<Frame> {
  await expect.poll(async () => (await frames(page)).length).toBeGreaterThan(0);
  return (await frames(page))[0] as Frame;
}
/**
 * Rewrites what this browser remembers for the folder (the efs-last-seen store) as something else
 * might have: its theme file's bytes.
 */
async function rememberTheme(page: Page, theme: number[]): Promise<void> {
  const changed = await page.evaluate(
    async ({ theme }) =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('efs-last-seen');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const tx = open.result.transaction('places', 'readwrite');
          const store = tx.objectStore('places');
          let n = 0;
          const cursor = store.openCursor();
          cursor.onsuccess = () => {
            const c = cursor.result;
            if (!c) return;
            const r = c.value;
            if (r.look) {
              r.look.theme = new Uint8Array(theme);
              n += 1;
            }
            c.update(r);
            c.continue();
          };
          tx.oncomplete = () => {
            open.result.close();
            resolve(n);
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    { theme },
  );
  expect(changed, 'a remembered look to rewrite').toBeGreaterThan(0);
}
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
/** The outer divider (the Wiki | the rest): its own, not a nested split's (a descendant locator
    pierces shadow roots and finds them all). */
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
 * At 1440 px (the tree behind its button) the Wiki and Data side by side: the Wiki at
 * its ideal, 25 rem, about 0.28 of the panes.
 */
const READING = 0.25;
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
 * The layout has settled at this window width: the navigation is a column exactly when the window
 * holds it (shell.ts NAVIGATION_ROOM_REM, 93 rem), and the first pane split is as wide in two
 * animation frames running. After a resize the column comes in a frame or two later (wa-page's
 * own view switch, then the panes measured again): until then the panes are laid out across the
 * whole window, and every check below would pass on that passing layout.
 */
async function layoutSettled(page: Page, width: number): Promise<void> {
  const column = width >= 93 * 16;
  await expect(page.locator('wa-page.efs-page[data-nav-column]')).toHaveCount(column ? 1 : 0);
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          new Promise<boolean>((done) => {
            const w = () =>
              document
                .querySelector('efs-pane-host wa-split-panel.efs-split[data-depth="0"]')
                ?.getBoundingClientRect().width;
            const first = w();
            requestAnimationFrame(() => requestAnimationFrame(() => done(w() === first)));
          }),
      ),
    )
    .toBe(true);
}

/**
 * How far a divider moves each way from where it is, in px, by keyboard (Home and End go as far
 * as its clamp lets them); then it is put back. Measured on a settled layout only (layoutSettled):
 * the position is a percentage of the split's width, so one taken before the navigation column
 * came in puts the divider back about 64 px off at 1512 px.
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

/** The Plain view switch's host (wa-switch): `disabled` while its save is under way. */
const plainHost = (page: Page) => wikiActions(page).locator('wa-switch.efs-view-plain');

type StoredSettings = {
  layout?: { panes?: Record<string, number> };
  network?: { overrides?: Record<string, { plainViews?: string[] }> };
};
/**
 * The settings record as stored (the efs-client database, platform/settings/store.ts). Opened at
 * the app's version, creating its store as the app does if a save never made it.
 */
const storedSettings = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<StoredSettings | undefined>((done, fail) => {
        const open = indexedDB.open('efs-client', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('settings');
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const get = db.transaction('settings').objectStore('settings').get('user');
          get.onsuccess = () => {
            db.close();
            done(get.result as StoredSettings | undefined);
          };
          get.onerror = () => fail(get.error);
        };
      }),
  );
type Hold = { __efsSettingsWrites: number; __efsReleaseSettings: () => void };
/**
 * Holds the app's next settings saves open: the test's own readwrite transaction on the settings
 * store, kept alive until releaseSettingsWrites, so any save the app starts waits behind it (an
 * IndexedDB rule, no hook in the app). Counts the app's readwrite transactions on the store from
 * now on (settingsWrites).
 */
async function holdSettingsWrites(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((ready, fail) => {
        const w = window as unknown as Hold;
        const open = indexedDB.open('efs-client', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('settings');
        open.onerror = () => fail(open.error);
        open.onsuccess = () => {
          const held = open.result;
          const own = IDBDatabase.prototype.transaction;
          w.__efsSettingsWrites = 0;
          IDBDatabase.prototype.transaction = function (this: IDBDatabase, names, mode, options) {
            if (this !== held && this.name === 'efs-client' && mode === 'readwrite')
              w.__efsSettingsWrites += 1;
            return own.call(this, names, mode, options);
          };
          const store = held.transaction('settings', 'readwrite').objectStore('settings');
          let holding = true;
          // A request at a time keeps the transaction alive (it commits once none is pending).
          const spin = () => {
            if (holding) store.get('efs-test-hold').onsuccess = spin;
          };
          spin();
          w.__efsReleaseSettings = () => {
            holding = false;
            IDBDatabase.prototype.transaction = own;
            store.transaction.oncomplete = () => held.close();
          };
          ready();
        };
      }),
  );
}
const settingsWrites = (page: Page) =>
  page.evaluate(() => (window as unknown as Hold).__efsSettingsWrites);
const releaseSettingsWrites = (page: Page) =>
  page.evaluate(() => (window as unknown as Hold).__efsReleaseSettings());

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
    'A folder with a view poll over two themes (TEST gate): no votes, the app look; one vote for Bold applies; Plain view.',
  );
  try {
    await chain.seedPack(PACK);
    chain.step('Editor A seeds the theme gallery: README, themes/, and its view poll (TEST)');
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, chain);
    // At 1280 px the Wiki and Data side by side (the link is the folder's: nothing selected).
    await expect(page.locator('efs-pane-host wa-tab-group')).toHaveCount(0);

    // No votes yet: the look's poll sets nothing, so the folder keeps the app's look, no Plain
    // view to switch; the Wiki's one line says so and links to the vote (James 2026-12-13).
    const bar = page.locator('efs-files-wiki .efs-view-bar');
    await expect(bar.locator('.efs-vote-line')).toHaveAttribute('data-decides', 'theme');
    await expect(bar.locator('.efs-vote-line')).toHaveAttribute('data-state', 'unvoted');
    await expect(bar.locator('.efs-vote-line')).toContainText(
      /^\W*No votes yet: this folder keeps the app.s look until someone votes\W*See the vote\W*$/,
    );
    await expect(area(page)).not.toHaveAttribute('data-efs-theme', /./);
    await expect(plainSwitch(page)).toHaveCount(0);
    chain.step('No votes: the app look, and the Wiki says so');

    // One vote for Bold, from Node (anvil #5 through the TEST gate); the page reads the poll again
    // when the window regains focus, with no reload.
    await chain.actAs?.(5, async ({ efs, account, rpc, wallet }) => {
      const [bio, { allowInTestGate }] = await Promise.all([
        import('@efs/sdk/integrations/biomapper'),
        import('../../tools/seed/poll/contracts.ts'),
      ]);
      const author = ((await rpc('eth_accounts')) as string[])[1]?.toLowerCase() as string;
      const opened = await bio.openPoll(
        efs,
        { kind: 'file', subject: chain.ids['pack.view-poll'] } as never,
        { lens: efs.lens.from([author as never]) },
      );
      if (opened.status !== 'PRESENT') throw new Error(`openPoll: ${opened.status}`);
      const count = opened.poll.poll.count as { kind: string; scope?: string };
      if (count.kind === 'counter' && count.scope)
        await allowInTestGate(rpc, wallet, account, count.scope, account);
      const planned = await bio.planVote(efs, {
        account: account as never,
        poll: opened.poll,
        choice: 0,
      });
      if (planned.status !== 'PLANNED') throw new Error(`planVote: ${planned.status}`);
      const sent = await bio.sendVote(efs, wallet as never, planned.plan);
      if (sent.status !== 'COMMITTED') throw new Error(`sendVote: ${sent.status}`);
    });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });

    // Themed by the vote: Bold, inside the folder's area only; the Wiki's one line says it was
    // chosen by vote.
    await expect(bar).toHaveAttribute('data-look', /Bold/);
    await expect(bar.locator('.efs-vote-line')).toHaveAttribute('data-decides', 'theme');
    await expect(bar.locator('.efs-vote-line')).toHaveAttribute('data-state', 'chosen');
    // Nothing claims a verified person: the curators are made-up accounts, and the location never
    // calls one biomapped (only the SDK may decide that, and nothing here asks it).
    const location = page.locator('wa-breadcrumb:not(.efs-picker-location)');
    await expect(location).toBeVisible();
    await expect(location).not.toContainText(/biomapped/i);
    await expect(area(page)).toHaveAttribute('data-efs-theme', THEMED);
    await expect.poll(() => border(page)).toBe(BOLD);
    // The README's box (the Wiki's own shadow root) has no frame of the app's and stays
    // contained, isolated and clipped, so its layout keeps to its box.
    const readmeBox = await host(page).evaluate((h) => {
      const s = getComputedStyle(h);
      return {
        frame: s.borderTopStyle,
        contain: s.contain,
        isolation: s.isolation,
        overflow: s.overflowX,
      };
    });
    expect(readmeBox.frame).toBe('none');
    // `layout paint style` is `content` (computed values may give either form), or wider.
    expect(readmeBox.contain).toMatch(/^(content|strict)$|(?=.*\blayout\b)(?=.*\bpaint\b)/);
    expect(readmeBox.isolation).toBe('isolate');
    expect(readmeBox.overflow).toBe('clip');
    await expect(page.getByText(/the folder's own look/)).toHaveCount(0);
    // The backdrop's themes/grid.svg is the verified file, as a data: URL; the image the folder
    // lacks is left out, and the Wiki says so.
    expect(await area(page).evaluate((a) => getComputedStyle(a).backgroundImage)).toContain(
      'data:image/svg+xml',
    );
    await expect(page.locator('.efs-view-dropped')).toBeVisible();
    // The top bar, the location bar and the tree are outside the area: the app's.
    expect(
      await page.evaluate(() => {
        const a = document.querySelector('.efs-area');
        return ['.efs-header', '.efs-subheader', '.efs-navigation']
          .map((s) => document.querySelector(s))
          .filter((el) => el)
          .some((el) => a?.contains(el as Element));
      }),
    ).toBe(false);
    // The README is in the themed area (the Wiki lists no files: James, 2026-12-13); the poll and
    // its TEST mark are not.
    await expect(host(page).locator('.efs-readme-body')).toContainText('Theme gallery');
    // The poll, selected from the Governance View: the SDK's label is TEST; the badge says it in
    // words (files.poll.mark.test).
    await openPoll(page, 'view.poll.json');
    await expect(selectedPoll(page).locator('.efs-poll-mark-result')).toHaveText('Test');
    // The TEST mark (efs-trusted) keeps the app's size and outline width, and takes the theme's
    // colours on the pane's own opaque surface, its outline the colour of its words (the pin:
    // docs/design/themes.md). Measured against the app's by taking the area's mark off for one read.
    const markLook = () =>
      selectedPoll(page)
        .locator('.efs-poll-mark-result')
        .evaluate((m) => {
          const s = getComputedStyle(m);
          return {
            color: s.color,
            background: s.backgroundColor,
            size: s.fontSize,
            border: s.borderTopWidth,
            outline: s.borderTopColor,
          };
        });
    await expect(area(page)).toHaveAttribute('data-efs-theme', THEMED);
    const themedMark = await markLook();
    const id = (await area(page).getAttribute('data-efs-theme')) as string;
    await area(page).evaluate((a) => a.removeAttribute('data-efs-theme'));
    const appMark = await markLook();
    await area(page).evaluate((a, id) => a.setAttribute('data-efs-theme', id), id);
    expect(themedMark.size).toBe(appMark.size);
    expect(themedMark.border).toBe(appMark.border);
    expect(themedMark.background).toBe(BOLD);
    expect(themedMark.outline).toBe(themedMark.color);
    // While the pane around it is Bold's.
    expect(
      await selectedPoll(page).evaluate(
        (p) => getComputedStyle(p.closest('.efs-pane') as Element).backgroundColor,
      ),
    ).toBe(BOLD);
    // The poll's four facts, in chrome (PM 2026-12-10): who asked (the poll entry's author, by
    // name where the network gives one, always with the short address), who can vote (the gate's
    // label), what it decides, and that it stands, with no end time anywhere.
    const poll = selectedPoll(page);
    await expect(poll.locator('.efs-poll-asked')).toHaveText(/0x[0-9a-fA-F]{4}…[0-9a-fA-F]{4}/);
    // A test poll's votes are not people: said once, in the who line (no gate sentence).
    await expect(poll.locator('.efs-poll-who')).toHaveText(
      'Anyone can let anyone vote (a test gate) · its votes are not people',
    );
    await expect(poll.locator('.efs-poll-gate')).toHaveCount(0);
    await expect(poll.locator('.efs-poll-does')).toHaveText(
      "The winner becomes this folder's look, right away.",
    );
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
    chain.step(
      'Bold themes the three panes; the TEST mark keeps the app look; the switch is in the Wiki header',
    );
    // Back to the folder's own link (a poll's object link leaves the folder behind on a reload).
    await page.goBack();
    await page.goBack();
    await expect(page.locator('efs-pane-host .efs-pane[data-view="preview"]')).toHaveCount(0);

    // By default, at every width, the Wiki and Data side by side: the themed box at
    // least 20 rem, wrapped; every divider shown free to move 4 rem each way (PM 2026-12-10: at
    // 1512 px four panes sat at their floors, the Wiki 226 px, and a 190 px drag moved a divider
    // 0).
    for (const width of SWEEP) {
      await page.setViewportSize({ width, height: 900 });
      await layoutSettled(page, width);
      await expect(host(page)).toBeVisible();
      await expect(area(page)).toHaveAttribute('data-efs-theme', THEMED);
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
    // At 1512 px the tree beside the Wiki and Data, no tabs.
    await page.setViewportSize({ width: 1512, height: 900 });
    await layoutSettled(page, 1512);
    await expect(page.locator('efs-pane-host wa-tab-group')).toHaveCount(0);
    // Each divider is named by what it sits between.
    await expect(
      page.getByRole('separator', {
        name: /^Resize \u2068?Wiki\u2069? and \u2068?Data\u2069?$/,
      }),
    ).toHaveCount(1);
    // Plain view is in the Wiki's header row, at its end, never in the themed area. The same at
    // 1280 × 720.
    for (const size of [
      { width: 1512, height: 900 },
      { width: 1280, height: 720 },
    ]) {
      await page.setViewportSize(size);
      await expect(plainSwitch(page)).toBeVisible();
      await expect(page.locator('efs-files-folder-view .efs-view-plain')).toHaveCount(0);
      // Laid out again for the new width (the panes settle a frame or two after the resize).
      await expect(() => inHeaderRow(page)).toPass();
    }
    // The one line saying what the vote chose stays in the body, above the themed area.
    await expect(
      page.locator('efs-pane-host .efs-pane[data-view="wiki"] .efs-pane-body .efs-vote-line'),
    ).toHaveAttribute('data-state', 'chosen');
    // At 320 px the tabs and Plain view don't fit in one row: it takes a row just under the tabs,
    // with nothing scrolling sideways.
    await page.setViewportSize({ width: 320, height: 700 });
    await press(page.getByRole('tab', { name: 'Wiki' }));
    await expect(plainSwitch(page)).toBeVisible();
    await expect.poll(() => overflows(page)).toBe(false);

    await page.setViewportSize({ width: 1440, height: 900 });
    await layoutSettled(page, 1440);
    await expect(page.locator('efs-pane-host .efs-pane[data-view="files"]')).toBeVisible();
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

    // Last seen (docs/design/shell.md, "What this browser remembers"): loaded again, the folder
    // wears Bold in the first frame its panes are drawn in (never the app's look first), the Wiki
    // is there with the page last seen, labelled so until read again; then the fresh read takes over.
    await page.addInitScript(sampleFrames);
    const before = await bar.locator('.efs-vote-line').innerText();
    await page.reload();
    await booted(page);
    let first = await firstFrame(page);
    expect(first.theme).toMatch(THEMED);
    expect(first.wiki).toBe(BOLD);
    expect(first.seen).toBe(true);
    await expect(bar.locator('.efs-vote-line')).toHaveAttribute('data-state', 'chosen');
    await expect(host(page).locator('[data-last-seen]')).toHaveCount(0);
    await expect(host(page).locator('.efs-readme-body')).toContainText('Theme gallery');
    expect(await frames(page)).not.toContainEqual(expect.objectContaining({ theme: '' }));
    // Until this visit read it, the vote line says what is on screen is last seen, and vouches for
    // no look.
    expect((await frames(page)).find((f) => f.line)?.line).toMatch(/^(lastSeen|reading)$/);
    expect(await frames(page)).not.toContainEqual(
      expect.objectContaining({ seen: true, look: expect.stringMatching(/./) }),
    );
    chain.step('Loaded again: Bold and the Wiki from the first frame, then read again');

    // A winner that changed since: the remembered theme (Quiet here) shows first, and the fresh
    // read replaces it in place (the same area, no frame of the app's look between).
    await rememberTheme(page, QUIET_BYTES);
    await page.reload();
    await booted(page);
    first = await firstFrame(page);
    expect(first.wiki).toBe(QUIET);
    await expect.poll(() => border(page)).toBe(BOLD);
    // Never vouched for: no frame's vote line names Quiet as the look chosen.
    expect(await frames(page)).not.toContainEqual(
      expect.objectContaining({ look: expect.stringMatching(/Quiet/) }),
    );
    expect(await frames(page)).not.toContainEqual(expect.objectContaining({ theme: '' }));
    chain.step('A changed winner: the last-seen theme first, then the fresh one in place');

    // A poisoned record (a theme under the contrast floor): the same validator refuses it, so the
    // first frame is the app's look; the vote line says what the chain says, and no wallet is
    // asked. (Nothing that decides a vote or a save can read the record at all: source-rules.)
    await rememberTheme(page, DIM_BYTES);
    await page.reload();
    await booted(page);
    first = await firstFrame(page);
    expect(first.theme).toBe('');
    await expect.poll(() => border(page)).toBe(BOLD);
    await expect(bar.locator('.efs-vote-line')).toHaveAttribute('data-state', 'chosen');
    expect(await bar.locator('.efs-vote-line').innerText()).toBe(before);
    expect(chain.walletCalls).toEqual([]);
    chain.step('A poisoned record: refused by the validator, the vote line unchanged');

    // Plain view: off for this folder, at once, with nothing sent and no wallet asked.
    const wallet = chain.walletCalls.length;
    const sends = chain.rpcSends.length;
    await setPlain(page, true);
    await expect(area(page)).not.toHaveAttribute('data-efs-theme');
    await expect.poll(() => border(page)).not.toBe(BOLD);
    await expect(bar.locator('.efs-vote-line')).toHaveAttribute('data-state', 'plain');
    // Not themed: the same widths (a theme never changes the layout).
    await expect.poll(() => wikiShare(page)).toBeGreaterThan(READING);
    expect(Math.abs((await entriesWidth(page)) - filesAt1440)).toBeLessThan(2);
    chain.step('Plain view turns the theme off');

    // Remembered on this device: still plain after a reload.
    await page.reload();
    await booted(page);
    await expect(plainSwitch(page)).toBeChecked();
    await expect(area(page)).not.toHaveAttribute('data-efs-theme');
    await expect(bar.locator('.efs-vote-line')).toHaveAttribute('data-state', 'plain');
    // Nor for a frame: Plain view keeps the theme last seen off too, and the page last seen.
    await firstFrame(page);
    expect(await frames(page)).not.toContainEqual(
      expect.objectContaining({ theme: expect.stringMatching(THEMED) }),
    );
    expect(await frames(page)).not.toContainEqual(expect.objectContaining({ seen: true }));
    chain.step('After a reload the folder is still plain');

    // And back.
    await setPlain(page, false);
    await expect(area(page)).toHaveAttribute('data-efs-theme', THEMED);
    await expect.poll(() => border(page)).toBe(BOLD);
    await expect.poll(() => wikiShare(page)).toBeGreaterThan(READING);

    // The person's own divider wins: moved by the keyboard (10% a press, from about 42%, down to
    // the Wiki's 16rem minimum, about 18%), it stays put when the theme goes off and on again.
    // Plain view is pressed while the width is still being saved (shell.ts saves it 400 ms after
    // the move): the save is held open, and released only once the press is taken. The tab's
    // saves run in turn (os-state.ts), so both are kept: Plain view stays on, and the width is
    // stored. (They used to build on the same revision: the second conflicted, and the switch
    // sprang back.)
    await expect(plainHost(page)).not.toHaveAttribute('disabled');
    const stored = await storedSettings(page);
    await holdSettingsWrites(page);
    await divider(page).focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await page.keyboard.press('Shift+ArrowLeft');
    await expect.poll(() => wikiShare(page)).toBeLessThan(READING);
    const moved = await wikiShare(page);
    expect(moved).toBeGreaterThan(0.15);
    // The width's save has started, and waits behind the hold.
    await expect.poll(() => settingsWrites(page)).toBe(1);
    await press(plainHost(page));
    // The press is taken: the switch waits for its own save.
    await expect(plainHost(page)).toHaveAttribute('disabled');
    await releaseSettingsWrites(page);
    await expect(plainHost(page)).not.toHaveAttribute('disabled');
    await expect(plainSwitch(page)).toBeChecked();
    const after = await storedSettings(page);
    expect(after?.layout?.panes).toBeDefined();
    expect(after?.layout?.panes).not.toEqual(stored?.layout?.panes);
    expect(
      Object.values(after?.network?.overrides ?? {}).some((o) => (o.plainViews ?? []).length > 0),
    ).toBe(true);
    await expect(area(page)).not.toHaveAttribute('data-efs-theme');
    expect(Math.abs((await wikiShare(page)) - moved)).toBeLessThan(0.01);
    await setPlain(page, false);
    await expect(area(page)).toHaveAttribute('data-efs-theme', THEMED);
    expect(Math.abs((await wikiShare(page)) - moved)).toBeLessThan(0.01);
    chain.step('A divider the person moved stays where they put it');

    // 1024 px: the three panes at their floors. The Wiki shows the folder still themed and
    // confined, with nothing scrolling sideways.
    await page.setViewportSize({ width: 1024, height: 768 });
    await layoutSettled(page, 1024);
    await expect(host(page)).toBeVisible();
    await expect(area(page)).toHaveAttribute('data-efs-theme', THEMED);
    await expect.poll(() => overflows(page)).toBe(false);
    const box = await host(page).boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= 1024).toBe(true);
    expect(chain.walletCalls.length).toBe(wallet);
    expect(chain.rpcSends.length).toBe(sends);
    expect(chain.walletCalls).toEqual([]);
    chain.step('Turning Plain view off themes it again; no wallet call, nothing sent');

    // The operator's start link (efs.config.json `home`): a fresh load of the bare address opens
    // that folder on its Wiki, at 390 px where the panes are tabs (PM, 2026-12-08). Every other
    // folder link keeps opening on Data.
    await page.setViewportSize({ width: 390, height: 844 });
    await serveConfig(page, {
      ...TEST_CONFIG,
      home: `#/${objectLink(chain.ids['pack.gallery'] as string)}`,
    });
    await page.goto('./');
    await booted(page);
    await expect(page).toHaveURL(/#\/~efs\/o\/0x[0-9a-f]{64}$/);
    await expect(page.getByRole('tab', { name: 'Wiki' })).toHaveAttribute('aria-selected', 'true');
    await expect(host(page)).toBeVisible();
    expect(chain.walletCalls).toEqual([]);
    chain.step('The start link, loaded fresh: the folder opens on its Wiki');
  } finally {
    await chain.finish();
  }
});
