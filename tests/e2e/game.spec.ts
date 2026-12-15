// An HTML file in the Preview (docs/design/game-player.md): who gives it the keyboard, and what a
// dialog does to it. game.html at the realm root by anvil #0 (the fixture author, first in the
// default Lens); the file reports to the test page itself (top.postMessage), so nothing here
// reads its frame from Playwright (in WebKit that alone moved focus in).
//
// - Opened by keyboard from the list, or by link: it starts, and focus stays in the app.
// - A dialog or drawer opening (here Settings) stops it: its frame leaves the DOM, and it stays stopped
//   when the dialog closes, until Play.
// - The person's Play hands it the keyboard (Chromium, Firefox; WebKit refuses the player's pass
//   into the file: measured, see player-guard.spec.ts). Stop leaves focus on Stop/Play.

import { type Page, test } from '@playwright/test';
import { withPlayerFrameSrc } from '../../tools/serve/player-frame.ts';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, objectLink, preview } from './edit-support.ts';
import { fileAtRoot, fixtureAtRoot, OPEN, row, seededRandom } from './folder-support.ts';
import { press } from './press.ts';
import {
  booted,
  openSettings,
  serveConfig,
  serveDeployment,
  settingsButton,
  TEST_CONFIG,
} from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const GAME =
  '<!doctype html><title>Game</title><script>top.postMessage({ efsGameIn: true }, "*"); addEventListener("keydown", (e) => top.postMessage({ efsGameKey: e.key }, "*"))</script><p>game</p>';

/** Counts the file's reports to this page: each start, and each key it was given. */
async function listen(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const seen = { starts: 0, keys: [] as string[] };
    (window as never as { efsGame: typeof seen }).efsGame = seen;
    addEventListener('message', (event) => {
      const data = event.data as { efsGameIn?: boolean; efsGameKey?: string } | null;
      if (data?.efsGameIn) seen.starts += 1;
      if (typeof data?.efsGameKey === 'string') seen.keys.push(data.efsGameKey);
    });
  });
}
const game = (page: Page) =>
  page.evaluate(() => (window as never as { efsGame: { starts: number; keys: string[] } }).efsGame);

/** What has focus, through shadow roots: its tag and classes, or an iframe's. */
const focused = (page: Page) =>
  page.evaluate(() => {
    let at = document.activeElement;
    while (at?.shadowRoot?.activeElement) at = at.shadowRoot.activeElement;
    return at ? `${at.localName}.${[...at.classList].join('.')}` : 'none';
  });

const frame = (page: Page) => preview(page).locator('iframe.efs-game-frame');
/** Play or Stop: in the Selected item's header row, beside the file's name (preview.ts #head). */
const toggle = (page: Page) => page.locator('wa-button.efs-game-toggle');

/**
 * The app as the public site runs it: the player framed from the page's own address. The config
 * says so, and the page's security policy allows it (what the bake writes for this config).
 */
async function openAt(page: Page, chain: TestChain, hash: string): Promise<void> {
  await chain.attach(page);
  await serveConfig(page, { ...TEST_CONFIG, delivery: { playerOrigin: 'self' } });
  await serveDeployment(page, chain.deployment);
  await page.route(
    (url) => url.pathname.endsWith('/') || url.pathname.endsWith('/index.html'),
    async (route) => {
      if (route.request().resourceType() !== 'document') return route.fallback();
      const response = await route.fetch();
      await route.fulfill({ response, body: withPlayerFrameSrc(await response.text(), 'self') });
    },
  );
  await page.goto(`./#/${hash}`);
  await booted(page);
}

async function withGame(chain: TestChain): Promise<void> {
  await fileAtRoot(chain, 0, 'game.html', GAME);
  chain.step('anvil #0 creates game.html at the realm root');
}

test('opened by keyboard from the list, a file starts without the keyboard; a dialog removes its frame until Play; Play hands it the keyboard; Stop keeps focus on the button', async ({
  page,
  browserName,
}) => {
  const chain = await testChain(
    'client-game-keyboard-open',
    'game.html by anvil #0 at the realm root, opened by keyboard.',
  );
  try {
    await withGame(chain);
    await listen(page);
    await fixtureAtRoot(chain);
    await seededRandom(page);
    await openAt(page, chain, '');
    await expect(row(page, 'game.html')).toBeVisible();
    const open = row(page, 'game.html').locator(OPEN);
    await open.focus();
    await page.keyboard.press('Enter');
    await expect(frame(page)).toHaveCount(1);
    await expect.poll(async () => (await game(page)).starts).toBe(1);
    chain.step('Open game.html by Enter on its row: it starts');
    // The start on open took no focus: it stays in the app (where Enter on any row leaves it), and
    // a key pressed now never reaches the file (checked below, once a later key has).
    expect(await focused(page)).not.toMatch(/^iframe/);
    await page.keyboard.press('q');

    // A dialog or drawer opening stops the file (game-view.ts: any wa-dialog or wa-drawer, at
    // its wa-show; a review dialog is one): its frame leaves the DOM, not just hidden, and stays
    // gone when it closes. Settings, so nothing connects (a connect reads the file again).
    await openSettings(page);
    await expect(page.locator('iframe.efs-game-frame')).toHaveCount(0);
    chain.step('Settings opens; the file stops');
    await page.keyboard.press('Escape');
    await expect(page.locator('wa-drawer.efs-settings')).not.toHaveAttribute('open');
    // The drawer gives focus back to its button: let it land before Play.
    await expect(settingsButton(page)).toBeFocused();
    await expect(toggle(page)).toContainText('Play');
    await expect(preview(page).locator('.efs-game-line')).toContainText('is stopped');
    await expect(page.locator('iframe.efs-game-frame')).toHaveCount(0);
    expect((await game(page)).starts).toBe(1);

    // The person's Play: it starts again, and the keyboard goes to it.
    await press(toggle(page));
    await expect.poll(async () => (await game(page)).starts).toBe(2);
    if (browserName === 'webkit') {
      // WebKit refuses the player's pass into the file: the frame has focus, the file doesn't.
      await expect.poll(() => focused(page)).toMatch(/^iframe\.efs-game-frame/);
      expect((await game(page)).keys).toEqual([]);
    } else {
      await expect
        .poll(async () => {
          await page.keyboard.press('k');
          return (await game(page)).keys.length > 0;
        })
        .toBe(true);
      expect(new Set((await game(page)).keys)).toEqual(new Set(['k']));
    }
    chain.step('Play: the file starts again with the keyboard');

    await press(toggle(page));
    await expect(page.locator('iframe.efs-game-frame')).toHaveCount(0);
    await expect(toggle(page)).toBeFocused();
    // One start per Play: the file never started a second time behind it.
    expect((await game(page)).starts).toBe(2);
    chain.step('Stop: focus stays on Stop/Play');
  } finally {
    await chain.finish();
  }
});

test('opened by link, a file starts without the keyboard; a connect under the wallet dialog reads it again and it stays stopped until Play', async ({
  page,
}) => {
  const chain = await testChain('client-game-link-open', 'game.html by anvil #0, by link.');
  try {
    await withGame(chain);
    await listen(page);
    await openAt(page, chain, objectLink(chain.ids['game.html@0'] as string));
    await expect(frame(page)).toHaveCount(1);
    await expect.poll(async () => (await game(page)).starts).toBe(1);
    chain.step('Open game.html by link: it starts');
    expect(await focused(page)).not.toMatch(/^iframe/);

    // Connect with the file running: the wallet dialog stops it, and the connect reads the file
    // again while the dialog is open. Nothing starts behind the dialog, and after it the file
    // stays stopped until Play.
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    const wallet = page.locator('wa-dialog.efs-wallet-dialog');
    await expect(wallet).toContainText(/Your wallet is on .*Testnet/);
    await expect(page.locator('iframe.efs-game-frame')).toHaveCount(0);
    chain.step('Connect (the file read again under the wallet dialog): no frame');
    await page.keyboard.press('Escape');
    await expect(wallet).not.toHaveAttribute('open');
    await expect(page.locator('efs-wallet wa-button.efs-wallet-button')).toBeFocused();
    await expect(toggle(page)).toContainText('Play');
    await expect(page.locator('iframe.efs-game-frame')).toHaveCount(0);
    expect((await game(page)).starts).toBe(1);
  } finally {
    await chain.finish();
  }
});
