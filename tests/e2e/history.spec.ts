// "Earlier revisions" in the Preview (v1-eyes F1): what the shown version was before (the SDK's
// revisionHistory), read only when the section is opened.
//
// The seeded readme.txt (by the fixture author, anvil #0) gets two edits of its own from #0, so
// its version has three revisions. The guest sees the newest; Earlier revisions lists the two
// before it, newest first, ending at the first; Open shows that exact revision by its link.

import { type Page, test } from '@playwright/test';
import { testChain } from './chain.ts';
import { expect, preview, SEEDED, start } from './edit-support.ts';
import { press } from './press.ts';
import { showDetails } from './support.ts';

const section = (page: Page) => preview(page).locator('efs-files-file-history');
const rows = (page: Page) => section(page).locator('li.efs-history-row');
const settled = (page: Page) =>
  expect(page.locator('efs-files-file-history[data-reading]')).toHaveCount(0);

/** Whether anything in `selector` runs past the right edge at the current width (no sideways scroll). */
const sideways = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const scroll = Math.max(0, document.documentElement.scrollWidth - innerWidth);
    const past = [...document.querySelectorAll(`${sel} *`)]
      .filter((el) => {
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 && r.right > innerWidth + 0.5;
      })
      .slice(0, 5)
      .map((el) => `${el.tagName.toLowerCase()}.${el.className}`);
    return { scroll, past };
  }, selector);

test('Earlier revisions: the revisions this version was edited from, newest first, to the first; Open shows one', async ({
  page,
}) => {
  const chain = await testChain(
    'client-earlier-revisions',
    'readme.txt (the fixture seed, by anvil #0) gets two edits from #0 ("Second.", then "Third."). A guest opens it: Earlier revisions reads nothing until opened, then lists the second and the seeded revision, newest first, and says the list reached the first. Open on the seeded revision shows its text.',
  );
  try {
    await chain.editAs?.(0, 'Second.\n');
    await chain.editAs?.(0, 'Third.\n');
    await start(page, chain, 'Third.\n');
    await showDetails(page);
    await expect(section(page).locator('[slot="summary"]')).toHaveText('Earlier revisions');
    await expect(section(page).locator('.efs-file-history-body')).toBeEmpty();
    chain.step('Open readme.txt as a guest: Earlier revisions is closed and has read nothing');

    await press(section(page).locator('[slot="summary"]'));
    await settled(page);
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).nth(0)).toContainText(/Revision\W+0x/);
    await expect(rows(page).nth(0)).toContainText(/\b8\W+bytes\b/);
    await expect(rows(page).nth(1)).toContainText(new RegExp(`\\b${SEEDED.length}\\W+bytes\\b`));
    await expect(section(page).locator('.efs-history-end')).toHaveText(
      "That's the first revision.",
    );
    await expect(section(page).locator('wa-button.efs-history-older')).toHaveCount(0);
    // 320 px (rule 7): each row's label, size and Open fit with no sideways scroll.
    await page.setViewportSize({ width: 320, height: 800 });
    await expect
      .poll(() => sideways(page, 'efs-files-file-history'))
      .toEqual({ scroll: 0, past: [] });
    // Its name says which revision it opens.
    await expect(rows(page).nth(1).getByRole('button')).toHaveAccessibleName(
      /^Open revision\W+0x\S+$/,
    );
    chain.step(
      'Open Earlier revisions: the second, then the seeded revision; the first is reached',
    );

    await press(rows(page).nth(1).locator('wa-button.efs-history-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SEEDED);
    const pinned = new URL(page.url());
    expect(pinned.hash).toMatch(/^#\/~efs\/v\/0x[0-9a-f]{64}$/);
    pinned.hash = pinned.hash.replace('#/', '#31337/');
    await page.evaluate(() => {
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async (text: string) => Object.assign(window, { copied: text }) },
      });
    });
    await press(preview(page).getByRole('button', { name: 'Copy revision link' }));
    await expect.poll(() => page.evaluate(() => Reflect.get(window, 'copied'))).toBe(pinned.href);
    await expect(preview(page).getByRole('button', { name: 'Save a copy' })).toBeVisible();
    await expect(preview(page).getByRole('button', { name: 'Use this revision' })).toHaveCount(0);
    // The copy control ignores another press while showing success feedback.
    await expect(preview(page).locator('wa-copy-button:state(success)')).toHaveCount(0);
    await page.evaluate(() => {
      navigator.clipboard.writeText = async () => {
        throw new Error('Copy denied');
      };
    });
    await press(preview(page).getByRole('button', { name: 'Copy revision link' }));
    await expect(preview(page).locator('[role="status"] code')).toHaveText(pinned.href);
    await expect.poll(() => sideways(page, '.efs-preview')).toEqual({ scroll: 0, past: [] });
    chain.step('Open the seeded revision: its text, by its revision link');
  } finally {
    await chain.finish();
  }
});
