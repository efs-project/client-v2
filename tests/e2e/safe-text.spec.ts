// Text a person typed, shown in its own review, never reorders the review's own lines
// (safe text, 2026-12-13). The string is a lone PDI then an RLO between two letters. A lone PDI
// closes the bidi isolate the page (or MF2) put around the text, and the RLO then overrides
// everything after it in the same paragraph, in every engine (2026-12-11 finding). So the check is
// the page's own words after that text, by geometry: each character's box, read left to right,
// must come in the order the words are written (an applied override reverses them).
//
// (a) a comment, in its review; (b) a poll's question and a choice label (with its file, inside a
// sentence), in the poll's review. Measured on main before the fix (Chromium, Firefox, WebKit
// alike): the lines in their own block (the comment's, the question's) held; the choice's sentence,
// "(the file …)", was drawn reversed in all three. Now both control characters are shown as pills
// (ui/visible-text.ts freeParts), never applied, and the review passes axe with them.
//
// Live only until its transcripts are recorded (the lead records them): replay skips while
// tests/e2e/transcripts/client-safe-text-*.json don't exist.

import { existsSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { type Locator, type Page, test } from '@playwright/test';
import { HUMANODE_CONTENT } from '../../tools/dev/humanode.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect } from './edit-support.ts';
import {
  dialog,
  fixtureAtRoot,
  openPoll,
  row,
  seededRandom,
  startPollForm,
} from './folder-support.ts';
import { press } from './press.ts';
import { booted, dialogsAtRest, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

/** A lone PDI, then an RLO: the text that escapes an isolate. */
const ESCAPE = 'x\u2069\u202ey';
const COMMENT_CASE = 'client-safe-text-comment';
const POLL_CASE = 'client-safe-text-poll';

/**
 * The x centre of each character of `word` (spaces skipped), as drawn, where it first appears in
 * one text node inside `el`. Undefined if it isn't there.
 */
async function charXs(el: Locator, word: string): Promise<number[] | undefined> {
  return el.evaluate((root, w) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const s = n.textContent ?? '';
      const at = s.indexOf(w);
      if (at < 0) continue;
      const xs: number[] = [];
      for (let i = 0; i < w.length; i++) {
        if (w[i] === ' ') continue;
        const r = document.createRange();
        r.setStart(n, at + i);
        r.setEnd(n, at + i + 1);
        const b = r.getBoundingClientRect();
        xs.push(b.left + b.width / 2);
      }
      return xs;
    }
    return undefined;
  }, word);
}

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

/** axe's violations inside `selector`, as "rule: target" lines. */
async function violations(page: Page, selector: string): Promise<string[]> {
  await dialogsAtRest(page);
  return (await new AxeBuilder({ page }).include(selector).withTags(TAGS).analyze()).violations.map(
    (v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`,
  );
}

/** The two control characters, each shown as its pill (named for a screen reader), in `el`. */
async function pills(el: Locator): Promise<void> {
  const shown = el.locator('.efs-hidden-char');
  await expect(shown).toHaveText(['[U+2069]', '[U+202E]']);
  await expect(shown.first()).toHaveAttribute('aria-label', /U\+2069/);
}

/**
 * What a selection of `el` copies as plain text: the pills' bracket form, never the real code
 * points (plain-text places get the bracket form; the brackets are font-size 0 when drawn).
 */
async function copied(el: Locator): Promise<string> {
  return el.evaluate((node) => {
    const selection = getSelection();
    if (!selection) return '';
    selection.selectAllChildren(node);
    const text = selection.toString();
    selection.removeAllRanges();
    return text;
  });
}

/** `word` inside `el` is drawn left to right, in the order it is written. */
async function readsInOrder(el: Locator, word: string): Promise<void> {
  const xs = await charXs(el, word);
  expect(xs, `"${word}" is drawn`).toBeDefined();
  const inOrder = (xs ?? []).every((x, i, all) => i === 0 || x > (all[i - 1] ?? 0));
  expect(inOrder, `"${word}" reads left to right: ${JSON.stringify(xs?.map(Math.round))}`).toBe(
    true,
  );
}

test("(a) a comment holding a lone PDI then an RLO: its review's own lines read in order", async ({
  page,
}) => {
  test.setTimeout(Math.max(240_000, test.info().timeout));
  test.skip(
    CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${COMMENT_CASE}.json`),
    'not recorded yet: live only until the lead records its transcript',
  );
  const chain = await testChain(
    COMMENT_CASE,
    'The humanode demo seed; anvil #6 types a comment holding a lone PDI then an RLO and opens its review.',
  );
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    chain.step('The two editors seed the humanode library with its polls (TEST gate)');
    await chain.attach(page);
    await serveConfig(page, {
      ...TEST_CONFIG,
      networks: TEST_CONFIG.networks.map((n) => ({
        ...n,
        lensList: [
          '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
          '0x90f79bf6eb2c4f870365e785982e1f101e93b906',
        ],
      })),
    });
    await serveDeployment(page, chain.deployment);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./#/humanode/');
    await booted(page);
    await openPoll(page, 'featured.poll.json');
    const poll = page
      .locator('efs-pane-host .efs-selected-drawn efs-files-poll')
      .filter({ hasText: 'Which project should the library feature first?' });
    const thread = poll.locator('efs-files-thread');
    await press(thread.locator('details.efs-thread-details > summary'));
    const box = thread.getByRole('textbox', { name: 'Your comment' });
    await expect(async () => {
      await box.fill(ESCAPE);
      await expect(box).toHaveValue(ESCAPE, { timeout: 1_000 });
    }).toPass();
    await press(thread.locator('wa-button.efs-comment-connect'));
    const wallet = page.locator('wa-dialog.efs-wallet-dialog');
    await expect(wallet).toContainText(/Your wallet is on/);
    await page.keyboard.press('Escape');
    await expect(wallet).not.toHaveAttribute('open');
    await expect(page.locator('efs-files-poll[aria-busy="true"]')).toHaveCount(0);
    await expect(box).toHaveValue(ESCAPE);
    chain.step('Type the comment, connect as anvil #6');

    await press(thread.locator('wa-button.efs-comment-review'));
    const review = thread.locator('wa-dialog.efs-folder-save');
    await expect(review).toHaveAttribute('open', '');
    await expect(review.locator('.efs-comment-review-text')).toBeVisible();
    await pills(review.locator('.efs-comment-review-text'));
    // Selected and copied, the text comes out in its bracket form, in all three engines. (Selecting
    // the whole quote adds the block's own line breaks around it: none in Chromium, a trailing one
    // in WebKit, two before and one after in Firefox; so the words are compared trimmed.)
    expect((await copied(review.locator('.efs-comment-review-text'))).trim()).toBe(
      'x[U+2069][U+202E]y',
    );
    // The lines after the text: what it publishes, then that it is public, with the address.
    await readsInOrder(review.locator('.efs-comment-review-publishes'), 'It publishes your text');
    await readsInOrder(review.locator('.efs-comment-review-public'), 'Your comment will be public');
    // What is sent is the text as typed: the box still holds both characters.
    await expect(box).toHaveValue(ESCAPE);
    expect(await violations(page, 'efs-files-thread wa-dialog.efs-folder-save')).toEqual([]);
    chain.step('The review: the text, and its own lines in order');
  } finally {
    await chain.finish();
  }
});

test("(b) a poll whose question and choice hold a lone PDI then an RLO: its review's own lines read in order", async ({
  page,
}) => {
  test.setTimeout(Math.max(120_000, test.info().timeout));
  test.skip(
    CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${POLL_CASE}.json`),
    'not recorded yet: live only until the lead records its transcript',
  );
  const chain = await testChain(
    POLL_CASE,
    'anvil #6 starts a poll at the realm root whose question and first choice (linked to a file) hold a lone PDI then an RLO, and opens its review.',
  );
  await fixtureAtRoot(chain);
  try {
    const gate = await chain.testPollGate();
    await page.setViewportSize({ width: 1440, height: 900 });
    await seededRandom(page);
    await chain.attach(page);
    await serveConfig(page, {
      ...TEST_CONFIG,
      networks: TEST_CONFIG.networks.map((n) => ({
        ...n,
        rpcs: [{ url: 'http://127.0.0.1:8545/', label: 'Local test chain' }],
        devTestPoll: gate,
      })),
    });
    await serveDeployment(page, chain.deployment);
    await page.goto('./#/');
    await booted(page);
    await expect(row(page, 'readme.txt')).toBeVisible();
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(/Your wallet is on/);
    await page.keyboard.press('Escape');
    chain.step('Open the realm root on a local RPC with devTestPoll; connect as anvil #6');

    await startPollForm(page);
    const form = page.locator('efs-files-poll-start wa-dialog.efs-poll-start');
    await expect(form).toHaveAttribute('open', '');
    const choice = (n: number) => form.locator('.efs-poll-start-choice').nth(n - 1);
    await form.locator('wa-input.efs-poll-start-question input').fill(ESCAPE);
    await form.locator('wa-input.efs-poll-start-name input').fill('mixed');
    // Choice 1: a file linked, then its words replaced by the escape; choice 2: plain words.
    await press(choice(1).locator('wa-button.efs-choice-link'));
    const files = choice(1).locator('wa-select.efs-choice-file');
    await press(files);
    await press(files.locator('wa-option').first());
    await choice(1).locator('wa-input.efs-choice-label input').fill(ESCAPE);
    await choice(2).locator('wa-input.efs-choice-label input').fill('Plain');
    await press(form.locator('wa-button.efs-poll-start-review'));
    await expect(form).not.toHaveAttribute('open');
    await expect(dialog(page)).toHaveAttribute('open', '');
    const review = dialog(page);
    await expect(review.locator('.efs-poll-start-question')).toBeVisible();
    await pills(review.locator('.efs-poll-start-question'));
    await pills(review.locator('.efs-poll-start-choices li').first());
    // After the question: the next term, "Choices".
    await readsInOrder(review.locator('.efs-poll-start-facts'), 'Choices');
    // After the choice label, in the same sentence: "(the file ...)".
    await readsInOrder(review.locator('.efs-poll-start-choices li').first(), '(the file');
    // After the choices: who can vote.
    await readsInOrder(review.locator('.efs-poll-start-facts'), 'Who can vote');
    chain.step('The review: the question, the choices, and its own lines in order');

    // Outside a review: a name inside one of the app's sentences. A top-level path naming
    // nothing, whose name is the escape, says so in the listing, with the name mid-sentence.
    // Measured before the fix (the name passed to t() as a plain string): "at the top level, so
    // this is the path" after the name was drawn reversed in all three engines.
    await page.keyboard.press('Escape');
    await expect(review).not.toHaveAttribute('open');
    await page.goto(`./#/${encodeURIComponent(ESCAPE)}`);
    const absent = page.locator('p.efs-entries-not-named');
    await expect(absent).toContainText('Nothing is named');
    await readsInOrder(absent, 'at the top level, so this is the path');
    await pills(absent);
    chain.step('A path naming the escape: its sentence reads in order');
  } finally {
    await chain.finish();
  }
});
