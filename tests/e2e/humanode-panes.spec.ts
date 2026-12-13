// The humanode demo seed's /humanode/ (a README, three polls, files) in its three panes (the Wiki,
// Data and the Selected item), from the PM's hands-on passes (2026-12-11, 2026-12-12):
// - At 390 px every pane is a tab. A guest reloading a file's link (#/humanode/botkiller.md) gets
//   the file as the Selected item in front, wholly inside the tab strip, though the Wiki joins the
//   tabs before it once the listing is read; the Preview's element is never moved for it. A
//   folder's link there still fronts Data.
// - At 1280 px the three panes are side by side. A vote that changes the folder's look, cast on
//   the poll selected from the Governance View, leaves the voter on the poll, the count moved; the
//   Wiki beside it has the new look.
// - A vote in flight (its wallet request open, or its reply lost) is never asked again: not after
//   a reload, not from a second tab; a refusal frees it at once, and a later change still works.
//
// Live only until their transcripts are recorded (the lead records them): replay skips a case whose
// transcript doesn't exist yet.

import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Locator, type Page, test } from '@playwright/test';
import { HUMANODE_CONTENT } from '../../tools/dev/humanode.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect, preview } from './edit-support.ts';
import { selectedPoll } from './folder-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

/** The seed's curators (anvil #1 and #3): the site's lens list, as `pnpm demo:humanode` sets it. */
const EDITOR_A = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
/** Editor A's anvil account (tools/dev/humanode.ts EDITOR_A). */
const EDITOR_A_INDEX = 1;
const EDITOR_B = '0x90f79bf6eb2c4f870365e785982e1f101e93b906';
const CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({ ...n, lensList: [EDITOR_A, EDITOR_B] })),
};
const FILE_LINK = 'client-humanode-file-link-390';
const VOTE = 'client-humanode-vote-1280';
const VOTE_RELOAD = 'client-humanode-vote-reload';
const VOTE_LOST = 'client-humanode-vote-lost';
const VOTE_LOST_UNMINED = 'client-humanode-vote-lost-unmined';
const VOTE_REJECT = 'client-humanode-vote-reject';
const VOTE_TWO_TABS = 'client-humanode-vote-two-tabs';
const VOTE_RECOVER = 'client-humanode-vote-recover';
const VOTE_RECOVER_STALE = 'client-humanode-vote-recover-stale';
const VOTE_TWO_TABS_EARLY = 'client-humanode-vote-two-tabs-early';
const VOTE_HASH_RELOAD = 'client-humanode-vote-hash-reload';
const VOTE_RECOVER_STORED = 'client-humanode-vote-recover-stored-newer';
const VOTE_HASH_ARRIVES = 'client-humanode-vote-hash-arrives';
const VOTE_MEMORY_FOLLOWS = 'client-humanode-vote-memory-follows';
const VOTE_PLACE_NEW_AUTHOR = 'client-humanode-vote-place-new-author';
const VOTE_PLACE_REMOVED = 'client-humanode-vote-place-removed';

const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);

/** EFS_POLL_SHOTS=<dir>: screenshots of the poll before and after the vote go there. */
const SHOTS = process.env.EFS_POLL_SHOTS;
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const tab = (page: Page, name: string) => page.getByRole('tab', { name, exact: true });
/** Each read on the page has answered: the views' own (`data-reading`) and every poll's. */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('[data-reading]')).toHaveCount(0);
  await expect(page.locator('efs-files-poll[aria-busy="true"]')).toHaveCount(0);
}

/**
 * The Wiki wears the look `label` (its theme file read and applied), and nothing reads: a vote
 * that changes the look poll's winner starts that theme read after the poll's outcome is said,
 * so a test that ends or acts on the outcome alone leaves it in flight.
 */
async function lookSettled(page: Page, label: RegExp): Promise<void> {
  const bar = page.locator('.efs-view-bar');
  await expect(bar).toHaveAttribute('data-look', label);
  await expect(bar).toHaveAttribute('data-phase', 'themed');
  await expect(bar.locator('.efs-vote-line')).not.toHaveAttribute('data-state', 'reading');
  await settled(page);
}

/** Whether `tab` lies wholly inside its tab group's scrolling strip (Web Awesome's `.nav`). */
const inStrip = (t: Locator) =>
  t.evaluate((el) => {
    const nav = el.closest('wa-tab-group')?.shadowRoot?.querySelector('.nav');
    if (!nav) return false;
    const strip = nav.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return box.left >= strip.left - 0.5 && box.right <= strip.right + 0.5 && box.width > 0;
  });

/** "#rrggbb" as the browser computes it. */
const rgbOf = (hex: string) => {
  const n = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16);
  return `rgb(${n(1)}, ${n(3)}, ${n(5)})`;
};

test('at 390 px a file link fronts the Selected item, wholly in the tab strip, as the Wiki joins before it; a folder link fronts Data', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(FILE_LINK), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    FILE_LINK,
    'The humanode demo seed; a guest at 390 px opens #/humanode/botkiller.md, then #/humanode/.',
  );
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    chain.step('The two editors seed the humanode library with its polls (TEST gate)');
    // Counts every time the Preview's element leaves the page (a move is a removal, then an add).
    await page.addInitScript(() => {
      const w = window as unknown as { previewMoves: number };
      w.previewMoves = 0;
      new MutationObserver((records) => {
        for (const r of records)
          for (const node of r.removedNodes)
            if (
              node instanceof Element &&
              (node.matches('efs-files-preview') || node.querySelector('efs-files-preview'))
            )
              w.previewMoves += 1;
      }).observe(document, { childList: true, subtree: true });
    });
    await chain.attach(page);
    await serveConfig(page, CONFIG);
    await serveDeployment(page, chain.deployment);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('./#/humanode/botkiller.md');
    await booted(page);

    // Every pane a tab; the listing's README brings the Wiki in before Data and the Selected item.
    // The file the link names stays in front, its tab wholly in view.
    const tabs = page.locator('efs-pane-host wa-tab-group.efs-pane-tabs > wa-tab');
    await expect(tabs).toHaveText(['Wiki', 'Data', 'Selected item']);
    await settled(page);
    await expect(tab(page, 'Selected item')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'Wiki')).toHaveAttribute('aria-selected', 'false');
    await expect(preview(page)).toBeVisible();
    // Its heading: the entry's own name, its kind line above it.
    await expect(page.locator('.efs-selected-head .efs-selected-name')).toHaveText('botkiller.md');
    await expect.poll(() => inStrip(tab(page, 'Selected item'))).toBe(true);
    // Nothing moved the Preview's element (its focus and scroll stay): its tab and panel are its own.
    expect(
      await page.evaluate(() => (window as unknown as { previewMoves: number }).previewMoves),
    ).toBe(0);
    chain.step('390 px, #/humanode/botkiller.md: three tabs, the file in front and in view');

    // A folder's link there still opens on its Data pane.
    await page.evaluate(() => {
      location.hash = '#/humanode/';
    });
    await expect(tabs).toHaveText(['Wiki', 'Data']);
    await expect(tab(page, 'Data')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => inStrip(tab(page, 'Data'))).toBe(true);
    await settled(page);
    chain.step('390 px, #/humanode/: Data in front and in view');
  } finally {
    await chain.finish();
  }
});

test('at 1280 px a vote that changes the look leaves the voter on the poll, the count moved; the Wiki beside it has the new look', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE,
    'The humanode demo seed (Humanode and Solarpunk tied, Humanode shown); anvil #6, let into the TEST gate, votes Solarpunk at 1280 px on the poll selected from the Governance View; /humanode/themes/ below takes it too.',
  );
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

    // The three panes side by side, no tabs; the Wiki has the look the poll chose, and the
    // area of the three panes wears it.
    await expect(page.locator('efs-pane-host wa-tab-group')).toHaveCount(0);
    await expect(page.locator('.efs-view-bar')).toHaveAttribute('data-look', /Humanode/);
    await expect(page.locator('.efs-area')).toHaveAttribute('data-efs-theme', /^t\d+$/);
    const card = () =>
      page
        .locator('efs-pane-host .efs-pane[data-view="wiki"]')
        .evaluate((p) => getComputedStyle(p).backgroundColor);
    const humanodeCard = await card();
    // The poll, from the Governance View, as the Selected item.
    await press(page.locator('efs-files-data-views wa-radio[data-view="governance"]'));
    const pollRow = page
      .locator('efs-files-listing .efs-entry')
      .filter({ has: page.locator('.efs-poll-row-file', { hasText: 'view.poll.json' }) });
    await press(pollRow.locator('.efs-poll-row'));
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
      /Your wallet is on .*Testnet/,
    );
    await page.keyboard.press('Escape');
    await settled(page);
    chain.step('1280 px, /humanode/: the look poll selected from Governance; connect as anvil #6');

    const poll = selectedPoll(page).filter({
      hasText: 'Which theme should the Humanode library use?',
    });
    const solar = poll.locator('.efs-poll-choice[data-index="2"]');
    await expect(solar.locator('.efs-poll-count')).toHaveText(/^1 vote, \W*\d+\W*%$/);
    // The seed's tie: one "Leading", and one line naming the choice that applies and why.
    await expect(poll.locator('.efs-poll-leading')).toHaveCount(1);
    await expect(poll.locator('.efs-poll-decided')).toHaveText(
      /^Tied: the first listed applies \(\W*Humanode\W*\)\.$/,
    );
    await shot(page, 'poll-before-vote-1280');
    await press(solar.locator('wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));

    // The vote changed the look (Solarpunk leads); the voter stays on the poll and sees it counted,
    // then what it did: the look is said, never a link (it shows where it applies). The box is
    // those two lines; the transaction is under About.
    const outcome = poll.locator('.efs-poll-outcome');
    await expect(outcome).toContainText('Your vote is counted.');
    await expect(outcome.locator('.efs-poll-effect')).toHaveText(
      /^\s*This folder's look is now \W*Solarpunk\W*\.\s*$/,
    );
    await expect(outcome.locator('.efs-poll-effect a, .efs-poll-effect button')).toHaveCount(0);
    await expect(outcome.locator('.efs-tx')).toHaveCount(0);
    await expect(poll.locator('wa-details.efs-poll-about .efs-poll-tx .efs-tx')).toHaveCount(1);
    await expect(solar.locator('.efs-poll-count')).toHaveText(/^\W*2\W* votes, \W*\d+\W*%$/);
    await expect(solar.locator('.efs-poll-leading')).toHaveText('Leading');
    await expect(poll.locator('.efs-poll-leading')).toHaveCount(1);
    await expect(poll.locator('.efs-poll-decided')).toHaveCount(0);
    // Two marks for Solarpunk, the last one the voter's, ringed.
    await expect(solar.locator('.efs-tally-mark')).toHaveCount(2);
    await expect(solar.locator('.efs-tally-mark').last()).toHaveAttribute('data-mine', '');
    await shot(page, 'poll-after-vote-1280');
    await expect(page.locator('.efs-view-bar')).toHaveAttribute('data-look', /Solarpunk/);
    await expect.poll(card).not.toBe(humanodeCard);
    const solarCard = await card();
    // The dividers between themed panes are the theme's too (a light theme gets no dark bar):
    // its default surface, and a line in its loud brand border, which the floor holds at 3:1.
    const solarLight = JSON.parse(
      readFileSync(
        join(HUMANODE_CONTENT, '..', 'humanode-library', 'solarpunk.theme.json'),
        'utf8',
      ),
    ).light.tokens as Record<string, string>;
    const divider = await page
      .locator('efs-pane-host wa-split-panel.efs-split')
      .first()
      .evaluate((split) => {
        const s = getComputedStyle(split.shadowRoot?.querySelector('[part~="divider"]') as Element);
        return { bar: s.backgroundColor, line: s.backgroundImage };
      });
    expect(divider.bar).toBe(solarCard);
    expect(divider.line).toContain(rgbOf(solarLight['--wa-color-brand-border-loud'] as string));
    await settled(page);
    await expect(poll).toBeVisible();
    await expect(solar.locator('.efs-poll-yours')).toBeVisible();
    await expect.poll(() => new URL(page.url()).hash).toContain('view.poll.json');
    chain.step(
      'Voted Solarpunk: the poll stays selected with Solarpunk at 2 votes; the look is Solarpunk',
    );

    // Nearest first: /humanode/themes/ has no theme poll of its own and takes /humanode/'s.
    await page.goto('./#/humanode/themes/');
    await booted(page);
    // No README there, so no line in the Wiki; the area wears Solarpunk all the same, and Plain
    // view is offered for it.
    await expect(page.locator('.efs-area')).toHaveAttribute('data-efs-theme', /^t\d+$/);
    await expect.poll(card).toBe(solarCard);
    await expect(
      page.getByRole('group', { name: 'Wiki', exact: true }).getByRole('switch', {
        name: 'Plain view',
      }),
    ).toBeVisible();
    await settled(page);
    chain.step('/humanode/themes/ below wears Solarpunk too (nearest first)');
  } finally {
    await chain.finish();
  }
});

// A vote in flight survives a reload and is seen by every tab (iteration plan 2026-12-13; poll.ts,
// vote-claim.ts, docs/design/writes.md "A vote in flight"): before the wallet is asked, the page
// notes the vote in this browser (`efs-vote-claim`). A second click after a reload or in another
// tab finds it and asks the wallet nothing; the note goes when the wallet says nothing was sent,
// when the vote is read back as counted, or when the person deliberately clears it.

/** Every vote the page asked the wallet to send (all pages, refused ones too). */
const sends = (chain: { readonly walletCalls: readonly string[] }) =>
  chain.walletCalls.filter((m) => m === 'eth_sendTransaction');

const CLAIMED = 'A vote from this browser may still be waiting in your wallet.';

/** `page` on /humanode/ at 1280 px, the look poll selected from the Governance View. */
async function openLookPoll(page: Page, chain: Awaited<ReturnType<typeof testChain>>) {
  await chain.attach(page);
  await serveConfig(page, CONFIG);
  await serveDeployment(page, chain.deployment);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto('./#/humanode/');
  await booted(page);
  await press(page.locator('efs-files-data-views wa-radio[data-view="governance"]'));
  const pollRow = page
    .locator('efs-files-listing .efs-entry')
    .filter({ has: page.locator('.efs-poll-row-file', { hasText: 'view.poll.json' }) });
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

const lookPoll = (page: Page) =>
  selectedPoll(page).filter({ hasText: 'Which theme should the Humanode library use?' });
const choice = (page: Page, index: number) =>
  lookPoll(page).locator(`.efs-poll-choice[data-index="${index}"]`);

/**
 * A page loaded with the connection restored (a reload, or another tab of the same browser): the
 * poll drawn, connected, and every read done. A press while a read is still landing presses a
 * choice about to be drawn again.
 */
async function restored(page: Page, chain: Awaited<ReturnType<typeof testChain>>) {
  await booted(page);
  await expect(page.locator('efs-wallet wa-button.efs-wallet-button')).toHaveAttribute(
    'data-status',
    'CONNECTED',
  );
  await expect(lookPoll(page).locator('wa-button.efs-poll-vote').first()).toBeVisible();
  await expect(lookPoll(page)).not.toHaveAttribute('aria-busy', 'true');
  await chain.idle(500);
  await settled(page);
}

/**
 * The person clicks Vote again (the first Vote or Change button), and Send if a review opens:
 * whatever the page offers. Then every Vote button must be disabled and no review open.
 */
async function voteAgain(page: Page, chain: Awaited<ReturnType<typeof testChain>>) {
  const vote = lookPoll(page).locator('wa-button.efs-poll-vote').first();
  const review = page.locator('wa-dialog.efs-poll-review');
  if ((await vote.getAttribute('disabled')) === null) {
    // Offered: the person votes, and sends what the review offers.
    await press(vote);
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(review).toHaveCount(0);
    await chain.idle(500);
    return;
  }
  // Clicked even so (a disabled wa-button swallows a click; `force` makes one anyway).
  await vote.click({ force: true }); // press-raw: a click on a disabled Vote, on purpose
  await chain.idle(500);
  await expect(review).toHaveCount(0);
}

/** Every Vote button disabled, and no review open. */
async function noVote(page: Page): Promise<void> {
  await expect(lookPoll(page).locator('wa-button.efs-poll-vote:not([disabled])')).toHaveCount(0);
  await expect(page.locator('wa-dialog.efs-poll-review')).toHaveCount(0);
}

test('a reload during a vote keeps it in flight: after reconnecting, and in a second tab, Vote asks the wallet nothing; once read back, a change of vote works', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE_RELOAD), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_RELOAD,
    'The humanode demo seed; anvil #6, let into the TEST gate, votes Solarpunk and the wallet request stays open; the page is reloaded and a second tab opened: neither asks the wallet again. The held request is answered; Check again reads the vote back; then a change to Humanode is sent.',
  );
  let release = () => {};
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);
    const review = page.locator('wa-dialog.efs-poll-review');
    chain.step('The look poll selected; connected as anvil #6');

    // Send, and the wallet request stays open (the person hasn't answered it yet).
    const held = chain.holdNextSend();
    release = () => held.release();
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await held.reached;
    await expect(lookPoll(page).locator('wa-button.efs-poll-vote:not([disabled])')).toHaveCount(0);
    expect(sends(chain)).toHaveLength(1);
    chain.step('Vote Solarpunk, Send: the wallet request stays open; voting is locked');

    // Reloaded with the request still open: reconnected silently, the poll read again, and the
    // vote still in flight.
    const hash = new URL(page.url()).hash;
    await page.reload();
    expect(new URL(page.url()).hash).toBe(hash);
    await restored(page, chain);
    await voteAgain(page, chain);
    expect(sends(chain)).toHaveLength(1);
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toContainText(CLAIMED);
    // What this browser asked for, apart from what the chain shows now.
    await expect(lookPoll(page).locator('.efs-poll-claim-asked')).toContainText(
      'This browser asked your wallet to vote for',
    );
    await expect(lookPoll(page).locator('.efs-poll-claim-asked')).toContainText('Solarpunk');
    await expect(lookPoll(page).locator('.efs-poll-claim-chain')).toContainText(
      'What the chain shows now: you have no vote.',
    );
    await noVote(page);
    chain.step('Reloaded: reconnected; the vote is still in flight and Vote asks nothing');

    // The deliberate recovery says what being wrong costs, and Cancel keeps the vote in flight.
    await press(lookPoll(page).locator('wa-button.efs-poll-recover'));
    const recover = page.locator('wa-dialog.efs-poll-recover-dialog');
    await expect(recover).toHaveAttribute('open', '');
    await expect(recover).toContainText('second fee');
    await expect(recover).toContainText('Humanode mainnet');
    await press(recover.locator('wa-button.efs-poll-recover-cancel'));
    await expect(recover).toHaveCount(0);
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toContainText(CLAIMED);
    await noVote(page);
    expect(sends(chain)).toHaveLength(1);
    chain.step('The recovery warns of a second fee; cancelled: still in flight');

    // A second tab of the same browser: the same.
    const second = await page.context().newPage();
    try {
      await chain.attach(second);
      await serveConfig(second, CONFIG);
      await serveDeployment(second, chain.deployment);
      await second.setViewportSize({ width: 1280, height: 900 });
      await second.goto(`./${hash}`);
      await restored(second, chain);
      await voteAgain(second, chain);
      expect(sends(chain)).toHaveLength(1);
      await expect(lookPoll(second).locator('.efs-poll-claimed')).toContainText(CLAIMED);
      await noVote(second);
    } finally {
      await second.close();
    }
    expect(sends(chain)).toHaveLength(1);
    chain.step('A second tab: the vote is in flight there too; still one wallet request');

    // The person answers the first request at last: it is sent and mined. Check again reads it
    // back as counted, and the note goes.
    release();
    await expect.poll(() => chain.broadcasts.length).toBe(1);
    await press(lookPoll(page).locator('wa-button.efs-poll-check'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      'The tally now shows your change.',
    );
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toHaveCount(0);
    await expect(choice(page, 2).locator('.efs-poll-yours')).toBeVisible();
    await settled(page);
    chain.step('The held request answered; Check again: Solarpunk is read back as counted');

    // A later change of vote is the person's own: offered, and sent once.
    await press(choice(page, 1).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      'Your vote is counted.',
    );
    await expect(choice(page, 1).locator('.efs-poll-yours')).toBeVisible();
    expect(sends(chain)).toHaveLength(2);
    await settled(page);
    chain.step('Changed to Humanode: one more wallet request, counted');
  } finally {
    release();
    await chain.finish();
  }
});

test('a lost wallet reply whose vote is not mined yet stays in flight across a reload: unresolved, no second prompt; mined, Check again reads it back', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE_LOST_UNMINED), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_LOST_UNMINED,
    'The humanode demo seed; mining paused; anvil #6 votes Solarpunk and the wallet broadcasts it, but its reply is lost and it is not mined; reloaded, the vote is still in flight (what was asked, what the chain shows now) and Vote asks nothing; mined, Check again reads it back.',
  );
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);
    const review = page.locator('wa-dialog.efs-poll-review');

    // The transaction reaches the chain's pool, but no block is made, and the reply is lost.
    await chain.control?.automine(false);
    chain.dropNextSendResponse();
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      "We don't know yet whether your vote was sent.",
    );
    expect(sends(chain)).toHaveLength(1);
    await settled(page);
    chain.step('Mining paused; Vote Solarpunk, Send: in the pool, reply lost, not mined');

    // Reloaded: nothing on the chain yet, so the claim stays: unresolved, and Vote asks nothing.
    await page.reload();
    await restored(page, chain);
    await voteAgain(page, chain);
    expect(sends(chain)).toHaveLength(1);
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toContainText(CLAIMED);
    await expect(lookPoll(page).locator('.efs-poll-claim-asked')).toContainText('Solarpunk');
    await expect(lookPoll(page).locator('.efs-poll-claim-chain')).toContainText(
      'What the chain shows now: you have no vote.',
    );
    await expect(lookPoll(page).locator('wa-button.efs-poll-recover')).toBeVisible();
    await noVote(page);
    chain.step('Reloaded: not mined, so still in flight; Vote asks the wallet nothing');

    // Mined at last: Check again reads it back past the claim's block, and the claim goes.
    await chain.control?.mine(1);
    await chain.control?.automine(true);
    await press(lookPoll(page).locator('wa-button.efs-poll-check'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      'The tally now shows your change.',
    );
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toHaveCount(0);
    await expect(choice(page, 2).locator('.efs-poll-yours')).toBeVisible();
    expect(sends(chain)).toHaveLength(1);
    await settled(page);
    chain.step('Mined; Check again: Solarpunk read back; the claim goes; one request');
  } finally {
    await chain.control?.automine(true);
    await chain.finish();
  }
});

test('a lost wallet reply: after a reload the vote is read back from a read newer than the claim, not the reply; then a change is offered and sent once', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE_LOST), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_LOST,
    'The humanode demo seed; anvil #6 votes Solarpunk and the wallet broadcasts it, but its reply is lost; reloaded, the claim is read back by a read past its block (no hash, no reply needed); a change to Humanode is then offered and sent once.',
  );
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);
    const review = page.locator('wa-dialog.efs-poll-review');

    chain.dropNextSendResponse();
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      "We don't know yet whether your vote was sent.",
    );
    await expect(lookPoll(page).locator('wa-button.efs-poll-vote:not([disabled])')).toHaveCount(0);
    expect(sends(chain)).toHaveLength(1);
    await settled(page);
    chain.step('Vote Solarpunk, Send: broadcast, but the wallet reply is lost; voting is locked');

    // Reloaded: the in-memory lock is gone, but the claim is not. The chain, read past the claim's
    // block, shows the account's vote is now Solarpunk: that read, not the lost reply, clears it.
    await page.reload();
    await restored(page, chain);
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      'The tally now shows your change.',
    );
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toHaveCount(0);
    await expect(choice(page, 2).locator('.efs-poll-yours')).toBeVisible();
    expect(sends(chain)).toHaveLength(1);
    await settled(page);
    chain.step('Reloaded: Solarpunk read back past the claim; the claim goes; still one request');

    // A later change is the person's own: offered, and sent once.
    await press(choice(page, 1).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      'Your vote is counted.',
    );
    expect(sends(chain)).toHaveLength(2);
    await settled(page);
    chain.step('Changed to Humanode: one more wallet request, counted');
  } finally {
    await chain.finish();
  }
});

test('a vote the wallet refuses is not in flight: Vote is offered again at once, and sent', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE_REJECT), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_REJECT,
    'The humanode demo seed; anvil #6 votes Solarpunk and the wallet refuses it; Vote is offered again and the second try is sent and counted.',
  );
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);
    const review = page.locator('wa-dialog.efs-poll-review');

    chain.refuseSend(1);
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      'Not sent. Nothing was paid.',
    );
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.getItem('efs-vote-claim'))).toBeNull();
    chain.step('Vote Solarpunk, Send: the wallet refuses; nothing is in flight');

    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      'Your vote is counted.',
    );
    expect(sends(chain)).toHaveLength(2);
    expect(chain.broadcasts).toHaveLength(1);
    await settled(page);
    chain.step('Vote Solarpunk again: sent and counted (two requests, one broadcast)');
  } finally {
    await chain.finish();
  }
});

test('two tabs: a vote sent in one locks the other at once; its own review, sent, asks the wallet nothing', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE_TWO_TABS), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_TWO_TABS,
    'The humanode demo seed; two tabs on the look poll as anvil #6; the second opens a review for Solarpunk; the first sends Solarpunk and its wallet request stays open; the second presses Send: nothing is asked. The request is then answered.',
  );
  let release = () => {};
  const second = await page.context().newPage();
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);
    const hash = new URL(page.url()).hash;
    await chain.attach(second);
    await serveConfig(second, CONFIG);
    await serveDeployment(second, chain.deployment);
    await second.setViewportSize({ width: 1280, height: 900 });
    await second.goto(`./${hash}`);
    await restored(second, chain);
    chain.step('Two tabs on the look poll, both connected as anvil #6');

    // The second tab's review is open when the first sends.
    const secondReview = second.locator('wa-dialog.efs-poll-review');
    await press(choice(second, 2).locator('wa-button.efs-poll-vote'));
    await expect(secondReview).toHaveAttribute('open', '');

    const held = chain.holdNextSend();
    release = () => held.release();
    const review = page.locator('wa-dialog.efs-poll-review');
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await held.reached;
    chain.step('The second tab reviews Solarpunk; the first sends it, its wallet request open');

    await press(secondReview.locator('wa-button.efs-poll-send'));
    await expect(secondReview).toHaveCount(0);
    await chain.idle(500);
    expect(sends(chain)).toHaveLength(1);
    await expect(lookPoll(second).locator('.efs-poll-outcome')).toContainText(CLAIMED);
    await expect(lookPoll(second).locator('wa-button.efs-poll-vote:not([disabled])')).toHaveCount(
      0,
    );
    expect(sends(chain)).toHaveLength(1);
    chain.step('The second tab presses Send: nothing asked; it says a vote may be waiting');

    release();
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      'Your vote is counted.',
    );
    expect(sends(chain)).toHaveLength(1);
    await lookSettled(page, /Solarpunk/);
    await chain.idle(500);
    chain.step('The first request answered: counted; one wallet request in all');

    // Its claim goes, and the second tab follows at once, with no reload: read again, unlocked.
    await expect.poll(async () => storedClaims(second)).toEqual({});
    await expect(lookPoll(second).locator('.efs-poll-claimed')).toHaveCount(0);
    await expect(choice(second, 2).locator('.efs-poll-yours')).toBeVisible();
    await expect(
      lookPoll(second).locator('wa-button.efs-poll-vote:not([disabled])'),
    ).not.toHaveCount(0);
    await lookSettled(second, /Solarpunk/);
    await chain.idle(500);
    expect(sends(chain)).toHaveLength(1);
    chain.step('The claim goes: the second tab reads again and offers Vote, with no reload');
  } finally {
    release();
    await second.close();
    await chain.finish();
  }
});

/** This browser's stored vote claims (efs-vote-claim), as the page sees them. */
/**
 * After "Allow another vote" is confirmed: the dialog closes before the clear is written (it runs
 * after, under the claim's Web Lock: poll.ts #recover), so a test waits for what the person sees
 * once it has landed, the claim line gone and Vote offered, before it reads storage.
 */
async function recoveredIn(page: Page): Promise<void> {
  await expect(lookPoll(page).locator('.efs-poll-claimed')).toHaveCount(0);
  await expect(lookPoll(page).locator('wa-button.efs-poll-vote:not([disabled])')).not.toHaveCount(
    0,
  );
}

async function storedClaims(page: Page): Promise<Record<string, { id: string; status: string }>> {
  return page.evaluate(() => JSON.parse(localStorage.getItem('efs-vote-claim') ?? '{}'));
}

test("Allow another vote: confirmed, Vote is offered and sent once more; the first attempt's late answer leaves the new claim alone", async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE_RECOVER), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_RECOVER,
    "The humanode demo seed; tab one sends Solarpunk as anvil #6 and its wallet request stays open; tab two allows another vote after the warning and sends Humanode, its request held too; the first request is then answered (a hash): the second tab's claim stands; the second is answered and counted.",
  );
  let releaseFirst = () => {};
  let releaseSecond = () => {};
  const second = await page.context().newPage();
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);
    const hash = new URL(page.url()).hash;

    // Tab one sends Solarpunk; its wallet request stays open.
    const first = chain.holdNextSend();
    releaseFirst = () => first.release();
    const review = page.locator('wa-dialog.efs-poll-review');
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await first.reached;
    const [firstKey, firstClaim] = Object.entries(await storedClaims(page))[0] ?? [];
    expect(firstClaim?.status).toBe('asked');
    chain.step('Tab one sends Solarpunk: its wallet request open, its claim stored');

    // Tab two: the vote is in flight there; the person allows another vote after the warning.
    await chain.attach(second);
    await serveConfig(second, CONFIG);
    await serveDeployment(second, chain.deployment);
    await second.setViewportSize({ width: 1280, height: 900 });
    await second.goto(`./${hash}`);
    await restored(second, chain);
    await expect(lookPoll(second).locator('.efs-poll-claimed')).toContainText(CLAIMED);
    await press(lookPoll(second).locator('wa-button.efs-poll-recover'));
    const recover = second.locator('wa-dialog.efs-poll-recover-dialog');
    await expect(recover).toHaveAttribute('open', '');
    await expect(recover).toContainText('second fee');
    await press(recover.locator('wa-button.efs-poll-recover-confirm'));
    await expect(recover).toHaveCount(0);
    // The dialog goes first; the clear runs after it, under the claim lock (poll.ts #recover). What
    // the person sees once it has landed (the claim line gone, Vote offered) comes before storage.
    await recoveredIn(second);
    expect(await storedClaims(second)).toEqual({});
    chain.step('Tab two: Allow another vote, after the warning: the claim it saw goes');

    // Vote is offered again in tab two, and sent: a second wallet request, held too.
    const secondHold = chain.holdNextSend();
    releaseSecond = () => secondHold.release();
    const secondReview = second.locator('wa-dialog.efs-poll-review');
    await press(choice(second, 1).locator('wa-button.efs-poll-vote'));
    await expect(secondReview).toHaveAttribute('open', '');
    await press(secondReview.locator('wa-button.efs-poll-send'));
    await secondHold.reached;
    expect(sends(chain)).toHaveLength(2);
    const newer = (await storedClaims(second))[firstKey as string];
    expect(newer?.status).toBe('asked');
    expect(newer?.id).not.toBe(firstClaim?.id);
    chain.step('Tab two votes Humanode: a second wallet request, a new claim');

    // The first request is answered at last (a hash, then mined): tab two's claim is untouched.
    releaseFirst();
    await expect.poll(() => chain.broadcasts.length).toBe(1);
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      /Your vote is counted|The tally now shows your change|may still be waiting/,
    );
    await lookSettled(page, /Solarpunk/);
    await chain.idle(500);
    expect((await storedClaims(second))[firstKey as string]).toEqual(newer);
    chain.step("The first request answered late: tab two's claim stands as it was");

    // The second request answered: counted, and its claim goes.
    releaseSecond();
    await expect(lookPoll(second).locator('.efs-poll-outcome')).toContainText(
      'Your vote is counted.',
    );
    await expect(choice(second, 1).locator('.efs-poll-yours')).toBeVisible();
    await expect.poll(async () => storedClaims(second)).toEqual({});
    expect(sends(chain)).toHaveLength(2);
    // Humanode leads again: both tabs read its theme, and that ends before the test does.
    await lookSettled(second, /Humanode/);
    await lookSettled(page, /Humanode/);
    await chain.idle(500);
    chain.step('The second request answered: Humanode counted; two wallet requests in all');
  } finally {
    releaseFirst();
    releaseSecond();
    await second.close();
    await chain.finish();
  }
});

/** Two tabs on the look poll as anvil #6: `page` (opened and connected) and a second one. */
async function secondTab(page: Page, chain: Awaited<ReturnType<typeof testChain>>) {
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

test('two tabs pressing Send at once, before either wallet request is open: one request only', async ({
  page,
}) => {
  test.skip(
    CHAIN_MODE === 'replay' && !recorded(VOTE_TWO_TABS_EARLY),
    'not recorded yet: live only',
  );
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_TWO_TABS_EARLY,
    'The humanode demo seed; two tabs on the look poll as anvil #6, each with its review of Solarpunk open; both press Send in the same moment, before either wallet request is open: one wallet request, and the other tab says a vote may be waiting.',
  );
  let release = () => {};
  let second: Page | undefined;
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);
    const other = await secondTab(page, chain);
    second = other;
    const reviewOne = page.locator('wa-dialog.efs-poll-review');
    const reviewTwo = other.locator('wa-dialog.efs-poll-review');
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(reviewOne).toHaveAttribute('open', '');
    await press(choice(other, 2).locator('wa-button.efs-poll-vote'));
    await expect(reviewTwo).toHaveAttribute('open', '');
    chain.step('Both tabs review Solarpunk');

    // Both Send presses go in before either tab has reached the wallet.
    const held = chain.holdNextSend();
    release = () => held.release();
    await Promise.all([
      press(reviewOne.locator('wa-button.efs-poll-send')),
      press(reviewTwo.locator('wa-button.efs-poll-send')),
    ]);
    await held.reached;
    // The tab that lost the claim says so once its own checks end: its fresh read, then the take
    // under the lock. That read can still be running when the winner reaches the wallet, so this
    // waits for the losing tab's line (and both reviews closed), not for a fixed time.
    const claimedTabs = async () =>
      (
        await Promise.all(
          [page, other].map((p) => lookPoll(p).locator('.efs-poll-claimed').count()),
        )
      ).filter((n) => n > 0).length;
    await expect.poll(claimedTabs).toBe(1);
    await expect(reviewOne).toHaveCount(0);
    await expect(reviewTwo).toHaveCount(0);
    await chain.idle(1000);
    expect(sends(chain)).toHaveLength(1);
    expect(await claimedTabs()).toBe(1);
    chain.step(
      'Both press Send at once: one wallet request; the other tab says a vote may be waiting',
    );

    release();
    await expect.poll(() => chain.broadcasts.length).toBe(1);
    // Counted, Solarpunk leads: each tab reads it back and wears its look before the test ends.
    for (const p of [page, other]) {
      await expect(choice(p, 2).locator('.efs-poll-yours')).toBeVisible();
      await expect(lookPoll(p).locator('.efs-poll-claimed')).toHaveCount(0);
      await lookSettled(p, /Solarpunk/);
    }
    await chain.idle(1000);
    expect(sends(chain)).toHaveLength(1);
    chain.step('The request answered: one wallet request in all');
  } finally {
    release();
    await second?.close();
    await chain.finish();
  }
});

test('a recovery open on one attempt closes, clearing nothing, when another tab resolves it and claims a newer one', async ({
  page,
}) => {
  test.skip(
    CHAIN_MODE === 'replay' && !recorded(VOTE_RECOVER_STALE),
    'not recorded yet: live only',
  );
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_RECOVER_STALE,
    "The humanode demo seed; mining paused; tab A votes Solarpunk, its reply lost (X); tab A opens the recovery on X; tab B sees X mined and read back, then votes Humanode, its wallet request held (Y): tab A's recovery closes, nothing is cleared, Y stands with its request outstanding.",
  );
  let release = () => {};
  let second: Page | undefined;
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);

    // X: tab A's vote, in the pool, its reply lost, not mined.
    await chain.control?.automine(false);
    chain.dropNextSendResponse();
    const reviewA = page.locator('wa-dialog.efs-poll-review');
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(reviewA).toHaveAttribute('open', '');
    await press(reviewA.locator('wa-button.efs-poll-send'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      "We don't know yet whether your vote was sent.",
    );
    const [key, x] = Object.entries(await storedClaims(page))[0] ?? [];
    expect(x?.status).toBe('asked');
    chain.step('Tab A votes Solarpunk: in the pool, the reply lost (X)');

    const other = await secondTab(page, chain);
    second = other;
    await expect(lookPoll(other).locator('.efs-poll-claimed')).toContainText(CLAIMED);

    // Tab A opens the recovery on X: the dialog says which vote it is about.
    await press(lookPoll(page).locator('wa-button.efs-poll-recover'));
    const recover = page.locator('wa-dialog.efs-poll-recover-dialog');
    await expect(recover).toHaveAttribute('open', '');
    await expect(recover.locator('.efs-poll-recover-asked')).toContainText('Solarpunk');
    await expect(recover.locator('.efs-poll-recover-nohash')).toBeVisible();
    chain.step('Tab A opens the recovery: it names X (Solarpunk, no transaction known)');

    // Tab B: X is mined and read back; then B votes Humanode, its wallet request held (Y).
    await chain.control?.mine(1);
    await chain.control?.automine(true);
    await press(lookPoll(other).locator('wa-button.efs-poll-check'));
    await expect(lookPoll(other).locator('.efs-poll-claimed')).toHaveCount(0);
    // X counted makes Solarpunk lead: tab B's theme read ends before B acts again.
    await lookSettled(other, /Solarpunk/);
    await chain.idle(500);
    const held = chain.holdNextSend();
    release = () => held.release();
    const reviewB = other.locator('wa-dialog.efs-poll-review');
    await press(choice(other, 1).locator('wa-button.efs-poll-vote'));
    await expect(reviewB).toHaveAttribute('open', '');
    await press(reviewB.locator('wa-button.efs-poll-send'));
    await held.reached;
    const y = (await storedClaims(other))[key as string];
    expect(y?.status).toBe('asked');
    expect(y?.id).not.toBe(x?.id);
    chain.step('Tab B: X read back; B votes Humanode, its request held (Y)');

    // Tab A's recovery was on X: it closes by itself, and nothing is cleared. Y stands.
    await expect(recover).toHaveCount(0);
    await chain.idle(500);
    expect((await storedClaims(page))[key as string]).toEqual(y);
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toContainText(CLAIMED);
    await expect(lookPoll(page).locator('.efs-poll-claim-asked')).toContainText('Humanode');
    // Two requests: X (broadcast, its answer lost: never counted as answered) and Y, still held.
    expect(sends(chain)).toHaveLength(2);
    expect(chain.broadcasts).toHaveLength(0);
    chain.step("Tab A's recovery closes, clearing nothing: Y stands, its request outstanding");

    release();
    await expect(lookPoll(other).locator('.efs-poll-outcome')).toContainText(
      'Your vote is counted.',
    );
    await expect.poll(async () => storedClaims(other)).toEqual({});
    // Humanode leads again: both tabs read its theme, and that ends before the test does.
    await lookSettled(other, /Humanode/);
    await lookSettled(page, /Humanode/);
    await chain.idle(500);
    expect(sends(chain)).toHaveLength(2);
    chain.step('Y answered: counted; its claim goes');
  } finally {
    release();
    await chain.control?.automine(true);
    await second?.close();
    await chain.finish();
  }
});

test("a tab still holding its own old attempt X, with another tab's Y stored: no recovery there; Y is shown beside X's line, with Check again, and nothing is cleared", async ({
  page,
}) => {
  test.skip(
    CHAIN_MODE === 'replay' && !recorded(VOTE_RECOVER_STORED),
    'not recorded yet: live only',
  );
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_RECOVER_STORED,
    "The humanode demo seed; mining paused; tab A votes Solarpunk, its reply lost (X, kept in A's memory); tab B allows another vote on X, X is mined, B reloads, reads it back and votes Humanode, its wallet request held (Y, stored); A, still holding X, offers no recovery: it shows Y (Humanode) beside its own line, with Check again; nothing is cleared and no Vote is offered; Y is then answered and counted in B.",
  );
  let release = () => {};
  let second: Page | undefined;
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);

    // X: tab A's vote, in the pool, its reply lost: A keeps it in memory, and it is stored.
    await chain.control?.automine(false);
    chain.dropNextSendResponse();
    const reviewA = page.locator('wa-dialog.efs-poll-review');
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(reviewA).toHaveAttribute('open', '');
    await press(reviewA.locator('wa-button.efs-poll-send'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      "We don't know yet whether your vote was sent.",
    );
    const [key, x] = Object.entries(await storedClaims(page))[0] ?? [];
    expect(x?.status).toBe('asked');
    await settled(page);
    chain.step('Tab A votes Solarpunk: in the pool, the reply lost (X)');

    // Tab B allows another vote on X (stored X goes; A's memory keeps it), X is mined, and B,
    // having read it back, votes Humanode: its request held (Y, stored).
    const other = await secondTab(page, chain);
    second = other;
    await press(lookPoll(other).locator('wa-button.efs-poll-recover'));
    const recoverB = other.locator('wa-dialog.efs-poll-recover-dialog');
    await expect(recoverB).toHaveAttribute('open', '');
    await expect(recoverB.locator('.efs-poll-recover-asked')).toContainText('Solarpunk');
    await press(recoverB.locator('wa-button.efs-poll-recover-confirm'));
    await expect(recoverB).toHaveCount(0);
    await recoveredIn(other);
    expect(await storedClaims(other)).toEqual({});
    await settled(other);
    await chain.idle(500);
    // X mined; B (unlocked, so no Check again there) is reloaded to read it back.
    await chain.control?.mine(1);
    await chain.control?.automine(true);
    await other.reload();
    await restored(other, chain);
    await expect(choice(other, 2).locator('.efs-poll-yours')).toBeVisible();
    await lookSettled(other, /Solarpunk/);
    await chain.idle(500);
    const held = chain.holdNextSend();
    release = () => held.release();
    const reviewB = other.locator('wa-dialog.efs-poll-review');
    await press(choice(other, 1).locator('wa-button.efs-poll-vote'));
    await expect(reviewB).toHaveAttribute('open', '');
    await press(reviewB.locator('wa-button.efs-poll-send'));
    await held.reached;
    const y = (await storedClaims(other))[key as string];
    expect(y?.status).toBe('asked');
    expect(y?.id).not.toBe(x?.id);
    chain.step(
      'Tab B: allows another vote on X; X mined and read back; B votes Humanode, held (Y)',
    );

    // Tab A holds X in memory, and Y is stored: A shows the stored Y beside its own line, with
    // Check again, and offers no recovery (it would promise a vote A will not offer).
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toContainText(CLAIMED);
    await expect(lookPoll(page).locator('.efs-poll-claim-asked')).toContainText('Humanode');
    await expect(lookPoll(page).locator('wa-button.efs-poll-check')).toBeVisible();
    await expect(lookPoll(page).locator('wa-button.efs-poll-recover')).toHaveCount(0);
    await expect(page.locator('wa-dialog.efs-poll-recover-dialog')).toHaveCount(0);
    expect((await storedClaims(page))[key as string]).toEqual(y);
    await noVote(page);
    expect(sends(chain)).toHaveLength(2);
    await settled(page);
    chain.step('Tab A, still holding X: Y shown with Check again; no recovery; nothing cleared');

    // Y answered: counted in B, whose own read-back clears Y.
    release();
    await expect(lookPoll(other).locator('.efs-poll-outcome')).toContainText(
      'Your vote is counted.',
    );
    await expect(choice(other, 1).locator('.efs-poll-yours')).toBeVisible();
    await expect.poll(async () => storedClaims(other)).toEqual({});
    await lookSettled(other, /Humanode/);
    await settled(page);
    await chain.idle(500);
    expect(sends(chain)).toHaveLength(2);
    chain.step('Y answered: Humanode counted in B; its claim goes; two wallet requests in all');
  } finally {
    release();
    await chain.control?.automine(true);
    await second?.close();
    await chain.finish();
  }
});

test("a reload between the wallet's hash and the receipt keeps the lock and the hash: shown, and Vote asks nothing", async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE_HASH_RELOAD), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_HASH_RELOAD,
    'The humanode demo seed; mining paused; anvil #6 votes Solarpunk and the wallet answers its hash, which the claim keeps at once (onSubmitted), while the page still waits for the receipt; reloaded then, the claim shows the hash and Vote asks nothing; mined, Check again reads it back.',
  );
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);

    await chain.control?.automine(false);
    const review = page.locator('wa-dialog.efs-poll-review');
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await expect.poll(() => chain.broadcasts.length).toBe(1);
    const tx = chain.broadcasts[0] as string;
    // The claim has the hash while the send still waits for its receipt (nothing is mined): the
    // SDK's onSubmitted wrote it, not the send's end.
    await expect
      .poll(async () => Object.values(await storedClaims(page))[0])
      .toMatchObject({ status: 'sent', hash: tx.toLowerCase() });
    chain.step(
      'Mining paused; Vote Solarpunk, Send: the wallet answers its hash; the claim keeps it',
    );

    // Reloaded while the receipt wait is still on.
    await page.reload();
    await restored(page, chain);
    await voteAgain(page, chain);
    expect(sends(chain)).toHaveLength(1);
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toContainText(CLAIMED);
    await expect(lookPoll(page).locator('.efs-poll-claimed-tx')).toBeVisible();
    await noVote(page);
    chain.step('Reloaded: the claim shows the hash; Vote asks the wallet nothing');

    await chain.control?.mine(1);
    await chain.control?.automine(true);
    await press(lookPoll(page).locator('wa-button.efs-poll-check'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      'The tally now shows your change.',
    );
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toHaveCount(0);
    await expect(choice(page, 2).locator('.efs-poll-yours')).toBeVisible();
    // Solarpunk now leads, so the Wiki reads its theme: that read ends before the test does.
    await lookSettled(page, /Solarpunk/);
    await chain.idle(500);
    expect(sends(chain)).toHaveLength(1);
    chain.step('Mined; Check again: read back; the claim goes; one request');
  } finally {
    await chain.control?.automine(true);
    await chain.finish();
  }
});

test("a recovery open on an attempt with no hash closes, clearing nothing, when that attempt's hash arrives from the wallet", async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE_HASH_ARRIVES), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_HASH_ARRIVES,
    "The humanode demo seed; mining paused; tab A sends Solarpunk, its wallet request held (X, asked, no hash); tab B opens the recovery on X (no transaction yet); A's wallet answers: the hash is written to X at once; B's recovery closes, nothing is cleared, and B shows the hash; mined, A's vote is counted and both tabs read it back.",
  );
  let release = () => {};
  let second: Page | undefined;
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);

    // X: tab A's vote, its wallet request held; mining paused so the hash can't be a receipt.
    await chain.control?.automine(false);
    const held = chain.holdNextSend();
    release = () => held.release();
    const reviewA = page.locator('wa-dialog.efs-poll-review');
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(reviewA).toHaveAttribute('open', '');
    await press(reviewA.locator('wa-button.efs-poll-send'));
    await held.reached;
    const [key, x] = Object.entries(await storedClaims(page))[0] ?? [];
    expect(x).toMatchObject({ status: 'asked' });
    expect(x).not.toHaveProperty('hash');
    chain.step('Tab A sends Solarpunk: its wallet request held (X, asked, no hash)');

    // Tab B opens the recovery on X as it is: no transaction yet.
    const other = await secondTab(page, chain);
    second = other;
    await press(lookPoll(other).locator('wa-button.efs-poll-recover'));
    const recover = other.locator('wa-dialog.efs-poll-recover-dialog');
    await expect(recover).toHaveAttribute('open', '');
    await expect(recover.locator('.efs-poll-recover-nohash')).toBeVisible();
    chain.step('Tab B opens the recovery on X: it says no transaction yet');

    // A's wallet answers: the hash goes onto X at once (not mined). B's recovery was on X without
    // it: it closes by itself, clearing nothing, and B now shows the hash.
    release();
    await expect.poll(() => chain.broadcasts.length).toBe(1);
    const tx = (chain.broadcasts[0] as string).toLowerCase();
    await expect
      .poll(async () => (await storedClaims(other))[key as string])
      .toMatchObject({ id: x?.id, status: 'sent', hash: tx });
    await expect(recover).toHaveCount(0);
    await expect(lookPoll(other).locator('.efs-poll-claimed-tx')).toBeVisible();
    await expect(lookPoll(other).locator('.efs-poll-claimed')).toContainText(CLAIMED);
    await noVote(other);
    expect(sends(chain)).toHaveLength(1);
    await settled(other);
    chain.step(
      "A's wallet answers: X has its hash; B's recovery closes, nothing cleared; B shows it",
    );

    // Mined: A's vote is counted, its claim goes, and both tabs read it back.
    await chain.control?.mine(1);
    await chain.control?.automine(true);
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      'Your vote is counted.',
    );
    await expect.poll(async () => storedClaims(page)).toEqual({});
    for (const p of [page, other]) {
      await expect(choice(p, 2).locator('.efs-poll-yours')).toBeVisible();
      await lookSettled(p, /Solarpunk/);
    }
    await chain.idle(500);
    expect(sends(chain)).toHaveLength(1);
    chain.step('Mined: counted; the claim goes; both tabs read it back; one wallet request');
  } finally {
    release();
    await chain.control?.automine(true);
    await second?.close();
    await chain.finish();
  }
});

test('a tab whose own vote another tab read back and then changed is freed: it reads the change and offers Vote, with no reload', async ({
  page,
}) => {
  test.skip(
    CHAIN_MODE === 'replay' && !recorded(VOTE_MEMORY_FOLLOWS),
    'not recorded yet: live only',
  );
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_MEMORY_FOLLOWS,
    "The humanode demo seed; tab A votes Solarpunk, mined, but its wallet reply is lost (A keeps the attempt, locked); tab B reads it back (the claim goes) and changes the vote to Humanode, counted; tab A, its attempt settled elsewhere, is freed: it reads Humanode as the account's vote and offers Vote, with no reload.",
  );
  let second: Page | undefined;
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);

    // Tab A: Solarpunk, mined, the wallet's reply lost: A keeps its attempt and stays locked.
    chain.dropNextSendResponse();
    const reviewA = page.locator('wa-dialog.efs-poll-review');
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(reviewA).toHaveAttribute('open', '');
    await press(reviewA.locator('wa-button.efs-poll-send'));
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      "We don't know yet whether your vote was sent.",
    );
    await noVote(page);
    await settled(page);
    chain.step('Tab A votes Solarpunk: mined, its reply lost; A stays locked');

    // Tab B reads it back: the claim goes. A, its attempt settled elsewhere, reads again.
    const other = await secondTab(page, chain);
    second = other;
    await expect(choice(other, 2).locator('.efs-poll-yours')).toBeVisible();
    await expect.poll(async () => storedClaims(other)).toEqual({});
    await expect(choice(page, 2).locator('.efs-poll-yours')).toBeVisible();
    for (const p of [page, other]) await lookSettled(p, /Solarpunk/);
    await chain.idle(500);
    chain.step('Tab B reads Solarpunk back: the claim goes; tab A follows');

    // B changes the vote to Humanode: counted. A reads that too, unlocked, with no reload.
    const reviewB = other.locator('wa-dialog.efs-poll-review');
    await press(choice(other, 1).locator('wa-button.efs-poll-vote'));
    await expect(reviewB).toHaveAttribute('open', '');
    await press(reviewB.locator('wa-button.efs-poll-send'));
    await expect(lookPoll(other).locator('.efs-poll-outcome')).toContainText(
      'Your vote is counted.',
    );
    await expect.poll(async () => storedClaims(other)).toEqual({});
    await expect(choice(page, 1).locator('.efs-poll-yours')).toBeVisible();
    await expect(lookPoll(page).locator('.efs-poll-claimed')).toHaveCount(0);
    await expect(lookPoll(page).locator('wa-button.efs-poll-vote:not([disabled])')).not.toHaveCount(
      0,
    );
    for (const p of [page, other]) await lookSettled(p, /Humanode/);
    await chain.idle(500);
    expect(sends(chain)).toHaveLength(2);
    chain.step('Tab B changes to Humanode, counted; tab A reads it and offers Vote, no reload');
  } finally {
    await second?.close();
    await chain.finish();
  }
});

/** /humanode/view.poll.json's bytes as Editor A published them (the look poll's selected entry). */
async function lookPollBytes(chain: Awaited<ReturnType<typeof testChain>>): Promise<Uint8Array> {
  let bytes: Uint8Array | undefined;
  await chain.actAs?.(EDITOR_A_INDEX, async ({ efs, files, account }) => {
    const lens = efs.lens.from([efs.lens.principalOf(account as never)]);
    const found = await files.lookupEntry(
      efs,
      { folder: { kind: 'path', words: ['humanode'] }, name: 'view.poll.json' },
      { lens },
    );
    if (found.status !== 'PRESENT' || found.selected.target?.kind !== 'file')
      throw new Error(`view.poll.json: ${found.status}`);
    const opened = await files.openFile(efs, found.selected.target, { lens });
    if (opened.status !== 'PRESENT') throw new Error(`view.poll.json: ${opened.status}`);
    const read = await files.readBytes(efs, opened.file);
    if (read.grade !== 'VERIFIED' || !read.bytes) throw new Error(`view.poll.json: ${read.grade}`);
    bytes = read.bytes;
  });
  if (!bytes) throw new Error('view.poll.json: not read');
  return bytes;
}

test("a place's setting poll whose name another author takes, with identical bytes, after the review: nothing is sent, and it says review again", async ({
  page,
}) => {
  test.skip(
    CHAIN_MODE === 'replay' && !recorded(VOTE_PLACE_NEW_AUTHOR),
    'not recorded yet: live only',
  );
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_PLACE_NEW_AUTHOR,
    "The humanode demo seed; anvil #6 reviews Solarpunk on the look poll (Editor A's /humanode/view.poll.json); before Send, anvil #6, first in the place's Lens and with no entry there at review, publishes the very same bytes at /humanode/view.poll.json; Send: the place now selects #6's entry, not the reviewed one: no wallet request, and it says to review again.",
  );
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    const bytes = await lookPollBytes(chain);
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);
    const review = page.locator('wa-dialog.efs-poll-review');
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    chain.step("Vote Solarpunk: the review of Editor A's look poll opens");

    // #6 (the reader, first in the place's Lens) names the same bytes at the same name.
    await chain.actAs?.(6, async ({ efs, files, writer, lens, save }) => {
      await save(
        await files.planCreateFile(efs, writer, {
          folder: { kind: 'path', words: ['humanode'] },
          name: 'view.poll.json',
          content: bytes,
          mediaType: 'application/json',
          lens,
        }),
      );
    });
    chain.step('anvil #6 publishes the same bytes at /humanode/view.poll.json');

    await press(review.locator('wa-button.efs-poll-send'));
    await expect(review).toHaveCount(0);
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      "Nothing was sent. The poll that decides this folder's setting is no longer the one you reviewed",
    );
    expect(sends(chain)).toEqual([]);
    await settled(page);
    await chain.idle(500);
    expect(sends(chain)).toEqual([]);
    expect(await storedClaims(page)).toEqual({});
    chain.step("Send: the place selects #6's entry now; nothing sent; review again");
  } finally {
    await chain.finish();
  }
});

test("a place's setting poll whose name is removed after the review, the old file still readable: nothing is sent, and it says review again", async ({
  page,
}) => {
  test.skip(
    CHAIN_MODE === 'replay' && !recorded(VOTE_PLACE_REMOVED),
    'not recorded yet: live only',
  );
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_PLACE_REMOVED,
    "The humanode demo seed; anvil #6 reviews Solarpunk on the look poll (Editor A's /humanode/view.poll.json); before Send, Editor A removes the name (the file stays readable by its link); Send: the place no longer selects it: no wallet request, and it says to review again.",
  );
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.testPollGate();
    chain.step('The humanode library seeded; anvil #6 let into the TEST gate');
    await openLookPoll(page, chain);
    await connect(page);
    await settled(page);
    const review = page.locator('wa-dialog.efs-poll-review');
    await press(choice(page, 2).locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    chain.step("Vote Solarpunk: the review of Editor A's look poll opens");

    await chain.actAs?.(EDITOR_A_INDEX, async ({ efs, files, writer, account, save }) => {
      await save(
        await files.planRemoveEntries(efs, writer, {
          entries: [{ folder: { kind: 'path', words: ['humanode'] }, name: 'view.poll.json' }],
          lens: efs.lens.from([efs.lens.principalOf(account as never)]),
        }),
      );
    });
    chain.step('Editor A removes /humanode/view.poll.json (the file stays readable)');

    await press(review.locator('wa-button.efs-poll-send'));
    await expect(review).toHaveCount(0);
    await expect(lookPoll(page).locator('.efs-poll-outcome')).toContainText(
      "Nothing was sent. The poll that decides this folder's setting is no longer the one you reviewed",
    );
    // The poll file itself still reads: the refusal came from the place, not the file.
    await expect(choice(page, 2)).toBeVisible();
    expect(sends(chain)).toEqual([]);
    await settled(page);
    await chain.idle(500);
    expect(sends(chain)).toEqual([]);
    expect(await storedClaims(page)).toEqual({});
    chain.step('Send: the name is gone from the place; nothing sent; review again');
  } finally {
    await chain.finish();
  }
});
