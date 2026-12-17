import { describe, expect, it } from 'vitest';
import {
  batchOf,
  checkEndpoint,
  countDevTestPollOf,
  DEFAULT_SETTINGS,
  devAccountsOf,
  devTestPollOf,
  effectiveCountNetworks,
  effectiveNetwork,
  endpointLabel,
  headOf,
  isTrialUpload,
  localCountChains,
  MAX_ENDPOINTS,
  MAX_LENS_LIST,
  MAX_PLAIN_VIEWS,
  maintainerOf,
  type NetworkDefinition,
  networkByHead,
  type OperatorConfig,
  onLocalChain,
  pathText,
  readConfig,
  readLayout,
  readMyLens,
  readSettings,
  realmOf,
  swarmNodeOf,
  versionsPageOf,
  walletChainOf,
  withMyLens,
} from './model.ts';

const config: OperatorConfig = {
  schema: 'efs-config/1',
  defaultNetwork: 'local',
  networks: [
    {
      id: 'local',
      label: 'Local chain',
      chainId: 31337,
      core: '0xbfe0d63fe8bee7e225ed521756f9aa15f68e03c5',
      deployment: './deployments/local.json',
      release: './deployments/release.json',
      rpcs: [{ url: 'http://127.0.0.1:8545/', enabled: true }],
      ipfsGateways: [],
      arweaveGateways: [],
      swarmGateways: [],
    },
    {
      id: 'other',
      label: 'Other',
      chainId: 11155111,
      core: '0x00000000000000000000000000000000000000aa',
      deployment: 'd.json',
      release: 'r.json',
      rpcs: [{ url: 'https://rpc.example/', enabled: true }],
      ipfsGateways: [],
      arweaveGateways: [],
      swarmGateways: [],
    },
  ],
};

describe('checkEndpoint', () => {
  it('accepts https/wss anywhere and http/ws only on loopback', () => {
    expect(checkEndpoint('https://rpc.example/v2/KEY', 'rpc').status).toBe('VALID');
    expect(checkEndpoint('wss://rpc.example', 'rpc').status).toBe('VALID');
    expect(checkEndpoint('http://127.0.0.1:8545', 'rpc').status).toBe('VALID');
    expect(checkEndpoint('http://node.localhost:8545', 'rpc').status).toBe('VALID');
    // CSP can't allow IPv6 literals, so they are refused rather than silently blocked later.
    expect(checkEndpoint('http://[::1]:8545', 'rpc').status).toBe('INVALID');
    expect(checkEndpoint('http://rpc.example', 'rpc')).toEqual({
      status: 'INVALID',
      rule: 'insecure-remote',
    });
    expect(checkEndpoint('wss://gw.example', 'gateway')).toEqual({
      status: 'INVALID',
      rule: 'scheme',
    });
  });

  it('refuses credentials, non-URLs, other schemes and oversize input', () => {
    expect(checkEndpoint('https://user:pass@rpc.example', 'rpc')).toEqual({
      status: 'INVALID',
      rule: 'credentials',
    });
    expect(checkEndpoint('not a url', 'rpc')).toEqual({ status: 'INVALID', rule: 'url' });
    expect(checkEndpoint('javascript:alert(1)', 'rpc')).toEqual({
      status: 'INVALID',
      rule: 'scheme',
    });
    expect(checkEndpoint(`https://x.example/${'a'.repeat(3000)}`, 'rpc').status).toBe('INVALID');
  });
});

describe('endpointLabel', () => {
  it('never exposes the full URL: label or origin only', () => {
    expect(endpointLabel({ url: 'https://rpc.example/v2/SECRET', enabled: true })).toBe(
      'https://rpc.example',
    );
    expect(
      endpointLabel({ url: 'https://rpc.example/v2/SECRET', label: 'Mine', enabled: true }),
    ).toBe('Mine');
  });
});

describe('readSettings', () => {
  it('returns defaults when nothing is stored', () => {
    expect(readSettings(undefined)).toEqual({
      status: 'OK',
      settings: DEFAULT_SETTINGS,
      issues: [],
    });
  });

  it('preserves unknown fields and drops invalid endpoints with an issue', () => {
    const read = readSettings({
      schema: 'efs-settings/1',
      revision: 3,
      futureFeature: { keep: true },
      appearance: { mode: 'dark', theme: 'paper', density: 'compact' },
      network: {
        selected: 'local',
        overrides: {
          local: { rpcs: [{ url: 'http://evil.example' }, { url: 'https://ok.example' }] },
        },
      },
    });
    expect(read.status).toBe('OK');
    if (read.status !== 'OK') return;
    expect(read.settings.futureFeature).toEqual({ keep: true });
    expect(read.settings.appearance).toMatchObject({
      mode: 'dark',
      theme: 'paper',
      density: 'compact',
    });
    expect(read.settings.network.overrides.local?.rpcs).toEqual([
      { url: 'https://ok.example/', enabled: true },
    ]);
    expect(read.issues).toHaveLength(1);
  });

  it('marks settings from a newer client read-only instead of rewriting them', () => {
    expect(readSettings({ schema: 'efs-settings/2', revision: 9 }).status).toBe('NEWER');
    expect(readSettings({ schema: 'something-else' }).status).toBe('INVALID');
  });
});

describe('readConfig', () => {
  it('skips malformed and duplicate networks and ignores an unknown default', () => {
    const read = readConfig({
      schema: 'efs-config/1',
      defaultNetwork: 'missing',
      networks: [config.networks[0], config.networks[0], { id: 'BAD ID' }],
    });
    expect(read.status).toBe('OK');
    if (read.status !== 'OK') return;
    expect(read.config.networks.map((n) => n.id)).toEqual(['local']);
    expect(read.config.defaultNetwork).toBeUndefined();
    expect(read.issues).toHaveLength(2);
  });

  it('reads delivery: a stable origin (an origin exactly) and an isolated copy (https)', () => {
    const ok = readConfig({
      schema: 'efs-config/1',
      networks: [],
      delivery: { stableOrigin: 'https://efs.example', isolatedCopy: 'https://efs.example/app/' },
    });
    expect(ok.status === 'OK' && ok.config.delivery).toEqual({
      stableOrigin: 'https://efs.example',
      isolatedCopy: 'https://efs.example/app/',
    });
    const bad = readConfig({
      schema: 'efs-config/1',
      networks: [],
      delivery: { stableOrigin: 'https://efs.example/app/', isolatedCopy: 'http://efs.example/' },
    });
    expect(bad.status === 'OK' && bad.config.delivery).toBeUndefined();
    expect(bad.status === 'OK' && bad.issues).toHaveLength(2);
    const local = readConfig({
      schema: 'efs-config/1',
      networks: [],
      delivery: { stableOrigin: 'http://127.0.0.1:5173' },
    });
    expect(local.status === 'OK' && local.config.delivery).toEqual({
      stableOrigin: 'http://127.0.0.1:5173',
    });
  });

  it('reads delivery.videoFrame: only a player it knows by name, else an issue and none', () => {
    const ok = readConfig({
      schema: 'efs-config/1',
      networks: [],
      delivery: { videoFrame: 'youtube-nocookie' },
    });
    expect(ok.status === 'OK' && ok.config.delivery).toEqual({ videoFrame: 'youtube-nocookie' });
    expect(ok.status === 'OK' && ok.issues).toEqual([]);
    for (const bad of [
      'youtube',
      'https://www.youtube-nocookie.com',
      'YOUTUBE-NOCOOKIE',
      'toString',
      true,
      42,
    ]) {
      const read = readConfig({
        schema: 'efs-config/1',
        networks: [],
        delivery: { videoFrame: bad },
      });
      expect(read.status === 'OK' && read.config.delivery, String(bad)).toBeUndefined();
      expect(read.status === 'OK' && read.issues, String(bad)).toEqual([
        { at: ['delivery', 'videoFrame'], kind: 'invalidValue' },
      ]);
    }
  });

  it('reads home: a realm link on a configured network, else an issue and no home', () => {
    for (const home of [
      '#/~efs/o/0xabc',
      '#/',
      '#31337/~efs/o/0xabc',
      '#11155111/notes/',
      '#/humanode/',
      // The retired old forms are plain paths now.
      '#/r/elsewhere/~efs/o/0xabc',
      '#/files',
    ]) {
      const ok = readConfig({ ...config, home });
      expect(ok.status === 'OK' && ok.config.home, home).toBe(home);
      expect(ok.status === 'OK' && ok.issues, home).toEqual([]);
    }
    for (const bad of [
      '#1/~efs/o/0xabc',
      '#sep/~efs/o/0xabc',
      '#/~efs/app/files/',
      'r/local/~efs/o/0xabc',
      '#/r/local/~efs/o/0x abc',
      `#/r/local/${'a'.repeat(8192)}`,
      42,
    ]) {
      const read = readConfig({ ...config, home: bad });
      expect(read.status === 'OK' && read.config.home, String(bad)).toBeUndefined();
      expect(read.status === 'OK' && read.issues, String(bad)).toEqual([
        { at: ['home'], kind: 'invalidValue' },
      ]);
    }
  });

  it('rejects documents that are not efs-config/1', () => {
    expect(readConfig({ networks: [] }).status).toBe('INVALID');
  });

  it('requires each network to name its ledger (core), stored lowercase', () => {
    const { core: _omitted, ...noCore } = config.networks[0] as NetworkDefinition;
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [noCore, { ...config.networks[1], core: `0x${'AB'.repeat(20)}` }],
    });
    if (read.status !== 'OK') throw new Error('expected OK');
    expect(read.config.networks.map((n) => n.id)).toEqual(['other']);
    expect(read.config.networks[0]?.core).toBe(`0x${'ab'.repeat(20)}`);
    expect(read.issues).toHaveLength(1);
  });
});

describe('readSettings content', () => {
  it('fetching from publisher addresses is off unless explicitly true', () => {
    for (const value of [undefined, 'yes', 1, false]) {
      const read = readSettings({
        schema: 'efs-settings/1',
        content: { publisherLocations: value },
      });
      expect(read.status === 'OK' && read.settings.content.publisherLocations).toBe(false);
    }
    const on = readSettings({ schema: 'efs-settings/1', content: { publisherLocations: true } });
    expect(on.status === 'OK' && on.settings.content.publisherLocations).toBe(true);
  });
  it('pictures in listings are on (10 MB each) unless the record says otherwise; any positive size', () => {
    const plain = readSettings({ schema: 'efs-settings/1' });
    expect(plain.status === 'OK' && plain.settings.content).toMatchObject({
      listingPictures: true,
      listingPictureMaxMB: 10,
      listingSvgMaxKB: 64,
      listingPictureMaxMegapixels: 24,
    });
    const off = readSettings({
      schema: 'efs-settings/1',
      content: { listingPictures: false, listingPictureMaxMB: 50 },
    });
    expect(off.status === 'OK' && off.settings.content).toMatchObject({
      listingPictures: false,
      listingPictureMaxMB: 50,
    });
    for (const bad of [0, -1, 'big', Number.NaN]) {
      const read = readSettings({
        schema: 'efs-settings/1',
        content: { listingPictures: 'no', listingPictureMaxMB: bad },
      });
      expect(read.status === 'OK' && read.settings.content.listingPictureMaxMB).toBe(10);
      expect(read.status === 'OK' && read.settings.content.listingPictures).toBe(true);
      expect(read.status === 'OK' ? read.issues.map((i) => i.at.join('.')) : []).toEqual(
        expect.arrayContaining(['content.listingPictures', 'content.listingPictureMaxMB']),
      );
    }
  });
  it('tile reads at once: 2 unless the record says otherwise; any whole number from 1', () => {
    const plain = readSettings({ schema: 'efs-settings/1' });
    expect(plain.status === 'OK' && plain.settings.content.listingPictureReadsAtOnce).toBe(2);
    const six = readSettings({
      schema: 'efs-settings/1',
      content: { listingPictureReadsAtOnce: 6 },
    });
    expect(six.status === 'OK' && six.settings.content.listingPictureReadsAtOnce).toBe(6);
    for (const bad of [0, -1, 1.5, 'many', Number.NaN]) {
      const read = readSettings({
        schema: 'efs-settings/1',
        content: { listingPictureReadsAtOnce: bad },
      });
      expect(read.status === 'OK' && read.settings.content.listingPictureReadsAtOnce).toBe(2);
      expect(read.status === 'OK' ? read.issues.map((i) => i.at.join('.')) : []).toContain(
        'content.listingPictureReadsAtOnce',
      );
    }
  });
});

describe('readSettings views', () => {
  it('the Folder view is a list with details closed unless the record says otherwise', () => {
    for (const raw of [undefined, { schema: 'efs-settings/1' }]) {
      const read = readSettings(raw);
      expect(read.status === 'OK' && read.settings.views.folder).toEqual({
        layout: 'list',
        details: false,
        showHidden: false,
        showSystem: false,
      });
      expect(read.status === 'OK' && read.issues).toEqual([]);
    }
    const icons = readSettings({
      schema: 'efs-settings/1',
      views: { folder: { layout: 'icons', details: true } },
    });
    expect(icons.status === 'OK' && icons.settings.views.folder).toEqual({
      layout: 'icons',
      details: true,
      showHidden: false,
      showSystem: false,
    });
  });

  it('shows hidden and system items only when the record says so, on this device', () => {
    const on = readSettings({
      schema: 'efs-settings/1',
      views: { folder: { showHidden: true, showSystem: true } },
    });
    expect(on.status === 'OK' && on.settings.views.folder).toMatchObject({
      showHidden: true,
      showSystem: true,
    });
    const wrong = readSettings({
      schema: 'efs-settings/1',
      views: { folder: { showHidden: 'yes', showSystem: 1 } },
    });
    expect(wrong.status === 'OK' && wrong.settings.views.folder).toMatchObject({
      showHidden: false,
      showSystem: false,
    });
    expect(wrong.status === 'OK' && wrong.issues).toEqual([
      { at: ['views', 'folder', 'showHidden'], kind: 'invalidValue' },
      { at: ['views', 'folder', 'showSystem'], kind: 'invalidValue' },
    ]);
  });

  it('a value this client does not know is its default, and said', () => {
    const wrong = readSettings({
      schema: 'efs-settings/1',
      views: { folder: { layout: 'mosaic', details: 'yes' } },
    });
    expect(wrong.status === 'OK' && wrong.settings.views.folder).toMatchObject({
      layout: 'list',
      details: false,
    });
    expect(wrong.status === 'OK' && wrong.issues).toEqual([
      { at: ['views', 'folder', 'layout'], kind: 'invalidValue' },
      { at: ['views', 'folder', 'details'], kind: 'invalidValue' },
    ]);
    const malformed = readSettings({ schema: 'efs-settings/1', views: { folder: 'icons' } });
    expect(malformed.status === 'OK' && malformed.issues).toEqual([
      { at: ['views', 'folder'], kind: 'malformed' },
    ]);
  });

  it('keeps what a newer client wrote, in the options and beside them', () => {
    const read = readSettings({
      schema: 'efs-settings/1',
      views: { folder: { layout: 'icons', panes: ['entries'] }, media: { size: 'l' } },
    });
    expect(read.status === 'OK' && read.settings.views).toEqual({
      folder: {
        layout: 'icons',
        details: false,
        showHidden: false,
        showSystem: false,
        panes: ['entries'],
      },
      media: { size: 'l' },
    });
  });
});

describe('readSettings saving', () => {
  it('bundling steps into one approval is on unless explicitly false; a wrong type is said', () => {
    for (const value of [undefined, true, 'no', 0]) {
      const read = readSettings({ schema: 'efs-settings/1', saving: { bundle: value } });
      expect(read.status === 'OK' && read.settings.saving.bundle).toBe(true);
    }
    expect(readSettings(undefined)).toMatchObject({ settings: { saving: { bundle: true } } });
    const off = readSettings({ schema: 'efs-settings/1', saving: { bundle: false } });
    expect(off.status === 'OK' && off.settings.saving.bundle).toBe(false);
    const wrong = readSettings({ schema: 'efs-settings/1', saving: { bundle: 'no' } });
    expect(wrong.status === 'OK' && wrong.issues).toEqual([
      { at: ['saving', 'bundle'], kind: 'invalidValue' },
    ]);
    // An older record with no saving section: on, and nothing to say.
    const older = readSettings({ schema: 'efs-settings/1' });
    expect(older.status === 'OK' && older.issues).toEqual([]);
  });

  it("an older client's saves banner row hint is dropped on read, unsaid", () => {
    for (const value of [2, 0, -1, 1.5, '2', null]) {
      const read = readSettings({ schema: 'efs-settings/1', saving: { bannerRows: value } });
      expect(read.status === 'OK' && 'bannerRows' in read.settings.saving).toBe(false);
      expect(read.status === 'OK' && read.issues).toEqual([]);
    }
  });
});

describe('readSettings plain views (local only)', () => {
  const dir = `0x${'ab'.repeat(32)}`;
  const home = `home:0x${'cd'.repeat(20)}`;
  it('keeps known folder keys per network, once each, and says anything else', () => {
    const read = readSettings({
      schema: 'efs-settings/1',
      network: {
        overrides: {
          n: {
            plainViews: [dir, home, dir, 'nope', 7, 'path:humanode/themes', 'path:a//b', 'path:'],
          },
        },
      },
    });
    expect(read.status === 'OK' && read.settings.network.overrides.n?.plainViews).toEqual([
      dir,
      home,
      'path:humanode/themes',
    ]);
    expect(read.status === 'OK' && read.issues).toEqual([
      { at: ['network', 'overrides', 'n', 'plainViews'], kind: 'invalidValue' },
    ]);
  });
  it('keeps the newest MAX_PLAIN_VIEWS', () => {
    const many = Array.from(
      { length: MAX_PLAIN_VIEWS + 3 },
      (_, i) => `0x${i.toString(16).padStart(64, '0')}`,
    );
    const read = readSettings({
      schema: 'efs-settings/1',
      network: { overrides: { n: { plainViews: many } } },
    });
    const kept = read.status === 'OK' ? read.settings.network.overrides.n?.plainViews : undefined;
    expect(kept?.length).toBe(MAX_PLAIN_VIEWS);
    expect(kept?.at(-1)).toBe(many.at(-1));
  });
});

describe('short names and link heads', () => {
  const net = (id: string, chainId: number, shortName?: string): NetworkDefinition => ({
    ...(config.networks[0] as NetworkDefinition),
    id,
    chainId,
    ...(shortName === undefined ? {} : { shortName }),
  });

  it('reads a short name, and refuses a malformed one', () => {
    const read = readConfig({ ...config, networks: [net('a', 11155111, 'sep')] });
    expect(read.status === 'OK' && read.config.networks[0]?.shortName).toBe('sep');
    for (const bad of ['Sep', '1sep', 'sep.eth', '', 7]) {
      const r = readConfig({ ...config, networks: [net('a', 1, bad as string)] });
      expect(r.status === 'OK' && r.config.networks, String(bad)).toEqual([]);
      expect(r.status === 'OK' && r.issues, String(bad)).toEqual([
        { at: ['networks', 0, 'shortName'], kind: 'invalidValue' },
      ]);
    }
  });

  it('gives each head one network: a repeated one is refused, not shadowed', () => {
    const read = readConfig({
      ...config,
      networks: [net('a', 31337), net('b', 31337), net('c', 1, 'eth'), net('d', 5, 'eth')],
    });
    expect(read.status === 'OK' && read.config.networks.map((n) => n.id)).toEqual(['a', 'c']);
    expect(read.status === 'OK' && read.issues).toEqual([
      // No short name on a chain another network is on: the fix is to add one, and it says so.
      { at: ['networks', 1, 'shortName'], kind: 'needsShortName', head: '31337' },
      { at: ['networks', 3, 'shortName'], kind: 'headTaken', head: 'eth' },
    ]);
    // Two networks on one chain, each with its own short name, are fine.
    const both = readConfig({ ...config, networks: [net('a', 31337, 'x'), net('b', 31337, 'y')] });
    expect(both.status === 'OK' && both.config.networks.length).toBe(2);
  });

  it('resolves a head by short name, else by chain number when one network is on that chain', () => {
    const networks = [
      net('s', 11155111, 'sep'),
      net('l', 31337),
      net('x', 5, 'x'),
      net('y', 5, 'y'),
    ];
    expect(headOf(networks[0] as NetworkDefinition)).toBe('sep');
    expect(headOf(networks[1] as NetworkDefinition)).toBe('31337');
    expect(networkByHead(networks, 'sep')?.id).toBe('s');
    expect(networkByHead(networks, '11155111')?.id).toBe('s');
    expect(networkByHead(networks, '31337')?.id).toBe('l');
    expect(networkByHead(networks, '5')).toBeUndefined();
    expect(networkByHead(networks, 'eth')).toBeUndefined();
  });

  it("marks the reader's default network, whose head the address bar leaves out", () => {
    const other = config.networks[1] as NetworkDefinition;
    expect(realmOf(config, DEFAULT_SETTINGS, other)).toEqual({
      head: '11155111',
      isDefault: false,
    });
    const chosen = { ...DEFAULT_SETTINGS, network: { selected: 'other', overrides: {} } };
    expect(realmOf(config, chosen, other)).toEqual({ head: '11155111', isDefault: true });
  });
});

describe('effectiveNetwork', () => {
  it('uses the operator default, then the user selection and endpoint overrides', () => {
    expect(effectiveNetwork(config, DEFAULT_SETTINGS)?.definition.id).toBe('local');
    const chosen = effectiveNetwork(config, {
      ...DEFAULT_SETTINGS,
      network: {
        selected: 'other',
        overrides: {
          other: {
            rpcs: [
              { url: 'http://127.0.0.1:8545/', enabled: true },
              { url: 'https://off.example/', enabled: false },
            ],
          },
        },
      },
    });
    expect(chosen?.definition.id).toBe('other');
    expect(chosen?.rpcs.map((e) => e.url)).toEqual(['http://127.0.0.1:8545/']);
    expect(chosen?.customized).toEqual({ rpcs: true, gateways: false });
  });

  it('gateways the operator leaves out are the defaults, by name and in order; [] is none; the user may replace them', () => {
    const { ipfsGateways, arweaveGateways, swarmGateways, ...bare } = config.networks[0] ?? {};
    const read = readConfig({ ...config, networks: [bare] });
    if (read.status !== 'OK') throw new Error('expected OK');
    expect(read.issues).toEqual([]);
    const network = read.config.networks[0];
    const named = (
      list: readonly { url: string; label?: string; enabled: boolean }[] | undefined,
    ) => list?.map((e) => [e.label, e.url, e.enabled]);
    expect(named(network?.ipfsGateways)).toEqual([
      ['Filebase', 'https://ipfs.filebase.io/', true],
      ['Pinata', 'https://gateway.pinata.cloud/', true],
    ]);
    expect(named(network?.arweaveGateways)).toEqual([
      ['arweave.net', 'https://arweave.net/', true],
      ['ArDrive', 'https://ardrive.net/', true],
    ]);
    expect(named(network?.swarmGateways)).toEqual([
      ['Swarm Foundation', 'https://api.gateway.ethswarm.org/', true],
      ['bzz.limo', 'https://bzz.limo/', true],
    ]);
    // In effect too, until the person replaces a list; removing their list (Reset) brings the
    // defaults back.
    const effective = effectiveNetwork(read.config, DEFAULT_SETTINGS);
    expect(effective?.swarmGateways.map((e) => e.url)).toEqual([
      'https://api.gateway.ethswarm.org/',
      'https://bzz.limo/',
    ]);
    const own = effectiveNetwork(read.config, {
      ...DEFAULT_SETTINGS,
      network: { overrides: { local: { ipfsGateways: [] } } },
    });
    expect(own?.ipfsGateways).toEqual([]);
    expect(own?.customized.gateways).toBe(true);
    // An operator's explicit [] still means none.
    expect(effectiveNetwork(config, DEFAULT_SETTINGS)?.ipfsGateways).toEqual([]);
  });

  it('Swarm (Bee) gateways: none when the operator gives []; the operator may list some, and the user may replace them', () => {
    expect(effectiveNetwork(config, DEFAULT_SETTINGS)?.swarmGateways).toEqual([]);
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [
        {
          ...config.networks[0],
          swarmGateways: [{ url: 'https://bee.example/', enabled: true }, { url: 'ftp://no' }],
        },
      ],
    });
    expect(read.status).toBe('OK');
    if (read.status !== 'OK') return;
    expect(read.config.networks[0]?.swarmGateways.map((e) => e.url)).toEqual([
      'https://bee.example/',
    ]);
    const mine = effectiveNetwork(read.config, {
      ...DEFAULT_SETTINGS,
      network: {
        overrides: {
          local: { swarmGateways: [{ url: 'http://127.0.0.1:1633/', enabled: true }] },
        },
      },
    });
    expect(mine?.swarmGateways.map((e) => e.url)).toEqual(['http://127.0.0.1:1633/']);
    expect(mine?.customized.gateways).toBe(true);
  });

  it('Swarm uploads: none by default; a saved Bee node (and batch) is in effect, an invalid one dropped with an issue', () => {
    expect(effectiveNetwork(config, DEFAULT_SETTINGS)?.swarmUpload).toBeUndefined();
    const read = readSettings({
      schema: 'efs-settings/1',
      revision: 1,
      network: {
        overrides: {
          local: {
            swarmUpload: { endpoint: 'http://127.0.0.1:1633', batch: `0x${'AB'.repeat(32)}` },
          },
          other: { swarmUpload: { endpoint: 'http://bee.example:1633' } },
          third: { swarmUpload: { endpoint: 'https://bee.example/', batch: 'nope' } },
        },
      },
    });
    expect(read.status).toBe('OK');
    if (read.status !== 'OK') return;
    expect(read.settings.network.overrides.local?.swarmUpload).toEqual({
      endpoint: 'http://127.0.0.1:1633/',
      batch: 'ab'.repeat(32),
    });
    // Plain http off this computer is refused, as for any gateway.
    expect(read.settings.network.overrides.other?.swarmUpload).toBeUndefined();
    // A bad batch is dropped, the node kept.
    expect(read.settings.network.overrides.third?.swarmUpload).toEqual({
      endpoint: 'https://bee.example/',
    });
    expect(read.issues).toHaveLength(2);
    expect(effectiveNetwork(config, read.settings)?.swarmUpload).toEqual({
      endpoint: 'http://127.0.0.1:1633/',
      batch: 'ab'.repeat(32),
    });
  });

  it("the Swarm Foundation's trial service is never read back as the upload node (Settings, an import)", () => {
    const read = readSettings({
      schema: 'efs-settings/1',
      revision: 1,
      network: {
        overrides: {
          local: { swarmUpload: { endpoint: 'https://api.gateway.ethswarm.org' } },
          other: {
            swarmUpload: {
              endpoint: 'https://API.Gateway.ethswarm.org./bzz',
              batch: 'ab'.repeat(32),
            },
          },
          third: { swarmUpload: { endpoint: 'https://gateway.ethswarm.org' } },
        },
      },
    });
    expect(read.status).toBe('OK');
    if (read.status !== 'OK') return;
    expect(read.settings.network.overrides.local?.swarmUpload).toBeUndefined();
    expect(read.settings.network.overrides.other?.swarmUpload).toBeUndefined();
    // Another host of the Foundation's is not the trial upload service: kept like any node.
    expect(read.settings.network.overrides.third?.swarmUpload).toEqual({
      endpoint: 'https://gateway.ethswarm.org/',
    });
    expect(read.issues).toHaveLength(2);
    expect(read.issues.map((i) => i.kind)).toEqual(['trial', 'trial']);
    expect(isTrialUpload('https://api.gateway.ethswarm.org/')).toBe(true);
    expect(isTrialUpload('https://api.gateway.ethswarm.org.evil.example/')).toBe(false);
    expect(isTrialUpload('not a url')).toBe(false);
  });

  it('a Bee node URL: a gateway endpoint with no query or #part; a batch is 64 hex, stored lowercase', () => {
    expect(swarmNodeOf('http://localhost:1633')).toBe('http://localhost:1633/');
    expect(swarmNodeOf('https://bee.example/upload')).toBe('https://bee.example/upload');
    expect(swarmNodeOf('https://bee.example/?token=1')).toBeUndefined();
    expect(swarmNodeOf('https://bee.example/#x')).toBeUndefined();
    expect(swarmNodeOf('http://192.168.1.5:1633')).toBeUndefined();
    expect(swarmNodeOf('')).toBeUndefined();
    expect(batchOf(` 0x${'C'.repeat(64)} `)).toBe('c'.repeat(64));
    expect(batchOf('c'.repeat(63))).toBeUndefined();
  });

  it('reports no network when the operator configured none', () => {
    expect(
      effectiveNetwork({ schema: 'efs-config/1', networks: [] }, DEFAULT_SETTINGS),
    ).toBeUndefined();
  });
});

describe('dev accounts: a local test chain only', () => {
  const net = (rpcs: string[], devAccounts?: unknown) => ({
    id: 'dev',
    label: 'Local dev chain',
    chainId: 3133779,
    core: `0x${'aa'.repeat(20)}`,
    deployment: 'deployments/dev.json',
    release: 'deployments/dev-release.json',
    rpcs: rpcs.map((url) => ({ url })),
    ...(devAccounts === undefined ? {} : { devAccounts }),
  });
  const SATOSHI = {
    name: 'Satoshi Nakamoto',
    address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266',
  };

  it('keeps them (lowercase addresses) for a network whose RPCs are all on this computer', () => {
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [net(['http://127.0.0.1:8588/'], [SATOSHI])],
    });
    expect(read.status === 'OK' && read.config.networks[0]?.devAccounts).toEqual([
      { name: 'Satoshi Nakamoto', address: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266' },
    ]);
  });

  it('keeps the deployer mark only as `true`; anything else is no mark', () => {
    const HAL = { name: 'Hal', address: `0x${'4a'.repeat(20)}` };
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [
        net(
          ['http://127.0.0.1:8588/'],
          [
            { ...SATOSHI, name: 'Deployer', deployer: true },
            { ...HAL, deployer: 'yes' },
          ],
        ),
      ],
    });
    expect(read.status === 'OK' && read.config.networks[0]?.devAccounts).toEqual([
      { name: 'Deployer', address: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266', deployer: true },
      { name: 'Hal', address: HAL.address },
    ]);
  });

  it("keeps a known role (the local demo's editor or outsider); an unknown one is an issue", () => {
    const HAL = { name: 'Hal Finney', address: `0x${'4a'.repeat(20)}` };
    const WEI = { name: 'Wei Dai', address: `0x${'4b'.repeat(20)}` };
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [
        net(
          ['http://127.0.0.1:8588/'],
          [
            { ...HAL, role: 'editor' },
            { ...WEI, role: 'outside' },
            { ...SATOSHI, role: 'owner' },
          ],
        ),
      ],
    });
    expect(read.status === 'OK' && read.config.networks[0]?.devAccounts).toEqual([
      { ...HAL, role: 'editor' },
      { ...WEI, role: 'outside' },
      { name: 'Satoshi Nakamoto', address: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266' },
    ]);
    expect(read.status === 'OK' && read.issues).toContainEqual({
      at: ['networks', 0, 'devAccounts', 2, 'role'],
      kind: 'invalidValue',
    });
  });

  it('drops them, with an issue, for any network that reaches another computer', () => {
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [net(['http://127.0.0.1:8588/', 'https://rpc.example.net/'], [SATOSHI])],
    });
    expect(read.status === 'OK' && read.config.networks[0]?.devAccounts).toBeUndefined();
    expect(read.status === 'OK' && read.issues).toContainEqual({
      at: ['networks', 0, 'devAccounts'],
      kind: 'localOnly',
    });
  });

  it('drops malformed accounts and keeps the rest', () => {
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [
        net(['http://localhost:8588/'], [SATOSHI, { name: '', address: '0x1' }, { name: 'X' }]),
      ],
    });
    expect(read.status === 'OK' && read.config.networks[0]?.devAccounts).toHaveLength(1);
  });

  it('offers them only while every RPC in effect is local, sent through the first one on', () => {
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [net(['http://127.0.0.1:8588/'], [SATOSHI])],
    });
    if (read.status !== 'OK') throw new Error('config');
    const definition = read.config.networks[0] as NetworkDefinition;
    const base = {
      definition,
      ipfsGateways: [],
      arweaveGateways: [],
      swarmGateways: [],
      customized: { rpcs: false, gateways: false },
    };
    expect(
      devAccountsOf({ ...base, rpcs: [{ url: 'http://127.0.0.1:8588/', enabled: true }] }),
    ).toEqual({
      accounts: definition.devAccounts,
      rpcUrl: 'http://127.0.0.1:8588/',
    });
    // The person added a remote RPC: no dev accounts while it's in use.
    expect(
      devAccountsOf({
        ...base,
        rpcs: [
          { url: 'http://127.0.0.1:8588/', enabled: true },
          { url: 'https://rpc.example.net/', enabled: true },
        ],
      }),
    ).toBeUndefined();
  });

  it('a local test chain is one whose RPCs in use are all on this computer', () => {
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [net(['http://127.0.0.1:8588/'], [SATOSHI])],
    });
    if (read.status !== 'OK') throw new Error('config');
    const base = {
      definition: read.config.networks[0] as NetworkDefinition,
      ipfsGateways: [],
      arweaveGateways: [],
      swarmGateways: [],
      customized: { rpcs: false, gateways: false },
    };
    const local = { url: 'http://127.0.0.1:8588/', enabled: true };
    const remote = { url: 'https://rpc.example.net/', enabled: true };
    expect(onLocalChain({ ...base, rpcs: [local] })).toBe(true);
    expect(onLocalChain({ ...base, rpcs: [local, remote] })).toBe(false);
    expect(onLocalChain({ ...base, rpcs: [local, { ...remote, enabled: false }] })).toBe(true);
    expect(onLocalChain({ ...base, rpcs: [] })).toBe(false);
  });
});

describe('devVersionsPage: a test-only Versions page size, on a local test chain only', () => {
  const net = (rpcs: string[], devVersionsPage?: unknown) => ({
    id: 'dev',
    label: 'Local dev chain',
    chainId: 3133779,
    core: `0x${'aa'.repeat(20)}`,
    deployment: 'deployments/dev.json',
    release: 'deployments/dev-release.json',
    rpcs: rpcs.map((url) => ({ url })),
    ...(devVersionsPage === undefined ? {} : { devVersionsPage }),
  });
  const effective = (definition: NetworkDefinition, rpcs: string[]) => ({
    definition,
    rpcs: rpcs.map((url) => ({ url, enabled: true })) as never,
    ipfsGateways: [],
    arweaveGateways: [],
    swarmGateways: [],
    customized: { rpcs: false, gateways: false },
  });

  it('is kept for a local chain and applies only while every RPC in effect is local', () => {
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [net(['http://127.0.0.1:8545/'], 1)],
    });
    if (read.status !== 'OK') throw new Error('config');
    const definition = read.config.networks[0] as NetworkDefinition;
    expect(definition.devVersionsPage).toBe(1);
    expect(versionsPageOf(effective(definition, ['http://127.0.0.1:8545/']))).toBe(1);
    // The person added a remote RPC: the SDK's own page size again.
    expect(
      versionsPageOf(effective(definition, ['http://127.0.0.1:8545/', 'https://rpc.example.net/'])),
    ).toBeUndefined();
  });

  it('is dropped, with an issue, for a remote network or anything but a whole number from 1', () => {
    for (const [rpcs, value] of [
      [['https://rpc.example.net/'], 1],
      [['http://127.0.0.1:8545/'], 0],
      [['http://127.0.0.1:8545/'], 1.5],
      [['http://127.0.0.1:8545/'], '1'],
    ] as const) {
      const read = readConfig({ schema: 'efs-config/1', networks: [net([...rpcs], value)] });
      expect(read.status === 'OK' && read.config.networks[0]?.devVersionsPage).toBeUndefined();
      expect(
        read.status === 'OK' && read.issues.some((i) => i.at.at(-1) === 'devVersionsPage'),
      ).toBe(true);
    }
  });
});

describe('devTestPoll: a local chain TEST-gate poll contracts, on a local test chain only', () => {
  const COUNTER = `0x${'9a'.repeat(20)}`;
  const GATE = `0x${'1C'.repeat(20)}`;
  const SCOPE = `0x${'0'.repeat(63)}1`;
  const net = (rpcs: string[], devTestPoll?: unknown) => ({
    id: 'dev',
    label: 'Local dev chain',
    chainId: 3133779,
    core: `0x${'aa'.repeat(20)}`,
    deployment: 'deployments/dev.json',
    release: 'deployments/dev-release.json',
    rpcs: rpcs.map((url) => ({ url })),
    ...(devTestPoll === undefined ? {} : { devTestPoll }),
  });
  const effective = (definition: NetworkDefinition, rpcs: string[]) => ({
    definition,
    rpcs: rpcs.map((url) => ({ url, enabled: true })) as never,
    ipfsGateways: [],
    arweaveGateways: [],
    swarmGateways: [],
    customized: { rpcs: false, gateways: false },
  });

  it('is kept (lower case) for a local chain and applies only while every RPC in effect is local', () => {
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [net(['http://127.0.0.1:8545/'], { counter: COUNTER, gate: GATE, scope: SCOPE })],
    });
    if (read.status !== 'OK') throw new Error('config');
    const definition = read.config.networks[0] as NetworkDefinition;
    const wanted = { counter: COUNTER, gate: GATE.toLowerCase(), scope: SCOPE };
    expect(definition.devTestPoll).toEqual(wanted);
    expect(devTestPollOf(effective(definition, ['http://127.0.0.1:8545/']))).toEqual(wanted);
    // The person added a remote RPC: no longer a local chain, so no gate from the config.
    expect(
      devTestPollOf(effective(definition, ['http://127.0.0.1:8545/', 'https://rpc.example.net/'])),
    ).toBeUndefined();
  });

  it('is dropped, with an issue, for a remote network or anything but three hex values', () => {
    for (const [rpcs, value] of [
      [['https://rpc.example.net/'], { counter: COUNTER, gate: GATE, scope: SCOPE }],
      [['http://127.0.0.1:8545/'], { counter: COUNTER, gate: GATE }],
      [['http://127.0.0.1:8545/'], { counter: 'gated', gate: GATE, scope: SCOPE }],
      [['http://127.0.0.1:8545/'], { counter: COUNTER, gate: GATE, scope: '0x01' }],
      [['http://127.0.0.1:8545/'], [COUNTER, GATE, SCOPE]],
    ] as const) {
      const read = readConfig({ schema: 'efs-config/1', networks: [net([...rpcs], value)] });
      expect(read.status === 'OK' && read.config.networks[0]?.devTestPoll).toBeUndefined();
      expect(read.status === 'OK' && read.issues.some((i) => i.at.at(-1) === 'devTestPoll')).toBe(
        true,
      );
    }
  });

  it("a count network's own: kept for a local one, applied while its RPCs in effect are local", () => {
    const count = (url: string) => ({
      id: 'humanode-local',
      label: 'Humanode (Local)',
      chainId: 26001994,
      rpcs: [{ url }],
      devTestPoll: { counter: COUNTER, gate: GATE, scope: SCOPE },
    });
    const read = readConfig({
      schema: 'efs-config/1',
      networks: [net(['http://127.0.0.1:8545/'])],
      countNetworks: [count('http://127.0.0.1:8546/')],
    });
    if (read.status !== 'OK') throw new Error('config');
    const wanted = { counter: COUNTER, gate: GATE.toLowerCase(), scope: SCOPE };
    expect(read.config.countNetworks?.[0]?.devTestPoll).toEqual(wanted);
    const [counts] = effectiveCountNetworks(read.config, DEFAULT_SETTINGS);
    if (!counts) throw new Error('count network');
    expect(countDevTestPollOf(counts)).toEqual(wanted);
    // The person replaced its RPC list with a remote one: no gate from the config.
    const remote = effectiveCountNetworks(read.config, {
      ...DEFAULT_SETTINGS,
      network: {
        ...DEFAULT_SETTINGS.network,
        overrides: {
          'humanode-local': { rpcs: [{ url: 'https://rpc.example.net/', enabled: true }] },
        },
      },
    } as never)[0];
    if (!remote) throw new Error('count network');
    expect(countDevTestPollOf(remote)).toBeUndefined();
    // Every RPC off: none either.
    expect(countDevTestPollOf({ ...counts, rpcs: [] })).toBeUndefined();
    // A remote count network's is dropped, with an issue, when the config is read.
    const hosted = readConfig({
      schema: 'efs-config/1',
      networks: [net(['https://rpc.example.net/'])],
      countNetworks: [count('https://count.example.net/')],
    });
    if (hosted.status !== 'OK') throw new Error('config');
    expect(hosted.config.countNetworks?.[0]?.devTestPoll).toBeUndefined();
    expect(hosted.config.countNetworks?.[0]?.id).toBe('humanode-local');
    expect(
      hosted.issues.some((i) => i.at[0] === 'countNetworks' && i.at.at(-1) === 'devTestPoll'),
    ).toBe(true);
  });
});

describe('readSettings: nothing in an imported file is dropped without saying where and why', () => {
  it('names each part not kept, by its path in the file', () => {
    const read = readSettings({
      schema: 'efs-settings/1',
      appearance: { mode: 'sepia' },
      network: {
        selected: 7,
        overrides: {
          testnet: {
            rpcs: [{ url: 'http://rpc.example.net/' }, { nope: 1 }, { url: 'https://ok.example/' }],
            ipfsGateways: 'https://ipfs.example/',
            swarmUpload: { endpoint: 'https://api.gateway.ethswarm.org/', batch: 'xyz' },
          },
          broken: 'yes',
        },
      },
      content: { publisherLocations: 'please' },
    });
    expect(read.status).toBe('OK');
    if (read.status !== 'OK') return;
    const testnet = ['network', 'overrides', 'testnet'];
    expect(read.issues).toEqual([
      { at: ['appearance', 'mode'], kind: 'invalidValue' },
      { at: ['network', 'selected'], kind: 'invalidValue' },
      { at: ['content', 'publisherLocations'], kind: 'invalidValue' },
      { at: [...testnet, 'rpcs', 0], kind: 'refused', rule: 'insecure-remote' },
      { at: [...testnet, 'rpcs', 1], kind: 'malformed' },
      { at: [...testnet, 'ipfsGateways'], kind: 'malformed' },
      { at: [...testnet, 'swarmUpload', 'endpoint'], kind: 'trial' },
      { at: ['network', 'overrides', 'broken'], kind: 'malformed' },
    ]);
    expect(read.issues.map((i) => pathText(i.at))).toContain('network.overrides.testnet.rpcs[0]');
    // A malformed list is left out, never kept as an empty one: the operator's list still applies.
    expect(read.settings.network.overrides.testnet?.ipfsGateways).toBeUndefined();
    expect(read.settings.network.overrides.testnet?.rpcs?.map((e) => e.url)).toEqual([
      'https://ok.example/',
    ]);
  });

  it('a list past its limit says how many are kept', () => {
    const rpcs = Array.from({ length: MAX_ENDPOINTS + 2 }, (_, i) => ({
      url: `https://rpc${i}.example/`,
    }));
    const read = readSettings({
      schema: 'efs-settings/1',
      network: { overrides: { testnet: { rpcs } } },
    });
    expect(read.status === 'OK' && read.issues).toEqual([
      { at: ['network', 'overrides', 'testnet', 'rpcs'], kind: 'tooMany', limit: MAX_ENDPOINTS },
    ]);
  });

  it('the animated background is on unless the file says false; a non-boolean is said', () => {
    const read = (animatedBackground: unknown) =>
      readSettings({ schema: 'efs-settings/1', appearance: { animatedBackground } });
    const on = (r: ReturnType<typeof read>) =>
      r.status === 'OK' && r.settings.appearance.animatedBackground;
    expect(on(readSettings({ schema: 'efs-settings/1' }))).toBe(true);
    expect(on(read(false))).toBe(false);
    expect(on(read(true))).toBe(true);
    const odd = read('off');
    expect(on(odd)).toBe(true);
    expect(odd.status === 'OK' && odd.issues).toEqual([
      { at: ['appearance', 'animatedBackground'], kind: 'invalidValue' },
    ]);
  });

  it('a clean file has none', () => {
    const read = readSettings({ schema: 'efs-settings/1', appearance: { mode: 'dark' } });
    expect(read.status === 'OK' && read.issues).toEqual([]);
  });
});

describe('readConfig: dev accounts past the limit, or not a list, are said', () => {
  const local = (devAccounts: unknown) =>
    readConfig({
      schema: 'efs-config/1',
      networks: [
        {
          id: 'dev',
          label: 'Dev',
          chainId: 31337,
          core: `0x${'1'.repeat(40)}`,
          deployment: 'd',
          release: 'r',
          rpcs: [{ url: 'http://127.0.0.1:8545/' }],
          devAccounts,
        },
      ],
    });
  it('not a list: malformed, not "local only" (it is on a local chain)', () => {
    const read = local('alice');
    expect(read.status === 'OK' && read.issues).toEqual([
      { at: ['networks', 0, 'devAccounts'], kind: 'malformed' },
    ]);
  });
  it('past the limit: the rest are left out, and said', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({
      name: `a${i}`,
      address: `0x${i.toString(16).padStart(40, '0')}`,
    }));
    const read = local(many);
    expect(read.status === 'OK' && read.issues).toEqual([
      { at: ['networks', 0, 'devAccounts'], kind: 'tooMany', limit: 32 },
    ]);
  });
});

describe('a public test network: testnet and nativeCurrency', () => {
  const sepolia = (extra: Record<string, unknown>, rpcs = ['https://rpc.example.net/']) => ({
    id: 'sepolia',
    label: 'Sepolia',
    chainId: 11155111,
    core: `0x${'bb'.repeat(20)}`,
    deployment: 'deployments/sepolia.json',
    release: 'deployments/sepolia-release.json',
    rpcs: rpcs.map((url) => ({ url })),
    ...extra,
  });
  const ETH = { name: 'Sepolia Ether', symbol: 'SepETH', decimals: 18 };
  const first = (extra: Record<string, unknown>, rpcs?: string[]) => {
    const read = readConfig({ schema: 'efs-config/1', networks: [sepolia(extra, rpcs)] });
    if (read.status !== 'OK') throw new Error('config');
    return { network: read.config.networks[0] as NetworkDefinition, issues: read.issues };
  };

  it('keeps testnet: true, and leaves it out for false or absent', () => {
    expect(first({ testnet: true }).network.testnet).toBe(true);
    expect(first({ testnet: false }).network).not.toHaveProperty('testnet');
    expect(first({}).network).not.toHaveProperty('testnet');
  });

  it('refuses a testnet that is not a boolean, with an issue, and keeps the network', () => {
    const { network, issues } = first({ testnet: 'yes' });
    expect(network).not.toHaveProperty('testnet');
    expect(issues).toContainEqual({ at: ['networks', 0, 'testnet'], kind: 'invalidValue' });
  });

  it('keeps a whole number of finality minutes from 2 to 240, and refuses others with an issue', () => {
    expect(first({ finalityMinutes: 15 }).network.finalityMinutes).toBe(15);
    for (const finalityMinutes of [1, 2.5, 241, '15', null]) {
      const { network, issues } = first({ finalityMinutes });
      expect(network).not.toHaveProperty('finalityMinutes');
      expect(issues).toContainEqual({
        at: ['networks', 0, 'finalityMinutes'],
        kind: 'invalidValue',
      });
    }
  });

  it('keeps a lens list (lowercase, each once) and refuses the config for a malformed or too long one', () => {
    const a = `0x${'Ab'.repeat(20)}`;
    const b = `0x${'cd'.repeat(20)}`;
    expect(first({ lensList: [a, b, a.toLowerCase()] }).network.lensList).toEqual([
      a.toLowerCase(),
      b,
    ]);
    expect(first({ lensList: [] }).network).not.toHaveProperty('lensList');
    const many = Array.from(
      { length: MAX_LENS_LIST + 1 },
      (_, i) => `0x${i.toString(16).padStart(40, '0')}`,
    );
    // Refused loudly: the whole config, never a site quietly read without its lens list.
    for (const lensList of [[a, 'nope'], 'x', many]) {
      const read = readConfig({
        schema: 'efs-config/1',
        networks: [sepolia({ lensList })],
      });
      expect(read.status).toBe('INVALID');
      expect(read.status !== 'ABSENT' && read.issues).toContainEqual({
        at: ['networks', 0, 'lensList'],
        kind: 'invalidValue',
      });
    }
  });

  it("keeps the site's OS maintainer, lowercase; the reader's own choice comes first", () => {
    const m = `0x${'Ef'.repeat(20)}`;
    const network = first({ osMaintainer: m }).network;
    expect(network.osMaintainer).toBe(m.toLowerCase());
    expect(maintainerOf(network)).toEqual({ address: m.toLowerCase(), from: 'site' });
    const mine = `0x${'12'.repeat(20)}`;
    expect(maintainerOf(network, mine)).toEqual({ address: mine, from: 'device' });
    expect(maintainerOf(network, null)).toBeUndefined();
    expect(maintainerOf(network, 'nope')).toEqual({ address: m.toLowerCase(), from: 'site' });
    expect(maintainerOf(first({}).network)).toBeUndefined();
    const bad = readConfig({
      schema: 'efs-config/1',
      networks: [sepolia({ osMaintainer: 'nope' })],
    });
    expect(bad.status).toBe('INVALID');
    expect(bad.status !== 'ABSENT' && bad.issues).toContainEqual({
      at: ['networks', 0, 'osMaintainer'],
      kind: 'invalidValue',
    });
  });

  it('keeps a well-formed native currency', () => {
    expect(first({ nativeCurrency: ETH }).network.nativeCurrency).toEqual(ETH);
  });

  it.each([
    { ...ETH, decimals: 6 },
    { ...ETH, symbol: 'E' },
    { ...ETH, symbol: 'Sep ETH' },
    { ...ETH, name: '' },
    { ...ETH, name: 'x'.repeat(65) },
    'SepETH',
  ])('refuses the native currency %j, with an issue', (nativeCurrency) => {
    const { network, issues } = first({ nativeCurrency });
    expect(network).not.toHaveProperty('nativeCurrency');
    expect(issues).toContainEqual({ at: ['networks', 0, 'nativeCurrency'], kind: 'invalidValue' });
  });

  it('offers the chain to a wallet with its https operator endpoints only', () => {
    const { network } = first({ nativeCurrency: ETH }, [
      'https://rpc.example.net/',
      'http://127.0.0.1:8545/',
      'https://rpc2.example.net/',
    ]);
    expect(walletChainOf(network)).toEqual({
      chainId: '0xaa36a7',
      chainName: 'Sepolia',
      nativeCurrency: ETH,
      rpcUrls: ['https://rpc.example.net/', 'https://rpc2.example.net/'],
    });
  });

  it('offers nothing without a native currency or without an https endpoint', () => {
    expect(walletChainOf(first({}).network)).toBeUndefined();
    expect(
      walletChainOf(first({ nativeCurrency: ETH }, ['http://127.0.0.1:8545/']).network),
    ).toBeUndefined();
  });
});

describe('a test network: its faucet', () => {
  const network = (extra: Record<string, unknown>) => ({
    id: 'humanode-testnet5',
    label: 'Humanode Testnet 5',
    chainId: 14853,
    core: `0x${'bb'.repeat(20)}`,
    deployment: 'deployments/humanode-testnet5.json',
    release: 'deployments/humanode-testnet5-release.json',
    rpcs: [{ url: 'https://rpc.example.net/' }],
    ...extra,
  });
  const first = (extra: Record<string, unknown>) => {
    const read = readConfig({ schema: 'efs-config/1', networks: [network(extra)] });
    if (read.status !== 'OK') throw new Error('config');
    return { network: read.config.networks[0] as NetworkDefinition, issues: read.issues };
  };
  const BOT = { url: 'https://t.me/ExampleFaucetBot', label: 'Telegram faucet bot' };

  it('keeps an https faucet with a label on a test network', () => {
    expect(first({ testnet: true, faucet: BOT }).network.faucet).toEqual(BOT);
  });

  it("keeps a faucet's swap link, of the same https shape", () => {
    const swap = { url: 'https://swap.example/native-to-evm', label: 'Swap page' };
    expect(first({ testnet: true, faucet: { ...BOT, swap } }).network.faucet).toEqual({
      ...BOT,
      swap,
    });
  });

  it('refuses a faucet on a network not marked as a test network, with an issue', () => {
    const { network: n, issues } = first({ faucet: BOT });
    expect(n).not.toHaveProperty('faucet');
    expect(issues).toContainEqual({ at: ['networks', 0, 'faucet'], kind: 'invalidValue' });
  });

  it.each([
    { ...BOT, url: 'http://t.me/ExampleFaucetBot' },
    { ...BOT, url: 'javascript:alert(1)' },
    { ...BOT, url: 'https://user:pw@faucet.example/' },
    { ...BOT, url: 'not a url' },
    { ...BOT, label: '' },
    { ...BOT, label: 'x'.repeat(65) },
    { url: BOT.url },
    BOT.url,
    { ...BOT, swap: { url: 'http://swap.example/', label: 'Swap' } },
    { ...BOT, swap: { url: 'https://swap.example/' } },
    { ...BOT, swap: 'https://swap.example/' },
  ])('refuses the faucet %j, with an issue', (faucet) => {
    const { network: n, issues } = first({ testnet: true, faucet });
    expect(n).not.toHaveProperty('faucet');
    expect(issues).toContainEqual({ at: ['networks', 0, 'faucet'], kind: 'invalidValue' });
  });
});

describe('countNetworks: where a poll may be counted besides the networks above', () => {
  const HUMANODE = {
    id: 'humanode',
    label: 'Humanode',
    chainId: 5234,
    rpcs: [{ url: 'https://explorer-rpc-http.mainnet.stages.humanode.io/' }],
    nativeCurrency: { name: 'Humanode', symbol: 'HMND', decimals: 18 },
  };
  const read = (countNetworks: unknown) =>
    readConfig({ schema: 'efs-config/1', networks: [config.networks[0]], countNetworks });

  it('reads one: its RPC list checked as any, its coin, never a browsable network', () => {
    const r = read([HUMANODE]);
    if (r.status !== 'OK') throw new Error(r.status);
    expect(r.issues).toEqual([]);
    expect(r.config.countNetworks).toEqual([
      {
        id: 'humanode',
        label: 'Humanode',
        chainId: 5234,
        rpcs: [{ url: 'https://explorer-rpc-http.mainnet.stages.humanode.io/', enabled: true }],
        nativeCurrency: { name: 'Humanode', symbol: 'HMND', decimals: 18 },
      },
    ]);
    expect(r.config.networks.map((n) => n.id)).toEqual(['local']);
    // A wallet that doesn't know it is offered the operator's https RPCs and its coin.
    expect(walletChainOf((r.config.countNetworks ?? [])[0] as never)).toMatchObject({
      chainId: '0x1472',
      chainName: 'Humanode',
      nativeCurrency: { symbol: 'HMND' },
    });
  });

  it('refuses an id another network has, a chain listed twice, and a bad entry; keeps the rest', () => {
    const r = read([
      { ...HUMANODE, id: 'local' },
      HUMANODE,
      { ...HUMANODE, id: 'again' },
      { id: 'bad' },
      'nope',
    ]);
    if (r.status !== 'OK') throw new Error(r.status);
    expect(r.config.countNetworks?.map((n) => n.id)).toEqual(['humanode']);
    expect(r.issues.map((i) => pathText(i.at))).toEqual([
      'countNetworks[0]',
      'countNetworks[2]',
      'countNetworks[3]',
      'countNetworks[4]',
    ]);
    // Not a list: said, and none.
    const notList = read({ humanode: HUMANODE });
    if (notList.status !== 'OK') throw new Error(notList.status);
    expect(notList.config.countNetworks).toBeUndefined();
    expect(notList.issues.map((i) => pathText(i.at))).toEqual(['countNetworks']);
    // An http RPC off this computer is refused, as for any network.
    const http = read([{ ...HUMANODE, rpcs: [{ url: 'http://rpc.example.net/' }] }]);
    expect(http.status === 'OK' && http.config.countNetworks?.[0]?.rpcs).toEqual([]);
  });

  it('refuses a coin with decimals other than 18 (said, never silently used as 18)', () => {
    const r = read([{ ...HUMANODE, nativeCurrency: { ...HUMANODE.nativeCurrency, decimals: 6 } }]);
    if (r.status !== 'OK') throw new Error(r.status);
    expect(r.config.countNetworks?.[0]?.nativeCurrency).toBeUndefined();
    expect(r.issues).toEqual([
      { at: ['countNetworks', 0, 'nativeCurrency'], kind: 'invalidValue' },
    ]);
  });

  it("uses the person's RPC list for it, by its id, and leaves out the chain in view", () => {
    const r = read([HUMANODE, { ...HUMANODE, id: 'local-count', chainId: 31337 }]);
    if (r.status !== 'OK') throw new Error(r.status);
    const settings = {
      ...DEFAULT_SETTINGS,
      network: {
        overrides: {
          humanode: {
            rpcs: [
              { url: 'https://mine.example/', enabled: true },
              { url: 'https://off.example/', enabled: false },
            ],
          },
        },
      },
    };
    const effective = effectiveCountNetworks(r.config, settings, 31337);
    expect(effective.map((n) => [n.definition.id, n.rpcs.map((e) => e.url), n.listed])).toEqual([
      ['humanode', ['https://mine.example/'], 2],
    ]);
    expect(effectiveCountNetworks(r.config, DEFAULT_SETTINGS)).toHaveLength(2);
    // The dev wallet may switch only to one whose RPCs are all on this computer.
    expect(localCountChains(effective)).toEqual([]);
    const local = effectiveCountNetworks(
      {
        ...r.config,
        countNetworks: [{ ...HUMANODE, rpcs: [{ url: 'http://127.0.0.1:8590/', enabled: true }] }],
      },
      DEFAULT_SETTINGS,
    );
    expect(localCountChains(local)).toEqual([{ chainId: 5234, rpcUrl: 'http://127.0.0.1:8590/' }]);
  });
});

describe("the person's own view (lens editor)", () => {
  const p = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
  it('round-trips through the settings record: stored, read back, in effect for that network only', () => {
    const saved = withMyLens(DEFAULT_SETTINGS, 'local', [
      p(2),
      p(1).toUpperCase().replace('0X', '0x'),
      p(2),
    ]);
    expect(saved.network.overrides.local?.lens).toEqual([p(2), p(1)]);
    const read = readSettings(JSON.parse(JSON.stringify(saved)));
    expect(read.status === 'OK' && read.issues).toEqual([]);
    const settings = read.status === 'OK' ? read.settings : DEFAULT_SETTINGS;
    expect(effectiveNetwork(config, settings)?.myLens).toEqual([p(2), p(1)]);
    expect(effectiveNetwork(config, settings, config.networks[1])).not.toHaveProperty('myLens');
    // An empty list is a choice (nobody but you and each place's owner), kept as such.
    const none = withMyLens(DEFAULT_SETTINGS, 'local', []);
    expect(effectiveNetwork(config, none)?.myLens).toEqual([]);
  });
  it("Reset removes it, keeping the network's other settings; the site's view applies again", () => {
    const withPlain = {
      ...DEFAULT_SETTINGS,
      network: { overrides: { local: { plainViews: [p(9)] } } },
    };
    const reset = withMyLens(withMyLens(withPlain, 'local', [p(1)]), 'local', undefined);
    expect(reset.network.overrides.local).toEqual({ plainViews: [p(9)] });
    expect(effectiveNetwork(config, reset)).not.toHaveProperty('myLens');
  });
  it('refuses a stored list with anything but principal ids, whole and said', () => {
    for (const lens of [[p(1), `0x${'ab'.repeat(20)}`], 'x']) {
      const read = readSettings({
        ...DEFAULT_SETTINGS,
        network: { overrides: { local: { lens } } },
      });
      expect(read.status === 'OK' && read.settings.network.overrides.local).toEqual({});
      expect(read.status === 'OK' && read.issues).toContainEqual({
        at: ['network', 'overrides', 'local', 'lens'],
        kind: 'invalidValue',
      });
    }
    expect(() => withMyLens(DEFAULT_SETTINGS, 'local', ['nope'])).toThrow(RangeError);
  });
  it('keeps a stored list longer than a view holds, never dropped: the editor shortens it', () => {
    // Past the reader's own limit too (64): the reader reads this site's view meanwhile, and the
    // lens editor shows the list as too long (session/reader.ts, shell/lens-control.ts).
    const many = Array.from({ length: MAX_LENS_LIST + 1 }, (_, i) => p(i + 1));
    const read = readSettings({
      ...DEFAULT_SETTINGS,
      network: { overrides: { local: { lens: many } } },
    });
    expect(read.status === 'OK' && read.settings.network.overrides.local?.lens).toEqual(many);
    expect(read.status === 'OK' && read.issues).toEqual([]);
    expect(readMyLens(many)).toHaveLength(MAX_LENS_LIST + 1);
  });
});

describe('layout widths (the tree and pane dividers, this device only)', () => {
  it('keeps finite positive widths and drops the rest without a word', () => {
    expect(
      readLayout({ tree: 300, panes: { 'wiki|files,preview': 412, bad: -1, x: 'wide' } }),
    ).toEqual({ tree: 300, panes: { 'wiki|files,preview': 412 } });
    expect(readLayout({ tree: Number.NaN })).toBeUndefined();
    expect(readLayout({ tree: 0, panes: {} })).toBeUndefined();
    expect(readLayout({ tree: 1e9 })).toBeUndefined();
    expect(readLayout('wide')).toBeUndefined();
    expect(readLayout({ panes: { ['k'.repeat(513)]: 10 } })).toBeUndefined();
  });

  it('is read with the record, a raw value replaced by what this client reads, no issue said', () => {
    const read = readSettings({
      schema: 'efs-settings/1',
      revision: 1,
      layout: { tree: 'wide', panes: { 'a|b': 300 } },
    });
    expect(read.status).toBe('OK');
    if (read.status !== 'OK') return;
    expect(read.settings.layout).toEqual({ panes: { 'a|b': 300 } });
    expect(read.issues).toEqual([]);
    const none = readSettings({ schema: 'efs-settings/1', revision: 1, layout: { tree: -5 } });
    expect(none.status === 'OK' && 'layout' in none.settings).toBe(false);
  });
});
