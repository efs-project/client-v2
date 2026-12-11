// A folder's front-page poll in the real app (wiki.poll.json, docs/design/file-operations.md): the
// voted page shows in the Wiki in the README's place, with one chrome line saying it was chosen by
// vote (the question linked to the poll in Governance, and the page's own link); Plain view shows
// the README; a folder whose wiki.poll.json isn't a poll shows its README and says so. The rules
// themselves are unit-tested (front-page.test.ts, poll-model.test.ts, polls.test.ts).
//
// The pack (tests/e2e/front-page-pack/) is seeded from Node as the two editors, the poll contracts
// included (local chain only). Live only until its transcript is recorded (the lead records it):
// replay skips while tests/e2e/transcripts/client-front-page.json doesn't exist.

import { existsSync, mkdirSync } from 'node:fs';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect as baseExpect, objectLink } from './edit-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment } from './support.ts';

const PACK = new URL('./front-page-pack/', import.meta.url).pathname;
const CASE = 'client-front-page';
const expect = CHAIN_MODE === 'record' ? baseExpect.configure({ timeout: 180_000 }) : baseExpect;
/** EFS_FRONT_SHOTS=<dir>: screenshots of the Wiki pane at 1440 px go there (the report's). */
const SHOTS = process.env.EFS_FRONT_SHOTS;

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);
test.skip(
  CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${CASE}.json`),
  'not recorded yet: live only until the lead records its transcript',
);

const area = (page: Page) => page.locator('efs-files-folder-view');
const line = (page: Page) => page.locator('efs-files-wiki .efs-front-line');
const plainSwitch = (page: Page) =>
  page.locator('.efs-view-plain').getByRole('checkbox', { name: 'Plain view' });

async function open(page: Page, chain: TestChain, folder: string): Promise<void> {
  await page.goto(`./#/${objectLink(chain.ids[`pack.${folder}`] as string)}`);
  await booted(page);
  await press(page.getByRole('tab', { name: 'Wiki' }));
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('the voted front page shows in the README’s place, said in chrome; Plain view and a broken poll show the README', async ({
  page,
}) => {
  test.setTimeout(Math.max(120_000, test.info().timeout));
  const chain = await testChain(
    CASE,
    'A folder with a front-page poll (TEST gate, one vote for Guide), and one whose wiki.poll.json is not a poll.',
  );
  try {
    await chain.seedPack(PACK);
    chain.step(
      'Editor A seeds two folders: a front-page poll with Editor B’s vote, and a broken one',
    );
    await chain.attach(page);
    await serveConfig(page);
    await serveDeployment(page, chain.deployment);
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, chain, 'voted');

    // The vote's winner (Guide, not the first choice) in the README's place, formatted as the
    // README is, inside the folder's own area; the line is in chrome.
    await expect(line(page)).toHaveAttribute('data-front', 'page');
    await expect(line(page)).toContainText(/Front page:.*Guide.*chosen by vote in the poll/);
    await expect(line(page).locator('.efs-front-poll')).toHaveText(
      'Which page should greet visitors?',
    );
    await expect(line(page).locator('.efs-front-page-link')).toHaveAttribute('href', /~efs\/v\//);
    await expect(area(page).locator('.efs-front-page .efs-readme-body')).toContainText(
      'The page the vote picked',
    );
    await expect(area(page)).not.toContainText('The README');
    expect(
      await page.evaluate(
        () =>
          !document
            .querySelector('efs-files-folder-view')
            ?.contains(document.querySelector('.efs-front-line')),
      ),
    ).toBe(true);
    // The poll in Governance: what it decides, with its count.
    const poll = page.getByRole('region', { name: 'Poll: front page' });
    await expect(poll.locator('.efs-poll-decides')).toHaveText("This folder's front page");
    await expect(poll.locator('.efs-poll-decided')).toContainText(
      "The choice with the most votes is this folder's front page.",
    );
    await shot(page, 'front-page-voted-1440');
    chain.step('Guide, voted, is the front page; the line names the question and links both');

    // Where Governance is a tab (1024 px), the question opens it. The resize only moves the panes:
    // no poll is read again, so the Wiki's theme stays as it was the whole time. (A move used to
    // read both polls again: "Reading the theme…" for a moment, two rows tall, then one, and the
    // line jumped 25 px between Firefox's mousedown and mouseup; the click was lost, 2026-12-11.)
    await expect(page.locator('efs-files-wiki .efs-view-bar')).toHaveAttribute(
      'data-phase',
      'themed',
    );
    await page.evaluate(() => {
      const seen: string[] = [];
      const wiki = document.querySelector('efs-files-wiki') as Node;
      const observer = new MutationObserver(() => {
        const bar = document.querySelector('efs-files-wiki .efs-view-bar');
        seen.push(bar?.getAttribute('data-phase') ?? 'gone');
      });
      observer.observe(wiki, { subtree: true, childList: true, attributeFilter: ['data-phase'] });
      (window as unknown as { lookSeen: () => string[] }).lookSeen = () => {
        observer.disconnect();
        return seen;
      };
    });
    await page.setViewportSize({ width: 1024, height: 768 });
    await press(page.getByRole('tab', { name: 'Wiki' }));
    await press(line(page).locator('.efs-front-poll'));
    await expect(page.getByRole('tab', { name: 'Governance' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(poll).toBeVisible();
    const lookSeen = await page.evaluate(() =>
      (window as unknown as { lookSeen: () => string[] }).lookSeen(),
    );
    expect(lookSeen.filter((phase) => phase !== 'themed')).toEqual([]);
    await page.setViewportSize({ width: 1440, height: 900 });
    chain.step('The question in the line brings the poll in Governance forward');

    // Where Governance is already on screen (1512 px), the front-page poll sits below the look's:
    // the question scrolls it into view and focuses its heading.
    // The window is made shorter than where that poll's heading starts, measured, so it is off
    // screen in every engine (fonts differ: at 1512×700 WebKit fits both polls).
    await page.setViewportSize({ width: 1512, height: 900 });
    const title = poll.locator('.efs-poll-title');
    await expect(page.locator('efs-pane-host .efs-pane[data-view="governance"]')).toBeVisible();
    const top = await title.evaluate((el) => {
      // Governance scrolled to its start (an earlier step may have scrolled it).
      for (let at = el.parentElement; at; at = at.parentElement) at.scrollTop = 0;
      return el.getBoundingClientRect().top;
    });
    await page.setViewportSize({ width: 1512, height: Math.min(700, Math.floor(top) - 40) });
    await expect(title).not.toBeInViewport();
    await press(line(page).locator('.efs-front-poll'));
    await expect(title).toBeFocused();
    await expect(title).toBeInViewport();
    await page.setViewportSize({ width: 1440, height: 900 });
    chain.step('With Governance on screen, the question brings the front-page poll into view');

    // Plain view: the README, said so; nothing sent, no wallet.
    await press(page.getByRole('tab', { name: 'Wiki' }));
    await plainSwitch(page).check();
    await expect(line(page)).toHaveAttribute('data-front', 'plain');
    await expect(area(page).locator('.efs-readme-body')).toContainText('The README');
    await expect(area(page).locator('.efs-front-page')).toHaveCount(0);
    await plainSwitch(page).uncheck();
    await expect(line(page)).toHaveAttribute('data-front', 'page');
    chain.step('Plain view shows the README');

    // Another window votes (from Node: a fifth account for Welcome, a 1-1 tie, so the first
    // choice wins). Back on this window, the poll is read again with no reload; Guide stays shown
    // while it is read (never the README or a spinner), then Welcome replaces it. The reader is on
    // the Overview tab: a change nobody here caused moves no tab, focus or scroll (PM 2026-12-10);
    // only Governance's "Shown now" moves.
    await press(page.getByRole('tab', { name: 'Overview' }));
    const focusedBefore = await page.evaluate(() => document.activeElement?.outerHTML ?? '');
    await expect(poll.locator('.efs-poll-choice', { hasText: 'Shown now' })).toContainText('Guide');
    await expect(
      page.locator('efs-files-poll[data-decides="look"] .efs-poll-choice', {
        hasText: 'Shown now',
      }),
    ).toContainText('Framed');
    await chain.actAs?.(5, async ({ efs, account, rpc, wallet }) => {
      const [bio, { allowInTestGate }] = await Promise.all([
        import('@efs/sdk/integrations/biomapper'),
        import('../../tools/seed/poll/contracts.ts'),
      ]);
      const author = ((await rpc('eth_accounts')) as string[])[1]?.toLowerCase() as string;
      // The front page: Welcome (a 1-1 tie, the first choice). The look: Plain (1-0 over Framed).
      for (const [id, choice] of [
        ['pack.wiki-poll', 0],
        ['pack.view-poll', 1],
      ] as const) {
        const opened = await bio.openPoll(efs, { kind: 'file', subject: chain.ids[id] } as never, {
          lens: efs.lens.from([author as never]),
        });
        if (opened.status !== 'PRESENT') throw new Error(`openPoll: ${opened.status}`);
        const count = opened.poll.poll.count as { kind: string; scope?: string };
        if (count.kind === 'counter' && count.scope)
          await allowInTestGate(rpc, wallet, account, count.scope, account);
        const planned = await bio.planVote(efs, {
          account: account as never,
          poll: opened.poll,
          choice,
        });
        if (planned.status !== 'PLANNED') throw new Error(`planVote: ${planned.status}`);
        const sent = await bio.sendVote(efs, wallet as never, planned.plan);
        if (sent.status !== 'COMMITTED') throw new Error(`sendVote: ${sent.status}`);
      }
    });
    await expect(line(page)).toContainText(/Front page:.*Guide/);
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { frontSeen: string[] }).frontSeen = seen;
      new MutationObserver(() => {
        const at = document.querySelector('efs-files-wiki .efs-front-line');
        seen.push(at?.getAttribute('data-front') ?? 'gone');
      }).observe(document.querySelector('efs-files-wiki') as Node, {
        subtree: true,
        childList: true,
        attributes: true,
      });
      window.dispatchEvent(new Event('focus'));
    });
    await expect(line(page)).toContainText(/Front page:.*Welcome/);
    await expect(poll.locator('.efs-poll-choice', { hasText: 'Shown now' })).toContainText(
      'Welcome',
    );
    const look = page.locator('efs-files-poll[data-decides="look"]');
    await expect(look.locator('.efs-poll-choice', { hasText: 'Shown now' })).toContainText('Plain');
    await expect(area(page).locator('.efs-front-page .efs-readme-body')).toContainText(
      'The first page a visitor sees',
    );
    const seen = await page.evaluate(
      () => (window as unknown as { frontSeen: string[] }).frontSeen,
    );
    expect(seen.filter((s) => s !== 'page')).toEqual([]);
    await expect(page.getByRole('tab', { name: 'Overview' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(await page.evaluate(() => document.activeElement?.outerHTML ?? '')).toBe(focusedBefore);
    chain.step('Another window’s vote shows on coming back to this one: no flash, no tab moved');

    // The Welcome page's long heading wraps to the Wiki at 1280 and 1512 px: nothing in the
    // folder's area is wider than its box, and the page doesn't scroll sideways.
    await press(page.getByRole('tab', { name: 'Wiki' }));
    for (const width of [1280, 1512]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(
        area(page)
          .locator('.efs-front-page')
          .getByText(/^Welcome-to-this-folder/),
      ).toBeVisible();
      await expect
        .poll(() =>
          page.evaluate(() => {
            const host = document.querySelector('efs-files-folder-view');
            const view = host?.shadowRoot?.querySelector('.efs-view');
            if (!host || !view) return 'missing';
            return (
              host.scrollWidth > host.clientWidth ||
              view.scrollWidth > view.clientWidth ||
              document.documentElement.scrollWidth > document.documentElement.clientWidth
            );
          }),
        )
        .toBe(false);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    chain.step('The Welcome page’s long heading wraps to the Wiki at 1280 and 1512 px');

    // A wiki.poll.json that isn't a poll: the README, and the line that it couldn't be read.
    await open(page, chain, 'broken');
    await expect(line(page)).toHaveAttribute('data-front', 'poll-unreadable');
    await expect(line(page)).toContainText(
      "This folder's front-page poll couldn't be read, so its README is shown.",
    );
    await expect(area(page).locator('.efs-readme-body')).toContainText('The README');
    await expect(area(page).locator('.efs-front-page')).toHaveCount(0);
    await shot(page, 'front-page-unreadable-1440');
    chain.step('A broken front-page poll: the README, and the line saying so');
    expect(chain.walletCalls).toEqual([]);
  } finally {
    await chain.finish();
  }
});
