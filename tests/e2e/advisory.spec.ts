// The discarded-attempt advisory (client issue 188, sdk-v2 c86c9178): a transaction the person
// discarded may still land, and a later send of the same ledger, principal and EFS nonce would then
// fail with its fee spent. The SDK keeps the facts in the journal and hands them on every review
// and listed save; the client draws one quiet line above each paying press and hands back the
// advisory the person saw (reviewedAdvisory). The SDK sends only when nothing at risk is missing
// from it, else answers ADVISORY_CHANGED before any wallet request.
//
// A discard needs a record damaged past recovery (the only discard there is, client issue 170):
// this browser's journal is given one, an attempt of the account whose calldata proves nothing, by
// copying a real record and breaking its calldata. The next save is held by it (NONCE_IN_FLIGHT,
// damaged) and offers Discard.
//
// Live only: no transcripts are recorded for these cases (they change the browser's journal and
// need two tabs).

import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import {
  editAndReview,
  expect,
  fileLink,
  openReview,
  preview,
  reviewDialog,
  save,
  sendRequests,
  start,
} from './edit-support.ts';
import { addNew, dialog, openRoot, send } from './folder-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment } from './support.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: no transcripts are recorded for these cases');
test.skip(({ browserName }) => browserName !== 'chromium', 'the live chain runs in Chromium only');

const LINE =
  'An earlier transaction from this account may still go through. If it does, this save could fail and still cost a fee.';
const DAMAGED = 'An earlier save from this account has a damaged record here';
const CHANGED = 'Nothing was sent. Read the warning, then send again.';

/** The advisory's line in a review's footer, or on a banner row. */
const line = (scope: ReturnType<Page['locator']>) => scope.locator('.efs-advisory');
/** Its one visible sentence (the help's words stay behind the icon). */
const words = (scope: ReturnType<Page['locator']>) => line(scope).locator('> span');

/**
 * Gives this browser's journal an attempt of the account whose record is damaged past recovery:
 * a copy of a real one (its lock and plan), under a new plan id, sent and unsettled, with calldata
 * that proves nothing. The SDK then holds every nonce of the account for it until it is discarded.
 */
async function damagedRecord(page: Page, planId: string): Promise<void> {
  await page.evaluate(
    (id) =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('efs-sdk-journal');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('attempts', 'readwrite', { durability: 'strict' });
          const store = tx.objectStore('attempts');
          const all = store.getAll();
          all.onsuccess = () => {
            const row = (all.result as { planId: string; lock: string; json: string }[])[0];
            if (!row) {
              tx.abort();
              reject(new Error('no attempt record to copy'));
              return;
            }
            const rec = JSON.parse(row.json) as { schema: string; plan: Record<string, unknown> };
            const damaged = {
              schema: rec.schema,
              planId: id,
              plan: { ...rec.plan, id, digest: id, calldata: '0x' },
              stage: 'SUBMITTED',
              txHash: `0x${'ab'.repeat(32)}`,
              history: [{ stage: 'SUBMITTED', at: Date.now() }],
            };
            store.put({
              planId: id,
              lock: row.lock,
              stage: 'SUBMITTED',
              json: JSON.stringify(damaged),
            });
          };
          tx.oncomplete = () => {
            db.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
    planId,
  );
}

/** Another tab of this browser, on the same file, already connected (the remembered wallet). */
async function secondTab(page: Page, chain: TestChain): Promise<void> {
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto(`./#/${fileLink(chain)}`);
  await booted(page);
}

/** Edit the file on screen again (connected already) and open its review. */
async function editAgain(page: Page, chain: TestChain, text: string) {
  await press(preview(page).locator('wa-button.efs-edit-start'));
  await page.locator('textarea.efs-edit-text').fill(text);
  return openReview(page, chain);
}

test('after a Discard, the line shows above the next paying press in the editor and on its row, after a reload and in a second tab; that press sends once', async ({
  context,
}) => {
  const chain = await testChain('live-advisory-line', 'live only');
  try {
    const page = await context.newPage();
    await start(page, chain);
    const first = await editAndReview(page, chain, 'One.\n');
    // An ordinary save: nothing discarded, no line.
    await expect(line(first)).toHaveCount(0);
    await press(first.locator('wa-button.efs-review-send'));
    await expect(save(page, 'confirming')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('An ordinary save: no line; one send');

    await damagedRecord(page, `0x${'de'.repeat(32)}`);
    const review = await editAgain(page, chain, 'Two.\n');
    await expect(line(review)).toHaveCount(0);
    await press(review.locator('wa-button.efs-review-send'));
    await expect(review.locator('.efs-review-not-sent')).toContainText(DAMAGED);
    await press(review.locator('wa-button.efs-discard'));
    await press(review.locator('wa-button.efs-discard-yes'));
    // Discarded: the SDK's advisory names it, and the line is above Send again before any press.
    await expect(words(review)).toHaveText(LINE);
    await expect(line(review).locator('.efs-help')).toHaveCount(1);
    await expect(review.locator('wa-button.efs-review-send')).toContainText('Send again');
    expect(sendRequests(chain), 'Discard sends nothing').toHaveLength(1);
    chain.step('Held by the damaged record; Discard: the line above Send again; nothing sent');

    // A reload: the save (not started) is listed from the journal, its row has the line.
    await page.reload();
    await booted(page);
    const row = save(page, 'not-through');
    await expect(row).toBeVisible();
    await expect(words(row)).toHaveText(LINE);
    await expect(row.locator('wa-button.efs-save-continue')).toContainText('Send again');
    chain.step('Reload: the row says Send again, with the line');

    // A second tab that never saw the confirm: the same line, from its own listing.
    const two = await context.newPage();
    await secondTab(two, chain);
    const row2 = save(two, 'not-through');
    await expect(row2).toBeVisible();
    await expect(words(row2)).toHaveText(LINE);
    chain.step('A second tab: the same row and line');

    // Its press hands back what it showed, and sends once (the first tab still open).
    await press(row2.locator('wa-button.efs-save-continue'));
    await expect(save(two, 'not-through')).toHaveCount(0);
    expect(sendRequests(chain), 'the press after the line sends once').toHaveLength(2);
    expect(chain.broadcasts).toHaveLength(2);
    chain.step('Send again in the second tab: one send');
  } finally {
    await chain.finish();
  }
});

test('a second tab discards between review and press: the press answers ADVISORY_CHANGED, the review comes back with the line, no wallet asked; the next press sends once', async ({
  context,
}) => {
  const chain = await testChain('live-advisory-changed', 'live only');
  try {
    const one = await context.newPage();
    await start(one, chain);
    const first = await editAndReview(one, chain, 'One.\n');
    await press(first.locator('wa-button.efs-review-send'));
    await expect(save(one, 'confirming')).toBeVisible();
    chain.step('Tab 1: an ordinary save (a record to copy)');

    // Tab 1 reviews an edit: nothing discarded yet, no line.
    const review = await editAgain(one, chain, 'Two.\n');
    await expect(line(review)).toHaveCount(0);
    chain.step('Tab 1: Review; no line');

    // Tab 2: a damaged record holds its new folder; it discards it.
    const two = await context.newPage();
    await openRoot(two, chain);
    await damagedRecord(two, `0x${'df'.repeat(32)}`);
    await addNew(two, 'efs-new-folder');
    await dialog(two).locator('wa-input.efs-folder-name input').fill('held');
    await press(dialog(two).locator('wa-button.efs-folder-review'));
    await expect(line(dialog(two))).toHaveCount(0);
    await press(send(two));
    await expect(dialog(two).locator('.efs-review-not-sent')).toContainText(DAMAGED);
    await press(dialog(two).locator('wa-button.efs-discard'));
    await press(dialog(two).locator('wa-button.efs-discard-yes'));
    await expect(words(dialog(two))).toHaveText(LINE);
    // Cancel stops its unsent save, which would otherwise hold tab 1's next save ("Finish or stop
    // your unfinished save").
    await press(dialog(two).locator('wa-button.efs-folder-keep'));
    await expect(save(two, 'not-through')).toHaveCount(0);
    const before = sendRequests(chain).length;
    expect(before).toBe(1);
    chain.step('Tab 2: New folder, held by a damaged record; Discard: the line in its review');

    // Tab 1 presses Send on the review it saw before the discard.
    await press(review.locator('wa-button.efs-review-send'));
    await expect(review.locator('.efs-review-not-sent')).toContainText(CHANGED);
    await expect(words(review)).toHaveText(LINE);
    await expect(review.locator('wa-button.efs-review-send')).toContainText('Send again');
    await expect(reviewDialog(one)).toHaveAttribute('open', '');
    expect(sendRequests(chain), 'ADVISORY_CHANGED asks the wallet nothing').toHaveLength(before);
    chain.step('Tab 1: Send: ADVISORY_CHANGED; the review is back with the line; no wallet asked');

    // The person's press, handing back what the review now shows: the same save, sent once.
    await press(review.locator('wa-button.efs-review-send'));
    await expect(reviewDialog(one)).toHaveCount(0);
    // Both saves now confirming: the first one and this one.
    await expect(save(one, 'confirming')).toHaveCount(2);
    expect(sendRequests(chain), 'the next press sends once').toHaveLength(before + 1);
    expect(chain.broadcasts).toHaveLength(before + 1);
    chain.step('Tab 1: Send again: one send');
  } finally {
    await chain.finish();
  }
});
