import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readConfig } from '../../apps/web/src/platform/settings/model.ts';
import { issueText, PRESETS, type SiteOptions, siteFiles } from './network-site.ts';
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
        swap: {
          url: 'https://evm-playground.testnet5.stages.humanode.io/swap/native-to-evm',
          label: 'Humanode EVM playground: swap HMND to eHMND',
        },
      },
    });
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
