// Choosing a version (gap 1): "Use this version" on someone else's version in the Preview, and "Go
// back to this version" on an earlier revision of your own in Earlier revisions. Each is one bind
// of your HEAD through the save dialog (the SDK's planAdoptRevision): nothing is published, and
// readers see "A's version, chosen by B" wherever B's HEAD names a revision A published.
//
// The seeded readme.txt is by the fixture author (anvil #0, the default Lens); the page connects
// as anvil #6, outside it. Opened by its link (not from a folder), the file is named by its short id.

import { type Page, test } from '@playwright/test';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import {
  editConnected,
  editor,
  expect,
  openFile,
  preview,
  SEEDED,
  save,
  sendRequests,
  start,
} from './edit-support.ts';
import { press } from './press.ts';
import { reloadHoldingBanner, showDetails } from './support.ts';

const dialog = (page: Page) =>
  page.locator('efs-files-folder-save.efs-preview-tag-dialog wa-dialog');
const send = (page: Page) => dialog(page).locator('wa-button.efs-folder-send');
const useButton = (page: Page) => preview(page).locator('wa-button.efs-adopt-use');
const chosen = (page: Page) => preview(page).locator('.efs-preview-chosen');
const versions = (page: Page) => preview(page).locator('efs-files-file-versions');
const versionRow = (page: Page, principal: string) =>
  versions(page).locator(`li.efs-version[data-author="${principal.toLowerCase()}"]`);
const history = (page: Page) => preview(page).locator('efs-files-file-history');
const historyRows = (page: Page) => history(page).locator('li.efs-history-row');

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

/** Connects as anvil #6 from the shell's wallet button (one wallet installed: one click). */
async function connect(page: Page, chain: TestChain): Promise<void> {
  await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
  const wallet = page.locator('wa-dialog.efs-wallet-dialog');
  await expect(wallet).toContainText(/Your wallet is on .*Testnet/);
  await page.keyboard.press('Escape');
  await expect(wallet).not.toHaveAttribute('open');
  chain.step('Connect as anvil #6');
}

async function principalOf(chain: TestChain, index: number): Promise<string> {
  await chain.actAs?.(index, async ({ efs, account }) => ({
    [`p${index}`]: efs.lens.principalOf(account as never),
  }));
  return chain.ids[`p${index}`] as string;
}

/** An edit of readme.txt from Node as anvil `index`, after the version that account's own view shows. */
async function editOwn(chain: TestChain, index: number, text: string): Promise<void> {
  await chain.actAs?.(index, async ({ efs, files, writer, lens, save: done }) => {
    const file = { kind: 'file', subject: chain.ids.file } as never;
    const opened = await files.openFile(efs, file, { lens });
    if (opened.status !== 'PRESENT') throw new Error(`openFile: ${opened.status}`);
    await done(
      await files.planEditFile(efs, writer, {
        file,
        base: { kind: 'revision', recordId: opened.file.revision },
        content: new TextEncoder().encode(text),
        lens,
      }),
    );
  });
}

test('Use this version: a guest sees no action; connected, one bind makes it yours ("chosen by you"), and it stays when its author edits again', async ({
  page,
}) => {
  const chain = await testChain(
    'client-adopt',
    "A guest opens readme.txt (by #0): no Use this version. Connected as #6 (no version of their own), it shows #0's version with Use this version. The review says it is #0's version, publishes nothing new, and stays put; one approval; one send. Once Saved the Preview says #0's version, chosen by you, Versions says the same on #6's row, and the action is gone. #0 then edits again from Node: after a reload #6 is still connected and still sees the seeded text, chosen by them; disconnected, a guest sees #0's new text.",
  );
  const d = dialog(page);
  try {
    const p6 = await principalOf(chain, 6);
    await start(page, chain);
    await showDetails(page);
    await expect(useButton(page)).toHaveCount(0);
    await expect(chosen(page)).toHaveCount(0);
    chain.step('Open readme.txt as a guest: no Use this version, no "chosen by"');

    await connect(page, chain);
    await expect(useButton(page)).toHaveText('Use this version');
    await expect(useButton(page)).toHaveJSProperty('disabled', false);
    chain.step("Connected: #0's version is shown, with Use this version");

    await press(useButton(page));
    await expect(d).toHaveAttribute('open', '');
    await expect(d).toHaveAttribute('label', 'Use this version');
    await expect(d.locator('.efs-adopt-review')).toHaveText(
      /^\s*This is .+'s version of\W+0x[0-9a-f]{4}…[0-9a-f]{4}\W*\. Using it publishes nothing new: anyone whose view includes you will see .+'s version here\. It stays this version even if .+ edits later\.\s*$/,
    );
    await expect(d.locator('.efs-review-not-visible')).toHaveCount(0);
    await expect(d).toContainText('One approval in your wallet.');
    await expect(send(page)).toHaveText('Use this version');
    await expect(send(page)).toHaveJSProperty('disabled', false);
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step(
      "Use this version: the review says it's #0's, nothing new is published; one approval",
    );

    await press(send(page));
    await expect(d).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(1);
    await expect(save(page, 'confirming')).toHaveCount(1);
    await expect(chosen(page)).toHaveText(/^\s*[\s\S]+'s version, chosen by you\s*$/);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SEEDED);
    await expect(useButton(page)).toHaveCount(0);
    await press(versions(page).locator('[slot="summary"]'));
    await expect(versionRow(page, p6).locator('.efs-version-chosen')).toHaveText(
      /^\s*[\s\S]+'s version, chosen by you\s*$/,
    );
    chain.step('Send: one send; once Saved, "chosen by you" in the Preview and in Versions');

    await chain.editAs?.(0, 'Changed by the author.\n');
    chain.step('Elsewhere: #0 edits readme.txt again');
    // The confirming save is listed again after the reload, floating over the page: the header
    // doesn't move when it arrives.
    await reloadHoldingBanner(page, 1);
    // Still connected as #6 after the reload (James 2026-12-13): the version they chose, not #0's
    // newer one.
    await expect(page.locator('efs-wallet wa-button.efs-wallet-button')).toHaveAttribute(
      'data-status',
      'CONNECTED',
    );
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SEEDED);
    await expect(chosen(page)).toHaveText(/^\s*[\s\S]+'s version, chosen by you\s*$/);
    await expect(useButton(page)).toHaveCount(0);
    chain.step("Reload: still connected; #6 still sees the version they chose, not #0's newer one");
    // Disconnected, a guest: the default view has #0's new text.
    await press(page.locator('efs-wallet wa-button.efs-wallet-button'));
    await press(
      page.locator('wa-dialog.efs-wallet-dialog').getByRole('button', { name: 'Disconnect' }),
    );
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('Changed by the author.\n');
    chain.step("Disconnect: a guest sees #0's newer text");
  } finally {
    await chain.finish();
  }
});

test('Go back to this version: on an earlier revision of your own only; one bind, and the Preview shows it with nothing "chosen"', async ({
  page,
}) => {
  const chain = await testChain(
    'client-adopt-back',
    'From Node, #6 edits readme.txt twice in their own view ("Mine one.", then "Mine two."). Connected as #6, the Preview shows "Mine two."; Earlier revisions lists "Mine one." (theirs: Go back) and the seeded revision (#0\'s: nothing). Go back: the review says it goes back to their earlier version; one send; once Saved the Preview shows "Mine one." with no "chosen by".',
  );
  const d = dialog(page);
  try {
    await editOwn(chain, 6, 'Mine one.\n');
    await editOwn(chain, 6, 'Mine two.\n');
    await start(page, chain);
    await connect(page, chain);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('Mine two.\n');
    await showDetails(page);
    await expect(useButton(page)).toHaveCount(0);
    await press(history(page).locator('[slot="summary"]'));
    await expect(history(page).locator('[data-reading]')).toHaveCount(0);
    await expect(historyRows(page)).toHaveCount(2);
    const mine = historyRows(page).nth(0);
    await expect(mine).toContainText(new RegExp(`\\b${'Mine one.\n'.length}\\W+bytes\\b`));
    await expect(mine.locator('wa-button.efs-history-back')).toHaveCount(1);
    await expect(
      mine.locator('wa-button.efs-history-back').getByRole('button'),
    ).toHaveAccessibleName(/^Go back to revision\W+0x\S+$/);
    // Someone else's earlier revision has no Go back shortcut. Open it to choose it.
    await expect(historyRows(page).nth(1).locator('wa-button.efs-history-back')).toHaveCount(0);
    // 320 px (rule 7): a row with Open and Go back still fits, with no sideways scroll.
    await page.setViewportSize({ width: 320, height: 800 });
    await expect
      .poll(() => sideways(page, 'efs-files-file-history'))
      .toEqual({ scroll: 0, past: [] });
    await page.setViewportSize({ width: 1280, height: 720 });
    chain.step(
      'Connected as #6: "Mine two."; Earlier revisions offers Go back on "Mine one." only',
    );

    await press(mine.locator('wa-button.efs-history-back'));
    await expect(d).toHaveAttribute('open', '');
    await expect(d).toHaveAttribute('label', 'Go back to this version');
    await expect(d.locator('.efs-adopt-review')).toHaveText(
      /^\s*This goes back to your earlier version of\W+0x[0-9a-f]{4}…[0-9a-f]{4}\W*\. It publishes nothing new: anyone whose view includes you will see that version here again\.\s*$/,
    );
    await expect(send(page)).toHaveText('Go back to this version');
    await expect(send(page)).toHaveJSProperty('disabled', false);
    chain.step('Go back: the review says it goes back to their earlier version');

    await press(send(page));
    await expect(d).not.toHaveAttribute('open');
    expect(sendRequests(chain)).toHaveLength(1);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('Mine one.\n');
    await expect(chosen(page)).toHaveCount(0);
    chain.step('Send: one send; once Saved, "Mine one." with no "chosen by"');
  } finally {
    await chain.finish();
  }
});

test('Use this revision chooses an older revision without moving its publisher’s version', async ({
  page,
}) => {
  test.skip(CHAIN_MODE !== 'live', 'Check both authors against a fresh local ledger');
  const chain = await testChain(
    'client-pinned-adopt',
    'Choose an older revision by another author.',
  );
  try {
    await chain.editAs?.(0, 'Newer text.\n');
    await start(page, chain, 'Newer text.\n');
    await connect(page, chain);
    await showDetails(page);
    await press(history(page).locator('[slot="summary"]'));
    await press(historyRows(page).locator('wa-button.efs-history-open'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SEEDED);
    const pinned = page.url();
    await press(preview(page).getByRole('button', { name: 'Use this revision' }));
    await expect(dialog(page).locator('.efs-adopt-review')).toContainText('This choice is public.');
    await expect(send(page)).toHaveText('Use this revision');
    await expect(send(page)).toHaveJSProperty('disabled', false);
    expect(sendRequests(chain)).toHaveLength(0);
    await press(send(page));
    await expect(save(page, 'confirming')).toHaveCount(1);
    expect(sendRequests(chain)).toHaveLength(1);
    await expect(page).toHaveURL(pinned);
    await openFile(page, chain);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText(SEEDED);
    await showDetails(page);
    await expect(chosen(page)).toContainText('chosen by you');
    await openFile(page, chain, true);
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('Newer text.\n');
  } finally {
    await chain.finish();
  }
});

test('Use this version on the version you already show: nothing to save, said, and nothing sent', async ({
  page,
}) => {
  const chain = await testChain(
    'client-adopt-unchanged',
    "From Node, #6 makes #0's seeded revision their own (planAdoptRevision). Connected as #6, the Preview shows it, chosen by them, with no Use this version. Versions: Show #0's version, which is the same revision: Use this version says there's nothing to save, offers no retry, and nothing is sent.",
  );
  const d = dialog(page);
  try {
    await chain.actAs?.(6, async ({ efs, files, writer, save: done }) => {
      const file = { kind: 'file', subject: chain.ids.file } as never;
      const opened = await files.openFile(efs, file);
      if (opened.status !== 'PRESENT') throw new Error(`openFile: ${opened.status}`);
      await done(
        await files.planAdoptRevision(efs, writer, { file, revision: opened.file.revision }),
      );
    });
    const p0 = await principalOf(chain, 0);
    await start(page, chain);
    await showDetails(page);
    await connect(page, chain);
    await expect(chosen(page)).toHaveText(/^\s*[\s\S]+'s version, chosen by you\s*$/);
    await expect(useButton(page)).toHaveCount(0);
    chain.step("Connected as #6: #0's revision, chosen by them; no Use this version");

    await press(versions(page).locator('[slot="summary"]'));
    await press(versionRow(page, p0).locator('wa-button.efs-version-show'));
    await expect(useButton(page)).toHaveText('Use this version');
    await expect(chosen(page)).toHaveCount(0);
    chain.step("Versions: Show #0's version (the same revision), with Use this version");

    await press(useButton(page));
    await expect(d).toHaveAttribute('open', '');
    await expect(d).toContainText("You already show this version, so there's nothing to save.");
    await expect(send(page)).toHaveCount(0);
    await expect(d.locator('wa-button[slot="footer"]')).toHaveText(['Cancel']);
    expect(sendRequests(chain)).toHaveLength(0);
    chain.step('Use this version: UNCHANGED, said; no retry, nothing sent');
  } finally {
    await chain.finish();
  }
});

test('a version being chosen holds an edit of the same file in another tab until it lands', async ({
  context,
}) => {
  const chain = await testChain(
    'client-adopt-holds-edit',
    "Two tabs as anvil #6. Tab 1: Use this version on #0's readme.txt, Send; the wallet request stays open. Tab 2 opens connected (this browser remembers tab 1's connection) and edits: its journal check lists tab 1's save of the same file in flight, so Review waits, disabled. The wallet answers: tab 1 is Saved · confirming. Tab 2 sent nothing.",
  );
  try {
    const one = await context.newPage();
    const two = await context.newPage();
    await start(one, chain);
    await connect(one, chain);
    await press(useButton(one));
    await expect(send(one)).toHaveJSProperty('disabled', false);
    const held = chain.holdNextSend();
    await press(send(one));
    await held.reached;
    chain.step('Tab 1: Use this version, Send; its wallet request stays open');

    await start(two, chain);
    await editConnected(two, chain, 'From tab two.\n');
    await expect(editor(two).locator('.efs-edit-blocked')).toHaveAttribute('data-hold', 'waiting');
    await expect(two.locator('wa-button.efs-edit-review-button')).toHaveJSProperty(
      'disabled',
      true,
    );
    chain.step("Tab 2: an edit of the same file waits for tab 1's save; Review disabled");

    held.release();
    await expect(save(one, 'confirming')).toContainText('Saved · confirming');
    await chain.idle(500);
    expect(sendRequests(chain), 'tab 2 sent nothing').toHaveLength(1);
    chain.step('Tab 1: the wallet answers; the save lands; tab 2 sent nothing');
  } finally {
    await chain.finish();
  }
});
