// "EFS dev accounts": the local test chain's personas, offered in the wallet picker when the
// config is a local dev chain's (its RPC on this computer, with devAccounts). The chain signs for
// them: here the harness's chain (anvil #0 and #6, unlocked), answered from its own transcript on
// replay. Switching persona is an identity change: whose labels and own-entry actions follow it.
// Inside inbox/ (Adam Back's), so the default view's author (Satoshi, anvil #0) shows to Adam.

import { link } from '@efs/sdk';
import { test } from '@playwright/test';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect } from './edit-support.ts';
import { addNew, dialog, entries, row, seededRandom, send } from './folder-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

test.skip(
  ({ browserName }) => CHAIN_MODE !== 'replay' && browserName !== 'chromium',
  'the live chain runs in Chromium only',
);

const SATOSHI = { name: 'Satoshi Nakamoto', address: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266' };
const ADAM = { name: 'Adam Back', address: '0x976ea74026e726554db657fa54763abd0c3a0aa9' };

/** The test network as `pnpm dev` would serve it: a local RPC and its dev accounts. */
const DEV_CONFIG = {
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({
    ...n,
    rpcs: [{ url: 'http://127.0.0.1:8545/', label: 'Local test chain' }],
    // As pnpm dev marks it: anvil #0 deployed the chain and wrote its sample files.
    devAccounts: [{ ...SATOSHI, deployer: true }, ADAM],
  })),
};

test('EFS dev accounts: pick a persona, save as it, switch persona (an identity change), save as the other', async ({
  page,
}) => {
  const chain = await testChain(
    'client-dev-accounts',
    'inbox/ by anvil #6 (Adam Back), opened by its link on a local dev config; Satoshi Nakamoto (anvil #0, the default view) then Adam Back each create a folder in it.',
  );
  const persona = (name: string) =>
    page.locator('wa-dialog.efs-dev-accounts button.efs-entry-open', { hasText: name });
  const walletButton = page.locator('efs-wallet wa-button.efs-wallet-button');
  const pickedAs = async (name: string) => {
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).not.toHaveAttribute('open');
    await expect(page.locator('wa-dialog[open]')).toHaveCount(0);
    await expect(walletButton).toBeFocused();
    await expect(page.locator('.efs-announcer')).toHaveText(
      new RegExp(`Connected as\\W*${name}\\W*\\.`),
    );
  };
  try {
    // inbox/ by Adam Back (anvil #6), opened by its own link: a folder's view includes its creator.
    await chain.actAs?.(6, async ({ files, root, lens, writer, efs, save }) => {
      const made = (await save(
        await files.planCreateFolder(efs, writer, { folder: root, name: 'inbox', lens }),
      )) as { created: { directory: string } };
      return { inbox: made.created.directory };
    });
    await seededRandom(page);
    await chain.attach(page);
    await serveConfig(page, DEV_CONFIG);
    await serveDeployment(page, chain.deployment);
    await page.goto(`./#/${link({ kind: 'object', subject: chain.ids.inbox as `0x${string}` })}`);
    await booted(page);
    await expect(entries(page)).toContainText('This folder is empty.');

    // One dialog: the browser wallets, then the dev accounts right below, each one click.
    await press(walletButton);
    const devSection = page.locator('wa-dialog.efs-wallet-dialog section.efs-wallet-dev');
    await expect(devSection.getByRole('heading', { name: 'EFS dev accounts' })).toBeVisible();
    await expect(devSection).toContainText('Dev account: local test chain only');
    // The dev wallet is never a wallet option of its own (no second step).
    await expect(
      page.locator('wa-dialog.efs-wallet-dialog wa-button.efs-wallet-option', {
        hasText: 'EFS dev accounts',
      }),
    ).toHaveCount(0);
    // The whole card picks (James, 2026-12-10): a click on its note, not its name, picks Satoshi.
    // The name stays a button of its own, for the keyboard (the switch below presses it).
    await expect(
      devSection.locator('li.efs-dev-account', { hasText: SATOSHI.name }).getByRole('button'),
    ).toHaveAccessibleName(SATOSHI.name);
    await devSection
      .locator('li.efs-dev-account', { hasText: SATOSHI.name })
      .locator('.efs-dev-deployer')
      .click(); // press-raw: a paragraph in the card, not a button: the card takes the click
    await expect(walletButton).toContainText(SATOSHI.name);
    await expect(page.locator('wa-dialog.efs-dev-accounts')).toHaveCount(0);
    // Picked: that's the job done (James, 2026-12-13). The wallet dialog closes by itself, focus
    // is back on the account button, and the account is said once, in the live region.
    await pickedAs(SATOSHI.name);
    chain.step(
      "In inbox/ (Adam Back's): Connect with EFS dev accounts, labelled local-only; pick Satoshi",
    );

    await addNew(page, 'efs-new-folder');
    await dialog(page).locator('wa-input.efs-folder-name input').fill('satoshi-notes');
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(row(page, 'satoshi-notes').locator('.efs-entry-whose')).toHaveText('yours');
    await expect(row(page, 'satoshi-notes').locator('wa-button.efs-entry-remove')).toHaveCount(1);
    // The folder's own rows are Adam Back's: named beside his address.
    chain.step('As Satoshi: New folder satoshi-notes, one send; it is yours');

    // Switch persona from the wallet panel: the chooser again, then Adam.
    await press(walletButton);
    const panel = page.locator('wa-dialog.efs-wallet-dialog');
    await expect(panel).toContainText('Dev account: local test chain only');
    await expect(panel.locator('.efs-wallet-persona-name')).toHaveText(SATOSHI.name);
    await press(panel.locator('wa-button.efs-wallet-switch-persona'));
    await press(persona(ADAM.name));
    await expect(walletButton).toContainText(ADAM.name);
    // Switched: the same, no dialog left to dismiss.
    await pickedAs(ADAM.name);
    // Satoshi's folder is now someone else's: named, not Adam's to change, and Adam (who owns
    // inbox/) may block it.
    const theirs = row(page, 'satoshi-notes');
    await expect(theirs.locator('.efs-entry-whose')).toHaveText(
      /Satoshi Nakamoto, address 0xf39F…2266/,
    );
    await expect(theirs.locator('wa-button.efs-entry-remove')).toHaveCount(0);
    await expect(theirs.locator('wa-button.efs-entry-block')).toHaveCount(1);
    chain.step(
      'Switch persona to Adam Back: satoshi-notes is "Satoshi Nakamoto · 0xf39F…2266\'s", blockable',
    );

    await addNew(page, 'efs-new-folder');
    await dialog(page).locator('wa-input.efs-folder-name input').fill('adam-notes');
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    // The folder's owner's own rows carry no label; his to change.
    await expect(row(page, 'adam-notes')).toBeVisible();
    await expect(row(page, 'adam-notes').locator('.efs-entry-whose')).toHaveCount(0);
    await expect(row(page, 'adam-notes').locator('wa-button.efs-entry-remove')).toHaveCount(1);
    await chain.idle(500);
    chain.step("As Adam: New folder adam-notes, one send; the owner's, his to change");
  } finally {
    await chain.finish();
  }
});

test('whose names, synonyms and hidden tags apply: the default curator for a guest, then "you" first; the chooser says who curates', async ({
  page,
}) => {
  const chain = await testChain(
    'client-dev-curators',
    'A tag page (/notes/todo) and a word page (notes) on a local dev config: as a guest, Satoshi Nakamoto (the default Lens); as Satoshi, you; as Adam Back, you, then Satoshi Nakamoto. The persona chooser marks Satoshi, and only Satoshi, as the default curator. At 320 px nothing scrolls sideways.',
  );
  const walletButton = page.locator('efs-wallet wa-button.efs-wallet-button');
  const chooser = page.locator('wa-dialog.efs-dev-accounts');
  const persona = (name: string) => chooser.locator('button.efs-entry-open', { hasText: name });
  const tagLine = page.locator('efs-files-topic .efs-lens-curators');
  try {
    await seededRandom(page);
    await chain.attach(page);
    await serveConfig(page, DEV_CONFIG);
    await serveDeployment(page, chain.deployment);
    await page.goto('./#/notes/todo/');
    await booted(page);
    await expect(tagLine).toHaveText(
      /Names, synonyms and hidden tags from:\s+Satoshi Nakamoto\s*$/,
    );
    chain.step('A guest on /notes/todo: the default Lens, Satoshi Nakamoto');

    await press(walletButton);
    const devSection = page.locator('wa-dialog.efs-wallet-dialog section.efs-wallet-dev');
    await expect(devSection.locator('li.efs-dev-account', { hasText: SATOSHI.name })).toContainText(
      "This chain's default curator: everyone sees what they name, join or hide.",
    );
    await expect(devSection.locator('.efs-dev-curator')).toHaveCount(1);
    // The deployer says what it did, never that it owns anything.
    await expect(devSection.locator('li.efs-dev-account', { hasText: SATOSHI.name })).toContainText(
      'Deployed this test chain and wrote its sample files.',
    );
    await expect(devSection.locator('.efs-dev-deployer')).toHaveCount(1);
    await expect(devSection).not.toContainText(/owns the root/i);
    await press(devSection.locator('button.efs-entry-open', { hasText: SATOSHI.name }));
    await expect(walletButton).toContainText(SATOSHI.name);
    await page.keyboard.press('Escape');
    await expect(tagLine).toHaveText(/from:\s+you\s*$/);
    chain.step('Connect as Satoshi (the chooser marks the default curator): from you');

    await press(walletButton);
    await press(page.locator('wa-dialog.efs-wallet-dialog wa-button.efs-wallet-switch-persona'));
    await press(persona(ADAM.name));
    await expect(walletButton).toContainText(ADAM.name);
    await page.keyboard.press('Escape');
    await expect(tagLine).toHaveText(/from:\s+you, Satoshi Nakamoto\s*$/);
    chain.step('Switch to Adam Back: from you, Satoshi Nakamoto');

    // Narrow first, then the word page: its reads are sized to the view, so it reads once, at 320.
    await page.setViewportSize({ width: 320, height: 640 });
    // The tag page reads again for the narrow view first; the word page opens once that's done.
    await chain.idle(500);
    await page.evaluate(() => {
      location.hash = '#/notes/';
    });
    const wordLine = page.locator('efs-files-word .efs-lens-curators');
    await expect(wordLine).toHaveText(
      /Names, synonyms and hidden tags from:\s+you, Satoshi Nakamoto\s*$/,
    );
    // Measured once the narrow layout has settled (the panes become tabs as it reflows).
    await expect
      .poll(
        () =>
          page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          ),
        { message: 'the word page at 320 px' },
      )
      .toBeLessThanOrEqual(0);
    await chain.idle(500);
    chain.step('The word page notes says the same; at 320 px it fits');
  } finally {
    await chain.finish();
  }
});
