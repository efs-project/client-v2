// Start a poll (docs/design/start-a-poll.md): anvil #6 starts a poll at the realm root, on a local
// test chain whose config names the TEST-gate poll contracts (`devTestPoll`), as
// `pnpm demo:humanode` does. The form refuses what the format can't hold, the gate is the TEST one
// under its honest label, the folder dialog reviews the file, its place and its cost, one approval
// saves it, it shows in Governance, and a vote on it counts.
//
// The poll contracts are deployed and anvil #6 let in at TEST_SCOPE from Node (chain.testPollGate),
// marked, so the replay carries it. Its transcript (client-start-poll) is recorded by the lead
// with `pnpm transcripts:record`; until it exists, replay skips this file.

import { existsSync } from 'node:fs';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect, save, sendRequests } from './edit-support.ts';
import { dialog, entries, row, seededRandom, send } from './folder-support.ts';
import { choose, press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

const CASE = 'client-start-poll';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);
test.skip(
  CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${CASE}.json`),
  `replay needs tests/e2e/transcripts/${CASE}.json (pnpm transcripts:record)`,
);

/** The test network on a local RPC (as `pnpm dev` serves it), with the TEST-gate poll contracts. */
const configFor = (devTestPoll: { counter: string; gate: string; scope: string }) => ({
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({
    ...n,
    rpcs: [{ url: 'http://127.0.0.1:8545/', label: 'Local test chain' }],
    devTestPoll,
  })),
});

const form = (page: Page) => page.locator('efs-files-poll-start wa-dialog.efs-poll-start');
const choice = (page: Page, n: number) =>
  form(page)
    .locator('.efs-poll-start-choice')
    .nth(n - 1);

/** Opens Start a poll from the Files pane's actions. */
async function startPoll(page: Page): Promise<void> {
  await press(entries(page).locator('wa-button.efs-start-poll'));
  await expect(form(page)).toHaveAttribute('open', '');
}

test('Start a poll: the form checks it, the TEST gate says so, one approval saves it, Governance shows it, and a vote counts', async ({
  page,
}) => {
  test.setTimeout(Math.max(120_000, test.info().timeout));
  const chain = await testChain(
    CASE,
    'anvil #6 starts the poll "lunch" at the realm root (two choices, the TEST gate), then votes in it.',
  );
  try {
    const gate = await chain.testPollGate();
    // 1440 px: Governance and Files side by side.
    await page.setViewportSize({ width: 1440, height: 900 });
    await seededRandom(page);
    await chain.attach(page);
    await serveConfig(page, configFor(gate));
    await serveDeployment(page, chain.deployment);
    await page.goto('./#/');
    await booted(page);
    await expect(row(page, 'readme.txt')).toBeVisible();
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(/Your wallet is on/);
    await page.keyboard.press('Escape');
    chain.step('Open the realm root on a local RPC with devTestPoll; connect as anvil #6');

    await startPoll(page);
    await expect(form(page).locator('wa-input.efs-poll-start-name')).toBeFocused();
    // What it decides and how long it stands are facts here, not choices (the format has neither).
    await expect(form(page).locator('.efs-poll-start-decides')).toContainText('Nothing');
    await expect(form(page).locator('.efs-poll-start-standing')).toContainText('Always open');
    // One gate on a local chain, chosen for the person, under its honest label.
    const gateOption = form(page).locator('wa-radio.efs-poll-start-gate-option');
    await expect(gateOption).toHaveCount(1);
    await expect(gateOption).toContainText('Test: anyone can let anyone vote');
    // Review with nothing written: each field says what it needs, and focus goes to the first.
    await press(form(page).locator('wa-button.efs-poll-start-review'));
    await expect(form(page)).toContainText('Give the poll a name.');
    await expect(form(page)).toContainText('Write the question.');
    await expect(form(page)).toContainText("Write this choice's words.");
    await expect(form(page)).toContainText('Pick the file this choice stands for.');
    await expect(form(page).locator('wa-input.efs-poll-start-name')).toBeFocused();
    // A name's rule shows as typed (the SDK's checkName).
    await form(page).locator('wa-input.efs-poll-start-name input').fill('lunch ');
    await expect(form(page)).toContainText("A name can't start or end with a space.");
    await form(page).locator('wa-input.efs-poll-start-name input').fill('lunch');
    await expect(form(page)).toContainText(/Saved here as\W+lunch\.poll\.json/);
    await form(page)
      .locator('wa-input.efs-poll-start-question input')
      .fill('Which file should we read first?');
    chain.step('The form: facts, the TEST gate, every field checked on Review');

    // Choices: a file each (its words follow the file's name, to change), then reorder by keys.
    const files = choice(page, 1).locator('wa-select.efs-choice-file');
    await press(files);
    const options = files.locator('wa-option');
    const names = (await options.allTextContents()).map((s) => s.trim());
    expect(names.length).toBeGreaterThanOrEqual(2);
    await press(options.first());
    await expect(options.first()).toBeHidden();
    await choose(
      choice(page, 2).locator('wa-select.efs-choice-file'),
      choice(page, 2).locator('wa-option').nth(1),
    );
    await expect(choice(page, 1).locator('wa-input.efs-choice-label input')).toHaveValue(
      names[0] as string,
    );
    // The same file twice is refused, by name.
    await press(form(page).locator('wa-button.efs-choice-add'));
    await expect(choice(page, 3).locator('wa-input.efs-choice-label')).toBeFocused();
    await choose(
      choice(page, 3).locator('wa-select.efs-choice-file'),
      choice(page, 3).locator('wa-option').first(),
    );
    await expect(choice(page, 3)).toContainText('Another choice already stands for this file.');
    await press(choice(page, 3).locator('wa-button.efs-choice-remove'));
    await expect(form(page).locator('.efs-poll-start-choice')).toHaveCount(2);
    // Move the second choice up with the keyboard: focus stays on the moved row.
    await choice(page, 2).locator('wa-button.efs-choice-up').focus();
    await page.keyboard.press('Enter');
    await expect(choice(page, 1).locator('wa-input.efs-choice-label input')).toHaveValue(
      names[1] as string,
    );
    await expect(choice(page, 1).locator('wa-button.efs-choice-down')).toBeFocused();
    await choice(page, 1).locator('wa-input.efs-choice-label input').fill('Start here');
    chain.step('Choices: a file each, a repeat refused, removed, moved up by keyboard');

    // Review: the folder dialog, with the poll, its place and its cost.
    await press(form(page).locator('wa-button.efs-poll-start-review'));
    await expect(form(page)).not.toHaveAttribute('open');
    await expect(dialog(page)).toHaveAttribute('open', '');
    await expect(dialog(page)).toContainText(/Saves the poll\W+lunch\.poll\.json\W+in\W+Root/);
    await expect(dialog(page).locator('.efs-poll-start-question')).toHaveText(
      'Which file should we read first?',
    );
    await expect(dialog(page).locator('.efs-poll-start-choices li')).toHaveCount(2);
    await expect(dialog(page).locator('.efs-poll-start-choices li').first()).toContainText(
      'Start here',
    );
    await expect(dialog(page).locator('.efs-poll-start-who')).toContainText('Test');
    await expect(dialog(page)).toContainText('One approval in your wallet.');
    await page.screenshot({ path: test.info().outputPath('start-poll-review.png') });
    chain.step('Review: the poll file, its place, its choices, who can vote, the cost');
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(save(page, 'saved').or(save(page, 'confirming'))).toBeVisible();
    await expect(row(page, 'lunch.poll.json')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Send: one approval; lunch.poll.json is listed');

    // Governance shows it, counted through the TEST gate; anvil #6 (let in) votes.
    const poll = page
      .locator('efs-files-poll')
      .filter({ hasText: 'Which file should we read first?' });
    await expect(poll).toBeVisible();
    await expect(poll.locator('.efs-poll-mark-result')).toHaveText('Test');
    await press(poll.locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(poll.locator('.efs-poll-choice[data-index="1"]')).toContainText('1 vote');
    await expect(poll.locator('.efs-poll-choice[data-index="1"] .efs-poll-yours')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(2);
    await page.screenshot({ path: test.info().outputPath('start-poll-voted.png') });
    chain.step('Governance shows the poll; anvil #6 votes; one vote, theirs');
  } finally {
    await chain.finish();
  }
});
