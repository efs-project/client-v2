// The humanode demo seed's /humanode/ (a README, three polls, files) in its three panes (the Wiki,
// Data and the Selected item), from the PM's hands-on passes (2026-12-11, 2026-12-12):
// - At 390 px every pane is a tab. A guest reloading a file's link (#/humanode/botkiller.md) gets
//   the file as the Selected item in front, wholly inside the tab strip, though the Wiki joins the
//   tabs before it once the listing is read; the Preview's element is never moved for it. A
//   folder's link there still fronts Data.
// - At 1280 px the three panes are side by side. A vote that changes the folder's look, cast on
//   the poll selected from the Governance View, leaves the voter on the poll, the count moved; the
//   Wiki beside it has the new look.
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
const EDITOR_B = '0x90f79bf6eb2c4f870365e785982e1f101e93b906';
const CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({ ...n, lensList: [EDITOR_A, EDITOR_B] })),
};
const FILE_LINK = 'client-humanode-file-link-390';
const VOTE = 'client-humanode-vote-1280';
const VOTE_RELOAD = 'client-humanode-vote-reload';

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

// Known limit (PM 2026-12-13, ruled not to fix now): a vote's lock lives in the page's memory
// (poll.ts PENDING, per chain, poll and account, for the tab), so a reload while the vote's wallet
// request is still open forgets the vote was in flight. With the connection restored on load, Vote
// and its Send are offered again at once: a second vote could be sent while the first still waits
// in the wallet. docs/design/writes.md says so ("check the wallet before voting again"). This case
// documents today's behaviour; when the lock is made to survive a reload it flips.
test('known limit: a reload during a vote forgets it was in flight; reconnected, Vote is offered again', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE_RELOAD), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE_RELOAD,
    'The humanode demo seed; anvil #6, let into the TEST gate, votes Solarpunk and the wallet request stays open; the page is reloaded: reconnected, the poll offers Vote and Send again (known limit). The held request is then answered.',
  );
  let release = () => {};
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
    const poll = () =>
      selectedPoll(page).filter({ hasText: 'Which theme should the Humanode library use?' });
    const solar = () => poll().locator('.efs-poll-choice[data-index="2"]');
    const review = page.locator('wa-dialog.efs-poll-review');
    chain.step('The look poll selected; connected as anvil #6');

    // Send, and the wallet request stays open (the person hasn't answered it yet).
    const held = chain.holdNextSend();
    release = () => held.release();
    await press(solar().locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await held.reached;
    // While this page lives, voting is locked: every Vote button is disabled.
    await expect(poll().locator('wa-button.efs-poll-vote:not([disabled])')).toHaveCount(0);
    await expect(solar().locator('wa-button.efs-poll-vote')).toHaveAttribute('disabled', '');
    chain.step('Vote Solarpunk, Send: the wallet request stays open; voting is locked');

    // Reloaded with the request still open: reconnected silently, the poll read again.
    const hash = new URL(page.url()).hash;
    await page.reload();
    await booted(page);
    expect(new URL(page.url()).hash).toBe(hash);
    await expect(page.locator('efs-wallet wa-button.efs-wallet-button')).toHaveAttribute(
      'data-status',
      'CONNECTED',
    );
    // The reloaded page's reads, done: the poll drawn again and not reading, then the page's RPC
    // quiet (reconnecting reads the poll again for the account, and its Lens puts it first). A
    // press while a read is still landing presses a choice about to be drawn again, and does
    // nothing (settled() alone passes before the poll element exists).
    await expect(solar().locator('wa-button.efs-poll-vote')).toBeVisible();
    await expect(poll()).not.toHaveAttribute('aria-busy', 'true');
    await chain.idle(500);
    await settled(page);
    // TODAY: the lock is gone with the page. Vote is offered again and its review can Send: a
    // second wallet request, while the first is still waiting.
    await expect(solar().locator('wa-button.efs-poll-vote')).not.toHaveAttribute('disabled', '');
    await press(solar().locator('wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await expect(review.locator('wa-button.efs-poll-send')).toHaveJSProperty('disabled', false);
    chain.step('Reloaded: reconnected; Vote and Send are offered again (known limit)');
    // Closed unsent: the poll reads again (poll.ts: a re-read dropped for the review is done once
    // it ends unsent). Its reads finish before the case ends.
    await page.keyboard.press('Escape');
    await expect(review).toHaveCount(0);
    await expect(poll()).not.toHaveAttribute('aria-busy', 'true');
    await chain.idle(500);
  } finally {
    // The person answers the first request at last: it is sent, so nothing is left held.
    release();
    await chain.finish();
  }
});
