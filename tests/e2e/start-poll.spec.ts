// Start a poll (docs/design/start-a-poll.md): anvil #6 starts polls at the realm root, on a local
// test chain whose config names the TEST-gate poll contracts (`devTestPoll`), as
// `pnpm demo:humanode` does. First a text-only poll by keyboard (James 2026-12-12: "can't just make
// an opinion poll?"): no file asked for, Name filled from the question, one approval saves it, it
// shows in Governance, a vote counts and is changed. Then one with a file linked to one choice
// only (the name rule refusing what the question would make). Then, with two Markdown pages in
// the folder, the same form starts its front-page poll (wiki.poll.json, PM ruling C): its choices
// are the pages, the review says what it decides, and the Wiki shows the leading page.
//
// The poll contracts are deployed and anvil #6 let in at TEST_SCOPE from Node (chain.testPollGate),
// marked, so the replay carries it. Its transcript (client-start-poll) is recorded by the lead
// with `pnpm transcripts:record`; until it exists, replay skips this file.

import { existsSync } from 'node:fs';
import { type Locator, type Page, test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect, save, sendRequests } from './edit-support.ts';
import {
  dialog,
  fixtureAtRoot,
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

// QUARANTINE 2026-12-12: in replay (James: drop timing-flaky tests) this long test makes one extra,
// timing-dependent voter read some runs (CI WebKit, runs 49062249391 and 49072607931; Firefox locally),
// so its recording cannot be exact. It runs live in Chromium on every CI run, which is the real check.
test.fixme(
  CHAIN_MODE === 'replay',
  'QUARANTINE 2026-12-12: in replay, a timing-dependent extra voter read',
);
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

/** Presses Tab until `target` has focus (keyboard only), at most `max` times. */
async function tabTo(page: Page, target: Locator, max = 12): Promise<void> {
  for (let i = 0; i < max; i++) {
    if (await target.evaluate((el) => el.matches(':focus-within'))) return;
    await page.keyboard.press('Tab');
  }
  await expect(target).toBeFocused();
}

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
    'anvil #6 starts the text-only poll "Hot dogs or hamburgers" at the realm root (the TEST gate), votes in it and changes the vote; starts "lunch" with a file linked to one choice; then writes two Markdown pages there and starts the root\'s front-page poll.',
  );
  await fixtureAtRoot(chain);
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
    // The question first, focused; the form opens with what a poll is, and nothing about files.
    const question = form(page).locator('wa-input.efs-poll-start-question');
    const name = form(page).locator('wa-input.efs-poll-start-name');
    await expect(question).toBeFocused();
    await expect(form(page).locator('.efs-poll-start-intro')).toContainText(
      'one vote per account, and they can change it',
    );
    await expect(form(page).locator('.efs-poll-start-intro')).not.toContainText(/file/i);
    // Nothing else can be put to a vote here (fewer than two pages): no "What it decides" at all.
    await expect(form(page).locator('wa-radio-group.efs-poll-start-decides')).toHaveCount(0);
    // Each choice is its words: no file picker until "Link a file", named by its choice.
    await expect(form(page).locator('wa-select.efs-choice-file')).toHaveCount(0);
    await expect(
      choice(page, 2).getByRole('button', { name: /^Link a file\s+choice 2$/ }),
    ).toBeVisible();
    // One row a choice: its words, then the moves as icon buttons at their end, level with the
    // input's box; Link a file under the words. Tab goes words, Link a file, the moves.
    const second = choice(page, 2);
    const upTwo = second.getByRole('button', { name: 'Move up choice 2', exact: true });
    await expect(upTwo).toBeVisible();
    await expect(
      second.getByRole('button', { name: 'Remove choice 2', exact: true }),
    ).toBeVisible();
    const box = await second.locator('wa-input.efs-choice-label').boundingBox();
    const up = await upTwo.boundingBox();
    const link = await second.locator('wa-button.efs-choice-link').boundingBox();
    if (!box || !up || !link) throw new Error('a choice row is not laid out');
    // Level with the input's own box (its control, not its label): the move's middle inside it.
    const control = await second.locator('wa-input.efs-choice-label').evaluate((el) => {
      const r = el.shadowRoot?.querySelector('[part~="base"]')?.getBoundingClientRect();
      return r ? { top: r.top, bottom: r.bottom } : undefined;
    });
    if (!control) throw new Error('a choice input has no control box');
    expect(up.x).toBeGreaterThan(box.x + box.width - 1);
    expect(up.y + up.height / 2).toBeGreaterThan(control.top);
    expect(up.y + up.height / 2).toBeLessThan(control.bottom);
    expect(up.width).toBeGreaterThanOrEqual(24);
    expect(up.height).toBeGreaterThanOrEqual(24);
    expect(link.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
    expect(Math.abs(link.x - box.x)).toBeLessThan(12);
    await second.locator('wa-input.efs-choice-label').focus();
    await page.keyboard.press('Tab');
    await expect(second.locator('wa-button.efs-choice-link')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(upTwo).toBeFocused();
    await question.focus();
    // A move's tooltip shows only when asked for (the app's tooltip guard, ui/wa/tooltip.ts).
    // Opened with no pointer move onto its button and no focus there (as a layout shift under a
    // still pointer opens it), it is refused: an open tooltip would take the person's next Escape,
    // and the dialog would stay open. A real hover shows it; then the first Escape closes only the
    // tooltip (WCAG 1.4.13) and the dialog stays.
    const downTip = second.locator('wa-tooltip[for$="-down"]');
    expect(
      await downTip.evaluate(
        async (tip: HTMLElement & { open: boolean; updateComplete: Promise<unknown> }) => {
          tip.open = true;
          await tip.updateComplete;
          return tip.open;
        },
      ),
    ).toBe(false);
    const upTip = second.locator('wa-tooltip[for$="-up"]');
    await upTwo.hover();
    await expect(upTip).toHaveAttribute('open', '');
    await page.keyboard.press('Escape');
    await expect(upTip).not.toHaveAttribute('open');
    await expect(form(page)).toHaveAttribute('open', '');
    await question.hover();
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
    await expect(form(page)).toContainText('Write the question.');
    await expect(form(page)).toContainText("Write this choice's words.");
    await expect(form(page)).toContainText('Give the poll a name.');
    await expect(form(page)).not.toContainText('Pick the');
    await expect(question).toBeFocused();
    chain.step('The form: the question first, no file asked for, the TEST gate, Review checks');

    // A text-only poll, by keyboard alone: the question fills Name (its "?" dropped), the
    // choices are typed, and Tab reaches Review.
    await page.keyboard.type('Hot dogs or hamburgers?');
    await expect(name.locator('input')).toHaveValue('Hot dogs or hamburgers');
    await expect(form(page)).toContainText(/Saved here as\W+Hot dogs or hamburgers\.poll\.json/);
    await tabTo(page, choice(page, 1).locator('wa-input.efs-choice-label'));
    await page.keyboard.type('Hot dogs');
    await tabTo(page, choice(page, 2).locator('wa-input.efs-choice-label'));
    await page.keyboard.type('Hamburgers');
    await tabTo(page, form(page).locator('wa-button.efs-poll-start-review'));
    await page.keyboard.press('Enter');
    await expect(form(page)).not.toHaveAttribute('open');
    await expect(dialog(page)).toHaveAttribute('open', '');
    await expect(dialog(page)).toContainText(
      /Saves the poll\W+Hot dogs or hamburgers\.poll\.json\W+in\W+Root/,
    );
    // Each choice its words alone: no file named.
    const reviewed = dialog(page).locator('.efs-poll-start-choices li');
    await expect(reviewed).toHaveText(['Hot dogs', 'Hamburgers']);
    await expect(dialog(page).locator('.efs-poll-start-choices')).not.toContainText('the file');
    await expect(dialog(page)).toContainText('One approval in your wallet.');
    await page.screenshot({ path: test.info().outputPath('start-poll-review.png') });
    chain.step('A text-only poll by keyboard: Name from the question, the review names no file');
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(save(page, 'saved').or(save(page, 'confirming'))).toBeVisible();
    const plainRow = row(page, 'Hot dogs or hamburgers.poll.json');
    await expect(plainRow).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Send: one approval; the poll is listed');

    // Governance lists it; selected, it is counted through the TEST gate; anvil #6 votes, then
    // changes the vote. Its choices are words: no link, and nothing about an effect.
    await press(plainRow.locator(OPEN));
    const poll = selectedPoll(page).filter({ hasText: 'Hot dogs or hamburgers?' });
    await expect(poll).toBeVisible();
    // The Test badge beside the question, outside "About this poll"; the jargon (the test gate,
    // standing, where it is counted) and the file's name only inside it, closed.
    await expect(poll.locator('.efs-poll-title-row .efs-poll-mark-result')).toHaveText('Test');
    await expect(poll.locator('.efs-poll-title')).toHaveText('Hot dogs or hamburgers?');
    await expect(poll.locator('.efs-poll-does')).toHaveText(
      'A plain poll: it records what people chose.',
    );
    await expect(poll.locator('.efs-poll-saved')).toHaveText(
      /^\W*Hot dogs or hamburgers\.poll\.json\W*$/,
    );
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
    expect(outside).not.toMatch(/gate|standing|counted on|count chain|scope|undefined/i);
    await expect(poll.locator('.efs-poll-choice a.efs-poll-label')).toHaveCount(0);
    await expect(poll.locator('.efs-poll-choice .efs-poll-label')).toHaveText([
      'Hot dogs',
      'Hamburgers',
    ]);
    const review = page.locator('wa-dialog.efs-poll-review');
    await press(poll.locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await expect(review).not.toContainText('undefined');
    await press(review.locator('wa-button.efs-poll-send'));
    // Counted, read back, then what it did: a plain poll's choice only leads, said in words.
    const outcome = poll.locator('.efs-poll-outcome');
    await expect(outcome).toContainText('Your vote is counted.');
    await expect(outcome.locator('.efs-poll-effect')).toHaveText(/Hamburgers\W* leads now\.\s*$/);
    // Beside the vote, the rules a Test poll's vote is under.
    await expect(poll.locator('.efs-poll-rules')).toHaveText(
      'Test poll: anyone can be let in; its votes are not people. Public. You can change or withdraw it.',
    );
    await expect(poll.locator('.efs-poll-choice[data-index="1"] .efs-poll-count')).toHaveText(
      /^1 vote, \W*100\W*%$/,
    );
    await expect(poll.locator('.efs-poll-choice[data-index="1"] .efs-poll-yours')).toBeVisible();
    await expect(poll.locator('.efs-poll-choice[data-index="1"] .efs-poll-leading')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(2);
    await page.screenshot({ path: test.info().outputPath('start-poll-voted.png') });
    chain.step('Governance shows the text-only poll; anvil #6 votes for Hamburgers');
    // Change the vote to Hot dogs: it leads now, the one vote moved.
    await press(poll.locator('.efs-poll-choice[data-index="0"] wa-button.efs-poll-vote'));
    await expect(review).toHaveAttribute('open', '');
    await expect(review).not.toContainText('undefined');
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(outcome.locator('.efs-poll-effect')).toHaveText(/Hot dogs\W* leads now\.\s*$/);
    await expect(poll.locator('.efs-poll-choice[data-index="0"] .efs-poll-count')).toHaveText(
      /^1 vote, \W*100\W*%$/,
    );
    await expect(poll.locator('.efs-poll-choice[data-index="0"] .efs-poll-yours')).toBeVisible();
    await expect(poll.locator('.efs-poll-choice[data-index="1"] .efs-poll-count')).toHaveText(
      /^0 votes, \W*0\W*%$/,
    );
    await expect(poll.locator('.efs-poll-leading')).toHaveCount(1);
    expect(sendRequests(chain)).toHaveLength(3);
    chain.step('anvil #6 changes the vote to Hot dogs: it leads, the vote moved');

    // A second poll with a file linked to one choice only. Name: a question the SDK's name rule
    // refuses leaves Name empty for the person; once they type one, the question no longer
    // changes it.
    await startPoll(page);
    await expect(question).toBeFocused();
    await page.keyboard.type('Soup/salad?');
    await expect(name.locator('input')).toHaveValue('');
    await name.locator('input').fill('lunch#');
    await expect(form(page)).toContainText("A name can't use");
    await name.locator('input').fill('lunch');
    await question.locator('input').fill('Which file should we read first?');
    await expect(name.locator('input')).toHaveValue('lunch');
    await expect(form(page)).toContainText(/Saved here as\W+lunch\.poll\.json/);
    // Choice 1: Link a file shows its picker, focused; a file picked, its words follow its name.
    await press(choice(page, 1).locator('wa-button.efs-choice-link'));
    const files = choice(page, 1).locator('wa-select.efs-choice-file');
    await expect(files).toBeFocused();
    await press(files);
    const options = files.locator('wa-option');
    const names = (await options.allTextContents()).map((s) => s.trim());
    expect(names.length).toBeGreaterThanOrEqual(1);
    await press(options.first());
    await expect(options.first()).toBeHidden();
    await expect(choice(page, 1).locator('wa-input.efs-choice-label input')).toHaveValue(
      names[0] as string,
    );
    // The same file on choice 2 is refused, by name; Remove the file makes it its words again,
    // and focus goes back to Link a file.
    await press(choice(page, 2).locator('wa-button.efs-choice-link'));
    await choose(
      choice(page, 2).locator('wa-select.efs-choice-file'),
      choice(page, 2).locator('wa-option').first(),
    );
    await expect(choice(page, 2)).toContainText('Another choice already stands for this file.');
    await press(choice(page, 2).getByRole('button', { name: /^Remove the file\s+choice 2$/ }));
    await expect(choice(page, 2).locator('wa-select.efs-choice-file')).toHaveCount(0);
    await expect(choice(page, 2).locator('wa-button.efs-choice-link')).toBeFocused();
    await choice(page, 2).locator('wa-input.efs-choice-label input').fill('Something else');
    // A third choice, then removed; the second moved up by keyboard: focus stays on its row.
    await press(form(page).locator('wa-button.efs-choice-add'));
    await expect(choice(page, 3).locator('wa-input.efs-choice-label')).toBeFocused();
    await press(choice(page, 3).locator('wa-button.efs-choice-remove'));
    await expect(form(page).locator('.efs-poll-start-choice')).toHaveCount(2);
    await choice(page, 2).locator('wa-button.efs-choice-up').focus();
    await page.keyboard.press('Enter');
    await expect(choice(page, 1).locator('wa-input.efs-choice-label input')).toHaveValue(
      'Something else',
    );
    await expect(choice(page, 1).locator('wa-button.efs-choice-down')).toBeFocused();
    await choice(page, 2).locator('wa-input.efs-choice-label input').fill('Start here');
    chain.step('A linked file on one choice: a repeat refused, the link removed, moved up');

    // Review: the linked choice names its file, the other is its words.
    await press(form(page).locator('wa-button.efs-poll-start-review'));
    await expect(form(page)).not.toHaveAttribute('open');
    await expect(dialog(page)).toHaveAttribute('open', '');
    await expect(dialog(page)).toContainText(/Saves the poll\W+lunch\.poll\.json\W+in\W+Root/);
    await expect(dialog(page).locator('.efs-poll-start-question')).toHaveText(
      'Which file should we read first?',
    );
    await expect(reviewed).toHaveCount(2);
    await expect(reviewed.nth(0)).toHaveText('Something else');
    await expect(reviewed.nth(1)).toContainText(/Start here\W+\(the file \W*\S+/);
    await expect(dialog(page).locator('.efs-poll-start-who')).toContainText('Test');
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'lunch.poll.json')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(4);
    // Selected: the linked choice is a link to its file, the other is words.
    await press(row(page, 'lunch.poll.json').locator(OPEN));
    const lunch = selectedPoll(page).filter({ hasText: 'Which file should we read first?' });
    await expect(lunch.locator('.efs-poll-choice[data-index="1"] a.efs-poll-label')).toHaveText(
      'Start here',
    );
    await expect(lunch.locator('.efs-poll-choice[data-index="0"] a.efs-poll-label')).toHaveCount(0);
    chain.step('Review and Governance: the linked choice names its file; one approval');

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
    // #6's pages are in its view. It is pressed at once, as the notifications arrive: they float over
    // the page, so the button stays put and the click holds.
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
    // Two pages now: "What it decides" shows, after the choices, Nothing by default.
    const decides = form(page).locator('wa-radio-group.efs-poll-start-decides');
    await expect(decides).toHaveJSProperty('value', 'nothing');
    const order = await form(page).evaluate((f) =>
      [
        '.efs-poll-start-question',
        '.efs-poll-start-choices',
        '.efs-poll-start-decides',
        '.efs-poll-start-name',
      ].map((sel) => {
        const all = [...f.querySelectorAll('*')];
        return all.indexOf(f.querySelector(sel) as Element);
      }),
    );
    expect([...order].sort((a, b) => a - b)).toEqual(order);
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
    expect(sendRequests(chain)).toHaveLength(5);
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
    // A second front-page poll isn't offered here: nothing else to put to a vote, so no group.
    await startPoll(page);
    await expect(form(page).locator('wa-radio-group.efs-poll-start-decides')).toHaveCount(0);
    await expect(form(page).locator('.efs-poll-start-front-why')).toHaveCount(0);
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
      const panel = await form(page).locator('wa-input.efs-poll-start-question').boundingBox();
      expect((panel?.x ?? -1) >= 0 && (panel?.x ?? 0) + (panel?.width ?? 0) <= width).toBe(true);
      for (const field of [
        form(page).locator('wa-input.efs-poll-start-name'),
        choice(page, 1).locator('wa-input.efs-choice-label'),
        choice(page, 1).locator('wa-button.efs-choice-link'),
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
      // The CI WebKit case: a move's tooltip opened by the layout under a still pointer is refused
      // (ui/wa/tooltip.ts), so the one Escape closes the form.
      expect(
        await choice(page, 1)
          .locator('wa-tooltip[for$="-down"]')
          .evaluate(
            async (tip: HTMLElement & { open: boolean; updateComplete: Promise<unknown> }) => {
              tip.open = true;
              await tip.updateComplete;
              return tip.open;
            },
          ),
      ).toBe(false);
      await page.keyboard.press('Escape');
      await expect(form(page)).not.toHaveAttribute('open');
    }
    await chain.idle(500);
    chain.step('The form fits at 390 and 320 px');
  } finally {
    await chain.finish();
  }
});
