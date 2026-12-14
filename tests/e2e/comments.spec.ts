// A poll's comment thread in the real app (thread.ts, on the SDK's text tags): the humanode demo
// seed's /humanode/ (a shared place), its featured poll in Governance, whose thread is
// /humanode/talk/featured. Nobody has commented: "No comments yet". The test wallet (anvil #6)
// types, connects (the poll reads again for the new voter: the text stays) and posts through the
// normal review; it shows at the top with its author and takes focus. The same text
// again is refused before signing ("You've already posted this here."). Another account (anvil #2,
// from Node) posts the same text: two rows, one per author. A 256-byte text is refused in the
// comment box, before any review or signature. The rules themselves are unit-tested
// (thread-model.test.ts, thread-source.test.ts).
//
// Live only until its transcript is recorded (the lead records it): replay skips while
// tests/e2e/transcripts/client-comments.json doesn't exist.

import { existsSync, mkdirSync } from 'node:fs';
import { type Page, test } from '@playwright/test';
import { HUMANODE_CONTENT } from '../../tools/dev/humanode.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect as baseExpect } from './edit-support.ts';
import { openPoll } from './folder-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

const CASE = 'client-comments';
const expect = CHAIN_MODE === 'record' ? baseExpect.configure({ timeout: 180_000 }) : baseExpect;
/** EFS_COMMENT_SHOTS=<dir>: a screenshot of the thread with comments at 1440 px goes there. */
const SHOTS = process.env.EFS_COMMENT_SHOTS;

/** The seed's curators (anvil #1 and #3): the site's lens list, as `pnpm demo:humanode` sets it. */
const EDITOR_A = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const EDITOR_B = '0x90f79bf6eb2c4f870365e785982e1f101e93b906';
/** The page's test wallet (anvil #6) and another account (anvil #2), posting from Node. */
const MINE = '0x976ea74026e726554db657fa54763abd0c3a0aa9';
const OTHER = '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc';
const OTHER_INDEX = 2;
/** The featured poll's thread: the place's words, talk, the poll's stem. */
const TOPIC = ['humanode', 'talk', 'featured'];
const TEXT = 'Botkiller first: it is the one people ask about.';
/** The files network's name, as `pnpm demo:humanode` sets it (tools/dev/dev.ts). */
const LABEL = 'Humanode Testnet (Local)';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);
test.skip(
  CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${CASE}.json`),
  'not recorded yet: live only until the lead records its transcript',
);

const CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({
    ...n,
    label: LABEL,
    lensList: [EDITOR_A, EDITOR_B],
  })),
};

const poll = (page: Page) =>
  page
    .locator('efs-pane-host .efs-selected-drawn efs-files-poll')
    .filter({ hasText: 'Which project should the library feature first?' });
/**
 * Every poll on the page: on /humanode/ the three setting polls Governance keeps (view, featured
 * and wiki) and the Selected item's (featured).
 */
const polls = (page: Page) => page.locator('efs-files-poll');
const thread = (page: Page) => poll(page).locator('efs-files-thread');
const notice = (page: Page) => thread(page).locator('.efs-thread-notice');
const comments = (page: Page) => thread(page).locator('li.efs-comment');
const box = (page: Page) => thread(page).getByRole('textbox', { name: 'Your comment' });
const reviewButton = (page: Page) => thread(page).locator('wa-button.efs-comment-review');
const dialog = (page: Page) => thread(page).locator('wa-dialog.efs-folder-save');
/** The network's name as the header's chip shows it: its text before " · " (bidi isolates dropped). */
async function headerName(page: Page): Promise<string> {
  const text = await page.locator('efs-network-indicator .efs-network-text').innerText();
  return (
    text
      .replace(/[\u2068\u2069]/g, '')
      .split(' · ')[0]
      ?.trim() ?? ''
  );
}

/** Marks the thread element, to tell later whether it is still the same one (never re-made). */
async function markThread(page: Page): Promise<void> {
  await thread(page).evaluate((el) => {
    (el as HTMLElement).dataset.e2eSame = 'yes';
  });
}

/** Counts the poll's reads from now on (it says aria-busy="true" while one runs, re-reads too). */
async function countPollReads(page: Page): Promise<void> {
  await poll(page).evaluate((el) => {
    const host = el as HTMLElement & { e2eReads?: number };
    host.e2eReads = 0;
    new MutationObserver(() => {
      if (host.getAttribute('aria-busy') === 'true') host.e2eReads = (host.e2eReads ?? 0) + 1;
    }).observe(host, { attributes: true, attributeFilter: ['aria-busy'] });
  });
}

const pollReads = (page: Page) =>
  poll(page).evaluate((el) => (el as HTMLElement & { e2eReads?: number }).e2eReads ?? 0);

const sends = (calls: readonly string[]) => calls.filter((m) => m === 'eth_sendTransaction').length;

/**
 * Waits until no poll on the page is reading (aria-busy): a read still out when the test acts, or
 * ends, makes calls whose block and whether they're made at all depend on timing (replay misses).
 */
async function pollsSettled(page: Page): Promise<void> {
  await expect(page.locator('efs-files-poll[aria-busy="true"]')).toHaveCount(0);
}

/**
 * Types into the comment box. A fill in the moment the box first renders (right after a reload)
 * can be lost to the input's own first render, so it's filled again until it holds.
 */
async function type(page: Page, text: string): Promise<void> {
  await expect(async () => {
    await box(page).fill(text);
    await expect(box(page)).toHaveValue(text, { timeout: 1_000 });
  }).toPass();
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await thread(page).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
  await thread(page).screenshot({ path: `${SHOTS}/${name}-thread.png` });
}

test('a poll’s thread: none yet, a comment posted and shown, the same again refused, two authors, too long refused', async ({
  page,
}) => {
  test.setTimeout(Math.max(240_000, test.info().timeout));
  const chain = await testChain(
    CASE,
    'The humanode demo seed: its featured poll’s thread at /humanode/talk/featured, empty; anvil #6 comments, anvil #2 posts the same text.',
  );
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    chain.step('The two editors seed the humanode library with its polls (TEST gate)');
    await chain.attach(page);
    await serveConfig(page, CONFIG);
    await serveDeployment(page, chain.deployment);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./#/humanode/');
    await booted(page);
    // The featured poll, from the Governance View, as the Selected item.
    await openPoll(page, 'featured.poll.json');
    await expect(poll(page)).toBeVisible();

    // The thread: its whole place, linked there, and nobody has commented (a whole read that the
    // index vouched for).
    // Closed, with its count; opened to read and write.
    await expect(thread(page).locator('.efs-thread-title')).toHaveText(/^Discussion \(\W*0\W*\)$/);
    await press(thread(page).locator('details.efs-thread-details > summary'));
    const place = thread(page).locator('a.efs-thread-name');
    await expect(place).toHaveText('humanode/talk/featured');
    await expect(place).toHaveAttribute('href', /humanode\/talk\/featured\/?$/);
    await expect(notice(page)).toHaveAttribute('data-notice', 'files.thread.empty');
    await expect(notice(page)).toHaveText('No comments yet.');
    await expect(comments(page)).toHaveCount(0);
    chain.step('Governance: the featured poll’s thread says "No comments yet"');

    const wallet = page.locator('wa-dialog.efs-wallet-dialog');
    await test.step('a poll re-read while typing keeps the text and an in-flight save', async () => {
      // Regression: the thread was drawn inside the poll's shown state, so a re-read of the poll
      // made it again, losing what was typed and the save it was waiting for.
      await markThread(page);
      await countPollReads(page);
      await type(page, TEXT);
      // Connecting changes the voter: the poll reads again, in full.
      await press(thread(page).locator('wa-button.efs-comment-connect'));
      await expect(wallet).toContainText(/Your wallet is on .*Humanode Testnet \(Local\)/);
      await page.keyboard.press('Escape');
      await expect(wallet).not.toHaveAttribute('open');
      await expect.poll(() => pollReads(page)).toBeGreaterThan(0);
      await pollsSettled(page);
      await expect(thread(page)).toHaveAttribute('data-e2e-same', 'yes');
      await expect(box(page)).toHaveValue(TEXT);
      await expect(thread(page).locator('wa-input.efs-comment-input')).toHaveAttribute(
        'hint',
        new RegExp(`^.?${TEXT.length}.? of .?255.? bytes\\.`),
      );
      // The network named exactly as the header names it (one source: networkName).
      const name = await headerName(page);
      expect(name).toBe(LABEL);
      const warning = thread(page).locator('.efs-comment-public');
      await expect(warning).toContainText(name);
      await expect(warning).toContainText(/public.*address/i);
      await expect(warning).toContainText(/copies.*reset/i);
      await expect(warning).not.toContainText(/permanent/i);
      await shot(page, 'thread-composer-1440');
      chain.step(
        'Type the comment (counted in bytes), then connect as anvil #6: the poll reads again, the text stays',
      );

      // The review: the text as plain text, where it goes, that it registers the thread (the
      // first comment), what it publishes, and what remains public even after a reset.
      await press(reviewButton(page));
      await expect(dialog(page)).toHaveAttribute('open', '');
      await expect(dialog(page).locator('.efs-comment-review-where')).toContainText(
        'humanode/talk/featured',
      );
      await expect(dialog(page).locator('.efs-comment-review-text')).toHaveText(TEXT);
      await expect(dialog(page).locator('.efs-comment-review-creates')).toBeVisible();
      await expect(dialog(page).locator('.efs-comment-review-publishes')).toContainText(
        'as a new record',
      );
      const disclosure = dialog(page).locator('.efs-comment-review-public');
      await expect(disclosure).toContainText(name);
      await expect(disclosure).toContainText(/public.*0x976e/i);
      await expect(disclosure).toContainText(/copies.*reset/i);
      await expect(disclosure).not.toContainText(/permanent/i);
      const before = sends(chain.walletCalls);
      // While the save is in flight (its send held at the wallet), the page comes back into view:
      // every poll reads again. Those reads land before the send is let go, so they read the head
      // the save hasn't moved yet, in every run (racing the send, they read either head).
      const held = chain.holdNextSend();
      await press(dialog(page).locator('wa-button.efs-folder-send'));
      await held.reached;
      const reads = await pollReads(page);
      await page.evaluate(() => {
        // A return: the window left (blur), then focused again (page-return.ts).
        window.dispatchEvent(new Event('blur'));
        window.dispatchEvent(new Event('focus'));
      });
      await expect.poll(() => pollReads(page)).toBeGreaterThan(reads);
      await pollsSettled(page);
      held.release();
      chain.step('Review (planTextTag) and post: one approval; the poll reads again meanwhile');

      // It lands in the same thread element: read again, at the top, with its author.
      await expect(comments(page)).toHaveCount(1, { timeout: 60_000 });
      await expect(thread(page)).toHaveAttribute('data-e2e-same', 'yes');
      const first = comments(page).first();
      await expect(first.locator('.efs-comment-text')).toHaveText(TEXT);
      await expect(first).toHaveAttribute('data-account', MINE);
      await expect(first.locator('.efs-comment-by')).toContainText(/0x976e/i);
      await expect(notice(page)).toHaveText('1 comment.');
      expect(sends(chain.walletCalls)).toBeGreaterThan(before);
      await expect(box(page)).toHaveValue('');
    });

    await test.step('focus lands on the new comment', async () => {
      // Regression: the save dialog, hiding after the comment was focused, gave focus back to the
      // (by then disabled) Review button, so it fell to the page.
      await expect(comments(page).first()).toBeFocused();
    });
    chain.step('The comment shows at the top, by anvil #6, and takes focus');

    // The same text again: refused before signing, said plainly.
    const sent = sends(chain.walletCalls);
    await type(page, TEXT);
    await press(reviewButton(page));
    await expect(dialog(page)).toHaveAttribute('open', '');
    await expect(dialog(page).locator('.efs-folder-refused')).toHaveText(
      "You've already posted this here.",
    );
    await expect(dialog(page).locator('wa-button.efs-folder-send')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(sends(chain.walletCalls)).toBe(sent);
    chain.step('The same text again: refused (ALREADY_TAGGED), nothing signed');

    // Another account posts the same text (from Node): the same record, its own tag.
    await chain.actAs?.(OTHER_INDEX, async ({ efs, writer, save }) => {
      const { planTextTag } = await import('@efs/sdk/tags');
      const plan = await planTextTag(efs, writer, { topic: TOPIC, text: TEXT });
      if (plan.status !== 'PLANNED') throw new Error(`planTextTag: ${plan.status}`);
      expect(plan.review.publishes).toBe(false);
      await save(plan);
    });
    chain.step('anvil #2 posts the same text from Node (the record exists: a tag only)');
    await page.reload();
    await booted(page);
    // The comment is still confirming, so the banner lists it again.
    await expect(page.locator('efs-saves-banner .efs-save').first()).toBeVisible();
    // All four polls finish the reads the reload started before Connect is pressed. Connecting
    // reads each poll again for this account; were Connect pressed while a poll's first read was
    // still in flight, the SDK would read its file's revision cold twice, and once it had landed,
    // warm (from the record cache, which keeps no first admission, so recordHeader too): a call
    // set that depends on timing (replay missed wiki.poll.json's recordHeader, Codex 09:41). The
    // banner-fill click this step once made is start-poll.spec's (pressAcrossBannerFill).
    await expect(polls(page)).toHaveCount(4);
    await pollsSettled(page);
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(wallet).toContainText(/Your wallet is on .*Humanode Testnet \(Local\)/);
    await page.keyboard.press('Escape');
    await expect(wallet).not.toHaveAttribute('open');
    // The poll's own link (its file at this path, in Governance): still the Selected item.
    await expect(poll(page)).toBeVisible();
    await expect(comments(page)).toHaveCount(2);
    await expect(comments(page).locator('.efs-comment-text')).toHaveText([TEXT, TEXT]);
    const accounts = await comments(page).evaluateAll((rows) =>
      rows.map((r) => (r as HTMLElement).dataset.account),
    );
    expect(new Set(accounts)).toEqual(new Set([MINE, OTHER]));
    // "Add to my view" beside a comment's author (lens-editor.md), as beside a file row's.
    await expect(
      comments(page)
        .and(page.locator(`[data-account="${OTHER}"]`))
        .locator('wa-button.efs-lens-toggle'),
    ).toHaveAttribute('data-in-view', 'no');
    await expect(notice(page)).toContainText(/^\s*.?2.? comments\.\s*$/);
    await shot(page, 'thread-two-authors-1440');
    chain.step('Read again: two rows of one text, one per author');

    // 256 bytes: over the text Type's limit, refused in the box, before any review.
    const now = sends(chain.walletCalls);
    // After the reload the wallet may need connecting again (the comment box says which).
    const connect = thread(page).locator('wa-button.efs-comment-connect');
    // The thread opens closed after the reload (its count in the summary): opened to write.
    const details = thread(page).locator('details.efs-thread-details');
    if (!(await details.evaluate((d) => (d as HTMLDetailsElement).open)))
      await press(details.locator('> summary'));
    await expect(reviewButton(page).or(connect)).toBeVisible();
    if (await connect.isVisible()) {
      await press(connect);
      await expect(wallet).toContainText(/Your wallet is on .*Humanode Testnet \(Local\)/);
      await page.keyboard.press('Escape');
    }
    // Connected, every poll reads this account's vote and gate: each says it (its yours line),
    // and none is still reading when the test types and ends.
    await expect(polls(page)).toHaveCount(4);
    await expect(polls(page).filter({ has: page.locator('.efs-poll-yours-line') })).toHaveCount(4);
    await pollsSettled(page);
    await type(page, 'x'.repeat(256));
    await expect(thread(page).locator('.efs-comment-too-long')).toHaveText(
      /Too long: .?256.? of .?255.? bytes\./,
    );
    await expect(reviewButton(page)).toHaveAttribute('disabled', '');
    await box(page).press('Enter');
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(sends(chain.walletCalls)).toBe(now);
    chain.step('256 bytes: "Too long", Review disabled, nothing planned or signed');
  } finally {
    await chain.finish();
  }
});
