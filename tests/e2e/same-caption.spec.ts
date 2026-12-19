// Two poll choices with one caption in the real app (issue 120, poll-tell.ts): two revisions of one
// page, both captioned "Community", read apart wherever a choice is named. The results show each
// one's revision, shortened, after its caption (Paper, its caption its own, shows nothing more);
// the Vote buttons' accessible names carry the same; a first vote's, a change's and a take-back's
// review name each choice with its revision, the whole ids behind Details; "About this poll" lists
// them whole. The rules are unit-tested (poll-tell.test.ts, poll-model.test.ts reviewWhat,
// poll-tally.test.ts).
//
// The pack (tests/e2e/same-caption-pack/) is seeded from Node as the two editors, the poll contracts
// included (local chain only); anvil #6, let into the TEST gate, votes. Live only until its
// transcript is recorded (the lead records it): replay skips while
// tests/e2e/transcripts/client-same-caption-change.json doesn't exist.

import { existsSync, mkdirSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { type Locator, type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect as baseExpect, objectLink } from './edit-support.ts';
import { selectedPoll } from './folder-support.ts';
import { press } from './press.ts';
import { booted, coloursAtRest, serveConfig, serveDeployment } from './support.ts';

const PACK = new URL('./same-caption-pack/', import.meta.url).pathname;
const CASE = 'client-same-caption-change';
const expect = CHAIN_MODE === 'record' ? baseExpect.configure({ timeout: 180_000 }) : baseExpect;
/**
 * EFS_SAME_CAPTION_SHOTS=<dir>: pictures of each review (Details open) and of "About this poll", at
 * 1280 and 390 px, light, and the change's review dark at 390. Off when recording: the resizes are
 * the pictures' only, never the recorded flow's.
 */
const SHOTS = CHAIN_MODE === 'record' ? undefined : process.env.EFS_SAME_CAPTION_SHOTS;

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);
test.skip(
  CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${CASE}.json`),
  'not recorded yet: live only until the lead records its transcript',
);

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/**
 * axe once no dialog is opening or closing, nothing finite animates in any shadow root, and the
 * colours hold still (support.ts coloursAtRest): a wa-details fades its body in inside its shadow
 * root, which dialogsAtRest alone doesn't see, and axe read the Details list part way (2.4:1).
 */
const axe = async (page: Page) => {
  await coloursAtRest(page);
  return (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`,
  );
};

const QUESTION = 'Which Community page should the folder link?';
const FIRST = 0;
const SECOND = 1;
const PAPER = 2;

const poll = (page: Page) => selectedPoll(page).filter({ hasText: QUESTION });
const choice = (page: Page, index: number) =>
  poll(page).locator(`.efs-poll-choice[data-index="${index}"]`);
const review = (page: Page) => page.locator('wa-dialog.efs-poll-review');
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Each read on the page has answered: the views' own (`data-reading`) and every poll's. */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('[data-reading]')).toHaveCount(0);
  await expect(page.locator('efs-files-poll[aria-busy="true"]')).toHaveCount(0);
}

/** A Web Awesome disclosure opened, and shown. */
async function openDetails(details: Locator): Promise<void> {
  await details.evaluate((el) => {
    (el as HTMLElement & { open: boolean }).open = true;
  });
  await expect(details).toHaveAttribute('open', '');
  await coloursAtRest(details.page());
}

/** The pictures of what is in front now: 1280 and 390 light, and 390 dark when asked. */
async function shots(page: Page, name: string, dark = false, at390?: () => Promise<void>) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await coloursAtRest(page);
  await page.screenshot({ path: `${SHOTS}/${name}-1280-light.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  await at390?.();
  await coloursAtRest(page);
  await page.screenshot({ path: `${SHOTS}/${name}-390-light.png` });
  if (dark) {
    await page.emulateMedia({ colorScheme: 'dark' });
    await coloursAtRest(page);
    await page.screenshot({ path: `${SHOTS}/${name}-390-dark.png` });
    await page.emulateMedia({ colorScheme: 'light' });
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await coloursAtRest(page);
}

/** The review's whole values behind Details: one per choice it names, each that choice's whole id. */
async function wholeIds(page: Page, tells: readonly string[]): Promise<void> {
  const dd = review(page).locator('.efs-poll-review-values dd');
  await expect(dd).toHaveCount(tells.length);
  for (const [i, tell] of tells.entries()) {
    const whole = (await dd.nth(i).innerText()).trim();
    expect(whole).toMatch(/^0x[0-9a-f]{64}$/i);
    const [start, end] = tell.split('…') as [string, string];
    expect(whole.startsWith(start) && whole.endsWith(end)).toBe(true);
  }
}

test('two choices captioned Community: each named by its revision in the results, the Vote buttons, a first vote’s, a change’s and a take-back’s review, and About this poll; axe clean', async ({
  page,
}) => {
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain: TestChain = await testChain(
    CASE,
    'A plain poll whose first two choices are both captioned Community (two revisions of one page), and Paper; Editor B voted for the first. anvil #6, let into the TEST gate, votes for the first Community, changes to the second, then opens a take-back and cancels it.',
  );
  try {
    await chain.seedPack(PACK);
    await chain.testPollGate();
    chain.step('The same-caption pack seeded; anvil #6 let into the TEST gate');
    await chain.attach(page);
    await serveConfig(page);
    await serveDeployment(page, chain.deployment);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`./#/${objectLink(chain.ids['pack.same'] as string)};governance`);
    await booted(page);
    await settled(page);
    await press(
      page
        .locator('efs-files-listing .efs-entry')
        .filter({ has: page.locator('.efs-poll-row-file', { hasText: 'pick.poll.json' }) })
        .locator('.efs-poll-row'),
    );
    await expect(poll(page)).toBeVisible();
    await settled(page);

    // The results: each Community with its revision, shortened, after it; Paper nothing more.
    const tellOf = (i: number) => choice(page, i).locator('.efs-poll-tell');
    await expect(tellOf(FIRST)).toHaveText(/^0x[0-9a-f]{4}…[0-9a-f]{4}$/i);
    await expect(tellOf(SECOND)).toHaveText(/^0x[0-9a-f]{4}…[0-9a-f]{4}$/i);
    await expect(tellOf(PAPER)).toHaveCount(0);
    const first = (await tellOf(FIRST).innerText()).trim();
    const second = (await tellOf(SECOND).innerText()).trim();
    expect(first).not.toBe(second);
    chain.step('The results: the two Community choices each show their revision; Paper nothing');

    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
      /Your wallet is on .*Testnet/,
    );
    await page.keyboard.press('Escape');
    await settled(page);
    // The Vote buttons' accessible names: each Community by its revision.
    const voteFor = (i: number, tell: string) =>
      choice(page, i).getByRole('button', {
        name: new RegExp(`^Vote for \\W*Community\\W* ${escaped(tell)}`),
      });
    await expect(voteFor(FIRST, first)).toBeVisible();
    await expect(voteFor(SECOND, second)).toBeVisible();
    chain.step('Connected as anvil #6: each Vote button is named with its choice’s revision');

    // A first vote: its review names the first Community by its revision; the whole id in Details.
    await press(choice(page, FIRST).locator('wa-button.efs-poll-vote'));
    await expect(review(page)).toHaveAttribute('open', '');
    const what = review(page).locator('.efs-poll-review-what');
    await expect(what).toHaveText(
      new RegExp(`^Vote for \\W*Community\\W* ${escaped(first)}\\W*\\.$`),
    );
    await openDetails(review(page).locator('wa-details.efs-review-more'));
    await wholeIds(page, [first]);
    await shots(page, 'review-vote');
    await press(review(page).locator('wa-button.efs-poll-send'));
    await expect(poll(page).locator('.efs-poll-outcome')).toContainText('Your vote is counted.');
    await expect(choice(page, FIRST).locator('.efs-poll-yours')).toBeVisible();
    await settled(page);
    // The Governance row names the vote and the leader by revision too.
    const row = page
      .locator('efs-files-listing .efs-entry')
      .filter({ has: page.locator('.efs-poll-row-file', { hasText: 'pick.poll.json' }) });
    await expect(row.locator('.efs-poll-row-voted .efs-poll-tell')).toHaveText(first);
    await expect(row.locator('.efs-poll-row-lead .efs-poll-tell')).toHaveText(first);
    chain.step('Voted for the first Community: the review named its revision; counted');

    // A change: from one Community to the other, each by its revision, in the sentence, in the
    // Change button's name, and whole in Details; axe clean on the open dialog.
    await expect(
      choice(page, SECOND).getByRole('button', {
        name: new RegExp(`^Change to this for \\W*Community\\W* ${escaped(second)}`),
      }),
    ).toBeVisible();
    await press(choice(page, SECOND).locator('wa-button.efs-poll-vote'));
    await expect(review(page)).toHaveAttribute('open', '');
    await expect(what).toHaveText(
      new RegExp(
        `^Change your vote from \\W*Community\\W* ${escaped(first)}\\W* to \\W*Community\\W* ${escaped(second)}\\W*\\.$`,
      ),
    );
    await expect(what.locator('.efs-poll-tell')).toHaveText([first, second]);
    await openDetails(review(page).locator('wa-details.efs-review-more'));
    await wholeIds(page, [first, second]);
    expect(await axe(page), 'the change’s review, Details open').toEqual([]);
    await shots(page, 'review-change', true);
    await press(review(page).locator('wa-button.efs-poll-send'));
    await expect(poll(page).locator('.efs-poll-outcome')).toContainText('Your vote is counted.');
    await expect(choice(page, SECOND).locator('.efs-poll-yours')).toBeVisible();
    await settled(page);
    await expect(row.locator('.efs-poll-row-voted .efs-poll-tell')).toHaveText(second);
    chain.step('Changed to the second Community: both revisions named; axe clean; counted');

    // A take-back's review names the second Community by its revision; cancelled, nothing sent.
    const sendsBefore = chain.walletCalls.filter((m) => m === 'eth_sendTransaction').length;
    await press(poll(page).locator('wa-button.efs-poll-retract'));
    await expect(review(page)).toHaveAttribute('open', '');
    await expect(what).toHaveText(
      new RegExp(`^Take back your vote for \\W*Community\\W* ${escaped(second)}\\W*\\.$`),
    );
    await openDetails(review(page).locator('wa-details.efs-review-more'));
    await wholeIds(page, [second]);
    await shots(page, 'review-retract');
    await press(review(page).locator('wa-button.efs-poll-cancel'));
    await expect(review(page)).toHaveCount(0);
    expect(chain.walletCalls.filter((m) => m === 'eth_sendTransaction')).toHaveLength(sendsBefore);
    await settled(page);
    chain.step('A take-back’s review named the second Community’s revision; cancelled');

    // About this poll: the two Community choices, each with its revision, short and whole.
    const about = poll(page).locator('wa-details.efs-poll-about');
    await openDetails(about);
    await expect(about).toContainText('Choices with the same name');
    const same = about.locator('.efs-poll-same-named');
    await expect(same).toHaveCount(2);
    await expect(same.nth(0)).toContainText(first);
    await expect(same.nth(1)).toContainText(second);
    await expect(same.nth(0).locator('code').last()).toHaveText(/^0x[0-9a-f]{64}$/i);
    await about.scrollIntoViewIfNeeded();
    await shots(page, 'about', false, async () => {
      // At 390 px every pane is a tab: the Selected item in front, About scrolled into view.
      const tab = page.getByRole('tab', { name: /Selected item/ });
      if (await tab.count()) await press(tab.first());
      await about.scrollIntoViewIfNeeded();
    });
    chain.step('About this poll lists the two Community choices with their whole revisions');
  } finally {
    await chain.finish();
  }
});
