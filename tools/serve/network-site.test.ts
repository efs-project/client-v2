import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SETTINGS,
  effectiveCountNetworks,
  readConfig,
} from '../../apps/web/src/platform/settings/model.ts';
import {
  COUNT_PRESETS,
  countNetworkFromArgs,
  issueText,
  PRESETS,
  SITE_ARGS,
  type SiteOptions,
  siteFiles,
  siteFilesFromArgs,
} from './network-site.ts';
import { serveStatic } from './static-serve.ts';

const LEDGER = `0x${'Ab'.repeat(20)}`;
const sepolia = (deployment: unknown, extra: Partial<SiteOptions> = {}): SiteOptions => ({
  id: 'sepolia',
  ...PRESETS.sepolia,
  deployment: JSON.stringify(deployment),
  ...extra,
});

describe('network site', () => {
  it("lists Sepolia's uncapped RPC first: PublicNode caps eth_estimateGas below an upload part", () => {
    expect(PRESETS.sepolia.rpcs.map((r) => r.url)).toEqual([
      'https://sepolia.gateway.tenderly.co/',
      'https://ethereum-sepolia-rpc.publicnode.com/',
    ]);
    // Never a committed key: both are public, keyless URLs.
    for (const r of PRESETS.sepolia.rpcs) expect(new URL(r.url).pathname).toBe('/');
  });

  it('writes a config the client accepts, for a document of this chain', () => {
    const result = siteFiles(sepolia({ chainId: 11155111, ledger: LEDGER }));
    if ('error' in result) throw new Error(result.error);
    const read = readConfig(JSON.parse(result.files.get('efs.config.json') ?? ''));
    expect(read.status).toBe('OK');
    if (read.status !== 'OK') return;
    expect(read.issues).toEqual([]);
    expect(read.config.networks[0]).toMatchObject({
      id: 'sepolia',
      label: 'Sepolia',
      chainId: 11155111,
      core: LEDGER.toLowerCase(),
      deployment: 'deployments/sepolia.json',
      testnet: true,
      finalityMinutes: 15,
      nativeCurrency: { name: 'Sepolia Ether', symbol: 'SepETH', decimals: 18 },
    });
    // The document is served byte for byte as given.
    expect(result.files.get('deployments/sepolia.json')).toBe(
      JSON.stringify({ chainId: 11155111, ledger: LEDGER }),
    );
  });

  it('writes Humanode Testnet 5 with its currency and faucet, which the client accepts', () => {
    const result = siteFiles({
      id: 'humanode-testnet5',
      ...PRESETS['humanode-testnet5'],
      deployment: JSON.stringify({ chainId: 14853, ledger: LEDGER }),
    });
    if ('error' in result) throw new Error(result.error);
    const read = readConfig(JSON.parse(result.files.get('efs.config.json') ?? ''));
    if (read.status !== 'OK') throw new Error('config');
    expect(read.issues).toEqual([]);
    expect(read.config.networks[0]).toMatchObject({
      label: 'Humanode Testnet 5',
      chainId: 14853,
      testnet: true,
      nativeCurrency: { name: 'eHMND', symbol: 'eHMND', decimals: 18 },
      faucet: {
        url: 'https://t.me/HumanodeTestnet5FaucetBot',
        label: 'Humanode Testnet 5 faucet (Telegram)',
      },
    });
    // The bot pays an EVM address directly: no swap step is offered.
    expect(read.config.networks[0]?.faucet).not.toHaveProperty('swap');
    expect(read.config.networks[0]).not.toHaveProperty('finalityMinutes');
    expect(read.config.networks[0]?.rpcs.map((r) => r.url)).toEqual([
      'https://explorer-rpc-http.testnet5.stages.humanode.io/',
    ]);
  });

  it('bakes a home link on this network, which the client accepts, and refuses one elsewhere', () => {
    const doc = { chainId: 11155111, ledger: LEDGER };
    for (const [given, home] of [
      ['#sep/~efs/o/0xabc', '#sep/~efs/o/0xabc'],
      ['sep/~efs/o/0xabc', '#sep/~efs/o/0xabc'],
      // The default network's head is left out; the retired #/r/… is a plain path now.
      ['#/humanode/', '#/humanode/'],
      ['#/r/sepolia/notes/', '#/r/sepolia/notes/'],
    ] as const) {
      const result = siteFiles(sepolia(doc, { home: given }));
      if ('error' in result) throw new Error(result.error);
      const read = readConfig(JSON.parse(result.files.get('efs.config.json') ?? ''));
      expect(read.status === 'OK' && read.config.home).toBe(home);
      expect(read.status === 'OK' && read.config.networks[0]?.shortName).toBe('sep');
      expect(read.status === 'OK' && read.issues).toEqual([]);
    }
    for (const bad of ['#14853/~efs/o/0xabc', 'humanode/', '#sep/a b'])
      expect(siteFiles(sepolia(doc, { home: bad }))).toMatchObject({
        error: expect.stringContaining('--home'),
      });
  });

  it("bakes the site's lens list and OS maintainer, which the client reads", () => {
    const doc = { chainId: 11155111, ledger: LEDGER };
    const a = `0x${'Ab'.repeat(20)}`;
    const b = `0x${'cd'.repeat(20)}`;
    const result = siteFiles(sepolia(doc, { lensList: [a, b, a], osMaintainer: b }));
    if ('error' in result) throw new Error(result.error);
    const read = readConfig(JSON.parse(result.files.get('efs.config.json') ?? ''));
    expect(read.status === 'OK' && read.config.networks[0]?.lensList).toEqual([a.toLowerCase(), b]);
    expect(read.status === 'OK' && read.config.networks[0]?.osMaintainer).toBe(b);
    expect(read.status === 'OK' && read.issues).toEqual([]);
    expect(siteFiles(sepolia(doc, { lensList: ['nope'] }))).toMatchObject({
      error: expect.stringContaining('--lens-list'),
    });
    expect(siteFiles(sepolia(doc, { osMaintainer: 'nope' }))).toMatchObject({
      error: expect.stringContaining('--os-maintainer'),
    });
    expect(siteFiles(sepolia(doc, { lensList: [] }))).toMatchObject({
      error: expect.stringContaining('--lens-list is empty'),
    });
    // Past the client's cap: refused here, as the client would refuse the config.
    const many = Array.from({ length: 65 }, (_, i) => `0x${i.toString(16).padStart(40, '0')}`);
    expect(siteFiles(sepolia(doc, { lensList: many }))).toMatchObject({
      error: expect.stringContaining('networks.0.lensList'),
    });
  });

  it('bakes delivery (--stable-origin, --isolated-copy), each only when given, through the client’s reader', () => {
    const doc = { chainId: 11155111, ledger: LEDGER };
    const configText = (extra: Partial<SiteOptions>) => {
      const result = siteFiles(sepolia(doc, extra));
      if ('error' in result) throw new Error(result.error);
      return result.files.get('efs.config.json') ?? '';
    };
    const delivered = (extra: Partial<SiteOptions>) => {
      const read = readConfig(JSON.parse(configText(extra)));
      if (read.status !== 'OK') throw new Error(read.status);
      expect(read.issues).toEqual([]);
      return { raw: JSON.parse(configText(extra)).delivery, read: read.config.delivery };
    };
    const origin = 'https://efs.example';
    const copy = 'https://write.efs.example/app/';
    expect(delivered({ delivery: { stableOrigin: origin } })).toEqual({
      raw: { stableOrigin: origin },
      read: { stableOrigin: origin },
    });
    expect(delivered({ delivery: { isolatedCopy: copy } })).toEqual({
      raw: { isolatedCopy: copy },
      read: { isolatedCopy: copy },
    });
    expect(delivered({ delivery: { stableOrigin: origin, isolatedCopy: copy } })).toEqual({
      raw: { stableOrigin: origin, isolatedCopy: copy },
      read: { stableOrigin: origin, isolatedCopy: copy },
    });
    // An origin exactly: one with a path is refused, naming the flag and the client's reason.
    expect(siteFiles(sepolia(doc, { delivery: { stableOrigin: `${origin}/app/` } }))).toEqual({
      error:
        'The client would not take this config: --stable-origin: delivery.stableOrigin (invalidValue).',
    });
    expect(siteFiles(sepolia(doc, { delivery: { isolatedCopy: 'not a url' } }))).toEqual({
      error:
        'The client would not take this config: --isolated-copy: delivery.isolatedCopy (invalidValue).',
    });
    // The game player's origin: https, or http on this computer; never the site's own.
    const player = 'https://play.efs.example';
    expect(delivered({ delivery: { stableOrigin: origin, playerOrigin: player } })).toEqual({
      raw: { stableOrigin: origin, playerOrigin: player },
      read: { stableOrigin: origin, playerOrigin: player },
    });
    expect(delivered({ delivery: { playerOrigin: 'http://localhost:5173' } }).read).toEqual({
      playerOrigin: 'http://localhost:5173',
    });
    for (const bad of ['http://play.efs.example', `${player}/player.html`, 'http://[::1]:5173']) {
      expect(siteFiles(sepolia(doc, { delivery: { playerOrigin: bad } }))).toEqual({
        error:
          'The client would not take this config: --player-origin: delivery.playerOrigin (invalidValue).',
      });
    }
    expect(
      siteFiles(sepolia(doc, { delivery: { stableOrigin: origin, playerOrigin: origin } })),
    ).toMatchObject({ error: expect.stringContaining("--player-origin is the site's own origin") });
    // The video player, by name only (--video-frame youtube-nocookie).
    expect(delivered({ delivery: { videoFrame: 'youtube-nocookie' } })).toEqual({
      raw: { videoFrame: 'youtube-nocookie' },
      read: { videoFrame: 'youtube-nocookie' },
    });
    for (const bad of ['youtube', 'https://www.youtube-nocookie.com', '']) {
      expect(siteFiles(sepolia(doc, { delivery: { videoFrame: bad } }))).toEqual({
        error:
          'The client would not take this config: --video-frame: delivery.videoFrame (invalidValue).',
      });
    }
    // With neither, the config's bytes are exactly as before: no delivery block.
    const before = configText({});
    expect(before).not.toContain('delivery');
    expect(configText({ delivery: {} })).toBe(before);
  });

  it('takes --stable-origin and --isolated-copy on the command line (site:bake and serve:network)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'efs-delivery-'));
    const deployment = join(dir, 'efs-deployment.json');
    writeFileSync(deployment, JSON.stringify({ chainId: 11155111, ledger: LEDGER }));
    const configFor = (extra: string[]) => {
      const { values } = parseArgs({
        args: ['--network', 'sepolia', '--deployment', deployment, ...extra],
        options: SITE_ARGS,
      });
      return JSON.parse(siteFilesFromArgs(values).files.get('efs.config.json') ?? '');
    };
    expect(
      configFor(['--stable-origin', 'https://efs.example', '--isolated-copy', 'https://w.example/'])
        .delivery,
    ).toEqual({ stableOrigin: 'https://efs.example', isolatedCopy: 'https://w.example/' });
    expect(configFor([])).not.toHaveProperty('delivery');
    expect(configFor(['--video-frame', 'youtube-nocookie']).delivery).toEqual({
      videoFrame: 'youtube-nocookie',
    });
    expect(() => configFor(['--stable-origin', 'https://efs.example/app'])).toThrow(
      '--stable-origin: delivery.stableOrigin (invalidValue)',
    );
  });

  // The dev launcher takes an http gateway on this computer (tools/dev/ipfs-gateways.ts); a public
  // build never gets one: site:bake and serve:network take no gateway, and write no gateway list.
  it('takes no gateway (site:bake and serve:network): a public build has only the https defaults', () => {
    const dir = mkdtempSync(join(tmpdir(), 'efs-gateways-'));
    const deployment = join(dir, 'efs-deployment.json');
    writeFileSync(deployment, JSON.stringify({ chainId: 11155111, ledger: LEDGER }));
    const base = ['--network', 'sepolia', '--deployment', deployment];
    // The bake's options (bake-site.ts main: SITE_ARGS with --dist, --out, --sums) and serve's.
    const bake = { ...SITE_ARGS, dist: { type: 'string' }, out: { type: 'string' } } as const;
    for (const options of [SITE_ARGS, bake])
      for (const flag of ['--ipfs-gateway', '--ipfs-gateways', '--gateway'])
        expect(() =>
          parseArgs({ args: [...base, flag, 'http://127.0.0.1:8080'], options }),
        ).toThrow(/Unknown option/);
    const { values } = parseArgs({ args: [...base, '--out', join(dir, 'site')], options: bake });
    const config = JSON.parse(siteFilesFromArgs(values).files.get('efs.config.json') ?? '');
    for (const key of ['ipfsGateways', 'arweaveGateways', 'swarmGateways'])
      expect(config.networks[0]).not.toHaveProperty(key);
    const read = readConfig(config);
    if (read.status !== 'OK') throw new Error(read.status);
    const network = read.config.networks[0];
    if (!network) throw new Error('no network');
    const urls = [network.ipfsGateways, network.arweaveGateways, network.swarmGateways]
      .flat()
      .map((g) => g.url);
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(new URL(url).protocol, url).toBe('https:');
  });

  it("refuses every value the client's reader refuses, with the client's own reason (PM 2026-12-10)", () => {
    const doc = { chainId: 11155111, ledger: LEDGER };
    const good = siteFiles(sepolia(doc));
    if ('error' in good) throw new Error(good.error);
    const base = JSON.parse(good.files.get('efs.config.json') ?? '');
    const address = (i: number) => `0x${i.toString(16).padStart(40, '0')}`;
    const many = Array.from({ length: 65 }, (_, i) => address(i + 1));
    /** The client's reading of the baked config with one field set to `value`. */
    const client = (field: 'home' | 'lensList' | 'osMaintainer', value: unknown) => {
      const config = structuredClone(base);
      if (field === 'home') config.home = value;
      else config.networks[0][field] = value;
      return readConfig(config);
    };
    const table: readonly [Partial<SiteOptions>, 'home' | 'lensList' | 'osMaintainer', unknown][] =
      [
        [{ home: '#14853/~efs/o/0xabc' }, 'home', '#14853/~efs/o/0xabc'],
        [{ home: '#sep/a b' }, 'home', '#sep/a b'],
        [{ home: 'humanode/' }, 'home', '#humanode/'],
        [{ home: '#sep' }, 'home', '#sep'],
        [{ home: `#/${'a'.repeat(8200)}` }, 'home', `#/${'a'.repeat(8200)}`],
        [{ lensList: ['nope'] }, 'lensList', ['nope']],
        [{ lensList: [`${LEDGER}ff`] }, 'lensList', [`${LEDGER}ff`]],
        [{ lensList: [LEDGER, '0x12'] }, 'lensList', [LEDGER.toLowerCase(), '0x12']],
        [{ lensList: many }, 'lensList', many],
        [{ osMaintainer: 'nope' }, 'osMaintainer', 'nope'],
        [{ osMaintainer: '0x12' }, 'osMaintainer', '0x12'],
        [{ osMaintainer: '' }, 'osMaintainer', ''],
      ];
    for (const [given, field, value] of table) {
      const read = client(field, value);
      const issues = read.status === 'ABSENT' ? [] : read.issues;
      expect(
        issues.length,
        `the client refuses ${field} ${String(value).slice(0, 40)}`,
      ).toBeGreaterThan(0);
      expect(siteFiles(sepolia(doc, given))).toEqual({
        error: `The client would not take this config: ${issues.map(issueText).join(', ')}.`,
      });
    }
    // The flag is named beside the client's reason.
    expect(siteFiles(sepolia(doc, { lensList: many }))).toMatchObject({
      error: expect.stringContaining('--lens-list: networks.0.lensList (invalidValue)'),
    });
    // What the client takes, the bake takes: a chain number for the head, any case of an address.
    for (const given of [
      { home: '#11155111/~efs/o/0xabc' },
      { lensList: [LEDGER, LEDGER.toLowerCase()] },
      { osMaintainer: LEDGER },
    ] satisfies Partial<SiteOptions>[])
      expect(siteFiles(sepolia(doc, given))).not.toHaveProperty('error');
  });

  it('refuses a document for another chain, one that is not JSON, and one with no core', () => {
    expect(siteFiles(sepolia({ chainId: 31337, ledger: LEDGER }))).toEqual({
      error: 'The deployment document is for chain 31337, not Sepolia (11155111).',
    });
    expect(siteFiles({ ...sepolia({}), deployment: '{' })).toEqual({
      error: 'The deployment document is not JSON.',
    });
    expect(siteFiles(sepolia({ chainId: 11155111 }))).toMatchObject({
      error: expect.stringMatching(/No core address/),
    });
    expect(siteFiles(sepolia({ chainId: 11155111 }, { core: LEDGER }))).not.toHaveProperty('error');
  });

  describe('the count network (PM 2026-12-10: the real demo counts on Humanode mainnet)', () => {
    const doc = { chainId: 14853, ledger: LEDGER };
    const testnet5 = (extra: Partial<SiteOptions> = {}): SiteOptions => ({
      id: 'humanode-testnet5',
      ...PRESETS['humanode-testnet5'],
      deployment: JSON.stringify(doc),
      ...extra,
    });
    const configOf = (result: ReturnType<typeof siteFiles>) => {
      if ('error' in result) throw new Error(result.error);
      const read = readConfig(JSON.parse(result.files.get('efs.config.json') ?? ''));
      if (read.status !== 'OK') throw new Error(read.status);
      return read;
    };

    it("bakes Humanode mainnet as countNetworks, the SDK's name, Humanode's RPC; the client takes it", () => {
      expect(COUNT_PRESETS['humanode-mainnet']).toMatchObject({ chainId: 5234, label: 'Humanode' });
      const read = configOf(
        siteFiles(testnet5({ countNetwork: COUNT_PRESETS['humanode-mainnet'] })),
      );
      expect(read.issues).toEqual([]);
      expect(read.config.countNetworks).toEqual([
        {
          id: 'humanode-mainnet',
          label: 'Humanode',
          chainId: 5234,
          rpcs: [
            {
              url: 'https://explorer-rpc-http.mainnet.stages.humanode.io/',
              label: 'Humanode',
              enabled: true,
            },
          ],
          nativeCurrency: { name: 'eHMND', symbol: 'eHMND', decimals: 18 },
        },
      ]);
      // Without one, no countNetworks at all.
      expect(configOf(siteFiles(testnet5())).config.countNetworks).toBeUndefined();
    });

    it("refuses a count network on the site's own chain", () => {
      const own = { ...COUNT_PRESETS['humanode-mainnet'], chainId: 14853 };
      expect(siteFiles(testnet5({ countNetwork: own }))).toEqual({
        error: expect.stringContaining("The count network is this site's own chain (14853)"),
      });
    });

    it("refuses a real network's id with an RPC on this machine (count-chain.ts's rule)", () => {
      for (const url of ['http://127.0.0.1:8545/', 'http://localhost:8545/', 'http://a.localhost/'])
        expect(
          siteFiles(
            testnet5({ countNetwork: { ...COUNT_PRESETS['humanode-mainnet'], rpcs: [{ url }] } }),
          ),
        ).toEqual({
          error: expect.stringMatching(
            /^--count-rpc is on this machine: chain 5234 is a real network/,
          ),
        });
      // One local RPC among public ones is still on this machine.
      const mixed = {
        ...COUNT_PRESETS['humanode-mainnet'],
        rpcs: [...COUNT_PRESETS['humanode-mainnet'].rpcs, { url: 'http://127.0.0.1:8545/' }],
      };
      expect(siteFiles(testnet5({ countNetwork: mixed }))).toHaveProperty('error');
      // A local count chain with a dev id (demo:humanode:two-chains) is baked.
      const standIn = {
        id: 'humanode-local',
        label: 'Humanode (Local)',
        chainId: 3_133_702,
        rpcs: [{ url: 'http://127.0.0.1:8547/' }],
      };
      expect(configOf(siteFiles(testnet5({ countNetwork: standIn }))).issues).toEqual([]);
    });

    it('refuses a count network with no RPC, and one the client would refuse', () => {
      const none = { ...COUNT_PRESETS['humanode-mainnet'], rpcs: [] };
      expect(siteFiles(testnet5({ countNetwork: none }))).toEqual({
        error: 'The count network has no RPC: pass --count-rpc.',
      });
      // The client's reader: an id the files network already has.
      const same = { ...COUNT_PRESETS['humanode-mainnet'], id: 'humanode-testnet5' };
      expect(siteFiles(testnet5({ countNetwork: same }))).toEqual({
        error: expect.stringContaining('--count-network: countNetworks.0 (malformed)'),
      });
    });

    it('reads the count network from the command line: a preset, each field, or every field', () => {
      expect(countNetworkFromArgs({})).toBeUndefined();
      expect(countNetworkFromArgs({ 'count-network': 'humanode-mainnet' })).toEqual(
        COUNT_PRESETS['humanode-mainnet'],
      );
      expect(
        countNetworkFromArgs({
          'count-network': 'humanode-mainnet',
          'count-rpc': ['https://a/', 'https://b/'],
        })?.rpcs,
      ).toEqual([{ url: 'https://a/' }, { url: 'https://b/' }]);
      expect(
        countNetworkFromArgs({
          'count-id': 'other',
          'count-chain-id': '7',
          'count-label': 'Other',
          'count-rpc': ['https://rpc.example/'],
          'count-currency': 'Other Coin:OC',
        }),
      ).toEqual({
        id: 'other',
        label: 'Other',
        chainId: 7,
        rpcs: [{ url: 'https://rpc.example/' }],
        nativeCurrency: { name: 'Other Coin', symbol: 'OC', decimals: 18 },
      });
      expect(() => countNetworkFromArgs({ 'count-chain-id': '7' })).toThrow(/every one of/);
      expect(() => countNetworkFromArgs({ 'count-network': 'nope' })).toThrow(
        /Unknown --count-network nope; known: humanode-mainnet/,
      );
    });

    it("bakes the guide's live command into a config that gives the page a reader for 5234", () => {
      const guide = readFileSync(
        new URL('../../docs/design/humanode-rehearsal.md', import.meta.url),
        'utf8',
      );
      const line = guide
        .split('\n')
        .find((l) => l.startsWith('pnpm site:bake') && l.includes('--count-network'));
      if (!line) throw new Error("the guide's live bake command is missing");
      const dir = mkdtempSync(join(tmpdir(), 'efs-live-bake-'));
      writeFileSync(join(dir, 'efs-deployment.json'), JSON.stringify(doc));
      const editorA = `0x${'a1'.repeat(20)}`;
      const editorB = `0x${'b2'.repeat(20)}`;
      // The command's own words, its placeholders filled; quotes are the shell's.
      const args = line
        .replace('0x<editor A>', editorA)
        .replace('0x<editor B>', editorB)
        .replaceAll("'", '')
        .split(' ')
        .slice(2)
        .map((a) => (a === 'efs-deployment.json' ? join(dir, a) : a));
      const { values } = parseArgs({ args, options: { ...SITE_ARGS, out: { type: 'string' } } });
      const { files } = siteFilesFromArgs(values);
      const read = readConfig(JSON.parse(files.get('efs.config.json') ?? ''));
      if (read.status !== 'OK') throw new Error(read.status);
      expect(read.issues).toEqual([]);
      expect(read.config.networks.map((n) => n.chainId)).toEqual([14853]);
      expect(read.config.home).toBe('#/humanode/');
      expect(read.config.networks[0]?.lensList).toEqual([editorA, editorB]);
      const counts = effectiveCountNetworks(read.config, DEFAULT_SETTINGS, 14853);
      expect(counts).toHaveLength(1);
      expect(counts[0]?.definition.chainId).toBe(5234);
      expect(counts[0]?.rpcs.map((r) => r.url)).toEqual([
        'https://explorer-rpc-http.mainnet.stages.humanode.io/',
      ]);
    });
  });

  it('serves the overlay from memory and the build from disk, under a prefix', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'efs-site-'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html>');
    writeFileSync(join(dir, 'efs.config.json'), '{"networks":[]}');
    const overlay = new Map([['efs.config.json', '{"overlaid":true}']]);
    const { server, url } = await serveStatic({
      dir,
      prefix: '/x/',
      port: 0,
      host: '127.0.0.1',
      overlay,
    });
    try {
      expect(await (await fetch(`${url}efs.config.json`)).json()).toEqual({ overlaid: true });
      expect(await (await fetch(url)).text()).toBe('<!doctype html>');
      expect((await fetch(`${url}deployments/missing.json`)).status).toBe(404);
    } finally {
      server.close();
    }
  });
});
