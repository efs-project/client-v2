// A poll's comment thread in the real app (thread.ts, on the SDK's text tags): the humanode demo
// seed's /humanode/ (a shared place), its featured poll in Governance, whose thread is
// /humanode/talk/featured. Nobody has commented: "No comments yet". The test wallet (anvil #6)
// posts a comment through the normal review; it shows at the top with its author. The same text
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
  networks: TEST_CONFIG.networks.map((n) => ({ ...n, lensList: [EDITOR_A, EDITOR_B] })),
};

const poll = (page: Page) =>
  page
    .locator('efs-files-poll')
    .filter({ hasText: 'Which project should the library feature first?' });
const thread = (page: Page) => poll(page).locator('efs-files-thread');
const notice = (page: Page) => thread(page).locator('.efs-thread-notice');
const comments = (page: Page) => thread(page).locator('li.efs-comment');
const box = (page: Page) => thread(page).getByRole('textbox', { name: 'Your comment' });
const reviewButton = (page: Page) => thread(page).locator('wa-button.efs-comment-review');
const dialog = (page: Page) => thread(page).locator('wa-dialog.efs-folder-save');
const sends = (calls: readonly string[]) => calls.filter((m) => m === 'eth_sendTransaction').length;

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
    // Governance beside the Wiki at 1440 px; a tab in front where it isn't.
    const tab = page.getByRole('tab', { name: 'Governance' });
    if (await tab.isVisible()) await press(tab);
    await expect(poll(page)).toBeVisible();

    // The thread: its name, and nobody has commented (a whole read that the index vouched for).
    await expect(thread(page).locator('.efs-thread-title')).toHaveText('Discussion (preview)');
    await expect(thread(page).locator('.efs-thread-name')).toHaveText('talk/featured');
    await expect(notice(page)).toHaveAttribute('data-notice', 'files.thread.empty');
    await expect(notice(page)).toHaveText('No comments yet.');
    await expect(comments(page)).toHaveCount(0);
    chain.step('Governance: the featured poll’s thread says "No comments yet"');

    // Connect (the comment box's own button), then type: the counter counts bytes.
    await press(thread(page).locator('wa-button.efs-comment-connect'));
    const wallet = page.locator('wa-dialog.efs-wallet-dialog');
    await expect(wallet).toContainText(/Your wallet is on .*Testnet/);
    await page.keyboard.press('Escape');
    await expect(wallet).not.toHaveAttribute('open');
    await type(page, TEXT);
    await expect(thread(page).locator('wa-input.efs-comment-input')).toHaveAttribute(
      'hint',
      new RegExp(`^.?${TEXT.length}.? of .?255.? bytes\\.`),
    );
    await expect(thread(page).locator('.efs-comment-public')).toContainText(
      /A comment is public and permanent: it's recorded on .*Testnet.* with your address\./,
    );
    chain.step('Connect as anvil #6; type the comment (counted in bytes)');

    // The review: the text as plain text, where it goes, that it registers the thread (the first
    // comment), what it publishes, and that it is public and permanent.
    await press(reviewButton(page));
    await expect(dialog(page)).toHaveAttribute('open', '');
    await expect(dialog(page).locator('.efs-comment-review-where')).toContainText('talk/featured');
    await expect(dialog(page).locator('.efs-comment-review-text')).toHaveText(TEXT);
    await expect(dialog(page).locator('.efs-comment-review-creates')).toBeVisible();
    await expect(dialog(page).locator('.efs-comment-review-publishes')).toContainText(
      'as a new record',
    );
    await expect(dialog(page).locator('.efs-comment-review-public')).toContainText(
      /public and permanent/,
    );
    const before = sends(chain.walletCalls);
    await press(dialog(page).locator('wa-button.efs-folder-send'));
    chain.step('Review (planTextTag) and post: one approval');

    // It lands: read again, at the top, with its author; focus on it.
    await expect(comments(page)).toHaveCount(1, { timeout: 60_000 });
    const first = comments(page).first();
    await expect(first.locator('.efs-comment-text')).toHaveText(TEXT);
    await expect(first).toHaveAttribute('data-account', MINE);
    await expect(first.locator('.efs-comment-by')).toContainText(/0x976e/i);
    await expect(first).toBeFocused();
    await expect(notice(page)).toHaveText('1 comment.');
    expect(sends(chain.walletCalls)).toBeGreaterThan(before);
    await expect(box(page)).toHaveValue('');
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
    if (await tab.isVisible()) await press(tab);
    await expect(comments(page)).toHaveCount(2);
    await expect(comments(page).locator('.efs-comment-text')).toHaveText([TEXT, TEXT]);
    const accounts = await comments(page).evaluateAll((rows) =>
      rows.map((r) => (r as HTMLElement).dataset.account),
    );
    expect(new Set(accounts)).toEqual(new Set([MINE, OTHER]));
    await expect(notice(page)).toContainText(/^\s*.?2.? comments\.\s*$/);
    await shot(page, 'thread-two-authors-1440');
    chain.step('Read again: two rows of one text, one per author');

    // 256 bytes: over the text Type's limit, refused in the box, before any review.
    const now = sends(chain.walletCalls);
    // After the reload the wallet may need connecting again (the comment box says which).
    const connect = thread(page).locator('wa-button.efs-comment-connect');
    await expect(reviewButton(page).or(connect)).toBeVisible();
    if (await connect.isVisible()) {
      await press(connect);
      await expect(wallet).toContainText(/Your wallet is on .*Testnet/);
      await page.keyboard.press('Escape');
    }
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
