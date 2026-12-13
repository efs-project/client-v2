// A folder's front-page poll in the real app (wiki.poll.json, docs/design/file-operations.md): the
// voted page shows in the Wiki in the README's place, with one chrome line under the Wiki's heading,
// "Chosen by vote · See the vote" (other words for a default, a tie, Plain view or a poll that
// can't be read), whose link selects the poll in the Governance View; Plain view shows the README;
// a folder whose wiki.poll.json isn't a poll shows its README and says so. The rules
// themselves are unit-tested (front-page.test.ts, poll-model.test.ts, polls.test.ts).
//
// The pack (tests/e2e/front-page-pack/) is seeded from Node as the two editors, the poll contracts
// included (local chain only). Live only until its transcript is recorded (the lead records it):
// replay skips while tests/e2e/transcripts/client-front-page.json doesn't exist.

import { existsSync, mkdirSync } from 'node:fs';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect as baseExpect, objectLink } from './edit-support.ts';
import { selectedPoll } from './folder-support.ts';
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
/** The Wiki's one vote line (wiki.ts #viewBar). */
const line = (page: Page) => page.locator('efs-files-wiki .efs-vote-line');
const plainSwitch = (page: Page) =>
  page.locator('.efs-view-plain').getByRole('switch', { name: 'Plain view' });
/**
 * Turns Plain view on or off as a person does: a press on the Web Awesome switch (its inner input
 * is visually hidden, so Playwright's check() never finds it actionable), then its state.
 */
async function setPlain(page: Page, on: boolean): Promise<void> {
  await press(page.locator('wa-switch.efs-view-plain'));
  if (on) await expect(plainSwitch(page)).toBeChecked();
  else await expect(plainSwitch(page)).not.toBeChecked();
}

async function open(page: Page, chain: TestChain, folder: string): Promise<void> {
  await page.goto(`./#/${objectLink(chain.ids[`pack.${folder}`] as string)}`);
  await booted(page);
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('the voted front page shows in the README’s place, one line saying so; See the vote selects the poll; Plain view and a broken poll show the README', async ({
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
    // README is, inside the folder's own area; the one line is in chrome, above it.
    await expect(line(page)).toHaveAttribute('data-decides', 'front-page');
    await expect(line(page)).toHaveAttribute('data-state', 'chosen');
    await expect(line(page)).toHaveText(/^\W*Chosen by vote\W*See the vote\W*$/);
    await expect(area(page).locator('.efs-front-page .efs-readme-body')).toContainText(
      'The page the vote picked',
    );
    await expect(area(page)).not.toContainText('The README');
    expect(
      await page.evaluate(
        () =>
          !document
            .querySelector('efs-files-folder-view')
            ?.contains(document.querySelector('.efs-vote-line')),
      ),
    ).toBe(true);
    await shot(page, 'front-page-voted-1440');
    chain.step('Guide, voted, is the front page; one line: Chosen by vote · See the vote');

    // See the vote: the poll, selected from the Governance View. Nothing is read again for it, so
    // the Wiki's look stays as it was the whole time: the app's own, since the look's poll has no
    // votes yet (James 2026-12-13: it sets nothing until someone votes).
    await expect(page.locator('efs-files-wiki .efs-view-bar')).toHaveAttribute(
      'data-phase',
      'none',
    );
    await expect(page.locator('.efs-area')).not.toHaveAttribute('data-efs-theme', /./);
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
    // The folder here is opened by its object link, which can't name the poll in it: See the vote
    // opens its Governance View, and the poll is one press away (a shared path's selects it:
    // data-views.spec.ts).
    const placeHash = new URL(page.url()).hash;
    await press(line(page).locator('a.efs-vote-see'));
    await expect.poll(() => new URL(page.url()).hash).toBe(`${placeHash};governance`);
    await press(
      page
        .locator('efs-files-listing .efs-entry')
        .filter({ has: page.locator('.efs-poll-row-file', { hasText: 'wiki.poll.json' }) })
        .locator('.efs-poll-row'),
    );
    await expect(
      page.locator('efs-files-data-views wa-radio.efs-data-view[data-view="governance"]'),
    ).toHaveAttribute('aria-checked', 'true');
    // The poll's panel: named by its question; what the winner does; Guide leads by votes (no
    // tie line).
    const poll = selectedPoll(page);
    await expect(
      page.getByRole('region', { name: 'Which page should greet visitors?' }),
    ).toBeVisible();
    await expect(poll.locator('.efs-poll-does')).toHaveText(
      "The winner becomes this folder's front page, right away.",
    );
    await expect(poll.locator('.efs-poll-decided')).toHaveCount(0);
    const lookSeen = await page.evaluate(() =>
      (window as unknown as { lookSeen: () => string[] }).lookSeen(),
    );
    expect(lookSeen.filter((phase) => phase !== 'none')).toEqual([]);
    chain.step('See the vote selects the front-page poll in the Governance View');

    // Plain view: the README, said so; nothing sent, no wallet.
    await setPlain(page, true);
    await expect(line(page)).toHaveAttribute('data-state', 'plain');
    await expect(area(page).locator('.efs-readme-body')).toContainText('The README');
    await expect(area(page).locator('.efs-front-page')).toHaveCount(0);
    await setPlain(page, false);
    await expect(line(page)).toHaveAttribute('data-state', 'chosen');
    chain.step('Plain view shows the README');

    // Another window votes (from Node: a fifth account for Welcome, a 1-1 tie, so the first
    // choice wins). Back on this window, the poll is read again with no reload; Guide stays shown
    // while it is read (never the README or a spinner), then Welcome replaces it. A change nobody
    // here caused moves no View, focus or scroll (PM 2026-12-10); only the poll's "Leading" moves.
    const focusedBefore = await page.evaluate(
      () =>
        (document.activeElement &&
          `${document.activeElement.tagName}.${document.activeElement.className}`) ??
        '',
    );
    const hashBefore = new URL(page.url()).hash;
    await expect(poll.locator('.efs-poll-choice[data-winner]')).toContainText('Guide');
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
    await expect(line(page)).toHaveAttribute('data-state', 'chosen');
    await page.evaluate(() => {
      const seen: string[] = [];
      (window as unknown as { frontSeen: string[] }).frontSeen = seen;
      // The line's state on each change in the Wiki: never reading, failed or the README between.
      new MutationObserver(() => {
        const at = document.querySelector('efs-files-wiki .efs-vote-line');
        seen.push(at?.getAttribute('data-state') ?? 'gone');
      }).observe(document.querySelector('efs-files-wiki') as Node, {
        subtree: true,
        childList: true,
        attributes: true,
      });
      window.dispatchEvent(new Event('blur'));
      window.dispatchEvent(new Event('focus'));
    });
    await expect(line(page)).toHaveAttribute('data-state', 'tie');
    await expect(line(page)).toContainText('A tied vote: its first choice');
    await expect(poll.locator('.efs-poll-choice[data-winner]')).toContainText('Welcome');
    await expect(area(page).locator('.efs-front-page .efs-readme-body')).toContainText(
      'The first page a visitor sees',
    );
    const seen = await page.evaluate(
      () => (window as unknown as { frontSeen: string[] }).frontSeen,
    );
    expect(seen.filter((s) => s !== 'chosen' && s !== 'tie')).toEqual([]);
    expect(new URL(page.url()).hash).toBe(hashBefore);
    expect(
      await page.evaluate(
        () =>
          (document.activeElement &&
            `${document.activeElement.tagName}.${document.activeElement.className}`) ??
          '',
      ),
    ).toBe(focusedBefore);
    chain.step('Another window’s vote shows on coming back to this one: no flash, nothing moved');

    // The Welcome page's long heading wraps to the Wiki at 1280 and 1512 px: nothing in the
    // folder's area is wider than its box, and the page doesn't scroll sideways.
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
    await expect(line(page)).toHaveAttribute('data-decides', 'front-page');
    await expect(line(page)).toHaveAttribute('data-state', 'failed');
    await expect(line(page)).toContainText(
      "The vote couldn't be read, so the folder is shown as it is",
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
