// A name link that finds nothing named so in the reader's view (PM 2026-12-11: an absence is never
// written into the address). On the humanode demo seed, whose site lens list is the two editors:
// the address stays the name link as given, the page says nothing is named that in this view and
// shows the path below it, and the answer is keyed on the reader's Lens, so a Connect answers it
// again with no further press. Back and Forward give the name link, never a place link.
//
// - A guest on a name nobody has (humanode/nobody.md): the address kept, the sentence, the path
//   below; Back to the page before, Forward to the name link.
// - humanode/getting-started, a registered place, typed without its slash: the lookup's answer
//   (resolvePath's ABSENT_PROVEN, the name's segment only) can't prove the place, so the address
//   is kept too. Copy link gives the name link while the listing's read of the place is held, and
//   the place link with its slash once that read proved it registered (PM 2026-12-11); at a place
//   nobody registered (nobody.md, x.md as a guest) it gives the name link.
// - Tim May (anvil #7, a dev persona outside the site's lens list) has saved humanode/x.md: a
//   reload on #/humanode/x.md as a guest keeps the address and says nothing is named x.md;
//   connecting as Tim May shows x.md in the Preview at the same address.
//
// Replay skips while tests/e2e/transcripts/client-name-not-found.json doesn't exist.

import { existsSync } from 'node:fs';
import { type Page, type Route, test } from '@playwright/test';
import { HUMANODE_CONTENT } from '../../tools/dev/humanode.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect as baseExpect, preview } from './edit-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

const CASE = 'client-name-not-found';
const expect = CHAIN_MODE === 'record' ? baseExpect.configure({ timeout: 180_000 }) : baseExpect;

/** The seed's curators (anvil #1 and #3): the site's lens list, as `pnpm demo:humanode` sets it. */
const EDITOR_A = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const EDITOR_B = '0x90f79bf6eb2c4f870365e785982e1f101e93b906';
/** Tim May, anvil #7 (tools/dev/humanode.ts): not in the site's lens list. */
const TIM = { name: 'Tim May', address: '0x14dc79964da2c08b23698b3d3cc7ca32193d9955' };
const TIM_INDEX = 7;
const NOTE = "Tim's own note.";

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);
test.skip(
  CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${CASE}.json`),
  'not recorded yet: live only until the lead records its transcript',
);

/** The humanode site as `pnpm demo:humanode` serves it: its lens list, a local RPC, Tim May. */
const CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({
    ...n,
    rpcs: [{ url: 'http://127.0.0.1:8545/', label: 'Local test chain' }],
    lensList: [EDITOR_A, EDITOR_B],
    devAccounts: [TIM],
  })),
};

const entries = (page: Page) => page.locator('efs-files-listing');
/** The row with exactly this name (`x.md` is not `vortex.md`). */
const row = (page: Page, name: string) =>
  entries(page).locator('.efs-entry', {
    has: page.locator('.efs-entry-name', {
      hasText: new RegExp(`^\\s*${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`),
    }),
  });
const notNamed = (page: Page) => entries(page).locator('.efs-entries-not-named');
const crumbs = (page: Page) => page.locator('wa-breadcrumb wa-breadcrumb-item');
const hash = (page: Page) => new URL(page.url()).hash;
/** Copy link's text, as the page wrote it, without its head (`#<head>`). */
const copies = (page: Page) =>
  page.evaluate(() =>
    (window as unknown as { copied: string[] }).copied.map((u) =>
      new URL(u).hash.replace(/^#[^/]*/, ''),
    ),
  );

test('a name nothing has in your view: the address stays the name link, the page says so, and a Connect answers it again', async ({
  page,
}) => {
  test.setTimeout(Math.max(240_000, test.info().timeout));
  const chain = await testChain(
    CASE,
    'The humanode demo seed, its site lens list the two editors; Tim May (anvil #7, outside it) names humanode/x.md from Node. A guest opens humanode/nobody.md and humanode/getting-started by their name links, then reloads on humanode/x.md and connects as Tim May (a dev persona).',
  );
  await page.addInitScript(() => {
    const copied: string[] = [];
    (window as unknown as { copied: string[] }).copied = copied;
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text: string) => void copied.push(text) },
    });
  });
  // Each step ends once every view's reads have answered: the lists that mark themselves while
  // reading, the polls, and the page's RPC gone quiet. A read still out when the test moves on, or
  // ends, is made or not by timing alone (replay misses: the Preview shows a file before the
  // listing beside it, its rows and the place's README and look have been read).
  const settled = async () => {
    await expect(page.locator('[data-reading]')).toHaveCount(0);
    await expect(page.locator('efs-files-poll[aria-busy="true"]')).toHaveCount(0);
    await chain.idle(500);
  };
  const go = (to: string) =>
    page.evaluate((h) => {
      location.hash = h;
    }, to);
  const copyLink = page.locator('efs-files-view').getByRole('button', { name: 'Copy link' });
  try {
    await chain.seedPack(HUMANODE_CONTENT);
    await chain.actAs?.(TIM_INDEX, async ({ files, lens, writer, efs, save }) => {
      await save(
        await files.planCreateFile(efs, writer, {
          folder: { kind: 'path', words: ['humanode'] },
          name: 'x.md',
          content: new TextEncoder().encode(`${NOTE}\n`),
          lens,
        }),
      );
    });
    chain.step('The two editors seed the humanode library; Tim May (anvil #7) names humanode/x.md');

    await chain.attach(page);
    await serveConfig(page, CONFIG);
    await serveDeployment(page, chain.deployment);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./#/humanode/');
    await booted(page);
    await expect(row(page, 'vortex.md')).toBeVisible();
    await expect(row(page, 'x.md')).toHaveCount(0);
    await settled();
    chain.step("A guest at /humanode/: Tim May's x.md isn't in the site's view");

    // A name nobody has: the address stays as given, the sentence shows, and the path below.
    // Its listing proved nobody registered that path, so Copy link gives the name link.
    await go('#/humanode/nobody.md');
    await expect(notNamed(page)).toHaveText(
      /Nothing in your view is named\W+nobody\.md\W+at\W+\/humanode\//,
    );
    await expect(entries(page)).toContainText('Nothing has been put at this path yet.');
    await expect(crumbs(page).last()).toContainText('nobody.md');
    expect(hash(page)).toBe('#/humanode/nobody.md');
    await settled();
    await press(copyLink);
    expect(await copies(page)).toEqual(['/humanode/nobody.md']);
    chain.step(
      '#/humanode/nobody.md: the address kept, "Nothing is named nobody.md", the path below; Copy link gives the name link',
    );

    // Back goes to the page before; Forward gives the name link again, never a place link.
    await page.goBack();
    await expect.poll(() => hash(page)).toBe('#/humanode/');
    await expect(notNamed(page)).toHaveCount(0);
    await settled();
    await page.goForward();
    await expect.poll(() => hash(page)).toBe('#/humanode/nobody.md');
    await expect(notNamed(page)).toHaveText(
      /Nothing in your view is named\W+nobody\.md\W+at\W+\/humanode\//,
    );
    await settled();
    chain.step('Back: /humanode/; Forward: #/humanode/nobody.md, saying so again');

    // A registered place typed without its slash: the lookup's answer says nothing about the place
    // itself, so the address is kept too. Copy link gives the place link with its slash only once
    // the listing's own read proved the place registered: while that read is held (every request
    // naming the place's id waits here), it gives the name link.
    const { pathId, topicTypesOf } = await import('@efs/sdk/tags');
    const placeId = pathId(topicTypesOf(JSON.parse(chain.deployment)), [
      'humanode',
      'getting-started',
    ])
      .slice(2)
      .toLowerCase();
    const waiting: (() => void)[] = [];
    let holding = true;
    let reached = () => {};
    const heldOne = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const hold = async (route: Route) => {
      if (holding && route.request().postData()?.toLowerCase().includes(placeId)) {
        reached();
        await new Promise<void>((resolve) => waiting.push(resolve));
      }
      await route.fallback();
    };
    await page.route('**/*', hold);
    await go('#/humanode/getting-started');
    await heldOne;
    await expect(entries(page)).toContainText('Reading this folder…');
    await expect(crumbs(page).last()).toContainText('getting-started');
    await press(copyLink);
    expect(await copies(page)).toEqual(['/humanode/nobody.md', '/humanode/getting-started']);
    holding = false;
    for (const release of waiting.splice(0)) release();
    await expect(row(page, 'what-this-library-is.md')).toBeVisible();
    await expect(notNamed(page)).toHaveCount(0);
    expect(hash(page)).toBe('#/humanode/getting-started');
    await settled();
    await page.unroute('**/*', hold);
    await press(copyLink);
    expect(await copies(page)).toEqual([
      '/humanode/nobody.md',
      '/humanode/getting-started',
      '/humanode/getting-started/',
    ]);
    // The last crumb is the place on screen, by its place link, in every case.
    await expect(crumbs(page).last()).toHaveAttribute('href', /\/humanode\/getting-started\/$/);
    await go('#/humanode/getting-started/');
    await expect(row(page, 'what-this-library-is.md')).toBeVisible();
    await settled();
    await press(copyLink);
    expect((await copies(page)).at(-1)).toBe('/humanode/getting-started/');
    chain.step(
      '#/humanode/getting-started: the place below it, the address kept; Copy link gives the name link while its listing is read, then humanode/getting-started/, as at the place link',
    );

    // Tim May's own file, reloaded on by its name as a guest: not in the site's view, said so, and
    // the address kept. The listing proved nobody registered humanode/x.md/: Copy link gives the
    // name link.
    await go('#/humanode/x.md');
    await expect(notNamed(page)).toHaveText(
      /Nothing in your view is named\W+x\.md\W+at\W+\/humanode\//,
    );
    await settled();
    await page.reload();
    await booted(page);
    await expect(notNamed(page)).toHaveText(
      /Nothing in your view is named\W+x\.md\W+at\W+\/humanode\//,
    );
    await expect(entries(page)).toContainText('Nothing has been put at this path yet.');
    expect(hash(page)).toBe('#/humanode/x.md');
    await settled();
    await press(copyLink);
    // The reload started the page's list of copies afresh.
    expect(await copies(page)).toEqual(['/humanode/x.md']);
    chain.step(
      '#/humanode/x.md, reloaded as a guest: the address kept, "Nothing is named x.md"; Copy link gives the name link',
    );

    // Connect as Tim May: his view comes first, so the name is looked up again and his file opens
    // here, with no further press, at the same address, his x.md listed at humanode/ beside it.
    const walletButton = page.locator('efs-wallet wa-button.efs-wallet-button');
    await press(walletButton);
    const devSection = page.locator('wa-dialog.efs-wallet-dialog section.efs-wallet-dev');
    await press(devSection.locator('button.efs-entry-open', { hasText: TIM.name }));
    await expect(walletButton).toContainText(TIM.name);
    await page.keyboard.press('Escape');
    await expect(preview(page)).toContainText(NOTE);
    await expect(row(page, 'x.md')).toBeVisible();
    await expect(notNamed(page)).toHaveCount(0);
    expect(hash(page)).toBe('#/humanode/x.md');
    await settled();
    await press(copyLink);
    expect((await copies(page)).at(-1)).toBe('/humanode/x.md');
    chain.step(
      'Connect as Tim May: x.md opens in the Preview and is listed at humanode/, the address still #/humanode/x.md',
    );

    // Back goes to the page before; Forward gives the name link, his file again. The test ends
    // only once what Forward reads has answered: the file, humanode/ beside it with x.md listed,
    // and the place's own panes (settled).
    await page.goBack();
    await expect.poll(() => hash(page)).toBe('#/humanode/getting-started/');
    await expect(row(page, 'what-this-library-is.md')).toBeVisible();
    await settled();
    await page.goForward();
    await expect.poll(() => hash(page)).toBe('#/humanode/x.md');
    await expect(preview(page)).toContainText(NOTE);
    await expect(row(page, 'x.md')).toBeVisible();
    await settled();
    chain.step('Back: /humanode/getting-started/; Forward: #/humanode/x.md, his file');
  } finally {
    await chain.finish();
  }
});
