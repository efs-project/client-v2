import type { PinResult } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import { indicatorView, nameParts, noDeploymentAt } from './network-indicator.ts';
import type { NetworkState } from './network-state.ts';
import type { ReaderState } from './reader-state.ts';

const network = {
  status: 'CONFIGURED',
  network: { definition: { label: 'Sepolia' } },
  endpointLabel: 'PublicNode',
} as unknown as NetworkState;

const basis = { blockNumber: 12_275_334n, endpoint: 'PublicNode' };
const pinned = (pin: Partial<PinResult>): ReaderState =>
  ({ status: 'PINNED', efs: {}, pin: { kind: 'efs.pin', evidence: {}, ...pin } }) as ReaderState;

const absent = { what: 'code: LedgerReads', expected: '0xabc', actual: 'absent' };

describe('no EFS deployment at this address (sdk-v2 ec8f7e7)', () => {
  it('is a MISMATCH whose LedgerReads has no code, at the block the pin read', () => {
    const reader = pinned({ status: 'MISMATCH', basis, mismatches: [absent] } as never);
    expect(noDeploymentAt(reader)).toBe(12_275_334n);
    // Nothing of the deployment here at all is the same answer.
    const none = [absent, { what: 'code: Registry', expected: '0xabc', actual: 'absent' }];
    expect(noDeploymentAt(pinned({ status: 'MISMATCH', basis, mismatches: none } as never))).toBe(
      12_275_334n,
    );
    expect(indicatorView(network, reader)).toEqual({
      variant: 'warning',
      icon: 'triangle-exclamation',
      message: 'network.indicator.noDeployment',
      values: { network: 'Sepolia' },
    });
  });

  it('any other MISMATCH stays a wrong deployment document', () => {
    for (const mismatches of [
      [{ what: 'layoutId', expected: '0x1', actual: '0x2' }],
      [{ what: 'code: LedgerReads', expected: '0xabc', actual: '0xdef' }],
      [{ what: 'code: Registry', expected: '0xabc', actual: 'absent' }],
      // LedgerReads missing beside a contract with other code, or beside any other row: still a wrong deployment.
      [absent, { what: 'code: Registry', expected: '0xabc', actual: '0xdef' }],
      [absent, { what: 'layoutId', expected: '0x1', actual: '0x2' }],
    ]) {
      const reader = pinned({ status: 'MISMATCH', basis, mismatches } as never);
      expect(noDeploymentAt(reader)).toBeUndefined();
      expect(indicatorView(network, reader).message).toBe('network.indicator.mismatch');
    }
  });

  it('never for a verified or unknown pin, or before the pin', () => {
    expect(noDeploymentAt(pinned({ status: 'VERIFIED', basis } as never))).toBeUndefined();
    expect(
      noDeploymentAt(pinned({ status: 'UNKNOWN', reason: { code: 'BEHIND' } } as never)),
    ).toBeUndefined();
    expect(noDeploymentAt({ status: 'OPENING' })).toBeUndefined();
  });
});

describe("the header's sentence around the network's name (drawn whole, PM 2026-12-11)", () => {
  const FSI = String.fromCodePoint(0x2068);
  const PDI = String.fromCodePoint(0x2069);
  const translator = async () => {
    const { loadTranslator } = await import('../ui/i18n.ts');
    return (await loadTranslator('en')).t;
  };

  it('splits a message at the name, dropping only the isolates around it', async () => {
    const t = await translator();
    expect(
      nameParts(t, {
        message: 'network.indicator.verified',
        values: { network: 'Humanode Testnet (Local)', endpoint: 'Local anvil' },
      }),
    ).toEqual({
      before: '',
      name: 'Humanode Testnet (Local)',
      after: ` · ${FSI}Local anvil${PDI}`,
    });
    expect(
      nameParts(t, { message: 'network.indicator.unreachable', values: { network: 'Sepolia' } }),
    ).toEqual({ before: '', name: 'Sepolia', after: ' · unreachable' });
  });

  it('is undefined for a message with no network', async () => {
    const t = await translator();
    expect(nameParts(t, { message: 'network.indicator.none', values: {} })).toBeUndefined();
  });

  it('shows a private-use character in an RPC label as written (admitted text)', async () => {
    const t = await translator();
    const label = `x${String.fromCodePoint(0xe000)}y`;
    const parts = nameParts(t, {
      message: 'network.indicator.verified',
      values: { network: 'A', endpoint: label },
    });
    expect(parts).toEqual({ before: '', name: 'A', after: ` · ${FSI}${label}${PDI}` });
  });

  it('no value forges the split: a noncharacter in a label becomes U+FFFD', async () => {
    const t = await translator();
    const replaced = String.fromCodePoint(0xfffd);
    for (const nc of [0xfdd0, 0xfdef, 0xfffe, 0xffff, 0x1fffe, 0x10ffff]) {
      const parts = nameParts(t, {
        message: 'network.indicator.verified',
        values: { network: 'A', endpoint: `x${String.fromCodePoint(nc)}y` },
      });
      expect(parts).toEqual({ before: '', name: 'A', after: ` · ${FSI}x${replaced}y${PDI}` });
    }
    // A label that is only the placeholder: the name still splits where the network is.
    const parts = nameParts(t, {
      message: 'network.indicator.verified',
      values: { network: 'A', endpoint: String.fromCodePoint(0xfdd0) },
    });
    expect(parts?.name).toBe('A');
    expect(parts?.before).toBe('');
  });
});
