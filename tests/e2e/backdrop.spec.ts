// The cypher theme's dark backdrop (ui/cypher-look.css): it moves only where motion is welcome
// (WCAG 2.2.2, 2.3.3), and it never takes a click.
import { expect, type Page, test } from '@playwright/test';
import { press } from './press.ts';
import { booted, openSettings } from './support.ts';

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
