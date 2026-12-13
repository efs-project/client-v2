import type { Lens } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import { lookKey } from './look.ts';

const A = `0x${'aa'.repeat(20)}`;
const B = `0x${'bb'.repeat(20)}`;
const lens = (...authors: string[]) => ({ principals: authors }) as unknown as Lens;
const deployment = {
  chainId: 31337,
  realmId: `0x${'11'.repeat(32)}`,
  ledger: `0x${'22'.repeat(20)}`,
};
const base = {
  deployment,
  at: 'root',
  lens: lens(A),
  target: `0x${'33'.repeat(32)}`,
  reduce: false,
};

describe('lookKey: one theme read per deployment, source Lens and selection', () => {
  it('the same theme revision read in two Lenses (A, then B taking over) is two reads', () => {
    expect(lookKey({ ...base, lens: lens(B) })).not.toBe(lookKey(base));
    expect(lookKey({ ...base, lens: lens(A, B) })).not.toBe(lookKey({ ...base, lens: lens(B, A) }));
  });
  it('two deployments (another realm, another ledger, or the chain seeded again) never share one', () => {
    const keys = new Set([
      lookKey(base),
      lookKey({ ...base, deployment: { ...deployment, realmId: `0x${'12'.repeat(32)}` } }),
      lookKey({ ...base, deployment: { ...deployment, ledger: `0x${'23'.repeat(20)}` } }),
      lookKey({ ...base, deployment: { ...deployment, chainId: 1 } }),
      lookKey({ ...base, deployment: { ...deployment, genesisBlockHash: `0x${'44'.repeat(32)}` } }),
    ]);
    expect(keys.size).toBe(5);
  });
  it('another selection, place or motion is another read; the same of each is one', () => {
    expect(lookKey({ ...base, target: `0x${'34'.repeat(32)}` })).not.toBe(lookKey(base));
    expect(lookKey({ ...base, at: 'path:a' })).not.toBe(lookKey(base));
    expect(lookKey({ ...base, reduce: true })).not.toBe(lookKey(base));
    expect(lookKey({ ...base, lens: lens(A.toUpperCase().replace('0X', '0x')) })).toBe(
      lookKey(base),
    );
  });
});
