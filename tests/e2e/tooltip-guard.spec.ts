// The tooltip guard (ui/wa/tooltip.ts): a wa-tooltip shows only when asked for (focus on its
// anchor, or a real pointer move onto it), never because the layout moved its anchor under a still
// pointer. An open tooltip is the top dismissible and takes the next Escape, so an unasked one would
// keep a dialog or drawer open (CI WebKit, 2026-12-12). WCAG 1.4.13 still holds for one asked for:
// a hover shows it and the first Escape closes only it. The dialog case is in start-poll.spec.ts
// (the form at 390 and 320 px).
import { expect, type Locator, test } from '@playwright/test';
import { booted, openSettings } from './support.ts';

/** Opens `tip` as WA's own mouseover would (no pointer move, no focus): the guard's case. */
async function openUnasked(tip: Locator): Promise<boolean> {
  return tip.evaluate(
    async (el: HTMLElement & { open: boolean; updateComplete: Promise<unknown> }) => {
      el.open = true;
      await el.updateComplete;
      return el.open;
    },
  );
}

test('a tooltip nobody asked for never opens, so one Escape closes the Settings drawer; a hovered one is closed by Escape first', async ({
  page,
}) => {
  await page.goto('./');
  await booted(page);
  const edit = page.locator('wa-button#efs-pathbar-edit');
  const tip = page.locator('wa-tooltip[for="efs-pathbar-edit"]');

  // Asked for: a real hover shows it; Escape closes the tooltip and nothing else.
  await edit.hover();
  await expect(tip).toHaveAttribute('open', '');
  await page.keyboard.press('Escape');
  await expect(tip).not.toHaveAttribute('open');
  await page.locator('efs-network-indicator').hover();

  // Not asked for, with the drawer open: refused, so the drawer's Escape is the drawer's.
  await openSettings(page);
  const drawer = page.locator('wa-drawer.efs-settings');
  expect(await openUnasked(tip)).toBe(false);
  await page.keyboard.press('Escape');
  await expect(drawer).not.toHaveAttribute('open');
});
