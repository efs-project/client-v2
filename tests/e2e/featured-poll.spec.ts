// The featured poll in the real app (featured.poll.json, polls.ts FEATURED_POLL, featured.ts): the
// file its vote leads with is listed first in the folder's "As listed" order, with a "Chosen by
// vote" mark that opens the poll; a vote visibly reorders the folder, and a wallet-free window sees
// it after a reload. Its vote is a setting poll's (PM 2026-12-14): the same cases the look poll has
// in humanode-panes.spec.ts, on this poll: a vote, a changed vote, two tabs at once, a held
// request, a stale review refused. The rules are unit-tested (featured.test.ts, polls.test.ts).
//
// The humanode demo seed's /humanode/: featured.poll.json asks "Which project should the library
// feature first?" with three project cards as choices (Botkiller, Biomapper, Vortex), one vote for
// Vortex (Editor B). anvil #6, let into the TEST gate, votes. A tie applies its first tied choice,
// as for every setting poll: a vote for Botkiller ties it with Vortex, and Botkiller comes first.
//
// Live only until their transcripts are recorded (the lead records them): replay skips a case whose
// transcript doesn't exist yet.

import { existsSync } from 'node:fs';
import { type Browser, type Page, test } from '@playwright/test';
import { HUMANODE_CONTENT } from '../../tools/dev/humanode.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect } from './edit-support.ts';
import { selectedPoll } from './folder-support.ts';
import { pick, press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

/** The seed's curators (anvil #1 and #3): the site's lens list, as `pnpm demo:humanode` sets it. */
const EDITOR_A = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const EDITOR_B = '0x90f79bf6eb2c4f870365e785982e1f101e93b906';
const CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({ ...n, lensList: [EDITOR_A, EDITOR_B] })),
};

const VOTE = 'client-featured-vote';
const CHANGE = 'client-featured-change';
const TWO_TABS = 'client-featured-two-tabs';
const HELD = 'client-featured-held';
const STALE = 'client-featured-stale-review';

const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

type Chain = Awaited<ReturnType<typeof testChain>>;

/** Every vote the page asked the wallet to send (all pages, refused ones too). */
const sends = (chain: Chain) => chain.walletCalls.filter((m) => m === 'eth_sendTransaction');

const CLAIMED = 'A vote from this browser may still be waiting in your wallet.';
const QUESTION = 'Which project should the library feature first?';
/** The poll's choices, by their index in it. */
const BOTKILLER = 0;
const BIOMAPPER = 1;

/** Each read on the page has answered: the views' own (`data-reading`) and every poll's. */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('[data-reading]')).toHaveCount(0);
  await expect(page.locator('efs-files-poll[aria-busy="true"]')).toHaveCount(0);
}

const featuredPoll = (page: Page) => selectedPoll(page).filter({ hasText: QUESTION });
const choice = (page: Page, index: number) =>
  featuredPoll(page).locator(`.efs-poll-choice[data-index="${index}"]`);

/** The Files View's rows, by name, in the order shown. */
const listed = (page: Page) =>
  page.locator('efs-files-listing li.efs-entry .efs-entry-name').allTextContents();

/** The Files View: `name` is listed first, with the mark, and the mark is on no other row. */
async function first(page: Page, name: string): Promise<void> {
  await expect.poll(async () => (await listed(page))[0]?.trim()).toBe(name);
  const marked = page.locator('efs-files-listing li.efs-entry').filter({
    has: page.locator('wa-button.efs-entry-featured'),
  });
  await expect(marked).toHaveCount(1);
  await expect(marked.locator('.efs-entry-name')).toHaveText(name);
  await expect(marked.locator('wa-button.efs-entry-featured')).toContainText('Chosen by vote');
}

/** The Files View of /humanode/. */
async function filesView(page: Page): Promise<void> {
  await press(page.locator('efs-files-data-views wa-radio[data-view="files"]'));
  await settled(page);
}

/** `page` on /humanode/ at 1280 px (Files View first), then the featured poll selected. */
async function openFeaturedPoll(page: Page, chain: Chain): Promise<void> {
  await chain.attach(page);
  await serveConfig(page, CONFIG);
  await serveDeployment(page, chain.deployment);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('./#/humanode/');
  await booted(page);
  await settled(page);
  await press(page.locator('efs-files-data-views wa-radio[data-view="governance"]'));
  const pollRow = page
    .locator('efs-files-listing .efs-entry')
    .filter({ has: page.locator('.efs-poll-row-file', { hasText: 'featured.poll.json' }) });
  await press(pollRow.locator('.efs-poll-row'));
}

/** Connects `page` as anvil #6 (the wallet dialog, then closed). */
async function connect(page: Page): Promise<void> {
  await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
  await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
    /Your wallet is on .*Testnet/,
  );
  await page.keyboard.press('Escape');
}

/** A page loaded with the connection restored (a reload, or another tab): every read done. */
async function restored(page: Page, chain: Chain): Promise<void> {
  await booted(page);
  await expect(page.locator('efs-wallet wa-button.efs-wallet-button')).toHaveAttribute(
    'data-status',
    'CONNECTED',
  );
  await expect(featuredPoll(page).locator('wa-button.efs-poll-vote').first()).toBeVisible();
  await expect(featuredPoll(page)).not.toHaveAttribute('aria-busy', 'true');
  await chain.idle(500);
  await settled(page);
}

/** A second tab of the same browser on the same link, connected. */
async function secondTab(page: Page, chain: Chain): Promise<Page> {
  const hash = new URL(page.url()).hash;
  const second = await page.context().newPage();
  await chain.attach(second);
  await serveConfig(second, CONFIG);
  await serveDeployment(second, chain.deployment);
  await second.setViewportSize({ width: 1280, height: 900 });
  await second.goto(`./${hash}`);
  await restored(second, chain);
  return second;
}

/** Votes for `index` from the selected poll: review, Send, counted. */
async function vote(page: Page, index: number): Promise<void> {
  const review = page.locator('wa-dialog.efs-poll-review');
  await press(choice(page, index).locator('wa-button.efs-poll-vote'));
  await expect(review).toHaveAttribute('open', '');
  await press(review.locator('wa-button.efs-poll-send'));
  await expect(featuredPoll(page).locator('.efs-poll-outcome')).toContainText(
    'Your vote is counted.',
  );
  await expect(choice(page, index).locator('.efs-poll-yours')).toBeVisible();
  await settled(page);
}

/** A wallet-free window (a new browser context: no wallet, nothing remembered) on /humanode/. */
async function walletFree(browser: Browser, chain: Chain): Promise<Page> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await chain.attach(page);
  await serveConfig(page, CONFIG);
  await serveDeployment(page, chain.deployment);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('./#/humanode/');
  await booted(page);
  await expect(page.locator('efs-wallet wa-button.efs-wallet-button')).not.toHaveAttribute(
    'data-status',
    'CONNECTED',
  );
  await settled(page);
  return page;
}

test('a vote reorders the folder: the leader listed first with its mark, which opens the poll; a wallet-free window sees it after a reload; the person’s own sort wins', async ({
  page,
  browser,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE,
    'The humanode demo seed (Vortex leads the featured poll, 1 vote); anvil #6, let into the TEST gate, votes Botkiller: a tie, its first choice Botkiller, now listed first; a wallet-free window sees it; a sort by name wins over it.',
  );
  let other: Page | undefined;
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await chain.attach(page);
    await serveConfig(page, CONFIG);
    await serveDeployment(page, chain.deployment);
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto('./#/humanode/');
    await booted(page);
    await settled(page);
    await first(page, 'vortex.md');
    // The poll is read: its cue ("Reading the vote…") is gone.
    await expect(page.locator('efs-files-listing .efs-featured-reading')).toHaveCount(0);
    // One list item per file: the featured one moved, not copied.
    const names = (await listed(page)).map((n) => n.trim());
    expect(new Set(names).size).toBe(names.length);
    chain.step('A guest: vortex.md is listed first, Chosen by vote');

    // The mark opens the poll, selected, in the Governance View.
    await press(page.locator('wa-button.efs-entry-featured'));
    await expect.poll(() => new URL(page.url()).hash).toContain('featured.poll.json');
    await expect(featuredPoll(page)).toBeVisible();
    await expect(featuredPoll(page)).toContainText('The winner is listed first in this folder');
    await connect(page);
    await settled(page);
    chain.step('Chosen by vote opens the featured poll; connected as anvil #6');

    await vote(page, BOTKILLER);
    await expect(featuredPoll(page).locator('.efs-poll-effect')).toHaveText(
      /^\s*\W*Botkiller\W* is now listed first\.\s*$/,
    );
    expect(sends(chain)).toHaveLength(1);
    await filesView(page);
    await first(page, 'botkiller.md');
    chain.step('Voted Botkiller (a tie, its first choice): botkiller.md is listed first');

    other = await walletFree(browser, chain);
    await first(other, 'botkiller.md');
    chain.step('A wallet-free window: botkiller.md is listed first');

    // The person's own sort wins; the mark stays on its row.
    await pick(other.locator('efs-files-listing wa-dropdown.efs-entries-sort'), 'name');
    await expect.poll(async () => (await listed(other as Page))[0]?.trim()).toBe('biomapper.md');
    await expect(
      other.locator('efs-files-listing li.efs-entry', { hasText: 'botkiller.md' }),
    ).toContainText('Chosen by vote');
    await settled(other);
    chain.step('Sorted by name: the name order; botkiller.md keeps its mark');
  } finally {
    await other?.context().close();
    await chain.finish();
  }
});

test('a changed vote moves the featured file again', async ({ page }) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(CHANGE), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    CHANGE,
    'The humanode demo seed; anvil #6 votes Botkiller (listed first), then changes to Biomapper: a tie with Vortex, its first choice Biomapper, now listed first.',
  );
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    await openFeaturedPoll(page, chain);
    await connect(page);
    await settled(page);
    await vote(page, BOTKILLER);
    chain.step('anvil #6 votes Botkiller');

    await vote(page, BIOMAPPER);
    await expect(featuredPoll(page).locator('.efs-poll-effect')).toHaveText(
      /^\s*\W*Biomapper\W* is now listed first\.\s*$/,
    );
    expect(sends(chain)).toHaveLength(2);
    await filesView(page);
    await first(page, 'biomapper.md');
    chain.step('Changed to Biomapper: biomapper.md is listed first');
  } finally {
    await chain.finish();
  }
});

test('two tabs pressing Send at once on the featured poll: one request only; both then list the leader first', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(TWO_TABS), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    TWO_TABS,
    'The humanode demo seed; two tabs on the featured poll as anvil #6, each reviewing Botkiller; both press Send at once, before either wallet request is open: one wallet request; answered, both list botkiller.md first.',
  );
  let release = () => {};
  let other: Page | undefined;
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    await openFeaturedPoll(page, chain);
    await connect(page);
    await settled(page);
    other = await secondTab(page, chain);
    const reviewOne = page.locator('wa-dialog.efs-poll-review');
    const reviewTwo = other.locator('wa-dialog.efs-poll-review');
    await press(choice(page, BOTKILLER).locator('wa-button.efs-poll-vote'));
    await expect(reviewOne).toHaveAttribute('open', '');
    await press(choice(other, BOTKILLER).locator('wa-button.efs-poll-vote'));
    await expect(reviewTwo).toHaveAttribute('open', '');
    chain.step('Both tabs review Botkiller');

    const held = chain.holdNextSend();
    release = () => held.release();
    await Promise.all([
      press(reviewOne.locator('wa-button.efs-poll-send')),
      press(reviewTwo.locator('wa-button.efs-poll-send')),
    ]);
    await held.reached;
    await chain.idle(1000);
    expect(sends(chain)).toHaveLength(1);
    const claimed = await Promise.all(
      [page, other].map((p) => featuredPoll(p).locator('.efs-poll-claimed').count()),
    );
    expect(claimed.filter((n) => n > 0)).toHaveLength(1);
    chain.step('Both press Send at once: one wallet request');

    release();
    await expect.poll(() => chain.broadcasts.length).toBe(1);
    for (const p of [page, other]) {
      await expect(choice(p, BOTKILLER).locator('.efs-poll-yours')).toBeVisible();
      await expect(featuredPoll(p).locator('.efs-poll-claimed')).toHaveCount(0);
      await settled(p);
      await filesView(p);
      await first(p, 'botkiller.md');
    }
    await chain.idle(1000);
    expect(sends(chain)).toHaveLength(1);
    chain.step('Answered: one request in all; both tabs list botkiller.md first');
  } finally {
    release();
    await other?.close();
    await chain.finish();
  }
});

test('a held wallet request on the featured poll: the order waits; a reload asks nothing again; answered, the leader moves first', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(HELD), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    HELD,
    'The humanode demo seed; anvil #6 votes Botkiller and the wallet request stays open: vortex.md stays first; a reload asks the wallet nothing; the request answered, Check again reads it back and botkiller.md is listed first.',
  );
  let release = () => {};
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    await openFeaturedPoll(page, chain);
    await connect(page);
    await settled(page);
    const review = page.locator('wa-dialog.efs-poll-review');
    const held = chain.holdNextSend();
    release = () => held.release();
    await press(choice(page, BOTKILLER).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await held.reached;
    await expect(featuredPoll(page).locator('wa-button.efs-poll-vote:not([disabled])')).toHaveCount(
      0,
    );
    expect(sends(chain)).toHaveLength(1);
    chain.step('Vote Botkiller, Send: the wallet request stays open; voting is locked');

    const hash = new URL(page.url()).hash;
    await page.reload();
    expect(new URL(page.url()).hash).toBe(hash);
    await restored(page, chain);
    await expect(featuredPoll(page).locator('.efs-poll-claimed')).toContainText(CLAIMED);
    await expect(featuredPoll(page).locator('wa-button.efs-poll-vote:not([disabled])')).toHaveCount(
      0,
    );
    await filesView(page);
    // Not counted yet: the order claims nothing it hasn't read.
    await first(page, 'vortex.md');
    expect(sends(chain)).toHaveLength(1);
    chain.step('Reloaded: still in flight, Vote asks nothing; vortex.md is still first');

    release();
    await expect.poll(() => chain.broadcasts.length).toBe(1);
    await page.goto(`./${hash}`);
    await restored(page, chain);
    await press(featuredPoll(page).locator('wa-button.efs-poll-check'));
    await expect(featuredPoll(page).locator('.efs-poll-outcome')).toContainText(
      'The tally now shows your change.',
    );
    await expect(featuredPoll(page).locator('.efs-poll-claimed')).toHaveCount(0);
    await settled(page);
    await filesView(page);
    await first(page, 'botkiller.md');
    expect(sends(chain)).toHaveLength(1);
    chain.step('Answered; Check again reads it back: botkiller.md is listed first');
  } finally {
    release();
    await chain.finish();
  }
});

test('a stale review of the featured poll: A votes and is counted; B then presses Send: nothing asked; the order is A’s', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(STALE), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    STALE,
    'The humanode demo seed; two tabs on the featured poll as anvil #6; B reviews Botkiller; A votes Botkiller and it is counted; B presses Send: nothing is asked, B is told to refresh; botkiller.md is listed first.',
  );
  let other: Page | undefined;
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    await openFeaturedPoll(page, chain);
    await connect(page);
    await settled(page);
    other = await secondTab(page, chain);
    const reviewTwo = other.locator('wa-dialog.efs-poll-review');
    await press(choice(other, BOTKILLER).locator('wa-button.efs-poll-vote'));
    await expect(reviewTwo).toHaveAttribute('open', '');
    chain.step('Tab B reviews Botkiller');

    await vote(page, BOTKILLER);
    expect(sends(chain)).toHaveLength(1);
    await expect(featuredPoll(other).locator('.efs-poll-claimed')).toHaveCount(0);
    chain.step('Tab A votes Botkiller: counted');

    await expect(reviewTwo).toHaveAttribute('open', '');
    await press(reviewTwo.locator('wa-button.efs-poll-send'));
    await expect(reviewTwo).toHaveCount(0);
    await expect(featuredPoll(other).locator('.efs-poll-outcome')).toContainText(
      'This poll may have changed since you saw it',
    );
    await chain.idle(1000);
    expect(sends(chain)).toHaveLength(1);
    await settled(other);
    await filesView(page);
    await first(page, 'botkiller.md');
    chain.step('Tab B presses Send on its stale review: nothing asked; botkiller.md is first');
  } finally {
    await other?.close();
    await chain.finish();
  }
});
