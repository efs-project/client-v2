// The game player page refuses to act unless it is sandboxed (an opaque origin) and framed
// (docs/design/game-player.md, "The player's self-check"). A meta policy can carry neither
// frame-ancestors nor sandbox, so any site could frame the player from its own address; these show
// that, opened that way, it takes nothing and makes nothing. No chain: the built player page only.

import { expect, type Page, test } from '@playwright/test';

const PORT = Number(process.env.EFS_E2E_ROOT_PORT ?? 41730);
/** The built player page under its other loopback name: another origin than the test's own page. */
const PLAYER = `http://localhost:${PORT}/player.html`;
const GAME = { type: 'efs-game', html: '<!doctype html><p id="ran">ran</p>', title: 'Game' };
/**
 * A page on another origin, framing the player each way. Loopback too (Chromium's private network
 * rules would refuse a public page framing localhost, which says nothing about the player itself).
 */
const HOSTILE = `http://127.0.0.1:${PORT}/hostile-framer.html`;

/**
 * The static server listens on 127.0.0.1 only, and Chromium looks localhost up as ::1: serve the
 * player's localhost address with the server's own response, bytes and headers unchanged.
 */
async function servePlayer(page: Page) {
  await page.route(PLAYER, async (route) =>
    route.fulfill({
      response: await route.fetch({ url: PLAYER.replace('localhost', '127.0.0.1') }),
    }),
  );
}

/** The hostile page: one frame per sandbox value (null = no sandbox attribute at all). */
async function hostile(page: Page, frames: Record<string, string | null>) {
  const markup = Object.entries(frames)
    .map(([name, sandbox]) => {
      const attr = sandbox === null ? '' : ` sandbox="${sandbox}"`;
      return `<iframe name="${name}" src="${PLAYER}"${attr}></iframe>`;
    })
    .join('');
  await servePlayer(page);
  await page.route(HOSTILE, (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><script>
        window.ready = [];
        addEventListener('message', (e) => {
          for (const f of document.querySelectorAll('iframe'))
            if (f.contentWindow === e.source) window.ready.push(f.name);
        });
        window.hand = () => {
          for (const f of document.querySelectorAll('iframe')) f.contentWindow.postMessage(${JSON.stringify(GAME)}, '*');
        };
      </script>${markup}`,
    }),
  );
  await page.goto(HOSTILE);
}

/** How many frames the named player frame made (a made game frame is the player acting). */
const madeIn = (page: Page, name: string) => {
  const frame = page.frame({ name });
  if (!frame) throw new Error(`no frame ${name}`);
  return frame.evaluate(() => document.querySelectorAll('iframe').length);
};

test('opened as a top-level page, the player takes no hand-off and makes no frame', async ({
  page,
}) => {
  await servePlayer(page);
  await page.goto(PLAYER);
  // At the top, `parent` is the window itself: without the self-check this hand-off would pass.
  await page.evaluate((game) => postMessage(game, '*'), GAME);
  // A second message after the first: by the time it arrives, the first was handled.
  await page.evaluate(
    () =>
      new Promise<void>((done) => {
        addEventListener('message', () => done(), { once: true });
        postMessage('after', '*');
      }),
  );
  expect(await page.locator('iframe').count()).toBe(0);
  expect(await page.evaluate(() => self.origin)).toBe(`http://localhost:${PORT}`);
});

test('framed with no sandbox, or with same-origin allowed, it does nothing; sandboxed, it plays', async ({
  page,
}) => {
  await hostile(page, {
    bare: null,
    sameOrigin: 'allow-scripts allow-same-origin',
    sandboxed: 'allow-scripts allow-pointer-lock',
  });
  // Each frame's own script has run by its load; only the sandboxed one says it's ready.
  for (const name of ['bare', 'sameOrigin', 'sandboxed']) {
    await page.frame({ name })?.waitForLoadState('load');
  }
  await expect
    .poll(() => page.evaluate(() => (window as never as { ready: string[] }).ready))
    .toEqual(['sandboxed']);
  // Hand every frame the game; the sandboxed one makes its game frame, the others make nothing.
  await page.evaluate(() => (window as never as { hand: () => void }).hand());
  await expect.poll(() => madeIn(page, 'sandboxed')).toBe(1);
  await expect(
    page.frameLocator('iframe[name=sandboxed]').frameLocator('iframe').locator('#ran'),
  ).toHaveText('ran');
  expect(await madeIn(page, 'bare')).toBe(0);
  expect(await madeIn(page, 'sameOrigin')).toBe(0);
  expect(await page.evaluate(() => (window as never as { ready: string[] }).ready)).toEqual([
    'sandboxed',
  ]);
});
