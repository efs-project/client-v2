// Folders at a shared path (contracts docs/design/folder-marks.md): the SDK's subFolders reader
// under the reader's place Lens lists the folders the view shows (marked), and "Show all folders"
// the others (hidden by someone in the view, or shown by nobody in it). New folder at a shared
// path (planNewFolder), Pin and "Not this" on a listed folder go through the folder dialog's
// review, one approval and the saves banner. Unpin is held back until the SDK's cascade.
//
// Marks are made from Node through the SDK planners: anvil #0 is the deployment's default Lens,
// anvil #5 is nobody's; the page's wallet is anvil #6. Live chain first: in replay these run once
// the lead has recorded their transcripts (never edited by hand).

import { existsSync } from 'node:fs';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, save, sendRequests } from './edit-support.ts';
import { entries, openRoot, openRootAsGuest } from './folder-support.ts';
import { press } from './press.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

/** In replay, a case runs only once its transcript is recorded (the lead records them). */
const recorded = (name: string) =>
  CHAIN_MODE !== 'replay' || existsSync(`tests/e2e/transcripts/${name}.json`);

const folders = (page: Page) => page.locator('efs-files-subpaths');
const folderRow = (page: Page, group: string, word: string) =>
  folders(page).locator(`.efs-subfolder[data-group="${group}"][data-word="${word}"]`);
const markDialog = (page: Page) => folders(page).locator('wa-dialog.efs-folder-save');
const listingDialog = (page: Page) => page.locator('efs-files-listing wa-dialog.efs-folder-save');
const settled = (page: Page) =>
  expect(page.locator('efs-files-subpaths[data-reading]')).toHaveCount(0);

/**
 * Show all folders: the reader lists the view's folders first (part 1), then the others (part 2),
 * a page each; a short page is not the end, so Keep looking reads the next.
 */
async function showAll(page: Page): Promise<void> {
  await press(folders(page).locator('wa-switch.efs-subfolders-all'));
  await settled(page);
  await press(folders(page).locator('wa-button.efs-subfolders-more'));
  await settled(page);
}

/** Goes to `hash` in the same page (a link followed in the app). */
const go = (page: Page, hash: string) =>
  page.evaluate((h) => {
    location.hash = h;
  }, hash);

/**
 * /library/ with three folders, made from Node: guides pinned by #0 (the default Lens), junk
 * pinned by #5 (nobody's), spam pinned by #5 and then hidden by #0 ("not this").
 */
async function library(chain: TestChain): Promise<void> {
  const make = (index: number, path: readonly string[], act?: 'notThis') =>
    chain.actAs?.(index, async ({ efs, writer, save: done }) => {
      const tags = await import('@efs/sdk/tags');
      await done(
        act
          ? await tags.planFolderMark(efs, writer, { path, act })
          : await tags.planNewFolder(efs, writer, { path }),
      );
    });
  await make(0, ['library', 'guides']);
  await make(5, ['library', 'junk']);
  await make(5, ['library', 'spam']);
  await make(0, ['library', 'spam'], 'notThis');
}

test('a shared path lists the folders the view shows; Show all adds the hidden and the unmarked; the tree lists them too', async ({
  page,
}) => {
  test.skip(!recorded('client-marks-groups'), 'transcript not recorded yet');
  const chain = await testChain(
    'client-marks-groups',
    '/library/: guides pinned by #0, junk by #5, spam by #5 and hidden by #0; read as a guest.',
  );
  try {
    await library(chain);
    await openRootAsGuest(page, chain);
    await go(page, '#/library/');
    await settled(page);
    await expect(folders(page).locator('.efs-subfolder')).toHaveCount(1);
    await expect(folderRow(page, 'marked', 'guides')).toContainText(/pinned by\W+0xf39F…2266/);
    // A guest has no marks of their own: no Pin, no Not this.
    await expect(folders(page).locator('.efs-subfolder-acts wa-button')).toHaveCount(0);
    chain.step('/library/ as a guest: guides, pinned by the default Lens');

    await showAll(page);
    await expect(folderRow(page, 'hidden', 'spam')).toContainText(/hidden by\W+0xf39F…2266/);
    await expect(folderRow(page, 'unmarked', 'junk')).toContainText('nobody in your view shows it');
    await expect(folderRow(page, 'marked', 'guides')).toHaveCount(1);
    await expect(folders(page).locator('.efs-subfolders-all-note')).toContainText(
      'Anyone can add a folder here.',
    );
    chain.step('Show all folders: spam hidden by the default Lens, junk shown by nobody');

    // The tree: the path on screen opens, with the folder its view shows below it.
    const node = page.locator('efs-files-tree wa-tree-item.efs-tree-path[data-open="library"]');
    await expect(node).toHaveAttribute('expanded', '');
    await expect(
      node.locator('wa-tree-item.efs-tree-path[data-open="library/guides"]'),
    ).toHaveCount(1);
    await expect(node.locator('wa-tree-item.efs-tree-path[data-open="library/junk"]')).toHaveCount(
      0,
    );
    chain.step('The tree: /library/ open, guides below it');

    // A folder opens its own path.
    await settled(page);
    await press(folderRow(page, 'marked', 'guides').locator('button.efs-entry-open'));
    await expect.poll(() => new URL(page.url()).hash).toBe('#/library/guides/');
    chain.step('guides opens /library/guides/');
  } finally {
    await chain.finish();
  }
});

test('New folder at a shared path: one word, review, one send, pinned as yours; then Pin, Not this, and Unpin held back', async ({
  page,
}) => {
  test.skip(!recorded('client-marks-writes'), 'transcript not recorded yet');
  // Three sends, each read back, on a fresh chain.
  test.setTimeout(90_000);
  const chain = await testChain(
    'client-marks-writes',
    '/library/ as in client-marks-groups; anvil #6 makes /library/projects, pins junk, hides guides.',
  );
  try {
    await library(chain);
    await openRoot(page, chain);
    await go(page, '#/library/');
    await settled(page);
    await expect(folderRow(page, 'marked', 'guides')).toBeVisible();

    // New folder: one word, checked as the SDK saves it.
    await press(entries(page).locator('wa-button.efs-new-folder'));
    const name = listingDialog(page).locator('wa-input.efs-folder-word');
    await name.locator('input').fill('a/b');
    await expect(listingDialog(page).locator('.efs-folder-name-error')).toContainText(
      "isn't a name the network accepts for a folder here",
    );
    await expect(listingDialog(page).locator('wa-button.efs-folder-review')).toHaveAttribute(
      'disabled',
      '',
    );
    await name.locator('input').fill('Projects');
    await expect(listingDialog(page).locator('.efs-folder-word-folded')).toContainText(
      /Saved as\W+\/library\/projects/,
    );
    await press(listingDialog(page).locator('wa-button.efs-folder-review'));
    await expect(listingDialog(page).locator('.efs-mark-says')).toContainText(
      /Creates the folder\W+\/library\/projects\W+in\W+\/library\W+and pins it/,
    );
    // The walk: #6 never marked /library/ at the root, so the save shows it too.
    await expect(listingDialog(page).locator('.efs-mark-above')).toContainText(
      /Also shows the folder above it in your view: \W*\/library/,
    );
    await expect(listingDialog(page).locator('.efs-review-new-path')).toContainText(
      /\/library\/projects\W+.*for everyone and for good/s,
    );
    await expect(listingDialog(page).locator('wa-button.efs-folder-send')).toHaveText(
      'Create folder',
    );
    chain.step('New folder "Projects" at /library/: folded to projects, planNewFolder reviewed');
    await press(listingDialog(page).locator('wa-button.efs-folder-send'));
    await expect(listingDialog(page)).not.toHaveAttribute('open');
    await expect(save(page, 'saved').or(save(page, 'confirming'))).toBeVisible();
    await expect(folderRow(page, 'marked', 'projects')).toContainText('pinned by you');
    expect(sendRequests(chain)).toHaveLength(1);
    // Your own pin: Unpin is there, held back with its reason; Not this is offered.
    const unpin = folderRow(page, 'marked', 'projects').locator('wa-button.efs-subfolder-unpin');
    await expect(unpin).toHaveAttribute('disabled', '');
    await expect(folderRow(page, 'marked', 'projects')).toContainText("Unpin isn't available yet.");
    await expect(
      folderRow(page, 'marked', 'projects').locator('wa-button.efs-subfolder-not-this'),
    ).toBeVisible();
    chain.step('Send: one approval; projects shows, pinned by you, Unpin held back');

    // Pin a folder nobody in the view shows.
    await settled(page);
    await showAll(page);
    await press(folderRow(page, 'unmarked', 'junk').locator('wa-button.efs-subfolder-pin'));
    await expect(markDialog(page)).toHaveAttribute('open');
    await expect(markDialog(page).locator('.efs-mark-says')).toContainText(
      /Pins\W+\/library\/junk\W+in\W+\/library/,
    );
    await press(markDialog(page).locator('wa-button.efs-folder-send'));
    await expect(markDialog(page)).not.toHaveAttribute('open');
    await expect(folderRow(page, 'marked', 'junk')).toContainText('pinned by you');
    expect(sendRequests(chain)).toHaveLength(2);
    chain.step('Pin junk: it shows in the view, pinned by you');

    // Not this: guides leaves the view, and shows under Show all as yours to show again.
    await settled(page);
    await press(folderRow(page, 'marked', 'guides').locator('wa-button.efs-subfolder-not-this'));
    await expect(markDialog(page).locator('.efs-mark-says')).toContainText(
      /Hides\W+\/library\/guides\W+in\W+\/library/,
    );
    await expect(markDialog(page).locator('wa-button.efs-folder-send')).toHaveText('Not this');
    await press(markDialog(page).locator('wa-button.efs-folder-send'));
    await expect(markDialog(page)).not.toHaveAttribute('open');
    // Read again once it lands: the view's folders first, then (Keep looking) the others.
    await expect(folderRow(page, 'marked', 'guides')).toHaveCount(0);
    await settled(page);
    await press(folders(page).locator('wa-button.efs-subfolders-more'));
    await expect(folderRow(page, 'hidden', 'guides')).toContainText('you said "not this"');
    await expect(
      folderRow(page, 'hidden', 'guides').locator('wa-button.efs-subfolder-unhide'),
    ).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(3);
    chain.step('Not this on guides: hidden in your view, Show again offered');
  } finally {
    await chain.finish();
  }
});
