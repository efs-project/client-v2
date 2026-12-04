import { describe, expect, it } from 'vitest';
import { issuePlace } from './settings-issues.ts';

describe('issuePlace: where an import issue is, in the names Settings uses', () => {
  it('top-level parts by their setting', () => {
    expect(issuePlace([])).toEqual({ part: 'settings.issue.place.file' });
    expect(issuePlace(['appearance', 'mode'])).toEqual({ part: 'settings.appearance.mode' });
    expect(issuePlace(['network', 'selected'])).toEqual({ part: 'settings.network.select' });
    expect(issuePlace(['content', 'publisherLocations'])).toEqual({
      part: 'settings.content.publisherLocations',
    });
  });

  it("a network's lists, by network and entry (counted from 1)", () => {
    expect(issuePlace(['network', 'overrides', 'testnet', 'rpcs', 0])).toEqual({
      network: 'testnet',
      part: 'settings.issue.place.rpcs',
      entry: 1,
    });
    expect(issuePlace(['network', 'overrides', 'testnet', 'swarmGateways'])).toEqual({
      network: 'testnet',
      part: 'settings.network.swarm',
    });
    expect(issuePlace(['network', 'overrides', 'testnet'])).toEqual({
      network: 'testnet',
      part: 'settings.issue.place.networkAll',
    });
  });

  it('its Swarm upload node and postage batch', () => {
    expect(issuePlace(['network', 'overrides', 'a.b', 'swarmUpload', 'batch'])).toEqual({
      network: 'a.b',
      part: 'settings.issue.place.batch',
    });
    expect(issuePlace(['network', 'overrides', 'x', 'swarmUpload'])).toEqual({
      network: 'x',
      part: 'settings.swarmUpload.heading',
    });
  });

  it('a path this client has no name for is left to be shown as written', () => {
    expect(issuePlace(['delivery', 'stableOrigin'])).toEqual({});
    expect(issuePlace(['networks', 0, 'rpcs'])).toEqual({});
    expect(issuePlace(['network', 'overrides', 'x', 'rpcs', 0, 'url'])).toEqual({});
    expect(issuePlace(['network', 'overrides', 'x', 'other'])).toEqual({});
  });
});
