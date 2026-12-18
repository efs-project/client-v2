// A poll's tally (poll-choices.ts, poll-tally.ts), in every browser, on a page that runs the
// client's own choices view with the built stylesheet and its exact Content Security Policy
// (poll-harness/). No chain: the counts are plain numbers, as pollResult would give them.
//
// - One mark per vote; the leader's marks in the accent (the brand fill), the others not; the
//   person's own mark ringed; the number and the percent in words beside each; the marks hidden
//   from assistive technology (the words say the same).
// - Past 40 votes for any choice, every choice is a bar as wide as its share; 40 is still marks.
// - A tie names the choice that applies and why, in one line, and "Leading" shows once; so with
//   no votes (the first choice).
// - New marks grow in; under prefers-reduced-motion they don't.
// - Two choices with one caption (issue 120): each shows what tells it apart (its revision or
//   value, shortened), quietly, after its caption; distinct captions show nothing more.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { pollHarnessScript } from './poll-harness/build.ts';
import type { Draw } from './poll-harness/entry.ts';

const DIST = process.env.EFS_DIST ?? 'apps/web/dist';
const HARNESS = '/__poll-harness/';

function builtHead(): { css: string; csp: string } {
  const index = readFileSync(join(DIST, 'index.html'), 'utf8');
  const css = index.match(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"/)?.[1];
  const csp = index.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1];
  if (!css || !csp) throw new Error(`no stylesheet or CSP in ${DIST}/index.html`);
  return { css, csp };
}

/** The harness, at the Selected item pane's width at 1512 px (about 28rem), under the built CSP. */
async function open(page: Page): Promise<void> {
  const head = builtHead();
  const script = await pollHarnessScript();
  const stylesheet = readFileSync(join(DIST, head.css), 'utf8');
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return route.abort();
    if (url.pathname === `${HARNESS}index.html`)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html lang="en" class="wa-theme-default wa-light"><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${head.csp}" />
<link rel="stylesheet" href="../${head.css}" />
<link rel="stylesheet" href="./harness.css" />
<script type="module" src="./harness.js"></script></head>
<body><section id="panel" class="wa-stack wa-gap-l efs-poll"><div id="body" class="wa-stack wa-gap-s efs-poll-body"></div></section><span id="accent"></span></body></html>`,
      });
    // The panel's width, and a probe painted with the accent token, to compare colours against.
    if (url.pathname === `${HARNESS}harness.css`)
      return route.fulfill({
        contentType: 'text/css; charset=utf-8',
        body: `#panel { inline-size: 28rem; padding: 1rem; }
          #accent { display: block; inline-size: 1px; block-size: 1px;
            background-color: var(--wa-color-brand-fill-loud); }`,
      });
    if (url.pathname === `${HARNESS}harness.js`)
      return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script });
    if (url.pathname === `/${head.css}`)
      return route.fulfill({ contentType: 'text/css; charset=utf-8', body: stylesheet });
    return route.continue();
  });
  await page.setViewportSize({ width: 1512, height: 860 });
  await page.goto(`${HARNESS}index.html`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-harness', 'ready');
}

const draw = (page: Page, d: Draw, key?: string) =>
  page.evaluate(([d, key]) => window.efsPoll.draw(d, key), [d, key] as const);

const THEMES = [
  { label: 'Paper', target: '0x01' },
  { label: 'Dawn gradient' },
  { label: 'Night grid' },
];
const choice = (page: Page, i: number) => page.locator(`.efs-poll-choice[data-index="${i}"]`);
const bg = (l: Locator) => l.evaluate((el) => getComputedStyle(el).backgroundColor);
const accent = (page: Page) => bg(page.locator('#accent'));

test('one mark per vote: the leader’s in the accent, yours ringed, the number and percent in words', async ({
  page,
}) => {
  await open(page);
  await draw(page, {
    choices: THEMES,
    counts: [4, 3, 1],
    winner: 0,
    decidedBy: 'votes',
    mine: 1,
    setting: true,
    gate: 'VERIFIED_HUMANS',
  });
  for (const [i, n] of [4, 3, 1].entries())
    await expect(choice(page, i).locator('.efs-tally-mark')).toHaveCount(n);
  // The words beside each tally: the number and the percent (bidi isolates around each value).
  await expect(choice(page, 0).locator('.efs-poll-count')).toHaveText(/^\W*4\W* votes, \W*50\W*%$/);
  await expect(choice(page, 1).locator('.efs-poll-count')).toHaveText(/^\W*3\W* votes, \W*38\W*%$/);
  await expect(choice(page, 2).locator('.efs-poll-count')).toHaveText(/^1 vote, \W*13\W*%$/);
  const count = choice(page, 0).locator('.efs-poll-count');
  expect(await count.evaluate((el) => getComputedStyle(el).fontVariantNumeric)).toContain(
    'tabular-nums',
  );
  // The leader's marks in the accent; the others never.
  const brand = await accent(page);
  for (const mark of await choice(page, 0).locator('.efs-tally-mark').all())
    expect(await bg(mark)).toBe(brand);
  for (const i of [1, 2])
    for (const mark of await choice(page, i).locator('.efs-tally-mark').all())
      expect(await bg(mark)).not.toBe(brand);
  // "Leading" and "Your vote" are words; one Leading. Your mark: the last of your choice's, ringed.
  await expect(page.locator('.efs-poll-leading')).toHaveCount(1);
  await expect(choice(page, 0).locator('.efs-poll-leading')).toHaveText('Leading');
  await expect(choice(page, 1).locator('.efs-poll-yours')).toHaveText(/Your vote/);
  await expect(choice(page, 1).locator('.efs-poll-vote')).toHaveCount(0);
  await expect(choice(page, 0).locator('.efs-poll-vote')).toHaveCount(1);
  const mine = page.locator('.efs-tally-mark[data-mine]');
  await expect(mine).toHaveCount(1);
  await expect(choice(page, 1).locator('.efs-tally-mark').last()).toHaveAttribute('data-mine', '');
  expect(await mine.evaluate((el) => getComputedStyle(el).boxShadow)).not.toBe('none');
  // The marks are a picture of the words: hidden from assistive technology.
  for (const tally of await page.locator('.efs-poll-tally').all())
    await expect(tally).toHaveAttribute('aria-hidden', 'true');
  // A choice that stands for a file links to it.
  await expect(choice(page, 0).locator('a.efs-poll-label')).toHaveAttribute('href', '#/0x01');
  await expect(choice(page, 1).locator('a.efs-poll-label')).toHaveCount(0);
  // The total, as people on a verified-humans gate; the most votes decide it: no tie line.
  await expect(page.locator('.efs-poll-total')).toHaveText(
    /^\W*8\W* verified humans have voted, one vote each\.$/,
  );
  await expect(page.locator('.efs-poll-decided')).toHaveCount(0);
  // The rows start where the lines around them start: no list indent.
  const left = (sel: string) =>
    page
      .locator(sel)
      .first()
      .evaluate((el) => Math.round(el.getBoundingClientRect().left));
  expect(await left('.efs-poll-choice-head')).toBe(await left('.efs-poll-total'));
  // The label has the row's full width (line 1); the action ends the count's line (line 3), at
  // the pane's floor width too (PM 2026-12-12: "Start here" broke beside the button).
  for (const width of ['28rem', '20rem']) {
    await page.evaluate(
      (w) => document.getElementById('panel')?.style.setProperty('inline-size', w),
      width,
    );
    const boxes = await choice(page, 0).evaluate((li) => {
      const box = (sel: string) => li.querySelector(sel)?.getBoundingClientRect();
      return {
        row: li.getBoundingClientRect(),
        head: box('.efs-poll-choice-head'),
        count: box('.efs-poll-count'),
        act: box('.efs-poll-choice-act'),
      };
    });
    expect(Math.round(boxes.head?.width ?? 0), width).toBe(Math.round(boxes.row.width));
    expect(boxes.act && boxes.count && boxes.act.top < boxes.count.bottom, width).toBe(true);
    expect(boxes.act && boxes.count && boxes.act.bottom > boxes.count.top, width).toBe(true);
    expect(Math.round((boxes.act?.right ?? 0) - boxes.row.right), width).toBe(0);
    expect((boxes.head?.bottom ?? 0) <= (boxes.count?.top ?? 0), width).toBe(true);
  }
});

test('past 40 votes for a choice, every choice is a proportional bar; 40 is still marks', async ({
  page,
}) => {
  await open(page);
  // No transition: the bars are measured at their final width.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const at = (counts: number[]) =>
    draw(page, {
      choices: THEMES,
      counts,
      winner: 0,
      decidedBy: 'votes',
      mine: 2,
      setting: true,
      gate: 'TEST',
    });
  await at([40, 10, 0]);
  await expect(page.locator('.efs-poll-choices')).toHaveAttribute('data-look', 'marks');
  await expect(choice(page, 0).locator('.efs-tally-mark')).toHaveCount(40);
  await expect(page.locator('.efs-tally-bar')).toHaveCount(0);

  await at([41, 9, 50]);
  await expect(page.locator('.efs-poll-choices')).toHaveAttribute('data-look', 'bars');
  await expect(page.locator('.efs-tally-mark')).toHaveCount(0);
  await expect(page.locator('.efs-tally-bar')).toHaveCount(3);
  // Each bar's fill is its share of all votes (41, 9 and 50 of 100), the words beside it the same.
  const share = (i: number) =>
    choice(page, i)
      .locator('.efs-tally-fill')
      .evaluate((el) => {
        const track = el.parentElement?.getBoundingClientRect().width ?? 0;
        return track > 0 ? el.getBoundingClientRect().width / track : -1;
      });
  await expect.poll(() => share(0)).toBeCloseTo(0.41, 2);
  await expect.poll(() => share(1)).toBeCloseTo(0.09, 2);
  await expect.poll(() => share(2)).toBeCloseTo(0.5, 2);
  await expect(choice(page, 0).locator('.efs-poll-count')).toHaveText(
    /^\W*41\W* votes, \W*41\W*%$/,
  );
  // The leader's bar in the accent; yours (Night grid) ringed.
  expect(await bg(choice(page, 0).locator('.efs-tally-fill'))).toBe(await accent(page));
  expect(await bg(choice(page, 2).locator('.efs-tally-fill'))).not.toBe(await accent(page));
  await expect(choice(page, 2).locator('.efs-tally-fill')).toHaveAttribute('data-mine', '');
  // A test gate's votes are never said to be people's.
  await expect(page.locator('.efs-poll-total')).not.toContainText(/human/);
});

test('a tie says in one line that the first listed applies, and which; never two Leading; no votes, the same', async ({
  page,
}) => {
  await open(page);
  await draw(page, {
    choices: THEMES,
    counts: [1, 2, 2],
    winner: 1,
    decidedBy: 'tie',
    setting: true,
    gate: 'TEST',
  });
  await expect(page.locator('.efs-poll-leading')).toHaveCount(1);
  await expect(choice(page, 1).locator('.efs-poll-leading')).toBeVisible();
  await expect(choice(page, 2).locator('.efs-poll-leading')).toHaveCount(0);
  await expect(page.locator('.efs-poll-decided')).toHaveText(
    /^Tied: the first listed applies \(\W*Dawn gradient\W*\)\.$/,
  );
  // The tied runner-up's marks aren't the leader's colour.
  const brand = await accent(page);
  expect(await bg(choice(page, 2).locator('.efs-tally-mark').first())).not.toBe(brand);

  // A plain poll's leader only leads.
  await draw(page, {
    choices: THEMES,
    counts: [1, 2, 2],
    winner: 1,
    decidedBy: 'tie',
    setting: false,
    gate: 'TEST',
  });
  await expect(page.locator('.efs-poll-decided')).toHaveText(
    /^Tied: the first listed leads \(\W*Dawn gradient\W*\)\.$/,
  );

  // No votes: the first choice, said so; one Leading; no total line.
  await draw(page, {
    choices: THEMES,
    counts: [0, 0, 0],
    winner: 0,
    decidedBy: 'no-votes',
    setting: true,
    gate: 'TEST',
  });
  await expect(page.locator('.efs-poll-leading')).toHaveCount(1);
  await expect(choice(page, 0).locator('.efs-poll-leading')).toBeVisible();
  await expect(page.locator('.efs-poll-decided')).toHaveText(
    /^No votes yet: the first listed applies \(\W*Paper\W*\)\.$/,
  );
  await expect(page.locator('.efs-poll-total')).toHaveCount(0);
  await expect(page.locator('.efs-poll-count').first()).toHaveText(/^\W*0\W* votes, \W*0\W*%$/);
});

test('a new mark grows in; under prefers-reduced-motion it appears at once', async ({ page }) => {
  await open(page);
  const base: Draw = {
    choices: THEMES,
    counts: [3, 3, 2],
    winner: 0,
    decidedBy: 'tie',
    setting: true,
    gate: 'TEST',
  };
  await draw(page, base);
  // The first draw grows nothing.
  await expect(page.locator('.efs-tally-mark[data-new]')).toHaveCount(0);
  await draw(page, { ...base, counts: [3, 4, 2], winner: 1, decidedBy: 'votes', mine: 1 });
  const grown = choice(page, 1).locator('.efs-tally-mark[data-new]');
  await expect(grown).toHaveCount(1);
  expect(await grown.evaluate((el) => getComputedStyle(el).animationName)).toBe('efs-tally-grow');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await draw(page, { ...base, counts: [3, 5, 2], winner: 1, decidedBy: 'votes', mine: 1 });
  const still = choice(page, 1).locator('.efs-tally-mark[data-new]');
  await expect(still).toHaveCount(1);
  expect(await still.evaluate((el) => getComputedStyle(el).animationName)).toBe('none');
});

test('two choices with one caption: each shows its revision or value, shortened; others nothing', async ({
  page,
}, testInfo) => {
  await open(page);
  const A = `0x${'a1'.repeat(32)}`;
  const B = `0x${'b2'.repeat(32)}`;
  await draw(page, {
    choices: [
      { label: 'Paper', target: '0x01' },
      { label: 'Community', target: A },
      { label: 'Community', target: B },
    ],
    counts: [1, 2, 2],
    winner: 1,
    decidedBy: 'votes',
    mine: 2,
    setting: true,
    gate: 'TEST',
  });
  await expect(choice(page, 0).locator('.efs-poll-tell')).toHaveCount(0);
  await expect(choice(page, 1).locator('.efs-poll-tell')).toHaveText('0xa1a1…a1a1');
  await expect(choice(page, 2).locator('.efs-poll-tell')).toHaveText('0xb2b2…b2b2');
  // Data, not words to translate; quieter than the caption it follows, on the same line.
  const tell = choice(page, 1).locator('.efs-poll-tell code');
  await expect(tell).toHaveAttribute('translate', 'no');
  const [caption, told] = await Promise.all([
    choice(page, 1).locator('.efs-poll-label').boundingBox(),
    choice(page, 1).locator('.efs-poll-tell').boundingBox(),
  ]);
  expect(
    told && caption && Math.abs(told.y + told.height - (caption.y + caption.height)),
  ).toBeLessThan(8);
  await page.locator('#panel').screenshot({ path: testInfo.outputPath('same-caption-1.png') });

  // /2: the exact values; no value for one of them: their places in the list.
  await draw(page, {
    choices: [
      { label: 'Community', value: { kind: 'text', text: 'Red' } },
      { label: 'Community', value: { kind: 'text', text: 'Blue' } },
      { label: 'Night', value: { kind: 'text', text: 'Night' } },
    ],
    counts: [0, 0, 0],
    winner: 0,
    decidedBy: 'no-votes',
    setting: true,
    gate: 'TEST',
  });
  await expect(choice(page, 0).locator('.efs-poll-tell')).toHaveText('Red');
  await expect(choice(page, 1).locator('.efs-poll-tell')).toHaveText('Blue');
  await expect(choice(page, 2).locator('.efs-poll-tell')).toHaveCount(0);
  await draw(page, {
    choices: [{ label: 'Community', target: A }, { label: 'Community' }],
    counts: [0, 0],
    winner: 0,
    decidedBy: 'no-votes',
    setting: true,
    gate: 'TEST',
  });
  await expect(choice(page, 0).locator('.efs-poll-tell')).toHaveText(/^#\W*1\W*$/);
  await expect(choice(page, 1).locator('.efs-poll-tell')).toHaveText(/^#\W*2\W*$/);
  await page
    .locator('#panel')
    .screenshot({ path: testInfo.outputPath('same-caption-position.png') });
});
