// The save guard (PM and SDK owner, 2026-12-13; apps/web/src/shell/save-guard.ts): where the
// SDK's journal can't coordinate saves across this site's tabs (no Web Locks: its
// `crossContext` is false), no save reaches the wallet: not a first send, not Continue, not Send
// anyway. The review says why beside a disabled Send; reading and the saves already listed stay.
//
// How Web Locks are taken away: an init script deletes `locks` from Navigator.prototype before
// the page's own scripts run. That is what a browser without them looks like: `locks` is a
// [SecureContext] attribute, so on an insecure origin it isn't on Navigator at all, and the SDK's
// journal reads `globalThis.navigator?.locks` when it is created, so it sees exactly that.
// Serving the page from a non-localhost http origin instead would take every other
// [SecureContext] API with it (crypto.subtle among them, which the page hashes with), so it
// would test that page breaking, not this guard. IndexedDB stays, as it does on such an origin.
//
// The first two cases are recorded (one chain, like edit-failures.spec.ts); the Send anyway case
// needs a held wallet request and two tabs, so it runs on the live chain only (nonce-hold.spec.ts).

import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import {
  editAndConnect,
  editAndReview,
  expect,
  openFile,
  openReview,
  save,
  sendRequests,
  start,
} from './edit-support.ts';
import { addNew, dialog, openRoot, send } from './folder-support.ts';
import { press } from './press.ts';

const REASON =
  "This browser can't coordinate saves across this site's tabs, so saving is turned off here and your wallet isn't asked. To save, open the site over https or at localhost, in a browser with Web Locks.";
/** Two parts on the fixture chain (as edit-failures.spec.ts: 150 KiB of text plans as 2 parts). */
const LARGE = `${'x'.repeat(150 * 1024 - 1)}\n`;

/** From the next navigation on, this page has no Web Locks (see the header). */
async function withoutWebLocks(page: Page): Promise<void> {
  await page.addInitScript(() => {
    delete (Navigator.prototype as { locks?: unknown }).locks;
  });
}

test('no Web Locks: the review says why beside a disabled Send, and the wallet is never asked to send', async ({
  page,
}) => {
  const chain = await testChain(
    'client-save-guard-first-send',
    'The page has no Web Locks (navigator.locks removed before boot). Edit as anvil #6 and review: the file reads and the plan is made as usual, but Send is disabled with the reason beside it (and in its name). No eth_sendTransaction.',
  );
  try {
    await withoutWebLocks(page);
    await start(page, chain);
    expect(await page.evaluate(() => 'locks' in navigator), 'no Web Locks on this page').toBe(
      false,
    );
    const review = await editAndReview(page, chain, 'No Web Locks here.\n');
    chain.step('Edit, connect, Review: planned as usual; Send disabled, with the reason');
    await expect(review.locator('.efs-save-guard')).toHaveText(REASON);
    const sendButton = review.locator('wa-button.efs-review-send');
    await expect(sendButton).toHaveJSProperty('disabled', true);
    // The reason is the control's own: its name is the visible word, then the reason.
    await expect(
      review.getByRole('button', { name: `Send ${REASON}`, exact: true }),
    ).toBeDisabled();
    await chain.idle(500);
    expect(sendRequests(chain), 'the wallet was never asked to send').toHaveLength(0);
  } finally {
    await chain.finish();
  }
});

test('no Web Locks after a part was sent: the save stays listed, and Continue asks the wallet nothing', async ({
  page,
}) => {
  const chain = await testChain(
    'client-save-guard-continue',
    'With Web Locks: a 150 KiB edit as anvil #6 plans as two parts; part 1 is approved and sent, part 2 declined. The page is loaded again without Web Locks: the partial save is still listed with Continue; pressing it says why nothing is sent, and the wallet is not asked (still two eth_sendTransaction requests, one broadcast).',
  );
  try {
    await start(page, chain);
    await editAndConnect(page, chain, LARGE);
    const review = await openReview(page, chain);
    await expect(review).toContainText('2 approvals in your wallet');
    chain.refuseSend(2);
    await press(review.locator('wa-button.efs-review-send'));
    await expect(save(page, 'declined')).toContainText(/You declined part .*2.* in your wallet/);
    expect(sendRequests(chain)).toHaveLength(2);
    chain.step('With Web Locks: Send; part 1 approved and sent, part 2 declined (4001)');

    await withoutWebLocks(page);
    // A new document (a hash change alone would keep this one, and its Web Locks).
    await page.goto('about:blank');
    await openFile(page, chain);
    expect(await page.evaluate(() => 'locks' in navigator), 'no Web Locks on this page').toBe(
      false,
    );
    // The journal keeps the part sent, not the wallet's answer: after a load it reads as partial.
    const row = save(page, 'partial');
    await expect(row).toContainText(/Partially saved \(.*1.* of .*2.*\)/);
    chain.step('Load 2, without Web Locks: the partial save is still listed, with Continue');
    await press(row.locator('wa-button.efs-save-continue'));
    await expect(row).toContainText(REASON);
    chain.step('Continue: refused by the save guard before the wallet is asked');
    await chain.idle(500);
    expect(sendRequests(chain), 'no request after Continue').toHaveLength(2);
    if (CHAIN_MODE !== 'replay') expect(chain.broadcasts, 'part 1 only').toHaveLength(1);
  } finally {
    await chain.finish();
  }
});

test('no Web Locks: an unanswered earlier request is listed, and nothing here can send past it (no Send anyway)', async ({
  context,
}) => {
  test.skip(CHAIN_MODE !== 'live', 'live only: it needs a held wallet request and two tabs');
  const chain = await testChain('live-save-guard-send-anyway', 'live only');
  try {
    // As nonce-hold.spec.ts, with Web Locks: tab 1's request is left open, tab 2's save is held
    // and its review offers Send anyway.
    const one = await context.newPage();
    const two = await context.newPage();
    await start(one, chain);
    const review = await editAndReview(one, chain, 'From tab one.\n');
    const held = chain.holdNextSend();
    await press(review.locator('wa-button.efs-review-send'));
    await held.reached;
    await one.close();
    await openRoot(two, chain);
    await addNew(two, 'efs-new-folder');
    await dialog(two).locator('wa-input.efs-folder-name input').fill('held');
    await press(dialog(two).locator('wa-button.efs-folder-review'));
    await press(send(two));
    await expect(send(two)).toContainText('Send anyway');
    await two.close();
    const before = sendRequests(chain).length;
    chain.step(
      'With Web Locks: tab 1 asked (never answered), closed; tab 2 held, Send anyway offered',
    );

    // Tab 3, without Web Locks. Send anyway is offered only after a send learns of the hold, and
    // every send here is refused first: the saves are listed (readable), with no Send anyway, and
    // the same folder's review has Send disabled with the reason.
    const three = await context.newPage();
    await withoutWebLocks(three);
    await openRoot(three, chain);
    expect(await three.evaluate(() => 'locks' in navigator), 'no Web Locks on this page').toBe(
      false,
    );
    const banner = three.locator('efs-saves-banner');
    await expect(banner.locator('.efs-save')).toHaveCount(2);
    await expect(banner.locator('wa-button.efs-save-send-anyway')).toHaveCount(0);
    await addNew(three, 'efs-new-folder');
    await dialog(three).locator('wa-input.efs-folder-name input').fill('held');
    await press(dialog(three).locator('wa-button.efs-folder-review'));
    await expect(dialog(three).locator('.efs-save-guard')).toHaveText(REASON);
    await expect(send(three)).toHaveJSProperty('disabled', true);
    await expect(send(three)).not.toContainText('Send anyway');
    await chain.idle(500);
    expect(sendRequests(chain), 'no request from tab 3').toHaveLength(before);
    expect(chain.broadcasts, 'nothing broadcast').toHaveLength(0);
    chain.step(
      'Tab 3, without Web Locks: saves listed, no Send anyway, Send disabled with the reason',
    );
    held.release();
  } finally {
    await chain.finish();
  }
});
