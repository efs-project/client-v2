// An endpoint list as read holds each address once (model.ts readEndpoints), and an edit by URL
// (endpoint-edit.ts) neither makes a repeat nor acts on one (Issue 226, Codex's hold on eeacdf4e).

import { describe, expect, it } from 'vitest';
import { CARRIERS, defaultGateways, GATEWAY_LIST } from './carriers.ts';
import { applyEndpointEdit, type EndpointEdit, withEndpointEdit } from './endpoint-edit.ts';
import {
  checkEndpoint,
  DEFAULT_SETTINGS,
  type Endpoint,
  MAX_ENDPOINTS,
  type NetworkDefinition,
  readConfig,
  readSettings,
  type SettingsIssue,
  type UserSettings,
} from './model.ts';
import { withGateway, withPublicGateways } from './public-gateways.ts';

/** A settings file with these entries as the testnet RPC list. */
const fileWith = (rpcs: readonly unknown[]) => ({
  schema: 'efs-settings/1',
  network: { overrides: { testnet: { rpcs } } },
});

function read(rpcs: readonly unknown[]): { list: readonly Endpoint[]; issues: SettingsIssue[] } {
  const r = readSettings(fileWith(rpcs));
  if (r.status !== 'OK') throw new Error(`read ${r.status}`);
  return { list: r.settings.network.overrides.testnet?.rpcs ?? [], issues: [...r.issues] };
}

const settingsWith = (rpcs: readonly unknown[]): UserSettings => {
  const r = readSettings(fileWith(rpcs));
  if (r.status !== 'OK') throw new Error(`read ${r.status}`);
  return r.settings;
};

const AT = ['network', 'overrides', 'testnet', 'rpcs'];

describe('an endpoint list as read holds each address once', () => {
  it("Codex's case: https://EXAMPLE.org off, https://example.org/ on, the second turned off: off", () => {
    const s = settingsWith([
      { url: 'https://EXAMPLE.org', enabled: false },
      { url: 'https://example.org/', enabled: true },
    ]);
    expect(s.network.overrides.testnet?.rpcs).toEqual([
      { url: 'https://example.org/', enabled: false },
    ]);
    const after = withEndpointEdit(s, 'testnet', 'rpcs', [], {
      kind: 'enable',
      url: 'https://example.org/',
      enabled: false,
    });
    expect(after.network.overrides.testnet?.rpcs).toEqual([
      { url: 'https://example.org/', enabled: false },
    ]);
  });

  it('off wins in either order, and the endpoint stays at the first copy’s place', () => {
    for (const [first, second] of [
      [true, false],
      [false, true],
    ] as const) {
      const { list, issues } = read([
        { url: 'https://a.example/', enabled: first },
        { url: 'https://node.example/', enabled: true },
        { url: 'HTTPS://A.EXAMPLE:443', enabled: second },
      ]);
      expect(list).toEqual([
        { url: 'https://a.example/', enabled: false },
        { url: 'https://node.example/', enabled: true },
      ]);
      expect(issues).toEqual([{ at: [...AT, 2], kind: 'duplicate', first: 0 }]);
    }
  });

  it('on only when every copy is on; the label is the first one any copy has', () => {
    expect(
      read([
        { url: 'https://a.example/' },
        { url: 'https://a.example', label: 'Second' },
        { url: ' https://a.example/ ', label: 'Third' },
      ]).list,
    ).toEqual([{ url: 'https://a.example/', enabled: true, label: 'Second' }]);
    expect(
      read([
        { url: 'https://a.example/', label: 'First' },
        { url: 'https://a.example/', label: 'Second', enabled: false },
      ]).list,
    ).toEqual([{ url: 'https://a.example/', enabled: false, label: 'First' }]);
  });

  it('Remove on the second row removes the address: no copy is left on', () => {
    const s = settingsWith([
      { url: 'https://a.example/', enabled: false },
      { url: 'https://node.example/' },
      { url: 'https://A.example/', enabled: true },
    ]);
    const after = withEndpointEdit(s, 'testnet', 'rpcs', [], {
      kind: 'remove',
      url: 'https://a.example/',
    });
    expect(after.network.overrides.testnet?.rpcs).toEqual([
      { url: 'https://node.example/', enabled: true },
    ]);
  });

  it("the operator's lists too: config RPCs, gateways and a count network's RPCs", () => {
    const r = readConfig({
      schema: 'efs-config/1',
      networks: [
        {
          id: 'testnet',
          label: 'Testnet',
          chainId: 11155111,
          core: '0xbfe0d63fe8bee7e225ed521756f9aa15f68e03c5',
          deployment: 'deployments/testnet.json',
          release: 'deployments/testnet-release.json',
          rpcs: [
            { url: 'https://rpc.example.net', label: 'Example RPC' },
            { url: 'https://RPC.example.net/', enabled: false },
          ],
          ipfsGateways: [{ url: 'https://ipfs.example.net/' }, { url: 'https://ipfs.example.net' }],
          arweaveGateways: [],
          swarmGateways: [],
        },
      ],
      countNetworks: [
        {
          id: 'count',
          label: 'Count',
          chainId: 5234,
          rpcs: [{ url: 'https://count.example/' }, { url: 'https://count.example:443/' }],
        },
      ],
    });
    expect(r.status).toBe('OK');
    if (r.status !== 'OK') return;
    const [net] = r.config.networks;
    expect(net?.rpcs).toEqual([
      { url: 'https://rpc.example.net/', enabled: false, label: 'Example RPC' },
    ]);
    expect(net?.ipfsGateways).toEqual([{ url: 'https://ipfs.example.net/', enabled: true }]);
    expect(r.config.countNetworks?.[0]?.rpcs).toEqual([
      { url: 'https://count.example/', enabled: true },
    ]);
    expect(r.issues).toEqual(
      expect.arrayContaining([
        { at: ['networks', 0, 'rpcs', 1], kind: 'duplicate', first: 0 },
        { at: ['networks', 0, 'ipfsGateways', 1], kind: 'duplicate', first: 0 },
        { at: ['countNetworks', 0, 'rpcs', 1], kind: 'duplicate', first: 0 },
      ]),
    );
  });

  it('an imported file says each copy it merges, where it is', () => {
    const r = readSettings({
      schema: 'efs-settings/1',
      network: {
        overrides: {
          testnet: {
            rpcs: [{ url: 'https://a.example/' }, { url: 'https://a.example' }],
            swarmGateways: [
              { url: 'https://bzz.example/' },
              { url: 'https://other.example/' },
              { url: 'https://BZZ.example/' },
            ],
          },
        },
      },
    });
    expect(r.status).toBe('OK');
    if (r.status !== 'OK') return;
    expect(r.issues).toEqual([
      { at: [...AT, 1], kind: 'duplicate', first: 0 },
      { at: ['network', 'overrides', 'testnet', 'swarmGateways', 2], kind: 'duplicate', first: 0 },
    ]);
  });
});

describe('an edit by URL never acts on a repeated address', () => {
  // Never from a read list (above); a list made some other way still can't be misread.
  const twice: readonly Endpoint[] = [
    { url: 'https://a.example/', enabled: false },
    { url: 'https://b.example/', enabled: true },
    { url: 'https://a.example/', enabled: true },
  ];
  it('enable, move and remove change nothing', () => {
    for (const edit of [
      { kind: 'enable', url: 'https://a.example/', enabled: false },
      { kind: 'enable', url: 'https://a.example/', enabled: true },
      { kind: 'move', url: 'https://a.example/', delta: 1 },
      { kind: 'move', url: 'https://a.example/', delta: -1 },
      { kind: 'remove', url: 'https://a.example/' },
    ] as const) {
      expect(applyEndpointEdit(twice, edit)).toBe(twice);
    }
    // Another address in the same list is still edited.
    expect(
      applyEndpointEdit(twice, { kind: 'enable', url: 'https://b.example/', enabled: false }),
    ).toEqual([twice[0], { url: 'https://b.example/', enabled: false }, twice[2]]);
  });
});

/** A small deterministic generator (mulberry32), so a failure names its seed. */
function random(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Spellings that checkEndpoint writes as one address, and some that it writes as another. */
const SPELLINGS: readonly (readonly string[])[] = [
  [
    'https://a.example/',
    'https://a.example',
    'HTTPS://A.EXAMPLE',
    'https://a.example:443/',
    ' https://A.example/ ',
  ],
  ['https://b.example/rpc', 'https://B.example/rpc', 'https://b.example:443/rpc'],
  ['http://127.0.0.1:8545/', 'http://127.0.0.1:8545', 'HTTP://127.0.0.1:8545/'],
  ['wss://c.example/ws', 'WSS://C.EXAMPLE/ws', 'wss://c.example:443/ws'],
  ['https://d.example/'],
];

describe('generated lists: no repeat after a read, none after any edit', () => {
  it('600 lists, each with 12 edits', () => {
    for (let seed = 1; seed <= 600; seed++) {
      const next = random(seed);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
      const raw = Array.from({ length: 1 + Math.floor(next() * (MAX_ENDPOINTS + 2)) }, () => {
        const group = Math.floor(next() * SPELLINGS.length);
        return {
          group,
          entry: {
            url: pick(SPELLINGS[group] as readonly string[]),
            ...(next() < 0.5 ? { enabled: next() < 0.5 } : {}),
            ...(next() < 0.3 ? { label: `L${Math.floor(next() * 9)}` } : {}),
          },
        };
      });
      const s = settingsWith(raw.map((r) => r.entry));
      const list = s.network.overrides.testnet?.rpcs ?? [];
      const urls = list.map((e) => e.url);
      expect(new Set(urls).size, `seed ${seed}`).toBe(urls.length);
      // Each address is on only if every copy read (within the limit) was on.
      const kept = raw.slice(0, MAX_ENDPOINTS);
      for (const e of list) {
        const group = SPELLINGS.findIndex((g) => g.some((u) => new URL(u.trim()).href === e.url));
        const copies = kept.filter((r) => r.group === group);
        expect(e.enabled, `seed ${seed} ${e.url}`).toBe(
          copies.every((c) => c.entry.enabled !== false),
        );
      }

      let now = s;
      for (let step = 0; step < 12; step++) {
        const shown = now.network.overrides.testnet?.rpcs ?? [];
        const target = shown.length > 0 && next() < 0.8 ? pick(shown).url : pick(urlsOf(next));
        const roll = next();
        const edit: EndpointEdit =
          roll < 0.3
            ? { kind: 'enable', url: target, enabled: next() < 0.5 }
            : roll < 0.5
              ? { kind: 'move', url: target, delta: next() < 0.5 ? -1 : 1 }
              : roll < 0.65
                ? { kind: 'remove', url: target }
                : roll < 0.95
                  ? {
                      kind: 'add',
                      endpoint: { url: new URL(pick(urlsOf(next)).trim()).href, enabled: true },
                    }
                  : { kind: 'reset' };
        now = withEndpointEdit(now, 'testnet', 'rpcs', [], edit);
        const after = (now.network.overrides.testnet?.rpcs ?? []).map((e) => e.url);
        expect(new Set(after).size, `seed ${seed} step ${step}`).toBe(after.length);
        expect(after.length).toBeLessThanOrEqual(MAX_ENDPOINTS);
      }
    }
  });
});

const urlsOf = (next: () => number): readonly string[] =>
  SPELLINGS[Math.floor(next() * SPELLINGS.length)] as readonly string[];

describe('lists made in memory, never read', () => {
  it('the default gateways are each one address, written as a read writes it', () => {
    for (const carrier of CARRIERS) {
      const urls = defaultGateways(carrier).map((g) => g.url);
      expect(new Set(urls).size).toBe(urls.length);
      for (const url of urls) expect(checkEndpoint(url, 'gateway')).toMatchObject({ url });
    }
  });

  it("the files app's gateway adds never repeat an address", () => {
    const network = { id: 'testnet' } as NetworkDefinition;
    for (const carrier of CARRIERS) {
      const start: readonly Endpoint[] = [
        { url: defaultGateways(carrier)[0]?.url ?? 'https://x.example/', enabled: false },
        { url: 'https://own.example/', enabled: true },
      ];
      const lists = [
        withPublicGateways(DEFAULT_SETTINGS, network, start, carrier),
        withGateway(DEFAULT_SETTINGS, network, start, carrier, 'https://own.example/path'),
        withGateway(DEFAULT_SETTINGS, network, start, carrier, 'https://new.example/x'),
      ].map((s) => s.network.overrides.testnet?.[GATEWAY_LIST[carrier]]?.map((e) => e.url) ?? []);
      for (const urls of lists) expect(new Set(urls).size).toBe(urls.length);
    }
  });
});
