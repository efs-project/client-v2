// Two saves sharing a content part, the second sent while the first is confirming (committed, not
// final). Since sdk-v2 fcf5779 a COMMITTED twin no longer holds a content part (send.ts
// inFlightTwin: its ledger nonce is spent, and the repeat only adds an occurrence and postings, as
// it would once the twin is final); a twin still on its way does (and NONCE_IN_FLIGHT holds every
// save behind it, nonce-hold.spec.ts). So, where these cases used to be held (ALREADY_ATTEMPTED,
// "Part of this save matches an earlier save that's still confirming", Check again, 64 blocks):
//
// (a) a big text file saved, then saved again with only its last line changed, while the first
//     save is confirming: both saves edit one file and share their first content part. The second
//     is sent at once, never held, and its version reads back (and on a fresh load).
// (b) two different files sharing their first 40 KiB, uploaded back to back: the second is sent at
//     once, and both land and read back.
//
// Live only (e2e-live-chain): no transcripts are recorded for it. The test chain never ticks on
// its own, so the first save stays confirming throughout.

import { test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import {
  editAndConnect,
  expect,
  openReview,
  preview,
  reviewDialog,
  save,
  sendRequests,
  start,
} from './edit-support.ts';
import { dialog, entries, openRoot, row, send } from './folder-support.ts';
import { press } from './press.ts';
import { reloadWithSaves } from './support.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: no transcripts are recorded for these cases');
test.skip(({ browserName }) => browserName !== 'chromium', 'the live chain runs in Chromium only');

// Varied lines, so the content's chunks differ from one another (a run of one byte repeats one
// chunk, and packs into far fewer parts).
const lines = (n: number, tag: string) =>
  Array.from(
    { length: n },
    (_, i) => `${tag} ${String(i).padStart(4, '0')} the quick brown fox ${(i * 7919) % 10_007}\n`,
  ).join('');
/** About 24 KiB: more than one part (the content's first part, then the rest and the name). */
const BIG = lines(560, 'line');
const FIRST = `${BIG}Last line: first version.\n`;
const SECOND = `${BIG}Last line: second version.\n`;

const HELD = /matches an earlier save|already being saved|Nothing was saved/i;

test('a big file saved again with only its end changed, while the first confirms: sent at once, never held, and the second version saves', async ({
  page,
}) => {
  const chain = await testChain('live-save-held-edit', 'live only');
  try {
    await start(page, chain);
    await editAndConnect(page, chain, FIRST);
    const first = await openReview(page, chain);
    await expect(first).toContainText(/\d+\W+approvals in your wallet/);
    await press(first.locator('wa-button.efs-review-send'));
    await expect(save(page, 'confirming')).toContainText('Saved · confirming');
    await expect(reviewDialog(page)).toHaveCount(0);
    const firstSends = sendRequests(chain).length;
    expect(firstSends).toBeGreaterThan(1);
    // The person's own version is shown ("you first").
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(FIRST);

    // Only the last line changes; saved at once, while the first save is still confirming.
    await press(preview(page).locator('wa-button.efs-edit-start'));
    await page.locator('textarea.efs-edit-text').fill(SECOND);
    const second = await openReview(page, chain);
    await press(second.locator('wa-button.efs-review-send'));
    // Never held: the shared content part's twin is committed (sdk-v2 fcf5779).
    await expect(reviewDialog(page)).toHaveCount(0);
    await expect(page.locator('.efs-review-not-sent')).toHaveCount(0);
    await expect(save(page, 'confirming')).toHaveCount(2);
    await expect(page.locator('efs-saves-banner')).not.toContainText(HELD);
    expect(sendRequests(chain).length).toBeGreaterThan(firstSends);

    // The second version is the one saved, and reads back.
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SECOND);
    // And on a fresh load: the browser remembers the connection (shell/wallet-state.ts), so the
    // reloaded page reconnects silently (eth_accounts, never a prompt) and the view puts the
    // person's own version first, with no Connect to press.
    const before = chain.walletCalls.length;
    await reloadWithSaves(page);
    await expect(page.locator('efs-wallet wa-button.efs-wallet-button')).toHaveAttribute(
      'data-status',
      'CONNECTED',
    );
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SECOND);
    expect(chain.walletCalls.slice(before)).not.toContain('eth_requestAccounts');
  } finally {
    await chain.finish();
  }
});

test('two different files sharing their first 40 KiB, uploaded back to back: the second is sent at once, and both land', async ({
  page,
}) => {
  const chain = await testChain('live-save-held-two-files', 'live only');
  const header = lines(1_000, 'head');
  const upload = async (name: string, text: string) => {
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(text) });
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await press(send(page));
  };
  try {
    await openRoot(page, chain);
    await upload('alpha.txt', `${header}alpha\n`);
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(save(page, 'confirming')).toHaveCount(1);
    const firstSends = sendRequests(chain).length;

    await upload('beta.txt', `${header}beta\n`);
    // Never held: the shared content part's twin is committed (sdk-v2 fcf5779).
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(save(page, 'confirming')).toHaveCount(2);
    expect(sendRequests(chain).length).toBeGreaterThan(firstSends);
    await expect(row(page, 'alpha.txt')).toBeVisible();
    await expect(row(page, 'beta.txt')).toBeVisible();

    // Both read back as they were written.
    for (const name of ['alpha', 'beta']) {
      await press(row(page, `${name}.txt`).locator('a.efs-entry-open'));
      await expect(preview(page).locator('.efs-preview-text')).toHaveText(`${header}${name}\n`);
      await page.goBack();
      await expect(row(page, 'beta.txt')).toBeVisible();
    }
  } finally {
    await chain.finish();
  }
});
