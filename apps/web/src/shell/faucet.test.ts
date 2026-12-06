import { describe, expect, it } from 'vitest';
import type { NetworkDefinition } from '../platform/settings/model.ts';
import en from '../ui/messages/en.json' with { type: 'json' };
import { faucetCopy } from './faucet.ts';

const base = {
  id: 'humanode-testnet5',
  label: 'Humanode Testnet 5',
  chainId: 14853,
  testnet: true,
  faucet: { url: 'https://t.me/HumanodeTestnet5FaucetBot', label: 'faucet bot' },
} as unknown as NetworkDefinition;

describe('a test network faucet line', () => {
  it('names the coin by its symbol, in the wallet and under a save stopped for funds', () => {
    const withSymbol = {
      ...base,
      nativeCurrency: { name: 'eHMND', symbol: 'eHMND', decimals: 18 },
    } as NetworkDefinition;
    expect(faucetCopy(withSymbol, 'wallet')).toEqual({
      id: 'wallet.faucet',
      values: { network: 'Humanode Testnet 5', symbol: 'eHMND' },
    });
    expect(faucetCopy(withSymbol, 'funds')?.id).toBe('save.fundsFaucet');
  });

  it('says "coin" without a symbol, and nothing without a faucet', () => {
    expect(faucetCopy(base, 'wallet')?.id).toBe('wallet.faucetNoSymbol');
    expect(faucetCopy(base, 'funds')?.id).toBe('save.fundsFaucetNoSymbol');
    const { faucet: _, ...none } = base;
    expect(faucetCopy(none as NetworkDefinition, 'wallet')).toBeUndefined();
  });

  it('ends each line with a colon: the faucet link follows it', () => {
    for (const id of [
      'wallet.faucet',
      'wallet.faucetNoSymbol',
      'save.fundsFaucet',
      'save.fundsFaucetNoSymbol',
      'wallet.faucetSwap',
    ] as const)
      expect(en[id]).toMatch(/:$/);
  });
});
