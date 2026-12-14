// A folder's polls as Governance rows (slice 2 D, poll-row.ts, poll-counts.ts), on two local
// chains: the files chain (@efs/fixture) and a second anvil where all four polls are counted, so
// the page's reads there can be told from the files' own (governance-pack/).
//
// - Each row: the question as its title, the file name quiet under it; what it sets and the votes
//   so far; "Leading: …" (a tie's earlier choice); who can vote ("Test" on the test gate).
// - The rows draw at once, and nothing moves when the counts arrive: every row's box is sampled
//   every frame from the press on Governance until all four are counted.
// - One read for the place: every poll opened together, then every count read together. The
//   count chain's round trips for the four polls are measured and printed (EFS_ROWS_REPORT=<file>
//   also writes them as JSON), and held to a ceiling.
// - A press on a row selects it: the Selected item shows that poll.
//
// Live only: replay has no transcript of the second chain (the page reaches it directly).

import { writeFileSync } from 'node:fs';
import { type Page, type Request, test } from '@playwright/test';
import { type LocalCountChainRun, startLocalCountChain } from '../../tools/dev/count-chain.ts';
import { CHAIN_IDS } from '../../tools/dev/identity.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect, objectLink } from './edit-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

const PACK = new URL('./governance-pack/', import.meta.url).pathname;
const LABEL = 'Count chain (Local)';
const REPORT = process.env.EFS_ROWS_REPORT;

test.skip(CHAIN_MODE !== 'live', 'live only: the second chain is not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'the live chain runs in Chromium only');

const configFor = (counts: LocalCountChainRun) => ({
  ...TEST_CONFIG,
  countNetworks: [
    {
      id: 'count-local',
      label: LABEL,
      chainId: counts.chainId,
      rpcs: [{ url: `${counts.rpcUrl}/`, label: 'Second anvil' }],
      nativeCurrency: { name: 'Count', symbol: 'CNT', decimals: 18 },
    },
  ],
});

const rows = (page: Page) => page.locator('efs-files-poll-row');
const row = (page: Page, name: string) =>
  rows(page).filter({ has: page.locator('.efs-poll-row-file', { hasText: name }) });

/** The JSON-RPC calls in one request: one, or a batch. */
function callsIn(request: Request): string[] {
  try {
    const body = JSON.parse(request.postData() ?? 'null') as unknown;
    return (Array.isArray(body) ? body : [body]).map(
      (c) => (c as { method?: string })?.method ?? '?',
    );
  } catch {
    return [];
  }
}

test('Governance: four polls as rows, read together, the counts filling reserved lines', async ({
  page,
}) => {
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    'client-governance-rows',
    'A folder with four polls, all counted on a second local chain.',
  );
  let counts: LocalCountChainRun | undefined;
  try {
    counts = await startLocalCountChain({ chainId: CHAIN_IDS.first, ttlSeconds: 600 });
    await chain.seedPack(PACK, counts);
    await chain.attach(page);
    await serveConfig(page, configFor(counts));
    await serveDeployment(page, chain.deployment);
    await page.setViewportSize({ width: 1512, height: 860 });
    await page.goto(`./#/${objectLink(chain.ids['pack.four'] as string)}`);
    await booted(page);
    await expect(page.locator('wa-radio.efs-data-view[value="governance"]')).toBeVisible();
    // The Wiki's own setting reads (look, front page) are done before anything is counted.
    await expect(page.locator('efs-files-wiki .efs-front-page')).toContainText(
      'a short guide to this folder',
    );
    // The look's poll has no votes, so it sets nothing (James 2026-12-13): the app's look, once
    // the place's setting reader has counted it.
    await expect(
      page.locator('.efs-setting-reader efs-files-poll[data-decides="theme"] .efs-poll-decided'),
    ).toHaveText(/^No votes yet: this folder keeps the app.s look until someone votes\.$/);
    await expect(page.locator('.efs-area')).not.toHaveAttribute('data-efs-theme', /./);
    await chain.idle(500);

    // Every request from the press on: the count chain's, and the files chain's.
    const countUrl = counts.rpcUrl;
    const countTrips: string[][] = [];
    const fileTrips: string[][] = [];
    let measuring = true;
    page.on('request', (request) => {
      if (!measuring || request.method() !== 'POST') return;
      const url = request.url();
      if (url.startsWith(countUrl)) countTrips.push(callsIn(request));
      else if (/^(https:\/\/rpc\.example\.net|http:\/\/127\.0\.0\.1:8545)\//.test(url))
        fileTrips.push(callsIn(request));
    });
    // Each row's box, every frame, with its phase, until all four are counted.
    await page.evaluate(() => {
      type Sample = { phase: string; top: number; height: number }[];
      const samples: Sample[] = [];
      const w = window as unknown as { rowSamples: Sample[] };
      w.rowSamples = samples;
      const tick = () => {
        const all = [...document.querySelectorAll('efs-files-poll-row')];
        const sample = all.map((el) => {
          const button = el.querySelector('.efs-poll-row');
          const box = (button ?? el).getBoundingClientRect();
          return {
            phase: button?.getAttribute('data-phase') ?? 'none',
            top: Math.round(box.top * 10) / 10,
            height: Math.round(box.height * 10) / 10,
          };
        });
        samples.push(sample);
        const done = sample.length === 4 && sample.every((s) => s.phase === 'counted');
        if (!done && samples.length < 3000) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    const started = Date.now();
    await press(page.locator('wa-radio.efs-data-view[value="governance"]'));
    await expect(rows(page)).toHaveCount(4);
    for (const el of await rows(page).all())
      await expect(el.locator('.efs-poll-row')).toHaveAttribute('data-phase', 'counted', {
        timeout: 60_000,
      });
    const took = Date.now() - started;
    await chain.idle(500);
    measuring = false;

    // What each row says.
    const wiki = row(page, 'wiki.poll.json');
    await expect(wiki.locator('.efs-poll-row-title')).toHaveText(
      'Which page should greet visitors?',
    );
    await expect(wiki.locator('.efs-poll-row-sets')).toHaveText(/^Sets the front page · 1 vote$/);
    await expect(wiki.locator('.efs-poll-row-lead')).toHaveText(/^Leading: \W*Guide\W*$/);
    await expect(wiki.locator('.efs-poll-row-gate')).toHaveText('Test');
    const look = row(page, 'view.poll.json');
    await expect(look.locator('.efs-poll-row-sets')).toHaveText(/^Sets the look · \W*0\W* votes$/);
    // No votes: nothing leads, and the row says what that means for the look.
    await expect(look.locator('.efs-poll-row-lead')).toHaveText(
      /^No votes yet: this folder keeps the app.s look until someone votes\.$/,
    );
    const lunch = row(page, 'lunch.poll.json');
    await expect(lunch.locator('.efs-poll-row-sets')).toHaveText(/^A question · \W*2\W* votes$/);
    await expect(lunch.locator('.efs-poll-row-lead')).toHaveText(/^Leading: \W*Noodles\W*$/);
    await expect(row(page, 'colour.poll.json').locator('.efs-poll-row-lead')).toHaveText(
      /^Leading: \W*Orange\W*$/,
    );
    // No vote read without a wallet: nobody's "You voted".
    await expect(page.locator('.efs-poll-row-voted')).toHaveCount(0);

    // Nothing moved when the counts arrived: once every row has its question, no row's top or
    // height changes again (the question itself may wrap when it arrives).
    const samples = await page.evaluate(
      () =>
        (window as unknown as { rowSamples: { phase: string; top: number; height: number }[][] })
          .rowSamples,
    );
    const opened = samples.filter((s) => s.length === 4 && s.every((r) => r.phase !== 'reading'));
    expect(opened.length).toBeGreaterThan(0);
    const counting = opened.filter((s) => s.some((r) => r.phase !== 'counted'));
    const first = opened[0] as { top: number; height: number }[];
    for (const s of opened)
      expect(
        s.map((r) => [r.top, r.height]),
        'no row moves or grows between its question and its counts',
      ).toEqual(first.map((r) => [r.top, r.height]));

    // The count chain's round trips for the four polls (beyond the files' own).
    const countCalls = countTrips.flat();
    const fileCalls = fileTrips.flat();
    const report = {
      polls: 4,
      countChain: {
        roundTrips: countTrips.length,
        calls: countCalls.length,
        methods: tally(countCalls),
      },
      filesChain: {
        roundTrips: fileTrips.length,
        calls: fileCalls.length,
        methods: tally(fileCalls),
      },
      framesSampled: samples.length,
      framesWhileCounting: counting.length,
      msToCounted: took,
    };
    console.log(`governance rows: ${JSON.stringify(report)}`);
    if (REPORT) writeFileSync(REPORT, `${JSON.stringify(report, null, 2)}\n`);
    // One read for the place: not four polls' worth of separate reads each.
    expect(countTrips.length).toBeLessThanOrEqual(7 * report.polls);
    chain.step('Four rows, read together; nothing moves when the counts arrive');

    // A press on a row selects it.
    await press(lunch.locator('.efs-poll-row'));
    await expect(lunch.locator('.efs-poll-row')).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('.efs-selected-drawn efs-files-poll .efs-poll-title')).toHaveText(
      /Where should the team have lunch/,
    );
    await expect(page.locator('.efs-selected-drawn efs-files-poll .efs-poll-decided')).toHaveText(
      /^Tied: the first listed leads \(\W*Noodles\W*\)\.$/,
    );
    await page.screenshot({ path: test.info().outputPath('governance-rows-1512.png') });
    expect(chain.walletCalls).toEqual([]);
    chain.step('A row selects its poll');
  } finally {
    counts?.stop();
    await chain.finish();
  }
});

function tally(methods: readonly string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const m of methods) out[m] = (out[m] ?? 0) + 1;
  return out;
}

// The front-page poll's "what it did" line never navigates (lead 2026-12-12): it brings the Wiki
// forward and focuses its front-page line. At 1512 px the Wiki is beside the poll: scrolled into
// view and focused. At 390 px it is a tab: the Wiki tab comes to the front.
test('a front-page vote says what it did; its line brings the Wiki forward and focuses it, at 1512 and 390 px', async ({
  page,
}) => {
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    'client-governance-show-wiki',
    'The four-poll folder counted on the files chain; anvil #6, let into the TEST gate, votes Welcome in the front-page poll.',
  );
  try {
    await chain.seedPack(PACK);
    await chain.testPollGate();
    await chain.attach(page);
    await serveConfig(page, TEST_CONFIG);
    await serveDeployment(page, chain.deployment);
    await page.setViewportSize({ width: 1512, height: 860 });
    await page.goto(`./#/${objectLink(chain.ids['pack.four'] as string)}`);
    await booted(page);
    // The Wiki's one vote line (front-page.ts), and the page the vote picked under it.
    const front = page.locator('efs-files-wiki .efs-vote-line');
    const chosen = page.locator('efs-files-wiki .efs-front-page');
    await expect(front).toHaveAttribute('data-state', 'chosen');
    await expect(chosen).toContainText('a short guide to this folder');
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(/Your wallet is on/);
    await page.keyboard.press('Escape');
    await press(page.locator('wa-radio.efs-data-view[value="governance"]'));
    await press(row(page, 'wiki.poll.json').locator('.efs-poll-row'));
    const poll = page.locator('.efs-selected-drawn efs-files-poll');
    await expect(poll.locator('.efs-poll-title')).toHaveText('Which page should greet visitors?');
    // Beside the vote, the rules it is under.
    await expect(poll.locator('.efs-poll-rules')).toHaveText(
      'Test poll: anyone can be let in; its votes are not people. Public. You can change or withdraw it.',
    );
    // Welcome ties Guide 1-1: the first listed (Welcome) becomes the front page.
    await press(poll.locator('.efs-poll-choice[data-index="0"] wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    // Alone on its line in the review, the mark has its noun: a bare "Test" reads as the network's.
    await expect(review.locator('.efs-poll-mark-review')).toHaveText('Test poll');
    await press(review.locator('wa-button.efs-poll-send'));
    const outcome = poll.locator('.efs-poll-outcome');
    await expect(outcome).toContainText('Your vote is counted.');
    const show = outcome.locator('button.efs-poll-effect-show');
    await expect(show).toHaveText(/front page is now \W*Welcome\W*/);
    await expect(outcome.locator('.efs-poll-effect a')).toHaveCount(0);
    await expect(chosen).toContainText('The first page a visitor sees');
    // The row heard of the vote: its count moved with no reload.
    await expect(row(page, 'wiki.poll.json').locator('.efs-poll-row-votes')).toHaveText(
      /^\W*2\W* votes$/,
    );
    const url = page.url();
    await press(show);
    await expect(front).toBeFocused();
    await expect(front).toBeInViewport();
    expect(page.url()).toBe(url);
    chain.step('1512 px: the line focuses the Wiki’s front page line, no navigation');

    // 390 px: the Wiki is a tab behind the Selected item; the line brings it to the front.
    await page.setViewportSize({ width: 390, height: 844 });
    const tab = page.getByRole('tab', { name: 'Selected item' });
    await expect(tab).toBeVisible();
    await press(tab);
    await expect(show).toBeVisible();
    await press(show);
    await expect(page.getByRole('tab', { name: 'Wiki' })).toHaveAttribute('aria-selected', 'true');
    await expect(front).toBeFocused();
    expect(page.url()).toBe(url);
    chain.step('390 px: the line fronts the Wiki tab and focuses its front page line');
  } finally {
    await chain.finish();
  }
});
