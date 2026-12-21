// The view control (docs/design/lens-editor.md): one chip at the path bar's inline end names whose
// view this is (names first, as many as fit, then "+N") and opens its editor. The editor says who
// is read, in order, adds an address (duplicates and non-addresses refused with a plain line),
// reorders by keyboard (focus kept on the moved row) and by pointer, removes, says an emptied list
// will mean everyone (and can't be saved yet), resets to this site's view; Escape closes it and focus
// returns to the chip. Names come from the one lookup (platform/account-names.ts): anvil #0 is
// Satoshi Nakamoto, #5 Phil Zimmermann, #6 Adam Back. "Add to my
// view" on a file row changes what Files lists, and first in the list wins where two editors
// disagree (anvil #0, the deployment's default Lens, and #6, outside it, both name plan.txt at the
// shared path board/).
//
// Needs a chain. Replay needs this spec's transcripts, which the lead records
// (`pnpm transcripts:record`); one missing fails the test (chain.ts,
// requireRecorded), and EFS_CHAIN=live runs it.

import { mkdirSync } from 'node:fs';
import { AxeBuilder } from '@axe-core/playwright';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, objectLink, preview, start } from './edit-support.ts';
import { entries, fixtureAtRoot, openRootAsGuest, row } from './folder-support.ts';
import { watchHides } from './hides.ts';
import { press } from './press.ts';
import {
  booted,
  dialogsAtRest,
  openSettings,
  rpcDown,
  serveConfig,
  serveDeployment,
  showDetails,
} from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

/** anvil #5 and #6 (the test wallet's account, outside the default Lens). */
const A5 = '0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc';
const A6 = '0x976EA74026E726554dB657fA54763abd0C3a0aa9';

const SHOTS = process.env.EFS_SHOTS_DIR;

/** The chip, in the path bar's end slot (PM ruling A): the only one on the page. */
const chip = (page: Page) =>
  page.locator('.efs-pathbar-end efs-lens-control wa-button.efs-lens-button');
/** The chip's visible words: the names that fit, then "+N". */
const shown = (page: Page) => chip(page).locator('.efs-lens-text');
const dialog = (page: Page) => page.locator('wa-dialog.efs-lens-dialog');
const rows = (page: Page) => dialog(page).locator('li.efs-lens-row');
const addInput = (page: Page) => dialog(page).locator('wa-input.efs-lens-add-input input');

async function open(page: Page, chain: TestChain, route: string): Promise<void> {
  await chain.attach(page);
  await serveConfig(page);
  await serveDeployment(page, chain.deployment);
  await page.goto(route);
  await booted(page);
}

async function openEditor(page: Page): Promise<void> {
  await press(chip(page));
  await expect(dialog(page)).toHaveAttribute('open', '');
}

async function add(page: Page, address: string): Promise<void> {
  await addInput(page).fill(address);
  await press(dialog(page).locator('wa-button.efs-lens-add-button'));
}

/** `n` principal ids (32 bytes each), as a stored lens list holds them: 0x…01, 0x…02, … */
const ids = (n: number) =>
  Array.from({ length: n }, (_, i) => `0x${(i + 1).toString(16).padStart(64, '0')}`);

/**
 * Replaces the settings with a file holding only `lens` as the test network's own list: the
 * Settings import, which reads it as the stored record does (network.overrides[id].lens, the form
 * the editor saves), so the editor's cap and the stored list's reader are tested together.
 */
async function importLens(page: Page, lens: readonly string[]): Promise<void> {
  await openSettings(page);
  await page.locator('efs-settings-panel input[type="file"]').setInputFiles({
    name: 'efs-settings.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({ schema: 'efs-settings/1', network: { overrides: { testnet: { lens } } } }),
    ),
  });
  await expect(page.locator('efs-settings-panel .efs-import-issues')).toHaveCount(0);
  await press(page.getByRole('button', { name: 'Replace settings' }));
  await page.keyboard.press('Escape');
  await expect(page.locator('wa-drawer.efs-settings')).not.toHaveAttribute('open');
}

/** Which row (its index) holds the element in focus, and which of its controls that is. */
const focusAt = (page: Page) =>
  page.evaluate(() => {
    const active = document.activeElement;
    const li = active?.closest('li.efs-lens-row');
    if (!li || !active) return undefined;
    const at = [...document.querySelectorAll('li.efs-lens-row')].indexOf(li);
    return { at, control: active.className.match(/efs-lens-(up|down|remove)/)?.[1] };
  });

async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

test('the view control: open, add an address, refuse a duplicate, reorder by keyboard, remove, save, reset; Escape gives focus back', async ({
  page,
}) => {
  const chain = await testChain(
    'client-lens-editor',
    "The fixture's seed only. A guest edits their view: adds #6 and #5, moves #5 up twice by keyboard, removes #6, saves, then resets to this site's view.",
  );
  await fixtureAtRoot(chain);
  try {
    await page.setViewportSize({ width: 1440, height: 800 });
    await open(page, chain, './#/');
    await expect(entries(page).locator('.efs-entry').first()).toBeVisible();
    // Whose view, by name: this deployment's default Lens (anvil #0), in the path bar only.
    await expect(page.locator('efs-lens-control')).toHaveCount(1);
    await expect(shown(page)).toHaveText('Satoshi Nakamoto');
    await expect(chip(page)).toContainText(/your view: \W*Satoshi Nakamoto/);
    await expect(chip(page)).toHaveAttribute('data-source', 'deployment');
    await shot(page, 'control-1440');

    await openEditor(page);
    await expect(dialog(page)).toContainText('First in the list wins when two accounts disagree.');
    // Who is read, in order, in words.
    const order = dialog(page).locator('.efs-lens-order li');
    await expect(order).toHaveCount(4);
    await expect(order.nth(0)).toHaveText('You, once you connect a wallet.');
    await expect(order.nth(1)).toContainText("The place's owner");
    await expect(order.nth(2)).toContainText('The accounts in this list');
    await expect(order.nth(3)).toContainText('Then everyone');
    await expect(rows(page)).toHaveCount(1);
    // Signed out: no You row; each place's owner is row 1, fixed, the saved accounts after it.
    await expect(dialog(page).locator('li.efs-lens-you-row')).toHaveCount(0);
    const listed = dialog(page).locator('.efs-lens-list > li');
    await expect(listed.first()).toHaveClass(/efs-lens-owner-row/);
    // Fixed: no move or remove, only its help.
    await expect(listed.first().locator('wa-button:not(.efs-help)')).toHaveCount(0);
    await expect(dialog(page).locator('wa-button.efs-lens-save')).toHaveAttribute('disabled', '');

    // Not an address; then #6, #5; then #6 again.
    await add(page, 'hal.eth');
    await expect(dialog(page).locator('.efs-lens-problem')).toContainText("That isn't an address");
    await add(page, A6);
    await add(page, A5);
    await expect(rows(page)).toHaveCount(3);
    await add(page, A6.toLowerCase());
    await expect(dialog(page).locator('.efs-lens-problem')).toHaveText(
      'That account is already in your view.',
    );
    await expect(rows(page)).toHaveCount(3);
    await shot(page, 'editor-1440');

    // Keyboard: #5 (third) up twice, focus kept on its Move up, then on Move down at the top.
    await rows(page).nth(2).locator('wa-button.efs-lens-up').focus();
    await page.keyboard.press('Enter');
    await expect(rows(page).nth(1)).toContainText('0x9965…A4dc');
    await expect.poll(() => focusAt(page)).toEqual({ at: 1, control: 'up' });
    await page.keyboard.press('Enter');
    await expect(rows(page).nth(0)).toContainText('0x9965…A4dc');
    await expect.poll(() => focusAt(page)).toEqual({ at: 0, control: 'down' });
    // Number 2: signed out, each place's owner is row 1 (the editor numbers the read order).
    await expect(dialog(page).locator('[role="status"]')).toContainText(/is now number\W+2/);

    // Pointer: drag the last row (#6) to the top, then back below #0.
    await rows(page).nth(2).dragTo(rows(page).nth(0));
    await expect(rows(page).nth(0)).toContainText('0x976E…0aa9');
    await rows(page).nth(0).dragTo(rows(page).nth(2));
    await expect(rows(page).nth(2)).toContainText('0x976E…0aa9');

    // Remove #6: focus stays in the list. A refusal said about the old list goes with it (PM
    // 2026-12-11: "already in your view" stayed after that account was removed).
    await add(page, A6);
    await expect(dialog(page).locator('.efs-lens-problem')).toHaveText(
      'That account is already in your view.',
    );
    await press(rows(page).nth(2).locator('wa-button.efs-lens-remove'));
    await expect(rows(page)).toHaveCount(2);
    await expect(dialog(page).locator('.efs-lens-problem')).toHaveCount(0);
    await expect.poll(() => focusAt(page)).toEqual({ at: 1, control: 'remove' });
    await press(dialog(page).locator('wa-button.efs-lens-save'));
    await expect(dialog(page)).not.toHaveAttribute('open', '');
    await expect(chip(page)).toHaveAttribute('data-source', 'yours');
    // Names first, as many as fit (both, at 1440), no count.
    await expect(shown(page)).toHaveText('Phil Zimmermann, Satoshi Nakamoto');
    await expect(chip(page).locator('.efs-lens-more')).toHaveCount(0);
    // One re-read: the listing is back, in the new view.
    await expect(entries(page).locator('.efs-entry').first()).toBeVisible();

    // Kept across a reload (the settings record), in its order.
    await page.reload();
    await booted(page);
    await expect(chip(page)).toHaveAttribute('data-source', 'yours');
    await openEditor(page);
    await expect(rows(page).nth(0)).toContainText('0x9965…A4dc');
    await expect(rows(page).nth(1)).toContainText('0xf39F…2266');
    await expect(dialog(page)).toContainText('This is your own view');

    // Reset to this site's view, saved.
    await press(dialog(page).locator('wa-button.efs-lens-reset'));
    await expect(rows(page)).toHaveCount(1);
    await press(dialog(page).locator('wa-button.efs-lens-save'));
    await expect(dialog(page)).not.toHaveAttribute('open', '');
    await expect(chip(page)).toHaveAttribute('data-source', 'deployment');

    // An emptied list will mean everyone: said in words, and not saved (the SDK can't read it yet).
    await openEditor(page);
    await press(rows(page).nth(0).locator('wa-button.efs-lens-remove'));
    await expect(rows(page)).toHaveCount(0);
    await expect(dialog(page).locator('.efs-lens-empty')).toContainText(
      'An empty list will mean everyone',
    );
    await expect(order.nth(2)).toHaveText('This list: empty.');
    await expect(dialog(page).locator('wa-button.efs-lens-save')).toHaveAttribute('disabled', '');
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open', '');
    await expect(chip(page)).toHaveAttribute('data-source', 'deployment');

    // Escape closes the editor, unsaved, and focus returns to the chip.
    await openEditor(page);
    await add(page, A5);
    await expect(rows(page)).toHaveCount(2);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open', '');
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.classList.contains('efs-lens-button')),
      )
      .toBe(true);
    await expect(chip(page)).toHaveAttribute('data-source', 'deployment');
    await chain.idle(500);
  } finally {
    await chain.finish();
  }
});

test('"Add to my view" on a file row changes what Files lists; first in the list wins where two editors disagree', async ({
  page,
}) => {
  const chain = await testChain(
    'client-lens-add-from-row',
    'anvil #0 names plan.txt at the shared path board/; #6 names plan.txt and idea.txt there, and creates mine/a.txt. A guest adds #6 from its row in mine/, then puts #6 first.',
  );
  try {
    const text = (s: string) => new TextEncoder().encode(s);
    const board = { kind: 'path' as const, words: ['board'] };
    await chain.actAs?.(0, async ({ files, lens, writer, efs, save }) => {
      await save(
        await files.planCreateFile(efs, writer, {
          folder: board,
          name: 'plan.txt',
          content: text('plan by #0\n'),
          lens,
        }),
      );
      return {};
    });
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save }) => {
      for (const name of ['plan.txt', 'idea.txt']) {
        await save(
          await files.planCreateFile(efs, writer, {
            folder: board,
            name,
            content: text(`${name} by #6\n`),
            lens,
          }),
        );
      }
      const made = (await save(
        await files.planCreateFolder(efs, writer, { folder: root, name: 'mine', lens }),
      )) as { created: import('@efs/sdk/files').FolderRef };
      await save(
        await files.planCreateFile(efs, writer, {
          folder: made.created,
          name: 'a.txt',
          content: text('a by #6\n'),
          lens,
        }),
      );
      return { mine: made.created.directory as string };
    });
    chain.step('#0 names board/plan.txt; #6 names board/plan.txt, board/idea.txt and mine/a.txt');
    const go = (hash: string) =>
      page.evaluate((h) => {
        location.hash = h;
      }, hash);

    await page.setViewportSize({ width: 1440, height: 800 });
    await open(page, chain, './#/board/');
    await expect(row(page, 'plan.txt')).toContainText('0xf39F…2266');
    await expect(row(page, 'idea.txt')).toHaveCount(0);
    chain.step("At board/ in this site's view: #0's plan.txt, no idea.txt");

    // #6's own folder lists #6's a.txt: add its author to my view from the row.
    await go(`#/${objectLink(chain.ids.mine as string)}`);
    const toggle = row(page, 'a.txt').locator('wa-button.efs-lens-toggle');
    await expect(toggle).toHaveAttribute('data-in-view', 'no');
    await expect(toggle).toContainText(/Add\W+Adam Back\W+0x976E…0aa9\W+to my view/);
    // Its name shows on hover, as a tooltip with the same words (James, 2026-12-13).
    const tip = page.locator(`wa-tooltip[for="${await toggle.getAttribute('id')}"]`);
    await toggle.hover();
    await expect(tip).toHaveAttribute('open', '');
    await expect(tip).toContainText(/Add\W+Adam Back\W+0x976E…0aa9\W+to my view/);
    await page.mouse.move(0, 0);
    // On a card whose entry it is is its corner picture, by name, and the toggle is in its one
    // menu under that name (James, 2026-12-14), though #6 owns mine/.
    await press(page.locator('wa-radio.efs-entries-layout-icons'));
    await expect(page.locator('efs-files-listing .efs-entries[data-layout="icons"]')).toBeVisible();
    await expect(row(page, 'a.txt').locator('.efs-card-author')).toContainText(
      /Added by\W+Adam Back/,
    );
    await press(row(page, 'a.txt').locator('wa-button.efs-card-more'));
    const cardMenu = row(page, 'a.txt').locator('wa-dropdown.efs-card-menu');
    await expect(cardMenu.locator('.efs-card-menu-who')).toContainText('Adam Back');
    await expect(cardMenu.locator('wa-dropdown-item.efs-card-lens')).toContainText(
      /Add\W+Adam Back\W+0x976E…0aa9\W+to my view/,
    );
    await page.keyboard.press('Escape');
    await expect(cardMenu).not.toHaveAttribute('open');
    await press(page.locator('wa-radio.efs-entries-layout-list'));
    await expect(page.locator('efs-files-listing .efs-entries[data-layout="list"]')).toBeVisible();
    await expect(row(page, 'a.txt').locator('.efs-entry-whose')).toHaveCount(0);
    await press(toggle);
    await expect(chip(page)).toHaveAttribute('data-source', 'yours');
    // It says what it did, with Undo: the whole page lists differently now.
    const notice = page.locator('efs-saves-banner .efs-view-notice');
    await expect(notice).toContainText(/Added\W+Adam Back[\s\S]*to your view\./);
    await expect(notice.locator('wa-button.efs-view-undo')).toBeVisible();
    await press(notice.locator('wa-button.efs-save-dismiss'));
    await expect(notice).toHaveCount(0);
    await expect(row(page, 'a.txt').locator('wa-button.efs-lens-toggle')).toHaveAttribute(
      'data-in-view',
      'yes',
    );
    chain.step('Add #6 to my view from its row in mine/');

    // board/ now shows #6's idea.txt; plan.txt is still #0's: #0 is first.
    await go('#/board/');
    await expect(row(page, 'idea.txt')).toBeVisible();
    await expect(row(page, 'plan.txt')).toContainText('0xf39F…2266');
    await shot(page, 'files-after-add-1440');
    chain.step("board/ after the add: idea.txt shows; plan.txt still #0's");

    // #6 first: plan.txt is #6's now.
    await openEditor(page);
    await rows(page).nth(1).locator('wa-button.efs-lens-up').focus();
    await page.keyboard.press('Enter');
    await press(dialog(page).locator('wa-button.efs-lens-save'));
    await expect(dialog(page)).not.toHaveAttribute('open', '');
    await expect(row(page, 'plan.txt')).toContainText('0x976E…0aa9');
    chain.step("#6 moved first: board/plan.txt is #6's");

    // Remove #6 from my view, from a row: idea.txt goes again.
    await press(row(page, 'idea.txt').locator('wa-button.efs-lens-toggle'));
    await expect(row(page, 'idea.txt')).toHaveCount(0);
    await expect(row(page, 'plan.txt')).toContainText('0xf39F…2266');
    await expect(notice).toContainText(/Removed\W+Adam Back[\s\S]*from your view\./);
    await chain.idle(500);
    chain.step('Remove #6 from my view from its row: idea.txt goes');

    // Undo puts #6 back where it was, first: board/ lists as before the remove.
    await press(notice.locator('wa-button.efs-view-undo'));
    await expect(notice).toHaveCount(0);
    await expect(row(page, 'idea.txt')).toBeVisible();
    await expect(row(page, 'plan.txt')).toContainText('0x976E…0aa9');
    await chain.idle(500);
  } finally {
    await chain.finish();
  }
});

test('320 px: the chip keeps a name, cut to fit, in the path bar; nothing scrolls sideways; the editor fits; axe clean', async ({
  page,
}) => {
  const chain = await testChain('client-lens-narrow', "The fixture's seed only, at 320 px.");
  try {
    await page.setViewportSize({ width: 320, height: 640 });
    await open(page, chain, './#/');
    await expect(chip(page)).toBeVisible();
    await expect(chip(page)).toContainText(/your view: \W*Satoshi Nakamoto/);
    const box = await chip(page).boundingBox();
    const bar = await page.locator('.efs-pathbar').boundingBox();
    // Compact: at most the slot's cap (narrow, 60% of the bar, on its own line below the crumbs),
    // never only an eye: a name, cut to fit.
    expect(box?.width ?? 0, 'compact').toBeLessThanOrEqual((bar?.width ?? 0) * 0.6 + 1);
    await expect(shown(page)).toBeVisible();
    const cut = await chip(page)
      .locator('.efs-lens-names')
      .evaluate((e) => ({ room: e.clientWidth, words: e.scrollWidth }));
    expect(cut.room, 'a name shows').toBeGreaterThan(24);
    expect(box?.height ?? 0, 'a 24 px target at least').toBeGreaterThanOrEqual(24);
    expect(box?.width ?? 0, 'a 24 px target at least').toBeGreaterThanOrEqual(24);
    // Its eye is whole: the chip never shrinks under its icon.
    const eye = await chip(page).locator('wa-icon').boundingBox();
    expect((eye?.x ?? 0) + (eye?.width ?? 0)).toBeLessThanOrEqual(
      (box?.x ?? 0) + (box?.width ?? 0),
    );
    const sideways = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    expect(await sideways()).toBeLessThanOrEqual(0);
    await shot(page, 'control-320');
    await openEditor(page);
    await add(page, A6);
    await expect(rows(page)).toHaveCount(2);
    expect(await sideways()).toBeLessThanOrEqual(0);
    const fits = await rows(page)
      .nth(1)
      .evaluate((li) => li.scrollWidth <= li.clientWidth + 1);
    expect(fits, 'a row fits its width').toBe(true);
    for (const button of await rows(page).nth(1).locator('wa-button').all()) {
      const size = await button.boundingBox();
      expect(
        Math.min(size?.width ?? 0, size?.height ?? 0),
        'a 24 px target',
      ).toBeGreaterThanOrEqual(24);
    }
    await shot(page, 'editor-320');
    await dialogsAtRest(page);
    const violations = (
      await new AxeBuilder({ page })
        .include('wa-dialog.efs-lens-dialog')
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze()
    ).violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`);
    expect(violations).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open', '');
    await expect
      .poll(() =>
        page.evaluate(() => document.activeElement?.classList.contains('efs-lens-button')),
      )
      .toBe(true);
    await chain.idle(500);
  } finally {
    await chain.finish();
  }
});

test("the cap: a view holds 62 (the reader's 64 less you and the owner); a stored list past it is shown to shorten, never read", async ({
  page,
}) => {
  // No chain: the SDK opens on the deployment document alone (no read), and the RPC answers
  // nothing, so no transcript. The list comes in through the Settings import, as stored.
  await serveConfig(page);
  await serveDeployment(page);
  await rpcDown(page);
  await page.goto('./');
  await booted(page);

  // 61 stored: the 62nd is added; the 63rd is refused with the line naming the reader's 64.
  await importLens(page, ids(61));
  await expect(chip(page)).toHaveAttribute('data-source', 'yours');
  await expect(shown(page)).not.toContainText('Too long');
  await openEditor(page);
  await expect(rows(page)).toHaveCount(61);
  await add(page, A5);
  await expect(rows(page)).toHaveCount(62);
  await expect(dialog(page).locator('.efs-lens-full')).toContainText(
    /holds \W*62\W* accounts at most/,
  );
  await add(page, A6);
  await expect(rows(page)).toHaveCount(62);
  await expect(dialog(page).locator('.efs-lens-problem')).toHaveText(
    /Your view holds \W*62\W* accounts at most: this network's reader reads at most \W*64\W* accounts/,
  );
  await page.keyboard.press('Escape');
  await expect(dialog(page)).not.toHaveAttribute('open', '');

  // Past the cap, within the reader's 64 (63) and past it too (65, which the SDK refuses at once):
  // kept, never dropped, and never read. The chip says so; this site's view is read meanwhile.
  for (const n of [63, 65]) {
    await importLens(page, ids(n));
    await expect(chip(page)).toHaveAttribute('data-source', 'yours');
    await expect(shown(page)).toHaveText(new RegExp(`^Too long: \\W*${n}\\W* of \\W*62\\W*$`));
    await expect(chip(page)).toContainText(
      "your view is too long to read, so this site's view is read until you shorten it",
    );
  }

  // The editor shows the list to shorten: Save waits until it fits, then the list is read again.
  await openEditor(page);
  await expect(rows(page)).toHaveCount(65);
  await expect(dialog(page).locator('.efs-lens-source')).toContainText(
    "it's too long to read: until it's shorter, this site's view is read.",
  );
  const over = dialog(page).locator('.efs-lens-too-long');
  await expect(over).toHaveText(
    /This list has \W*65\W* accounts, more than a view holds \(\W*62\W*\): this network's reader reads at most \W*64\W* accounts for a view, and every place adds you and its owner\. Remove \W*3\W* to save it\./,
  );
  const save = dialog(page).locator('wa-button.efs-lens-save');
  await expect(save).toHaveAttribute('disabled', '');
  for (let i = 0; i < 3; i++) await press(rows(page).last().locator('wa-button.efs-lens-remove'));
  await expect(rows(page)).toHaveCount(62);
  await expect(over).toHaveCount(0);
  await expect(save).not.toHaveAttribute('disabled');
  await press(save);
  await expect(dialog(page)).not.toHaveAttribute('open', '');
  await expect(shown(page)).not.toContainText('Too long');
  await expect(chip(page)).toHaveAttribute('data-source', 'yours');
  await openEditor(page);
  await expect(rows(page)).toHaveCount(62);
  await expect(rows(page).first()).toHaveAttribute('data-principal', ids(1)[0] as string);
  await expect(dialog(page).locator('.efs-lens-source')).toHaveText(
    'This is your own view, kept on this device for this network.',
  );
});

/** The test network's saved view as the settings record holds it (read only). */
const savedLens = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<unknown>((resolve) => {
        const open = indexedDB.open('efs-client');
        open.onupgradeneeded = () => open.transaction?.abort();
        open.onerror = () => resolve(undefined);
        open.onsuccess = () => {
          if (!open.result.objectStoreNames.contains('settings')) {
            open.result.close();
            resolve(undefined);
            return;
          }
          const get = open.result.transaction('settings').objectStore('settings').get('user');
          get.onsuccess = () => {
            resolve(
              (get.result as { network?: { overrides?: { testnet?: { lens?: unknown } } } })
                ?.network?.overrides?.testnet?.lens,
            );
            open.result.close();
          };
        };
      }),
  );

const YOU_ROW = 'client-lens-you-row';

test('connected: you are row 1 of the view, fixed, with your address to copy; signed out, no You row; the saved list is only displayed', async ({
  page,
  browserName,
}) => {
  const chain = await testChain(
    YOU_ROW,
    "The fixture's seed; the realm root as a guest, then connected as anvil #6, with a saved view of #6 itself, then two other accounts.",
  );
  try {
    await openRootAsGuest(page, chain);
    // Signed out: the owner's row is first, and no You row.
    await openEditor(page);
    await expect(dialog(page).locator('li.efs-lens-you-row')).toHaveCount(0);
    await expect(dialog(page).locator('.efs-lens-list > li').first()).toHaveClass(
      /efs-lens-owner-row/,
    );
    await page.keyboard.press('Escape');
    chain.step('As a guest: the view editor has no You row');

    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
      /Your wallet is on .*Testnet/,
    );
    // The wallet dialog's whole address has a Copy beside it.
    const copy = page.locator('wa-dialog.efs-wallet-dialog wa-copy-button.efs-wallet-copy');
    await expect(copy).toHaveAttribute('value', /^0x[0-9a-fA-F]{40}$/);
    await page.keyboard.press('Escape');
    chain.step('Connect as anvil #6');

    await openEditor(page);
    const youRow = dialog(page).locator('li.efs-lens-you-row');
    const you = (await youRow.getAttribute('data-principal')) as string;
    await page.keyboard.press('Escape');
    const [a, b] = ids(2) as [string, string];
    const stored = [you, a, b];
    await importLens(page, stored);
    chain.step('A saved view: #6 itself, then two others (imported in Settings)');

    await openEditor(page);
    const list = dialog(page).locator('.efs-lens-list > li');
    // 1 You, 2 each place's owner, then the saved accounts but #6 (shown once, as You).
    await expect(list.nth(0)).toHaveClass(/efs-lens-you-row/);
    await expect(list.nth(1)).toHaveClass(/efs-lens-owner-row/);
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).nth(0)).toHaveAttribute('data-principal', a);
    await expect(youRow).toContainText('You always read your own entries first while connected.');
    await expect(youRow).toContainText(/also in your saved list/);
    // Fixed: nothing to drag, move or remove (its only button is its help).
    await expect(youRow.locator('wa-button:not(.efs-help)')).toHaveCount(0);
    await expect(youRow).not.toHaveAttribute('draggable', 'true');
    // Its address to copy (efs-person's copy button).
    await expect(youRow.locator('efs-person wa-copy-button')).toHaveAttribute(
      'value',
      /^0x[0-9a-fA-F]{40}$/,
    );
    if (browserName === 'chromium') {
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
      await press(youRow.locator('efs-person wa-copy-button'));
      const copied = await page.evaluate(() => navigator.clipboard.readText());
      expect(copied.toLowerCase()).toBe(
        (await youRow.locator('efs-person wa-copy-button').getAttribute('value'))?.toLowerCase(),
      );
    }
    // Opening and closing changes nothing stored.
    await page.keyboard.press('Escape');
    expect(await savedLens(page), 'unchanged by showing it').toEqual(stored);
    chain.step('The editor: You 1, owner 2, then the two others; Copy copies #6');

    // A move among the shown rows saves the list with #6 still where it was.
    await openEditor(page);
    await press(rows(page).nth(0).locator('wa-button.efs-lens-down'));
    await press(dialog(page).locator('wa-button.efs-lens-save'));
    await expect(dialog(page)).not.toHaveAttribute('open', '');
    expect(await savedLens(page), '#6 kept, the others swapped').toEqual([you, b, a]);
    await chain.idle(500);
    chain.step('Move the first other down, Save: the saved list keeps #6 first');
  } finally {
    await chain.finish();
  }
});

// Issue 228: a change to the view is applied to the list as stored when it is saved, never to the
// copy a press was drawn from. Each case below is a forced order; in each, no stale action changes
// whose files are read (the stored list, and the view the chip names).

/** The principal of anvil account `index`, from the SDK (kept in the transcript's ids). */
async function principalOf(chain: TestChain, index: number): Promise<string> {
  await chain.actAs?.(index, async ({ efs, account }) => ({
    [`p${index}`]: efs.lens.principalOf(account as never).toLowerCase(),
  }));
  return chain.ids[`p${index}`] as string;
}

const versions = (page: Page) => preview(page).locator('efs-files-file-versions');
const versionToggle = (page: Page, principal: string) =>
  versions(page).locator(`li.efs-version[data-author="${principal}"] wa-button.efs-lens-toggle`);

/**
 * Opens the Versions section if it is closed, and waits until its opening has finished and no read
 * of it is in flight. The body grows over its show duration, and a press on a row's toggle during
 * it is scrolled to inside the half-open body; when the opening ends that scroll is gone and the
 * row moves, so a press can go down on the toggle and up on the section, and no click reaches the
 * toggle (Issue 242: firefox, about 1 in 165, the mouseup landed on the details' content slot).
 * The same wait as showDetails' (support.ts).
 */
async function openVersionsSection(page: Page): Promise<void> {
  const section = versions(page).locator(':scope > wa-details');
  if ((await section.getAttribute('open')) === null)
    await press(versions(page).locator('[slot="summary"]'));
  await expect(section).toHaveAttribute('open', '');
  await expect
    .poll(() => section.evaluate((d) => (d as HTMLElement & { isAnimating: boolean }).isAnimating))
    .toBe(false);
  await expect(page.locator('efs-files-file-versions[data-reading]')).toHaveCount(0);
}

/** Opens readme.txt's Versions, as a guest, and waits until it is open and read. */
async function openVersions(page: Page, chain: TestChain): Promise<void> {
  await start(page, chain);
  await showDetails(page);
  await openVersionsSection(page);
}

test('two "Add to my view" presses with no redraw between them: both are kept; Undo takes back the last (Issue 228)', async ({
  page,
}) => {
  const chain = await testChain(
    'client-lens-two-adds',
    "readme.txt (the fixture seed, by anvil #0) gets a version of their own from #2, then #3, from Node. A guest opens its Versions and presses Add to my view on #3's row and #2's in one task, then Undo.",
  );
  try {
    await chain.editAs?.(2, 'Version by #2.\n');
    await chain.editAs?.(3, 'Version by #3.\n');
    const [p0, p2, p3] = [
      await principalOf(chain, 0),
      await principalOf(chain, 2),
      await principalOf(chain, 3),
    ];
    await openVersions(page, chain);
    await expect(versionToggle(page, p3)).toHaveAttribute('data-in-view', 'no');
    await expect(versionToggle(page, p2)).toHaveAttribute('data-in-view', 'no');
    expect(await savedLens(page), "this site's view: nothing stored").toBeUndefined();
    chain.step("Open readme.txt's Versions as a guest: #3 and #2 are public rows, not in the view");

    // Both pressed in one task: the second press comes before the first save is read back, so
    // both are drawn from the same view.
    await page.evaluate(
      (ps) => {
        for (const p of ps) {
          const toggle = document.querySelector<HTMLElement>(
            `efs-files-file-versions li.efs-version[data-author="${p}"] wa-button.efs-lens-toggle`,
          );
          if (!toggle) throw new Error(`no toggle for ${p}`);
          toggle.click(); // press-raw: both presses in one task, which press() can't give
        }
      },
      [p3, p2],
    );
    await expect.poll(() => savedLens(page)).toEqual([p0, p3, p2]);
    await expect(chip(page)).toHaveAttribute('data-source', 'yours');
    const notice = page.locator('efs-saves-banner .efs-view-notice');
    await expect(notice).toContainText(/Added[\s\S]*to your view\./);
    chain.step('Add #3 and #2 in one task: both are in the stored view, in press order');

    // Undo takes back the last add only, from the list as it now is.
    await press(notice.locator('wa-button.efs-view-undo'));
    await expect.poll(() => savedLens(page)).toEqual([p0, p3]);
    await expect(chip(page)).toHaveAttribute('data-source', 'yours');
    await page.reload();
    await booted(page);
    expect(await savedLens(page)).toEqual([p0, p3]);
    await chain.idle(500);
    chain.step('Undo: #2 out again, #3 kept, across a reload');
  } finally {
    await chain.finish();
  }
});

test('an "Add to my view" saved while the editor opens: its Save is refused, never written over the add (Issue 228)', async ({
  page,
}) => {
  const chain = await testChain(
    'client-lens-stale-save',
    "readme.txt (the fixture seed, by anvil #0) gets a version of their own from #2, from Node. A guest opens its Versions, presses Add to my view on #2's row and opens the view editor in one task, adds #5 in the editor and saves: refused. Start again from the view as saved, then add #5 and save.",
  );
  try {
    await chain.editAs?.(2, 'Version by #2.\n');
    const [p0, p2] = [await principalOf(chain, 0), await principalOf(chain, 2)];
    await openVersions(page, chain);
    await expect(versionToggle(page, p2)).toHaveAttribute('data-in-view', 'no');
    chain.step("Open readme.txt's Versions as a guest: #2 is a public row, not in the view");

    // The add, then the editor, in one task: the editor starts from the view before the add.
    await page.evaluate((p) => {
      const toggle = document.querySelector<HTMLElement>(
        `efs-files-file-versions li.efs-version[data-author="${p}"] wa-button.efs-lens-toggle`,
      );
      const control = document.querySelector<HTMLElement>(
        '.efs-pathbar-end efs-lens-control wa-button.efs-lens-button',
      );
      if (!toggle || !control) throw new Error('no toggle or no view control');
      toggle.click(); // press-raw: the add and the editor's opening in one task
      control.click(); // press-raw: the same task as the add above
    }, p2);
    await expect(dialog(page)).toHaveAttribute('open', '');
    await expect.poll(() => savedLens(page)).toEqual([p0, p2]);
    await expect(rows(page)).toHaveCount(1);
    chain.step(
      'Add #2 and open the editor in one task: the add is saved; the editor shows the view before it',
    );

    await add(page, A5);
    await expect(rows(page)).toHaveCount(2);
    const saveButton = dialog(page).locator('wa-button.efs-lens-save');
    // Counts the editor's requests to close: the dialog's open property and attribute stay set
    // while its hide animation runs, so neither tells a close from a stay.
    const lensHides = await watchHides(page, 'wa-dialog.efs-lens-dialog');
    await press(saveButton);
    // Settled: the Save has come back, refused or not.
    await expect(saveButton).not.toHaveAttribute('loading');
    expect(await savedLens(page), 'the add is kept').toEqual([p0, p2]);
    const stale = dialog(page).locator('.efs-lens-stale');
    await expect(stale).toBeVisible();
    expect(await lensHides(), 'the editor stays open on the refused draft').toBe(0);
    // The draft is kept, beside the view as saved now; a second Save waits for a choice.
    await expect(rows(page)).toHaveCount(2);
    await expect(stale.locator('.efs-lens-stale-now li')).toHaveCount(2);
    await expect(saveButton).toHaveAttribute('disabled', '');
    chain.step('Add #5 in the editor and Save: refused, nothing written; the view as saved shown');

    // Start again from the view as saved: its two accounts, and nothing to save.
    await press(stale.locator('wa-button.efs-lens-stale-reload'));
    await expect(stale).toHaveCount(0);
    await expect(rows(page)).toHaveCount(2);
    await expect(rows(page).nth(1)).toHaveAttribute('data-principal', p2);
    await expect(saveButton).toHaveAttribute('disabled', '');
    await add(page, A5);
    await expect(rows(page)).toHaveCount(3);
    await press(saveButton);
    await expect(dialog(page)).not.toHaveAttribute('open', '');
    const saved = (await savedLens(page)) as string[];
    expect(saved.slice(0, 2)).toEqual([p0, p2]);
    expect(saved).toHaveLength(3);
    await chain.idle(500);
    chain.step('Start again from the saved view, add #5 and Save: all three kept');
  } finally {
    await chain.finish();
  }
});

test('another tab reorders the view while the editor is open: its Save is refused until the person chooses (Issue 228)', async ({
  page,
}) => {
  // No chain: the SDK opens on the deployment document alone, as in the cap test above.
  const other = await page.context().newPage();
  for (const p of [page, other]) {
    await serveConfig(p);
    await serveDeployment(p);
    await rpcDown(p);
  }
  await page.goto('./');
  await booted(page);
  const [a, b, c] = ids(3) as [string, string, string];
  await importLens(page, [a, b, c]);
  await expect(chip(page)).toHaveAttribute('data-source', 'yours');
  await openEditor(page);
  await expect(rows(page)).toHaveCount(3);

  // The other tab moves the first account down and saves.
  await other.goto('./');
  await booted(other);
  await openEditor(other);
  await press(rows(other).nth(0).locator('wa-button.efs-lens-down'));
  await press(dialog(other).locator('wa-button.efs-lens-save'));
  await expect(dialog(other)).not.toHaveAttribute('open', '');
  await expect.poll(() => savedLens(page)).toEqual([b, a, c]);

  // This tab's editor still holds the order it opened with; its Save is refused, nothing written.
  await press(rows(page).nth(2).locator('wa-button.efs-lens-remove'));
  await expect(rows(page)).toHaveCount(2);
  const saveButton = dialog(page).locator('wa-button.efs-lens-save');
  await press(saveButton);
  await expect(saveButton).not.toHaveAttribute('loading');
  expect(await savedLens(page), "the other tab's order is kept").toEqual([b, a, c]);
  const stale = dialog(page).locator('.efs-lens-stale');
  await expect(stale).toBeVisible();
  await expect(stale.locator('.efs-lens-stale-now li')).toHaveCount(3);
  await expect(saveButton).toHaveAttribute('disabled', '');
  // Save is disabled under the choice, so focus is on its first way on.
  await expect
    .poll(() =>
      page.evaluate(() => document.activeElement?.classList.contains('efs-lens-stale-reload')),
    )
    .toBe(true);
  await shot(page, 'editor-stale-1440');

  // Keep my changes: the draft is saved over the view as it was shown, by the person's choice.
  await press(stale.locator('wa-button.efs-lens-stale-keep'));
  await expect(stale).toHaveCount(0);
  await expect(saveButton).not.toHaveAttribute('disabled');
  await press(saveButton);
  await expect(dialog(page)).not.toHaveAttribute('open', '');
  expect(await savedLens(page)).toEqual([a, b]);
  await other.close();
});

/**
 * Makes the settings record one this client may not write (a newer client's schema), as another
 * tab would, and tells this tab so: every save after it is READ_ONLY.
 */
const makeRecordNewer = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((resolve, reject) => {
        const open = indexedDB.open('efs-client');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction('settings', 'readwrite');
          const store = tx.objectStore('settings');
          const get = store.get('user');
          get.onsuccess = () => store.put({ ...get.result, schema: 'efs-settings/2' }, 'user');
          tx.oncomplete = () => {
            db.close();
            const channel = new BroadcastChannel('efs-settings');
            channel.postMessage({ type: 'saved' });
            channel.close();
            resolve();
          };
          tx.onerror = () => reject(tx.error);
        };
      }),
  );

test('a quick change or an Undo that fails to save says so; the Undo stays offered (Issue 228)', async ({
  page,
}) => {
  const chain = await testChain(
    'client-lens-failed',
    "readme.txt (the fixture seed, by anvil #0) gets a version of their own from #2, from Node. A guest opens its Versions and adds #2 to the view; the settings record then becomes a newer client's (read only here); Undo, and Remove from my view on #2's row, each fail and say so.",
  );
  try {
    await chain.editAs?.(2, 'Version by #2.\n');
    const [p0, p2] = [await principalOf(chain, 0), await principalOf(chain, 2)];
    await openVersions(page, chain);
    await press(versionToggle(page, p2));
    await expect.poll(() => savedLens(page)).toEqual([p0, p2]);
    const notice = page.locator('efs-saves-banner .efs-view-notice');
    await expect(notice).toContainText(/Added[\s\S]*to your view\./);
    chain.step('Add #2 to my view from its Versions row');

    await makeRecordNewer(page);
    // Undo can't be saved: it says so, and is still offered (bound to the same list, a retry is safe).
    await press(notice.locator('wa-button.efs-view-undo'));
    await expect(notice).toContainText("Not undone: your view couldn't be saved on this device.");
    await expect(notice.locator('wa-button.efs-view-undo')).toBeVisible();
    await expect(page.locator('.efs-announcer')).toContainText('Not undone');
    expect(await savedLens(page)).toEqual([p0, p2]);
    chain.step("The record turns read only (a newer client's); Undo fails, says so, stays offered");

    // A Remove from the row can't be saved either: one line says so. The add re-read the page in
    // the new view, so Versions is opened again first.
    await showDetails(page);
    await openVersionsSection(page);
    await expect(versionToggle(page, p2)).toHaveAttribute('data-in-view', 'yes');
    await press(versionToggle(page, p2));
    await expect(notice).toContainText("Your view couldn't be changed on this device. Try again.");
    await expect(notice.locator('wa-button.efs-view-undo')).toHaveCount(0);
    await expect(page.locator('.efs-announcer')).toContainText("Your view couldn't be changed");
    expect(await savedLens(page)).toEqual([p0, p2]);
    await chain.idle(500);
    chain.step('Remove #2 from the row: fails and says so');
  } finally {
    await chain.finish();
  }
});

test('an edit made while a Save is being refused: the refusal still shows, over the kept draft (Issue 228)', async ({
  page,
}) => {
  const other = await page.context().newPage();
  for (const p of [page, other]) {
    await serveConfig(p);
    await serveDeployment(p);
    await rpcDown(p);
  }
  await page.goto('./');
  await booted(page);
  const [a, b, c, d] = ids(4) as [string, string, string, string];
  await importLens(page, [a, b, c, d]);
  await openEditor(page);
  await expect(rows(page)).toHaveCount(4);

  await other.goto('./');
  await booted(other);
  await openEditor(other);
  await press(rows(other).nth(0).locator('wa-button.efs-lens-down'));
  await press(dialog(other).locator('wa-button.efs-lens-save'));
  await expect(dialog(other)).not.toHaveAttribute('open', '');
  await expect.poll(() => savedLens(page)).toEqual([b, a, c, d]);
  await other.close();

  // A remove, so Save is on; then Save and another remove in one task: the second edit lands
  // while the Save is still being checked.
  await press(rows(page).nth(3).locator('wa-button.efs-lens-remove'));
  await expect(rows(page)).toHaveCount(3);
  await page.evaluate(() => {
    const dialog = document.querySelector('wa-dialog.efs-lens-dialog');
    const save = dialog?.querySelector<HTMLElement>('wa-button.efs-lens-save');
    const remove = dialog?.querySelectorAll<HTMLElement>(
      'li.efs-lens-row wa-button.efs-lens-remove',
    )[2];
    if (!save || !remove) throw new Error('no Save or no remove');
    save.click(); // press-raw: Save and an edit in one task, which press() can't give
    remove.click(); // press-raw: the same task as the Save above
  });
  const stale = dialog(page).locator('.efs-lens-stale');
  await expect(stale).toBeVisible();
  expect(await savedLens(page), "the other tab's order is kept").toEqual([b, a, c, d]);
  // The draft as it is now: both removes.
  await expect(rows(page)).toHaveCount(2);
  await expect(dialog(page).locator('wa-button.efs-lens-save')).toHaveAttribute('disabled', '');
});

test('an edit made while a Save is being stored: the editor stays open on it, and a second Save stores it (Issue 228)', async ({
  page,
}) => {
  await serveConfig(page);
  await serveDeployment(page);
  await rpcDown(page);
  await page.goto('./');
  await booted(page);
  const [a, b, c, d] = ids(4) as [string, string, string, string];
  await importLens(page, [a, b, c, d]);
  await openEditor(page);
  await expect(rows(page)).toHaveCount(4);

  // A remove, so Save is on; then Save and another remove in one task: the second edit lands
  // while the first Save is being stored.
  await press(rows(page).nth(3).locator('wa-button.efs-lens-remove'));
  await expect(rows(page)).toHaveCount(3);
  const before = await shown(page).textContent();
  // Counts the editor's requests to close (the dialog's open property only changes once its
  // hide animation ends).
  const lensHides = await watchHides(page, 'wa-dialog.efs-lens-dialog');
  await page.evaluate(() => {
    const dialog = document.querySelector('wa-dialog.efs-lens-dialog');
    const save = dialog?.querySelector<HTMLElement>('wa-button.efs-lens-save');
    const remove = dialog?.querySelectorAll<HTMLElement>(
      'li.efs-lens-row wa-button.efs-lens-remove',
    )[2];
    if (!save || !remove) throw new Error('no Save or no remove');
    save.click(); // press-raw: Save and an edit in one task, which press() can't give
    remove.click(); // press-raw: the same task as the Save above
  });
  // The first Save is stored; the editor stays open on the later edit, and Save is on for it.
  await expect.poll(() => savedLens(page)).toEqual([a, b, c]);
  // The chip shows the stored list once the store's result is back in this tab; the editor's
  // own handling of that result runs in the same turn, so by then it has asked to close or not.
  await expect(shown(page)).not.toHaveText(before ?? '');
  expect(await lensHides(), 'the editor stays open on the later edit').toBe(0);
  const save = dialog(page).locator('wa-button.efs-lens-save');
  await expect(rows(page)).toHaveCount(2);
  await expect(save).not.toHaveAttribute('disabled', '');
  await expect(dialog(page).locator('.efs-lens-stale')).toHaveCount(0);
  await press(save);
  await expect(dialog(page)).not.toHaveAttribute('open', '');
  // The same counter sees this close: it counts a real close, so its zero above means one.
  expect(await lensHides(), 'the second Save closes the editor once').toBe(1);
  expect(await savedLens(page)).toEqual([a, b]);
});
