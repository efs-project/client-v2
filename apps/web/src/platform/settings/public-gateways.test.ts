import { describe, expect, it } from 'vitest';
import type { NetworkDefinition, UserSettings } from './model.ts';
import {
  hasGateway,
  publicGatewayNames,
  withGateway,
  withPublicGateways,
} from './public-gateways.ts';

const network = { id: 'testnet' } as NetworkDefinition;
const settings = {
  network: { overrides: { other: { rpcs: [] } } },
} as unknown as UserSettings;

describe("the default gateways: offered back, then saved into the network's own list", () => {
  it('adds them after the gateways in effect, each on; other networks are untouched', () => {
    const next = withPublicGateways(
      settings,
      network,
      [{ url: 'https://mine.example/', enabled: false }],
      'arweave',
    );
    expect(next.network.overrides.testnet?.arweaveGateways).toEqual([
      { url: 'https://mine.example/', enabled: false },
      { url: 'https://arweave.net/', label: 'arweave.net', enabled: true },
      { url: 'https://ardrive.net/', label: 'ArDrive', enabled: true },
    ]);
    expect(next.network.overrides.other).toEqual({ rpcs: [] });
  });

  it("Swarm's defaults are offered back the same way, into the network's Swarm list", () => {
    const next = withPublicGateways(settings, network, [], 'swarm');
    expect(next.network.overrides.testnet?.swarmGateways).toEqual([
      { url: 'https://api.gateway.ethswarm.org/', label: 'Swarm Foundation', enabled: true },
      { url: 'https://bzz.limo/', label: 'bzz.limo', enabled: true },
    ]);
    expect(publicGatewayNames('swarm')).toEqual(['Swarm Foundation', 'bzz.limo']);
  });

  it('adds one gateway the person chose, by its origin, on; one already there is turned on', () => {
    const added = withGateway(settings, network, [], 'swarm', 'http://127.0.0.1:1633/bzz');
    expect(added.network.overrides.testnet?.swarmGateways).toEqual([
      { url: 'http://127.0.0.1:1633/', enabled: true },
    ]);
    const again = withGateway(
      settings,
      network,
      [{ url: 'http://127.0.0.1:1633/', label: 'my Bee', enabled: false }],
      'swarm',
      'http://127.0.0.1:1633',
    );
    expect(again.network.overrides.testnet?.swarmGateways).toEqual([
      { url: 'http://127.0.0.1:1633/', label: 'my Bee', enabled: true },
    ]);
  });

  it('one already listed is turned on, not added twice', () => {
    const next = withPublicGateways(
      settings,
      network,
      [{ url: 'https://ipfs.filebase.io', label: 'mine', enabled: false }],
      'ipfs',
    );
    expect(next.network.overrides.testnet?.ipfsGateways).toEqual([
      { url: 'https://ipfs.filebase.io', label: 'mine', enabled: true },
      { url: 'https://gateway.pinata.cloud/', label: 'Pinata', enabled: true },
    ]);
  });

  it('names them by operator for the offer, and says whether a list has one on', () => {
    expect(publicGatewayNames('ipfs')).toEqual(['Filebase', 'Pinata']);
    expect(hasGateway([{ url: 'https://a.example/', enabled: false }])).toBe(false);
    expect(hasGateway([{ url: 'https://a.example/', enabled: true }])).toBe(true);
  });
});
