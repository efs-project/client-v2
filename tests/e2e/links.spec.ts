// Links (docs/design/links.md): chain heads, the address bar's form, old links redirected, Copy
// link with the head, and the sender's suggested view.

import { link } from '@efs/sdk';
import { suggestLens } from '@efs/sdk/links';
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

const objectLink = (subject: string) => link({ kind: 'object', subject: subject as `0x${string}` });
const hash = (page: Page) => new URL(page.url()).hash;
const preview = (page: Page) => page.locator('efs-files-preview');
const location = (page: Page) => page.locator('efs-files-view');
/** TEST_CONFIG with a short name for its one network (chain 31337). */
const NAMED = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({ ...n, shortName: 'tn' })),
};
const ACCOUNT = `0x${'12'.repeat(20)}`;

test("a chain number is shown as the network's short name, left out on the default network", async ({
  page,
}) => {
  await serveConfig(page, NAMED);
  await serveDeployment(page);
  await replayRpc(page, ['pin-verified', 'open-inline']);
  const file = transcript('open-inline').ids.file as string;
  await page.goto(`./#31337/${objectLink(file)}`);
  await booted(page);
  await expect(preview(page).locator('.efs-preview-text')).toHaveText('Meeting at 10:00.\n');
  await expect.poll(() => hash(page)).toBe(`#/${objectLink(file)}`);
});

test('Copy link always writes the chain head, which the address bar leaves out', async ({
  page,
}) => {
  await page.addInitScript(() => {
    const copied: string[] = [];
    (window as unknown as { copied: string[] }).copied = copied;
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => void copied.push(text) },
    });
  });
  await serveConfig(page, NAMED);
  await rpcDown(page);
  const file = transcript('open-inline').ids.file as string;
  await page.goto(`./#tn/${objectLink(file)}`);
  await booted(page);
  await expect.poll(() => hash(page)).toBe(`#/${objectLink(file)}`);
  // Copy link is the location bar's copy button (wa-copy-button): the outcome is announced.
  await press(location(page).getByRole('button', { name: 'Copy link' }));
  await expect(page.getByRole('log').filter({ hasText: 'Copied a link' })).toHaveCount(1);
  const copied = await page.evaluate(() => (window as unknown as { copied: string[] }).copied);
  expect(copied.map((u) => new URL(u).hash)).toEqual([`#tn/${objectLink(file)}`]);
  // It is this page's own address otherwise: same origin and path.
  expect(new URL(copied[0] as string).pathname).toBe(new URL(page.url()).pathname);
});

test('a link to a network this site does not set up says so, and is never redirected', async ({
  page,
}) => {
  await serveConfig(page);
  const file = transcript('open-inline').ids.file as string;
  for (const [given, named] of [
    [`#1/${objectLink(file)}`, '1'],
    // With a Lens: no "Use my view" either, which would lead to the default network.
    [`#1/${objectLink(file)}?lenses=${ACCOUNT}`, '1'],
  ] as const) {
    await page.goto(`./${given}`);
    await booted(page);
    await expect(page.locator('efs-network-indicator')).toContainText('Network not set up here');
    const main = page.getByRole('main');
    await expect(
      main.getByText("This link is for a network this site doesn't set up").first(),
    ).toBeVisible();
    await expect(main.locator('code', { hasText: new RegExp(`^${named}$`) }).first()).toBeVisible();
    expect(hash(page)).toBe(given);
    await expect(location(page).getByRole('link', { name: 'Use my view' })).toHaveCount(0);
    await expect(location(page).getByRole('button', { name: 'Copy link' })).toHaveCount(0);
  }
});

/** TEST_CONFIG and a second network (short name "sec") this site also sets up. */
const TWO = {
  ...TEST_CONFIG,
  networks: [
    ...TEST_CONFIG.networks,
    { ...TEST_CONFIG.networks[0], id: 'second', label: 'Second', chainId: 99, shortName: 'sec' },
  ],
};

/**
 * The details choice as the settings record holds it (undefined before any save). Read only: it
 * never creates the database, which would leave the app an empty one with no settings store.
 */
const savedDetails = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<unknown>((resolve) => {
        const open = indexedDB.open('efs-client');
        open.onupgradeneeded = () => open.transaction?.abort();
        open.onerror = () => resolve(undefined);
        open.onsuccess = () => {
          if (!open.result.objectStoreNames.contains('settings')) {
            open.result.close();
            resolve(undefined);
            return;
          }
          const get = open.result.transaction('settings').objectStore('settings').get('user');
          get.onsuccess = () => {
            resolve(
              (get.result as { views?: { folder?: { details?: unknown } } })?.views?.folder
                ?.details,
            );
            open.result.close();
          };
        };
      }),
  );

test("a setting saved before a new link's hashchange arrives never rewrites the new link", async ({
  page,
}) => {
  // The address-bar redirect runs again on any settings change. Between a hash change and its
  // hashchange event the route it is given, and the network that route chose, are still the old
  // ones: it once wrote the old link back over the new (CI, 2026-12-08: "Show details" saved
  // just as a link was opened), and a first fix put a headed link on the default chain instead.
  // pushState stands for that window: the address moves, and no hashchange comes.
  await serveConfig(page, TWO);
  await serveDeployment(page);
  await replayRpc(page, ['pin-verified', 'open-inline']);
  const file = transcript('open-inline').ids.file as string;
  for (const moved of [
    '#/not-a-link',
    // A chain this site doesn't set up, and the second one it does: never the default chain.
    '#xyz/not-a-link',
    '#sec/not-a-link',
    // An in-page anchor: no link at all.
    '#an-anchor',
  ]) {
    await page.goto(`./#/${objectLink(file)}`);
    await booted(page);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('Meeting at 10:00.\n');
    await page.evaluate((to) => history.pushState(history.state, '', to), moved);
    const details = preview(page).locator('wa-details.efs-preview-more');
    const opening = (await details.getAttribute('open')) === null;
    await press(details.locator(':scope > [slot="summary"]'));
    // Once the record holds the change, the redirect has run again on it.
    await expect.poll(() => savedDetails(page), moved).toBe(opening);
    await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
    expect(hash(page), moved).toBe(moved);
  }
});

test('the retired old forms are plain paths: never redirected', async ({ page }) => {
  await serveConfig(page);
  await rpcDown(page);
  for (const [given, words] of [
    ['#/files/some/folder/', ['files', 'some', 'folder']],
    ['#/r/sepolia/notes/', ['r', 'sepolia', 'notes']],
  ] as const) {
    await page.goto(`./${given}`);
    await booted(page);
    // The place on screen is that path: its own words, in order, as the location's crumbs (no
    // Files app, no Sepolia), with the path's Data pane (unreadable here: the RPC is down, and
    // its head says so, once).
    await expect(page.locator('efs-files-view wa-breadcrumb > wa-breadcrumb-item')).toHaveText([
      ...words,
    ]);
    const data = page.locator('efs-pane-host .efs-pane[data-view="files"]');
    await expect(data.locator('efs-files-listing')).toBeAttached();
    await expect(data.locator('.efs-reader-notice')).toHaveCount(1);
    await expect(data.locator('.efs-reader-notice')).toBeVisible();
    // Only the address bar's canonical form (a place keeps its trailing slash), never another
    // network or app.
    await expect.poll(() => hash(page)).toBe(given);
  }
});

test("the start link at a shared path, with its trailing slash: the bare address opens it on its Overview (without the slash: folders.spec, the PM's review)", async ({
  page,
}) => {
  // Narrow enough that the Wiki and Data are tabs: 600 px, under 40 rem of pane area, is one
  // pane at a time though their floors would fit (shell/pane-widths.ts ONE_PANE_UNDER_REM, PM
  // 2026-12-11). With the RPC down nothing is listed, so no poll or README pane: the start folder
  // opens on its Wiki.
  await page.setViewportSize({ width: 600, height: 768 });
  await serveConfig(page, { ...TEST_CONFIG, home: '#/humanode/' });
  await rpcDown(page);
  await page.goto('./');
  await booted(page);
  // A place is written with its trailing slash (PM 2026-12-09): the start link as configured.
  await expect.poll(() => hash(page)).toBe('#/humanode/');
  await expect(page.getByRole('tab', { name: 'Wiki' })).toHaveAttribute('aria-selected', 'true');
  // A phone's 412 px: one pane at a time too, the same tab in front.
  await page.setViewportSize({ width: 412, height: 768 });
  await expect(page.getByRole('tab', { name: 'Data' })).toBeVisible();
  await expect(page.getByRole('tab', { name: 'Wiki' })).toHaveAttribute('aria-selected', 'true');
  await page.setViewportSize({ width: 600, height: 768 });
  // Any other path opens on its Data, as before.
  await page.goto('./#/humanode/themes/');
  await booted(page);
  await expect(page.getByRole('tab', { name: 'Data' })).toHaveAttribute('aria-selected', 'true');
});

test("a phone link to the start folder's Data View opens on Data, that View checked; the start link with no View still opens on its Wiki (client-v2 issue 146)", async ({
  page,
}) => {
  // 390 px, every pane a tab. The start folder opens on its Wiki (above), but a link that names
  // one of its Data Views (`;governance`, `;media`: docs/design/links.md) is a link to Data: an
  // article sends readers to `#/humanode/;governance` to vote. With the RPC down nothing is listed
  // (the polls themselves: humanode-panes.spec), so the Wiki and Data are the two tabs.
  await page.setViewportSize({ width: 390, height: 844 });
  await serveConfig(page, { ...TEST_CONFIG, home: '#/humanode/' });
  await rpcDown(page);
  const tab = (name: string) => page.getByRole('tab', { name, exact: true });
  const checked = page.locator('efs-files-data-views wa-radio.efs-data-view[aria-checked="true"]');
  const go = (to: string) =>
    page.evaluate((h) => {
      window.location.hash = h;
    }, to);
  await page.goto('./#/humanode/;governance');
  await booted(page);
  await expect(tab('Data')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('Wiki')).toHaveAttribute('aria-selected', 'false');
  await expect(checked).toHaveAttribute('data-view', 'governance');
  // The person's own tab choice stands: the Wiki, tapped, stays in front.
  await press(tab('Wiki'));
  await expect(tab('Wiki')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('Data')).toHaveAttribute('aria-selected', 'false');
  // A link from the Wiki to a View of the same folder (the article's "vote here") fronts Data.
  await go('#/humanode/;media');
  await expect(tab('Data')).toHaveAttribute('aria-selected', 'true');
  await expect(checked).toHaveAttribute('data-view', 'media');
  // Another folder opens on its Data, as before; back at the start link with no View, on Files
  // (its Wiki in front once the listing says it has one: humanode-panes.spec; nothing is read
  // here), the Wiki tapped, then a View named again: Data again.
  await go('#/humanode/themes/');
  await expect.poll(() => hash(page)).toBe('#/humanode/themes/');
  await expect(tab('Data')).toHaveAttribute('aria-selected', 'true');
  await go('#/humanode/');
  await expect(checked).toHaveAttribute('data-view', 'files');
  await press(tab('Wiki'));
  await expect(tab('Wiki')).toHaveAttribute('aria-selected', 'true');
  await go('#/humanode/;governance');
  await expect(tab('Data')).toHaveAttribute('aria-selected', 'true');
  await expect(checked).toHaveAttribute('data-view', 'governance');
  // Opened afresh, the start link with no View is on its Wiki; an old pane name in the `;view`
  // slot (which opens Files) is no View of Data, so it opens as the start link does. (Each a new
  // load: a goto that changes only the hash is a navigation within the page.)
  const load = async (to: string) => {
    await page.goto('about:blank');
    await page.goto(to);
    await booted(page);
  };
  await load('./#/humanode/');
  await expect(tab('Wiki')).toHaveAttribute('aria-selected', 'true');
  await load('./#/humanode/;wiki');
  await expect(tab('Wiki')).toHaveAttribute('aria-selected', 'true');
  // Side by side (1512 px) there are no tabs: the Wiki and Data show at once, as before.
  await page.setViewportSize({ width: 1512, height: 860 });
  await load('./#/humanode/;governance');
  await expect(page.locator('efs-pane-host wa-tab-group.efs-pane-tabs')).toHaveCount(0);
  await expect(page.locator('efs-pane-host .efs-pane[data-view="wiki"]')).toBeVisible();
  await expect(page.locator('efs-pane-host .efs-pane[data-view="files"]')).toBeVisible();
});

test("a link's Lens is the sender's suggested view, with the way back to the reader's own", async ({
  page,
}) => {
  await serveConfig(page);
  await rpcDown(page);
  const file = transcript('open-inline').ids.file as string;
  await page.goto(`./#/${objectLink(file)}?lenses=${ACCOUNT}`);
  await booted(page);
  const notice = location(page).locator('.efs-suggested-view');
  await expect(notice).toContainText("The sender's suggested view");
  const mine = notice.getByRole('link', { name: 'Use my view' });
  await expect(mine).toHaveAttribute('href', `#/${objectLink(file)}`);
  await press(mine);
  await expect.poll(() => hash(page)).toBe(`#/${objectLink(file)}`);
  await expect(notice).toHaveCount(0);
  // The old parameter reads the same.
  await page.goto(`./#/${objectLink(file)}?lens=${ACCOUNT}`);
  await expect(notice).toContainText("The sender's suggested view");
});

test("where a link's suggested view isn't read as written, the bar says what is (issue 123)", async ({
  page,
}) => {
  await serveConfig(page);
  await rpcDown(page);
  const file = transcript('open-inline').ids.file as `0x${string}`;
  const P = `0x${'00'.repeat(12)}${'12'.repeat(20)}`;
  const suggested = (everyone: boolean, ...principals: string[]) =>
    suggestLens({ principals: [...principals, ...(everyone ? ['everyone'] : [])] } as never);
  const view = location(page).locator('.efs-suggested-view');
  const limits = location(page).locator('.efs-suggested-not-applied');
  const chip = page.locator('efs-lens-control wa-button.efs-lens-button');
  const go = async (to: string) => {
    await page.goto(`./#/${to}`);
    await booted(page);
  };

  // As written (accounts only, at a file): the suggestion, and nothing more.
  await go(link({ kind: 'object', subject: file, suggested: suggested(false, P) }));
  await expect(view).toContainText("The sender's suggested view");
  await expect(limits).toHaveCount(0);

  // Accounts, then everyone, at a file: the file is read from the accounts alone, and says so;
  // the help says why, and the way back to the reader's own view stays.
  await go(link({ kind: 'object', subject: file, suggested: suggested(true, P) }));
  await expect(view).toContainText("The sender's suggested view");
  await expect(chip).toHaveAttribute('data-source', 'link');
  await expect(limits).toHaveCount(1);
  await expect(limits).toHaveAttribute('data-limit', 'everyone-left-out');
  await expect(limits).toContainText(
    "This file is read from the sender's accounts only, not from everyone.",
  );
  const about = limits.getByRole('button', { name: /^About\W+where this view applies\W*$/ });
  await press(about);
  await expect(page.locator('wa-popover[for="efs-help-lens-everyone-left-out"]')).toContainText(
    "doesn't open a file from everyone's versions",
  );
  await page.keyboard.press('Escape');

  // Everyone alone: nothing of it is applied. Said in place of "the sender's suggested view",
  // and the view control shows the reader's own view (the one read), not the link's.
  await go(link({ kind: 'object', subject: file, suggested: suggested(true) }));
  await expect(view).toHaveCount(0);
  await expect(limits).toHaveAttribute('data-limit', 'everyone-alone');
  await expect(limits).toContainText(
    "This link suggests everyone's view. It isn't applied here yet: this is your view.",
  );
  await expect(chip).not.toHaveAttribute('data-source', 'link');

  // An address's entries are listed in the reader's own view, whatever the link suggests.
  const address = `0x${'ab'.repeat(20)}` as `0x${string}`;
  for (const everyone of [false, true]) {
    await go(link({ kind: 'home', address, names: [], suggested: suggested(everyone, P) }));
    await expect(view).toContainText("The sender's suggested view");
    await expect(limits).toHaveAttribute('data-limit', 'entries-yours');
    await expect(limits).toContainText(
      "The entries listed here are in your view: suggested views aren't applied to them yet.",
    );
  }
  await go(link({ kind: 'home', address, names: [], suggested: suggested(true) }));
  await expect(view).toHaveCount(0);
  await expect(limits).toHaveAttribute('data-limit', 'everyone-alone');

  // No suggestion: nothing about one.
  await go(link({ kind: 'object', subject: file }));
  await expect(view).toHaveCount(0);
  await expect(limits).toHaveCount(0);
});
