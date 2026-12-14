// The SDK's double-send hold (sdk-v2 3d1b08f + 99463f3): a save that would reuse the ledger nonce of
// this journal's own unmined attempt is NOT_SENT NONCE_IN_FLIGHT, naming the attempt that holds it
// (reason.nonceHolder). Two tabs of one browser share the journal, so a save in one tab is held by
// the other tab's earlier save:
//
// (a) the earlier save's wallet request is never answered (holdNextSend) and its tab is closed, so
//     the request is left open in the wallet with nothing waiting on it (while that tab is open its
//     send holds the account's lock, and another tab's save is BUSY, "Another tab is saving"): the
//     second save says the earlier request may still be open or may already have been sent, "This
//     save wasn't sent", to check the wallet's activity and reject any request still open, and that
//     Send anyway can cost a second fee; it offers Send anyway, which re-sends with passHold. It lands; the earlier request, answered later, is refused and nothing
//     of it is sent.
// (b) the earlier save was sent and is pending (automine off): the second save says it waits for
//     the earlier one, with no Send anyway; once the earlier one is mined, Send again lands it.
//
// Live only: no transcripts are recorded for these cases (they need two tabs and a held wallet).

import { test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import { editAndReview, expect, save, sendRequests, start } from './edit-support.ts';
import { addNew, dialog, fixtureAtRoot, folderRow, openRoot, send } from './folder-support.ts';
import { press } from './press.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: no transcripts are recorded for these cases');
test.skip(({ browserName }) => browserName !== 'chromium', 'the live chain runs in Chromium only');

const UNANSWERED =
  /may still be waiting there, or your wallet may already have sent it.*Check your wallet's activity and reject any request still open there.*can cost a second fee/;
const WAITING = /still on its way to the network, and this one waits for it/;

test('an earlier save left unanswered in the wallet: reject it there, then Send anyway lands this one', async ({
  context,
}) => {
  const chain = await testChain('live-nonce-hold-unanswered', 'live only');
  try {
    const one = await context.newPage();
    const two = await context.newPage();
    await start(one, chain);
    const review = await editAndReview(one, chain, 'From tab one.\n');
    const held = chain.holdNextSend();
    await press(review.locator('wa-button.efs-review-send'));
    await held.reached;
    await one.close();
    chain.step(
      'Tab 1: Send; its wallet request stays open (never answered), and the tab is closed',
    );

    await openRoot(two, chain);
    await addNew(two, 'efs-new-folder');
    await dialog(two).locator('wa-input.efs-folder-name input').fill('held');
    await press(dialog(two).locator('wa-button.efs-folder-review'));
    await press(send(two));
    const note = dialog(two).locator('.efs-review-not-sent');
    await expect(note).toContainText(UNANSWERED);
    await expect(note).toContainText("This save wasn't sent.");
    await expect(note).not.toContainText('Nothing was sent');
    await expect(send(two)).toContainText('Send anyway');
    expect(chain.broadcasts, 'the held save sent nothing').toHaveLength(0);
    chain.step('Tab 2: New folder, Send: held (NONCE_IN_FLIGHT, unanswered); Send anyway offered');

    // The person rejects the earlier request in the wallet first (the next send the wallet
    // answers after this one is tab 1's), then sends anyway.
    chain.refuseSend(2);
    await press(send(two));
    await expect(dialog(two)).not.toHaveAttribute('open');
    await expect(folderRow(two, 'held')).toBeVisible();
    expect(chain.broadcasts).toHaveLength(1);
    chain.step('Tab 2: Send anyway (passHold): one broadcast; the folder lands');

    held.release();
    await chain.idle(500);
    expect(chain.broadcasts, "tab 1's earlier request, refused, sent nothing").toHaveLength(1);
    expect(sendRequests(chain)).toHaveLength(2);
    chain.step("The wallet answers tab 1's open request: refused; nothing more broadcast");
  } finally {
    await chain.finish();
  }
});

test('an earlier save still pending: this one waits for it, with no Send anyway; once it lands, Send again', async ({
  context,
}) => {
  const chain = await testChain('live-nonce-hold-pending', 'live only');
  try {
    // Opening tab two's root needs a mined fixture write. Finish it before pausing mining.
    await fixtureAtRoot(chain);
    const one = await context.newPage();
    const two = await context.newPage();
    await start(one, chain);
    const review = await editAndReview(one, chain, 'From tab one.\n');
    await chain.control?.automine(false);
    await press(review.locator('wa-button.efs-review-send'));
    await expect.poll(() => chain.broadcasts.length).toBe(1);
    chain.step('Tab 1: Send; broadcast, not mined (automine off)');

    await openRoot(two, chain);
    await addNew(two, 'efs-new-folder');
    await dialog(two).locator('wa-input.efs-folder-name input').fill('later');
    await press(dialog(two).locator('wa-button.efs-folder-review'));
    await press(send(two));
    const note = dialog(two).locator('.efs-review-not-sent');
    await expect(note).toContainText(WAITING);
    await expect(send(two)).not.toContainText('Send anyway');
    // The earlier save is a row of this tab's banner too (one journal): the dialog says so.
    await expect(dialog(two).locator('.efs-nonce-listed')).toHaveText(
      'The earlier save is listed in your saves, at the bottom of the window.',
    );
    expect(chain.broadcasts, 'the held save sent nothing').toHaveLength(1);
    // That row, in flight, names its sent part's transaction, copyable whole (current.txHash). The
    // hash is known only while a part is in flight: a committed save has no current part.
    await expect(
      two.locator('efs-saves-banner .efs-save .efs-tx wa-copy-button').first(),
    ).toHaveAttribute('value', chain.broadcasts[0] ?? '');
    chain.step(
      "Tab 2: New folder, Send: held (NONCE_IN_FLIGHT, pending); it waits; tab 1's row names its transaction",
    );

    await chain.control?.automine(true);
    await chain.control?.mine(1);
    await expect(save(one, 'confirming')).toBeVisible();
    chain.step("Tab 1's save is mined");
    await press(send(two));
    await expect(dialog(two)).not.toHaveAttribute('open');
    await expect(folderRow(two, 'later')).toBeVisible();
    expect(chain.broadcasts).toHaveLength(2);
    chain.step('Tab 2: Send again: one broadcast; the folder lands');
  } finally {
    await chain.finish();
  }
});
