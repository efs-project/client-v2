import { BIOMAPPER_CHAINS } from '@efs/sdk/integrations/biomapper';
import { describe, expect, it } from 'vitest';
import { assertLocalOnlyChainId, localCountChainId, parsePortRange } from './count-chain.ts';
import { CHAIN_IDS } from './identity.ts';

describe('the local count chain id', () => {
  it('refuses every chain the SDK lists as a real network (a wallet would go there for real)', () => {
    const listed = Object.keys(BIOMAPPER_CHAINS).map(Number);
    expect(listed).toContain(5234);
    for (const id of listed) expect(() => assertLocalOnlyChainId(id)).toThrow(/real network/);
  });

  it('refuses ids outside the dev range checked against chainlist', () => {
    for (const id of [1, 31337, 11155111, CHAIN_IDS.first - 1, CHAIN_IDS.first + CHAIN_IDS.count])
      expect(() => assertLocalOnlyChainId(id)).toThrow(/outside the dev range/);
  });

  it('is the next dev id beside the files chain, wrapping, never the files chain', () => {
    const last = CHAIN_IDS.first + CHAIN_IDS.count - 1;
    expect(localCountChainId(CHAIN_IDS.first)).toBe(CHAIN_IDS.first + 1);
    expect(localCountChainId(last)).toBe(CHAIN_IDS.first);
    for (let id = CHAIN_IDS.first; id <= last; id++) {
      const count = localCountChainId(id);
      expect(count).not.toBe(id);
      expect(() => assertLocalOnlyChainId(count)).not.toThrow();
    }
    expect(() => localCountChainId(5234)).toThrow(/not a dev chain id/);
  });
});

describe("the count chain's port range (EFS_COUNT_CHAIN_PORTS)", () => {
  it('is unset, or LO-HI of ports from 1024 to 65535', () => {
    expect(parsePortRange(undefined)).toBeUndefined();
    expect(parsePortRange('')).toBeUndefined();
    expect(parsePortRange('7290-7299')).toEqual([7290, 7299]);
    expect(parsePortRange('7295-7295')).toEqual([7295, 7295]);
    for (const bad of ['7299-7290', '80-90', '7290', 'a-b', '7290-70000'])
      expect(() => parsePortRange(bad)).toThrow(/EFS_COUNT_CHAIN_PORTS must be LO-HI/);
  });
});
