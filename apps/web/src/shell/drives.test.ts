import { describe, expect, it } from 'vitest';
import {
  CONFIG_SCHEMA,
  type ConfigRead,
  DEFAULT_SETTINGS,
  effectiveNetwork,
  type NetworkDefinition,
  type OperatorConfig,
  type UserSettings,
} from '../platform/settings/model.ts';
import { type Drive, drivesOf, elsewhereLines, sameDrives } from './drives.ts';
import type { NetworkState } from './network-state.ts';

const definition = (id: string, chainId: number, shortName?: string): NetworkDefinition => ({
  id,
  label: `${id} label`,
  chainId,
  ...(shortName ? { shortName } : {}),
  core: '0xbfe0d63fe8bee7e225ed521756f9aa15f68e03c5',
  deployment: `deployments/${id}.json`,
  release: `deployments/${id}-release.json`,
  rpcs: [{ url: `https://${id}.example/`, enabled: true }],
  ipfsGateways: [],
  arweaveGateways: [],
  swarmGateways: [],
});

const config: OperatorConfig = {
  schema: CONFIG_SCHEMA,
  defaultNetwork: 'main',
  networks: [
    definition('main', 1),
    definition('sepolia', 11155111, 'sep'),
    definition('dev', 31337),
  ],
};
const read: ConfigRead = { status: 'OK', config, issues: [] };

const inView = (id: string, settings: UserSettings = DEFAULT_SETTINGS): NetworkState => {
  const def = config.networks.find((n) => n.id === id) as NetworkDefinition;
  const network = effectiveNetwork(config, settings, def);
  if (!network) throw new Error('no network');
  return { status: 'CONFIGURED', network, endpointLabel: 'x' };
};

describe('drivesOf', () => {
  it("lists the site's networks in its order, by label, each with its root's route", () => {
    const drives = drivesOf(read, DEFAULT_SETTINGS, inView('sepolia')).map((d) => d.drive);
    expect(drives).toEqual([
      { id: 'main', label: 'main label', route: '#/', inView: false },
      { id: 'sepolia', label: 'sepolia label', route: '#sep/', inView: true },
      { id: 'dev', label: 'dev label', route: '#31337/', inView: false },
    ]);
  });

  it("the person's default network is the head-less route", () => {
    const settings: UserSettings = {
      ...DEFAULT_SETTINGS,
      network: { ...DEFAULT_SETTINGS.network, selected: 'dev' },
    };
    const routes = drivesOf(read, settings, inView('main', settings)).map((d) => d.drive.route);
    expect(routes).toEqual(['#1/', '#sep/', '#/']);
  });

  it('carries each network with the endpoints in effect for it', () => {
    const settings: UserSettings = {
      ...DEFAULT_SETTINGS,
      network: {
        ...DEFAULT_SETTINGS.network,
        overrides: { dev: { rpcs: [{ url: 'http://127.0.0.1:8545/', enabled: true }] } },
      },
    };
    const dev = drivesOf(read, settings, inView('main', settings)).find(
      (d) => d.drive.id === 'dev',
    );
    expect(dev?.network.rpcs.map((r) => r.url)).toEqual(['http://127.0.0.1:8545/']);
  });

  it('none while the config is missing or invalid, and none in view off a known network', () => {
    expect(drivesOf({ status: 'ABSENT' }, DEFAULT_SETTINGS, { status: 'NONE' })).toEqual([]);
    expect(
      drivesOf(read, DEFAULT_SETTINGS, { status: 'UNKNOWN_REALM', named: 'x' }).some(
        (d) => d.drive.inView,
      ),
    ).toBe(false);
  });
});

describe('elsewhereLines (the saves banner\'s "N open on <chain>")', () => {
  const drives: Drive[] = [
    { id: 'main', label: 'Mainnet', route: '#/', inView: false },
    { id: 'sepolia', label: 'Sepolia', route: '#sep/', inView: true },
    { id: 'dev', label: 'Local', route: '#31337/', inView: false },
  ];

  it("one line per other drive with open saves, in the drives' order, linking to it", () => {
    expect(
      elsewhereLines(
        [
          { drive: 'dev', open: 2 },
          { drive: 'main', open: 1 },
        ],
        drives,
      ),
    ).toEqual([
      { id: 'main', label: 'Mainnet', route: '#/', open: 1 },
      { id: 'dev', label: 'Local', route: '#31337/', open: 2 },
    ]);
  });

  it('never a line for the drive in view (its banner lists its saves in full), none, or one gone', () => {
    expect(
      elsewhereLines(
        [
          { drive: 'sepolia', open: 3 },
          { drive: 'main', open: 0 },
          { drive: 'gone', open: 4 },
        ],
        drives,
      ),
    ).toEqual([]);
  });

  it('sameDrives compares field by field', () => {
    expect(
      sameDrives(
        drives,
        drives.map((d) => ({ ...d })),
      ),
    ).toBe(true);
    expect(
      sameDrives(
        drives,
        drives.map((d) => ({ ...d, inView: !d.inView })),
      ),
    ).toBe(false);
    expect(sameDrives(drives, drives.slice(1))).toBe(false);
  });
});
