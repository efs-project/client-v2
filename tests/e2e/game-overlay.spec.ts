// A file never starts by itself while a dialog or drawer is open (Issue 214), in every browser, on
// a page that runs the client's own player view (game-view.ts), Web Awesome's <wa-page> with its
// navigation drawer, and the shell's own check (modalShowing), with the built stylesheet
// (game-harness/). At 390 × 800, so <wa-page> is in its phone view and its navigation is a drawer
// in its own shadow root. No chain. The player page is a stand-in that says it is ready only when
// the test says so and reports each hand-off: this checks when the view makes a frame and hands
// it a file, not that a game runs (game.spec.ts and player-guard.spec.ts run the real player).
//
// - The navigation drawer open before the player starts (a direct link to a game, the drawer
//   opened while the app loads): no frame, no hand-off; once it closes, the file starts.
// - The drawer opening after the frame was made, before the player said it was ready: no
//   hand-off, and the file stays stopped until Play (as any dialog's stop does).
// - A file interrupted by a dialog stays stopped, read again or not, until Play.
// - With nothing open, a fresh file starts by itself and is handed over once.
// - A dialog in a shadow root of another element (neither the document's nor <wa-page>'s) stops
//   a running file too.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type Page, test } from '@playwright/test';
import { gameHarnessScript } from './game-harness/build.ts';
import { press } from './press.ts';

const DIST = process.env.EFS_DIST ?? 'apps/web/dist';
const HARNESS = '/__game-harness/';

/**
 * A stand-in player: says it has loaded, says it is ready when told, says so each time it is
 * handed a file, and answers a ping (game-harness/entry.ts ready).
 */
const PLAYER = `<!doctype html><script>
addEventListener('message', (event) => {
  const said = event.data || {};
  if (said.harnessGo) parent.postMessage({ type: 'efs-player-ready' }, '*');
  if (said.type === 'efs-game') parent.postMessage({ harnessHanded: true }, '*');
  if (said.harnessPing) parent.postMessage({ harnessPong: true }, '*');
});
parent.postMessage({ harnessLoaded: true }, '*');
</script>`;

function builtCss(): string {
  const index = readFileSync(join(DIST, 'index.html'), 'utf8');
  const css = index.match(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"/)?.[1];
  if (!css) throw new Error(`no stylesheet in ${DIST}/index.html`);
  return css;
}

async function open(page: Page): Promise<void> {
  const css = builtCss();
  const script = await gameHarnessScript();
  await page.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname !== '127.0.0.1' && url.hostname !== 'localhost') return route.abort();
    if (url.pathname === `${HARNESS}index.html`)
      return route.fulfill({
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><html lang="en" class="wa-theme-default wa-light"><head><meta charset="utf-8" />
<link rel="stylesheet" href="../${css}" />
<script type="module" src="./harness.js"></script></head>
<body><wa-page mobile-breakpoint="768px">
  <nav slot="navigation"><a href="#home">Home</a></nav>
  <main><div id="player"></div>
    <wa-dialog id="dialog" label="A dialog">A dialog</wa-dialog>
    <efs-game-harness-box id="box"></efs-game-harness-box>
  </main>
</wa-page></body></html>`,
      });
    if (url.pathname === `${HARNESS}harness.js`)
      return route.fulfill({ contentType: 'text/javascript; charset=utf-8', body: script });
    if (url.pathname === `${HARNESS}player.html`)
      return route.fulfill({ contentType: 'text/html; charset=utf-8', body: PLAYER });
    return route.continue();
  });
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`${HARNESS}index.html`, { waitUntil: 'domcontentloaded' });
  await expect(page.locator('html')).toHaveAttribute('data-harness', 'ready');
  await expect.poll(() => state(page).then((s) => s.view)).toBe('mobile');
}

const harness = <K extends keyof Window['efsGameHarness']>(
  page: Page,
  name: K,
  ...args: Parameters<Window['efsGameHarness'][K]>
) =>
  page.evaluate(
    ([name, args]) =>
      (window.efsGameHarness[name] as (...a: unknown[]) => unknown)(...(args as unknown[])),
    [name, args] as const,
  );
const state = (page: Page) => page.evaluate(() => window.efsGameHarness.state());

/** Every player on the page says it is ready, and the view has answered (entry.ts ready). */
const readyAndSettle = (page: Page) => page.evaluate(() => window.efsGameHarness.ready());

test('the navigation drawer open before the player starts: no frame, no hand-off; once it closes, the file starts', async ({
  page,
}) => {
  await open(page);
  await harness(page, 'nav', true);
  expect((await state(page)).modal).toBe(true);
  await harness(page, 'mount', 'auto');
  await readyAndSettle(page);
  expect(await state(page)).toMatchObject({ modal: true, frames: 0, made: 0, handed: 0 });
  await expect.poll(() => state(page).then((s) => s.toggle)).toBe('Play');

  // Closed: nothing is open any more, and a fresh file starts by its own rule.
  await harness(page, 'nav', false);
  await expect.poll(() => state(page).then((s) => s.frames)).toBe(1);
  await readyAndSettle(page);
  expect(await state(page)).toMatchObject({ modal: false, made: 1, handed: 1 });
});

test('the drawer opening after the frame was made, before the player was ready: no hand-off, stopped until Play', async ({
  page,
}) => {
  await open(page);
  // Drawn only when asked: the frame stays on the page while the drawer opens, as it can between
  // the drawer's opening and the view's next draw.
  await harness(page, 'mount', 'manual');
  expect(await state(page)).toMatchObject({ frames: 1, made: 1 });
  await harness(page, 'nav', true);
  await readyAndSettle(page);
  expect(await state(page)).toMatchObject({ modal: true, frames: 1, handed: 0 });
  // Drawn again: the frame goes, and the drawer closing doesn't bring it back.
  await harness(page, 'draw');
  expect((await state(page)).frames).toBe(0);
  await harness(page, 'nav', false);
  await harness(page, 'draw');
  expect(await state(page)).toMatchObject({ frames: 0, made: 1, handed: 0, toggle: 'Play' });
  expect((await state(page)).line).toContain('is stopped');
});

test('a running file the drawer interrupts, in the app’s own drawing: its frame goes, no hand-off, and it stays stopped until Play', async ({
  page,
}) => {
  await open(page);
  await harness(page, 'mount', 'auto');
  expect(await state(page)).toMatchObject({ frames: 1, made: 1 });
  await harness(page, 'nav', true);
  await expect.poll(() => state(page).then((s) => s.frames)).toBe(0);
  await readyAndSettle(page);
  await harness(page, 'nav', false);
  await readyAndSettle(page);
  expect(await state(page)).toMatchObject({ frames: 0, made: 1, handed: 0, toggle: 'Play' });
  await press(page.locator('wa-button.efs-game-toggle'));
  await expect.poll(() => state(page).then((s) => s.frames)).toBe(1);
  await readyAndSettle(page);
  expect(await state(page)).toMatchObject({ made: 2, handed: 1 });
});

test('a file a dialog stopped stays stopped when the dialog closes and when it is read again, until Play', async ({
  page,
}) => {
  await open(page);
  await harness(page, 'mount', 'auto');
  await readyAndSettle(page);
  expect(await state(page)).toMatchObject({ frames: 1, handed: 1 });
  await harness(page, 'dialog', 'dialog', true);
  await expect.poll(() => state(page).then((s) => s.frames)).toBe(0);
  await harness(page, 'dialog', 'dialog', false);
  await harness(page, 'reread');
  await readyAndSettle(page);
  expect(await state(page)).toMatchObject({ frames: 0, made: 1, handed: 1, toggle: 'Play' });
  await press(page.locator('wa-button.efs-game-toggle'));
  await expect.poll(() => state(page).then((s) => s.frames)).toBe(1);
  await readyAndSettle(page);
  expect(await state(page)).toMatchObject({ made: 2, handed: 2, toggle: 'Stop' });
});

test('with nothing open, a fresh file starts by itself and is handed over once', async ({
  page,
}) => {
  await open(page);
  await harness(page, 'mount', 'auto');
  expect(await state(page)).toMatchObject({ modal: false, frames: 1, made: 1 });
  await readyAndSettle(page);
  // A second ready from the same player: still one hand-off.
  await readyAndSettle(page);
  expect(await state(page)).toMatchObject({ frames: 1, made: 1, handed: 1, toggle: 'Stop' });
});

test('a dialog in another element’s shadow root stops a running file until Play', async ({
  page,
}) => {
  await open(page);
  await harness(page, 'mount', 'auto');
  await readyAndSettle(page);
  expect(await state(page)).toMatchObject({ frames: 1, handed: 1 });
  await harness(page, 'dialog', 'shadow', true);
  await expect.poll(() => state(page).then((s) => s.frames)).toBe(0);
  await harness(page, 'dialog', 'shadow', false);
  await readyAndSettle(page);
  expect(await state(page)).toMatchObject({ frames: 0, made: 1, handed: 1, toggle: 'Play' });
});
