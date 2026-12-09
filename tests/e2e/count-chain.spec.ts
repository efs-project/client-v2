// A folder's poll counted on another chain (James 2026-12-08: the library on one chain, its votes
// counted on Humanode mainnet), on two local chains: the files chain (@efs/fixture) and a second
// anvil with Humanode mainnet's id, 5234, where the poll contracts and the votes are. The page reads
// the tally there with no wallet, through the config's `countNetworks` RPC only, says where it is
// counted, and keeps the TEST mark (a local node and stand-in contracts are never "Verified unique
// humans"). With that RPC turned off in Settings it says so instead of guessing.
//
// Live only: replay has no transcript of the second chain (the page reaches it directly).

import { test } from '@playwright/test';
import { type LocalCountChainRun, startLocalCountChain } from '../../tools/dev/count-chain.ts';
import { CHAIN_MODE, testChain } from './chain.ts';
import { expect, objectLink } from './edit-support.ts';
import { booted, serveConfig, serveDeployment, TEST_CONFIG } from './support.ts';

const PACK = new URL('./theme-pack/', import.meta.url).pathname;

test.skip(CHAIN_MODE !== 'live', 'live only: the second chain is not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'the live chain runs in Chromium only');

test('a poll counted on another chain is read there, says where, and stays TEST', async ({
  page,
}) => {
  test.setTimeout(Math.max(150_000, test.info().timeout));
  const chain = await testChain(
    'client-count-chain',
    'A folder whose view poll is counted on a second local chain (chain id 5234).',
  );
  let counts: LocalCountChainRun | undefined;
  try {
    counts = await startLocalCountChain({ ttlSeconds: 600 });
    await chain.seedPack(PACK, counts);
    await chain.attach(page);
    await serveConfig(page, {
      ...TEST_CONFIG,
      countNetworks: [
        {
          id: 'humanode',
          label: 'Humanode (local stand-in)',
          chainId: counts.chainId,
          rpcs: [{ url: `${counts.rpcUrl}/`, label: 'Second anvil' }],
          nativeCurrency: { name: 'Humanode', symbol: 'HMND', decimals: 18 },
        },
      ],
    });
    await serveDeployment(page, chain.deployment);
    await page.goto(`./#/${objectLink(chain.ids['pack.gallery'] as string)}`);
    await booted(page);

    const poll = page.locator('efs-files-poll');
    // The SDK names 5234 "Humanode"; the poll is read there, with no wallet.
    await expect(poll.locator('.efs-poll-counted')).toHaveText(/Counted on\s*.?Humanode.?\./);
    await expect(poll.locator('.efs-poll-mark-result')).toHaveText('Test');
    await expect(poll).not.toContainText(/Verified unique humans/);
    await expect(page.locator('.efs-view-caption')).toContainText(/Theme:.*Bold/);
    expect(chain.walletCalls).toEqual([]);
    chain.step('The poll is read on the count chain: "Counted on Humanode", TEST, Bold applies');
  } finally {
    counts?.stop();
    await chain.finish();
  }
});
