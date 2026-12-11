import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import type { EffectiveNetwork } from '../platform/settings/model.ts';
import { openReader, siteLensOf, withLensList } from './reader.ts';

const BASE = 'https://site.example/app/';

/** The SDK's recorded deployment's ledger: the core a network names (it moves when the contracts do). */
const FIXTURE_CORE = (
  JSON.parse(
    readFileSync(
      `${dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'))}/fixtures/rpc/deployment.json`,
      'utf8',
    ),
  ) as { ledger: string }
).ledger.toLowerCase();

function network(deployment = 'deployments/testnet.json'): EffectiveNetwork {
  return {
    definition: {
      id: 'testnet',
      label: 'Testnet',
      chainId: 31337,
      core: FIXTURE_CORE,
      deployment,
      release: 'deployments/testnet-release.json',
      rpcs: [],
      ipfsGateways: [],
      arweaveGateways: [],
      swarmGateways: [],
    },
    rpcs: [{ url: 'https://rpc.example.net/', enabled: true }],
    ipfsGateways: [],
    arweaveGateways: [],
    swarmGateways: [],
    customized: { rpcs: false, gateways: false },
  };
}

const respond = (body: string, status = 200) =>
  vi.fn(
    async () => new Response(body, { status, headers: { 'content-type': 'application/json' } }),
  );

describe('openReader', () => {
  it('fetches the deployment document relative to the site, without credentials', async () => {
    const fetchImpl = respond('{}');
    await openReader(network(), BASE, new AbortController().signal, fetchImpl);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://site.example/app/deployments/testnet.json');
    expect(init).toMatchObject({ credentials: 'omit', redirect: 'error' });
  });

  it('refuses a cross-origin deployment document without requesting it', async () => {
    const fetchImpl = respond('{}');
    const result = await openReader(
      network('https://elsewhere.example/deployment.json'),
      BASE,
      new AbortController().signal,
      fetchImpl,
    );
    expect(result).toEqual({ status: 'DEPLOYMENT_UNAVAILABLE' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports an unreachable, missing or non-JSON document as unavailable', async () => {
    const signal = new AbortController().signal;
    for (const fetchImpl of [
      respond('not found', 404),
      respond('<html>fallback page</html>'),
      vi.fn(async () => {
        throw new TypeError('network down');
      }),
    ]) {
      expect(await openReader(network(), BASE, signal, fetchImpl)).toEqual({
        status: 'DEPLOYMENT_UNAVAILABLE',
      });
    }
  });

  it('lets the SDK fetch publisher https:// locations only when the person opted in', async () => {
    const deployment = readFileSync(
      `${dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'))}/fixtures/rpc/deployment.json`,
      'utf8',
    );
    const signal = new AbortController().signal;
    const net = network();
    const off = await openReader(net, BASE, signal, respond(deployment));
    const on = await openReader(net, BASE, signal, respond(deployment), {
      publisherLocations: true,
    });
    if (off.status !== 'READY' || on.status !== 'READY') throw new Error('expected READY');
    expect(off.efs.gateways.allowSchemes).not.toContain('https');
    expect(off.efs.gateways.allowSchemes).toContain('web3');
    expect(on.efs.gateways.allowSchemes).toContain('https');
    expect(off.efs.gateways.ipfs).toEqual([]);
  });

  it("hands the SDK each carrier's gateways, Swarm's included, and bzz:// as a readable scheme", async () => {
    const deployment = readFileSync(
      `${dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'))}/fixtures/rpc/deployment.json`,
      'utf8',
    );
    const net = network();
    const withBee = {
      ...net,
      // A local Bee: plain http on loopback is the person's own trusted config, no flag needed.
      swarmGateways: [{ url: 'http://127.0.0.1:1633/', enabled: true }],
    };
    const open = await openReader(withBee, BASE, new AbortController().signal, respond(deployment));
    if (open.status !== 'READY') throw new Error('expected READY');
    expect(open.efs.gateways.swarm).toEqual(['http://127.0.0.1:1633']);
    expect(open.efs.gateways.allowSchemes).toContain('bzz');
    // A gateway the person names never widens what a record's own locations may name.
    expect(open.efs.gateways.allowPrivateHosts ?? false).toBe(false);
    expect(open.efs.gateways.allowInsecureHttp ?? false).toBe(false);
  });

  it("refuses a deployment whose ledger isn't the network's core (and one on another chain)", async () => {
    const deployment = readFileSync(
      `${dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'))}/fixtures/rpc/deployment.json`,
      'utf8',
    );
    const signal = new AbortController().signal;
    const other = `0x${'ab'.repeat(20)}`;
    const net = network();
    const wrongCore = {
      ...net,
      definition: { ...net.definition, core: other },
    } as EffectiveNetwork;
    expect(await openReader(wrongCore, BASE, signal, respond(deployment))).toEqual({
      status: 'DEPLOYMENT_MISMATCH',
      field: 'core',
      expected: other,
      actual: FIXTURE_CORE,
    });
    const wrongChain = {
      ...net,
      definition: { ...net.definition, chainId: 1 },
    } as EffectiveNetwork;
    expect(await openReader(wrongChain, BASE, signal, respond(deployment))).toEqual({
      status: 'DEPLOYMENT_MISMATCH',
      field: 'chainId',
      expected: '1',
      actual: '31337',
    });
  });

  it('reports a document the SDK rejects as invalid', async () => {
    const result = await openReader(
      network(),
      BASE,
      new AbortController().signal,
      respond(JSON.stringify({ schema: 'not-a-deployment' })),
    );
    expect(result).toEqual({ status: 'DEPLOYMENT_INVALID' });
  });
});

describe('withLensList', () => {
  const a = `0x${'ab'.repeat(20)}`;
  it("reads the site's lens list first in the deployment's default Lens", () => {
    const doc = { defaultLensPrincipals: ['0x01'], other: 1 };
    const out = withLensList(doc, [a]) as { defaultLensPrincipals: string[]; other: number };
    expect(out.other).toBe(1);
    expect(out.defaultLensPrincipals).toHaveLength(2);
    expect(out.defaultLensPrincipals[1]).toBe('0x01');
    expect(out.defaultLensPrincipals[0]?.toLowerCase()).toContain(a.slice(2));
    // The document itself is left as it was.
    expect(doc.defaultLensPrincipals).toEqual(['0x01']);
  });
  it('leaves the document alone with no list, and hands a non-object on', () => {
    const doc = { defaultLensPrincipals: [] };
    expect(withLensList(doc, undefined)).toBe(doc);
    expect(withLensList(doc, [])).toBe(doc);
    expect(withLensList('x', [a])).toBe('x');
  });
});

describe("the person's own view (lens editor): yours > site > deployment", () => {
  const site = `0x${'ab'.repeat(20)}`;
  const mine = [`0x${'11'.repeat(32)}`, `0x${'22'.repeat(32)}`];
  const doc = { defaultLensPrincipals: ['0x01'] };
  const principals = (out: unknown) =>
    (out as { defaultLensPrincipals: string[] }).defaultLensPrincipals;

  it("replaces this site's whole view: the site's list and the deployment's own", () => {
    expect(principals(withLensList(doc, [site], mine))).toEqual(mine);
    expect(principals(withLensList(doc, undefined, mine))).toEqual(mine);
    // Empty would mean everyone, which no Lens says (the SDK refuses an empty one): the site's view
    // stays.
    expect(principals(withLensList(doc, [site], []))).toEqual(
      principals(withLensList(doc, [site], undefined)),
    );
  });

  it("without one, the site's list then the deployment's; without that, the deployment's", () => {
    const both = principals(withLensList(doc, [site], undefined));
    expect(both).toHaveLength(2);
    expect(both[0]?.toLowerCase()).toContain(site.slice(2));
    expect(both[1]).toBe('0x01');
    expect(principals(withLensList(doc, undefined, undefined))).toEqual(['0x01']);
  });

  it("siteLensOf is this site's view, lowercase and each once, whatever the person chose", () => {
    const out = siteLensOf({ defaultLensPrincipals: ['0xAA', '0xaa'] }, [site]);
    expect(out).toHaveLength(2);
    expect(out[0]).toContain(site.slice(2));
    expect(out[1]).toBe('0xaa');
    expect(siteLensOf('x', [site])).toEqual([]);
  });

  it('opens the SDK with the person’s list as its default Lens, and Reset’s view beside it', async () => {
    const own = [`0x${'f3'.repeat(32)}`];
    const doc = readFileSync(
      `${dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'))}/fixtures/rpc/deployment.json`,
      'utf8',
    );
    const opened = await openReader(
      { ...network(), myLens: own },
      BASE,
      new AbortController().signal,
      respond(doc),
    );
    expect(opened.status).toBe('READY');
    if (opened.status !== 'READY') return;
    expect(opened.efs.lens.default.principals.map((p) => p.toLowerCase())).toEqual(own);
    const deployment = (JSON.parse(doc) as { defaultLensPrincipals: string[] })
      .defaultLensPrincipals;
    expect(opened.siteLens).toEqual(deployment.map((p) => p.toLowerCase()));
    expect(opened).not.toHaveProperty('myLensTooLong');
  });

  it("reads this site's view, and says so, while the person's list is longer than a view holds", async () => {
    const doc = readFileSync(
      `${dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'))}/fixtures/rpc/deployment.json`,
      'utf8',
    );
    const ids = (n: number) =>
      Array.from({ length: n }, (_, i) => `0x${(i + 1).toString(16).padStart(64, '0')}`);
    // 62 fits (the reader's 64 less you and the owner); 63 and 64 the SDK would open, but every
    // place read would be refused; 65 the SDK refuses at once (LIMIT). None is ever read.
    for (const n of [62, 63, 64, 65]) {
      const opened = await openReader(
        { ...network(), myLens: ids(n) },
        BASE,
        new AbortController().signal,
        respond(doc),
      );
      expect(opened.status).toBe('READY');
      if (opened.status !== 'READY') return;
      const read = opened.efs.lens.default.principals.map((p) => p.toLowerCase());
      if (n === 62) {
        expect(read).toEqual(ids(62));
        expect(opened).not.toHaveProperty('myLensTooLong');
        continue;
      }
      expect(read).toEqual(opened.siteLens);
      expect(opened.myLensTooLong).toEqual({ list: ids(n), cap: 62, max: 64 });
    }
  });
});
