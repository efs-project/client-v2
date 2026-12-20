// The Data pane's Views and the three panes (slice 1, 2026-12-12), on the humanode demo seed's
// /humanode/ (a README, three polls: view.poll.json sets the look, wiki.poll.json the front page,
// featured.poll.json is plain) and the fixture's realm root (no front page):
// - The View is the address's `;view` (docs/design/links.md): Files writes nothing, Back and
//   Forward step through Views, and switching View reads nothing from the chain.
// - Old `;view` values (the old pane names, or anything unknown) open Files, the address kept.
// - A `;view` link draws its own View from the first frame; a poll link never says "Opening the
//   file…" before the poll.
// - The widths at the design width (1512 × 860), at 1280 and at 390, with a poll selected: Data
//   is never the narrowest pane.
// - The folder's settings come from the settings service, not the listing: a filter on Files
//   doesn't take the voted front page away.
// - The Wiki is always there at a folder: with no front page, one quiet line at its floor width,
//   and "Write the wiki page" for a connected person.
//
// Replay runs on the lead's transcripts; one missing fails the test (chain.ts,
// requireRecorded).

import { type Page, test } from '@playwright/test';
import { HUMANODE_CONTENT } from '../../tools/dev/humanode.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect } from './edit-support.ts';
import { chooseView, entries, openRootAsGuest, row, viewButton } from './folder-support.ts';
import { pick, press } from './press.ts';
import { quiet } from './quiet.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

/** The seed's curators (anvil #1 and #3): the site's lens list, as `pnpm demo:humanode` sets it. */
const EDITOR_A = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const EDITOR_B = '0x90f79bf6eb2c4f870365e785982e1f101e93b906';
const CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({ ...n, lensList: [EDITOR_A, EDITOR_B] })),
};
const ADDRESS = 'client-data-views-address';
const FIRST_FRAME = 'client-data-views-first-frame';
const WIDTHS = 'client-data-views-widths';
const NO_FRONT = 'client-wiki-no-front';
const KEPT = 'client-data-views-press-kept';
const NO_OP = 'client-data-views-no-op';
/** The page's chain reads (TEST_CONFIG's RPC, or a local test chain's). */
const RPC = /^(https:\/\/rpc\.example\.net|http:\/\/127\.0\.0\.1:8545)\//;

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

/** Each read on the page has answered: the views' own (`data-reading`) and every poll's. */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('[data-reading]')).toHaveCount(0);
  await expect(page.locator('efs-files-poll[aria-busy="true"]')).toHaveCount(0);
}
const hash = (page: Page) => decodeURIComponent(new URL(page.url()).hash);
const checkedView = (page: Page) =>
  page.locator('efs-files-data-views wa-radio.efs-data-view[aria-checked="true"]');

/** The humanode library, seeded, served, and its config's lens list: a guest's page, not loaded. */
async function humanode(page: Page, name: string, about: string) {
  const chain = await testChain(name, about);
  await chain.seedPack(HUMANODE_CONTENT);
  chain.step('The two editors seed the humanode library with its polls (TEST gate)');
  await chain.attach(page);
  await serveConfig(page, CONFIG);
  await serveDeployment(page, chain.deployment);
  return chain;
}

test('the Data View is in the address: Files writes nothing, Back and Forward step through Views, a switch reads nothing; old ;view values open Files', async ({
  page,
}) => {
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await humanode(
    page,
    ADDRESS,
    'The humanode demo seed; a guest at 1512 px switches the Data View at #/humanode/.',
  );
  try {
    await page.setViewportSize({ width: 1512, height: 860 });
    await page.goto('./#/humanode/');
    await booted(page);
    await settled(page);
    await expect(row(page, 'botkiller.md')).toBeVisible();
    await expect(checkedView(page)).toHaveAttribute('data-view', 'files');
    expect(hash(page)).toMatch(/\/humanode\/$/);
    // Files leaves out what has a View of its own: no poll among its rows.
    await expect(row(page, 'featured.poll.json')).toHaveCount(0);
    chain.step('#/humanode/: Files, no ;view in the address, no poll among its rows');

    // Switching View re-lists nothing: the panes see the link without its ;view. Governance's
    // rows count their polls (one shared read, poll-counts.ts) the first time they are drawn, and
    // Tagged reads its word page the first time it is drawn (never while hidden: a hidden page's
    // reads raced the person's first click, comments.spec); from then on, a switch reads nothing.
    // (Counted from a quiet page.)
    await chooseView(page, 'governance');
    await expect.poll(() => hash(page)).toMatch(/\/humanode\/;governance$/);
    await expect(row(page, 'featured.poll.json')).toBeVisible();
    await expect(row(page, 'botkiller.md')).toHaveCount(0);
    await expect(
      page.locator('efs-files-poll-row .efs-poll-row[data-phase="reading"]'),
    ).toHaveCount(0);
    await chain.idle(1000);
    let reads = 0;
    const methods: string[] = [];
    page.on('request', (r) => {
      if (!RPC.test(r.url())) return;
      reads += 1;
      methods.push(r.postData()?.match(/"method":"([^"]+)"/)?.[1] ?? '?');
    });
    await chooseView(page, 'tagged');
    await expect.poll(() => hash(page)).toMatch(/\/humanode\/;tagged$/);
    await expect(entries(page)).toBeHidden();
    // "Paths under this one" is Files' only.
    await expect(page.locator('efs-files-subpaths')).toBeHidden();
    await quiet(page, chain);
    reads = 0;
    methods.length = 0;
    await chooseView(page, 'media');
    await expect.poll(() => hash(page)).toMatch(/\/humanode\/;media$/);
    await chooseView(page, 'tagged');
    await expect.poll(() => hash(page)).toMatch(/\/humanode\/;tagged$/);
    await settled(page);
    expect(reads, `switching View reads nothing from the chain: ${methods.join(' ')}`).toBe(0);
    chain.step('Governance, Media, Tagged: each in the address; no chain read');

    // Back and Forward step through the Views, each drawn as it was.
    await page.goBack();
    await expect.poll(() => hash(page)).toMatch(/;media$/);
    await expect(checkedView(page)).toHaveAttribute('data-view', 'media');
    await page.goBack();
    await expect.poll(() => hash(page)).toMatch(/;tagged$/);
    await expect(checkedView(page)).toHaveAttribute('data-view', 'tagged');
    await page.goBack();
    await expect.poll(() => hash(page)).toMatch(/;governance$/);
    await expect(checkedView(page)).toHaveAttribute('data-view', 'governance');
    await expect(row(page, 'featured.poll.json')).toBeVisible();
    await page.goBack();
    await expect.poll(() => hash(page)).toMatch(/\/humanode\/$/);
    await expect(checkedView(page)).toHaveAttribute('data-view', 'files');
    await expect(page.locator('efs-files-subpaths')).toBeVisible();
    await page.goForward();
    await expect.poll(() => hash(page)).toMatch(/;governance$/);
    await expect(checkedView(page)).toHaveAttribute('data-view', 'governance');
    await settled(page);
    expect(reads, 'nor does Back or Forward between Views').toBe(0);
    chain.step('Back and Forward step through the Views, with no chain read');

    // Old ;view values: the old pane names and anything unknown open Files; the address is kept.
    for (const old of ['overview', 'wiki', 'files', 'preview', 'nothing-here']) {
      await page.evaluate((v) => {
        location.hash = `#/humanode/;${v}`;
      }, old);
      await expect.poll(() => hash(page)).toMatch(new RegExp(`;${old}$`));
      await expect(checkedView(page), `;${old}`).toHaveAttribute('data-view', 'files');
      await expect(row(page, 'botkiller.md')).toBeVisible();
    }
    chain.step('Old ;view values open Files, the address as written');

    // The folder's settings don't come from the listing: Files filtered to folders only, the
    // voted front page and its line stay.
    await page.evaluate(() => {
      location.hash = '#/humanode/';
    });
    await expect(checkedView(page)).toHaveAttribute('data-view', 'files');
    await expect(page.locator('.efs-front-page')).toBeVisible();
    await pick(entries(page).locator('wa-dropdown.efs-entries-filter'), 'folder');
    await expect(row(page, 'botkiller.md')).toHaveCount(0);
    await settled(page);
    await expect(page.locator('.efs-front-page')).toBeVisible();
    await expect(page.locator('.efs-vote-line[data-decides="front-page"]')).toContainText(
      'Chosen by vote',
    );
    chain.step('A Files filter leaves the voted front page as it was');
    // And All again: the same page, and never "no front page" in between (issue 119).
    await pick(entries(page).locator('wa-dropdown.efs-entries-filter'), 'all');
    await expect(row(page, 'botkiller.md')).toBeVisible();
    await settled(page);
    await expect(page.locator('.efs-front-page')).toBeVisible();
    await expect(page.locator('efs-files-wiki .efs-wiki-empty')).toHaveCount(0);
    chain.step('All again: the front page stays');
  } finally {
    await chain.finish();
  }
});

test('a ;view link draws its View from the first frame; a poll link never says "Opening the file…"', async ({
  page,
}) => {
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await humanode(
    page,
    FIRST_FRAME,
    'The humanode demo seed; a guest at 1512 px opens #/humanode/;governance, then a poll link.',
  );
  try {
    // Every View the bar ever shows checked, and every text the Selected item ever shows, from the
    // page's first frame on (a MutationObserver sees each state the DOM is ever in).
    await page.addInitScript(() => {
      const w = window as unknown as { checkedViews: string[]; openingSeen: number };
      w.checkedViews = [];
      w.openingSeen = 0;
      const note = () => {
        for (const r of document.querySelectorAll('wa-radio.efs-data-view')) {
          const view = (r as HTMLElement).dataset.view ?? '';
          if (r.getAttribute('aria-checked') === 'true')
            if (w.checkedViews.at(-1) !== view) w.checkedViews.push(view);
        }
        // Only where it shows: a poll draws itself, the Preview's element hidden beside it.
        const selected = document.querySelector('efs-files-preview');
        if (selected?.checkVisibility() && selected.textContent?.includes('Opening the file'))
          w.openingSeen += 1;
      };
      new MutationObserver(note).observe(document, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
    });
    await page.setViewportSize({ width: 1512, height: 860 });
    await page.goto('./#/humanode/;governance');
    await booted(page);
    await expect(row(page, 'featured.poll.json')).toBeVisible();
    // Every read answered and the RPC quiet before the next link: a read still out when the page
    // moves on is made or not by timing (Firefox and WebKit replays missed them).
    await quiet(page, chain);
    expect(
      await page.evaluate(() => (window as unknown as { checkedViews: string[] }).checkedViews),
    ).toEqual(['governance']);
    chain.step('#/humanode/;governance: Governance checked from the first frame, never Files');

    // A poll's link, loaded fresh: the poll, with no "Opening the file…" first.
    await page.goto('./#/humanode/featured.poll.json;governance');
    await quiet(page, chain);
    await page.reload();
    await booted(page);
    const poll = page
      .locator('efs-pane-host .efs-selected-drawn efs-files-poll')
      .filter({ hasText: 'Which project should the library feature first?' });
    await expect(poll).toBeVisible();
    await quiet(page, chain);
    // Its kind is the pane's header (its type's icon and word); the pane is named for assistive
    // tech by the item (a poll's title is its question, from the place's one poll read).
    const selectedPane = page.locator('efs-pane-host .efs-pane[data-view="preview"]');
    await expect(selectedPane.locator('.efs-pane-head .efs-pane-title-text')).toHaveText('Poll');
    // One title: the poll's own (its question); the heading doesn't repeat it (PM 2026-12-12).
    await expect(page.locator('.efs-selected-head .efs-selected-name')).toHaveCount(0);
    await expect(poll.locator('.efs-poll-title')).toHaveText(
      'Which project should the library feature first?',
    );
    await expect(
      selectedPane.getByRole('heading', {
        level: 2,
        name: /^Selected item: \W*featured\.poll\.json\W*$/,
      }),
    ).toHaveCount(1);
    expect(
      await page.evaluate(() => (window as unknown as { openingSeen: number }).openingSeen),
    ).toBe(0);
    await expect(checkedView(page)).toHaveAttribute('data-view', 'governance');
    chain.step('A poll link: the poll in the Selected item, never "Opening the file…"');
  } finally {
    await chain.finish();
  }
});

test('with a poll selected: 1512 px holds the tree and three panes, Data never the narrowest; 1280 puts the tree behind its button; 390 makes them tabs', async ({
  page,
}) => {
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await humanode(
    page,
    WIDTHS,
    'The humanode demo seed; a guest opens featured.poll.json at 1512, 1280 and 390 px.',
  );
  try {
    await page.setViewportSize({ width: 1512, height: 860 });
    await page.goto('./#/humanode/featured.poll.json;governance');
    await booted(page);
    await settled(page);
    const widths = () =>
      page.evaluate(() => {
        const w = (sel: string) =>
          Math.round(document.querySelector(sel)?.getBoundingClientRect().width ?? 0);
        return {
          // The tree's column: where the panes start.
          tree: Math.round(
            document.querySelector('efs-pane-host')?.getBoundingClientRect().left ?? 0,
          ),
          wiki: w('efs-pane-host .efs-pane[data-view="wiki"]'),
          data: w('efs-pane-host .efs-pane[data-view="files"]'),
          selected: w('efs-pane-host .efs-pane[data-view="preview"]'),
          overflow: document.documentElement.scrollWidth - innerWidth,
        };
      });
    // The tree's button works here too (James, 2026-12-12): it hides the column, the panes take
    // the room, focus stays on it; pressed again, the tree is back.
    const toggle = page.locator('[data-toggle-nav]');
    const nav = page.getByRole('navigation', { name: 'App navigation' });
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(nav).toBeVisible();
    await press(toggle);
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(nav).toBeHidden();
    await expect(toggle).toBeFocused();
    await press(toggle);
    await expect(nav).toBeVisible();
    await expect(toggle).toBeFocused();
    // The Wiki joins once the folder's listing is read (a file link names the file first).
    await expect(page.locator('efs-pane-host .efs-pane[data-view="wiki"]')).toBeVisible();
    await expect(page.locator('efs-files-wiki .efs-vote-line')).toBeVisible();
    const at1512 = await widths();
    // About 240 / 400 / 430 / 440 (PM 2026-12-12): the tree 15rem, the Wiki 25, Data 27.
    expect(at1512.tree).toBeGreaterThanOrEqual(230);
    expect(at1512.tree).toBeLessThanOrEqual(250);
    expect(Math.abs(at1512.wiki - 400)).toBeLessThanOrEqual(2);
    expect(Math.abs(at1512.data - 432)).toBeLessThanOrEqual(2);
    expect(at1512.selected).toBeGreaterThanOrEqual(416);
    expect(at1512.data, 'Data is never the narrowest').toBeGreaterThanOrEqual(
      Math.min(at1512.wiki, at1512.selected),
    );
    expect(at1512.data).toBeGreaterThan(at1512.wiki);
    expect(at1512.overflow).toBeLessThanOrEqual(0);
    await expect(page.locator('efs-pane-host wa-tab-group')).toHaveCount(0);
    chain.step(
      '1512 px: the tree, the Wiki, Data and the poll side by side; Data not the narrowest',
    );

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(page.getByRole('navigation', { name: 'App navigation' })).toBeHidden();
    await expect(page.locator('[data-toggle-nav]')).toBeVisible();
    await expect(page.locator('efs-pane-host .efs-pane')).toHaveCount(3);
    await expect(page.locator('efs-pane-host wa-tab-group')).toHaveCount(0);
    const at1280 = await widths();
    expect(at1280.data).toBeGreaterThan(at1280.wiki);
    expect(at1280.data).toBeGreaterThanOrEqual(Math.min(at1280.wiki, at1280.selected));
    expect(at1280.overflow).toBeLessThanOrEqual(0);
    chain.step('1280 px: the tree behind its button; the three panes side by side');

    await page.setViewportSize({ width: 390, height: 844 });
    const tabs = page.locator('efs-pane-host wa-tab-group.efs-pane-tabs > wa-tab');
    await expect(tabs).toHaveText(['Wiki', 'Data', 'Selected item']);
    await expect(page.getByRole('tab', { name: 'Selected item' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect((await widths()).overflow).toBeLessThanOrEqual(0);
    // The tree in the drawer: Escape closes it, focus back on the button.
    await press(toggle);
    await expect(nav).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(nav).toBeHidden();
    await expect(toggle).toBeFocused();
    chain.step('390 px: three tabs, the poll in front, nothing sideways; the tree in its drawer');
  } finally {
    await chain.finish();
  }
});

test('the Wiki is always there: with no front page one quiet line at its floor width, and "Write the wiki page" once connected', async ({
  page,
}) => {
  const chain = await testChain(
    NO_FRONT,
    'The fixture seed (no README at the realm root); a guest, then anvil #6, at 1512 px.',
  );
  try {
    await page.setViewportSize({ width: 1512, height: 860 });
    await openRootAsGuest(page, chain);
    const wiki = page.locator('efs-pane-host .efs-pane[data-view="wiki"]');
    await expect(wiki).toContainText('This folder has no front page yet.');
    await expect(wiki.locator('wa-button.efs-front-write')).toHaveCount(0);
    // At its floor (16rem), Data taking the room it leaves.
    const box = await wiki.boundingBox();
    expect(Math.abs((box?.width ?? 0) - 16 * 16)).toBeLessThanOrEqual(2);
    chain.step('A guest: the Wiki says there is no front page yet, at its floor width');

    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
      /Your wallet is on .*Testnet/,
    );
    await page.keyboard.press('Escape');
    const write = wiki.locator('wa-button.efs-front-write');
    await expect(write).toBeVisible();
    await press(write);
    // The same as the Add menu's Write the wiki page: wiki.md, in the Selected item's editor.
    await expect(page.locator('efs-files-preview efs-file-editor')).toBeVisible();
    await expect(
      page.locator('efs-files-preview').getByRole('textbox', { name: 'Name' }),
    ).toHaveValue('wiki.md');
    chain.step('Connected: Write the wiki page starts wiki.md in the editor');
    await expect(viewButton(page, 'files')).toHaveAttribute('aria-checked', 'true');
  } finally {
    await chain.finish();
  }
});

test('a press on a View is never lost to a redraw of the bar before the group says it changed, by click or by arrow key (Issue 194)', async ({
  page,
}) => {
  const chain = await humanode(
    page,
    KEPT,
    'The humanode demo seed; a guest at 1512 px presses a View, and the bar redraws at once.',
  );
  try {
    await page.setViewportSize({ width: 1512, height: 860 });
    await page.goto('./#/humanode/');
    await booted(page);
    await settled(page);
    await expect(checkedView(page)).toHaveAttribute('data-view', 'files');
    await expect(viewButton(page, 'governance')).toBeVisible();
    chain.step('#/humanode/: Files');

    // Web Awesome's radio group takes the press at once but says it changed only after its own
    // update; a read arriving in between redraws the bar. Here, the redraw comes straight away.
    await page.evaluate(() => {
      const bar = document.querySelector('efs-files-data-views') as HTMLElement & {
        requestUpdate(): void;
      };
      // press-raw: the click and the redraw in one task, which press() can't give
      (bar.querySelector('wa-radio[data-view="governance"]') as HTMLElement).click(); // press-raw: (the same)
      bar.requestUpdate();
    });
    await expect.poll(() => hash(page)).toMatch(/\/humanode\/;governance$/);
    await expect(checkedView(page)).toHaveAttribute('data-view', 'governance');
    await expect(row(page, 'featured.poll.json')).toBeVisible();
    // Governance counts its polls the first time it is drawn: every count read before going on,
    // so each browser reads the same.
    await settled(page);
    await expect(
      page.locator('efs-files-poll-row .efs-poll-row[data-phase="reading"]'),
    ).toHaveCount(0);
    chain.step('A click on Governance, the bar redrawn at once: Governance, in the address');

    // The same by keyboard: the arrow key moves the choice back to Files (drawn already, so the
    // switch reads nothing, in every browser), and the bar redraws at once.
    await page.evaluate(() => {
      const bar = document.querySelector('efs-files-data-views') as HTMLElement & {
        requestUpdate(): void;
      };
      const on = bar.querySelector('wa-radio[data-view="governance"]') as HTMLElement;
      on.focus();
      on.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      bar.requestUpdate();
    });
    await expect.poll(() => hash(page)).toMatch(/\/humanode\/$/);
    await expect(checkedView(page)).toHaveAttribute('data-view', 'files');
    await expect(row(page, 'botkiller.md')).toBeVisible();
    chain.step('ArrowLeft from Governance, the bar redrawn at once: Files, in the address');
  } finally {
    await chain.finish();
  }
});

test('the bar never shows a View the address does not have: a choice that ends without moving the address puts it back (Issue 194)', async ({
  page,
}) => {
  const chain = await humanode(
    page,
    NO_OP,
    "The humanode demo seed; a guest at 1512 px; the bar's choice ends without moving the address.",
  );
  try {
    await page.setViewportSize({ width: 1512, height: 860 });
    await page.goto('./#/humanode/');
    await booted(page);
    await settled(page);
    await expect(checkedView(page)).toHaveAttribute('data-view', 'files');
    await expect(viewButton(page, 'governance')).toBeVisible();

    // A choice that goes nowhere (as setView does where there is no address to put it in).
    // (choose is one of the bar's properties: its own redraw is let finish before the press.)
    await page.evaluate(async () => {
      const bar = document.querySelector('efs-files-data-views') as HTMLElement & {
        choose: () => boolean;
        updateComplete: Promise<unknown>;
      };
      bar.choose = () => false;
      await bar.updateComplete;
      (bar.querySelector('wa-radio[data-view="governance"]') as HTMLElement).click(); // press-raw: a stubbed choose, set in this same task
    });
    await expect(checkedView(page)).toHaveAttribute('data-view', 'files');
    await expect(viewButton(page, 'governance')).toHaveAttribute('aria-checked', 'false');
    expect(hash(page)).toMatch(/\/humanode\/$/);
    await expect(row(page, 'botkiller.md')).toBeVisible();
    chain.step(
      'A press on Governance whose choice goes nowhere: the bar shows Files, as the address',
    );
  } finally {
    await chain.finish();
  }
});
