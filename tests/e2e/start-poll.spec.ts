// Start a poll (docs/design/start-a-poll.md): anvil #6 starts a poll at the realm root, on a local
// test chain whose config names the TEST-gate poll contracts (`devTestPoll`), as
// `pnpm demo:humanode` does. The form refuses what the format can't hold, the gate is the TEST one
// under its honest label, the folder dialog reviews the file, its place and its cost, one approval
// saves it, it shows in Governance, and a vote on it counts. Then, with two Markdown pages in the
// folder, the same form starts its front-page poll (wiki.poll.json, PM ruling C): its choices are
// the pages, the review says what it decides, and the Wiki shows the leading page.
//
// The poll contracts are deployed and anvil #6 let in at TEST_SCOPE from Node (chain.testPollGate),
// marked, so the replay carries it. Its transcript (client-start-poll) is recorded by the lead
// with `pnpm transcripts:record`; until it exists, replay skips this file.

import { existsSync } from 'node:fs';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect, save, sendRequests } from './edit-support.ts';
import {
  dialog,
  OPEN,
  row,
  seededRandom,
  selectedPoll,
  send,
  startPollForm,
  viewButton,
} from './folder-support.ts';
import { choose, press } from './press.ts';
import {
  booted,
  pressAcrossBannerFill,
  serveConfig,
  serveDeployment,
  TEST_CONFIG,
} from './support.ts';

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

/** Opens Start a poll: the Governance View's own button. */
async function startPoll(page: Page): Promise<void> {
  await startPollForm(page);
  await expect(form(page)).toHaveAttribute('open', '');
}

test('Start a poll: the form checks it, the TEST gate says so, one approval saves it, Governance shows it, and a vote counts', async ({
  page,
}) => {
  test.setTimeout(Math.max(120_000, test.info().timeout));
  const chain = await testChain(
    CASE,
    'anvil #6 starts the poll "lunch" at the realm root (two choices, the TEST gate), then votes in it; then writes two Markdown pages there and starts the root\'s front-page poll.',
  );
  try {
    const gate = await chain.testPollGate();
    // 1440 px: the Wiki, Data and the Selected item side by side.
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
    // Connected, the view control starts with "You" (a word, never your name), then the list.
    const chip = page.locator('.efs-pathbar-end efs-lens-control wa-button.efs-lens-button');
    await expect(chip.locator('.efs-lens-text')).toHaveText('You, Satoshi Nakamoto');
    await expect(chip).toContainText(/your view: \W*you\W*, \W*Satoshi Nakamoto/);
    chain.step('Open the realm root on a local RPC with devTestPoll; connect as anvil #6');

    await startPoll(page);
    await expect(form(page).locator('wa-input.efs-poll-start-name')).toBeFocused();
    // What it decides: a question by default; the front page needs two pages, and says so.
    const decides = form(page).locator('wa-radio-group.efs-poll-start-decides');
    await expect(decides).toHaveJSProperty('value', 'nothing');
    await expect(form(page).locator('wa-radio.efs-poll-start-decides-front')).toHaveAttribute(
      'disabled',
      '',
    );
    await expect(form(page).locator('.efs-poll-start-front-why')).toContainText('fewer than two');
    // How it decides, in words (the format has no field for it).
    await expect(form(page).locator('.efs-poll-start-standing')).toContainText(
      'The leading choice is its result now',
    );
    await expect(form(page).locator('.efs-poll-start-standing')).toContainText(
      'change their vote at any time',
    );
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
    // (Since sdk-v2 fcf5779 names refuse only what breaks a link: an edge space is a name.)
    await form(page).locator('wa-input.efs-poll-start-name input').fill('lunch#');
    await expect(form(page)).toContainText("A name can't use");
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

    // Governance lists it; selected, it is counted through the TEST gate; anvil #6 (let in) votes.
    await press(row(page, 'lunch.poll.json').locator(OPEN));
    const poll = selectedPoll(page).filter({ hasText: 'Which file should we read first?' });
    await expect(poll).toBeVisible();
    // The Test badge beside the question, outside "About this poll"; the jargon (the test gate,
    // standing, where it is counted) and the file's name only inside it, closed.
    await expect(poll.locator('.efs-poll-title-row .efs-poll-mark-result')).toHaveText('Test');
    await expect(poll.locator('.efs-poll-title')).toHaveText('Which file should we read first?');
    await expect(poll.locator('.efs-poll-does')).toHaveText(
      'A plain poll: it records what people chose.',
    );
    await expect(poll.locator('.efs-poll-saved')).toHaveText(/^\W*lunch\.poll\.json\W*$/);
    const about = poll.locator('wa-details.efs-poll-about');
    await expect(about).not.toHaveAttribute('open');
    await expect(about.locator('[slot="summary"]')).toHaveText('About this poll');
    await expect(about.locator('.efs-poll-who')).toContainText('a test gate');
    await expect(about.locator('.efs-poll-standing')).toHaveText(
      'Always open. You can change your vote at any time.',
    );
    await expect(about.locator('.efs-poll-counted')).not.toBeEmpty();
    const outside = await poll.evaluate((el) => {
      const copy = el.querySelector('section.efs-poll')?.cloneNode(true) as HTMLElement;
      copy.querySelector('wa-details.efs-poll-about')?.remove();
      copy.querySelector('wa-dialog')?.remove();
      return copy.textContent ?? '';
    });
    expect(outside).not.toMatch(/gate|standing|counted on|count chain|scope/i);
    await press(poll.locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-poll-send'));
    // Counted, read back, then what it did: a plain poll's choice only leads, said in words.
    const outcome = poll.locator('.efs-poll-outcome');
    await expect(outcome).toContainText('Your vote is counted.');
    await expect(outcome.locator('.efs-poll-effect')).toHaveText(/ leads now\.\s*$/);
    // Beside the vote, the rules a Test poll's vote is under.
    await expect(poll.locator('.efs-poll-rules')).toHaveText(
      'Test poll: anyone can be let in; its votes are not people. Public. You can change or withdraw it.',
    );
    await expect(poll.locator('.efs-poll-choice[data-index="1"] .efs-poll-count')).toHaveText(
      /^1 vote, \W*100\W*%$/,
    );
    await expect(poll.locator('.efs-poll-choice[data-index="1"] .efs-poll-yours')).toBeVisible();
    await expect(poll.locator('.efs-poll-leading')).toHaveCount(1);
    await expect(poll.locator('.efs-poll-choice[data-index="1"] .efs-poll-leading')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(2);
    await page.screenshot({ path: test.info().outputPath('start-poll-voted.png') });
    chain.step('Governance shows the poll; anvil #6 votes; one vote, theirs');

    // Two Markdown pages at the root (from Node, as #6), then its front-page poll from the form.
    const text = (body: string) => new TextEncoder().encode(body);
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: saved }) => {
      for (const [name, body] of [
        ['welcome.md', '# Welcome\n\nThe library, at a glance.\n'],
        ['start-here.md', '# Start here\n\nRead this first.\n'],
      ] as const)
        await saved(
          await files.planCreateFile(efs, writer, {
            folder: root,
            name,
            content: text(body),
            lens,
          }),
        );
      return {};
    });
    // The poll and the vote are still confirming, so the banner lists them again after the reload.
    // A guest again (a wallet connects only on a click): this press connects, as at the start, so
    // #6's pages are in its view. It is pressed at once, across the banner's filling: its rows are
    // held from the first paint (banner-hint.ts), so the button stays put and the click holds.
    // Back at the root (the poll's own object link leaves its folder behind), then reloaded.
    await page.evaluate(() => {
      location.hash = '#/';
    });
    await page.reload();
    await booted(page);
    await pressAcrossBannerFill(page, page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(/Your wallet is on/);
    await page.keyboard.press('Escape');
    await expect(viewButton(page, 'files')).toHaveAttribute('aria-checked', 'true');
    await expect(row(page, 'welcome.md')).toBeVisible();
    await expect(row(page, 'start-here.md')).toBeVisible();
    chain.step('#6 writes welcome.md and start-here.md at the root, from Node');

    await startPoll(page);
    await press(form(page).locator('wa-radio.efs-poll-start-decides-front'));
    await expect(decides).toHaveJSProperty('value', 'front-page');
    // Its name is the setting's own, said as a fact; no name field.
    await expect(form(page).locator('wa-input.efs-poll-start-name')).toHaveCount(0);
    await expect(form(page).locator('.efs-poll-start-fixed-name')).toContainText(
      /wiki\.poll\.json/,
    );
    await expect(form(page).locator('.efs-poll-start-standing')).toContainText(
      "it's this folder's front page",
    );
    await form(page)
      .locator('wa-input.efs-poll-start-question input')
      .fill('Which page should greet visitors?');
    // Its choices are the pages only.
    const pages = choice(page, 1).locator('wa-select.efs-choice-file wa-option');
    await expect(pages).toHaveCount(2);
    expect((await pages.allTextContents()).map((t) => t.trim()).sort()).toEqual([
      'start-here.md',
      'welcome.md',
    ]);
    await choose(choice(page, 1).locator('wa-select.efs-choice-file'), pages.nth(0));
    await choose(
      choice(page, 2).locator('wa-select.efs-choice-file'),
      choice(page, 2).locator('wa-select.efs-choice-file wa-option').nth(1),
    );
    const first = (await choice(page, 1).locator('wa-input.efs-choice-label input').inputValue())
      .trim()
      .replace(/\.md$/, '');
    chain.step("The form: This folder's front page, its name fixed, pages for choices");

    await press(form(page).locator('wa-button.efs-poll-start-review'));
    await expect(dialog(page)).toHaveAttribute('open', '');
    await expect(dialog(page)).toContainText(/Saves the poll\W+wiki\.poll\.json\W+in\W+Root/);
    await expect(dialog(page).locator('.efs-poll-start-decides')).toHaveText(
      "This folder's front page",
    );
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'wiki.poll.json')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(3);
    chain.step('Review says what it decides; one approval; wiki.poll.json is listed');

    // With no votes the first choice leads: the Wiki shows it in the README's place, its one line
    // saying it is the default.
    const voteLine = page.locator('efs-files-wiki .efs-vote-line');
    await expect(voteLine).toHaveAttribute('data-decides', 'front-page');
    await expect(voteLine).toHaveAttribute('data-state', 'default');
    await expect(voteLine).toContainText('The default: no votes yet');
    await expect(page.locator('efs-files-wiki .efs-front-page .efs-readme-body')).toContainText(
      first === 'welcome' ? 'The library, at a glance.' : 'Read this first.',
    );
    // The poll says why, in plain words (nothing says "curator"; PM 2026-12-11).
    await press(row(page, 'wiki.poll.json').locator(OPEN));
    await expect(
      selectedPoll(page).filter({ hasText: 'Which page should greet visitors?' }),
    ).toContainText(/No votes yet: the first listed applies \(\W*\S+\W*\)\./);
    // A second front-page poll isn't offered here.
    await startPoll(page);
    await expect(form(page).locator('wa-radio.efs-poll-start-decides-front')).toHaveAttribute(
      'disabled',
      '',
    );
    await expect(form(page).locator('.efs-poll-start-front-why')).toContainText('already');
    await page.keyboard.press('Escape');
    await expect(form(page)).not.toHaveAttribute('open');
    await chain.idle(500);
    chain.step('The Wiki shows the first page; a second front-page poll is not offered');

    // The form at 390 and 320 px (resized with it closed: an open dialog is never moved): it fits
    // the screen, every field within it, and nothing scrolls sideways.
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 720 });
      // At both widths the panes are tabs: wait for them (a resize redraws the host), then Data.
      // A non-waiting check here left the Wiki in front on a fast replay, its View bar hidden.
      const dataTab = page.getByRole('tab', { name: 'Data' });
      await expect(dataTab).toBeVisible();
      await press(dataTab);
      await expect(dataTab).toHaveAttribute('aria-selected', 'true');
      await startPoll(page);
      await press(form(page).locator('wa-radio.efs-poll-start-decides-nothing'));
      const panel = await form(page).locator('wa-input.efs-poll-start-question').boundingBox();
      expect((panel?.x ?? -1) >= 0 && (panel?.x ?? 0) + (panel?.width ?? 0) <= width).toBe(true);
      for (const field of [
        form(page).locator('wa-input.efs-poll-start-name'),
        choice(page, 1).locator('wa-select.efs-choice-file'),
        form(page).locator('wa-button.efs-poll-start-review'),
      ]) {
        await field.scrollIntoViewIfNeeded();
        const box = await field.boundingBox();
        expect(box?.x ?? -1, `${width}: inside the screen`).toBeGreaterThanOrEqual(0);
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width);
      }
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
      await page.keyboard.press('Escape');
      await expect(form(page)).not.toHaveAttribute('open');
    }
    await chain.idle(500);
    chain.step('The form fits at 390 and 320 px');
  } finally {
    await chain.finish();
  }
});
