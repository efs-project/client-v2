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
import { booted, openSettings, serveConfig, serveDeployment } from './support.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: no transcripts are recorded for these cases');
test.skip(({ browserName }) => browserName !== 'chromium', 'the live chain runs in Chromium only');

const LINE =
  'An earlier transaction from this account may still go through. If it does, this save could fail and still cost a fee.';
const DAMAGED = 'An earlier save from this account has a damaged record here';
const CHANGED = 'Nothing was sent. Read the warning, then send again.';
const CLEAR = "Nothing was sent. Send again when you're ready.";
const BUSY = 'This save is busy elsewhere, in another tab or an open wallet prompt.';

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

/**
 * Makes this tab list its saves again, sending nothing: a new text file's review, whose planning
 * re-reads the journal first (editor.ts #plan). The review is opened, never sent.
 */
async function relistByReview(page: Page): Promise<void> {
  await page.goto('./#/');
  await addNew(page, 'efs-new-file');
  await dialog(page).locator('wa-input.efs-folder-name input').fill('later.txt');
  await press(dialog(page).locator('wa-button.efs-folder-write'));
  await expect(dialog(page)).not.toHaveAttribute('open');
  const editor = page.locator('efs-files-preview efs-file-editor');
  await editor.locator('textarea.efs-edit-text').fill('Later.\n');
  await press(editor.locator('wa-button.efs-edit-review-button'));
  await expect(reviewDialog(page)).toContainText(/Creates/);
}

/**
 * A save held by a damaged record, on its banner row, with Discard's confirm open. Returns the
 * row's sequence id and the sends made so far.
 */
async function heldRowConfirmOpen(
  page: Page,
  chain: TestChain,
): Promise<{ id: string; sent: number }> {
  await start(page, chain);
  const first = await editAndReview(page, chain, 'One.\n');
  await press(first.locator('wa-button.efs-review-send'));
  await expect(save(page, 'confirming')).toBeVisible();
  await damagedRecord(page, `0x${'de'.repeat(32)}`);
  const review = await editAgain(page, chain, 'Two.\n');
  await press(review.locator('wa-button.efs-review-send'));
  await expect(review.locator('.efs-review-not-sent')).toContainText(DAMAGED);
  // A reload keeps the save (not started), listed from the journal: Send again on its row meets
  // the damaged hold, and the row offers Discard.
  await page.reload();
  await booted(page);
  await press(save(page, 'not-through').locator('wa-button.efs-save-continue'));
  const held = save(page, 'nonce-held');
  await press(held.locator('wa-button.efs-save-discard'));
  await expect(held.locator('.efs-discard-confirm')).toBeVisible();
  await expect(held.locator('wa-button.efs-save-continue')).toHaveCount(0);
  const id = await held.getAttribute('data-sequence');
  if (!id) throw new Error('the held row has no sequence id');
  chain.step("A save held by a damaged record; its row's Discard confirm is open");
  return { id, sent: sendRequests(chain).length };
}

const rowOf = (page: Page, id: string) =>
  page.locator(`efs-saves-banner .efs-save[data-sequence="${id}"]`);

test("a listing while a row's Discard confirm is open: the stale confirm goes and the row's own action returns; nothing sends by itself", async ({
  context,
}) => {
  const chain = await testChain('live-advisory-stale-confirm', 'live only');
  try {
    const page = await context.newPage();
    const { id, sent } = await heldRowConfirmOpen(page, chain);
    // A listing underneath (a new file's review in this tab re-lists first): the row is read from
    // the journal, with no press answer behind it, so it is no longer the hold the confirm was for.
    await relistByReview(page);
    const row = rowOf(page, id);
    await expect(row).toHaveAttribute('data-outcome', 'not-through');
    await expect(row.locator('.efs-discard-confirm')).toHaveCount(0);
    await expect(row.locator('wa-button.efs-save-continue')).toContainText('Send again');
    // Nothing discarded: no line.
    await expect(line(row)).toHaveCount(0);
    expect(sendRequests(chain), 'nothing sent by itself').toHaveLength(sent);
    chain.step('After the listing: no stale confirm; Send again; no line; nothing sent');
  } finally {
    await chain.finish();
  }
});

test("another tab discards while this row's Discard confirm is open: after a listing the row has Send again with the line; its press sends once", async ({
  context,
}) => {
  const chain = await testChain('live-advisory-stale-confirm-other-tab', 'live only');
  try {
    const page = await context.newPage();
    const { id, sent } = await heldRowConfirmOpen(page, chain);
    // Tab 2 discards the same damaged record from its own row.
    const two = await context.newPage();
    await secondTab(two, chain);
    await press(rowOf(two, id).locator('wa-button.efs-save-continue'));
    await press(rowOf(two, id).locator('wa-button.efs-save-discard'));
    await press(rowOf(two, id).locator('wa-button.efs-discard-yes'));
    await expect(words(rowOf(two, id))).toHaveText(LINE);
    expect(sendRequests(chain), 'tab 2: Discard sends nothing').toHaveLength(sent);
    chain.step('Tab 2 discards the damaged record');

    // Tab 1 lists again (a review it doesn't send): its confirm goes, and the row has Send again under the current line.
    await relistByReview(page);
    const row = rowOf(page, id);
    await expect(row).toHaveAttribute('data-outcome', 'not-through');
    await expect(row.locator('.efs-discard-confirm')).toHaveCount(0);
    await expect(words(row)).toHaveText(LINE);
    await expect(row.locator('wa-button.efs-save-continue')).toContainText('Send again');
    expect(sendRequests(chain), 'nothing sent by itself').toHaveLength(sent);
    chain.step('Tab 1 after a listing: Send again with the line; nothing sent');

    // Its press hands back the line it shows, and sends once (the unsent review closed first).
    await page.keyboard.press('Escape');
    await expect(reviewDialog(page)).toHaveCount(0);
    await expect(words(row)).toHaveText(LINE);
    await press(row.locator('wa-button.efs-save-continue'));
    await expect(rowOf(page, id)).not.toHaveAttribute('data-outcome', 'not-through');
    await expect.poll(() => sendRequests(chain).length).toBe(sent + 1);
    chain.step('Send again in tab 1: one send');
  } finally {
    await chain.finish();
  }
});

/**
 * Holds, in `page`, the Web Lock the SDK's journal takes for this account's attempts (the record's
 * own `lock`), until `release` runs: any press of another tab on them answers BUSY meanwhile.
 */
async function holdJournalLock(page: Page): Promise<{ release: () => Promise<void> }> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('efs-sdk-journal');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const all = db.transaction('attempts', 'readonly').objectStore('attempts').getAll();
          all.onerror = () => reject(all.error);
          all.onsuccess = () => {
            db.close();
            const row = (all.result as { lock: string }[])[0];
            if (!row) {
              reject(new Error('no attempt record'));
              return;
            }
            const w = window as unknown as { __efsRelease?: () => void };
            void navigator.locks.request(row.lock, () => {
              resolve();
              return new Promise<void>((done) => {
                w.__efsRelease = done;
              });
            });
          };
        };
      }),
  );
  return {
    release: () =>
      page.evaluate(() => (window as unknown as { __efsRelease?: () => void }).__efsRelease?.()),
  };
}

test("a Discard answered BUSY with the row's confirm open: the busy line, then Discard or Send again (never neither); no wallet asked", async ({
  context,
}) => {
  const chain = await testChain('live-advisory-discard-busy', 'live only');
  try {
    const page = await context.newPage();
    const { id, sent } = await heldRowConfirmOpen(page, chain);
    // Another tab holds the journal's lock for this account: the Discard can't take it.
    const two = await context.newPage();
    await secondTab(two, chain);
    const lock = await holdJournalLock(two);
    chain.step("Another tab holds the account's journal lock");

    const row = rowOf(page, id);
    await press(row.locator('wa-button.efs-discard-yes'));
    await expect(row).toContainText(BUSY);
    await expect(row.locator('.efs-discard-confirm')).toHaveCount(0);
    // The listing after the answer (saves-banner #discard's refresh): the row keeps a way on,
    // Discard (still held by the same plan) or Send again (read from the journal), never neither.
    const way = row.locator('wa-button.efs-save-discard, wa-button.efs-save-continue');
    await expect(way).toHaveCount(1);
    await expect(row).toContainText(BUSY);
    expect(sendRequests(chain), 'BUSY: no wallet asked').toHaveLength(sent);
    chain.step('BUSY: the busy line, the confirm gone, one way on; nothing sent');

    // Once the other tab lets go, that way on works: to Discard, and its confirm discards.
    await lock.release();
    if ((await row.locator('wa-button.efs-save-continue').count()) > 0) {
      await press(row.locator('wa-button.efs-save-continue'));
      await expect(row).toHaveAttribute('data-outcome', 'nonce-held');
    }
    await press(row.locator('wa-button.efs-save-discard'));
    await press(row.locator('wa-button.efs-discard-yes'));
    await expect(words(row)).toHaveText(LINE);
    await expect(row.locator('wa-button.efs-save-continue')).toContainText('Send again');
    expect(sendRequests(chain), 'Discard sends nothing').toHaveLength(sent);
    chain.step('The lock let go: Discard, then Send again with the line; nothing sent');
  } finally {
    await chain.finish();
  }
});

// "Hide this warning" and its restore (client issue 188, Codex's shape): per attempt, in the line's
// help, after the SDK's words; turned back on in Settings under Data. Never a send. A press still
// counts a hidden attempt: a review that showed the line and is hidden elsewhere sends as is (a
// shrink never answers ADVISORY_CHANGED); one reviewed while hidden and restored elsewhere is
// asked to review again, before any wallet request.

const HIDE_WORDS =
  'The earlier transaction could still go through and cost you a fee. Hiding this warning does not cancel it. To turn it back on, connect this account on this network and open Settings → Data.';
const DRIFTED = 'Not hidden: hiding needs this account connected on this network.';

/**
 * An ordinary save (a record to copy), then the next edit held by a damaged record and discarded:
 * the review open with the line above Send again, one send so far.
 */
async function discardedReview(page: Page, chain: TestChain, plan: string) {
  await start(page, chain);
  const first = await editAndReview(page, chain, 'One.\n');
  await press(first.locator('wa-button.efs-review-send'));
  await expect(save(page, 'confirming')).toBeVisible();
  await damagedRecord(page, plan);
  const review = await editAgain(page, chain, 'Two.\n');
  await press(review.locator('wa-button.efs-review-send'));
  await expect(review.locator('.efs-review-not-sent')).toContainText(DAMAGED);
  await press(review.locator('wa-button.efs-discard'));
  await press(review.locator('wa-button.efs-discard-yes'));
  await expect(words(review)).toHaveText(LINE);
  expect(sendRequests(chain)).toHaveLength(1);
  chain.step('An ordinary save; the next held by a damaged record; Discard: the line, one send');
  return review;
}

/** Opens the line's help in `scope` and presses its one "Hide this warning", after the words. */
async function hideFrom(scope: ReturnType<Page['locator']>): Promise<void> {
  await press(line(scope).locator('wa-button.efs-help'));
  const help = line(scope).locator('wa-popover');
  await expect(help).toContainText(HIDE_WORDS);
  const hide = help.locator('wa-button.efs-advisory-hide');
  await expect(hide).toHaveCount(1);
  await expect(hide).toHaveText('Hide this warning');
  await press(hide);
}

/** Settings → Data → Hidden warnings: its heading, with the count. */
const hiddenSection = (page: Page) => page.locator('wa-drawer.efs-settings .efs-hidden-warnings');

async function turnBackOn(page: Page): Promise<void> {
  await openSettings(page);
  const section = hiddenSection(page);
  await expect(section.locator('h4')).toHaveText(/Hidden warnings \(.*1.*\)/);
  await expect(section.locator('.efs-hidden-for')).toContainText(/0x976e…0aa9\W* on \W*Testnet/);
  await expect(section.locator('.efs-hidden-item')).toHaveCount(1);
  await press(section.locator('wa-button.efs-hidden-show'));
  // The last one: the section stays, at zero, for this opening, and focus goes to its heading.
  await expect(section.locator('h4')).toHaveText(/Hidden warnings \(.*0.*\)/);
  await expect(section.locator('.efs-hidden-item')).toHaveCount(0);
  await expect(section.locator('h4')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('wa-drawer.efs-settings')).not.toHaveAttribute('open');
}

test("hide from the review's help: the line goes on the review, on the row after a reload and in a second tab, nothing sent; turned back on in Settings, the line is back on the row", async ({
  context,
}) => {
  const chain = await testChain('live-advisory-hide', 'live only');
  try {
    const page = await context.newPage();
    const review = await discardedReview(page, chain, `0x${'e1'.repeat(32)}`);
    await hideFrom(review);
    await expect(line(review)).toHaveCount(0);
    await expect(review.locator('wa-button.efs-review-send')).toContainText('Send again');
    expect(sendRequests(chain), 'a hide sends nothing').toHaveLength(1);
    chain.step("Hide from the line's help: the line goes; nothing sent");

    await page.reload();
    await booted(page);
    const row = save(page, 'not-through');
    await expect(row).toBeVisible();
    await expect(row.locator('wa-button.efs-save-continue')).toContainText('Send again');
    await expect(line(row)).toHaveCount(0);
    chain.step('Reload: the row, with no line');

    const two = await context.newPage();
    await secondTab(two, chain);
    const row2 = save(two, 'not-through');
    await expect(row2).toBeVisible();
    await expect(line(row2)).toHaveCount(0);
    chain.step('A second tab: no line either');

    await turnBackOn(two);
    await expect(words(row2)).toHaveText(LINE);
    expect(sendRequests(chain), 'a restore sends nothing').toHaveLength(1);
    chain.step('Settings → Data → Turn back on: the line is back on the row; nothing sent');
  } finally {
    await chain.finish();
  }
});

test('a review showing the line, hidden from a row in another tab, sends once on its press: a shrink never answers ADVISORY_CHANGED', async ({
  context,
}) => {
  const chain = await testChain('live-advisory-hide-shrink', 'live only');
  try {
    const one = await context.newPage();
    const review = await discardedReview(one, chain, `0x${'e2'.repeat(32)}`);
    const two = await context.newPage();
    await secondTab(two, chain);
    // Nothing hidden yet: Settings draws no "Hidden warnings" at all (quiet at a known zero).
    await openSettings(two);
    await expect(two.locator('wa-drawer.efs-settings [data-section="data"]')).toBeVisible();
    await expect(hiddenSection(two)).toHaveCount(0);
    await two.keyboard.press('Escape');
    await expect(two.locator('wa-drawer.efs-settings')).not.toHaveAttribute('open');
    const row2 = save(two, 'not-through');
    await expect(words(row2)).toHaveText(LINE);
    await hideFrom(row2);
    await expect(line(row2)).toHaveCount(0);
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step("Tab 2: hide from the row's help; the row's line goes; nothing sent");

    // Tab 1's review still shows the line it was given; its press hands that one back.
    await expect(words(review)).toHaveText(LINE);
    await press(review.locator('wa-button.efs-review-send'));
    await expect(reviewDialog(one)).toHaveCount(0);
    await expect(save(one, 'confirming')).toHaveCount(2);
    expect(sendRequests(chain), 'one send, no ADVISORY_CHANGED').toHaveLength(2);
    expect(chain.broadcasts).toHaveLength(2);
    chain.step('Tab 1: Send again: one send');
  } finally {
    await chain.finish();
  }
});

test('a review made while hidden, turned back on in another tab: the press answers ADVISORY_CHANGED with no wallet asked, then the next press sends once', async ({
  context,
}) => {
  const chain = await testChain('live-advisory-restore-changed', 'live only');
  try {
    const one = await context.newPage();
    const review = await discardedReview(one, chain, `0x${'e3'.repeat(32)}`);
    await hideFrom(review);
    await expect(line(review)).toHaveCount(0);
    chain.step('Tab 1: hide from the review; no line');

    const two = await context.newPage();
    await secondTab(two, chain);
    await turnBackOn(two);
    const before = sendRequests(chain).length;
    expect(before).toBe(1);
    chain.step('Tab 2: Settings → Data → Turn back on');

    await press(review.locator('wa-button.efs-review-send'));
    await expect(review.locator('.efs-review-not-sent')).toContainText(CHANGED);
    await expect(words(review)).toHaveText(LINE);
    expect(sendRequests(chain), 'ADVISORY_CHANGED asks the wallet nothing').toHaveLength(before);
    chain.step('Tab 1: Send: ADVISORY_CHANGED; the line is back; no wallet asked');

    await press(review.locator('wa-button.efs-review-send'));
    await expect(reviewDialog(one)).toHaveCount(0);
    await expect(save(one, 'confirming')).toHaveCount(2);
    expect(sendRequests(chain), 'the next press sends once').toHaveLength(before + 1);
    expect(chain.broadcasts).toHaveLength(before + 1);
    chain.step('Tab 1: Send again: one send');
  } finally {
    await chain.finish();
  }
});

test("after ADVISORY_CHANGED, hiding the last warning: the review's words no longer ask to read a warning; the next press sends once", async ({
  context,
}) => {
  const chain = await testChain('live-advisory-changed-then-hidden', 'live only');
  try {
    const one = await context.newPage();
    const review = await discardedReview(one, chain, `0x${'e4'.repeat(32)}`);
    await hideFrom(review);
    await expect(line(review)).toHaveCount(0);
    const two = await context.newPage();
    await secondTab(two, chain);
    await turnBackOn(two);
    const before = sendRequests(chain).length;
    await press(review.locator('wa-button.efs-review-send'));
    await expect(review.locator('.efs-review-not-sent')).toContainText(CHANGED);
    await expect(words(review)).toHaveText(LINE);
    chain.step('Hidden, turned back on in tab 2; tab 1 Send: ADVISORY_CHANGED with the line');

    // The last warning hidden from that same review: no line, and the words ask for none.
    await hideFrom(review);
    await expect(line(review)).toHaveCount(0);
    await expect(review.locator('.efs-review-not-sent')).toContainText(CLEAR);
    await expect(review.locator('.efs-review-not-sent')).not.toContainText(/warning/i);
    expect(sendRequests(chain), 'the hide sends nothing').toHaveLength(before);
    chain.step('Hide the last warning: no line; "Nothing was sent. Send again…"; nothing sent');

    await press(review.locator('wa-button.efs-review-send'));
    await expect(reviewDialog(one)).toHaveCount(0);
    expect(sendRequests(chain), 'the next press sends once').toHaveLength(before + 1);
    chain.step('Send again: one send');
  } finally {
    await chain.finish();
  }
});

// A hide never asks for a wallet (Codex: "A local warning preference is not a Connect press"): it
// is offered only while the line's account is the connected one on this network, and the press
// checks again. Disconnected, the help has no hide; drifted by the press, the help says so, and
// nothing is asked, hidden or sent.

const walletDialog = (page: Page) => page.locator('wa-dialog.efs-wallet-dialog');
const asked = (chain: TestChain) => chain.walletCalls.filter((m) => m === 'eth_requestAccounts');

test('a pending row while disconnected: its help offers no hide, and no wallet is asked', async ({
  context,
}) => {
  const chain = await testChain('live-advisory-hide-disconnected', 'live only');
  try {
    const page = await context.newPage();
    const review = await discardedReview(page, chain, `0x${'e5'.repeat(32)}`);
    await expect(review).toHaveAttribute('open', '');
    // The pending row, as a reload lists it from the journal.
    await page.reload();
    await booted(page);
    const row = save(page, 'not-through');
    await expect(words(row)).toHaveText(LINE);
    const before = asked(chain).length;

    await chain.walletEmits(page, 'accountsChanged', []);
    await expect(words(row)).toHaveText(LINE);
    await press(line(row).locator('wa-button.efs-help'));
    const help = line(row).locator('wa-popover');
    await expect(help).toBeVisible();
    await expect(help.locator('wa-button.efs-advisory-hide')).toHaveCount(0);
    await expect(help).not.toContainText(HIDE_WORDS);
    await expect(walletDialog(page)).not.toHaveAttribute('open', '');
    expect(asked(chain), 'no wallet request').toHaveLength(before);
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Disconnected: the row keeps its line; its help has no hide; nothing asked');
  } finally {
    await chain.finish();
  }
});

/**
 * Opens the line's help in `scope` with its one hide, disconnects the wallet, and presses that hide
 * as it was drawn (the press of a page that hadn't redrawn yet): the press's own check refuses it.
 */
async function pressAfterDisconnect(
  page: Page,
  chain: TestChain,
  scope: ReturnType<Page['locator']>,
) {
  await press(line(scope).locator('wa-button.efs-help'));
  const help = line(scope).locator('wa-popover');
  const hide = help.locator('wa-button.efs-advisory-hide');
  await expect(hide).toHaveCount(1);
  const drawn = await hide.elementHandle();
  await chain.walletEmits(page, 'accountsChanged', []);
  await expect(hide).toHaveCount(0);
  await drawn?.dispatchEvent('click'); // press-raw: the press of the hide as drawn before the disconnect
  return help;
}

test("a disconnect between showing a row's hide and its press: no wallet asked, nothing hidden (the line stays, after a reload too), nothing sent", async ({
  context,
}) => {
  const chain = await testChain('live-advisory-hide-drift-row', 'live only');
  try {
    const page = await context.newPage();
    const review = await discardedReview(page, chain, `0x${'e6'.repeat(32)}`);
    await expect(review).toHaveAttribute('open', '');
    // The pending row, as a reload lists it from the journal.
    await page.reload();
    await booted(page);
    const row = save(page, 'not-through');
    await expect(words(row)).toHaveText(LINE);
    const before = asked(chain).length;

    const help = await pressAfterDisconnect(page, chain, row);
    await expect(help.locator('.efs-advisory-hide-said')).toHaveText(DRIFTED);
    await expect(words(row)).toHaveText(LINE);
    await expect(walletDialog(page)).not.toHaveAttribute('open', '');
    expect(asked(chain), 'no wallet request').toHaveLength(before);
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step(
      'Disconnected after the help showed its hide; the drawn hide pressed: said so; nothing asked',
    );

    // Nothing was hidden: after a reload the row still has the line.
    await page.reload();
    await booted(page);
    await expect(words(save(page, 'not-through'))).toHaveText(LINE);
    expect(sendRequests(chain), 'nothing sent').toHaveLength(1);
    chain.step('Reload: the line is still there; nothing sent');
  } finally {
    await chain.finish();
  }
});

test("a disconnect between showing the review's hide and its press: the review closes, and the press drawn before asks no wallet, hides nothing, sends nothing", async ({
  context,
}) => {
  const chain = await testChain('live-advisory-hide-drift-review', 'live only');
  try {
    const page = await context.newPage();
    const review = await discardedReview(page, chain, `0x${'e7'.repeat(32)}`);
    const before = asked(chain).length;
    await press(line(review).locator('wa-button.efs-help'));
    const hide = line(review).locator('wa-popover wa-button.efs-advisory-hide');
    await expect(hide).toHaveCount(1);
    const drawn = await hide.elementHandle();
    await chain.walletEmits(page, 'accountsChanged', []);
    // Disconnected, the review closes (saving needs a wallet); its hide goes with it.
    await expect(reviewDialog(page)).toHaveCount(0);
    await drawn?.dispatchEvent('click'); // press-raw: the press of the hide as drawn before the disconnect
    await expect(walletDialog(page)).not.toHaveAttribute('open', '');
    expect(asked(chain), 'no wallet request').toHaveLength(before);
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step(
      "Disconnected with the review's hide showing: the review closes; the drawn hide pressed asks nothing",
    );

    // Nothing was hidden: the pending row, listed after a reload, still has the line.
    await page.reload();
    await booted(page);
    await expect(words(save(page, 'not-through'))).toHaveText(LINE);
    expect(sendRequests(chain), 'nothing sent').toHaveLength(1);
    expect(asked(chain), 'no wallet request').toHaveLength(before);
    chain.step('Reload: the row has the line; nothing sent');
  } finally {
    await chain.finish();
  }
});
