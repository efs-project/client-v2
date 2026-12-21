import { AxeBuilder } from '@axe-core/playwright';
import { expect, type Page, test } from '@playwright/test';
import { watchHides } from './hides.ts';
import { press } from './press.ts';
import {
  booted,
  dialogsAtRest,
  type FakeWallet,
  installWallets,
  serveConfig,
  TEST_CONFIG,
  walletAdded,
  walletCalls,
} from './support.ts';

const ACCOUNT = '0x1234567890abcdef1234567890abcdef12345678';
const FIXTURE: FakeWallet = {
  name: 'Test Wallet',
  rdns: 'test.wallet',
  account: ACCOUNT,
  chainId: 31337,
};
const dialog = (page: Page) => page.locator('wa-dialog.efs-wallet-dialog');
const connectButton = (page: Page) => page.locator('efs-wallet wa-button.efs-wallet-button');
/** Connected: the dialog closed by itself (James, 2026-12-13); the account button opens the panel. */
async function openPanel(page: Page): Promise<void> {
  await expect(connectButton(page)).toHaveAttribute('data-status', 'CONNECTED');
  await expect(dialog(page)).not.toHaveAttribute('open');
  await press(connectButton(page));
  await expect(dialog(page)).toHaveAttribute('open');
}

test('nothing touches a wallet until the person clicks Connect', async ({ page }) => {
  await installWallets(page, [FIXTURE]);
  await serveConfig(page);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await page.waitForTimeout(300);
  expect(await walletCalls(page)).toEqual([]);
  await press(connectButton(page));
  await expect(connectButton(page)).toContainText('0x1234…5678');
  expect(await walletCalls(page)).toEqual([
    'eip6963:requestProvider',
    'test.wallet:eth_requestAccounts',
    'test.wallet:eth_chainId',
  ]);
  // Granted: nothing more needs the person (James, 2026-12-13), so the dialog closes by itself,
  // focus is on the account button, and the account is said once. It opens again on a click.
  await expect(dialog(page)).not.toHaveAttribute('open');
  await expect(connectButton(page)).toBeFocused();
  await expect(page.locator('.efs-announcer')).toHaveText(/Connected as\W*0x1234…5678\W*\./);
  await press(connectButton(page));
  await expect(dialog(page)).toHaveAttribute('open');
  await expect(dialog(page)).toContainText(ACCOUNT);
  await expect(dialog(page)).toContainText(/on\W*Testnet/);
});

test('a wallet on another chain is flagged; switching is one explicit prompt', async ({ page }) => {
  await installWallets(page, [{ ...FIXTURE, chainId: 1 }]);
  await serveConfig(page);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  const dialogHides = await watchHides(page, 'wa-dialog.efs-wallet-dialog');
  await press(connectButton(page));
  await expect(connectButton(page)).toHaveAttribute('variant', 'warning');
  // On another network the person is needed: the dialog stays open.
  await expect(dialog(page)).toHaveAttribute('open');
  expect(await dialogHides(), 'the dialog stays open').toBe(0);
  await expect(dialog(page)).toContainText('your wallet is on chain');
  await press(dialog(page).getByRole('button', { name: /Switch wallet to\W*Testnet/ }));
  await expect(dialog(page)).toContainText(/on\W*Testnet/);
  await expect(connectButton(page)).toHaveAttribute('variant', 'neutral');
  expect(
    (await walletCalls(page)).filter((c) => c.endsWith('wallet_switchEthereumChain')),
  ).toHaveLength(1);
});

/** TEST_CONFIG's network as a public test network with its currency (A2, A6). */
const PUBLIC_TESTNET = {
  ...TEST_CONFIG,
  networks: [
    {
      ...TEST_CONFIG.networks[0],
      testnet: true,
      nativeCurrency: { name: 'Test Ether', symbol: 'TETH', decimals: 18 },
    },
  ],
};

test('a wallet that does not know the network is offered to add it: one more explicit prompt (A2)', async ({
  page,
}) => {
  await installWallets(page, [{ ...FIXTURE, chainId: 1, knownChains: [1] }]);
  await serveConfig(page, PUBLIC_TESTNET);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await press(connectButton(page));
  await press(dialog(page).getByRole('button', { name: /Switch wallet to\W*Testnet/ }));
  await expect(dialog(page).getByRole('status')).toHaveText(
    /^Your wallet doesn't have\W*Testnet\W*yet\. Add it, and your wallet will show you the network's details to check first\.$/,
  );
  expect(await walletAdded(page)).toEqual([]);
  await press(dialog(page).getByRole('button', { name: /Add\W*Testnet\W*to your wallet/ }));
  await expect(dialog(page)).toContainText(/on\W*Testnet/);
  await expect(connectButton(page)).toHaveAttribute('variant', 'neutral');
  // Only the operator's https endpoint, never anything the person added.
  expect(await walletAdded(page)).toEqual([
    {
      chainId: '0x7a69',
      chainName: 'Testnet',
      nativeCurrency: { name: 'Test Ether', symbol: 'TETH', decimals: 18 },
      rpcUrls: ['https://rpc.example.net/'],
    },
  ]);
});

test('a test network with a faucet links it, and its swap page, in the wallet panel', async ({
  page,
}) => {
  const faucet = {
    url: 'https://faucet.example/bot',
    label: 'Example faucet',
    swap: { url: 'https://swap.example/native-to-evm', label: 'Example swap' },
  };
  await installWallets(page, [FIXTURE]);
  await serveConfig(page, {
    ...PUBLIC_TESTNET,
    networks: [{ ...PUBLIC_TESTNET.networks[0], faucet }],
  });
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await press(connectButton(page));
  await openPanel(page);
  await expect(dialog(page).locator('.efs-faucet')).toContainText(
    /Testnet\W*is a test network: its\W*TETH\W*has no value/,
  );
  for (const link of [faucet, faucet.swap]) {
    const a = dialog(page).getByRole('link', { name: link.label });
    await expect(a).toHaveAttribute('href', link.url);
    await expect(a).toHaveAttribute('target', '_blank');
    await expect(a).toHaveAttribute('rel', 'noopener noreferrer');
  }
  await expect(dialog(page).locator('.efs-faucet-swap')).toContainText(
    "That faucet pays into the network's native accounts first",
  );
});

test('without a configured currency the wallet is told to add the network itself', async ({
  page,
}) => {
  await installWallets(page, [{ ...FIXTURE, chainId: 1, knownChains: [1] }]);
  await serveConfig(page);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await press(connectButton(page));
  await press(dialog(page).getByRole('button', { name: /Switch wallet to\W*Testnet/ }));
  await expect(dialog(page).getByRole('status')).toContainText(
    /Add it in your wallet, then switch/,
  );
  await expect(dialog(page).getByRole('button', { name: /to your wallet/ })).toHaveCount(0);
});

test('a public test network says so in the header, and in its accessible name (A6)', async ({
  page,
}) => {
  await serveConfig(page, PUBLIC_TESTNET);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  const indicator = page.locator('wa-button.efs-network-indicator');
  await expect(indicator.locator('.efs-testnet-tag')).toHaveText('Test network');
  await expect(indicator.getByRole('button')).toHaveAccessibleName(/Testnet.*Test network/);
});

test('a network not marked as a test network has no tag', async ({ page }) => {
  await serveConfig(page);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await expect(page.locator('wa-button.efs-network-indicator')).toBeVisible();
  await expect(page.locator('.efs-testnet-tag')).toHaveCount(0);
});

test('with several wallets the person chooses one', async ({ page }) => {
  await installWallets(page, [
    FIXTURE,
    { ...FIXTURE, name: 'Second Wallet', rdns: 'second.wallet' },
  ]);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await press(connectButton(page));
  await expect(dialog(page)).toContainText('Choose a wallet');
  await press(dialog(page).getByRole('button', { name: 'Second Wallet' }));
  await expect(connectButton(page)).toContainText('0x1234…5678');
  expect(await walletCalls(page)).toContain('second.wallet:eth_requestAccounts');
  expect(await walletCalls(page)).not.toContain('test.wallet:eth_requestAccounts');
});

test('a declined connection and a missing wallet are reported plainly', async ({ page }) => {
  await installWallets(page, [{ ...FIXTURE, refuse: true }]);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await press(connectButton(page));
  await expect(dialog(page)).toContainText(/declined in\W*Test Wallet/);
  await expect(dialog(page).getByRole('button', { name: 'Try again' })).toBeVisible();
});

test('no wallet in the browser says so', async ({ page }) => {
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await press(connectButton(page));
  await expect(dialog(page)).toContainText('No wallet was found in this browser');
});

test('disconnect forgets the wallet in this tab; the dialog passes axe', async ({ page }) => {
  await installWallets(page, [FIXTURE]);
  await serveConfig(page);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await press(connectButton(page));
  await openPanel(page);
  await expect(dialog(page)).toContainText(ACCOUNT);
  await dialogsAtRest(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  await press(dialog(page).getByRole('button', { name: 'Disconnect' }));
  await expect(connectButton(page)).toContainText('Connect');
});
