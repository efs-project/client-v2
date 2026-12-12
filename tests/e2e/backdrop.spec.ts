// The cypher theme's dark backdrop (ui/cypher-look.css): it moves only where motion is welcome
// (WCAG 2.2.2, 2.3.3), and it never takes a click.
import { inflateSync } from 'node:zlib';
import { expect, type Page, test } from '@playwright/test';
import { testChain } from './chain.ts';
import { press } from './press.ts';
import { booted, openSettings, serveConfig, serveDeployment } from './support.ts';

/** The two backdrop layers' computed animation, pointer events and stacking. */
const layers = (page: Page) =>
  page.evaluate(() =>
    (['::before', '::after'] as const).map((pseudo) => {
      const style = getComputedStyle(document.body, pseudo);
      return {
        content: style.content,
        animation: style.animationName,
        pointerEvents: style.pointerEvents,
        position: style.position,
        zIndex: style.zIndex,
      };
    }),
  );

test('dark cypher: the backdrop drifts behind everything and takes no pointer events', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('./');
  await booted(page);
  const [grid, rain] = await layers(page);
  expect(grid).toEqual({
    content: '""',
    animation: 'efs-grid-drift',
    pointerEvents: 'none',
    position: 'fixed',
    zIndex: '-1',
  });
  expect(rain).toMatchObject({ animation: 'efs-rain', pointerEvents: 'none', zIndex: '-1' });
});

test('reduced motion: the backdrop stands still', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('./');
  await booted(page);
  expect((await layers(page)).map((l) => l.animation)).toEqual(['none', 'none']);
});

test('"Animated background" off stands it still, is saved, and holds from the first paint', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('./');
  await booted(page);
  await openSettings(page);
  const animated = page.locator('wa-switch.efs-animated-background');
  await expect(animated).toHaveText(/Animated background/);
  await expect(animated).toHaveAttribute('checked', '');

  await press(animated);
  await expect(animated).not.toHaveAttribute('checked');
  await expect(page.locator('html')).toHaveClass(/\befs-still\b/);
  expect((await layers(page)).map((l) => l.animation)).toEqual(['none', 'none']);

  // Captured when parsing ends, before any module script has run: the classic probe's work.
  await page.addInitScript(() => {
    document.addEventListener('readystatechange', () => {
      if (document.readyState === 'interactive') {
        (window as unknown as { __efsFirstClass: string }).__efsFirstClass =
          document.documentElement.className;
      }
    });
  });
  await page.reload();
  await booted(page);
  expect(
    await page.evaluate(() => (window as unknown as { __efsFirstClass: string }).__efsFirstClass),
  ).toMatch(/\befs-still\b/);
  await openSettings(page);
  await expect(page.locator('wa-switch.efs-animated-background')).not.toHaveAttribute('checked');

  await press(page.locator('wa-switch.efs-animated-background'));
  await expect(page.locator('html')).not.toHaveClass(/\befs-still\b/);
  expect((await layers(page))[0]?.animation).toBe('efs-grid-drift');
});

test('light: no backdrop layers', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' });
  await page.goto('./');
  await booted(page);
  expect((await layers(page)).map((l) => l.content)).toEqual(['none', 'none']);
});

/**
 * The colours of a one-row clip of the page, left to right: the PNG's first row unfiltered (with
 * nothing above it, each filter needs only the pixel to the left).
 */
async function row(page: Page, x: number, y: number, width: number): Promise<number[][]> {
  const png = await page.screenshot({ clip: { x, y, width, height: 1 }, scale: 'css' });
  let at = 8;
  let channels = 0;
  const data: Buffer[] = [];
  while (at < png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString('latin1', at + 4, at + 8);
    const body = png.subarray(at + 8, at + 8 + length);
    if (type === 'IHDR') channels = body[9] === 6 ? 4 : 3;
    if (type === 'IDAT') data.push(body);
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(data));
  const filter = raw[0];
  const out = new Uint8Array(raw.length - 1);
  for (let i = 0; i < out.length; i += 1) {
    const left = i >= channels ? (out[i - channels] ?? 0) : 0;
    const add = filter === 1 || filter === 4 ? left : filter === 3 ? left >> 1 : 0;
    out[i] = ((raw[i + 1] ?? 0) + add) & 255;
  }
  return Array.from({ length: width }, (_, k) => [...out.subarray(k * channels, k * channels + 3)]);
}

test('dark cypher: dragging a divider holds the backdrop still, and the panes stay tinted', async ({
  page,
  browserName,
}) => {
  // James 2026-12-12: the screen flashed while a divider was dragged, the animation off too. The
  // backdrop's layers go while a divider is dragged (the grid is the body's own background), and
  // a strip across a pane, one grid cell wide (so it always crosses a line), never shows the bare
  // grid through it.
  await page.setViewportSize({ width: 1512, height: 860 });
  await page.emulateMedia({ colorScheme: 'dark' });
  // The realm root, replayed: the Wiki and Data side by side, a divider between them.
  const chain = await testChain('client-folders-list', 'The realm root lists its folders.');
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto('./');
  await booted(page);
  const split = page.locator('efs-pane-host wa-split-panel[data-depth="0"]');
  const handle = page.locator('efs-pane-host wa-split-panel[data-depth="0"] > [part~="divider"]');
  await expect(handle).toBeVisible();
  const box = await handle.boundingBox();
  if (!box) throw new Error('divider not laid out');
  const pane = page.locator('efs-pane-host .efs-pane:has(efs-files-wiki)');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let step = 1; step <= 6; step += 1) {
    await page.mouse.move(x - step * 20, y);
    await expect(split).toHaveAttribute('data-resizing', '');
    expect((await layers(page)).map((l) => l.content)).toEqual(['none', 'none']);
    if (browserName !== 'chromium') continue;
    const at = await pane.boundingBox();
    if (!at) throw new Error('pane not laid out');
    // One grid cell (3rem) wide, inside the pane's end edge clear of its seam, near its bottom.
    const greens = (await row(page, at.x + at.width - 64, at.y + at.height - 24, 48)).map(
      (c) => c[1] ?? 0,
    );
    // Through the glass a grid line is green 35 at most; bare, it is over 100.
    expect(Math.max(...greens), `step ${step}: ${greens}`).toBeLessThanOrEqual(40);
    expect(Math.max(...greens), `step ${step}: the strip crosses a line`).toBeGreaterThan(14);
  }
  await page.mouse.up();
  await expect(split).not.toHaveAttribute('data-resizing');
  expect((await layers(page))[0]).toMatchObject({ content: '""', animation: 'efs-grid-drift' });
});
