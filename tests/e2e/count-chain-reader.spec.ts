// Who is reading, across a wallet network switch (PM 2026-12-11): the connected address, whatever
// network the wallet is on. Only a save needs the wallet on the files network.
//
// Two chains, as `pnpm demo:humanode:two-chains`: files on one, the folder's view poll counted on
// the other. The site's lens list is Hal Finney (editor A, who made the folder) alone; Joseph Lubin
// (anvil #2, a dev account), outside it, connects, saves a text file in the folder, then votes on
// the poll, so the wallet ends on the count chain. The app still reads as Joseph: his file is
// still listed and "yours", the view chip still starts with "You", and the poll says "Your vote".
// Only a save says to switch back, in the same words everywhere (the editor, Start a poll, New
// folder: never "Connect a wallet", since he is connected), and sends nothing until the wallet is
// on the files chain again and he goes on. Switching back reads nothing again on the files chain.
//
// Live only: replay has no transcript of the second chain (the page reaches it directly).

import { type Page, test } from '@playwright/test';
import { type LocalCountChainRun, startLocalCountChain } from '../../tools/dev/count-chain.ts';
import { anvilWallet, rpcTo } from '../../tools/dev/demo.ts';
import { CHAIN_IDS } from '../../tools/dev/identity.ts';
import { TEST_SCOPE } from '../../tools/seed/engine.ts';
import { allowInTestGate, pollContracts } from '../../tools/seed/poll/contracts.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { editor, expect, objectLink, preview } from './edit-support.ts';
import {
  addNew,
  chooseView,
  dialog,
  entries,
  OPEN,
  openPoll,
  renameName,
  row,
  selectedPoll,
  send,
  startPollButton,
} from './folder-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

const PACK = new URL('./theme-pack/', import.meta.url).pathname;
const COUNT_LABEL = 'Humanode (Local)';
const FILES_LABEL = TEST_CONFIG.networks[0]?.label as string;
/** Editor A of the pack (anvil #1): who made the folder and its poll; the site's lens list. */
const HAL = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
/** Anvil #2 on both chains (the same mnemonic): a dev account here, outside the lens list. */
const JOSEPH = { name: 'Joseph Lubin', address: '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc' };
const QUESTION = 'Which theme should this folder use?';
const MINE = 'joseph.txt';

test.skip(CHAIN_MODE !== 'live', 'live only: the second chain is not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'the live chain runs in Chromium only');

/** The test network as `pnpm dev` serves it, with Hal as the site's lens list; the count network. */
const configFor = (counts: LocalCountChainRun) => ({
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({
    ...n,
    rpcs: [{ url: 'http://127.0.0.1:8545/', label: 'Local test chain' }],
    devAccounts: [JOSEPH],
    lensList: [HAL],
  })),
  countNetworks: [
    {
      id: 'humanode-local',
      label: COUNT_LABEL,
      chainId: counts.chainId,
      rpcs: [{ url: `${counts.rpcUrl}/`, label: 'Second anvil' }],
      nativeCurrency: { name: 'Humanode', symbol: 'HMND', decimals: 18 },
      devTestPoll: { ...pollContracts('test', counts.chainId), scope: TEST_SCOPE },
    },
  ],
});

/** The save line while the wallet is on another network: the editor's words, everywhere. */
const switchToSave = new RegExp(
  `Your wallet is on another network\\. Switch it to\\W+${FILES_LABEL}\\W+to save\\.`,
);
/** The button that fixes it: the wallet dialog's words. */
const switchWallet = new RegExp(`Switch wallet to\\W+${FILES_LABEL}`);

/** The view chip, in the path bar's end slot. */
const chip = (page: Page) =>
  page.locator('.efs-pathbar-end efs-lens-control wa-button.efs-lens-button');
/** The chip's visible words: "You" first while connected. */
const shown = (page: Page) => chip(page).locator('.efs-lens-text');
const editorAt = (page: Page) => preview(page).locator('efs-file-editor');

test('two chains: after a vote counted on the second chain, the app still reads as the connected address; only a save asks to switch back', async ({
  page,
}) => {
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    'client-count-chain-reader',
    'Joseph Lubin (a dev account, outside the lens list) saves a file in a folder whose poll is counted on a second chain, votes there, and still reads as himself.',
  );
  let counts: LocalCountChainRun | undefined;
  try {
    counts = await startLocalCountChain({ chainId: CHAIN_IDS.first, ttlSeconds: 600 });
    await chain.seedPack(PACK, counts);
    // Joseph through the TEST gate on the count chain (anyone can let anyone vote).
    const countRpc = rpcTo(counts.rpcUrl);
    await allowInTestGate(
      countRpc,
      anvilWallet(countRpc, JOSEPH.address),
      JOSEPH.address,
      TEST_SCOPE,
      JOSEPH.address,
    );
    const countBlock = Number(await countRpc('eth_blockNumber'));

    // 1440 px: the Wiki, Data and the Selected item side by side.
    await page.setViewportSize({ width: 1440, height: 900 });
    await chain.attach(page);
    // The page's reads on the files chain (eth_call), to show a network switch repeats none.
    const filesReads: string[] = [];
    page.on('request', (r) => {
      const body = r.postData();
      if (r.url().startsWith('http://127.0.0.1:8545') && body?.includes('"eth_call"'))
        filesReads.push(body);
    });
    await serveConfig(page, configFor(counts));
    await serveDeployment(page, chain.deployment);
    await page.goto(`./#/${objectLink(chain.ids['pack.gallery'] as string)}`);
    await booted(page);
    await expect(row(page, 'README.md')).toBeVisible();
    const walletButton = page.locator('efs-wallet wa-button.efs-wallet-button');
    await press(walletButton);
    const devSection = page.locator('wa-dialog.efs-wallet-dialog section.efs-wallet-dev');
    await press(devSection.locator('button.efs-entry-open', { hasText: JOSEPH.name }));
    await expect(walletButton).toContainText(JOSEPH.name);
    await page.keyboard.press('Escape');
    await expect(shown(page)).toHaveText(/^\s*You,/);
    chain.step('Open Theme gallery (Hal, the lens list); connect as Joseph (outside it)');

    // Joseph saves a text file in the folder: listed, and his.
    await addNew(page, 'efs-new-file');
    await dialog(page).locator('wa-input.efs-folder-name input').fill(MINE);
    await press(dialog(page).locator('wa-button.efs-folder-write'));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await editorAt(page).locator('textarea.efs-edit-text').fill('Mine.\n');
    await press(editorAt(page).locator('wa-button.efs-edit-review-button'));
    const review = page.locator('wa-dialog.efs-edit-review');
    await expect(review).toContainText(/Creates\W+joseph\.txt\W+in/);
    const sendsBefore = chain.rpcSends.length;
    await press(review.locator('wa-button.efs-review-send'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('Mine.\n');
    expect(chain.rpcSends.length).toBe(sendsBefore + 1);
    await expect(row(page, MINE)).toBeVisible();
    await expect(row(page, MINE).locator('.efs-entry-whose')).toHaveText('yours');
    chain.step('Joseph saves joseph.txt in Theme gallery: listed, "yours"');

    // He votes on the folder's poll: the wallet switches to the count chain and stays there.
    await openPoll(page, 'view.poll.json');
    const poll = selectedPoll(page).filter({ hasText: QUESTION });
    await expect(poll).toBeVisible();
    await press(poll.locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    const vote = page.locator('wa-dialog.efs-poll-review');
    await expect(vote).toHaveAttribute('open', '');
    await expect(vote.locator('.efs-poll-review-switch')).toContainText(COUNT_LABEL);
    const sendsAtVote = chain.rpcSends.length;
    await press(vote.locator('wa-button.efs-poll-send'));
    await expect(poll.locator('.efs-poll-outcome')).toContainText(
      /Your vote is counted on\s*.?Humanode \(Local\)/,
    );
    expect(chain.rpcSends.length).toBe(sendsAtVote);
    expect(Number(await countRpc('eth_blockNumber'))).toBeGreaterThan(countBlock);
    chain.step('Joseph votes; the vote is counted on the count chain, where the wallet stays');

    // Still reading as Joseph: his file listed and "yours" (in Files), "You" first, "Your vote".
    await chooseView(page, 'files');
    await expect(row(page, MINE)).toBeVisible();
    await expect(row(page, MINE).locator('.efs-entry-whose')).toHaveText('yours');
    await expect(shown(page)).toHaveText(/^\s*You,/);
    // His own entry's actions stay offered (pressing one reviews, which asks to switch back).
    await expect(row(page, MINE).locator('wa-button.efs-entry-rename')).toBeVisible();
    await expect(poll.locator('.efs-poll-choice[data-index="1"] .efs-poll-yours')).toContainText(
      'Your vote',
    );
    // A moment later, too: nothing reads him out once the wallet's network settles.
    await page.waitForTimeout(1_000);
    await expect(row(page, MINE).locator('.efs-entry-whose')).toHaveText('yours');
    await expect(shown(page)).toHaveText(/^\s*You,/);
    chain.step(
      'Wallet on the count chain: joseph.txt still listed and yours, You first, Your vote',
    );

    // A save says to switch back and sends nothing until the wallet is on the files chain. His
    // file again as the Selected item (the poll was).
    await press(row(page, MINE).locator(OPEN));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('Mine.\n');
    await press(preview(page).locator('wa-button.efs-edit-start'));
    await editor(page).locator('textarea.efs-edit-text').fill('Mine, again.\n');
    await expect(editor(page).locator('.efs-edit-wallet')).toContainText(switchToSave);
    const sendsAtSwitch = chain.rpcSends.length;
    // Review waits for the switch; "Open wallet" offers it. Nothing planned, nothing sent.
    await expect(editor(page).locator('wa-button.efs-edit-review-button')).toHaveAttribute(
      'disabled',
    );
    await press(editor(page).locator('wa-button.efs-edit-connect'));
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).toHaveAttribute('open', '');
    await expect(page.locator('wa-dialog.efs-edit-review[open]')).toHaveCount(0);
    expect(chain.rpcSends.length).toBe(sendsAtSwitch);
    // Not switched here: the dialog closes with the wallet still on the count chain.
    await page.keyboard.press('Escape');
    await expect(page.locator('wa-dialog.efs-wallet-dialog')).not.toHaveAttribute('open');
    chain.step('The editor: "Switch it to Testnet to save"; Open wallet; nothing sent');

    // The folder dialogs say the same, never "Connect a wallet" (he is connected): Start a poll
    // (the Governance View's own button)…
    await chooseView(page, 'governance');
    await press(startPollButton(page));
    const pollForm = page.locator('efs-files-poll-start wa-dialog.efs-poll-start');
    await expect(pollForm).toHaveAttribute('open', '');
    await expect(pollForm).toContainText(switchToSave);
    await expect(pollForm).not.toContainText('Connect a wallet');
    await expect(pollForm.locator('wa-button.efs-poll-start-connect')).toHaveText(switchWallet);
    await expect(pollForm.locator('wa-button.efs-poll-start-review')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(pollForm).not.toHaveAttribute('open');
    expect(chain.rpcSends.length).toBe(sendsAtSwitch);

    // …and Rename (a folder dialog: New folder isn't offered inside a folder object), whose
    // "Switch wallet to Testnet" switches (one prompt) and sends nothing: the dialog then offers
    // Review, and only the person's Review and Send would save.
    await chooseView(page, 'files');
    await press(row(page, MINE).locator('wa-button.efs-entry-rename'));
    await (await renameName(page)).fill('joseph-later.txt');
    await expect(dialog(page)).toContainText(switchToSave);
    await expect(dialog(page)).not.toContainText('Connect a wallet');
    const switchButton = dialog(page).locator('wa-button.efs-folder-connect');
    await expect(switchButton).toHaveText(switchWallet);
    await expect(dialog(page).locator('wa-button.efs-folder-review')).toHaveCount(0);
    await chain.idle(500);
    const readsAtSwitch = filesReads.length;
    expect(readsAtSwitch, 'the page reads the files chain (the counter sees them)').toBeGreaterThan(
      0,
    );
    await press(switchButton);
    await expect(switchButton).toHaveCount(0);
    await expect(dialog(page)).not.toContainText(switchToSave);
    await expect(dialog(page).locator('wa-button.efs-folder-review')).toBeVisible();
    await chain.idle(500);
    expect(chain.rpcSends.length).toBe(sendsAtSwitch);
    // The reader didn't change, so nothing listed is read again: no read on the files chain.
    expect(filesReads.slice(readsAtSwitch)).toEqual([]);
    // Still his: the row and the chip, as before the switch.
    await expect(row(page, MINE).locator('.efs-entry-whose')).toHaveText('yours');
    await expect(shown(page)).toHaveText(/^\s*You,/);
    chain.step('Start a poll and Rename: "Switch wallet to Testnet"; switching sends nothing');

    // Reviewed on the files chain now, then kept as it was: nothing sent.
    await press(dialog(page).locator('wa-button.efs-folder-review'));
    await expect(dialog(page)).toContainText(/Rename\W+joseph\.txt\W+to\W+joseph-later\.txt/);
    await expect(send(page)).toBeVisible();
    await press(dialog(page).locator('wa-button.efs-folder-keep'));
    await expect(dialog(page)).not.toHaveAttribute('open');
    expect(chain.rpcSends.length).toBe(sendsAtSwitch);
    chain.step('Rename: Review on the files chain; kept as it was, nothing sent');

    // The edit kept its text through all this; now it saves too.
    await expect(editor(page).locator('.efs-edit-wallet')).toHaveCount(0);
    await press(editor(page).locator('wa-button.efs-edit-review-button'));
    await expect(review).toHaveAttribute('open', '');
    await press(review.locator('wa-button.efs-review-send'));
    await expect(preview(page).locator('.efs-preview-text')).toHaveText('Mine, again.\n');
    expect(chain.rpcSends.length).toBe(sendsAtSwitch + 1);
    await expect(entries(page).locator('.efs-entry', { hasText: MINE })).toHaveCount(1);
    chain.step('The edit: Review and Send, one more send on the files chain');
  } finally {
    counts?.stop();
    await chain.finish();
  }
});
