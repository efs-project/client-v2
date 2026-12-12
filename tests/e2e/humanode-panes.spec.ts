// The humanode demo seed's /humanode/ (a README, three polls, files) where its panes share tabs,
// from the PM's hands-on pass (2026-12-11):
// - At 390 px every pane is a tab. A guest reloading a file's link (#/humanode/botkiller.md) gets
//   the file's Preview in front, wholly inside the tab strip, though the Wiki and Governance join
//   the tabs before it once the listing is read; the Preview's element is never moved for it. A
//   folder's link there still fronts Files.
// - At 1280 px the Overview, the Wiki and Governance share one pane as tabs. A vote that changes
//   the folder's look leaves the voter on Governance, the count moved; the Wiki, a tab away, has
//   the new look.
//
// Live only until their transcripts are recorded (the lead records them): replay skips a case whose
// transcript doesn't exist yet.

import { existsSync, mkdirSync } from 'node:fs';
import { type Locator, type Page, test } from '@playwright/test';
import { HUMANODE_CONTENT } from '../../tools/dev/humanode.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect, preview } from './edit-support.ts';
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

test('at 390 px a file link fronts its Preview, wholly in the tab strip, as the Wiki and Governance join before it; a folder link fronts Files', async ({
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

    // Every pane a tab; the listing's README and polls bring the Wiki and Governance in before
    // Files and the Preview. The file the link names stays in front, its tab wholly in view.
    const tabs = page.locator('efs-pane-host wa-tab-group.efs-pane-tabs > wa-tab');
    await expect(tabs).toHaveText(['Overview', 'Wiki', 'Governance', 'Files', 'Preview']);
    await settled(page);
    await expect(tab(page, 'Preview')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'Governance')).toHaveAttribute('aria-selected', 'false');
    await expect(preview(page)).toBeVisible();
    await expect(preview(page).locator('.efs-preview-title')).toContainText('botkiller.md');
    await expect.poll(() => inStrip(tab(page, 'Preview'))).toBe(true);
    // Nothing moved the Preview's element (its focus and scroll stay): its tab and panel are its own.
    expect(
      await page.evaluate(() => (window as unknown as { previewMoves: number }).previewMoves),
    ).toBe(0);
    chain.step('390 px, #/humanode/botkiller.md: five tabs, the Preview in front and in view');

    // A folder's link there still opens on its Files.
    await page.evaluate(() => {
      location.hash = '#/humanode/';
    });
    await expect(tabs).toHaveText(['Overview', 'Wiki', 'Governance', 'Files']);
    await expect(tab(page, 'Files')).toHaveAttribute('aria-selected', 'true');
    await expect.poll(() => inStrip(tab(page, 'Files'))).toBe(true);
    await settled(page);
    chain.step('390 px, #/humanode/: Files in front and in view');
  } finally {
    await chain.finish();
  }
});

test('at 1280 px a vote that changes the look leaves the voter on Governance, the count moved; the Wiki has the new look', async ({
  page,
}) => {
  test.skip(CHAIN_MODE === 'replay' && !recorded(VOTE), 'not recorded yet: live only');
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    VOTE,
    'The humanode demo seed (Dawn gradient and Paper tied, Dawn gradient shown); anvil #6, let into the TEST gate, votes Paper at 1280 px from Governance.',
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

    // The Overview, the Wiki and Governance as tabs beside Files: the Wiki in front at first.
    await expect(tab(page, 'Wiki')).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator('.efs-view-caption')).toContainText(/Dawn gradient/);
    await press(tab(page, 'Governance'));
    await expect(tab(page, 'Governance')).toHaveAttribute('aria-selected', 'true');
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
      /Your wallet is on .*Testnet/,
    );
    await page.keyboard.press('Escape');
    await settled(page);
    chain.step('1280 px, /humanode/: Governance chosen; connect as anvil #6');

    const poll = page
      .locator('efs-files-poll')
      .filter({ hasText: 'Which theme should the Humanode library use?' });
    const paper = poll.locator('.efs-poll-choice[data-index="2"]');
    await expect(paper.locator('.efs-poll-count')).toHaveText(/^1 vote, \W*\d+\W*%$/);
    // The seed's tie: one "Leading", and one line naming the choice that applies and why.
    await expect(poll.locator('.efs-poll-leading')).toHaveCount(1);
    await expect(poll.locator('.efs-poll-decided')).toHaveText(
      /^Tied: the first listed applies \(\W*Dawn gradient\W*\)\.$/,
    );
    await shot(page, 'poll-before-vote-1280');
    await press(paper.locator('wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));

    // The vote changed the look (Paper leads); the voter stays on the poll and sees it counted,
    // then what it did: the look is said, never a link (it shows where it applies). The box is
    // those two lines; the transaction is under About.
    const outcome = poll.locator('.efs-poll-outcome');
    await expect(outcome).toContainText('Your vote is counted.');
    await expect(outcome.locator('.efs-poll-effect')).toHaveText(
      /^This folder's look is now \W*Paper\W*\.$/,
    );
    await expect(outcome.locator('.efs-poll-effect a, .efs-poll-effect button')).toHaveCount(0);
    await expect(outcome.locator('.efs-tx')).toHaveCount(0);
    await expect(poll.locator('details.efs-poll-about .efs-poll-tx .efs-tx')).toHaveCount(1);
    await expect(paper.locator('.efs-poll-count')).toHaveText(/^\W*2\W* votes, \W*\d+\W*%$/);
    await expect(paper.locator('.efs-poll-leading')).toHaveText('Leading');
    await expect(poll.locator('.efs-poll-leading')).toHaveCount(1);
    await expect(poll.locator('.efs-poll-decided')).toHaveCount(0);
    // Two marks for Paper, the last one the voter's, ringed.
    await expect(paper.locator('.efs-tally-mark')).toHaveCount(2);
    await expect(paper.locator('.efs-tally-mark').last()).toHaveAttribute('data-mine', '');
    await shot(page, 'poll-after-vote-1280');
    await expect(page.locator('.efs-view-caption')).toContainText(/Paper/);
    await settled(page);
    await expect(tab(page, 'Governance')).toHaveAttribute('aria-selected', 'true');
    await expect(tab(page, 'Wiki')).toHaveAttribute('aria-selected', 'false');
    await expect(poll).toBeVisible();
    await expect(paper.locator('.efs-poll-yours')).toBeVisible();
    chain.step('Voted Paper: Governance stays in front with Paper at 2 votes; the look is Paper');
  } finally {
    await chain.finish();
  }
});
