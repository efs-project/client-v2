// A reload keeps the wallet connected (James 2026-12-13: "the user can refresh the page and we
// should handle that gracefully"): connecting remembers, on this device, which wallet (its
// EIP-6963 rdns; for the dev accounts, the persona), and after a reload that same wallet is asked
// silently (eth_accounts, never a prompt). Disconnect forgets it; a wallet that no longer grants
// an account signs the person out; a visit that never connected touches no wallet (wallet.spec.ts
// "nothing touches a wallet until the person clicks Connect", privacy-security.spec.ts), and a
// shared gateway origin never restores (shared-gateway.spec.ts).

import { expect, type Page, test } from '@playwright/test';
import { press } from './press.ts';
import {
  booted,
  buttonSeen,
  type FakeWallet,
  installWallets,
  recordButton,
  serveConfig,
  TEST_CONFIG,
  walletCalls,
} from './support.ts';

const ACCOUNT = '0x1234567890abcdef1234567890abcdef12345678';
const FIXTURE: FakeWallet = {
  name: 'Test Wallet',
  rdns: 'test.wallet',
  account: ACCOUNT,
  chainId: 31337,
};
const KEY = 'efs-wallet';
const dialog = (page: Page) => page.locator('wa-dialog.efs-wallet-dialog');
const walletButton = (page: Page) => page.locator('efs-wallet wa-button.efs-wallet-button');
const remembered = (page: Page) => page.evaluate((key) => localStorage.getItem(key), KEY);

test('connected, reloaded: still connected as the same account, asked silently, never "Connect" first', async ({
  page,
}) => {
  await installWallets(page, [FIXTURE]);
  await recordButton(page);
  await serveConfig(page);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await press(walletButton(page));
  await expect(walletButton(page)).toContainText('0x1234…5678');
  // Remembered: the wallet's rdns only, no address.
  expect(JSON.parse((await remembered(page)) ?? 'null')).toEqual({ rdns: 'test.wallet' });
  // The grant closed the dialog by itself (wallet-ui.ts updated()).
  await expect(dialog(page)).not.toHaveAttribute('open', '');

  await page.reload();
  await booted(page);
  await expect(walletButton(page)).toHaveAttribute('data-status', 'CONNECTED');
  await expect(walletButton(page)).toContainText('0x1234…5678');
  await expect(dialog(page)).not.toHaveAttribute('open', '');
  // The same wallet, asked only what it already grants: no request that can prompt.
  expect(await walletCalls(page)).toEqual([
    'eip6963:requestProvider',
    'test.wallet:eth_accounts',
    'test.wallet:eth_chainId',
  ]);
  // From the first render: reconnecting, then connected; the button never read "Connect".
  expect(await buttonSeen(page)).toEqual(['RESTORING:', 'CONNECTED:']);
});

test('disconnected, reloaded: signed out, and no wallet is asked anything', async ({ page }) => {
  await installWallets(page, [FIXTURE]);
  await recordButton(page);
  await serveConfig(page);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await press(walletButton(page));
  await expect(walletButton(page)).toContainText('0x1234…5678');
  // The grant closed the dialog by itself; the account button opens the panel again.
  await expect(dialog(page)).not.toHaveAttribute('open', '');
  await press(walletButton(page));
  await expect(dialog(page)).toContainText(ACCOUNT);
  await press(dialog(page).getByRole('button', { name: 'Disconnect' }));
  await expect(walletButton(page)).toContainText('Connect');
  expect(await remembered(page)).toBeNull();

  await page.reload();
  await booted(page);
  await expect(walletButton(page)).toHaveAttribute('data-status', 'DISCONNECTED');
  // Nothing remembered, so nothing to restore: "Connect" from the first render, never
  // "Reconnecting", and no wallet asked anything (not even who is installed).
  expect(await buttonSeen(page)).toEqual(['DISCONNECTED:Connect']);
  expect(await walletCalls(page)).toEqual([]);
});

test('a wallet that no longer grants this site: signed out after the reload, and forgotten', async ({
  page,
}) => {
  // The person connected earlier, then removed this site in their wallet.
  await installWallets(page, [{ ...FIXTURE, granted: false }]);
  await page.addInitScript((key) => {
    if (!sessionStorage.getItem('efs-test-seeded')) {
      sessionStorage.setItem('efs-test-seeded', '1');
      localStorage.setItem(key, JSON.stringify({ rdns: 'test.wallet' }));
    }
  }, KEY);
  await serveConfig(page);
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await expect(walletButton(page)).toHaveAttribute('data-status', 'DISCONNECTED');
  await expect(walletButton(page)).toContainText('Connect');
  expect(await walletCalls(page)).toEqual(['eip6963:requestProvider', 'test.wallet:eth_accounts']);
  expect(await remembered(page)).toBeNull();
});

test('the dev accounts: the persona chosen is still the one after a reload, with no chooser', async ({
  page,
}) => {
  const SATOSHI = {
    name: 'Satoshi Nakamoto',
    address: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266',
  };
  const ADAM = { name: 'Adam Back', address: '0x976ea74026e726554db657fa54763abd0c3a0aa9' };
  const rpc = 'http://127.0.0.1:8248/';
  // A local dev config, as pnpm dev serves it; no chain answers here (nothing in this case reads).
  await page.route(`${rpc}**`, (route) => route.abort());
  await serveConfig(page, {
    ...TEST_CONFIG,
    networks: TEST_CONFIG.networks.map((n) => ({
      ...n,
      rpcs: [{ url: rpc, label: 'Local test chain' }],
      devAccounts: [{ ...SATOSHI, deployer: true }, ADAM],
    })),
  });
  await page.goto('./#/~efs/app/files/');
  await booted(page);
  await press(walletButton(page));
  const devSection = dialog(page).locator('section.efs-wallet-dev');
  await press(devSection.locator('button.efs-entry-open', { hasText: ADAM.name }));
  await expect(walletButton(page)).toContainText(ADAM.name);
  expect(JSON.parse((await remembered(page)) ?? 'null')).toEqual({
    rdns: 'dev.efs.accounts',
    persona: ADAM.address,
  });
  await page.keyboard.press('Escape');

  await page.reload();
  await booted(page);
  await expect(walletButton(page)).toHaveAttribute('data-status', 'CONNECTED');
  await expect(walletButton(page)).toContainText(ADAM.name);
  await expect(page.locator('wa-dialog.efs-dev-accounts')).toHaveCount(0);
  await expect(dialog(page)).not.toHaveAttribute('open', '');
});
