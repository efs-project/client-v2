// A file named at the shared root takes the root as its place (PM, 2026-12-17). From a shared path
// (`#/notes/`) to a file named directly at the root (`#/readme.txt`), the path bar, the Wiki and
// the Data pane (its listing and its Views) showed the path left behind, and the Tagged View went;
// opened fresh, the Data pane said "This file was opened by its link". Now the panes beside it show
// the root, as at `#/`, in the app and fresh. Back returns to the path with its own view; a file at
// a path still shows that path; a file opened by an object link (which names no place) still says
// "opened by its link"; on a phone the file is still the tab in front.
//
// anvil #0 (the default Lens's principal) names the fixture seed's files at the root, writes the
// root's wiki.md, and saves notes/todo.txt and notes/wiki.md at the shared path notes/.
// Live (the e2e-live-chain job) and, once its transcripts are recorded (the lead records), replay.

import { existsSync } from 'node:fs';
import { link } from '@efs/sdk/links';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, preview } from './edit-support.ts';
import { fixtureAtRoot, frontTab, itemName, seededRandom } from './folder-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment } from './support.ts';

const DESKTOP = 'client-root-file-place';
const PHONE = 'client-root-file-place-phone';
const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const NOTES = { kind: 'path' as const, words: ['notes'] };
const ROOT_WIKI = 'The shared root, on its own page.';
const NOTES_WIKI = 'Notes, on their own page.';
const README = 'Meeting at 10:00.\n';
const text = (s: string) => new TextEncoder().encode(s);

/** What the panes beside a file show of its place: path bar, Wiki, the Data pane and its Views. */
interface Place {
  readonly crumbs: readonly string[];
  readonly wiki: string;
  readonly views: readonly string[];
  readonly rows: readonly string[];
}

async function placeOf(page: Page): Promise<Place> {
  return page.evaluate(() => {
    const words = (el: Element | null | undefined) =>
      (el?.textContent ?? '')
        .replace(/[\u2066-\u2069]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    const crumbs = [
      ...document.querySelectorAll('wa-page efs-files-view wa-breadcrumb wa-breadcrumb-item'),
    ].map(words);
    const wiki = words(document.querySelector('efs-files-wiki .efs-markdown, efs-files-wiki'));
    const views = [
      ...document.querySelectorAll('efs-files-data-views wa-radio.efs-data-view[data-view]'),
    ].map((el) => (el as HTMLElement).dataset.view ?? '');
    const rows = [...document.querySelectorAll('efs-files-listing .efs-entry .efs-entry-name')]
      .map(words)
      .sort();
    return { crumbs, wiki, views, rows };
  });
}

/** The fixture's files and the root's wiki.md at the root; notes/todo.txt and notes/wiki.md. */
async function seed(chain: TestChain): Promise<void> {
  await fixtureAtRoot(chain);
  await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save }) => {
    for (const [folder, name, body] of [
      [root, 'wiki.md', `# Root\n\n${ROOT_WIKI}\n`],
      [NOTES, 'todo.txt', 'buy milk\n'],
      [NOTES, 'wiki.md', `# Notes\n\n${NOTES_WIKI}\n`],
    ] as const) {
      await save(
        await files.planCreateFile(efs, writer, { folder, name, content: text(body), lens }),
      );
    }
  });
  chain.step("anvil #0 writes the root's wiki.md, notes/todo.txt and notes/wiki.md");
}

async function open(page: Page, chain: TestChain, hash: string): Promise<void> {
  await seededRandom(page);
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto(`./${hash}`);
  await booted(page);
}

/** An in-app move to `hash` (a hashchange, as a link in the page makes). */
const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    location.hash = h;
  }, hash);
const hashOf = (page: Page) => page.evaluate(() => location.hash);
const listing = (page: Page) => page.locator('efs-files-listing');

/** The root's place, as `#/` shows it, once its listing, Wiki and path bar have settled. */
async function rootPlace(page: Page): Promise<Place> {
  await expect(listing(page).locator('.efs-entry-name', { hasText: 'readme.txt' })).toBeVisible();
  await expect(page.locator('efs-files-wiki')).toContainText(ROOT_WIKI);
  return placeOf(page);
}

test('a file named at the shared root: from a path, fresh and back, the panes beside it show the root; a file at a path shows its path; an object link still says "opened by its link"', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(DESKTOP), 'not recorded yet: live only');
  test.setTimeout(Math.max(90_000, test.info().timeout));
  const chain = await testChain(
    DESKTOP,
    "The fixture's files and wiki.md at the shared root, notes/todo.txt and notes/wiki.md, all by anvil #0; a guest at 1512 px.",
  );
  try {
    await seed(chain);
    await page.setViewportSize({ width: 1512, height: 900 });
    await open(page, chain, '#/');
    const root = await rootPlace(page);
    expect(root.views).not.toContain('tagged');
    chain.step('#/: the root lists readme.txt, its Wiki is its wiki.md, no Tagged View');

    // The shared path notes/: its own path bar, Wiki, listing and the Tagged View.
    await go(page, '#/notes/');
    await expect(listing(page).locator('.efs-entry-name', { hasText: 'todo.txt' })).toBeVisible();
    await expect(page.locator('efs-files-wiki')).toContainText(NOTES_WIKI);
    await expect.poll(async () => (await placeOf(page)).views).toContain('tagged');
    const notes = await placeOf(page);
    expect(notes.crumbs).not.toEqual(root.crumbs);
    expect(notes.crumbs.at(-1)).toContain('notes');
    chain.step('#/notes/: its path bar, Wiki, todo.txt and the Tagged View');

    // (1) To readme.txt, named at the root: the panes beside it are the root's, as at #/.
    await go(page, '#/readme.txt');
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(README);
    await expect(itemName(page)).toHaveText('readme.txt');
    await expect.poll(() => placeOf(page)).toEqual(root);
    await expect(listing(page)).not.toContainText('opened by its link');
    chain.step('#/readme.txt from notes/: the path bar, Wiki, Data and its Views are the root');

    // (3) Back: notes/ with its own view again.
    await page.goBack();
    await expect.poll(() => hashOf(page)).toBe('#/notes/');
    await expect.poll(() => placeOf(page)).toEqual(notes);
    chain.step('Back: notes/ with its path bar, Wiki, listing and Tagged View');

    // (4) A file at the path: the panes show that path, as before (its Views are as before too: a
    // file's link offers no Tagged View, wherever it is named; unchanged here).
    await go(page, '#/notes/todo.txt');
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('buy milk\n');
    const { views: _, ...notesPlace } = notes;
    await expect
      .poll(async () => {
        const { views: _v, ...p } = await placeOf(page);
        return p;
      })
      .toEqual(notesPlace);
    chain.step('#/notes/todo.txt: the panes show notes/');

    // (2) The root file's link opened fresh: the same page as in the app.
    await go(page, '#/readme.txt');
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(README);
    await page.reload();
    await booted(page);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(README);
    await expect.poll(() => placeOf(page)).toEqual(root);
    await expect(listing(page)).not.toContainText('opened by its link');
    chain.step('#/readme.txt reloaded: the panes beside it are the root');

    // (5) The same file by its object link, opened fresh: it names no place, so "opened by its
    // link", as today.
    const seeded = JSON.parse(chain.deployment) as {
      seed: { files: { name: string; subjectId: `0x${string}` }[] };
    };
    const file = seeded.seed.files.find((f) => f.name === 'readme.txt')?.subjectId;
    expect(file).toBeDefined();
    await go(page, `#/${link({ kind: 'object', subject: file as `0x${string}` })}`);
    await page.reload();
    await booted(page);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(README);
    await expect(listing(page)).toContainText('opened by its link');
    await expect(listing(page).locator('.efs-entry')).toHaveCount(0);
    chain.step('readme.txt by its object link, reloaded: "opened by its link", nothing listed');

    expect(chain.walletCalls).toEqual([]);
    await chain.idle(500);
  } finally {
    await chain.finish();
  }
});

test('on a phone: a file named at the shared root, from a path, is the tab in front, with the root beside it', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(PHONE), 'not recorded yet: live only');
  test.setTimeout(Math.max(90_000, test.info().timeout));
  const chain = await testChain(
    PHONE,
    "The fixture's files and wiki.md at the shared root, notes/todo.txt and notes/wiki.md, all by anvil #0; a guest at 390 × 664.",
  );
  try {
    await seed(chain);
    await page.setViewportSize({ width: 390, height: 664 });
    await open(page, chain, '#/notes/');
    await frontTab(page, 'Data');
    await expect(listing(page).locator('.efs-entry-name', { hasText: 'todo.txt' })).toBeVisible();
    chain.step('#/notes/ on a phone: todo.txt listed');

    await go(page, '#/readme.txt');
    const tab = (name: string) => page.getByRole('tab', { name, exact: true });
    await expect(tab('Selected item')).toHaveAttribute('aria-selected', 'true');
    const shown = preview(page).locator('.efs-preview-text');
    await expect(shown).toHaveText(README);
    await expect(shown).toBeVisible();
    chain.step('#/readme.txt: the Selected item is the tab in front');

    // Beside it, the root: its Data pane lists readme.txt.
    await press(tab('Data'));
    await expect(listing(page).locator('.efs-entry-name', { hasText: 'readme.txt' })).toBeVisible();
    await expect(listing(page)).not.toContainText('opened by its link');
    chain.step('Data: the root, readme.txt listed');
    await chain.idle(500);
  } finally {
    await chain.finish();
  }
});
