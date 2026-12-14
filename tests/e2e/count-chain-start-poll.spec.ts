// Start a poll in the two-chain setup (`pnpm demo:humanode:two-chains`, and the shape of the real
// HumanodeCon one: files on one chain, polls counted on another). The files network names no
// poll contracts; the count network's entry names its TEST gate (`devTestPoll`, local only), as
// the demo writes it from its seeded poll. The form offers that gate, "Counted on" the count
// network's label; the poll file is saved on the files chain (one approval there); Governance
// shows it counted on the count chain; a dev account votes there (the wallet switches to the count
// chain, the vote is sent there, never on the files chain) and the wallet is switched back.
//
// Live only: replay has no transcript of the second chain (the page reaches it directly).

import { type Page, test } from '@playwright/test';
import { type LocalCountChainRun, startLocalCountChain } from '../../tools/dev/count-chain.ts';
import { anvilWallet, rpcTo } from '../../tools/dev/demo.ts';
import { CHAIN_IDS } from '../../tools/dev/identity.ts';
import { TEST_SCOPE } from '../../tools/seed/engine.ts';
import { allowInTestGate, pollContracts } from '../../tools/seed/poll/contracts.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect, save } from './edit-support.ts';
import {
  dialog,
  fixtureAtRoot,
  OPEN,
  row,
  selectedPoll,
  send,
  startPollForm,
} from './folder-support.ts';
import { choose, press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

const PACK = new URL('./theme-pack/', import.meta.url).pathname;
const COUNT_LABEL = 'Humanode (Local)';
const FILES_LABEL = TEST_CONFIG.networks[0]?.label as string;
/** Anvil #0 on both chains (the same mnemonic): a dev account here. */
const SATOSHI = { name: 'Satoshi Nakamoto', address: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266' };
const QUESTION = 'Which file should the library show first?';

test.skip(CHAIN_MODE !== 'live', 'live only: the second chain is not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'the live chain runs in Chromium only');

/**
 * The test network as `pnpm dev` serves it (a local RPC, a dev account, no poll contracts of its
 * own) and the count network as the two-chain demo writes it: its RPC, and its TEST gate.
 */
const configFor = (counts: LocalCountChainRun) => ({
  ...TEST_CONFIG,
  networks: TEST_CONFIG.networks.map((n) => ({
    ...n,
    rpcs: [{ url: 'http://127.0.0.1:8545/', label: 'Local test chain' }],
    devAccounts: [{ ...SATOSHI, deployer: true }],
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

const form = (page: Page) => page.locator('efs-files-poll-start wa-dialog.efs-poll-start');
const choice = (page: Page, n: number) =>
  form(page)
    .locator('.efs-poll-start-choice')
    .nth(n - 1);
const counted = new RegExp(`^\\W*${COUNT_LABEL.replace(/[()]/g, '\\$&')}\\W*$`);

test('two chains: Start a poll offers the count network TEST gate, saves on the files chain, and the vote is counted on the count chain', async ({
  page,
}) => {
  test.setTimeout(Math.max(180_000, test.info().timeout));
  const chain = await testChain(
    'client-count-chain-start-poll',
    'Satoshi (a dev account) starts a poll at the realm root counted on a second local chain, then votes in it there.',
  );
  await fixtureAtRoot(chain);
  let counts: LocalCountChainRun | undefined;
  try {
    counts = await startLocalCountChain({ chainId: CHAIN_IDS.first, ttlSeconds: 600 });
    // The pack's view poll puts the poll contracts on the count chain, as the demo's seed does.
    await chain.seedPack(PACK, counts);
    // Satoshi through the TEST gate there, at the scope the config names (the demo lets its cast in).
    const countRpc = rpcTo(counts.rpcUrl);
    await allowInTestGate(
      countRpc,
      anvilWallet(countRpc, SATOSHI.address),
      SATOSHI.address,
      TEST_SCOPE,
      SATOSHI.address,
    );
    const countBlock = Number(await countRpc('eth_blockNumber'));

    // 1440 px: the Wiki, Data and the Selected item side by side.
    await page.setViewportSize({ width: 1440, height: 900 });
    await chain.attach(page);
    await serveConfig(page, configFor(counts));
    await serveDeployment(page, chain.deployment);
    await page.goto('./#/');
    await booted(page);
    await expect(row(page, 'readme.txt')).toBeVisible();
    const walletButton = page.locator('efs-wallet wa-button.efs-wallet-button');
    await press(walletButton);
    const devSection = page.locator('wa-dialog.efs-wallet-dialog section.efs-wallet-dev');
    await press(devSection.locator('button.efs-entry-open', { hasText: SATOSHI.name }));
    await expect(walletButton).toContainText(SATOSHI.name);
    await page.keyboard.press('Escape');
    chain.step('Open the realm root; connect as Satoshi (a dev account, on the files chain)');

    // The form (the Governance View's Start a poll): one gate, the count network's TEST gate,
    // saying where it is counted.
    await startPollForm(page);
    await expect(form(page)).toHaveAttribute('open', '');
    await expect(form(page).locator('.efs-poll-start-cannot')).toHaveCount(0);
    const gateOption = form(page).locator('wa-radio.efs-poll-start-gate-option');
    await expect(gateOption).toHaveCount(1);
    await expect(gateOption).toContainText('Test: anyone can let anyone vote');
    await expect(gateOption).toContainText(/Counted on \W*Humanode \(Local\)\W*\./);
    // The question first; the name typed after it is the person's (the question filled it).
    await form(page).locator('wa-input.efs-poll-start-question input').fill(QUESTION);
    await form(page).locator('wa-input.efs-poll-start-name input').fill('first-read');
    // Each choice linked to a file (Link a file shows its picker): the same poll bytes as before.
    for (const n of [1, 2]) await press(choice(page, n).locator('wa-button.efs-choice-link'));
    for (const n of [1, 2])
      await choose(
        choice(page, n).locator('wa-select.efs-choice-file'),
        choice(page, n)
          .locator('wa-option')
          .nth(n - 1),
      );
    // The form's foot in view: who can vote, and where it is counted.
    await gateOption.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath('two-chain-start-poll-form.png') });
    chain.step('The form: the count network TEST gate, "Counted on" its label');

    // Review: the folder dialog says where it is counted; one approval, on the files chain.
    await press(form(page).locator('wa-button.efs-poll-start-review'));
    await expect(dialog(page)).toHaveAttribute('open', '');
    await expect(dialog(page)).toContainText(/Saves the poll\W+first-read\.poll\.json\W+in\W+Root/);
    await expect(dialog(page).locator('.efs-poll-start-who')).toContainText('Test');
    await expect(dialog(page)).toContainText(COUNT_LABEL);
    const sendsBefore = chain.rpcSends.length;
    await press(send(page));
    await expect(dialog(page)).not.toHaveAttribute('open');
    await expect(save(page, 'saved').or(save(page, 'confirming'))).toBeVisible();
    await expect(row(page, 'first-read.poll.json')).toBeVisible();
    // Saved on the files chain; nothing sent on the count chain.
    expect(chain.rpcSends.length).toBe(sendsBefore + 1);
    expect(Number(await countRpc('eth_blockNumber'))).toBe(countBlock);
    chain.step('Saved on the files chain: one send there, none on the count chain');

    // Governance lists it; selected, it is read on the count chain and named by the config's
    // label, TEST.
    await press(row(page, 'first-read.poll.json').locator(OPEN));
    const poll = selectedPoll(page).filter({ hasText: QUESTION });
    await expect(poll).toBeVisible();
    await expect(poll.locator('.efs-poll-counted')).toHaveText(counted);
    await expect(poll.locator('.efs-poll-mark-result')).toHaveText('Test');
    await expect(poll.locator('.efs-poll-elsewhere')).toContainText(
      /not on the network your wallet is on now/,
    );
    chain.step('Governance: the poll, counted on the count chain, TEST; voting asks to switch');

    // Vote: the wallet switches to the count chain and the vote is sent there.
    await press(poll.locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    await expect(review.locator('.efs-poll-cost')).toContainText('HMND');
    await expect(review.locator('.efs-poll-review-switch')).toContainText(COUNT_LABEL);
    const sendsAtVote = chain.rpcSends.length;
    await press(review.locator('wa-button.efs-poll-send'));
    await expect(poll.locator('.efs-poll-outcome')).toContainText(
      /Your vote is counted on\s*.?Humanode \(Local\)/,
    );
    await expect(poll.locator('.efs-poll-choice[data-index="1"]')).toContainText('1 vote');
    await expect(poll.locator('.efs-poll-choice[data-index="1"] .efs-poll-yours')).toBeVisible();
    expect(chain.rpcSends.length).toBe(sendsAtVote);
    expect(Number(await countRpc('eth_blockNumber'))).toBeGreaterThan(countBlock);
    await expect(poll.locator('.efs-poll-elsewhere')).toHaveCount(0);
    await poll.scrollIntoViewIfNeeded();
    await page.screenshot({ path: test.info().outputPath('two-chain-governance-voted.png') });
    chain.step('Voted on the count chain: one vote, yours; nothing sent on the files chain');

    // And back: the wallet dialog offers the files network; the poll says voting switches again.
    await press(walletButton);
    const back = page
      .locator('wa-dialog.efs-wallet-dialog wa-button')
      .filter({ hasText: new RegExp(`Switch wallet to\\W+${FILES_LABEL}`) });
    await press(back);
    await expect(back).toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(poll.locator('.efs-poll-elsewhere')).toContainText(
      /not on the network your wallet is on now/,
    );
    await expect(poll.locator('.efs-poll-choice[data-index="1"]')).toContainText('1 vote');
    chain.step('Switched back to the files chain: the vote stands; voting would switch again');
  } finally {
    counts?.stop();
    await chain.finish();
  }
});
