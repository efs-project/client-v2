// The folder is the path (James, 2026-12-13): New folder at the root makes a path folder
// (planNewFolder), listed under "Folders" by the author's mark and opened at its path; one more
// made inside it; both read back through subFolders by the author and by an account whose Lens
// includes the author, and not by one whose Lens doesn't; "Stop showing it here" (planFolderMark
// unmark) takes the author's mark back. The test wallet is anvil #6. Live (the e2e-live-chain job)
// and, once its transcript is recorded (the lead records), replay.

import { existsSync } from 'node:fs';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, save, sendRequests } from './edit-support.ts';
import { addNew, dialog, openRoot, send } from './folder-support.ts';
import { press } from './press.ts';

const NAME = 'client-folder-is-path';
const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

// The listing's line about its own entries (beside the Folders group).
const notice = (page: Page) => page.locator('efs-files-listing p.efs-entries-notice');
const folders = (page: Page) => page.locator('efs-files-subfolders section.efs-subfolders');
const folderRow = (page: Page, word: string) =>
  folders(page).locator(`li.efs-subfolder[data-name="${word}"]`);
const markDialog = (page: Page) => page.locator('efs-files-subfolders wa-dialog.efs-folder-save');

/**
 * Expects the marked sub-folders' words at the root and at /james/, read from Node through
 * subFolders as anvil #5 with the Lens `lens()` gives (addresses): the read the listing makes,
 * under another account's Lens. One actAs in every mode, its read and expectation inside it:
 * replay serves the act as its recorded mark (the callback never runs), so nothing it reads may
 * be used after it, and skipping it in replay would leave its mark unserved.
 */
async function expectReadBack(
  chain: TestChain,
  lens: () => readonly string[],
  want: { root: string[]; james: string[] },
): Promise<void> {
  await chain.actAs?.(5, async ({ efs }) => {
    const { subFolders } = await import('@efs/sdk/tags');
    const words = async (parent: Parameters<typeof subFolders>[1]) => {
      const page = await subFolders(efs, parent, {
        lens: lens() as never,
        groups: ['marked'],
        counts: false,
      });
      expect(page.status).toBe('PRESENT');
      return page.status === 'PRESENT' ? page.rows.map((r) => r.word) : [];
    };
    expect({ root: await words({ kind: 'root' }), james: await words(['james']) }).toEqual(want);
  });
}

test('New folder at the root and inside it is the path: reviewed, one send each, read back through subFolders by the author and by a Lens with the author, not by one without; Stop showing it here takes it back', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(NAME), 'not recorded yet: live only');
  const chain = await testChain(
    NAME,
    'The realm root, then /james/ and /james/notes/ made and unmarked.',
  );
  try {
    // Set by the acts below when they run (live, record); read only inside later acts' callbacks,
    // which never run in replay.
    let me = '';
    let other = '';
    await chain.actAs?.(6, async ({ account }) => {
      me = account;
    });
    await chain.actAs?.(5, async ({ account }) => {
      other = account;
    });
    await openRoot(page, chain);
    await addNew(page, 'efs-new-folder');
    const name = dialog(page).locator('wa-input.efs-folder-name');
    await expect(name).toBeFocused();
    await name.locator('input').fill('james');
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    // The review in plain words: the folder becomes a path, shown by the author; what it writes;
    // the path registered for everyone, for good.
    await expect(dialog(page).locator('.efs-path-folder-says')).toContainText(
      /\/james\W+becomes a folder in\W+\/\W+and you show it there/,
    );
    await expect(dialog(page).locator('.efs-path-folder-marks li')).toContainText([
      /Show\W+\/james\W+in\W+\//,
    ]);
    await expect(dialog(page).locator('.efs-path-folder-registers')).toContainText(
      /are for everyone and for good: a place's record is permanent/,
    );
    // What becomes public: the shared line every new folder's review carries, before Send.
    await expect(dialog(page).locator('p.efs-review-public')).toContainText(
      "anyone can see this folder's name and your address",
    );
    chain.step('New folder "james" at the root: planNewFolder, reviewed');
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(save(page, 'saved').or(save(page, 'confirming'))).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    // Listed under Folders by the author's mark (read again once the save lands).
    await expect(folderRow(page, 'james')).toBeVisible();
    chain.step('Send: one approval; the root lists james under Folders');

    // Rename and Move are listed with their reason, never offered.
    await press(folderRow(page, 'james').locator('wa-button.efs-subfolder-actions'));
    await expect(
      folderRow(page, 'james').locator('wa-dropdown-item.efs-subfolder-rename'),
    ).toContainText("A path folder is its words, so it can't be renamed.");
    await expect(
      folderRow(page, 'james').locator('wa-dropdown-item.efs-subfolder-move'),
    ).toContainText("A path folder is its words, so it can't be moved.");
    await page.keyboard.press('Escape');

    // Inside it: the folder is /james/notes/; the walk above is already marked.
    await press(folderRow(page, 'james').locator('button.efs-entry-open'));
    await expect(page).toHaveURL(/\/james\/$/);
    await addNew(page, 'efs-new-folder');
    await expect(name).toBeFocused();
    await name.locator('input').fill('notes');
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page).locator('.efs-path-folder-says')).toContainText(
      /\/james\/notes\W+becomes a folder in\W+\/james/,
    );
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(2);
    await expect(folderRow(page, 'notes')).toBeVisible();
    // A folder shown, no files: never "empty" above its own Folders group (PM 2026-12-14).
    await expect(notice(page)).toHaveText('No files here yet.');
    chain.step('New folder "notes" at /james/: one send; listed under Folders there');

    // The author's Lens, and another account's Lens that includes the author: both shown.
    await expectReadBack(chain, () => [me], { root: ['james'], james: ['notes'] });
    await expectReadBack(chain, () => [other, me], { root: ['james'], james: ['notes'] });
    // A Lens without the author: neither shows.
    await expectReadBack(chain, () => [other], { root: [], james: [] });

    // Stop showing notes here: a release; the folders above keep showing (said in the review).
    await press(folderRow(page, 'notes').locator('wa-button.efs-subfolder-actions'));
    await press(folderRow(page, 'notes').locator('wa-dropdown-item.efs-subfolder-unmark'));
    await expect(markDialog(page).locator('.efs-path-folder-says')).toContainText(
      /You stop showing\W+\/james\/notes\W+in\W+\/james/,
    );
    await expect(markDialog(page).locator('.efs-path-folder-cascade')).toContainText(
      'The folders above it keep showing',
    );
    await expect(markDialog(page).locator('.efs-path-folder-public')).toBeVisible();
    chain.step('Stop showing notes here: planFolderMark unmark, reviewed; the levels above stay');
    await press(markDialog(page).locator('wa-button.efs-folder-send'));
    await expect(markDialog(page)).not.toHaveAttribute('open');
    await expect(folderRow(page, 'notes')).toHaveCount(0);
    // No folder shown any more: the shared path's own empty line again.
    await expect(notice(page)).toHaveText(/Nothing here from the people in your view\./);
    expect(sendRequests(chain)).toHaveLength(3);
    await expectReadBack(chain, () => [me], { root: ['james'], james: [] });
    chain.step('Send: one approval; notes no longer listed; james still is');
  } finally {
    await chain.finish();
  }
});
