// Folder operations, writes: New folder, Rename, Remove (a release) and Restore, through the
// folder dialog and the same review → send → banner path as edits. The test wallet is anvil #6;
// the realm root's owner and the default Lens are anvil #0. Entries are prepared from Node in live
// and record mode; the replay carries the result.

import { AxeBuilder } from '@axe-core/playwright';
import { link } from '@efs/sdk';
import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import {
  DOUBLE_PRESSES,
  expect,
  fileLink,
  objectLink,
  preview,
  SEEDED,
  save,
  sendRequests,
  sendsStarted,
} from './edit-support.ts';
import {
  addNew,
  clearStickyExempt,
  dialog,
  entries,
  expectNoNewFolder,
  fileAtRoot,
  folderRow,
  frontTab,
  itemName,
  moveHere,
  openRoot,
  openRootAsGuest,
  picker,
  pickerRow,
  renameName,
  row,
  send,
  stickyExempt,
  treeAsColumn,
  UNDER_STICKY,
  withDocs,
  withInbox,
} from './folder-support.ts';
import { pick, press } from './press.ts';
import { booted, dialogsAtRest, showDetails } from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

test('New folder: bad names are refused as typed; then name, review, one send, and it appears under Folders', async ({
  page,
}) => {
  const chain = await testChain('client-folder-create', 'The realm root, then a new folder.');
  try {
    await openRoot(page, chain);
    await addNew(page, 'efs-new-folder');
    const name = dialog(page).locator('wa-input.efs-folder-name');
    await expect(name).toBeFocused();
    // checkName, as typed: Review stays off for a refused name.
    // files-name/3 as the chain has it (sdk-v2 fcf5779): "." and ".." are refused (dot-segment);
    // a name may end in a dot or white space now. The characters links keep are named.
    await name.locator('input').fill('.');
    await expect(dialog(page)).toContainText('A name can\'t be "." or "..".');
    await expect(dialog(page).locator('wa-button.efs-folder-review')).toHaveAttribute(
      'disabled',
      '',
    );
    await name.locator('input').fill('..');
    await expect(dialog(page)).toContainText('A name can\'t be "." or "..".');
    // A final dot or an edge space is a name now: no refusal line while it is typed.
    await name.locator('input').fill('notes.');
    await expect(dialog(page)).not.toContainText("A name can't");
    await name.locator('input').fill('projects ');
    await expect(dialog(page)).not.toContainText("A name can't");
    await name.locator('input').fill('Q&A #3');
    await expect(dialog(page)).toContainText('A name can\'t use # ? % / \\ < > " | : * or ;.');
    await expect(dialog(page).locator('wa-button.efs-folder-review')).toHaveAttribute(
      'disabled',
      '',
    );
    await name.locator('input').fill('projects');
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page)).toContainText(
      /\/projects\W+becomes a folder in\W+\/\W+and you show it there/,
    );
    await expect(dialog(page)).toContainText('One approval in your wallet.');
    // Before the wallet is asked: one line in the review's region says it is public and
    // permanent; what becomes public is behind that line's help.
    const disclosure = dialog(page).locator('[role="region"] p.efs-review-public');
    await expect(disclosure).toHaveText(
      /^Public and permanent: anyone can see this folder's name and your address, and others can keep copies after a removal\.$/,
    );
    await expect(dialog(page).locator('[role="region"] .efs-review-public-short')).toHaveText(
      'Public and permanent.',
    );
    await expect(dialog(page).locator('[role="region"] .efs-review-public-short')).toBeInViewport();
    expect(sendRequests(chain)).toHaveLength(0);
    await dialogsAtRest(page);
    const axe = await new AxeBuilder({ page })
      .include('wa-dialog.efs-folder-save')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    chain.step('New folder "projects": checkName, then planNewFolder (the folder is the path)');
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(save(page, 'saved').or(save(page, 'confirming'))).toBeVisible();
    await expect(folderRow(page, 'projects')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Send: one approval; the listing reads again once it is on the ledger');
  } finally {
    await chain.finish();
  }
});

test('a folder you already show here is refused with its own words, and nothing is sent', async ({
  page,
}) => {
  const chain = await testChain('client-folder-taken', '/projects/ shown by anvil #6 at the root.');
  try {
    await chain.actAs?.(6, async ({ writer, efs, save: done }) => {
      const { planNewFolder } = await import('@efs/sdk/tags');
      await done(await planNewFolder(efs, writer, { path: ['projects'] }));
    });
    await openRoot(page, chain);
    await expect(folderRow(page, 'projects')).toBeVisible();
    await addNew(page, 'efs-new-folder');
    await dialog(page).locator('wa-input.efs-folder-name input').fill('projects');
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page).locator('.efs-folder-refused')).toContainText(
      'Nothing to change: you already say this about the folder here.',
    );
    await expect(send(page)).toHaveCount(0);
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('New folder "projects" again: planNewFolder UNCHANGED, nothing sent');
  } finally {
    await chain.finish();
  }
});

test("a reload whose quiet reconnect lands after the root's first listing: your folder is missing only until it lands (Issue 190)", async ({
  page,
}) => {
  const chain = await testChain(
    'client-reconnect-late-marks',
    "/projects/ shown by anvil #6 at the root; reloaded with the wallet's eth_accounts held until the root's first listing has read.",
  );
  const wallet = page.locator('efs-wallet wa-button.efs-wallet-button');
  try {
    await chain.actAs?.(6, async ({ writer, efs, save: done }) => {
      const { planNewFolder } = await import('@efs/sdk/tags');
      await done(await planNewFolder(efs, writer, { path: ['projects'] }));
    });
    await openRoot(page, chain);
    await expect(folderRow(page, 'projects')).toBeVisible();
    chain.step('Connected as #6: projects, your folder, is listed at the root');

    // The reload's reconnect asks the wallet eth_accounts; hold it, so the root's first listing
    // reads with no account (a guest's Lens, without #6) before the account arrives.
    const held = chain.holdNextAccounts();
    await page.reload();
    await booted(page);
    await held.reached;
    await expect(row(page, 'readme.txt')).toBeVisible();
    await chain.idle(500);
    await expect(wallet).not.toHaveAttribute('data-status', 'CONNECTED');
    await expect(folderRow(page, 'projects')).toHaveCount(0);
    chain.step('Reloaded, the reconnect held: the root lists as a guest, without projects');

    // The account arrives: the folders read again with it (subfolders.ts keys on the reader).
    held.release();
    await expect(wallet).toHaveAttribute('data-status', 'CONNECTED');
    await expect(folderRow(page, 'projects')).toBeVisible();
    await chain.idle(500);
    chain.step('The reconnect lands: projects is listed again, with no press');
  } finally {
    await chain.finish();
  }
});

test('a send the wallet refuses says so in the dialog; nothing is saved, and Send again sends it', async ({
  page,
}) => {
  const chain = await testChain('client-folder-refused', 'New folder, refused once in the wallet.');
  try {
    await openRoot(page, chain);
    await addNew(page, 'efs-new-folder');
    await dialog(page).locator('wa-input.efs-folder-name input').fill('kept');
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    chain.refuseSend(1);
    await press(send(page));
    await expect(dialog(page).locator('.efs-review-not-sent')).toContainText(
      'You declined in your wallet. Nothing was saved.',
    );
    expect(chain.broadcasts).toHaveLength(0);
    await expect(folderRow(page, 'kept')).toHaveCount(0);
    chain.step('Send: the wallet refuses (4001); nothing broadcast');
    await expect(send(page)).toContainText('Send again');
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(folderRow(page, 'kept')).toBeVisible();
    expect(chain.broadcasts).toHaveLength(1);
    chain.step('Send again: the same save, one broadcast');
  } finally {
    await chain.finish();
  }
});

test('storage lost right after a send: "couldn\'t confirm", never "nothing was saved", never sent twice', async ({
  page,
}) => {
  const chain = await testChain(
    'client-folder-unconfirmed',
    'New folder; IndexedDB writes fail right after the wallet broadcasts. The dialog says it could not confirm and pauses that name; once storage is back the banner settles it.',
  );
  try {
    await openRoot(page, chain);
    await addNew(page, 'efs-new-folder');
    await dialog(page).locator('wa-input.efs-folder-name input').fill('lost');
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await chain.breakJournalAfterSend(page);
    await press(send(page));
    // Never "nothing was saved": it may have gone out.
    await expect(dialog(page)).toContainText("We couldn't confirm this save yet. Checking…");
    await expect(dialog(page)).not.toContainText('Nothing was saved');
    chain.step('Send: broadcast; the journal write after it fails (thrown, may have sent)');
    await press(dialog(page).locator('wa-button', { hasText: 'Close' }));
    // (The pause itself is unit-tested in folderHold: here the folder already landed, so a new
    // plan for the same folder is refused as unchanged before any hold applies.)
    await chain.restoreJournal(page);
    chain.step('Storage back: the banner settles the save from the ledger');
    await expect(save(page, 'confirming').or(save(page, 'saved'))).toBeVisible({ timeout: 20_000 });
    await expect(folderRow(page, 'lost')).toBeVisible();
    expect(sendRequests(chain), 'sent exactly once').toHaveLength(1);
  } finally {
    await chain.finish();
  }
});

test('Rename opened in one folder, then Back into another whose reads are held: Review plans the rename where it was opened', async ({
  page,
}) => {
  const chain = await testChain(
    'client-rename-after-back',
    "draft.txt by anvil #6 at the root, docs/ by #0. Into docs/ and back; Rename draft.txt, then the browser's Back into docs/ with docs/'s reads held, and Review: the rename is planned at the root, through the root's Lens (never the listing's, which is between folders). Not sent.",
  );
  try {
    await withDocs(chain);
    await fileAtRoot(chain, 6, 'draft.txt', 'first words\n');
    await openRoot(page, chain);
    await press(row(page, 'docs').locator('button.efs-entry-open'));
    await expect(entries(page)).toContainText('This folder is empty.');
    await press(page.locator('efs-files-view wa-breadcrumb-item').first());
    await expect(row(page, 'draft.txt')).toBeVisible();
    chain.step('Into docs/ and back to the root');

    await press(row(page, 'draft.txt').locator('wa-button.efs-entry-rename'));
    await (await renameName(page)).fill('final.txt');
    // Back into docs/, its reads held: the listing on screen is between folders.
    const docs = (chain.ids.docs as string).slice(2).toLowerCase();
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const hold = async (route: import('@playwright/test').Route) => {
      if (route.request().postData()?.toLowerCase().includes(docs)) await answered;
      await route.fallback();
    };
    await page.route('**/*', hold);
    await page.goBack();
    await expect
      .poll(() => new URL(page.url()).hash)
      .toBe(`#/${objectLink(chain.ids.docs as string)}`);
    await expect(entries(page)).toContainText('Reading this folder\u2026');
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page)).toContainText(/Rename\W+draft\.txt\W+to\W+final\.txt/);
    expect(sendRequests(chain)).toHaveLength(0);
    answer();
    await page.unroute('**/*', hold);
    await chain.idle(500);
    chain.step(
      'Rename draft.txt, Back into docs/ (held), Review: the rename is planned at the root',
    );
  } finally {
    await chain.finish();
  }
});

test('Rename: the review says links keep working and what the old name shows after; the file link still opens it', async ({
  page,
}) => {
  const chain = await testChain('client-folder-rename', 'draft.txt by anvil #6 at the root.');
  try {
    await fileAtRoot(chain, 6, 'draft.txt', 'first words\n');
    await openRoot(page, chain);
    await expect(row(page, 'draft.txt').locator('.efs-entry-whose')).toHaveText('yours');
    // Another author's entries have no Rename or Remove (the seed's readme.txt, by #0).
    await expect(row(page, 'readme.txt')).toBeVisible();
    await expect(row(page, 'readme.txt').locator('wa-button.efs-entry-rename')).toHaveCount(0);
    await press(row(page, 'draft.txt').locator('wa-button.efs-entry-rename'));
    const name = dialog(page).locator('wa-input.efs-folder-name input');
    await expect(name).toHaveValue('draft.txt');
    // Opened by pointer too: the name selected up to its last dot (PM 2026-12-11).
    await expect
      .poll(() =>
        name.evaluate((el) => [
          (el as HTMLInputElement).selectionStart,
          (el as HTMLInputElement).selectionEnd,
        ]),
      )
      .toEqual([0, 5]);
    await name.fill('final.txt');
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page)).toContainText(
      /Rename\W+draft\.txt\W+to\W+final\.txt\W+Links to it keep working/,
    );
    await expect(dialog(page)).toContainText(/nothing is called\W+draft\.txt\W+here/);
    await expect(dialog(page).locator('[role="region"] p.efs-review-public')).toHaveText(
      /^Public and permanent: anyone can see this change and your address, and others can keep copies after a removal\.$/,
    );
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Rename draft.txt to final.txt: planMoveEntries with a new name');
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'final.txt')).toBeVisible();
    await expect(row(page, 'draft.txt')).toHaveCount(0);
    expect(sendRequests(chain)).toHaveLength(1);
    // Links to the file keep working: it opens from its row, by its permanent link, in the Lens
    // the row was shown in.
    await press(row(page, 'final.txt').getByRole('link'));
    await expect
      .poll(() => new URL(page.url()).hash)
      .toContain(objectLink(chain.ids['draft.txt@6'] as string).split('?')[0] as string);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('first words\n');
    // The Lens it was listed in stays in the tab's memory: the URL is a clean object link that
    // never carries the person's trust list.
    expect(new URL(page.url()).hash).not.toContain('lens=');
  } finally {
    await chain.finish();
  }
});

test("Remove releases: the dialog says the other author's same-named file will show; it does; Restore brings yours back", async ({
  page,
}) => {
  const chain = await testChain(
    'client-folder-remove-restore',
    'shared.txt at the root by anvil #0 (in the default Lens) and by anvil #6.',
  );
  try {
    await fileAtRoot(chain, 0, 'shared.txt', "the owner's\n");
    await fileAtRoot(chain, 6, 'shared.txt', 'mine\n');
    await openRoot(page, chain);
    // The place Lens puts the reader first: yours shows.
    await expect(row(page, 'shared.txt').locator('.efs-entry-whose')).toHaveText('yours');
    await press(row(page, 'shared.txt').locator('wa-button.efs-entry-remove'));
    await expect(dialog(page)).toContainText(/Your\W+shared\.txt\W+stops appearing here/);
    await expect(dialog(page)).toContainText(/After this, this view shows .+shared\.txt\W+here/);
    await expect(dialog(page)).toContainText('This removal is itself public. You can restore it.');
    // The shared root has no owner: blocking the name is offered only to a place's owner.
    await expect(dialog(page).locator('wa-button.efs-folder-block')).toHaveCount(0);
    // Keep it is first: Escape keeps the entry, and nothing is sent.
    await expect(dialog(page).locator('wa-button.efs-folder-keep')).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Remove, then Escape: kept, nothing sent');

    await press(row(page, 'shared.txt').locator('wa-button.efs-entry-remove'));
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    // Anvil #0's shared.txt shows through, named (the shared root has no owner to go unlabelled).
    await expect(row(page, 'shared.txt').locator('.efs-entry-whose')).toHaveText(
      /Satoshi Nakamoto, address 0xf39F…2266/,
    );
    await expect(entries(page).locator('.efs-entries-removed')).toContainText(
      /removed\W+shared\.txt/,
    );
    // The notice is its sentence, the Restore button and nothing else. toContainText hid a stray
    // ")" and "}" here from Nov 25 to Dec 19: give a notice an exact-text check, not only a match.
    expect(
      (await entries(page).locator('.efs-entries-removed').innerText()).replace(/\s+/g, ' ').trim(),
    ).toMatch(/^You removed\W+shared\.txt\W+from here\. Restore$/);
    chain.step("Remove: a release; anvil #0's shared.txt shows through");

    await press(entries(page).locator('wa-button.efs-entries-restore'));
    await expect(dialog(page)).toContainText(/Restore\W+shared\.txt\W+here/);
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'shared.txt').locator('.efs-entry-whose')).toHaveText('yours');
    expect(sendRequests(chain)).toHaveLength(2);
    chain.step('Restore: yours is back, first in the place Lens');
  } finally {
    await chain.finish();
  }
});

test('Show removed lists only your removed entries here; Restore puts one back, a folder only with its path', async ({
  page,
}) => {
  const chain = await testChain(
    'client-folder-show-removed',
    'outer/ by anvil #6 at the root, holding old.txt and inner/, both removed by anvil #6.',
  );
  // The listing's rows, and the removed list's (it sits inside the listing).
  const listed = (name: string) =>
    entries(page).locator('.efs-entry:not(.efs-entry-removed)', {
      has: page.locator('.efs-entry-name', { hasText: name }),
    });
  const removedList = page.locator('efs-files-removed');
  const removedRow = (name: string) =>
    removedList.locator('.efs-entry', { has: page.locator('.efs-entry-name', { hasText: name }) });
  try {
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: done }) => {
      const outer = (
        (await done(
          await files.planCreateFolder(efs, writer, { folder: root, name: 'outer', lens }),
        )) as { created: import('@efs/sdk/files').FolderRef }
      ).created;
      await done(
        await files.planCreateFile(efs, writer, {
          folder: outer,
          name: 'old.txt',
          content: new TextEncoder().encode('old\n'),
          lens,
        }),
      );
      await done(await files.planCreateFolder(efs, writer, { folder: outer, name: 'inner', lens }));
      await done(
        await files.planRemoveEntries(efs, writer, {
          entries: [
            { folder: outer, name: 'old.txt' },
            { folder: outer, name: 'inner' },
          ],
          lens,
        }),
      );
      return { outer: outer.directory };
    });
    await openRoot(page, chain);
    await press(entries(page).locator('wa-switch.efs-show-removed'));
    // Said only because the whole list was read (COMPLETE): outer/ is yours, and still here.
    await expect(removedList).toContainText("You haven't removed anything here.");
    chain.step('Show removed at the root: you have removed nothing here');

    await press(listed('outer').locator('button.efs-entry-open'));
    await expect(removedList.locator('.efs-entry')).toHaveCount(2);
    await expect(removedRow('old.txt')).toContainText('Removed');
    await expect(removedRow('inner')).toContainText('Removed');
    await expect(listed('old.txt')).toHaveCount(0);
    const axe = await new AxeBuilder({ page })
      .include('efs-files-listing')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    chain.step('Open outer/: old.txt and inner/ are listed as removed by you');

    // The same folder opened by its link: no trail, but the walk up finds it under the root (its
    // name is yours, and it leads back down), so its path is known and a folder restores here too.
    // Each move waits for the folder's reads to settle, so a replay sees the calls in the recorded
    // order. (A link-opened folder whose path stays unknown: the loop case below.)
    const atRoot = async () => {
      await press(page.locator('wa-breadcrumb wa-breadcrumb-item').first());
      await expect.poll(() => new URL(page.url()).hash).toBe('#/');
      await expect(listed('outer')).toBeVisible();
      await expect(removedList).toContainText("You haven't removed anything here.");
    };
    await atRoot();
    await page.evaluate(
      (hash) => {
        location.hash = hash;
      },
      `#/${objectLink(chain.ids.outer as string)}`,
    );
    await expect(page.locator('efs-files-view wa-breadcrumb-item')).toHaveCount(2);
    await expect(page.locator('efs-files-view wa-breadcrumb-item').last()).toContainText('outer');
    await expect(removedRow('inner').locator('wa-button.efs-removed-restore')).not.toHaveAttribute(
      'disabled',
    );
    await expect(
      removedRow('old.txt').locator('wa-button.efs-removed-restore'),
    ).not.toHaveAttribute('disabled');
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('outer/ opened by its link: the walk up names it Root > outer, so both restore');

    // From the root again: the path is known, and the folder restores.
    await atRoot();
    await press(listed('outer').locator('button.efs-entry-open'));
    await expect(removedRow('inner').locator('wa-button.efs-removed-restore')).not.toHaveAttribute(
      'disabled',
    );
    await press(removedRow('inner').locator('wa-button.efs-removed-restore'));
    await expect(dialog(page)).toContainText(/Restore\W+inner\W+here/);
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(listed('inner')).toBeVisible();
    await expect(removedRow('inner')).toHaveCount(0);
    await expect(removedRow('old.txt')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Restore inner/ from the list: it is back, and no longer listed as removed');
  } finally {
    await chain.finish();
  }
});

/**
 * As icons, a folder's card and a file's are built alike (James, 2026-12-13): every action inside
 * its card (wrapping to a second line where they don't fit, never over the next card), the
 * checkbox in the card's corner, the icon centred above the name, and the name never drawn over
 * its facts. Here inbox/ holds the person's own note.txt and sub/, each with four actions. Back to
 * List after (no read: the layout is the person's setting).
 */
/**
 * Every icon-only action on the rows (or cards) shown has a tooltip with its own name, the words
 * of its hidden label (James, 2026-12-13: "these icons don't have hover text").
 */
async function actionsHaveTooltips(page: Page): Promise<void> {
  const actions = await page.evaluate(() =>
    [...document.querySelectorAll('efs-files-listing .efs-entry-actions > wa-button')].map((b) => ({
      name: b.querySelector('.efs-icon-text')?.textContent?.trim() ?? '',
      tip:
        (b.id &&
          document.querySelector(`wa-tooltip[for="${CSS.escape(b.id)}"]`)?.textContent?.trim()) ||
        undefined,
    })),
  );
  expect(actions.length).toBeGreaterThan(0);
  for (const a of actions) expect(a.tip, a.name).toBe(a.name);
}

async function gridCardsHold(page: Page): Promise<void> {
  await actionsHaveTooltips(page);
  await press(page.locator('wa-radio.efs-entries-layout-icons'));
  await expect(page.locator('efs-files-listing .efs-entries[data-layout="icons"]')).toBeVisible();
  const cards = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'efs-files-listing .efs-entries[data-layout="icons"] > .efs-entry',
      ),
    ].map((li) => {
      const card = li.getBoundingClientRect();
      const box = (sel: string) => li.querySelector(sel)?.getBoundingClientRect();
      // One "more" menu per card (James, 2026-12-14), in its top corner.
      const actions = [...li.querySelectorAll('wa-button.efs-card-more')].map((b) =>
        b.getBoundingClientRect(),
      );
      const icon = box('.efs-entry-open > wa-icon');
      const select = box('.efs-entry-select');
      const name = box('.efs-entry-name');
      const meta = box('.efs-entry-meta');
      return {
        kind: li.getAttribute('data-kind'),
        actions: actions.length,
        inside: actions.every((a) => a.left >= card.left - 0.5 && a.right <= card.right + 0.5),
        centred: icon ? Math.abs(icon.left - card.left - (card.right - icon.right)) < 2 : false,
        corner: select ? select.left - card.left < 16 && select.top - card.top < 16 : false,
        apart: name && meta ? name.bottom <= meta.top + 0.5 : false,
      };
    }),
  );
  const shape = { actions: 1, inside: true, centred: true, corner: true, apart: true };
  expect(cards).toEqual([
    { kind: 'file', ...shape },
    { kind: 'folder', ...shape },
  ]);
  // The menu holds what the list row's buttons do, by keyboard: Tab to it, Enter opens it,
  // Escape gives focus back to it. At least 24 px each way (WCAG 2.5.8).
  const more = row(page, 'note.txt').locator('wa-button.efs-card-more');
  // Its name is hidden text inside (a wa-button host carries no name of its own).
  await expect(more).toContainText(/More for\W+note\.txt/);
  const target = await more.boundingBox();
  expect(target && target.width >= 24 && target.height >= 24).toBe(true);
  await more.focus();
  await page.keyboard.press('Enter');
  const menu = row(page, 'note.txt').locator('wa-dropdown.efs-card-menu');
  await expect(menu.locator('wa-dropdown-item')).toHaveText(['Tag', 'Rename', 'Move', 'Remove']);
  await expect(menu.locator('.efs-card-menu-who')).toHaveText('yours');
  await page.keyboard.press('Escape');
  await expect(menu).not.toHaveAttribute('open');
  await expect(more).toBeFocused();
  await press(page.locator('wa-radio.efs-entries-layout-list'));
  await expect(page.locator('efs-files-listing .efs-entries[data-layout="list"]')).toBeVisible();
}

test('Move a file: the picker opens where it is, walks by names, and it lands in the folder picked', async ({
  page,
}) => {
  const chain = await testChain('client-folder-move-file', 'inbox/{note.txt, sub/} and archive/.');
  try {
    await withInbox(chain);
    await openRoot(page, chain);
    await press(row(page, 'inbox').locator('button.efs-entry-open'));
    await expect(row(page, 'note.txt')).toBeVisible();
    await gridCardsHold(page);
    await press(row(page, 'note.txt').locator('wa-button.efs-entry-move'));
    await expect(dialog(page)).toContainText(/Move\W+note\.txt\W+to…/);
    // It opens in inbox/, where note.txt already is: not a destination.
    await expect(pickerRow(page, 'sub')).toBeVisible();
    await expect(dialog(page)).toContainText("It's already in this folder.");
    await expect(moveHere(page)).toHaveAttribute('disabled', '');
    chain.step('Move note.txt: the picker opens in inbox/, where it already is');

    await press(picker(page).locator('wa-breadcrumb-item').first());
    await expect(pickerRow(page, 'archive')).toBeVisible();
    await press(pickerRow(page, 'archive').locator('button.efs-entry-open'));
    await expect(picker(page)).toContainText('No folders in here.');
    await expect(moveHere(page)).not.toHaveAttribute('disabled');
    chain.step('Up to the root, into archive/: no folders in it, and it can take note.txt');

    await press(moveHere(page));
    await expect(dialog(page)).toContainText(/Move\W+note\.txt\W+to\W+archive/);
    await expect(dialog(page)).toContainText(/Your entry appears in\W+archive/);
    await expect(dialog(page)).not.toContainText('Checked under this lens');
    await expect(dialog(page).locator('[role="region"] p.efs-review-public')).toHaveText(
      /^Public and permanent: anyone can see this change and your address, and others can keep copies after a removal\.$/,
    );
    expect(sendRequests(chain)).toHaveLength(0);
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'note.txt')).toHaveCount(0);
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Review and send: note.txt leaves inbox/');

    await press(page.locator('efs-files-view wa-breadcrumb-item').first());
    await expect(row(page, 'archive')).toBeVisible();
    await press(row(page, 'archive').locator('button.efs-entry-open'));
    await expect(row(page, 'note.txt').locator('.efs-entry-whose')).toHaveCount(0);
    await expect(row(page, 'note.txt')).toBeVisible();
    // The folder's own settings (its theme, nearest folder first) are still being read when the row shows.
    await chain.idle(500);
    chain.step('archive/ lists note.txt');
  } finally {
    await chain.finish();
  }
});

test('a file open by its name, renamed then moved by the person: the address follows in place, Back skips the old name, a reload opens it', async ({
  page,
}) => {
  // QUARANTINE 2026-12-14: in replay (James: drop timing-flaky tests) after its last step the page
  // makes one timing-dependent read of the moved file's place some runs (WebKit 4 of 8, Firefox and
  // Chromium too once the featured lookup is in), so its recording cannot be exact; sealing the step
  // with chain.idle made it worse (9 of 24). All ten steps pass every run. It runs live in Chromium
  // on every CI run, which is the real check.
  test.fixme(
    CHAIN_MODE === 'replay',
    'QUARANTINE 2026-12-14: in replay, a timing-dependent read after the last step',
  );
  const chain = await testChain(
    'client-rename-follows-address',
    'pm-pass.md and moving.md by anvil #6 at the shared path notes/, and archive/ by anvil #6 at the root.',
  );
  try {
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: done }) => {
      const notes = { kind: 'path' as const, words: ['notes'] };
      const made: Record<string, string> = {};
      for (const [name, text] of [
        ['pm-pass.md', 'PM pass.\n'],
        ['moving.md', 'Moving.\n'],
      ] as const) {
        const review = (await done(
          await files.planCreateFile(efs, writer, {
            folder: notes,
            name,
            content: new TextEncoder().encode(text),
            lens,
          }),
        )) as { file: { subject: string } };
        made[name] = review.file.subject;
      }
      await done(
        await files.planCreateFolder(efs, writer, { folder: root, name: 'archive', lens }),
      );
      return made;
    });
    chain.step(
      'anvil #6 names pm-pass.md and moving.md at notes/, and creates archive/ at the root',
    );
    await openRoot(page, chain);
    const hash = () => new URL(page.url()).hash;
    const depth = () => page.evaluate(() => history.length);
    // The Preview's own name for the file (its heading): it follows the listing's re-read.
    const named = itemName(page);
    const settled = () => expect(page.locator('[data-reading]')).toHaveCount(0);

    await page.evaluate(() => {
      location.hash = '#/notes/';
    });
    await press(row(page, 'pm-pass.md').locator('a.efs-entry-open'));
    await expect.poll(hash).toBe('#/notes/pm-pass.md');
    await expect(preview(page)).toContainText('PM pass.');
    await settled();
    const opened = await depth();
    chain.step('#/notes/, then pm-pass.md from its row: opened by its name');

    // Renamed by the person: once the listing shows the new name, so does the address, in place.
    await press(row(page, 'pm-pass.md').locator('wa-button.efs-entry-rename'));
    await (await renameName(page)).fill('renamed.md');
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page)).toContainText(/Rename\W+pm-pass\.md\W+to\W+renamed\.md/);
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'renamed.md')).toBeVisible();
    await expect.poll(hash).toBe('#/notes/renamed.md');
    await expect(named).toHaveText('renamed.md');
    await expect(preview(page)).toContainText('PM pass.');
    await settled();
    expect(await depth()).toBe(opened);
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Rename to renamed.md: the address is #/notes/renamed.md, no new history entry');

    // Back goes to where the file was opened from, never to the old name; Forward to the new one.
    await page.evaluate(() => history.back());
    await expect.poll(hash).toBe('#/notes/');
    await expect(row(page, 'renamed.md')).toBeVisible();
    await settled();
    await page.evaluate(() => history.forward());
    await expect.poll(hash).toBe('#/notes/renamed.md');
    await expect(preview(page)).toContainText('PM pass.');
    await settled();
    chain.step('Back: #/notes/; Forward: #/notes/renamed.md');

    // Moved into a folder: files there link by their object links, so the address is that one.
    await press(row(page, 'moving.md').locator('a.efs-entry-open'));
    await expect.poll(hash).toBe('#/notes/moving.md');
    await expect(preview(page)).toContainText('Moving.');
    await settled();
    const moving = await depth();
    await press(row(page, 'moving.md').locator('wa-button.efs-entry-move'));
    await expect(pickerRow(page, 'archive')).toBeVisible();
    await press(pickerRow(page, 'archive').locator('button.efs-entry-open'));
    await expect(picker(page)).toContainText('No folders in here.');
    await press(moveHere(page));
    await expect(dialog(page)).toContainText(/Move\W+moving\.md\W+to\W+archive/);
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'moving.md')).toHaveCount(0);
    const movedLink = `#/${objectLink(chain.ids['moving.md'] as string)}`;
    await expect.poll(hash).toBe(movedLink);
    await expect(preview(page)).toContainText('Moving.');
    await settled();
    expect(await depth()).toBe(moving);
    expect(sendRequests(chain)).toHaveLength(2);
    chain.step(
      'Move moving.md into archive/: the address is its object link, no new history entry',
    );

    await page.evaluate(() => history.back());
    await expect.poll(hash).toBe('#/notes/renamed.md');
    await expect(preview(page)).toContainText('PM pass.');
    await settled();
    chain.step('Back: #/notes/renamed.md, never #/notes/moving.md');

    // A reload is a guest's until the wallet is connected again, and a name is read in the
    // reader's own view (links.md): with #6 in their view, the guest reads #6's names at notes/,
    // as the person who saved them does. Added through the view control, saved for this device.
    const lens = page.locator('wa-dialog.efs-lens-dialog');
    await press(page.locator('.efs-pathbar-end efs-lens-control wa-button.efs-lens-button'));
    await expect(lens).toHaveAttribute('open', '');
    await lens
      .locator('wa-input.efs-lens-add-input input')
      .fill('0x976EA74026E726554dB657fA54763abd0C3a0aa9');
    await press(lens.locator('wa-button.efs-lens-add-button'));
    await press(lens.locator('wa-button.efs-lens-save'));
    await expect(lens).not.toHaveAttribute('open', '');
    await expect(preview(page)).toContainText('PM pass.');
    await settled();
    chain.step('#6 added to the view, saved on this device');

    // Loaded fresh: the renamed file by its new name, the moved one by its link.
    await page.reload();
    await booted(page);
    await expect(preview(page)).toContainText('PM pass.');
    await expect.poll(hash).toBe('#/notes/renamed.md');
    await settled();
    await page.evaluate(() => history.forward());
    await expect.poll(hash).toBe(movedLink);
    await expect(preview(page)).toContainText('Moving.');
    await settled();
    chain.step('Reload at #/notes/renamed.md opens it; Forward opens the moved file by its link');
  } finally {
    await chain.finish();
  }
});

test("Move a folder: it can't be opened in the picker, its path travels with it, and the review says how far that was checked", async ({
  page,
}) => {
  const chain = await testChain(
    'client-folder-move-folder',
    'inbox/{note.txt, sub/} and archive/.',
  );
  try {
    await withInbox(chain);
    await openRoot(page, chain);
    await press(row(page, 'inbox').locator('button.efs-entry-open'));
    await expect(row(page, 'sub')).toBeVisible();
    await press(row(page, 'sub').locator('wa-button.efs-entry-move'));
    await expect(pickerRow(page, 'sub')).toContainText("This is the folder you're moving.");
    await expect(pickerRow(page, 'sub').locator('button.efs-entry-open')).toBeDisabled();
    chain.step('Move sub/: in the picker, sub/ itself is shown but not opened');

    await press(picker(page).locator('wa-breadcrumb-item').first());
    await expect(pickerRow(page, 'archive')).toBeVisible();
    await press(pickerRow(page, 'archive').locator('button.efs-entry-open'));
    await expect(picker(page)).toContainText('No folders in here.');
    await press(moveHere(page));
    await expect(dialog(page)).toContainText(/Move\W+sub\W+to\W+archive/);
    await expect(dialog(page)).toContainText(
      "Checked under this lens: the destination isn't inside this folder.",
    );
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'sub')).toHaveCount(0);
    await expect(row(page, 'note.txt')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Into archive/, with its path: sub/ leaves inbox/');
  } finally {
    await chain.finish();
  }
});

const editorFor = (page: Page) => preview(page).locator('efs-file-editor');

test('New text file: name it, write it, leave and come back to it, save it, and it opens by its link', async ({
  page,
}) => {
  const chain = await testChain(
    'client-new-text-file',
    'The realm root (with docs/ by anvil #0); a new hello.txt.',
  );
  try {
    await withDocs(chain);
    await openRoot(page, chain);
    await addNew(page, 'efs-new-file');
    await expect(dialog(page)).toContainText('New text file');
    await dialog(page).locator('wa-input.efs-folder-name input').fill('hello.txt');
    await press(dialog(page).locator('wa-button.efs-folder-write'));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(editorFor(page)).toContainText('A new text file in');
    // Focus lands in the text, not back on the toolbar (the dialog gives focus back as it closes).
    await expect(editorFor(page).locator('textarea.efs-edit-text')).toBeFocused();
    await expect(editorFor(page).locator('wa-input.efs-new-name')).toHaveJSProperty(
      'value',
      'hello.txt',
    );
    await editorFor(page).locator('textarea.efs-edit-text').fill('Hello, world.\n');
    chain.step('New text file: named hello.txt, then written in the editor');

    // Leaving keeps it: the folder offers it back, unsaved, with its text. On the way, docs/'s
    // reads are held: until they answer, the root's rows aren't shown (or acted on) as docs/'s.
    let answer = () => {};
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const hold = async (route: import('@playwright/test').Route) => {
      if (route.request().postData()?.includes('"eth_call"')) await answered;
      await route.fallback();
    };
    await page.route('**/*', hold);
    await press(row(page, 'docs').locator('button.efs-entry-open'));
    await expect(page.locator('efs-files-view wa-breadcrumb-item').last()).toContainText('docs');
    // Nothing that writes in the folder is offered for the root's rows under docs/'s name.
    await expect(entries(page).locator('wa-dropdown.efs-add-menu')).toHaveCount(0, {
      timeout: 2_000,
    });
    await expect(entries(page).locator('.efs-entry')).toHaveCount(0, { timeout: 2_000 });
    await expect(entries(page)).toContainText('Reading this folder\u2026');
    answer();
    await page.unroute('**/*', hold);
    await expect(entries(page)).toContainText('This folder is empty.');
    await expect(editorFor(page)).toHaveCount(0);
    await press(page.locator('efs-files-view wa-breadcrumb-item').first());
    await expect(row(page, 'docs')).toBeVisible();
    const unsaved = entries(page).locator('.efs-entry-unsaved');
    await expect(unsaved).toContainText('hello.txt');
    await expect(unsaved).toContainText('Not saved yet');
    await press(unsaved.locator('button.efs-entry-open'));
    await expect(editorFor(page)).toContainText('Your unsaved new file is back.');
    await expect(editorFor(page).locator('textarea.efs-edit-text')).toHaveValue('Hello, world.\n');
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Into docs/ and back: hello.txt is offered back, with its text');

    await press(editorFor(page).locator('wa-button.efs-edit-review-button'));
    const review = page.locator('wa-dialog.efs-edit-review');
    await expect(review).toContainText(/Creates\W+hello\.txt\W+in/);
    await press(review.locator('wa-button.efs-review-send'));
    await expect.poll(() => new URL(page.url()).hash).toContain('/~efs/o/');
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('Hello, world.\n');
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Review and send: once Saved, hello.txt opens by its own link');
  } finally {
    await chain.finish();
  }
});

test('a first file at a shared path nobody registered: New text file and Write the wiki page both say the review creates the path, for everyone and for good', async ({
  page,
}) => {
  const chain = await testChain(
    'client-new-file-new-path',
    'The realm root; the unregistered path fresh/place, then wiki.md written there.',
  );
  try {
    await openRoot(page, chain);
    await page.evaluate(() => {
      location.hash = '#/fresh/place';
    });
    // Without its slash (PM review, blocker 1): nothing can be named place at a path nobody
    // registered, so the path below opens, with its slash.
    await expect.poll(() => new URL(page.url()).hash).toBe('#/fresh/place/');
    await expect(entries(page)).toContainText('Nothing has been put at this path yet.');
    const registers =
      /also creates the shared path\W+\/fresh\/place\/\W+.*for everyone and for good/s;
    const review = page.locator('wa-dialog.efs-edit-review');

    // New text file: the editor's review names the path it creates (PM 2026-12-09, item 8).
    await addNew(page, 'efs-new-file');
    await dialog(page).locator('wa-input.efs-folder-name input').fill('first.md');
    await press(dialog(page).locator('wa-button.efs-folder-write'));
    await editorFor(page).locator('textarea.efs-edit-text').fill('First.\n');
    await press(editorFor(page).locator('wa-button.efs-edit-review-button'));
    await expect(review).toContainText(/Creates\W+first\.md\W+in/);
    await expect(review.locator('.efs-review-new-path')).toContainText(registers);
    await page.keyboard.press('Escape');
    await expect(review).toHaveCount(0);
    chain.step('New text file at fresh/place: the review says it also creates the path');

    // Write the wiki page from the Wiki: the same editor, the same line.
    // Cancel, and discard the text: then the wiki page is a new file of its own.
    await press(editorFor(page).locator('wa-button.efs-edit-cancel'));
    await press(page.locator('wa-dialog.efs-edit-discard wa-button.efs-edit-discard-yes'));
    await expect(editorFor(page)).toHaveCount(0);
    await press(page.locator('efs-files-wiki wa-button.efs-front-write'));
    await editorFor(page).locator('textarea.efs-edit-text').fill('# Place\n');
    await press(editorFor(page).locator('wa-button.efs-edit-review-button'));
    await expect(review).toContainText(/Creates\W+wiki\.md\W+in/);
    await expect(review.locator('.efs-review-new-path')).toContainText(registers);
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Write the wiki page at fresh/place: the review says it too; nothing sent');

    // Sent: once Saved, it opens by its readable link at the path, as its row links (PM review 5).
    await press(review.locator('wa-button.efs-review-send'));
    await expect.poll(() => new URL(page.url()).hash).toBe('#/fresh/place/wiki.md');
    await expect(preview(page)).toContainText('Place');
    await expect(entries(page).locator('.efs-entry-name', { hasText: 'wiki.md' })).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step('Send: once Saved, wiki.md opens as #/fresh/place/wiki.md');
  } finally {
    await chain.finish();
  }
});

test('wiki.md from the Wiki: Write the wiki page where there is none, saved, shown in the Wiki; then Edit wiki page opens it in the editor, also from a cold Preview', async ({
  page,
}) => {
  const chain = await testChain('client-readme-actions', 'notes/ by anvil #6 at the root.');
  try {
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: done }) => {
      await done(await files.planCreateFolder(efs, writer, { folder: root, name: 'notes', lens }));
    });
    chain.step('anvil #6 (the test wallet) creates notes/ at the root');
    await openRoot(page, chain);
    await press(row(page, 'notes').locator('button.efs-entry-open'));
    const wiki = page.locator('efs-files-wiki');
    // No wiki page: the Wiki is still there (PM, slice 1), saying so, with Write the wiki page.
    await expect(wiki.locator('.efs-wiki-empty')).toContainText(
      'This folder has no front page yet.',
    );
    await expect(page.locator('wa-button.efs-readme-edit')).toHaveCount(0);

    // Write: wiki.md (James, 2026-12-13), named already, in the Selected item's editor (no dialog).
    await press(wiki.locator('wa-button.efs-front-write'));
    await expect(editorFor(page)).toContainText('A new text file in');
    await expect(editorFor(page).locator('wa-input.efs-new-name')).toHaveJSProperty(
      'value',
      'wiki.md',
    );
    await editorFor(page).locator('textarea.efs-edit-text').fill('# Notes\n\nWhat this is for.\n');
    // Markdown by its name: the text as it will read, one press away, and back to the same text.
    const formatted = editorFor(page).locator('wa-button.efs-edit-formatted');
    await expect(formatted).toHaveText('Show formatted');
    await press(formatted);
    await expect(
      editorFor(page)
        .getByRole('region', { name: 'Your text, formatted' })
        .getByRole('heading', { name: 'Notes' }),
    ).toBeVisible();
    await expect(editorFor(page).locator('textarea.efs-edit-text')).toHaveCount(0);
    await expect(formatted).toHaveText('Back to editing');
    await expect(formatted).toBeFocused();
    await press(formatted);
    await expect(formatted).toHaveText('Show formatted');
    await expect(editorFor(page).locator('textarea.efs-edit-text')).toHaveValue(
      '# Notes\n\nWhat this is for.\n',
    );
    chain.step('Write the wiki page: wiki.md in the editor; Show formatted and back');
    await press(editorFor(page).locator('wa-button.efs-edit-review-button'));
    const review = page.locator('wa-dialog.efs-edit-review');
    await expect(review).toContainText(/Creates\W+wiki\.md\W+in/);
    await press(review.locator('wa-button.efs-review-send'));
    await expect.poll(() => new URL(page.url()).hash).toContain('/~efs/o/');
    // Saved: it opens by its own link, formatted, and the Wiki shows it with Edit wiki page (at
    // 1280 px a tab beside the Overview, with the Preview open).
    await expect(
      preview(page).locator('.efs-preview-markdown').getByRole('heading', { name: 'Notes' }),
    ).toBeVisible();
    await expect(wiki.locator('.efs-readme-body')).toContainText('What this is for.');
    await expect(wiki.locator('wa-button.efs-front-write')).toHaveCount(0);
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Review and send: wiki.md opens by its link; the Wiki shows it');

    // Edit: the wiki page already open in the Preview opens in its editor, with its text. Edit
    // wiki page is a pencil in the Wiki pane's header, named by its hidden text.
    await frontTab(page, 'Wiki');
    const editReadme = page.locator('.efs-pane[data-view="wiki"] wa-button.efs-readme-edit');
    await expect(
      page.locator('.efs-pane[data-view="wiki"]').getByRole('button', { name: 'Edit wiki page' }),
    ).toBeVisible();
    await press(editReadme);
    await expect(editorFor(page).locator('textarea.efs-edit-text')).toHaveValue(
      '# Notes\n\nWhat this is for.\n',
    );
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Edit wiki page: the editor opens on it; nothing more is sent');

    // From a cold Preview: closed, up to the root and back into notes/ (the Preview shows no
    // file), then Edit wiki page: it waits for the page to open and read, then opens the editor.
    await press(preview(page).locator('wa-button.efs-edit-cancel'));
    await expect(editorFor(page).locator('textarea.efs-edit-text')).toHaveCount(0);
    await press(page.locator('efs-files-view wa-breadcrumb-item').first());
    await press(row(page, 'notes').locator('button.efs-entry-open'));
    await expect(page.locator('efs-pane-host .efs-pane[data-view="preview"]')).toHaveCount(0);
    await press(editReadme);
    await expect(editorFor(page).locator('textarea.efs-edit-text')).toHaveValue(
      '# Notes\n\nWhat this is for.\n',
    );
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step('Edit wiki page from a cold Preview: the editor opens once the page is read');
  } finally {
    await chain.finish();
  }
});

test('a new version of a listed file updates its row without a reload: its size, and Largest first (B1)', async ({
  page,
}) => {
  const chain = await testChain(
    'client-row-after-edit',
    'small.txt and big.txt by anvil #6 at the root, beside docs/ by anvil #0; small.txt edited to the larger.',
  );
  try {
    await withDocs(chain);
    await fileAtRoot(chain, 6, 'small.txt', 'short\n');
    await fileAtRoot(chain, 6, 'big.txt', 'a little longer\n');
    await openRoot(page, chain);
    await expect(row(page, 'small.txt')).toContainText(/\b6\W+bytes\b/);
    await expect(row(page, 'big.txt')).toContainText(/\b16\W+bytes\b/);
    chain.step('small.txt 6 bytes, big.txt 16 bytes');

    await press(row(page, 'small.txt').getByRole('link', { name: 'small.txt' }));
    await press(preview(page).locator('wa-button.efs-edit-start'));
    await page.locator('textarea.efs-edit-text').fill('now the longest of the two\n');
    await press(page.locator('wa-button.efs-edit-review-button'));
    const review = page.locator('wa-dialog.efs-edit-review');
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-review-send'));
    await expect(save(page, 'confirming')).toContainText('Saved · confirming');
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Edit small.txt to 27 bytes; one send; Saved · confirming');

    // The row lists the new size with no reload, and the sort by size uses it.
    await expect(row(page, 'small.txt')).toContainText(/\b27\W+bytes\b/);
    await pick(entries(page).locator('wa-dropdown.efs-entries-sort'), 'size');
    // A folder has no size: last. The fixture seed's own files sit at the root too
    // (efs-fixture-seed/6), so the order is read among these three names only.
    const mine = ['small.txt', 'big.txt', 'docs'];
    await expect
      .poll(async () =>
        (await entries(page).locator('.efs-entry-name').allTextContents())
          .map((n) => n.trim())
          .filter((n) => mine.includes(n)),
      )
      .toEqual(mine);
    await chain.idle(500);
    chain.step('The row says 27 bytes; Largest first puts small.txt on top');
  } finally {
    await chain.finish();
  }
});

test('New text file with a name you already use here: refused in its own words, fixed in place, nothing sent', async ({
  page,
}) => {
  const chain = await testChain('client-new-text-file-taken', 'taken.txt by anvil #6 at the root.');
  try {
    await fileAtRoot(chain, 6, 'taken.txt', 'already here\n');
    await openRoot(page, chain);
    await expect(row(page, 'taken.txt')).toBeVisible();
    await addNew(page, 'efs-new-file');
    await dialog(page).locator('wa-input.efs-folder-name input').fill('taken.txt');
    await press(dialog(page).locator('wa-button.efs-folder-write'));
    await editorFor(page).locator('textarea.efs-edit-text').fill('new words\n');
    await press(editorFor(page).locator('wa-button.efs-edit-review-button'));
    await expect(editorFor(page).locator('.efs-new-refused')).toContainText(
      /You already have something called\W+taken\.txt\W+here/,
    );
    chain.step('taken.txt is yours already: refused, with how to go on');

    await editorFor(page).locator('wa-input.efs-new-name input').fill('fresh.txt');
    await expect(editorFor(page).locator('.efs-new-refused')).toHaveCount(0);
    await press(editorFor(page).locator('wa-button.efs-edit-review-button'));
    const review = page.locator('wa-dialog.efs-edit-review');
    await expect(review).toContainText(/Creates\W+fresh\.txt\W+in/);
    await press(review.locator('wa-button', { hasText: 'Cancel' }).first());
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Renamed in place to fresh.txt: it plans; Cancel sends nothing');
  } finally {
    await chain.finish();
  }
});

/** At the root: New text file `name`, written with `text`, then Review (the review dialog). */
async function writeNewFile(page: Page, name: string, text: string) {
  await addNew(page, 'efs-new-file');
  await dialog(page).locator('wa-input.efs-folder-name input').fill(name);
  await press(dialog(page).locator('wa-button.efs-folder-write'));
  await editorFor(page).locator('textarea.efs-edit-text').fill(text);
  await press(editorFor(page).locator('wa-button.efs-edit-review-button'));
  const review = page.locator('wa-dialog.efs-edit-review');
  await expect(review).toContainText(new RegExp(`Creates\\W+${name.replace('.', '\\.')}\\W+in`));
  return review;
}

/** Two parts: the content, then the finish that binds the name. */
const LARGE_TEXT = `${'x'.repeat(150 * 1024 - 1)}\n`;

test('New text file whose save loses the name to a race: "Review changes" brings it back in the editor at its folder', async ({
  page,
}) => {
  const chain = await testChain(
    'client-new-text-file-reopen',
    'A two-part new big.txt at the root as anvil #6; before Send, #6 creates big.txt elsewhere, so the finish loses the race. Review changes stops the old save and reopens the editor at the root with the text. One eth_sendTransaction.',
  );
  try {
    await openRoot(page, chain);
    const review = await writeNewFile(page, 'big.txt', LARGE_TEXT);
    await expect(review).toContainText('2 approvals in your wallet');
    await fileAtRoot(chain, 6, 'big.txt', 'made elsewhere\n');
    chain.step('Elsewhere: #6 creates big.txt at the root first');
    await press(review.locator('wa-button.efs-review-send'));
    const changed = save(page, 'changed');
    await expect(changed.locator('wa-button.efs-save-reopen')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Send: the content lands; the finish loses the name (changed)');

    const entries = await page.evaluate(() => history.length);
    await press(changed.locator('wa-button.efs-save-reopen'));
    await expect(editorFor(page).locator('.efs-edit-reopened')).toBeVisible();
    // Already at its folder: no second history entry for the same place (Back still leaves it).
    expect(await page.evaluate(() => history.length)).toBe(entries);
    await expect(editorFor(page).locator('wa-input.efs-new-name')).toHaveJSProperty(
      'value',
      'big.txt',
    );
    await expect(editorFor(page).locator('textarea.efs-edit-text')).toHaveValue(LARGE_TEXT);
    await expect(save(page, 'changed')).toHaveCount(0);
    expect(new URL(page.url()).hash).toBe('#/');
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Review changes: the old save stops; the editor is back at the root with the text');
  } finally {
    await chain.finish();
  }
});

test('New text file, storage lost right after Send: "couldn\'t confirm", never "nothing was saved", its place held, settled once', async ({
  page,
}) => {
  const chain = await testChain(
    'client-new-text-file-unconfirmed',
    'New note.txt at the root as anvil #6; IndexedDB writes fail right after the wallet broadcasts. The page says it could not confirm the save and holds the place; once storage is back the banner settles it: Saved · confirming. One eth_sendTransaction.',
  );
  try {
    await openRoot(page, chain);
    const review = await writeNewFile(page, 'note.txt', 'kept through it all\n');
    await chain.breakJournalAfterSend(page);
    await press(review.locator('wa-button.efs-review-send'));
    chain.step('Send: broadcast; the journal write after it fails (thrown, may have sent)');
    await expect(review.locator('.efs-review-unconfirmed')).toContainText(
      "We couldn't confirm this save yet.",
    );
    await expect(page.getByText(/nothing was saved/i)).toHaveCount(0);
    await press(review.locator('wa-button[slot="footer"]'));
    // The text stays, and no new send while it's unconfirmed: the new file's place is held.
    await expect(editorFor(page).locator('textarea.efs-edit-text')).toHaveValue(
      'kept through it all\n',
    );
    await expect(editorFor(page).locator('.efs-edit-blocked')).toBeVisible();
    await expect(editorFor(page).locator('wa-button.efs-edit-review-button')).toHaveAttribute(
      'disabled',
      '',
    );
    await chain.restoreJournal(page);
    chain.step('Storage back: the banner settles the save from the ledger');
    await expect(save(page, 'confirming')).toContainText('Saved · confirming', { timeout: 20_000 });
    await expect(page.getByText(/nothing was saved/i)).toHaveCount(0);
    expect(sendRequests(chain), 'sent exactly once').toHaveLength(1);
  } finally {
    await chain.finish();
  }
});

/** A 1×1 PNG: its signature, not its name, says what it is. */
const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

test('Upload: a PNG named pic.txt is stored as image/png from its bytes, one send, and previews as an image', async ({
  page,
}) => {
  const chain = await testChain('client-upload', 'The realm root; upload pic.txt (a PNG).');
  try {
    await openRoot(page, chain);
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({ name: 'pic.txt', mimeType: 'text/plain', buffer: PNG_1X1 });
    await expect(dialog(page)).toContainText('Upload a file');
    await expect(dialog(page).locator('wa-input.efs-folder-name')).toHaveJSProperty(
      'value',
      'pic.txt',
    );
    chain.step('Upload: the file is read; named by its own name first');

    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page)).toContainText(/Uploads\W+pic\.txt\W+to/);
    await expect(dialog(page).locator('.efs-upload-type')).toContainText(
      /Its type, from its contents:\W+image\/png/,
    );
    await expect(dialog(page).locator('[role="region"] p.efs-review-public')).toHaveText(
      /^Public and permanent: anyone can read this file and see your address, and others can keep copies after a removal\.$/,
    );
    expect(sendRequests(chain)).toHaveLength(0);
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'pic.txt')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Review (image/png from its bytes, not its name), Send: pic.txt is listed');

    await press(row(page, 'pic.txt').locator('a.efs-entry-open'));
    const img = preview(page).locator('img.efs-preview-media');
    await expect(img).toHaveAttribute('src', /^blob:/);
    await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);
    chain.step('Open it: the Preview shows it as an image');
  } finally {
    await chain.finish();
  }
});

/** The Preview's save dialog (Tag, and Upload a new version). */
const previewDialog = (page: Page) =>
  page.locator('efs-files-folder-save.efs-preview-tag-dialog wa-dialog');

test('Upload a new version (v1 parity F1): from the Preview, the picked file becomes the new content under the same name and place; one send; the Preview shows it', async ({
  page,
}) => {
  const chain = await testChain(
    'client-new-version',
    'note.txt by anvil #6 at the root; a new version (note-v2.txt) uploaded from its Preview.',
  );
  const d = previewDialog(page);
  try {
    await fileAtRoot(chain, 6, 'note.txt', 'first\n');
    await openRoot(page, chain);
    await press(row(page, 'note.txt').locator('a.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('first\n');
    await showDetails(page);
    await preview(page)
      .locator('input.efs-version-input')
      .setInputFiles({
        name: 'note-v2.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('second\n'),
      });
    await expect(d).toHaveAttribute('open', '');
    await expect(d).toContainText('Upload a new version');
    await expect(d.locator('.efs-version-intro')).toContainText(
      /note-v2\.txt\W+becomes the new version of\W+note\.txt/,
    );
    chain.step('Upload a new version: note-v2.txt picked; what becomes what');

    await press(d.locator('wa-button.efs-folder-review'));
    await expect(d.locator('.efs-version-review')).toContainText(
      /Saves a new version of\W+note\.txt/,
    );
    // The person's own file: who sees it, as the edit review says.
    await expect(d.locator('.efs-version-audience')).toHaveText(
      'Your edit appears to anyone whose lens includes you.',
    );
    await expect(d.locator('.efs-review-not-visible')).toHaveCount(0);
    await expect(d.locator('.efs-upload-type')).toContainText('text/plain');
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Review: a new version of note.txt, shown first in this view; text/plain');

    await press(d.locator('wa-button.efs-folder-send'));
    await expect(d).not.toHaveAttribute('open');
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('second\n');
    expect(sendRequests(chain)).toHaveLength(1);
    // The same file, by its name and place: no new entry.
    await expect(row(page, 'note.txt')).toBeVisible();
    await expect(row(page, 'note-v2.txt')).toHaveCount(0);
    chain.step('Send: one transaction; the Preview shows the new version; still note.txt');
  } finally {
    await chain.finish();
  }
});

test("Upload a new version of another person's file (v1-eyes F1): the review says whose file it is, that theirs stays, and who sees the new one", async ({
  page,
}) => {
  const chain = await testChain(
    'client-new-version-others-file',
    'readme.txt (the fixture seed, by anvil #0, at the realm root) opened from the root while connected as anvil #6; a new version picked and reviewed, not sent.',
  );
  const d = previewDialog(page);
  try {
    await openRoot(page, chain);
    await press(row(page, 'readme.txt').locator('a.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SEEDED);
    await showDetails(page);
    await preview(page)
      .locator('input.efs-version-input')
      .setInputFiles({ name: 'mine.txt', mimeType: 'text/plain', buffer: Buffer.from('mine\n') });
    await press(d.locator('wa-button.efs-folder-review'));
    await expect(d.locator('.efs-version-review')).toContainText(
      /Saves a new version of\W+readme\.txt/,
    );
    await expect(d.locator('.efs-version-audience')).toHaveText(
      /^\s*This is \W*\S.*\W*'s file\. Your new version is your own: it appears to anyone whose lens includes you, and \W*\S.*\W*'s version stays as it is\.\s*$/,
    );
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step(
      "Review a new version of #0's readme.txt as #6: whose file, theirs stays, who sees it",
    );
  } finally {
    await chain.finish();
  }
});

test('Upload a new version over a newer one than shown: the review says to look again, with no way to send', async ({
  page,
}) => {
  const chain = await testChain(
    'client-new-version-base-changed',
    'note.txt by anvil #6 at the root, open in the Preview; meanwhile #6 saves another version from elsewhere; then a new version is uploaded over the one shown.',
  );
  const d = previewDialog(page);
  try {
    await fileAtRoot(chain, 6, 'note.txt', 'first\n');
    await openRoot(page, chain);
    await press(row(page, 'note.txt').locator('a.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('first\n');
    await chain.actAs?.(6, async ({ files, lens, writer, efs, save: done }) => {
      const file = { kind: 'file', subject: chain.ids['note.txt@6'] } as never;
      const opened = await files.openFile(efs, file, { lens });
      if (opened.status !== 'PRESENT') throw new Error(`openFile: ${opened.status}`);
      await done(
        await files.planEditFile(efs, writer, {
          file,
          base: { kind: 'revision', recordId: opened.file.revision },
          content: new TextEncoder().encode('changed elsewhere\n'),
          lens,
        }),
      );
    });
    chain.step('Elsewhere: anvil #6 saves another version of note.txt');
    await showDetails(page);
    await preview(page)
      .locator('input.efs-version-input')
      .setInputFiles({ name: 'mine.txt', mimeType: 'text/plain', buffer: Buffer.from('mine\n') });
    await press(d.locator('wa-button.efs-folder-review'));
    await expect(d).toContainText(
      'This file has a newer version than the one on screen. Close this, look at the file as it is now, then upload yours again.',
    );
    await expect(d.locator('wa-button.efs-folder-send')).toHaveCount(0);
    await expect(d.getByRole('button', { name: 'Try again' })).toHaveCount(0);
    // Behind the dialog the Preview already shows the file as it is now, as the words say.
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('changed elsewhere\n');
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Review: BASE_CHANGED; told to look again; the Preview shows it as it is now');

    // Closed and picked again: planned over the version now shown, and saved.
    await page.keyboard.press('Escape');
    await expect(d).not.toHaveAttribute('open');
    await showDetails(page);
    await preview(page)
      .locator('input.efs-version-input')
      .setInputFiles({ name: 'mine.txt', mimeType: 'text/plain', buffer: Buffer.from('mine\n') });
    await press(d.locator('wa-button.efs-folder-review'));
    await expect(d.locator('.efs-version-review')).toContainText(
      /Saves a new version of\W+note\.txt/,
    );
    await press(d.locator('wa-button.efs-folder-send'));
    await expect(d).not.toHaveAttribute('open');
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('mine\n');
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Picked again: a new version over the one now shown; one send');
  } finally {
    await chain.finish();
  }
});

test('Upload a new version, linked, where this view shows another version first: the review says so', async ({
  page,
}) => {
  const chain = await testChain(
    'client-new-version-linked-hidden',
    "The seeded readme.txt, opened as anvil #6 by a link carrying the sharer's Lens (the default one: #0's version first); a new version linked at an ar:// address without the check.",
  );
  const d = previewDialog(page);
  try {
    await openRoot(page, chain);
    // Connected, a plain link puts #6's own version first ("You first", D10); a link carrying the
    // sharer's Lens shows #0's first, so #6's new version is saved but not shown first here.
    await page.evaluate(
      (hash) => {
        location.hash = hash;
      },
      `#/${fileLink(chain, true)}`,
    );
    await expect(preview(page).locator('.efs-preview-text')).toBeVisible();
    await showDetails(page);
    await preview(page)
      .locator('input.efs-version-input')
      .setInputFiles({ name: 'mine.txt', mimeType: 'text/plain', buffer: Buffer.from('mine\n') });
    await press(d.locator('wa-button.efs-link-offer'));
    await expect(d.locator('.efs-link-fingerprint')).toContainText(/0x[0-9a-f]{64}/);
    await d
      .locator('wa-input.efs-link-locator input')
      .fill('ar://bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U');
    await press(d.locator('wa-button.efs-link-review'));
    await press(d.locator('.efs-link-unverified wa-button.efs-link-unchecked'));
    await expect(d.locator('.efs-link-says')).toContainText(/Links a new version of/);
    // Saved by #6 where #0's version is shown first: said, linked as on chain.
    await expect(d.locator('.efs-review-not-visible')).toContainText(
      'Your new version will be saved, but this view shows another version of this file first.',
    );
    await page.keyboard.press('Escape');
    await expect(d).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(0);
    await chain.idle(500);
    chain.step(
      'Linked new version, reviewed: not shown first in this view, said; Escape sends nothing',
    );
  } finally {
    await chain.finish();
  }
});

test('Upload: several files at once are refused with a note, and nothing is read or planned', async ({
  page,
}) => {
  const chain = await testChain(
    'client-upload-several',
    'The realm root; two files dropped at once.',
  );
  try {
    await openRoot(page, chain);
    await entries(page)
      .locator('input.efs-upload-input')
      .evaluate((input: HTMLInputElement) => input.setAttribute('multiple', ''));
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles([
        { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('a') },
        { name: 'b.txt', mimeType: 'text/plain', buffer: Buffer.from('b') },
      ]);
    await expect(entries(page).locator('.efs-upload-note')).toContainText(
      'Upload one file at a time for now.',
    );
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Two files at once: said, nothing planned');
  } finally {
    await chain.finish();
  }
});

test('Upload: a file over the limit says how large a file can be saved here, with no retry, and sends nothing', async ({
  page,
}) => {
  const chain = await testChain('client-upload-too-large', 'The realm root; a 1.2 MiB text file.');
  try {
    await openRoot(page, chain);
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({
        name: 'big.txt',
        mimeType: 'text/plain',
        buffer: Buffer.from('x'.repeat(1200 * 1024)),
      });
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page)).toContainText(
      'This file is too large to save here. Files up to about 1 MB can be saved here for now.',
    );
    await expect(dialog(page).locator('wa-button', { hasText: 'Try again' })).toHaveCount(0);
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Review: TOO_LARGE, said with the limit; no retry; nothing sent');
  } finally {
    await chain.finish();
  }
});

/** 150 KiB of text: an upload plans it as two parts, its content first, then the name. */
const TWO_PARTS = Buffer.from(`${'y'.repeat(150 * 1024 - 1)}\n`);

test('a part declined mid-upload, scrolled down: the row says "Partially saved (1 of 2)" with Show, the page says it at once, and Show takes focus to the save in the banner', async ({
  page,
}) => {
  const chain = await testChain(
    'client-row-needs-person',
    'The realm root, in a short window; upload big.txt (150 KiB: a content part, then the name) as anvil #6. The wallet approves part 1 and declines part 2: the save is PARTIAL (1 of 2), handed to the banner as the dialog closes. Scrolled down, the banner is out of view: the row says Partially saved (1 of 2) with Show, and the assertive region says it. Show focuses the save in the banner, scrolled into view.',
  );
  try {
    // A short window, scrolled down. Until 2026-12-12 the banner scrolled away with the page; the
    // saves notifications float over it now, so the row stays in view at the window's bottom.
    await page.setViewportSize({ width: 1280, height: 400 });
    await openRoot(page, chain);
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({ name: 'big.txt', mimeType: 'text/plain', buffer: TWO_PARTS });
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page)).toContainText(/2\W+approvals in your wallet/);
    // Whether a modal <dialog> showed each time the alert changed: one that does leaves the page
    // outside it inert, so a change there goes unheard.
    await page.evaluate(() => {
      const said: boolean[] = [];
      (globalThis as unknown as { saidWhileModal: boolean[] }).saidWhileModal = said;
      const region = document.querySelector('.efs-announcer-urgent');
      if (!region) throw new Error('no assertive region');
      new MutationObserver(() =>
        said.push(
          [...document.querySelectorAll('wa-dialog')].some(
            (d) => d.shadowRoot?.querySelector('dialog')?.open === true,
          ),
        ),
      ).observe(region, { childList: true, characterData: true, subtree: true });
    });
    chain.refuseSend(2);
    await press(send(page));
    chain.step('Send: part 1 approved and sent; part 2 declined (4001)');
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(2);
    if (CHAIN_MODE !== 'replay') expect(chain.broadcasts, 'part 1 only').toHaveLength(1);

    await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
    const banner = save(page, 'declined');
    await expect(banner).toContainText(/You declined part \W*2\W* in your wallet/);
    await expect(banner).toBeInViewport();
    const big = row(page, 'big.txt');
    await expect(big).toBeInViewport();
    await expect(big.locator('.efs-entry-saving')).toHaveText(
      /^\W*Partially saved \(\W*1\W* of \W*2\W*\)\W*$/,
    );
    // Said assertively (role="alert"), in the banner's words; never only "Saving".
    const urgent = page.locator('.efs-announcer-urgent');
    await expect(urgent).toHaveAttribute('role', 'alert');
    await expect(urgent).toHaveText(
      /Partially saved \(\W*1\W* of \W*2\W*\)\. You declined part \W*2\W* in your wallet\./,
    );
    // Said once the review dialog had closed, not into the inert page behind it.
    const said = await page.evaluate(
      () => (globalThis as unknown as { saidWhileModal: boolean[] }).saidWhileModal,
    );
    expect(said.length, 'the alert changed').toBeGreaterThan(0);
    expect(said, 'never while a modal dialog showed').not.toContain(true);
    await dialogsAtRest(page);
    // Scrolled down, a row can stop under the sticky stack: it is left out of the scan, guarded
    // (folder-support.ts stickyExempt); big.txt, the row this test is about, is always scanned.
    await stickyExempt(page, big);
    const axe = await new AxeBuilder({ page })
      .include('efs-files-listing')
      .exclude(`[${UNDER_STICKY}]`)
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    await clearStickyExempt(page);
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    chain.step(
      'Scrolled down: the row says it, with Show; the alert says it; the save shows below',
    );

    // One whole message, the visible word first (WCAG 2.5.3); wa-button drops aria-label, so
    // the name is hidden text and the visible word is hidden from it.
    const show = big.getByRole('button', {
      name: 'Show this save in your saves',
      exact: true,
    });
    await press(show);
    await expect(banner).toBeFocused();
    await expect(banner).toBeInViewport();
    // Read as a group named by its message; focusable only until focus leaves it.
    await expect(
      page.getByRole('group', { name: /^\W*Partially saved \(\W*1\W* of \W*2\W*\)/ }),
    ).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(banner).not.toHaveAttribute('tabindex');
    chain.step('Show: focus on the save in the banner, scrolled into view');
  } finally {
    await chain.finish();
  }
});

test('the same big file into two folders, the second while the first confirms: sent at once, never held', async ({
  page,
}) => {
  const chain = await testChain(
    'client-upload-same-bytes',
    'The realm root (with docs/ by anvil #0); upload big.txt (150 KiB: a content part, then the name), then the same bytes into docs/ while the first is confirming. Its content part is the same publication, but the first save is committed: since sdk-v2 fcf5779 a committed twin holds no content part (only one still on its way does), so the second is sent at once (its content part goes out again, then the name) and lands.',
  );
  try {
    await withDocs(chain);
    await openRoot(page, chain);
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({ name: 'big.txt', mimeType: 'text/plain', buffer: TWO_PARTS });
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page)).toContainText(/2\W+approvals in your wallet/);
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(save(page, 'confirming')).toHaveCount(1);
    expect(sendRequests(chain)).toHaveLength(2);
    chain.step('Upload big.txt at the root: two parts, two sends; Saved · confirming');

    await press(row(page, 'docs').locator('button.efs-entry-open'));
    // docs/ is empty (the seed's files sit at the root): its crumb, then its own listing read.
    await expect(page.locator('efs-files-view wa-breadcrumb-item').last()).toContainText('docs');
    await expect(entries(page)).toContainText('This folder is empty.');
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({ name: 'big.txt', mimeType: 'text/plain', buffer: TWO_PARTS });
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'big.txt')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(4);
    chain.step(
      'The same bytes into docs/: never held; both parts sent; big.txt is listed in docs/',
    );
  } finally {
    await chain.finish();
  }
});

const select = (page: Page, name: string) => row(page, name).locator('input.efs-entry-select');
const selection = (page: Page) => entries(page).locator('.efs-selection');

test('Select a file and a folder, Move them into archive: one review lists both, one send, both leave', async ({
  page,
}) => {
  const chain = await testChain('client-select-move', 'inbox/{note.txt, sub/} and archive/.');
  try {
    await withInbox(chain);
    await openRoot(page, chain);
    await press(row(page, 'inbox').locator('button.efs-entry-open'));
    await expect(row(page, 'sub')).toBeVisible();
    await select(page, 'note.txt').check();
    await select(page, 'sub').check();
    await expect(selection(page)).toContainText('2 selected');
    const axe = await new AxeBuilder({ page })
      .include('efs-files-listing')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    await press(selection(page).locator('wa-button.efs-selection-move'));
    await expect(dialog(page)).toContainText(/Move\W+2\W+entries to…/);
    // sub/ is one of the folders moved: shown, never opened.
    await expect(pickerRow(page, 'sub').locator('button.efs-entry-open')).toBeDisabled();
    chain.step('Select note.txt and sub/, Move…: one picker for both');

    await press(picker(page).locator('wa-breadcrumb-item').first());
    await press(pickerRow(page, 'archive').locator('button.efs-entry-open'));
    await expect(picker(page)).toContainText('No folders in here.');
    await press(moveHere(page));
    await expect(dialog(page)).toContainText(/Move these\W+2\W+entries to\W+archive/);
    await expect(dialog(page).locator('.efs-folder-items li')).toHaveCount(2);
    await expect(dialog(page)).toContainText('Checked under this lens');
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'note.txt')).toHaveCount(0);
    await expect(row(page, 'sub')).toHaveCount(0);
    await expect(selection(page)).toHaveCount(0);
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Into archive/: one review, one send; both leave inbox/');
  } finally {
    await chain.finish();
  }
});

test('a selection with one refused item plans nothing, lists it, and "Leave these out" reviews the rest', async ({
  page,
}) => {
  const chain = await testChain(
    'client-select-refused',
    'inbox/{note.txt, sub/}, and archive/ already holding a note.txt of anvil #6.',
  );
  try {
    await withInbox(chain);
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: done }) => {
      const page1 = await files.listFolder(efs, root, { lens });
      const archive =
        page1.status === 'PRESENT'
          ? page1.rows.find((r) => r.name === 'archive')?.target
          : undefined;
      if (archive?.kind !== 'folder') throw new Error('archive/ not listed');
      await done(
        await files.planCreateFile(efs, writer, {
          folder: archive,
          name: 'note.txt',
          content: new TextEncoder().encode('already archived\n'),
          lens,
        }),
      );
    });
    await openRoot(page, chain);
    await press(row(page, 'inbox').locator('button.efs-entry-open'));
    await expect(row(page, 'sub')).toBeVisible();
    await select(page, 'note.txt').check();
    await select(page, 'sub').check();
    await press(selection(page).locator('wa-button.efs-selection-move'));
    await press(picker(page).locator('wa-breadcrumb-item').first());
    await press(pickerRow(page, 'archive').locator('button.efs-entry-open'));
    await expect(picker(page)).toContainText('No folders in here.');
    await press(moveHere(page));
    await expect(dialog(page).locator('.efs-folder-refused')).toContainText(
      /You already have something called\W+note\.txt\W+here/,
    );
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('note.txt is taken in archive/: the whole selection is refused, and says which');

    await press(dialog(page).locator('wa-button.efs-folder-leave-out'));
    await expect(dialog(page)).toContainText(/Move\W+sub\W+to\W+archive/);
    await expect(dialog(page)).toContainText('Checked under this lens');
    await press(dialog(page).locator('wa-button', { hasText: 'Cancel' }).first());
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Leave these out: sub/ alone is reviewed; Cancel sends nothing');
  } finally {
    await chain.finish();
  }
});

test('Select two files, Remove: one review lists both, one send; the notice offers Restore for both', async ({
  page,
}) => {
  const chain = await testChain('client-select-remove', 'a.txt and b.txt by anvil #6 at the root.');
  try {
    await fileAtRoot(chain, 6, 'a.txt', 'a\n');
    await fileAtRoot(chain, 6, 'b.txt', 'b\n');
    await openRoot(page, chain);
    await select(page, 'a.txt').check();
    await select(page, 'b.txt').check();
    await press(selection(page).locator('wa-button.efs-selection-remove'));
    await expect(dialog(page)).toContainText(/Remove\W+2\W+entries from/);
    await expect(dialog(page)).toContainText(/These\W+2\W+entries of yours stop appearing here/);
    await expect(dialog(page).locator('wa-button.efs-folder-keep')).toBeFocused();
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'a.txt')).toHaveCount(0);
    await expect(row(page, 'b.txt')).toHaveCount(0);
    await expect(entries(page).locator('.efs-entries-removed')).toContainText(
      /You removed\W+2\W+entries/,
    );
    await expect(entries(page).locator('wa-button.efs-entries-restore')).not.toHaveAttribute(
      'disabled',
    );
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Remove both: one review, one send; "You removed 2 entries" with Restore');
  } finally {
    await chain.finish();
  }
});

const treeFolder = (page: Page, name: string) =>
  page.locator(`efs-files-tree wa-tree-item.efs-tree-folder[data-name="${name}"]`);

test('the folder tree: read as it opens, follows the trail both ways, leaves only when read, keyboard and axe', async ({
  page,
}) => {
  const chain = await testChain('client-folder-tree', 'inbox/{note.txt, sub/} and archive/.');
  try {
    // The tree as a column (narrower, it is a drawer).
    await treeAsColumn(page);
    await withInbox(chain);
    await openRoot(page, chain);
    const tree = page.locator('efs-files-tree wa-tree');
    await expect(treeFolder(page, 'inbox')).toBeVisible();
    await expect(treeFolder(page, 'archive')).toBeVisible();
    await expect(treeFolder(page, 'Testnet')).toHaveAttribute('selected', '');
    chain.step('The tree: the root open, its folders listed (in the place Lens), Root selected');

    // Choosing a folder in the tree opens it, and its own folders are read.
    await press(treeFolder(page, 'inbox').locator('span.efs-tree-label').first());
    await expect.poll(() => new URL(page.url()).hash).toContain('/~efs/o/');
    await expect(row(page, 'note.txt')).toBeVisible();
    await expect(treeFolder(page, 'inbox')).toHaveAttribute('selected', '');
    await expect(treeFolder(page, 'sub')).toBeVisible();
    await expect(page.locator('efs-files-view wa-breadcrumb-item')).toHaveCount(2);
    chain.step('Choose inbox/ in the tree: it opens, the breadcrumb names it, sub/ is read');

    // The listing moves the tree: opening sub/ from its row selects it there; read with no
    // folders, it's a leaf (no "Reading…" left behind).
    await press(row(page, 'sub').locator('button.efs-entry-open'));
    await expect(entries(page)).toContainText('This folder is empty.');
    await expect(treeFolder(page, 'sub')).toHaveAttribute('selected', '');
    await expect(treeFolder(page, 'sub').locator('wa-tree-item')).toHaveCount(0);
    // Unopened folders hold a hidden "Reading…" until opened; none shows once reads are done.
    await expect(tree.locator('.efs-tree-reading:visible')).toHaveCount(0);
    chain.step('Open sub/ from the listing: the tree selects it; read with no folders, a leaf');

    const axe = await new AxeBuilder({ page })
      .include('efs-files-tree')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);

    // The keyboard: Enter on a folder in the tree opens it.
    await treeFolder(page, 'archive').focus();
    await page.keyboard.press('Enter');
    await expect(treeFolder(page, 'archive')).toHaveAttribute('selected', '');
    await expect(page.locator('efs-files-view wa-breadcrumb-item')).toHaveCount(2);
    // archive/'s own reads, not the screen sub/ left: its node is read (a leaf), and every read
    // has answered before the case ends (so a recording holds them all).
    await expect(treeFolder(page, 'archive').locator('wa-tree-item')).toHaveCount(0);
    await expect(entries(page)).toContainText('This folder is empty.');
    await chain.idle(500);
    chain.step('Keyboard: Enter on archive/ in the tree opens it');
  } finally {
    await chain.finish();
  }
});

test("the tree's root, read as a leaf for a guest, opens with the person's own folders once they connect", async ({
  page,
}) => {
  const chain = await testChain(
    'client-tree-leaf-connect',
    "inbox/ and archive/ by anvil #6 at the root. A guest's Lens has no folder at the root, so the tree reads the root as a leaf (no expander); connecting as #6 lists #6's folders under it, open.",
  );
  try {
    // The tree as a column (narrower, it is a drawer).
    await treeAsColumn(page);
    await withInbox(chain);
    await openRootAsGuest(page, chain);
    const root = treeFolder(page, 'Testnet');
    // Read, and a leaf: no folder below it, and nothing still reading.
    await expect(root).toBeVisible();
    await expect(root.locator('wa-tree-item')).toHaveCount(0);
    await expect(root).not.toHaveAttribute('expanded');
    await chain.idle(500);
    await expect(root.locator('wa-tree-item')).toHaveCount(0);
    chain.step("As a guest: the tree's root is a leaf");

    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toContainText(
      /Your wallet is on .*Testnet/,
    );
    await page.keyboard.press('Escape');
    await expect(treeFolder(page, 'inbox')).toBeVisible();
    await expect(treeFolder(page, 'archive')).toBeVisible();
    await expect(root).toHaveAttribute('expanded', '');
    await chain.idle(500);
    chain.step("Connected as #6: the root is open, with #6's inbox/ and archive/");
  } finally {
    await chain.finish();
  }
});

test('a folder cycle in the tree is opened one level per expand, five levels round, never on its own', async ({
  page,
}) => {
  const chain = await testChain(
    'client-folder-cycle',
    "anvil #6 (the wallet) makes loop/ and loop/b/; anvil #0 puts its own entry a in loop/b/ pointing back at loop/ (the SDK's tests-only planFolderEntry). In the place Lens (#6, then #0) that's a cycle, loop → b → a → b → … The tree opens it one level per expand, five levels, and reads nothing below what was opened.",
  );
  /** A tree node by its path of names from the root (tree-model.ts treeKey). */
  const node = (names: readonly string[]) =>
    page.locator(
      `efs-files-tree wa-tree-item.efs-tree-folder[data-key="${names.map((n) => `/${n}`).join('')}"]`,
    );
  try {
    // The tree as a column (narrower, it is a drawer).
    await treeAsColumn(page);
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save }) => {
      const made = async (parent: import('@efs/sdk/files').ParentRef, name: string) =>
        (
          (await save(
            await files.planCreateFolder(efs, writer, { folder: parent, name, lens }),
          )) as {
            created: import('@efs/sdk/files').FolderRef;
          }
        ).created;
      const loop = await made(root, 'loop');
      const b = await made(loop, 'b');
      return { loop: loop.directory as string, b: b.directory as string };
    });
    await chain.actAs?.(0, async ({ efs, writer, save }) => {
      const { planFolderEntry } = await import('@efs/sdk/testing');
      await save(
        await planFolderEntry(efs, writer, {
          folder: { kind: 'folder', directory: chain.ids.b as never },
          name: 'a',
          target: { kind: 'folder', directory: chain.ids.loop as never },
        }),
      );
    });
    chain.step('#6 makes loop/ and loop/b/; #0 puts a in loop/b/, pointing back at loop/');
    await openRoot(page, chain);
    // The wallet dialog openRoot closed with Escape holds focus until it has finished closing.
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).not.toHaveAttribute('open');
    await expect(node(['loop'])).toBeVisible();
    // Round the cycle: loop → b → a → b → a → b. Each expand reads that one folder and shows its
    // one child; the child itself is unread (no folders of its own shown) until it is expanded.
    const path = ['loop', 'b', 'a', 'b', 'a', 'b'];
    for (let depth = 1; depth < path.length; depth++) {
      const here = path.slice(0, depth);
      const next = path.slice(0, depth + 1);
      await node(here).focus();
      await page.keyboard.press('ArrowRight');
      await expect(node(here)).toHaveAttribute('expanded', '');
      await expect(node(next)).toBeVisible();
      await expect(node(next).locator('wa-tree-item.efs-tree-folder')).toHaveCount(0);
      await expect(
        page.locator('efs-files-tree wa-tree-item.efs-tree-folder[data-key^="/loop"]'),
      ).toHaveCount(depth + 1);
      await chain.idle(300);
      chain.step(`Expand ${here.join('/')}: one level read, ${next.join('/')} shown and unread`);
    }
    // Still on the root (expanding never navigates), and the page answers.
    await expect(row(page, 'loop')).toBeVisible();
    await chain.idle(500);
  } finally {
    await chain.finish();
  }
});

/** The location bar's crumbs. */
const crumbs = (page: Page) => page.locator('efs-files-view wa-breadcrumb-item');

/** Opens a folder by its object link in this tab (no reload: the wallet stays connected). */
async function openByLink(page: Page, directory: string): Promise<void> {
  await page.evaluate(
    (hash) => {
      location.hash = hash;
    },
    `#/${objectLink(directory)}`,
  );
}

test("a folder opened by its link, two levels down: the breadcrumb names the path from the root, the tree opens along it, another author's name says whose", async ({
  page,
}) => {
  const chain = await testChain(
    'client-trail-root',
    "anvil #6 (the wallet) makes trail/ and trail/deep/; anvil #0 makes trail/theirs/. Each is opened by its object link: the walk up (folderNames) reaches the root, and the names lead back down in the tree's Lens, so the trail is the one from the root.",
  );
  try {
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: done }) => {
      const made = async (parent: import('@efs/sdk/files').ParentRef, name: string) =>
        (
          (await done(
            await files.planCreateFolder(efs, writer, { folder: parent, name, lens }),
          )) as { created: import('@efs/sdk/files').FolderRef }
        ).created;
      const trail = await made(root, 'trail');
      const deep = await made(trail, 'deep');
      return { trail: trail.directory as string, deep: deep.directory as string };
    });
    await chain.actAs?.(0, async ({ files, lens, writer, efs, save: done }) => {
      const theirs = (
        (await done(
          await files.planCreateFolder(efs, writer, {
            folder: { kind: 'folder', directory: chain.ids.trail as never },
            name: 'theirs',
            lens,
          }),
        )) as { created: import('@efs/sdk/files').FolderRef }
      ).created;
      return { theirs: theirs.directory as string };
    });
    chain.step('#6 makes trail/ and trail/deep/; #0 makes trail/theirs/');
    await openRoot(page, chain);
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).not.toHaveAttribute('open');

    await openByLink(page, chain.ids.deep as string);
    await expect(crumbs(page)).toHaveCount(3);
    await expect(crumbs(page).nth(1)).toContainText('trail');
    await expect(crumbs(page).nth(2)).toContainText('deep');
    // Both names are yours: no "named by", nothing "above".
    await expect(page.locator('efs-files-view .efs-crumb-by')).toHaveCount(0);
    await expect(page.locator('efs-files-view .efs-crumb-above')).toHaveCount(0);
    // The tree opens along the path from the root and selects deep/; there is no "above" node.
    await expect(
      page.locator('efs-files-tree wa-tree-item.efs-tree-folder[data-key="/trail/deep"]'),
    ).toHaveAttribute('selected', '');
    await expect(page.locator('efs-files-tree .efs-tree-above')).toHaveCount(0);
    await expect(entries(page)).toContainText('This folder is empty.');
    await chain.idle(300);
    chain.step('trail/deep/ by its link: Root > trail > deep, the tree selects /trail/deep');

    // trail/ on the bar goes up by the path, as one clicked through would.
    await press(crumbs(page).nth(1));
    await expect(row(page, 'deep')).toBeVisible();
    await expect(crumbs(page)).toHaveCount(2);
    await chain.idle(300);

    await openByLink(page, chain.ids.theirs as string);
    await expect(crumbs(page)).toHaveCount(3);
    await expect(crumbs(page).nth(2)).toContainText('theirs');
    // Its name is its creator's (#0), not yours: the folder on screen says whose.
    await expect(crumbs(page).nth(2).locator('.efs-crumb-by')).toContainText(
      /named by \W*Satoshi Nakamoto · 0xf39F/i,
    );
    await expect(
      page.locator('efs-files-tree wa-tree-item.efs-tree-folder[data-key="/trail/theirs"]'),
    ).toHaveAttribute('selected', '');
    const axe = await new AxeBuilder({ page })
      .include('efs-files-view')
      .include('efs-files-tree')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    await expect(entries(page)).toContainText('This folder is empty.');
    await chain.idle(300);
    chain.step('trail/theirs/ by its link: #0\'s name, said as "named by" on the folder on screen');
  } finally {
    await chain.finish();
  }
});

test("a folder named at an address: the tree keeps the address beside Root for the tab, leaving it or not, and selects it when it's on screen", async ({
  page,
}) => {
  const chain = await testChain(
    'client-trail-home',
    "anvil #6 (the wallet) makes projects/ at its own address and projects/themes/. projects/ is opened by its object link: the walk up reaches the address and the names lead back down, so the trail is the one from the address (James, 2026-12-08: Root or docs lost the address, and the address's own node dropped him at Root).",
  );
  try {
    // The tree as a column (narrower, it is a drawer).
    await treeAsColumn(page);
    await chain.actAs?.(6, async ({ account, files, lens, writer, efs, save: done }) => {
      const made = async (parent: import('@efs/sdk/files').ParentRef, name: string) =>
        (
          (await done(
            await files.planCreateFolder(efs, writer, { folder: parent, name, lens }),
          )) as { created: import('@efs/sdk/files').FolderRef }
        ).created;
      const projects = await made({ kind: 'home', address: account as `0x${string}` }, 'projects');
      await made(projects, 'themes');
      return { account6: account, projects: projects.directory as string };
    });
    const six = (chain.ids.account6 as string).toLowerCase();
    const home = page.locator(`efs-files-tree wa-tree-item.efs-tree-folder[data-key="@${six}"]`);
    const projects = page.locator(
      `efs-files-tree wa-tree-item.efs-tree-folder[data-key="@${six}/projects"]`,
    );
    chain.step('#6 makes projects/ at its own address, and projects/themes/');
    await openRoot(page, chain);
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).not.toHaveAttribute('open');

    await openByLink(page, chain.ids.projects as string);
    await expect(crumbs(page)).toHaveCount(2);
    await expect(crumbs(page).nth(1)).toContainText('projects');
    // The tree opens along the path from the address, beside Root, and selects projects/.
    await expect(projects).toHaveAttribute('selected', '');
    await expect(home.locator('.efs-tree-label').first()).toHaveText(
      /^0x[0-9a-f]{4}…[0-9a-f]{4}$/i,
    );
    await expect(page.locator('efs-files-tree .efs-tree-above')).toHaveCount(0);
    await expect(row(page, 'themes')).toBeVisible();
    // Icons: a folder's tile shows its name (it was drawn 0 px tall under its icon).
    await press(entries(page).locator('wa-radio-group.efs-entries-layout wa-radio[value="icons"]'));
    await expect(entries(page).locator('ul.efs-entries')).toHaveAttribute('data-layout', 'icons');
    const name = row(page, 'themes').locator('.efs-entry-name');
    await expect(name).toBeVisible();
    expect((await name.boundingBox())?.height ?? 0).toBeGreaterThan(8);
    await chain.idle(300);
    chain.step("projects/ by its link: 0x… > projects; the tree's address node holds it, selected");

    // Root: the address stays in the tree.
    await press(treeFolder(page, 'Testnet').locator('span.efs-tree-label').first());
    await expect(page).toHaveURL(/#\/$/);
    await expect(treeFolder(page, 'Testnet')).toHaveAttribute('selected', '');
    await expect(home).toBeVisible();
    await expect(projects).toBeVisible();
    await chain.idle(300);
    chain.step('Root: the address and its folders stay in the tree');

    // The address's own node opens the address, and is the node selected there.
    await press(home.locator('span.efs-tree-label').first());
    await expect(page).toHaveURL(new RegExp(`#/${six}$`, 'i'));
    await expect(home).toHaveAttribute('selected', '');
    await expect(row(page, 'projects')).toBeVisible();
    await chain.idle(300);
    chain.step("The address's node: the address opens, its node selected, never Root");

    // New folder is not offered at an address (the folder is the path: made at the root or at a
    // shared path), and says so in the menu.
    await expectNoNewFolder(page);
    await chain.idle(300);
    chain.step('At the address: New folder is not offered, with its reason');

    // A folder under it opens with the trail from the address.
    await press(projects.locator('span.efs-tree-label').first());
    await expect(projects).toHaveAttribute('selected', '');
    await expect(crumbs(page)).toHaveCount(2);
    await expect(row(page, 'themes')).toBeVisible();
    const axe = await new AxeBuilder({ page })
      .include('efs-files-tree')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    await chain.idle(300);
    chain.step('projects/ in the tree: opened from the address, its trail kept');
  } finally {
    await chain.finish();
  }
});

test("a folder opened by its link whose names loop: the path above is shown as a loop, never as one from the root, and a folder can't be restored there", async ({
  page,
}) => {
  const chain = await testChain(
    'client-trail-loop',
    "anvil #6 (the wallet) makes lx/ and lx/ly/, puts a newer entry lx2 for lx/ inside ly/ (the SDK's tests-only planFolderEntry), and removes ly/gone/. Opened by its link, ly/ is named in lx/, and lx/'s newest name is in ly/: a loop.",
  );
  const removedRow = (name: string) =>
    page
      .locator('efs-files-removed')
      .locator('.efs-entry', { has: page.locator('.efs-entry-name', { hasText: name }) });
  try {
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: done }) => {
      const made = async (parent: import('@efs/sdk/files').ParentRef, name: string) =>
        (
          (await done(
            await files.planCreateFolder(efs, writer, { folder: parent, name, lens }),
          )) as { created: import('@efs/sdk/files').FolderRef }
        ).created;
      const lx = await made(root, 'lx');
      const ly = await made(lx, 'ly');
      await made(ly, 'gone');
      await done(
        await files.planRemoveEntries(efs, writer, {
          entries: [{ folder: ly, name: 'gone' }],
          lens,
        }),
      );
      const { planFolderEntry } = await import('@efs/sdk/testing');
      await done(await planFolderEntry(efs, writer, { folder: ly, name: 'lx2', target: lx }));
      return { lx: lx.directory as string, ly: ly.directory as string };
    });
    chain.step('#6 makes lx/, lx/ly/ and removes ly/gone/; then puts lx2 (→ lx/) in ly/');
    await openRoot(page, chain);
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).not.toHaveAttribute('open');

    await openByLink(page, chain.ids.ly as string);
    // Root > Loop > lx2 > ly: the loop is said, in words, and the path is never one from the root.
    await expect(crumbs(page)).toHaveCount(4);
    await expect(crumbs(page).nth(1)).toHaveClass(/efs-crumb-above/);
    await expect(crumbs(page).nth(1)).toContainText('Loop');
    await expect(crumbs(page).nth(1)).toContainText('placed inside each other');
    // Words, not a control (PM, 2026-11-27): nothing in it is a button, so nothing announces a
    // button that does nothing; the folder on screen is the current page.
    await expect(crumbs(page).nth(1).getByRole('button')).toHaveCount(0);
    await expect(crumbs(page).last()).toHaveAttribute('aria-current', 'page');
    // In the accessibility tree: the words are there, and no button carries them.
    const tree = await page.getByRole('navigation', { name: 'Location' }).ariaSnapshot();
    expect(tree).toContain('placed inside each other');
    expect(tree).not.toMatch(/button[^\n]*(Loop|placed inside)/);
    const loopAxe = await new AxeBuilder({ page })
      .include('efs-files-view')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(loopAxe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    await expect(crumbs(page).nth(2)).toContainText('lx2');
    await expect(crumbs(page).nth(3)).toContainText('ly');
    // The tree: beside the root, the same "above" node, holding lx2 > ly, with ly/ selected.
    const above = page.locator('efs-files-tree wa-tree-item.efs-tree-above');
    await expect(above).toContainText('Loop');
    await expect(above.locator('wa-tree-item.efs-tree-walked')).toContainText('lx2');
    await expect(above.locator('wa-tree-item.efs-tree-folder[selected]')).toHaveAttribute(
      'data-name',
      'ly',
    );
    chain.step('ly/ by its link: Root > Loop > lx2 > ly, and the tree says the same');

    // The path from the root isn't known here, so a folder can't be restored (the SDK needs it).
    await press(entries(page).locator('wa-switch.efs-show-removed'));
    await expect(removedRow('gone')).toContainText(
      'Open this folder from the root to restore a folder here.',
    );
    await expect(removedRow('gone').locator('wa-button.efs-removed-restore')).toHaveAttribute(
      'disabled',
      '',
    );
    expect(sendRequests(chain)).toHaveLength(0);
    await chain.idle(300);
    chain.step("Show removed: gone/ can't be restored from a folder whose path isn't known");

    // lx2 on the bar opens lx/ by its link, and walks up from there (its newest name is in ly/).
    await press(crumbs(page).nth(2));
    await expect(row(page, 'ly')).toBeVisible();
    await expect(crumbs(page).nth(1)).toContainText('Loop');
    await chain.idle(300);
    chain.step('lx2 on the bar: lx/ by its link, and the loop again from there');
  } finally {
    await chain.finish();
  }
});

test("a folder opened by its link whose names reach the root but lead elsewhere on the way down: shown with what's above, never as a path from the root", async ({
  page,
}) => {
  const chain = await testChain(
    'client-trail-elsewhere',
    "anvil #0 makes ea/ and ea/eb/; anvil #6 (the wallet) makes ez/ and puts its own eb in ea/ pointing at ez/ (planFolderEntry). Walking up from #0's eb/ names it by its creator in ea/, and ea/ in the root; but down from the root in the tree's Lens (#6 first), ea/eb is #6's, which is ez/.",
  );
  try {
    await chain.actAs?.(0, async ({ files, root, lens, writer, efs, save: done }) => {
      const made = async (parent: import('@efs/sdk/files').ParentRef, name: string) =>
        (
          (await done(
            await files.planCreateFolder(efs, writer, { folder: parent, name, lens }),
          )) as { created: import('@efs/sdk/files').FolderRef }
        ).created;
      const ea = await made(root, 'ea');
      const eb = await made(ea, 'eb');
      return { ea: ea.directory as string, eb: eb.directory as string };
    });
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: done }) => {
      const ez = (
        (await done(
          await files.planCreateFolder(efs, writer, { folder: root, name: 'ez', lens }),
        )) as { created: import('@efs/sdk/files').FolderRef }
      ).created;
      const { planFolderEntry } = await import('@efs/sdk/testing');
      await done(
        await planFolderEntry(efs, writer, {
          folder: { kind: 'folder', directory: chain.ids.ea as never },
          name: 'eb',
          target: ez,
        }),
      );
      return { ez: ez.directory as string };
    });
    chain.step('#0 makes ea/eb/; #6 makes ez/ and puts its own eb (→ ez/) in ea/');
    await openRoot(page, chain);
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).not.toHaveAttribute('open');

    await openByLink(page, chain.ids.eb as string);
    // Root > … > ea > eb: the "…" says why in words; eb is its creator's name.
    await expect(crumbs(page)).toHaveCount(4);
    await expect(crumbs(page).nth(1)).toHaveClass(/efs-crumb-above/);
    await expect(crumbs(page).nth(1)).toContainText('lead to a different folder');
    await expect(crumbs(page).nth(1).getByRole('button')).toHaveCount(0);
    await expect(crumbs(page).nth(2)).toContainText('ea');
    await expect(crumbs(page).nth(3)).toContainText('eb');
    await expect(crumbs(page).nth(3).locator('.efs-crumb-by')).toContainText(
      /named by \W*Satoshi Nakamoto · 0xf39F/i,
    );
    // The tree never opens /ea/eb as this folder: it shows it under the "above" node.
    const above = page.locator('efs-files-tree wa-tree-item.efs-tree-above');
    await expect(above.locator('wa-tree-item.efs-tree-folder[selected]')).toHaveAttribute(
      'data-name',
      'eb',
    );
    await expect(
      page.locator('efs-files-tree wa-tree-item.efs-tree-folder[data-key="/ea/eb"][selected]'),
    ).toHaveCount(0);
    await expect(entries(page)).toContainText('This folder is empty.');
    await chain.idle(300);
    chain.step(
      "#0's eb/ by its link: Root > … > ea > eb (named by #0), under the tree's above node",
    );
  } finally {
    await chain.finish();
  }
});

const wiki = (page: Page) => page.locator('efs-files-wiki');

test("the Wiki shows a folder's README formatted (verified text only), links kept safe", async ({
  page,
}) => {
  const chain = await testChain(
    'client-readme',
    'guide/ by anvil #6 at the root, holding a README.md in the EFS Markdown subset.',
  );
  try {
    await chain.actAs?.(6, async ({ files, root, seeded, lens, writer, efs, save: done }) => {
      const guide = (
        (await done(
          await files.planCreateFolder(efs, writer, { folder: root, name: 'guide', lens }),
        )) as { created: import('@efs/sdk/files').FolderRef }
      ).created;
      const readme = [
        '# Welcome',
        '',
        `This folder has **notes** and [docs](https://example.org/docs). Back to [the seeded folder](${objectLink(seeded.directory)}).`,
        '',
        '- one',
        '- two',
        '',
        '<script>alert(1)</script>',
        '',
        '[not a link](javascript:alert(1))',
      ].join('\n');
      await done(
        await files.planCreateFile(efs, writer, {
          folder: guide,
          name: 'README.md',
          content: new TextEncoder().encode(readme),
          lens,
        }),
      );
    });
    await openRoot(page, chain);
    const empty = wiki(page).locator('.efs-wiki-empty');
    await expect(empty).toContainText('This folder has no front page yet.');
    chain.step('The root has no README: the Wiki says it has no front page yet');

    await press(row(page, 'guide').locator('button.efs-entry-open'));
    const body = wiki(page).locator('.efs-readme-body');
    await expect(body.locator('h3')).toHaveText('Welcome');
    await expect(body.locator('strong')).toHaveText('notes');
    await expect(body.locator('li')).toHaveCount(2);
    const external = body.locator('a', { hasText: 'docs' });
    await expect(external).toHaveAttribute('href', 'https://example.org/docs');
    await expect(external).toHaveAttribute('rel', 'noopener noreferrer');
    // Raw HTML stays text; a javascript: link stays text.
    await expect(body).toContainText('<script>alert(1)</script>');
    await expect(wiki(page).locator('script')).toHaveCount(0);
    await expect(body.locator('a', { hasText: 'not a link' })).toHaveCount(0);
    await expect(wiki(page).locator('.efs-readme-caption')).toContainText('README.md');
    const axe = await new AxeBuilder({ page })
      .include('efs-files-wiki')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    chain.step('Open guide/: its README, verified, formatted; raw HTML and javascript: stay text');

    // An EFS link in the README opens in the app.
    // The deployment's seeded Directory (an ordinary folder since sdk-v2 eb9f626: the shared root
    // has no object link) has no README either.
    await press(body.locator('a', { hasText: 'the seeded folder' }));
    await expect.poll(() => new URL(page.url()).hash).toContain('/~efs/o/');
    await expect(empty).toContainText('This folder has no front page yet.');
    await chain.idle(500);
    chain.step('Its EFS link opens the seeded folder, in the app');
  } finally {
    await chain.finish();
  }
});

/**
 * mine/ by anvil #6 at the root, holding note.txt by #6 (and, with `other`, one by anvil #0: the
 * default Lens's author, so this view would show it through).
 */
async function withMine(chain: TestChain, other: boolean): Promise<void> {
  await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: done }) => {
    const mine = (
      (await done(
        await files.planCreateFolder(efs, writer, { folder: root, name: 'mine', lens }),
      )) as {
        created: import('@efs/sdk/files').FolderRef & { owner: string };
      }
    ).created;
    await done(
      await files.planCreateFile(efs, writer, {
        folder: mine,
        name: 'note.txt',
        content: new TextEncoder().encode('mine\n'),
        lens,
      }),
    );
    return { mine: mine.directory, mineOwner: mine.owner };
  });
  if (!other) return;
  await chain.actAs?.(0, async ({ files, lens, writer, efs, save: done }) => {
    const mine = {
      kind: 'folder',
      directory: chain.ids.mine,
      owner: chain.ids.mineOwner,
    } as unknown as import('@efs/sdk/files').FolderRef;
    await done(
      await files.planCreateFile(efs, writer, {
        folder: mine,
        name: 'note.txt',
        content: new TextEncoder().encode('theirs\n'),
        lens,
      }),
    );
  });
}

test("Remove and block this name: only the place's owner is offered it; the review says what it blocks; nothing shows after", async ({
  page,
}) => {
  const chain = await testChain(
    'client-remove-block',
    'mine/ by anvil #6, holding note.txt by #6 and note.txt by #0 (in the default Lens).',
  );
  try {
    await withMine(chain, true);
    await openRoot(page, chain);
    await press(row(page, 'mine').locator('button.efs-entry-open'));
    await expect(row(page, 'note.txt').locator('.efs-entry-whose')).toHaveCount(0);
    await press(row(page, 'note.txt').locator('wa-button.efs-entry-remove'));
    // A plain removal first: #0's note.txt (in this view's Lens) would show through.
    await expect(dialog(page)).toContainText(/After this, this view shows .+note\.txt\W+here/);
    await press(dialog(page).locator('wa-button.efs-folder-block'));
    await expect(dialog(page)).toContainText(/Remove and block\W+note\.txt\W+in\W+mine/);
    await expect(dialog(page).locator('.efs-folder-block-detail')).toContainText(
      /Other people's files called\W+note\.txt\W+won't show here either/,
    );
    await expect(dialog(page).locator('.efs-folder-block-rule')).toContainText(
      'other apps may still show those files',
    );
    await expect(dialog(page)).toContainText(/After this, nothing is called\W+note\.txt\W+here/);
    chain.step('Remove, then Remove and block this name instead: planned as a block, said in full');

    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'note.txt')).toHaveCount(0);
    await expect(entries(page).locator('.efs-entries-removed')).toContainText(
      /You removed and blocked\W+note\.txt\W+here/,
    );
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step("Send: neither note.txt shows here now (yours removed, #0's blocked)");
  } finally {
    await chain.finish();
  }
});

test('Restore unblocks a blocked name: listed as "Removed and blocked", the review says so, one send, yours is back', async ({
  page,
}) => {
  const chain = await testChain(
    'client-restore-unblock',
    'mine/ by anvil #6 with note.txt, removed and blocked by #6 from Node.',
  );
  try {
    await withMine(chain, false);
    await chain.actAs?.(6, async ({ files, lens, writer, efs, save: done }) => {
      const mine = {
        kind: 'folder',
        directory: chain.ids.mine,
        owner: chain.ids.mineOwner,
      } as unknown as import('@efs/sdk/files').FolderRef;
      await done(
        await files.planRemoveEntries(efs, writer, {
          entries: [{ folder: mine, name: 'note.txt' }],
          hide: true,
          lens,
        }),
      );
    });
    await openRoot(page, chain);
    await press(row(page, 'mine').locator('button.efs-entry-open'));
    await expect(entries(page)).toContainText('This folder is empty.');
    await press(entries(page).locator('wa-switch.efs-show-removed'));
    const removed = page.locator('efs-files-removed .efs-entry');
    await expect(removed).toContainText('Removed and blocked');
    await press(removed.locator('wa-button.efs-removed-restore'));
    await expect(dialog(page).locator('.efs-folder-unblock')).toContainText(
      'This also unblocks the name here.',
    );
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    // The listing and the removed list are read again apart, in either order: for a moment both
    // can show note.txt. The entry, never its removed row; then the removed list is empty.
    await expect(
      entries(page).locator('.efs-entry:not(.efs-entry-removed)', {
        has: page.locator('.efs-entry-name', { hasText: 'note.txt' }),
      }),
    ).toBeVisible();
    await expect(page.locator('efs-files-removed')).toContainText(
      "You haven't removed anything here.",
    );
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step('Show removed, Restore: it unblocks the name; note.txt is back');
  } finally {
    await chain.finish();
  }
});

test('a block with nothing of yours under it (NEVER_BOUND) offers Unblock, not Restore; Unblock shows the other entry again', async ({
  page,
}) => {
  const chain = await testChain(
    'client-folder-unblock',
    'theirs.txt at the root by anvil #0 (the owner); anvil #6 blocks that name with nothing of its own there (a lone block, planLoneHide).',
  );
  const listed = (name: string) =>
    entries(page).locator('.efs-entry:not(.efs-entry-removed)', {
      has: page.locator('.efs-entry-name', { hasText: name }),
    });
  try {
    await fileAtRoot(chain, 0, 'theirs.txt', "the owner's\n");
    await chain.actAs?.(6, async ({ root, lens, writer, efs, save: done }) => {
      const { planLoneHide } = await import('@efs/sdk/testing');
      await done(await planLoneHide(efs, writer, { folder: root, name: 'theirs.txt', lens }));
    });
    await openRoot(page, chain);
    // You first: your block hides the owner's theirs.txt from this view.
    await expect(listed('theirs.txt')).toHaveCount(0);
    await press(entries(page).locator('wa-switch.efs-show-removed'));
    const removed = page.locator('efs-files-removed .efs-entry', {
      has: page.locator('.efs-entry-name', { hasText: 'theirs.txt' }),
    });
    await expect(removed).toHaveAttribute('data-last', 'NEVER_BOUND');
    await expect(removed).toContainText("You blocked someone else's entry at this name");
    await expect(removed.locator('wa-button.efs-removed-restore')).toHaveCount(0);
    await expect(removed.locator('wa-button.efs-removed-unhide')).toHaveText(
      /Unblock\W+theirs\.txt/,
    );
    const axe = await new AxeBuilder({ page })
      .include('efs-files-listing')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    chain.step('Show removed: your lone block is listed with Unblock, never Restore');

    await press(removed.locator('wa-button.efs-removed-unhide'));
    await expect(dialog(page)).toContainText(/Unblock\W+theirs\.txt\W+here/);
    // What shows at the name afterwards: the owner's entry.
    await expect(dialog(page).locator('.efs-folder-after')).toContainText(/theirs\.txt/);
    await expect(send(page)).toHaveText('Unblock');
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(listed('theirs.txt')).toBeVisible();
    await expect(page.locator('efs-files-removed')).toContainText(
      "You haven't removed anything here.",
    );
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step("Unblock: one send; the owner's theirs.txt shows here again");
  } finally {
    await chain.finish();
  }
});

/** Lists the whole folder on screen: "Keep looking" until there is no next page. */
async function listAll(page: Page, first: string): Promise<void> {
  await expect(row(page, first)).toBeVisible();
  const more = entries(page).locator('wa-button.efs-entries-more');
  while ((await more.count()) > 0) {
    await press(more);
    await expect(entries(page).locator('wa-button.efs-entries-more[loading]')).toHaveCount(0);
  }
}

const BULK = Array.from({ length: 64 }, (_, i) => `f${String(i).padStart(2, '0')}.txt`);

test('64 entries selected: Move them all, then Remove them all; every part is sent, and each save completes', async ({
  page,
}) => {
  // The path a kernel floor the planners didn't count broke (sdk-v2 db9dc26): batches of about
  // 40 or more were planned over the 2^24 cap and refused on every try. The live chain only: its
  // transcript would be all setup.
  test.skip(CHAIN_MODE !== 'live', 'live chain only (pnpm test:e2e:live)');
  test.setTimeout(600_000);
  const chain = await testChain('client-select-64', 'bulk/ with 64 files and dest/, by anvil #6.');
  try {
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save: done }) => {
      const folderIn = async (name: string) =>
        (
          (await done(await files.planCreateFolder(efs, writer, { folder: root, name, lens }))) as {
            created: import('@efs/sdk/files').FolderRef;
          }
        ).created;
      const bulk = await folderIn('bulk');
      await folderIn('dest');
      for (const name of BULK) {
        await done(
          await files.planCreateFile(efs, writer, {
            folder: bulk,
            name,
            content: new TextEncoder().encode(`${name}\n`),
            lens,
          }),
        );
      }
    });
    await openRoot(page, chain);
    const prompts = dialog(page).locator('.efs-review-prompts');
    /** The parts the review says it will send (one approval each: the test wallet doesn't batch). */
    const parts = async () => {
      const text = (await prompts.textContent()) ?? '';
      if (/One approval/.test(text)) return 1;
      const n = Number(/(\d+)\s*approvals/.exec(text.replace(/[\u2066-\u2069]/g, ''))?.[1]);
      expect(n, text).toBeGreaterThan(1);
      return n;
    };
    // Every part committed (COMPLETE): "Saved · confirming", or "Saved" once final. Each save
    // stays in the banner, and none may show anything else.
    const complete = page.locator(
      'efs-saves-banner .efs-save:is([data-outcome="confirming"], [data-outcome="saved"])',
    );
    const saves = page.locator('efs-saves-banner .efs-save');
    const selectAll = async () => {
      await listAll(page, BULK[0] as string);
      await expect(entries(page).locator('.efs-entry')).toHaveCount(BULK.length);
      for (const name of BULK) await select(page, name).check();
      await expect(selection(page)).toContainText(`${BULK.length} selected`);
    };

    // Move all 64 into dest/.
    await press(row(page, 'bulk').locator('button.efs-entry-open'));
    await selectAll();
    await press(selection(page).locator('wa-button.efs-selection-move'));
    await press(picker(page).locator('wa-breadcrumb-item').first());
    await press(pickerRow(page, 'dest').locator('button.efs-entry-open'));
    await press(moveHere(page));
    await expect(dialog(page)).toContainText(/Move these\W+64\W+entries to\W+dest/, {
      timeout: 60_000,
    });
    const moveParts = await parts();
    const before = sendRequests(chain).length;
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open', '', { timeout: 120_000 });
    await expect(complete).toHaveCount(1, { timeout: 120_000 });
    await expect(saves).toHaveCount(1);
    expect(sendRequests(chain).length - before, 'every move part sent once').toBe(moveParts);
    await expect(entries(page).locator('.efs-entry')).toHaveCount(0, { timeout: 60_000 });
    chain.step(`Move 64 into dest/: ${moveParts} parts, each sent once; Saved; bulk/ is empty`);

    // Remove all 64 from dest/.
    await press(page.locator('wa-breadcrumb wa-breadcrumb-item').first());
    await press(row(page, 'dest').locator('button.efs-entry-open'));
    await selectAll();
    await press(selection(page).locator('wa-button.efs-selection-remove'));
    await expect(dialog(page)).toContainText(/Remove\W+64\W+entries from/, { timeout: 60_000 });
    const removeParts = await parts();
    const sentBefore = sendRequests(chain).length;
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open', '', { timeout: 120_000 });
    await expect(entries(page).locator('.efs-entry')).toHaveCount(0, { timeout: 120_000 });
    await expect(entries(page).locator('.efs-entries-removed')).toContainText(
      /You removed\W+64\W+entries/,
      { timeout: 60_000 },
    );
    await expect(complete).toHaveCount(2, { timeout: 120_000 });
    await expect(saves).toHaveCount(2);
    expect(sendRequests(chain).length - sentBefore, 'every remove part sent once').toBe(
      removeParts,
    );
    chain.step(`Remove 64 from dest/: ${removeParts} parts, each sent once; dest/ is empty`);
    // The counts shrink once the tag release brings the kernel's own floor: logged, not pinned.
    console.log(`select-64: ${JSON.stringify({ move: moveParts, remove: removeParts })}`);
  } finally {
    await chain.finish();
  }
});

/** Goes to `hash` in the same page (a link followed in the app). */
const goTo = (page: Page, hash: string) =>
  page.evaluate((h) => {
    location.hash = h;
  }, hash);

test("At someone else's address: New text file says who sees your entry before you sign; New folder is not offered; no Block there", async ({
  page,
}) => {
  const chain = await testChain(
    'client-home-attach',
    'anvil #5 places pet.txt at its own address; anvil #6 (the wallet) adds a text file there.',
  );
  try {
    await chain.actAs?.(5, async ({ files, lens, writer, efs, account, save: done }) => {
      await done(
        await files.planCreateFile(efs, writer, {
          folder: { kind: 'home', address: account as `0x${string}` },
          name: 'pet.txt',
          content: new TextEncoder().encode('pet.txt by #5\n'),
          lens,
        }),
      );
      return { account5: account };
    });
    const five = chain.ids.account5 as string;
    await openRoot(page, chain);
    await goTo(page, `#/${five}`);
    await expect(row(page, 'pet.txt')).toBeVisible();
    // Not your address: nothing of anyone else's to block here.
    await expect(row(page, 'pet.txt').locator('wa-button.efs-entry-block')).toHaveCount(0);
    await expectNoNewFolder(page);
    chain.step("At #5's address: New folder is not offered, with its reason");

    await addNew(page, 'efs-new-file');
    await dialog(page).locator('wa-input.efs-folder-name input').fill('hello.txt');
    await press(dialog(page).locator('wa-button.efs-folder-write'));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await editorFor(page).locator('textarea.efs-edit-text').fill('Hello from #6.\n');
    await press(editorFor(page).locator('wa-button.efs-edit-review-button'));
    const review = page.locator('wa-dialog.efs-edit-review');
    await expect(review).toContainText(/Creates\W+hello\.txt\W+in/);
    await expect(review.locator('.efs-attach-notice')).toContainText(
      /Your entry appears at\W+0x[0-9A-Fa-f]{4}…[0-9A-Fa-f]{4}\W+for you, for anyone whose view includes you/,
    );
    await press(review.locator('wa-button.efs-review-send'));
    await expect.poll(() => new URL(page.url()).hash).toContain('/~efs/o/');
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('Hello from #6.\n');
    expect(sendRequests(chain)).toHaveLength(1);
    await goTo(page, `#/${five}`);
    await expect(row(page, 'hello.txt').locator('.efs-entry-whose')).toHaveText('yours');
    await chain.idle(500);
    chain.step(
      "New text file at #5's address: the review says who sees your entry; saved, it opens by its link and shows there as yours",
    );
  } finally {
    await chain.finish();
  }
});

test("At your own address: writes need no notice; Block someone else's entry there, it's gone for you; Unblock brings it back", async ({
  page,
}) => {
  const chain = await testChain(
    'client-home-block',
    "anvil #0 (in the default Lens) places spam.txt at anvil #6's address; #6 (the wallet) adds notes.txt there, blocks spam.txt, then unblocks it.",
  );
  try {
    await chain.actAs?.(6, async ({ account }) => ({ account6: account }));
    const six = chain.ids.account6 as string;
    await chain.actAs?.(0, async ({ files, lens, writer, efs, save: done }) => {
      await done(
        await files.planCreateFile(efs, writer, {
          folder: { kind: 'home', address: six as `0x${string}` },
          name: 'spam.txt',
          content: new TextEncoder().encode('spam by #0\n'),
          lens,
        }),
      );
    });
    await openRoot(page, chain);
    await goTo(page, `#/${six}`);
    await expect(row(page, 'spam.txt').locator('.efs-entry-whose')).toHaveText(/0x[\s\S]+/);
    await addNew(page, 'efs-new-file');
    await dialog(page).locator('wa-input.efs-folder-name input').fill('notes.txt');
    await press(dialog(page).locator('wa-button.efs-folder-write'));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await editorFor(page).locator('textarea.efs-edit-text').fill('Notes by #6.\n');
    await press(editorFor(page).locator('wa-button.efs-edit-review-button'));
    const review = page.locator('wa-dialog.efs-edit-review');
    // The place is named by its address, never "Root".
    await expect(review).toContainText(/Creates\W+notes\.txt\W+in\W+0x[0-9A-Fa-f]{4}…/);
    await expect(review.locator('.efs-attach-notice')).toHaveCount(0);
    await press(review.locator('wa-button.efs-review-send'));
    await expect.poll(() => new URL(page.url()).hash).toContain('/~efs/o/');
    expect(sendRequests(chain)).toHaveLength(1);
    // The saved file's view reads where it is named at the new head; let it finish before moving
    // on, or how much of it is read (and so recorded) depends on how fast the answers come.
    await chain.idle(500);
    await goTo(page, `#/${six}`);
    // Your own address: your entries are its owner's, unlabelled.
    await expect(row(page, 'notes.txt')).toBeVisible();
    await expect(row(page, 'notes.txt').locator('.efs-entry-whose')).toHaveCount(0);
    chain.step("New text file at your own address: no notice; it shows as the owner's");

    await press(row(page, 'spam.txt').locator('wa-button.efs-entry-block'));
    await expect(dialog(page)).toContainText(
      /Block\W+spam\.txt\W+by\W+Satoshi Nakamoto · 0x.+here/,
    );
    await expect(dialog(page).locator('.efs-hide-reach')).toContainText(
      "It's your block, not a deletion",
    );
    await expect(send(page)).toHaveText('Block');
    await dialogsAtRest(page);
    const axe = await new AxeBuilder({ page })
      .include('efs-files-listing')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
    chain.step("Block spam.txt (#0's) at your own address: the review says what a block does");

    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'spam.txt')).toHaveCount(0);
    const notice = entries(page).locator('.efs-entries-removed');
    await expect(notice).toContainText(/You blocked\W+spam\.txt\W+here/);
    expect(sendRequests(chain)).toHaveLength(2);
    chain.step('Send: spam.txt is gone for you; the notice offers Unblock');

    await press(notice.locator('wa-button.efs-entries-restore'));
    await expect(dialog(page)).toContainText(/Unblock\W+spam\.txt\W+here/);
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'spam.txt')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(3);
    await chain.idle(500);
    chain.step("Unblock: one send; #0's spam.txt shows at your address again");
  } finally {
    await chain.finish();
  }
});

test('At your own address: Block works on a junk entry too, one that points at nothing with a file version ("other")', async ({
  page,
}) => {
  const chain = await testChain(
    'client-home-block-other',
    "anvil #0 (in the default Lens) places junk.bin, a subject with no file version, at anvil #6's address (planOtherEntry); #6 (the wallet) blocks it.",
  );
  try {
    await chain.actAs?.(6, async ({ account }) => ({ account6: account }));
    const six = chain.ids.account6 as string;
    await chain.actAs?.(0, async ({ efs, writer, lens, save: done }) => {
      const { planOtherEntry } = await import('@efs/sdk/testing');
      await done(
        await planOtherEntry(efs, writer, {
          folder: { kind: 'home', address: six as `0x${string}` },
          name: 'junk.bin',
          lens,
        }),
      );
    });
    await openRoot(page, chain);
    await goTo(page, `#/${six}`);
    const junk = row(page, 'junk.bin');
    await expect(junk).toHaveAttribute('data-kind', 'other');
    await expect(junk.locator('.efs-entry-whose')).toHaveText(/0x[\s\S]+/);
    await press(junk.locator('wa-button.efs-entry-block'));
    await expect(dialog(page)).toContainText(
      /Block\W+junk\.bin\W+by\W+Satoshi Nakamoto · 0x.+here/,
    );
    await expect(dialog(page).locator('.efs-folder-after')).toContainText(
      /nothing is called\W+junk\.bin\W+here/,
    );
    chain.step('Block junk.bin (an "other" row by #0) at your own address: planned like any entry');

    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(junk).toHaveCount(0);
    await expect(entries(page).locator('.efs-entries-removed')).toContainText(
      /You blocked\W+junk\.bin\W+here/,
    );
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step('Send: junk.bin is gone for you; the notice offers Unblock');
  } finally {
    await chain.finish();
  }
});

/** Answers every request to the given gateway hosts with `body` (no real gateway is reached). */
async function gateway(page: Page, hosts: RegExp, body: string): Promise<string[]> {
  const asked: string[] = [];
  await page.route(hosts, (route) => {
    asked.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'application/octet-stream', body });
  });
  return asked;
}

test("Store it elsewhere and link it at a web3:// address (F9): read back from this network's chain, one send, and it opens; another network's, or one with nothing there, is never linked", async ({
  page,
}) => {
  const chain = await testChain(
    'client-link-web3',
    "The realm root; anvil #6 links copy.txt at the fixture's web3 gateway address for readme.txt's revision, then tries the same address on chain 1, then a revision nobody has on this chain.",
  );
  // The fixture's own web3 gateway serves EFS objects by link: readme.txt's head revision there
  // is these bytes, so a file with them reads back as itself.
  const deployment = JSON.parse(chain.deployment) as {
    readers: { web3Gateway: { urlBase: string } };
    seed: { files: { name: string; headRecordId: string }[] };
  };
  const readme = deployment.seed.files.find((f) => f.name === 'readme.txt');
  if (!readme) throw new Error('the fixture seed has no readme.txt');
  const base = deployment.readers.web3Gateway.urlBase;
  const here = `${base}${link({ kind: 'revision', recordId: readme.headRecordId as never })}`;
  const elsewhere = here.replace(':31337/', ':1/');
  const nowhere = `${base}${link({ kind: 'revision', recordId: `0x${'5e'.repeat(32)}` as never })}`;
  expect(elsewhere).not.toBe(here);
  try {
    await openRoot(page, chain);
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({ name: 'copy.txt', mimeType: 'text/plain', buffer: Buffer.from(SEEDED) });
    await press(dialog(page).locator('wa-button.efs-link-offer'));
    const d = dialog(page);
    await expect(d.locator('.efs-link-fingerprint')).toContainText(/0x[0-9a-f]{64}/);
    await d.locator('wa-input.efs-link-locator input').fill(here);
    await expect(d.locator('.efs-link-rule')).toHaveCount(0);
    await expect(d.locator('.efs-link-web3')).toContainText(
      "A web3:// address is read from this network's chain through your RPC endpoints",
    );
    await press(d.locator('wa-button.efs-link-review'));
    await expect(d.locator('.efs-link-says')).toContainText(/Links\W+copy\.txt\W+in/, {
      timeout: 20_000,
    });
    await expect(d.locator('.efs-link-checked')).toContainText('it matches this file');
    // As it will be published: the SDK's spelling (it lowercases the contract address).
    expect((await d.locator('.efs-link-where').textContent())?.toLowerCase()).toBe(
      here.toLowerCase(),
    );
    await expect(d.locator('.efs-link-unchecked-note')).toHaveCount(0);
    chain.step("Link copy.txt at web3://…:31337 (readme.txt's revision): read back, it matches");

    await press(send(page));
    await expect(d).not.toHaveAttribute('open');
    await expect(row(page, 'copy.txt')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    await press(row(page, 'copy.txt').locator('a.efs-entry-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SEEDED, {
      timeout: 20_000,
    });
    chain.step('Send: one approval; copy.txt is listed, and opens: read from its web3:// address');

    await press(page.locator('efs-files-view wa-breadcrumb-item').first());
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({ name: 'far.txt', mimeType: 'text/plain', buffer: Buffer.from(SEEDED) });
    await press(dialog(page).locator('wa-button.efs-link-offer'));
    // A name (ENS) where a web3:// address wants a contract: the fix it names is the 0x address.
    await dialog(page).locator('wa-input.efs-link-locator input').fill('web3://efs.eth:31337/');
    await expect(dialog(page).locator('.efs-link-rule')).toHaveText(
      "That's a name, which can be pointed at another contract later. Use the contract's 0x address.",
    );
    await dialog(page).locator('wa-input.efs-link-locator input').fill(elsewhere);
    await expect(dialog(page).locator('.efs-link-rule')).toHaveCount(0);
    await press(dialog(page).locator('wa-button.efs-link-review'));
    const refused = dialog(page).locator('.efs-link-unverified');
    await expect(refused).toContainText('That web3:// address is on another network.', {
      timeout: 20_000,
    });
    // Never linked unchecked: readers here couldn't read it either (PM D13). Checking again can't
    // change the network: only another address, or closing.
    await expect(refused.locator('wa-button.efs-link-unchecked')).toHaveCount(0);
    await expect(dialog(page).locator('wa-button.efs-link-check-again')).toHaveCount(0);
    await expect(dialog(page).locator('wa-button.efs-link-change')).toHaveText(
      'Change the address',
    );
    await chain.idle(500);
    chain.step('far.txt at web3://…:1: another network, refused with no way past it');

    // This network, but nothing there (a revision nobody has): not read, and never linked without
    // checking: everyone reads web3:// from the same contract, so readers couldn't either (PM).
    await press(dialog(page).locator('wa-button.efs-link-change'));
    await dialog(page).locator('wa-input.efs-link-locator input').fill(nowhere);
    await press(dialog(page).locator('wa-button.efs-link-review'));
    const unread = dialog(page).locator('.efs-link-unverified');
    await expect(unread).toContainText(
      "Couldn't read it at that address on this network yet. If it was just written, check again in a moment.",
      { timeout: 20_000 },
    );
    await expect(unread.locator('wa-button.efs-link-unchecked')).toHaveCount(0);
    await expect(dialog(page).locator('wa-button.efs-link-check-again')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'far.txt')).toHaveCount(0);
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step(
      'Change the address to one on this network with nothing there: not read, no way past it; nothing sent',
    );
  } finally {
    await chain.finish();
  }
});

test('Store it elsewhere and link it: fingerprinted here, read back before the record (or linked without checking, said), one send; the Preview offers public gateways; wrong bytes are never linked', async ({
  page,
}) => {
  const chain = await testChain(
    'client-link-file',
    'The realm root; anvil #6 links talk.txt (ar://), then notes.txt (ipfs://), and checks a file too large for the chain is offered linking.',
  );
  const TALK = 'Hello from Arweave\n';
  const AR_ID = 'bNbA3TEQVL60xlgCcqdz4ZPHFZ711cZ3hmkpGttDt_U';
  const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
  try {
    // The public gateways answer the right bytes; the test's own IPFS gateway answers wrong ones.
    const arweave = await gateway(page, /^https:\/\/(arweave\.net|ardrive\.net)\//, TALK);
    await gateway(page, /^https:\/\/ipfs\.example\.net\//, 'not the bytes that were linked\n');
    await openRoot(page, chain);

    // Too large for the chain: the plan says so and offers to link it instead.
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({
        name: 'big.bin',
        mimeType: 'application/octet-stream',
        buffer: Buffer.alloc(1_500_000, 7),
      });
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page)).toContainText('This file is too large to save here');
    await press(dialog(page).locator('wa-button.efs-link-offer'));
    await expect(dialog(page).locator('.efs-link-fingerprint')).toContainText(/0x[0-9a-f]{64}/);
    await press(dialog(page).locator('wa-button', { hasText: 'Cancel' }));
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('A file too large for the chain: refused, with "Store it elsewhere and link it"');

    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({ name: 'talk.txt', mimeType: 'text/plain', buffer: Buffer.from(TALK) });
    await press(dialog(page).locator('wa-button.efs-link-offer'));
    const link = dialog(page);
    await expect(link.locator('.efs-link-fingerprint')).toContainText(
      // SHA-256 of TALK, made on this device.
      /0x[0-9a-f]{64}/,
    );
    await expect(link.locator('.efs-link-fingerprint')).toContainText('19 bytes');
    const where = link.locator('wa-input.efs-link-locator input');
    await where.fill('ftp://example.org/talk.txt');
    await expect(link.locator('.efs-link-rule')).toContainText(
      'Use an ipfs://, ar://, bzz://, web3:// or https:// address.',
    );
    await expect(link.locator('wa-button.efs-link-review')).toHaveAttribute('disabled', '');
    await where.fill('ar://too-short');
    await expect(link.locator('.efs-link-rule')).toContainText(
      "doesn't look like a complete address",
    );
    await where.fill(`ar://${AR_ID}`);
    await expect(link.locator('.efs-link-rule')).toHaveCount(0);
    // No Arweave gateway (the client ships none): it can't be read back to check, and says so.
    await expect(link.locator('.efs-link-readers')).toContainText('You have no Arweave gateway');
    await press(link.locator('wa-button.efs-link-review'));
    // The review reads it first (PM D1): with no gateway it can't, said as that, never "missing".
    const unverified = link.locator('.efs-link-unverified');
    await expect(unverified).toContainText(
      "You have no Arweave gateway, so this app can't read it back",
    );
    await expect(unverified.locator('wa-button.efs-gateway-public')).toBeVisible();
    expect(arweave).toEqual([]);
    // A pasted address may be linked without the check: the less prominent way, said plainly.
    await press(unverified.locator('wa-button.efs-link-unchecked'));
    await expect(link.locator('.efs-link-says')).toContainText(/Links\W+talk\.txt\W+in/);
    await expect(link.locator('.efs-link-unchecked-note')).toContainText(
      "Not read back: this address wasn't checked.",
    );
    await expect(link.locator('.efs-link-where')).toHaveText(`ar://${AR_ID}`);
    await expect(link.locator('.efs-link-promise')).toContainText(
      'The bytes stay where you put them. The chain keeps only their fingerprint.',
    );
    await expect(link.locator('.efs-link-promise')).toContainText('never as different bytes');
    await expect(link).toContainText('One approval in your wallet.');
    chain.step(
      'Link talk.txt at ar://… with no Arweave gateway: not read back, linked without checking, said',
    );

    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'talk.txt')).toBeVisible();
    expect(sendRequests(chain)).toHaveLength(1);
    chain.step('Send: one approval; talk.txt is listed');

    // No Arweave gateway is set up (the client ships none): the Preview says so and offers.
    await press(row(page, 'talk.txt').locator('a.efs-entry-open'));
    const offer = preview(page).locator('.efs-gateway-offer');
    await expect(offer).toContainText('This file is stored on Arweave');
    await expect(offer.locator('.efs-gateway-note')).toContainText(
      /arweave\.net, ArDrive\W+see your IP address and which file you read/,
    );
    expect(arweave).toEqual([]);
    chain.step(
      'Open it: stored on Arweave, no gateway: "Use public gateways", named, never on silently',
    );

    await press(offer.locator('wa-button.efs-gateway-public'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(TALK, { timeout: 20_000 });
    await expect(preview(page).locator('.efs-gateway-offer')).toHaveCount(0);
    expect(arweave.length).toBeGreaterThan(0);
    await chain.idle(500);
    chain.step('Use public gateways: saved as a setting; the copy is fetched and verified');

    // A host answering different bytes: rejected, never shown as the file.
    await press(page.locator('efs-files-view wa-breadcrumb-item').first());
    await entries(page)
      .locator('input.efs-upload-input')
      .setInputFiles({ name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('notes\n') });
    await press(dialog(page).locator('wa-button.efs-link-offer'));
    await dialog(page).locator('wa-input.efs-link-locator input').fill(`ipfs://${CID}`);
    await expect(dialog(page).locator('.efs-link-readers')).toContainText(/ipfs\.example\.net/);
    await press(dialog(page).locator('wa-button.efs-link-review'));
    // Read back through the IPFS gateway, which answers other bytes: refused before any record,
    // with no way past it (it isn't this file), and nothing sent.
    const wrong = dialog(page).locator('.efs-link-unverified');
    await expect(wrong).toContainText('That address serves different bytes from this file', {
      timeout: 20_000,
    });
    await expect(wrong.locator('wa-button.efs-link-unchecked')).toHaveCount(0);
    // Checking again can't make other bytes this file: only another address, or closing.
    await expect(dialog(page).locator('wa-button.efs-link-check-again')).toHaveCount(0);
    await expect(dialog(page).locator('wa-button.efs-link-change')).toHaveText(
      'Change the address',
    );
    await page.keyboard.press('Escape');
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'notes.txt')).toHaveCount(0);
    expect(sendRequests(chain)).toHaveLength(1);
    await chain.idle(500);
    chain.step(
      'notes.txt at ipfs://…, whose gateway answers other bytes: never linked, nothing sent',
    );
  } finally {
    await chain.finish();
  }
});

for (const [how, pressTwice] of Object.entries(DOUBLE_PRESSES)) {
  test(`a folder save whose Send is pressed twice (${how}) is sent once`, async ({ page }) => {
    const name = `once-${how}`;
    const chain = await testChain(
      `client-folder-send-once-${how}`,
      `The realm root; New folder "${name}", then Send pressed twice (${how}) before the page re-renders: one save.`,
    );
    try {
      await openRoot(page, chain);
      await addNew(page, 'efs-new-folder');
      await dialog(page).locator('wa-input.efs-folder-name input').fill(name);
      await press(dialog(page).locator('wa-button.efs-folder-review'));
      await expect(send(page)).toBeVisible();
      await pressTwice(send(page));
      chain.step(`Send, twice (${how}): one runSequence, one eth_sendTransaction`);
      await expect(dialog(page)).not.toHaveAttribute('open');
      await expect(folderRow(page, name)).toBeVisible();
      await chain.idle(500);
      expect(sendRequests(chain)).toHaveLength(1);
      // The page's own count: the second press started nothing.
      expect(await sendsStarted(page)).toBe(1);
    } finally {
      await chain.finish();
    }
  });
}
