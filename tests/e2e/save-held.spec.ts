// A save the SDK holds back because one of its parts is the same publication as an earlier save's
// part still confirming (ALREADY_ATTEMPTED with a twin). Only all of it being the same makes it
// the same save (save-content.ts, save-hold.ts twinStanding), never touching the same file:
//
// (a) a big text file saved, then saved again with only its last line changed, while the first
//     save is confirming: both saves edit one file and share their first content part. The review
//     says part of it matches an earlier save, offers Check again, and Send once that one is
//     final; the second version then saves and reads back. (Before: "This is already being
//     saved. Waiting for it to confirm.", no Check again, Send never back: Cancel was the only
//     way out, and the edit wasn't saved.)
// (b) two different files sharing their first 40 KiB, uploaded back to back: the same words, and
//     both land.
//
// Live only (e2e-live-chain): no transcripts are recorded for it. Finality is 64 blocks on anvil,
// mined here; the test chain never ticks on its own.

import { test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import {
  editAndConnect,
  expect,
  openReview,
  preview,
  reviewDialog,
  SEEDED,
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

const MATCHES =
  "Part of this save matches an earlier save that's still confirming. You can send this once that one has.";
const CONFIRMED = 'The earlier save it matches has confirmed. You can send this now.';

test('a big file saved again with only its end changed, while the first confirms: true words, Check again, then the second version saves', async ({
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
    const sendButton = second.locator('wa-button.efs-review-send');
    await press(sendButton);
    const note = second.locator('.efs-review-not-sent');
    await expect(note).toContainText(MATCHES);
    await expect(note).not.toContainText(/already being saved/i);
    await expect(note).not.toContainText(/nothing was saved/i);
    await expect(sendButton).toHaveAttribute('disabled', '');
    expect(sendRequests(chain), 'held back before the wallet').toHaveLength(firstSends);
    const checkAgain = note.locator('wa-button.efs-held-check');
    await expect(checkAgain).toBeVisible();
    // Still confirming: Check again says so again, and Send stays off.
    await press(checkAgain);
    await expect(note).toContainText(MATCHES);
    await expect(sendButton).toHaveAttribute('disabled', '');

    // The first save turns final (64 blocks on anvil): Check again lets this one go.
    await chain.idle();
    await chain.control?.mine(64);
    await press(checkAgain);
    await expect(note).toContainText(CONFIRMED);
    await expect(sendButton).not.toHaveAttribute('disabled');
    await press(sendButton);
    await expect(reviewDialog(page)).toHaveCount(0);
    await expect(save(page, 'confirming')).toContainText('Saved · confirming');
    expect(sendRequests(chain).length).toBeGreaterThan(firstSends);

    // The second version is the one saved, and reads back.
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SECOND);
    // And on a fresh load, once Connect is pressed, the view puts the person's own version first.
    await reloadWithSaves(page);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SEEDED);
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await page.keyboard.press('Escape');
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SECOND);
  } finally {
    await chain.finish();
  }
});

test('two different files sharing their first 40 KiB, uploaded back to back: the second waits for the first with the same words, and both land', async ({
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
    const note = dialog(page).locator('.efs-review-not-sent');
    await expect(note).toContainText(MATCHES);
    await expect(note).not.toContainText(/already being saved/i);
    await expect(send(page)).toHaveAttribute('disabled', '');
    expect(sendRequests(chain), 'held back before the wallet').toHaveLength(firstSends);

    await chain.idle();
    await chain.control?.mine(64);
    await press(note.locator('wa-button.efs-held-check'));
    await expect(note).toContainText(CONFIRMED);
    await expect(send(page)).not.toHaveAttribute('disabled');
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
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
