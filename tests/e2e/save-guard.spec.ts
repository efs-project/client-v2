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
import { addNew, dialog, entries, openRoot, send } from './folder-support.ts';
import { press } from './press.ts';

/** One short line; why is behind its help (PM, 2026-12-19). */
const REASON = "Saving is off here: this page can't stop two tabs from sending the same save.";
/** Two parts on the fixture chain (as edit-failures.spec.ts: 150 KiB of text plans as 2 parts). */
const LARGE = `${'x'.repeat(150 * 1024 - 1)}\n`;

/** This origin's IndexedDB databases, by name (indexedDB.databases(): all three engines). */
const databases = (page: Page) =>
  page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? '').sort());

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
    const before = await databases(page);
    const review = await editAndReview(page, chain, 'No Web Locks here.\n');
    chain.step('Edit, connect, Review: planned as usual; Send disabled, with the reason');
    // Opening the review made the writer and its journal: no database was created by it.
    expect(await databases(page), 'no database made by the review').toEqual(before);
    expect(before).not.toContain('efs-sdk-journal');
    // The reason line's own words, exactly; its help is beside them, one control.
    await expect(review.locator('.efs-save-guard').locator('.efs-save-guard-reason')).toHaveText(
      REASON,
    );
    await expect(review.locator('.efs-save-guard').locator('.efs-help')).toHaveCount(1);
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

test('no Web Locks after a part was sent: the save stays listed, with no Continue, and the wallet is asked nothing', async ({
  page,
}) => {
  const chain = await testChain(
    'client-save-guard-continue',
    'With Web Locks: a 150 KiB edit as anvil #6 plans as two parts; part 1 is approved and sent, part 2 declined. The page is loaded again without Web Locks: the partial save is still listed, saying saving is off here, with no Continue, and the wallet is not asked (still two eth_sendTransaction requests, one broadcast).',
  );
  try {
    await start(page, chain);
    await editAndConnect(page, chain, LARGE);
    const before = await databases(page);
    const review = await openReview(page, chain);
    await expect(review).toContainText('2 approvals in your wallet');
    // The review made the writer and its journal (and learned crossContext from it): that made
    // no database and holds no Web Lock; both come only with the send.
    expect(await databases(page), 'no database made by the review').toEqual(before);
    expect(before).not.toContain('efs-sdk-journal');
    expect(
      await page.evaluate(async () => (await navigator.locks.query()).held?.length ?? 0),
      'no Web Lock held after the review',
    ).toBe(0);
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
    // The journal keeps the part sent. On this page the SDK lists the open save with
    // JOURNAL_NOT_EXCLUSIVE (sdk-v2 issue 82): it reads as partial, with the reason in place of
    // Continue (Save, Continue and Send are off here; the saves list still works).
    const row = save(page, 'no-cross-context');
    // The row's message, exactly (its help is a sibling, outside it).
    await expect(row.locator('.efs-save-message > span[id^="efs-save-"]')).toHaveText(REASON);
    await expect(row.locator('wa-button.efs-save-continue')).toHaveCount(0);
    chain.step(
      'Load 2, without Web Locks: the partial save is still listed, saving off, no Continue',
    );
    await chain.idle(500);
    expect(sendRequests(chain), 'no request after the load').toHaveLength(2);
    if (CHAIN_MODE !== 'replay') expect(chain.broadcasts, 'part 1 only').toHaveLength(1);
  } finally {
    await chain.finish();
  }
});

test('no Web Locks: Upload to Swarm never starts, and the Bee is never asked', async ({ page }) => {
  const chain = await testChain(
    'client-save-guard-swarm',
    'The page has no Web Locks. Connect as anvil #6 at the realm root, pick a small file, choose "Store it elsewhere and link it", then "Upload it to Swarm instead": the step says why saving is off, Upload is disabled with the reason in its name, and nothing is asked of the Bee or the wallet.',
  );
  try {
    // Every request to the person's Bee (and Swarm's other hosts) is counted, then refused.
    const asked: string[] = [];
    await page.route(
      /^(http:\/\/127\.0\.0\.1:1633|https:\/\/bzz\.limo|https:\/\/api\.gateway\.ethswarm\.org)\//,
      (route) => {
        asked.push(`${route.request().method()} ${route.request().url()}`);
        return route.abort();
      },
    );
    await withoutWebLocks(page);
    await openRoot(page, chain);
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({
        name: 'kite.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('A kite.\n'),
      });
    await press(dialog(page).locator('wa-button.efs-link-offer'));
    await expect(dialog(page).locator('.efs-link-fingerprint')).toContainText(/0x[0-9a-f]{64}/);
    await press(dialog(page).locator('wa-button.efs-swarm-start'));
    chain.step('Root, connect; pick kite.txt; store it elsewhere; Upload it to Swarm instead');
    const swarm = dialog(page).locator('.efs-swarm');
    // The reason line's own words, exactly; its help is beside them, one control.
    await expect(swarm.locator('.efs-save-guard').locator('.efs-save-guard-reason')).toHaveText(
      REASON,
    );
    await expect(swarm.locator('.efs-save-guard').locator('.efs-help')).toHaveCount(1);
    const upload = dialog(page).locator('wa-button.efs-swarm-upload');
    await expect(upload).toHaveJSProperty('disabled', true);
    await expect(
      dialog(page).getByRole('button', { name: `Upload to Swarm ${REASON}`, exact: true }),
    ).toBeDisabled();
    // Filled in as for a real upload: still nothing can start it.
    await swarm.locator('wa-input.efs-swarm-endpoint input').fill('http://127.0.0.1:1633');
    await swarm.locator('wa-input.efs-swarm-batch input').fill('b4'.repeat(32));
    await swarm.locator('wa-input.efs-swarm-batch input').blur();
    await expect(upload).toHaveJSProperty('disabled', true);
    await chain.idle(500);
    expect(asked, 'nothing asked of the Bee').toEqual([]);
    expect(sendRequests(chain), 'the wallet was never asked to send').toHaveLength(0);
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
    // The reason line's own words, exactly; its help is beside them, one control.
    await expect(
      dialog(three).locator('.efs-save-guard').locator('.efs-save-guard-reason'),
    ).toHaveText(REASON);
    await expect(dialog(three).locator('.efs-save-guard').locator('.efs-help')).toHaveCount(1);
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
