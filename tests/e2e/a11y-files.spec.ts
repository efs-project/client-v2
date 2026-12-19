// The Files app by keyboard alone, with axe on every dialog and state: create, rename, move,
// remove and restore, upload, a new text file, and a selection. Each step is reached by focus and
// a key (never a mouse click), so the manual VoiceOver / NVDA pass has less to find. Recorded
// against the fixture chain like folder-writes (its own transcripts), replayed in all browsers.

import { AxeBuilder } from '@axe-core/playwright';
import { type Locator, type Page, test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import { editor, expect, preview, sendRequests } from './edit-support.ts';
import {
  addButton,
  addByKeys,
  dialog,
  entries,
  fileAtRoot,
  folderRow,
  openRoot,
  picker,
  pickerRow,
  row,
  rowControlsClear,
  send,
  withInbox,
} from './folder-support.ts';
import { press } from './press.ts';
import { dialogsAtRest, showDetails } from './support.ts';
import { fillTagPath } from './tag-path.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
/** axe once no dialog is opening or closing and nothing finite animates (dialogsAtRest). */
const axe = async (page: Page) => {
  await dialogsAtRest(page);
  return (await new AxeBuilder({ page }).withTags(TAGS).analyze()).violations.map(
    (v) => `${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`,
  );
};

/**
 * The realm root, connected as anvil #6, once the wallet dialog has finished closing: it gives
 * focus back to the wallet button on a timer, which would otherwise take focus from the first
 * step (and axe would measure the dialog mid-fade).
 */
async function start(page: Page, chain: Parameters<typeof openRoot>[1]): Promise<void> {
  await openRoot(page, chain);
  await expect(page.locator('efs-wallet wa-button.efs-wallet-button')).toBeFocused();
}

/** A wa-input's selection, [start, end], from its inner input. */
const selection = (input: Locator) =>
  input
    .locator('input')
    .evaluate((el) => [
      (el as HTMLInputElement).selectionStart,
      (el as HTMLInputElement).selectionEnd,
    ]);

/** Focus, then Enter: a control reached and pressed by keyboard (never a mouse click). */
async function activate(page: Page, target: ReturnType<Page['locator']>): Promise<void> {
  await target.focus();
  await expect(target).toBeFocused();
  await page.keyboard.press('Enter');
}

/**
 * Holds back the chunk that brings the name check (the SDK's own module, fetched when a naming
 * dialog first opens), so the keys below land before it arrives: the race a fast typist meets.
 */
async function slowNameCheck(page: Page): Promise<void> {
  await page.route(/\/dist-[\w-]+\.js$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await route.continue();
  });
}

/**
 * Makes the re-read after a save land while the dialog hides, on purpose, and its answers arrive
 * only once the dialog has hidden and given focus back (wa-after-hide): the re-read then replaces
 * the row whose button just got focus back, the race a slow network brings (Firefox met it by
 * chance about 1 run in 10; left to chance, the race sometimes didn't happen at all).
 *
 * - The dialog's hide is made long (2 s, `--hide-duration`), so the re-read that follows the save's
 *   hand-off (efs-folder-saved) starts inside it.
 * - Every RPC request from the hand-off on is held until the dialog has hidden, then answered.
 * - `trigger` (the button that opened the dialog) must still be in the page when the dialog has
 *   hidden: if an answer were applied while the dialog hides, the re-read would have replaced its
 *   row by then, and `appliedWhileHiding()` says so.
 *
 * Returns how many requests were held (the race happened) and whether any answer got through early.
 */
async function rereadAfterFocusReturns(
  page: Page,
  trigger: Locator,
): Promise<{ held: () => number; appliedWhileHiding: () => Promise<boolean> }> {
  await trigger.evaluate((el) => {
    const w = globalThis as unknown as {
      efsDialog: string;
      efsTriggerGone?: boolean;
    };
    w.efsDialog = 'open';
    for (const d of document.querySelectorAll('wa-dialog'))
      (d as HTMLElement).style.setProperty('--hide-duration', '2s');
    const on = (type: string, run: (event: Event) => void) =>
      document.addEventListener(type, run, true);
    on('efs-folder-saved', () => {
      w.efsDialog = 'saved';
    });
    on('wa-hide', (event) => {
      if ((event.target as Element).localName === 'wa-dialog' && w.efsDialog !== 'hidden')
        w.efsDialog = 'hiding';
    });
    on('wa-after-hide', (event) => {
      if ((event.target as Element).localName !== 'wa-dialog') return;
      w.efsTriggerGone = !el.isConnected;
      w.efsDialog = 'hidden';
    });
  });
  const state = () =>
    page.evaluate(() => (globalThis as unknown as { efsDialog: string }).efsDialog);
  let held = 0;
  // Registered after the chain's own route, so it runs first; fallback() hands on to it.
  await page.route(/^(https:\/\/rpc\.example\.net|http:\/\/127\.0\.0\.1:8545)\//, async (route) => {
    const now = await state().catch(() => '');
    if (now === 'saved' || now === 'hiding') {
      held++;
      await expect.poll(state, { timeout: 10_000 }).toBe('hidden');
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    await route.fallback();
  });
  return {
    held: () => held,
    appliedWhileHiding: () =>
      page.evaluate(
        () => (globalThis as unknown as { efsTriggerGone?: boolean }).efsTriggerGone !== false,
      ),
  };
}

/** Focus is somewhere meaningful, never dropped on the page. */
async function focusKept(page: Page): Promise<void> {
  await expect.poll(() => page.evaluate(() => document.activeElement !== document.body)).toBe(true);
}

test('New folder by keyboard: the name takes focus; Enter twice before the name check arrives plans once; axe clean throughout', async ({
  page,
}) => {
  const chain = await testChain(
    'client-a11y-create',
    'The realm root, then a new folder by keyboard.',
  );
  try {
    await start(page, chain);
    // The rows folder-writes' scrolled-down scan leaves out under the sticky stack (stickyExempt)
    // are scanned whole here: listed, their Tag and lens buttons in the window, nothing over them.
    await rowControlsClear(page, ['readme.txt', 'big.bin', 'remote.txt', 'kite.txt']);
    expect(await axe(page), 'listing').toEqual([]);
    await slowNameCheck(page);
    await addByKeys(page, 'efs-new-folder');
    await expect(dialog(page).locator('wa-input.efs-folder-name')).toBeFocused();
    // Typed and Enter twice before the name check has even arrived (held back above): the
    // Enter waits for it, and plans once, never twice.
    await page.keyboard.type('projects');
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toContainText(
      /\/projects\W+becomes a folder in\W+\/\W+and you show it there/,
    );
    // Exactly one plan for this naming (the dialog counts them: data-plans).
    await expect(page.locator('efs-files-listing efs-files-folder-save')).toHaveAttribute(
      'data-plans',
      '1',
    );
    expect(await axe(page), 'review').toEqual([]);
    chain.step('Keyboard: New folder, type, Enter: reviewed');
    await activate(page, send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(folderRow(page, 'projects')).toBeVisible();
    await expect(addButton(page)).toBeFocused();
    expect(await axe(page), 'after the save').toEqual([]);
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step('Send by keyboard: one send; focus back on Add');
  } finally {
    await chain.finish();
  }
});

test('Rename by keyboard: the name is selected for editing, a refused name is announced, Enter reviews, Send by keyboard', async ({
  page,
}) => {
  const chain = await testChain('client-a11y-rename', 'draft.txt by anvil #6 at the root.');
  try {
    await fileAtRoot(chain, 6, 'draft.txt', 'first words\n');
    await start(page, chain);
    await activate(page, row(page, 'draft.txt').locator('wa-button.efs-entry-rename'));
    const name = dialog(page).locator('wa-input.efs-folder-name');
    await expect(name).toBeFocused();
    await expect(name.locator('input')).toHaveValue('draft.txt');
    // Selected up to its last dot, as file managers do (PM 2026-12-11): typing replaces the name,
    // not the extension.
    await expect.poll(() => selection(name)).toEqual([0, 5]);
    await page.keyboard.press('ControlOrMeta+a');
    // files-name/3 (sdk-v2 fcf5779): an edge space is a name now; a link's own character isn't.
    await page.keyboard.type('final.txt#');
    // A refused name is announced (an alert), and Enter does nothing with it.
    await expect(dialog(page).locator('[role="alert"]')).toContainText("A name can't use");
    expect(await axe(page), 'name refused').toEqual([]);
    await page.keyboard.press('Enter');
    await expect(dialog(page).locator('wa-input.efs-folder-name')).toBeFocused();
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Enter');
    await expect(dialog(page)).toContainText(/Rename\W+draft\.txt\W+to\W+final\.txt/);
    expect(await axe(page), 'rename review').toEqual([]);
    const race = await rereadAfterFocusReturns(
      page,
      row(page, 'draft.txt').locator('wa-button.efs-entry-rename'),
    );
    await activate(page, send(page));
    await expect(row(page, 'final.txt')).toBeVisible();
    // The re-read started while the dialog hid (on purpose), and none of its answers was applied
    // before the dialog had hidden and given focus back to draft.txt's Rename.
    expect(race.held(), 'reads held while the dialog hid').toBeGreaterThan(0);
    expect(await race.appliedWhileHiding(), 'an answer applied while the dialog hid').toBe(false);
    // Then the re-read replaced that row: the listing keeps focus (not the page), as when the
    // dialog's trigger is already gone.
    await expect(entries(page).locator('.efs-listing')).toBeFocused();
    await focusKept(page);
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step('Keyboard: Rename draft.txt to final.txt; one send');
  } finally {
    await chain.finish();
  }
});

test('Move by keyboard: the picker walks up and in by keyboard; Move here and Send by keyboard; axe clean', async ({
  page,
}) => {
  const chain = await testChain('client-a11y-move', 'inbox/{note.txt, sub/} and archive/.');
  try {
    await withInbox(chain);
    await start(page, chain);
    await activate(page, row(page, 'inbox').locator('button.efs-entry-open'));
    await expect(row(page, 'note.txt')).toBeVisible();
    await activate(page, row(page, 'note.txt').locator('wa-button.efs-entry-move'));
    await expect(pickerRow(page, 'sub')).toBeVisible();
    expect(await axe(page), 'picker').toEqual([]);
    // A breadcrumb item without a link is a real <button> inside it: that's what Tab reaches.
    await activate(page, picker(page).locator('wa-breadcrumb-item').first().locator('button'));
    await expect(pickerRow(page, 'archive')).toBeVisible();
    await activate(page, pickerRow(page, 'archive').locator('button.efs-entry-open'));
    await expect(picker(page)).toContainText('No folders in here.');
    await activate(page, dialog(page).locator('wa-button.efs-move-here'));
    await expect(dialog(page)).toContainText(/Move\W+note\.txt\W+to\W+archive/);
    expect(await axe(page), 'move review').toEqual([]);
    await activate(page, send(page));
    await expect(row(page, 'note.txt')).toHaveCount(0);
    await focusKept(page);
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step('Keyboard: Move note.txt into archive/; one send');
  } finally {
    await chain.finish();
  }
});

test('Remove and Restore by keyboard: Keep it takes focus, Escape keeps; Remove, then Restore from the notice', async ({
  page,
}) => {
  const chain = await testChain(
    'client-a11y-remove-restore',
    'shared.txt at the root by anvil #0 (the owner) and by anvil #6.',
  );
  try {
    await fileAtRoot(chain, 0, 'shared.txt', "the owner's\n");
    await fileAtRoot(chain, 6, 'shared.txt', 'mine\n');
    await start(page, chain);
    const remove = row(page, 'shared.txt').locator('wa-button.efs-entry-remove');
    await activate(page, remove);
    await expect(dialog(page).locator('wa-button.efs-folder-keep')).toBeFocused();
    expect(await axe(page), 'remove review').toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(remove).toBeFocused();
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Keyboard: Remove, Escape: kept, focus back on Remove');

    await activate(page, remove);
    await expect(dialog(page).locator('wa-button.efs-folder-keep')).toBeFocused();
    // To Remove by the person's own key: a focus moved there without input isn't their choice,
    // and Keep it takes it back once the dialog has shown (so `activate` could keep instead).
    await page.keyboard.press('Tab');
    await expect(send(page)).toBeFocused();
    await page.keyboard.press('Enter');
    const notice = entries(page).locator('.efs-entries-removed');
    await expect(notice).toContainText(/removed\W+shared\.txt/);
    await expect(notice).toHaveAttribute('role', 'status');
    expect(await axe(page), 'removal notice').toEqual([]);
    chain.step('Keyboard: Remove: one send; the notice is a status');

    await activate(page, entries(page).locator('wa-button.efs-entries-restore'));
    await expect(dialog(page)).toContainText(/Restore\W+shared\.txt\W+here/);
    expect(await axe(page), 'restore review').toEqual([]);
    await activate(page, send(page));
    await expect(row(page, 'shared.txt').locator('.efs-entry-whose')).toHaveText('yours');
    await focusKept(page);
    expect(sendRequests(chain)).toHaveLength(2);
    await chain.idle(500);
    chain.step('Keyboard: Restore from the notice: yours is back');
  } finally {
    await chain.finish();
  }
});

/** A 1×1 PNG. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

test('Upload by keyboard: Enter on Upload opens the file chooser; the name takes focus; Enter reviews', async ({
  page,
}) => {
  const chain = await testChain(
    'client-a11y-upload',
    'The realm root; upload pic.png by keyboard.',
  );
  try {
    await start(page, chain);
    const chooser = page.waitForEvent('filechooser');
    await addByKeys(page, 'efs-upload');
    await (await chooser).setFiles({ name: 'pic.png', mimeType: 'image/png', buffer: PNG_1X1 });
    await expect(dialog(page).locator('wa-input.efs-folder-name')).toBeFocused();
    expect(await axe(page), 'upload naming').toEqual([]);
    await page.keyboard.press('Enter');
    await expect(dialog(page).locator('.efs-upload-type')).toContainText(/image\/png/);
    expect(await axe(page), 'upload review').toEqual([]);
    await activate(page, send(page));
    await expect(row(page, 'pic.png')).toBeVisible();
    await focusKept(page);
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step('Keyboard: Upload pic.png; one send');
  } finally {
    await chain.finish();
  }
});

test('New text file by keyboard: Enter twice before the name check arrives writes it once; focus lands in the text; Review and Send by keyboard', async ({
  page,
}) => {
  const chain = await testChain(
    'client-a11y-new-file',
    'The realm root; a new hello.txt by keyboard.',
  );
  try {
    await start(page, chain);
    await slowNameCheck(page);
    await addByKeys(page, 'efs-new-file');
    await expect(dialog(page).locator('wa-input.efs-folder-name')).toBeFocused();
    await page.keyboard.type('hello.txt');
    // Enter twice, quickly: the editor is started once, never twice.
    await page.evaluate(() => {
      const w = window as unknown as { __composes: number };
      w.__composes = 0;
      document.addEventListener('efs-compose', () => w.__composes++, true);
    });
    await page.keyboard.press('Enter');
    await page.keyboard.press('Enter');
    const editor = preview(page).locator('efs-file-editor');
    await expect(editor.locator('textarea.efs-edit-text')).toBeFocused();
    expect(
      await page.evaluate(() => (window as unknown as { __composes: number }).__composes),
    ).toBe(1);
    await expect(preview(page).locator('efs-file-editor')).toHaveCount(1);
    await page.keyboard.type('Hello by keyboard.\n');
    expect(await axe(page), 'new file editor').toEqual([]);
    await activate(page, editor.locator('wa-button.efs-edit-review-button'));
    const review = page.locator('wa-dialog.efs-edit-review');
    await expect(review).toContainText(/Creates\W+hello\.txt\W+in/);
    expect(await axe(page), 'new file review').toEqual([]);
    await activate(page, review.locator('wa-button.efs-review-send'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('Hello by keyboard.\n');
    // The editor is gone: focus lands on the new file's Edit, never on the page.
    await expect(preview(page).locator('wa-button.efs-edit-start')).toBeFocused();
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step('Keyboard: New text file hello.txt; one send; it opens by its link');
  } finally {
    await chain.finish();
  }
});

test('A selection by keyboard: Space selects rows, the bar is reachable, its Remove reviews both; Escape sends nothing', async ({
  page,
}) => {
  const chain = await testChain('client-a11y-select', 'a.txt and b.txt by anvil #6 at the root.');
  try {
    await fileAtRoot(chain, 6, 'a.txt', 'a\n');
    await fileAtRoot(chain, 6, 'b.txt', 'b\n');
    await start(page, chain);
    for (const name of ['a.txt', 'b.txt']) {
      const box = row(page, name).locator('input.efs-entry-select');
      await box.focus();
      await page.keyboard.press('Space');
      await expect(box).toBeChecked();
    }
    const bar = entries(page).locator('.efs-selection');
    await expect(bar.locator('[role="status"]')).toContainText('2 selected');
    expect(await axe(page), 'selection').toEqual([]);
    await activate(page, bar.locator('wa-button.efs-selection-remove'));
    await expect(dialog(page)).toContainText(/These\W+2\W+entries of yours/);
    expect(await axe(page), 'selection review').toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(0);
    await chain.idle(500);
    chain.step('Keyboard: select two, Remove reviews both, Escape keeps them');
  } finally {
    await chain.finish();
  }
});

/**
 * A phone's width: 320 px wide, the panes as tabs. `tab` is fronted by keyboard, as a person there
 * would reach it before opening a dialog from it.
 */
async function narrow(page: Page, tab: 'Wiki' | 'Data' | 'Selected item'): Promise<void> {
  await page.setViewportSize({ width: 320, height: 568 });
  const it = page.getByRole('tab', { name: tab });
  await activate(page, it);
  await expect(it).toHaveAttribute('aria-selected', 'true');
}

/**
 * A dialog's review, at 320 px, overflows its body: the review's words are a focusable region a
 * keyboard reaches (Shift+Tab from the first footer button) and scrolls, and axe's
 * scrollable-region-focusable runs against a real overflow (PM, 2026-11-27).
 */
async function scrollsByKeyboard(page: Page, d: ReturnType<Page['locator']>): Promise<void> {
  const region = d.locator('.efs-review-body');
  await expect(region).toHaveAttribute('role', 'region');
  await expect(region).toHaveAttribute('tabindex', '0');
  const body = async () =>
    d.evaluate((el) => {
      const part = el.shadowRoot?.querySelector('[part~="body"]');
      return part
        ? { scroll: part.scrollHeight, client: part.clientHeight, top: part.scrollTop }
        : undefined;
    });
  // A real overflow, or this case proves nothing.
  await expect
    .poll(async () => {
      const b = await body();
      return b ? b.scroll > b.client : false;
    })
    .toBe(true);
  expect(await axe(page), 'review at 320 px').toEqual([]);
  await region.focus();
  await expect(region).toBeFocused();
  await page.keyboard.press('PageDown');
  await expect.poll(async () => (await body())?.top ?? 0).toBeGreaterThan(0);
}

test('a long folder review at 320 px scrolls by keyboard: its words are a named region with a tab stop; axe clean', async ({
  page,
}) => {
  const names = Array.from(
    { length: 8 },
    (_, i) =>
      `quarterly-report-for-the-review-dialog-overflow-${String(i + 1).padStart(2, '0')}.txt`,
  );
  const chain = await testChain(
    'client-a11y-long-review',
    'Eight long-named files by anvil #6 at the root, selected and removed: the review lists them all.',
  );
  try {
    for (const name of names) await fileAtRoot(chain, 6, name, 'x\n');
    await start(page, chain);
    await narrow(page, 'Data');
    for (const name of names) {
      const box = row(page, name).locator('input.efs-entry-select');
      await box.focus();
      await page.keyboard.press('Space');
      await expect(box).toBeChecked();
    }
    const bar = entries(page).locator('.efs-selection');
    await expect(bar.locator('[role="status"]')).toContainText('8 selected');
    await activate(page, bar.locator('wa-button.efs-selection-remove'));
    await expect(dialog(page)).toContainText(/These\W+8\W+entries of yours/);
    // A removal still opens on Keep it: the region takes no focus of its own.
    await expect(dialog(page).locator('wa-button.efs-folder-keep')).toBeFocused();
    await scrollsByKeyboard(page, dialog(page));
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(0);
    await chain.idle(500);
    chain.step('Remove eight long names; at 320 px the review scrolls by keyboard; Escape keeps');
  } finally {
    await chain.finish();
  }
});

test('a long tag review at 320 px scrolls by keyboard: its words are a named region with a tab stop; axe clean', async ({
  page,
}) => {
  const chain = await testChain(
    'client-a11y-long-tag-review',
    'note.txt by anvil #6 at the root, tagged with a deep path of long words: the review lists every tag it creates.',
  );
  const d = page.locator('efs-files-folder-save.efs-preview-tag-dialog wa-dialog');
  try {
    await fileAtRoot(chain, 6, 'note.txt', 'note\n');
    await start(page, chain);
    await narrow(page, 'Data');
    await activate(page, row(page, 'note.txt').locator('.efs-entry-open'));
    // At a phone's width a file opened from its row fronts the Preview.
    await expect(page.getByRole('tab', { name: 'Selected item' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(preview(page).locator('.efs-preview-text')).toContainText('note');
    await showDetails(page);
    await activate(page, preview(page).locator('wa-button.efs-preview-tag'));
    await expect(d).toHaveAttribute('open', '');
    await fillTagPath(
      d,
      'quarterly-planning-documents/engineering-department-reviews/twenty-twenty-six-second-half/accessibility-audits',
    );
    await activate(page, d.locator('wa-button.efs-tag-review'));
    await expect(d.locator('.efs-tag-creates')).toContainText(/Creates\W+4\W+new tags/);
    await scrollsByKeyboard(page, d);
    await page.keyboard.press('Escape');
    await expect(d).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(0);
    await chain.idle(500);
    chain.step(
      'Tag with four long words; at 320 px the review scrolls by keyboard; Escape sends nothing',
    );
  } finally {
    await chain.finish();
  }
});

test('Edit README at 320 px brings the Preview to the front with its text focused, also when the README is already open there; axe clean', async ({
  page,
}) => {
  const chain = await testChain(
    'client-a11y-readme-phone',
    'README.md by anvil #6 at the root, edited from the Overview at a phone width.',
  );
  const text = editor(page).locator('textarea.efs-edit-text');
  const tab = (name: string) => page.getByRole('tab', { name });
  // Edit README: a pencil in the Wiki pane's header (at 320 px, in the tab strip's row).
  const edit = page.locator('.efs-pane[data-view="wiki"] wa-button.efs-readme-edit');
  try {
    await fileAtRoot(chain, 6, 'README.md', '# Hello\n\nAt the root.\n');
    await start(page, chain);
    await narrow(page, 'Wiki');
    // From the folder: the README opens by its link, in front, in its editor, the text focused.
    await activate(page, edit);
    await expect(tab('Selected item')).toHaveAttribute('aria-selected', 'true');
    await expect(text).toHaveValue('# Hello\n\nAt the root.\n');
    await expect(text).toBeFocused();
    expect(await axe(page), 'editor at 320 px').toEqual([]);
    chain.step('320 px, Wiki in front: Edit README fronts the Preview, the text focused');
    // The README already open in the Preview, the Wiki in front: the same.
    await activate(page, editor(page).locator('wa-button.efs-edit-cancel'));
    await expect(text).toHaveCount(0);
    await activate(page, tab('Wiki'));
    await expect(tab('Wiki')).toHaveAttribute('aria-selected', 'true');
    await activate(page, edit);
    await expect(tab('Selected item')).toHaveAttribute('aria-selected', 'true');
    await expect(text).toBeFocused();
    expect(sendRequests(chain)).toHaveLength(0);
    await chain.idle(500);
    chain.step('README open, Wiki in front: Edit README fronts the Preview again; nothing sent');
  } finally {
    await chain.finish();
  }
});

test('a review open while the window narrows to a phone stays open, modal and focused; once it closes, its pane is in front', async ({
  page,
}) => {
  const chain = await testChain(
    'client-a11y-narrow-mid-review',
    'mine.txt by anvil #6 at the root; its removal reviewed, then the window narrows to 320 px.',
  );
  try {
    await fileAtRoot(chain, 6, 'mine.txt', 'mine\n');
    await start(page, chain);
    const remove = row(page, 'mine.txt').locator('wa-button.efs-entry-remove');
    await activate(page, remove);
    const keep = dialog(page).locator('wa-button.efs-folder-keep');
    await expect(keep).toBeFocused();
    // A phone rotated (or a window narrowed) mid-review (PM, 2026-11-27).
    await page.setViewportSize({ width: 320, height: 568 });
    await page.waitForTimeout(300);
    // Still shown, still the focus, still modal (Escape below closes it), and axe clean.
    await expect(dialog(page)).toHaveAttribute('open', '');
    await expect(keep).toBeVisible();
    await expect(keep).toBeFocused();
    expect(await axe(page), 'review after narrowing').toEqual([]);
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open');
    // Then the panes are tabs, the review's pane (Files) in front, and focus kept there: at a
    // phone's width the row's buttons are behind its "More" menu (issue 130), so the menu takes
    // the focus Remove had.
    await expect(page.getByRole('tab', { name: 'Data' })).toHaveAttribute('aria-selected', 'true');
    await expect(remove).toHaveCount(0);
    await expect(row(page, 'mine.txt').locator('wa-button.efs-card-more')).toBeFocused();
    expect(sendRequests(chain)).toHaveLength(0);
    await chain.idle(500);
    chain.step('Remove reviewed; narrowed to 320 px: the review stays; Escape: Files in front');
  } finally {
    await chain.finish();
  }
});

test('a removal opens on Keep it unless the person moves: focus put elsewhere without their input goes back to Keep it, so Enter keeps', async ({
  page,
}) => {
  const chain = await testChain('client-a11y-keep-default', 'mine.txt by anvil #6 at the root.');
  try {
    await fileAtRoot(chain, 6, 'mine.txt', 'mine\n');
    await start(page, chain);
    // The show is held open until the test ends it, so the review is on screen and focus is
    // placed before the dialog's own after-show step, however slow the machine (CI 2026-12-12:
    // planning took longer than a 1500 ms show, after-show had passed, and the test's focus stuck).
    // (Set on the element: the app's CSP refuses an injected style sheet.)
    await dialog(page).evaluate((el) =>
      (el as HTMLElement).style.setProperty('--show-duration', '600s'),
    );
    // Ends the show (WA fires wa-after-show when its show animation finishes) and resolves after
    // the dialog's own after-show handler has run.
    const finishShow = () =>
      dialog(page).evaluate(
        (el) =>
          new Promise<void>((resolve) => {
            el.addEventListener('wa-after-show', () => resolve(), { once: true });
            const inner = el.shadowRoot?.querySelector('dialog');
            const finish = () => {
              const running = inner?.getAnimations() ?? [];
              if (running.length === 0) requestAnimationFrame(finish);
              else for (const a of running) a.finish();
            };
            finish();
          }),
      );
    const keep = dialog(page).locator('wa-button.efs-folder-keep');
    const remove = row(page, 'mine.txt').locator('wa-button.efs-entry-remove');

    await press(remove);
    await expect(keep).toBeFocused();
    // Focus placed on Remove by something other than the person (as an autofocus would be): not
    // a choice. Once the dialog has shown, Keep it has focus again, and Enter keeps the entry.
    await send(page).evaluate((el) => (el as HTMLElement).focus());
    await expect(send(page)).toBeFocused();
    await expect(dialog(page)).toHaveAttribute('open', '');
    await finishShow();
    await expect(keep).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'mine.txt')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Remove, focus put on Remove without input: back on Keep it; Enter keeps');

    // The person's own move is theirs: Tab to Remove while the dialog is still showing stays.
    await press(remove);
    await expect(keep).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(send(page)).toBeFocused();
    await finishShow();
    await expect(send(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(0);
    await chain.idle(500);
    chain.step('Remove, the person tabs to Remove while it shows: their focus stays; Escape keeps');
  } finally {
    await chain.finish();
  }
});
