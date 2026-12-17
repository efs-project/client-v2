// The HTML player page refuses to act unless it is sandboxed (an opaque origin) and framed
// (docs/design/game-player.md, "The player's self-check"). A meta policy can carry neither
// frame-ancestors nor sandbox, so the page checks for itself. The suite's static server sends the
// public gateway's headers (static-serve.ts GATEWAY_HEADERS), so this is the player as the public
// site serves it: framed from the page's own origin ("self"). No chain: the built player page only.

import { expect, type Page, test } from '@playwright/test';

const PORT = Number(process.env.EFS_E2E_ROOT_PORT ?? 41730);
/** The built player page, at the suite's own origin. */
const PLAYER = `http://127.0.0.1:${PORT}/player.html`;
const GAME = { type: 'efs-game', html: '<!doctype html><p id="ran">ran</p>', title: 'Game' };

/** A page framing the player each way: one frame per sandbox value (null = no sandbox at all). */
async function framer(page: Page, url: string, src: string, frames: Record<string, string | null>) {
  const markup = Object.entries(frames)
    .map(([name, sandbox]) => {
      const attr = sandbox === null ? '' : ` sandbox="${sandbox}"`;
      return `<iframe name="${name}" src="${src}"${attr}></iframe>`;
    })
    .join('');
  await page.route(url, (route) =>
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
  await page.goto(url);
}

const ready = (page: Page) => page.evaluate(() => (window as never as { ready: string[] }).ready);

/** How many frames the named player frame made (a made game frame is the player acting). */
const madeIn = (page: Page, name: string) => {
  const frame = page.frame({ name });
  if (!frame) throw new Error(`no frame ${name}`);
  return frame.evaluate(() => document.querySelectorAll('iframe').length);
};

test('opened as a top-level page, the player takes no hand-off and makes no frame', async ({
  page,
}) => {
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
  expect(await page.evaluate(() => self.origin)).toBe(`http://127.0.0.1:${PORT}`);
});

test('framed at its own address with no sandbox, or with same-origin allowed, it does nothing; sandboxed, it plays', async ({
  page,
}) => {
  await framer(page, `http://127.0.0.1:${PORT}/framer.html`, 'player.html', {
    bare: null,
    sameOrigin: 'allow-scripts allow-same-origin',
    sandboxed: 'allow-scripts allow-pointer-lock',
  });
  // Each frame's own script has run by its load; only the sandboxed one says it's ready.
  for (const name of ['bare', 'sameOrigin', 'sandboxed']) {
    await page.frame({ name })?.waitForLoadState('load');
  }
  await expect.poll(() => ready(page)).toEqual(['sandboxed']);
  // Hand every frame the game; the sandboxed one makes its game frame, the others make nothing.
  await page.evaluate(() => (window as never as { hand: () => void }).hand());
  await expect.poll(() => madeIn(page, 'sandboxed')).toBe(1);
  await expect(
    page.frameLocator('iframe[name=sandboxed]').frameLocator('iframe').locator('#ran'),
  ).toHaveText('ran');
  expect(await madeIn(page, 'bare')).toBe(0);
  expect(await madeIn(page, 'sameOrigin')).toBe(0);
  expect(await ready(page)).toEqual(['sandboxed']);
});

test('another site cannot frame it at all: the host refuses (the gateway headers)', async ({
  page,
}) => {
  await framer(page, 'http://other.test/framer.html', PLAYER, {
    bare: null,
    sandboxed: 'allow-scripts allow-pointer-lock',
  });
  // The page's load waited for its frames. Not the player in either: the engine's refusal in its
  // place (Chromium and WebKit an empty or error document, Firefox no document Playwright can
  // reach), so no player script ever ran there.
  for (const name of ['bare', 'sandboxed']) {
    const frame = page.frame({ name });
    const isPlayer = frame
      ? await frame
          .evaluate(() => document.documentElement.outerHTML.includes('efs-player-ready'))
          .catch(() => false)
      : false;
    expect(isPlayer, name).toBe(false);
  }
  expect(await ready(page)).toEqual([]);
});

// Nothing here reads the file's frame from Playwright before the keys: in WebKit a locator wait
// there let the refused focus through in our runs. The file reports for itself.
test("focus given to the player (the person's Play) goes on to the file; without it, keys stay out", async ({
  page,
  browserName,
}) => {
  const file =
    '<!doctype html><script>addEventListener("keydown", (e) => top.postMessage({ efsKey: e.key }, "*")); const tell = () => top.postMessage({ efsHas: document.hasFocus() }, "*"); tell(); addEventListener("focus", tell); addEventListener("blur", tell)</script><p>keys</p>';
  const host = (focus: boolean) => `<!doctype html><body><input id="app"><script>
    window.keys = [];
    const f = document.createElement('iframe');
    f.setAttribute('sandbox', 'allow-scripts allow-pointer-lock');
    addEventListener('message', (e) => {
      if (e.data && e.data.efsKey) window.keys.push(e.data.efsKey);
      if (e.data && 'efsHas' in e.data) window.fileHas = e.data.efsHas;
      if (e.data && e.data.type === 'efs-player-ready' && e.source === f.contentWindow)
        f.contentWindow.postMessage({ type: 'efs-game', title: 'T', html: ${JSON.stringify(file).replace(/</g, '\\u003c')} }, '*');
    });
    ${focus ? "f.addEventListener('load', () => f.focus(), { once: true });" : "document.getElementById('app').focus();"}
    f.src = 'player.html';
    document.body.append(f);
  </script>`;
  const read = <T>(name: string) =>
    page.evaluate((n) => (window as never as Record<string, T>)[n], name);
  for (const focus of [true, false]) {
    const url = `http://127.0.0.1:${PORT}/focus-${focus}.html`;
    await page.route(url, (route) =>
      route.fulfill({ contentType: 'text/html', body: host(focus) }),
    );
    await page.goto(url);
    // The file is running once it has reported in.
    await expect.poll(() => read<boolean | undefined>('fileHas')).not.toBeUndefined();
    if (focus && browserName === 'webkit') {
      // Measured (WebKit 26.6): the focus the player was given may stay in the player or may
      // already have passed on to the file, depending on timing (CI saw both). So a key pressed
      // before the person clicks into the file is either lost or reaches the file; it never
      // reaches the app. After the click the file has the focus, and its next key arrives once,
      // last.
      await page.keyboard.press('a');
      await page.locator('iframe').click(); // press-raw: a click into a frame, not a control
      await expect.poll(() => read<boolean>('fileHas')).toBe(true);
      await page.keyboard.press('c');
      await expect.poll(async () => (await read<string[]>('keys'))?.at(-1)).toBe('c');
      // Give a late duplicate a moment to show before the final check.
      await page.evaluate(() => new Promise((r) => setTimeout(r, 100)));
      expect([['c'], ['a', 'c']]).toContainEqual(await read<string[]>('keys'));
      expect(await page.locator('#app').inputValue()).toBe('');
      continue;
    }
    if (focus) await expect.poll(() => read<boolean>('fileHas')).toBe(true);
    await page.keyboard.press('a');
    await page.keyboard.press('b');
    if (focus) {
      await expect.poll(() => read<string[]>('keys')).toEqual(['a', 'b']);
    } else {
      // Both keys reached the app's field, so neither is still on its way to the file.
      await expect.poll(() => page.locator('#app').inputValue()).toBe('ab');
      expect(await read<string[]>('keys')).toEqual([]);
    }
  }
});
