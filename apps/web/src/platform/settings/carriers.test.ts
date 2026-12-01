import { describe, expect, it } from 'vitest';
import { CARRIERS, carrierOf, GATEWAY_LIST, gatewaysOf } from './carriers.ts';
import { PUBLIC_GATEWAYS } from './public-gateways.ts';

describe('carriers: IPFS, Arweave and Swarm handled alike', () => {
  it('a location scheme names its carrier; anything else names none', () => {
    expect(carrierOf('ipfs')).toBe('ipfs');
    expect(carrierOf('ar')).toBe('arweave');
    expect(carrierOf('bzz')).toBe('swarm');
    expect(carrierOf('https')).toBeUndefined();
    expect(carrierOf('data')).toBeUndefined();
  });

  it("each carrier has its network's gateway list and public gateways (https, never a default)", () => {
    const network = {
      ipfsGateways: [{ url: 'https://i.example/', enabled: true }],
      arweaveGateways: [],
      swarmGateways: [{ url: 'https://b.example/', enabled: true }],
    };
    expect(gatewaysOf(network, 'swarm').map((e) => e.url)).toEqual(['https://b.example/']);
    for (const c of CARRIERS) {
      expect(GATEWAY_LIST[c]).toMatch(/Gateways$/);
      expect(PUBLIC_GATEWAYS[c].length).toBeGreaterThan(0);
      for (const url of PUBLIC_GATEWAYS[c]) expect(new URL(url).protocol).toBe('https:');
    }
  });
});
