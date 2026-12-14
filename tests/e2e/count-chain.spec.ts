// A folder's poll counted on another chain (James 2026-12-08: the library on one chain, its votes
// counted on Humanode mainnet), on two local chains: the files chain (@efs/fixture) and a second
// anvil where the poll contracts and the votes are. The second chain's id is a dev one, never a
// real network's (PM 2026-12-09: a wallet asked to switch to 5234 would go to the real Humanode),
// so its name is the config's label. The page reads the tally there with no wallet, through the
// config's `countNetworks` RPC only, says where it is counted, and keeps the TEST mark (a local node
// and stand-in contracts are never "Verified unique humans"). A dev account votes there: the wallet
// is asked to switch, the vote is sent on the second chain (never the files chain), the tally moves,
// and the wallet stays there, as the outcome says.
//
// Live only: replay has no transcript of the second chain (the page reaches it directly).

import { type Page, test } from '@playwright/test';
import { type LocalCountChainRun, startLocalCountChain } from '../../tools/dev/count-chain.ts';
import { anvilWallet, rpcTo } from '../../tools/dev/demo.ts';
import { CHAIN_IDS } from '../../tools/dev/identity.ts';
import { TEST_SCOPE } from '../../tools/seed/engine.ts';
import { allowInTestGate } from '../../tools/seed/poll/contracts.ts';
import { CHAIN_MODE, type TestChain, testChain } from './chain.ts';
import { expect, objectLink } from './edit-support.ts';
import { openPoll, selectedPoll } from './folder-support.ts';
import { press } from './press.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

const PACK = new URL('./theme-pack/', import.meta.url).pathname;
const LABEL = 'Humanode (Local)';
/** Anvil #0 on both chains (the same mnemonic): a dev account here. */
const SATOSHI = { name: 'Satoshi Nakamoto', address: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266' };

test.skip(CHAIN_MODE !== 'live', 'live only: the second chain is not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'the live chain runs in Chromium only');

/** The test network as `pnpm dev` serves it (a local RPC, a dev account) and the count network. */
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
      label: LABEL,
      chainId: counts.chainId,
      rpcs: [{ url: `${counts.rpcUrl}/`, label: 'Second anvil' }],
      nativeCurrency: { name: 'Humanode', symbol: 'HMND', decimals: 18 },
    },
  ],
});

async function open(page: Page, chain: TestChain, counts: LocalCountChainRun): Promise<void> {
  await chain.attach(page);
  await serveConfig(page, configFor(counts));
  await serveDeployment(page, chain.deployment);
  await page.goto(`./#/${objectLink(chain.ids['pack.gallery'] as string)}`);
  await booted(page);
  // The poll is drawn as the Selected item, chosen from the Governance View.
  await openPoll(page, 'view.poll.json');
}

const poll = (page: Page) => selectedPoll(page);

test('a poll counted on another chain is read there, says where by its one name, and stays TEST', async ({
  page,
}) => {
  test.setTimeout(Math.max(150_000, test.info().timeout));
  const chain = await testChain(
    'client-count-chain',
    'A folder whose view poll is counted on a second local chain (a dev chain id).',
  );
  let counts: LocalCountChainRun | undefined;
  try {
    counts = await startLocalCountChain({ chainId: CHAIN_IDS.first, ttlSeconds: 600 });
    await chain.seedPack(PACK, counts);
    await open(page, chain, counts);

    // Read there with no wallet; named by the config's label (the SDK names no dev chain).
    // "Counted on" its label, in About.
    await expect(poll(page).locator('.efs-poll-counted')).toHaveText(/^\W*Humanode \(Local\)\W*$/);
    await expect(poll(page).locator('.efs-poll-mark-result')).toHaveText('Test');
    await expect(poll(page)).not.toContainText(/Verified unique humans/);
    // A test poll never gets the check (poll-mark.ts): its mark is the word Test, nothing more.
    await expect(poll(page).locator('.efs-poll-mark[data-check]')).toHaveCount(0);
    // No votes yet: the look's poll sets nothing, so the folder keeps the app's look (James
    // 2026-12-13).
    await expect(poll(page).locator('.efs-poll-decided')).toHaveText(
      /^No votes yet: this folder keeps the app.s look until someone votes\.$/,
    );
    await expect(page.locator('.efs-area')).not.toHaveAttribute('data-efs-theme', /./);
    expect(chain.walletCalls).toEqual([]);
    chain.step(
      'The poll is read on the count chain: "Counted on" its label, TEST, no votes: the app look',
    );
  } finally {
    counts?.stop();
    await chain.finish();
  }
});

test('a dev account votes on the count chain: switch, vote there, tally, the wallet stays', async ({
  page,
}) => {
  test.setTimeout(Math.max(150_000, test.info().timeout));
  const chain = await testChain(
    'client-count-chain-vote',
    'Satoshi (a dev account) votes Quiet in a poll counted on a second local chain.',
  );
  let counts: LocalCountChainRun | undefined;
  try {
    counts = await startLocalCountChain({ chainId: CHAIN_IDS.first, ttlSeconds: 600 });
    await chain.seedPack(PACK, counts);
    // Satoshi through the TEST gate on the chain that counts (anyone may let anyone in).
    const countRpc = rpcTo(counts.rpcUrl);
    await allowInTestGate(
      countRpc,
      anvilWallet(countRpc, SATOSHI.address),
      SATOSHI.address,
      TEST_SCOPE,
      SATOSHI.address,
    );
    const countBlock = Number(await countRpc('eth_blockNumber'));
    // 1440 px (the owner's): the Wiki, Data and the poll as the Selected item, side by side.
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, chain, counts);
    // Where it is counted is under About (closed by default).
    await press(poll(page).locator('wa-details.efs-poll-about > [slot="summary"]'));
    await expect(poll(page).locator('.efs-poll-counted')).toBeVisible();
    await expect(page.locator('efs-pane-host wa-tab-group')).toHaveCount(0);
    // No votes: the app's look, and the Wiki's line says why.
    await expect(page.locator('efs-files-wiki .efs-vote-line')).toHaveAttribute(
      'data-state',
      'unvoted',
    );
    await expect(page.locator('.efs-area')).not.toHaveAttribute('data-efs-theme', /./);
    chain.step('At 1440 px the Wiki, Data and the poll side by side; no votes: the app look');

    // Connect as Satoshi: the dev wallet is on the files chain.
    const walletButton = page.locator('efs-wallet wa-button.efs-wallet-button');
    await press(walletButton);
    const devSection = page.locator('wa-dialog.efs-wallet-dialog section.efs-wallet-dev');
    await press(devSection.locator('button.efs-entry-open', { hasText: SATOSHI.name }));
    await expect(walletButton).toContainText(SATOSHI.name);
    await page.keyboard.press('Escape');
    // Said before any click: the wallet is elsewhere, and voting asks it to switch.
    await expect(poll(page).locator('.efs-poll-elsewhere')).toContainText(
      /not on the network your wallet is on now/,
    );
    chain.step('Satoshi connects (the files chain); the poll says voting asks to switch');

    await press(poll(page).locator('.efs-poll-choice[data-index="1"] wa-button.efs-poll-vote'));
    const review = page.locator('wa-dialog.efs-poll-review');
    await expect(review).toHaveAttribute('open', '');
    await expect(review.locator('.efs-poll-cost')).toContainText('HMND');
    // Votes are public: said before the wallet is asked, by where the vote is recorded.
    await expect(review.locator('.efs-poll-review-public')).toHaveText(
      /^Your vote is recorded on\s*.?Humanode \(Local\).?\s*with your address\. You can change it later\.$/,
    );
    await expect(review.locator('.efs-poll-review-switch')).toContainText(LABEL);
    // An http RPC is never handed to a wallet to add: no add, so two prompts, said as two.
    await expect(review.locator('.efs-poll-review-asks')).toContainText('Your wallet asks twice');
    chain.step('The review: the cost in HMND, the switch first, two prompts');
    const sendsBefore = chain.rpcSends.length;
    await press(review.locator('wa-button.efs-poll-send'));

    const outcome = poll(page).locator('.efs-poll-outcome');
    await expect(outcome).toContainText(/Your vote is counted on\s*.?Humanode \(Local\)/);
    await expect(outcome).toContainText(/still on/);
    await expect(poll(page).locator('.efs-poll-choice[data-index="1"]')).toContainText('1 vote');
    await expect(
      poll(page).locator('.efs-poll-choice[data-index="1"] .efs-poll-yours'),
    ).toBeVisible();
    // Sent on the count chain, never on the files chain.
    expect(chain.rpcSends.length).toBe(sendsBefore);
    expect(Number(await countRpc('eth_blockNumber'))).toBeGreaterThan(countBlock);
    // The wallet stayed on the count chain: no longer elsewhere, and saving here says so.
    await expect(poll(page).locator('.efs-poll-elsewhere')).toHaveCount(0);
    await expect(walletButton).toContainText(SATOSHI.name);
    // The first vote themes the folder (Quiet): the Wiki beside the poll, its area in view, now
    // Quiet's; the poll stays selected.
    await expect(page.locator('.efs-view-bar')).toHaveAttribute('data-look', /Quiet/);
    await expect(page.locator('.efs-area')).toHaveAttribute('data-efs-theme', /^t\d+$/);
    await expect(page.locator('efs-files-folder-view')).toBeInViewport();
    await expect(poll(page)).toBeVisible();
    chain.step('Voted on the count chain: Quiet 1, yours; the wallet stays there, as said');
    await page.screenshot({
      path: test.info().outputPath('count-chain-1440-after-vote.png'),
    });
  } finally {
    counts?.stop();
    await chain.finish();
  }
});
