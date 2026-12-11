import { describe, expect, it } from 'vitest';
import {
  accountNames,
  accountNamesOf,
  BUILT_IN_NAMES,
  BUILT_IN_NAMES_SCOPE,
  efsName,
  ensName,
} from './account-names.ts';
import {
  devAccountsOf,
  type EffectiveNetwork,
  type NetworkDefinition,
  readConfig,
} from './settings/model.ts';

const SATOSHI = '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266';
const HAL = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
const CARNLEY = '0x8626f6940e2eb28930efb4cef49b2d1f2c9c1199';
const STRANGER = `0x${'ab'.repeat(20)}`;

/** A network as the app has it in view: its config's definition and the RPCs in effect. */
function network(rpcs: readonly string[], devAccounts?: unknown): EffectiveNetwork {
  const read = readConfig({
    schema: 'efs-config/1',
    networks: [
      {
        id: 'n',
        label: 'A network',
        chainId: 3133779,
        core: `0x${'aa'.repeat(20)}`,
        deployment: 'deployments/n.json',
        release: 'deployments/n-release.json',
        rpcs: rpcs.map((url) => ({ url })),
        ...(devAccounts === undefined ? {} : { devAccounts }),
      },
    ],
  });
  if (read.status !== 'OK') throw new Error('config');
  return {
    definition: read.config.networks[0] as NetworkDefinition,
    rpcs: rpcs.map((url) => ({ url, enabled: true })),
    ipfsGateways: [],
    arweaveGateways: [],
    swarmGateways: [],
    customized: { rpcs: false, gateways: false },
  } as unknown as EffectiveNetwork;
}

describe('the one name lookup: ENS, then EFS name, then the built-in list, then the address', () => {
  it("names v1's twenty from the built-in list, on any network (James 2026-12-11)", () => {
    expect(BUILT_IN_NAMES).toHaveLength(20);
    expect(BUILT_IN_NAMES_SCOPE).toBe('any');
    const hosted = accountNamesOf(network(['https://rpc.example.net/']));
    expect(hosted.of(SATOSHI)).toEqual({ tier: 'list', name: 'Satoshi Nakamoto' });
    expect(hosted.of(CARNLEY.toUpperCase().replace('0X', '0x'))).toEqual({
      tier: 'list',
      name: 'James Carnley',
    });
    expect(accountNamesOf(undefined).of(HAL)).toEqual({ tier: 'list', name: 'Hal Finney' });
    // Every address in the list is lowercase and listed once.
    const addresses = BUILT_IN_NAMES.map((p) => p.address);
    expect(new Set(addresses).size).toBe(20);
    for (const a of addresses) expect(a).toMatch(/^0x[0-9a-f]{40}$/);
  });

  it('anyone else is at the address tier: no name (the caller shows the short address)', () => {
    expect(accountNamesOf(network(['https://rpc.example.net/'])).of(STRANGER)).toEqual({
      tier: 'address',
    });
  });

  it('ENS and EFS names are not wired yet: their tiers answer nothing', () => {
    expect(ensName(SATOSHI)).toBeUndefined();
    expect(efsName(SATOSHI)).toBeUndefined();
  });

  it("a local test chain's config may relabel its own dev accounts (the arcade's fictional editors)", () => {
    const local = network(
      ['http://127.0.0.1:8588/'],
      [
        { name: 'Editor A', address: HAL },
        { name: 'Lab account', address: STRANGER },
      ],
    );
    const names = accountNamesOf(local);
    expect(names.of(HAL)).toEqual({ tier: 'list', name: 'Editor A' });
    expect(names.of(STRANGER)).toEqual({ tier: 'list', name: 'Lab account' });
    expect(names.of(SATOSHI)).toEqual({ tier: 'list', name: 'Satoshi Nakamoto' });
  });

  it('a hosted config can never relabel anyone: only a local chain carries labels', () => {
    // readConfig already drops devAccounts there; the lookup ignores labels off a local chain too.
    const names = accountNames({
      onLocalChain: false,
      local: new Map([[SATOSHI, 'Not Satoshi']]),
    });
    expect(names.of(SATOSHI)).toEqual({ tier: 'list', name: 'Satoshi Nakamoto' });
  });
});

describe('naming is not signing: the dev wallet stays on a local test chain', () => {
  const ACCOUNTS = [{ name: 'Satoshi Nakamoto', address: SATOSHI }];

  it('no hosted config can make it appear, whatever its RPCs look like', () => {
    for (const rpcs of [
      ['https://rpc.example.net/'],
      ['http://127.0.0.1:8588/', 'https://rpc.example.net/'],
      ['https://127.0.0.1.example.net/'],
      ['https://localhost.example.net/'],
      ['http://192.168.1.10:8545/'],
      ['http://10.0.0.2:8545/'],
      ['wss://rpc.example.net/'],
    ]) {
      const read = readConfig({
        schema: 'efs-config/1',
        networks: [
          {
            id: 'n',
            label: 'A network',
            chainId: 3133779,
            core: `0x${'aa'.repeat(20)}`,
            deployment: 'deployments/n.json',
            release: 'deployments/n-release.json',
            rpcs: rpcs.map((url) => ({ url })),
            devAccounts: ACCOUNTS,
          },
        ],
      });
      const definition = read.status === 'OK' ? read.config.networks[0] : undefined;
      expect(definition?.devAccounts, rpcs.join(' ')).toBeUndefined();
    }
  });

  it('a local config loses it the moment a remote RPC is in use, though the names stay', () => {
    const local = network(['http://127.0.0.1:8588/'], ACCOUNTS);
    expect(devAccountsOf(local)?.accounts).toEqual(ACCOUNTS);
    const mixed = {
      ...local,
      rpcs: [...local.rpcs, { url: 'https://rpc.example.net/', enabled: true }],
    } as EffectiveNetwork;
    expect(devAccountsOf(mixed)).toBeUndefined();
    // The names are the built-in list's, everywhere: naming never brings the wallet back.
    expect(accountNamesOf(mixed).of(SATOSHI)).toEqual({ tier: 'list', name: 'Satoshi Nakamoto' });
  });
});
