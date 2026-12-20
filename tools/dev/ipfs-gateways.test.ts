import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { checkEndpoint, readConfig } from '../../apps/web/src/platform/settings/model.ts';
import { parseSeed, rawCidOf, type Seed } from '../seed/content.ts';
import { SeedStop } from '../seed/engine.ts';
import {
  chooseExternals,
  devGatewayOrigins,
  IPFS_GATEWAY_ENV,
  ipfsGatewayConfig,
  ipfsGatewaysFrom,
  LEDGER_TEXT_MAX,
  markdownOnLedgerWithoutGateway,
  runLeavingOutExternals,
  wholeShelves,
} from './ipfs-gateways.ts';

const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n]);
const pictures: Record<string, Uint8Array> = { 'x.jpg': jpeg(1), 'y.jpg': jpeg(2) };
const cidOf = (b: Uint8Array) => rawCidOf(createHash('sha256').update(b).digest());
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString('base64');
const seed = parseSeed(
  {
    schema: 'efs-seed/1',
    curators: { a: { name: 'One' }, b: { name: 'Two' } },
    steps: [
      { id: 'gallery', by: 'a', do: 'path', words: ['gallery'] },
      {
        id: 'own',
        by: 'a',
        do: 'file',
        in: 'gallery',
        name: 'own.png',
        text: 'own.png',
        mediaType: 'image/png',
      },
      ...['x', 'y'].map((n) => ({
        id: `tp-${n}`,
        by: 'a',
        do: 'external',
        in: 'gallery',
        name: `${n}.jpg`,
        mediaType: 'image/jpeg',
        file: `${n}.jpg`,
        locator: `ipfs://${cidOf(pictures[`${n}.jpg`] as Uint8Array)}`,
      })),
      { id: 'mark', by: 'a', do: 'mark', words: ['gallery'] },
    ],
  },
  (f) => (f === 'own.png' ? PNG : Buffer.from(pictures[f] as Uint8Array).toString('base64')),
);

describe('--ipfs-gateway (the local demo)', () => {
  it('takes repeated flags and the environment, as https origins, once each', () => {
    expect(
      ipfsGatewaysFrom(
        [
          'start',
          '--humanode',
          '--ipfs-gateway',
          'https://a.example',
          '--ipfs-gateway=https://b.example/',
        ],
        { [IPFS_GATEWAY_ENV]: 'https://c.example, https://a.example' },
      ),
    ).toEqual(['https://a.example', 'https://b.example', 'https://c.example']);
    expect(ipfsGatewaysFrom(['start'], {})).toEqual([]);
  });

  it('takes http on this computer (a local Kubo), as the client does, and puts it in the config', () => {
    const local = ipfsGatewaysFrom(
      ['--ipfs-gateway', 'http://127.0.0.1:8080', '--ipfs-gateway=http://localhost:8080/'],
      { [IPFS_GATEWAY_ENV]: 'http://kubo.localhost:8080' },
    );
    expect(local).toEqual([
      'http://127.0.0.1:8080',
      'http://localhost:8080',
      'http://kubo.localhost:8080',
    ]);
    // The dev network as dev.ts devConfig writes it (dev.ts runs its command on import, so its
    // fields are copied here; the gateways come from the same ipfsGatewayConfig), read by the
    // client's own config loader (efs-config/1): every gateway kept, none dropped with an issue.
    const read = readConfig({
      schema: 'efs-config/1',
      defaultNetwork: 'dev',
      networks: [
        {
          id: 'dev',
          label: 'Local dev chain 31337',
          chainId: 31337,
          core: `0x${'ab'.repeat(20)}`,
          deployment: 'deployments/dev.json',
          release: 'deployments/dev-release.json',
          rpcs: [{ url: 'http://127.0.0.1:8545', label: 'Local anvil' }],
          testnet: true,
          ...ipfsGatewayConfig(local),
        },
      ],
    });
    if (read.status !== 'OK') throw new Error(read.status);
    expect(read.issues).toEqual([]);
    expect(read.config.networks[0]?.ipfsGateways.map((g) => g.url)).toEqual([
      'http://127.0.0.1:8080/',
      'http://localhost:8080/',
      'http://kubo.localhost:8080/',
    ]);
  });

  it('refuses http on another computer, IPv6 [::1] (as the client does), a path, and a flag with no value', () => {
    for (const g of ['http://a.example', 'http://192.168.1.2:8080'])
      expect(() => ipfsGatewaysFrom(['--ipfs-gateway', g], {}), g).toThrow(
        /is http on another computer: http is taken only on this computer \(localhost, 127\.0\.0\.1 or a name ending in \.localhost\); elsewhere, give an https origin\./,
      );
    expect(() => ipfsGatewaysFrom(['--ipfs-gateway', 'http://[::1]:8080'], {})).toThrow(
      /"http:\/\/\[::1\]:8080" is an IPv6 address, which the page's CSP can't name: use http:\/\/127\.0\.0\.1:8080/,
    );
    expect(() => ipfsGatewaysFrom(['--ipfs-gateway', 'https://a.example/ipfs'], {})).toThrow(
      /no path/,
    );
    expect(() => ipfsGatewaysFrom(['--ipfs-gateway', 'http://127.0.0.1:8080/ipfs'], {})).toThrow(
      /no path/,
    );
    expect(() => ipfsGatewaysFrom(['--ipfs-gateway', 'ftp://a.example'], {})).toThrow(
      /must be an https origin, or http on this computer \(loopback\)/,
    );
    expect(() => ipfsGatewaysFrom(['--ipfs-gateway'], {})).toThrow(
      /needs an https origin, or http on this computer \(loopback\)/,
    );
  });

  it('never repeats a user name or password it refuses', () => {
    for (const g of ['https://u:secret@a.example', 'http://u:secret@127.0.0.1:8080']) {
      let message = '';
      try {
        ipfsGatewaysFrom(['--ipfs-gateway', g], {});
      } catch (e) {
        message = (e as Error).message;
      }
      expect(message, g).toMatch(/carries a user name or password/);
      expect(message, g).not.toMatch(/secret/);
    }
  });

  // One rule, the client's: devGatewayOrigins calls settings/model.ts checkEndpoint, and this
  // holds it to the client on the same vectors (accepted exactly when the client accepts).
  it("accepts exactly the gateways the client's Settings accepts", () => {
    for (const g of [
      'http://127.0.0.1:8080',
      'http://localhost:8080',
      'http://foo.localhost:8080',
      'http://[::1]:8080',
      'http://192.168.1.2:8080',
      'http://example.com',
      'https://example.com',
      'https://user:pass@example.com',
      'http://user:pass@127.0.0.1:8080',
      'ftp://example.com',
    ]) {
      const client = checkEndpoint(g, 'gateway').status === 'VALID';
      let dev = true;
      try {
        devGatewayOrigins([g]);
      } catch {
        dev = false;
      }
      expect(dev, g).toBe(client);
    }
    expect(devGatewayOrigins(['http://127.0.0.1:8080/', 'https://example.com'])).toEqual([
      'http://127.0.0.1:8080',
      'https://example.com',
    ]);
  });

  it('lists exactly the given gateways in the config, or leaves the config as it was', () => {
    expect(ipfsGatewayConfig(['https://a.example', 'https://b.example:8443'])).toEqual({
      ipfsGateways: [
        { url: 'https://a.example/', label: 'a.example' },
        { url: 'https://b.example:8443/', label: 'b.example:8443' },
      ],
    });
    expect(ipfsGatewayConfig([])).toEqual({});
  });
});

describe('which IPFS pictures the launcher seeds', () => {
  it('with no gateway: none, reading nothing, in one line saying what the folder shows', async () => {
    const readBack = vi.fn();
    const { seed: kept, lines } = await chooseExternals(seed, [], readBack);
    expect(kept.steps.map((s) => s.id)).toEqual(['gallery', 'own', 'mark']);
    expect(lines).toEqual([
      '2 IPFS pictures skipped: not pinned / no gateway given (--ipfs-gateway). The folder shows its 1 on-chain pictures only.',
    ]);
    expect(readBack).not.toHaveBeenCalled();
  });

  it('with a gateway: those it serves exactly, saying which it left out', async () => {
    const readBack = vi.fn(async (s: { id: string }) => ({
      status: s.id === 'tp-x' ? 'VERIFIED' : 'UNAVAILABLE',
    }));
    const { seed: kept, lines } = await chooseExternals(seed, ['https://a.example'], readBack);
    expect(kept.steps.map((s) => s.id)).toEqual(['gallery', 'own', 'tp-x', 'mark']);
    expect(lines).toEqual([
      'IPFS picture y.jpg skipped: https://a.example did not serve exactly its bytes (UNAVAILABLE).',
    ]);
  });

  it('reads each external step back exactly once, whatever each answers (and says why)', async () => {
    const readBack = vi.fn(async (s: { id: string }) => {
      if (s.id === 'tp-x') throw new Error('fetch failed');
      return {
        status: 'UNAVAILABLE',
        attempts: [{ location: 'https://a.example', outcome: 'FAILED', detail: 'HTTP 429' }],
      };
    });
    const { seed: kept, lines } = await chooseExternals(seed, ['https://a.example'], readBack);
    expect(readBack).toHaveBeenCalledTimes(2);
    expect(readBack.mock.calls.map(([s]) => s.id)).toEqual(['tp-x', 'tp-y']);
    expect(kept.steps.map((s) => s.id)).toEqual(['gallery', 'own', 'mark']);
    expect(lines).toEqual([
      'IPFS picture x.jpg skipped: https://a.example did not serve exactly its bytes (the read failed: fetch failed).',
      'IPFS picture y.jpg skipped: https://a.example did not serve exactly its bytes (UNAVAILABLE [https://a.example: FAILED (HTTP 429)]).',
    ]);
  });

  it('a pack with no external step is handed over as it is', async () => {
    const plain = { ...seed, steps: seed.steps.filter((s) => s.do !== 'external') };
    expect(await chooseExternals(plain, [], vi.fn())).toEqual({
      seed: plain,
      lines: [],
      refused: new Set(),
    });
  });
});

describe('a pack whose external steps the engine refuses: at most two runs, never one per file', () => {
  const ids = (s: Seed) => s.steps.map((x) => x.id);

  it('runs once when the engine takes the pack', async () => {
    const run = vi.fn(async () => 'ok');
    expect(
      await runLeavingOutExternals(
        seed,
        run,
        () => false,
        () => {},
      ),
    ).toBe('ok');
    expect(run).toHaveBeenCalledOnce();
  });

  it('a refusal leaves out every external step not yet done, named, and runs the rest once more', async () => {
    const done = new Set(['gallery', 'own', 'tp-x']);
    const said: string[] = [];
    const run = vi.fn(async (s: Seed) => {
      if (run.mock.calls.length === 1)
        throw new SeedStop('[4/5] tp-y (external, curator a): its address did not read back');
      return ids(s);
    });
    const out = await runLeavingOutExternals(
      seed,
      run,
      (id) => done.has(id),
      (l) => said.push(l),
    );
    expect(run).toHaveBeenCalledTimes(2);
    expect(out).toEqual(['gallery', 'own', 'tp-x', 'mark']);
    expect(said).toEqual([
      'IPFS read-back refused while seeding: [4/5] tp-y (external, curator a): its address did not read back',
      'IPFS file y.jpg left out: not read back again this run; nothing was sent for it.',
    ]);
  });

  it("a second refusal is the pack's failure: no third run", async () => {
    const run = vi.fn(async () => {
      throw new SeedStop('refused');
    });
    await expect(
      runLeavingOutExternals(
        seed,
        run,
        () => false,
        () => {},
      ),
    ).rejects.toThrow('refused');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('a stop with no external step left, or not a SeedStop, is not retried', async () => {
    const stop = vi.fn(async () => {
      throw new SeedStop('a vote was refused');
    });
    await expect(
      runLeavingOutExternals(
        seed,
        stop,
        () => true,
        () => {},
      ),
    ).rejects.toThrow('a vote was refused');
    expect(stop).toHaveBeenCalledOnce();
    const bug = vi.fn(async () => {
      throw new Error('bug');
    });
    await expect(
      runLeavingOutExternals(
        seed,
        bug,
        () => false,
        () => {},
      ),
    ).rejects.toThrow('bug');
    expect(bug).toHaveBeenCalledOnce();
  });
});

describe('the starter shelf on a local chain with no gateway: Markdown on the ledger', () => {
  const small = new TextEncoder().encode('# Small\n\nhttps://example.org/\n');
  const big = new TextEncoder().encode(`# Big\n\n${'x'.repeat(LEDGER_TEXT_MAX)}\n`);
  const files: Record<string, Uint8Array> = { 's.md': small, 'b.md': big, 'x.jpg': jpeg(1) };
  const md = (id: string, file: string, bytes: Uint8Array, mediaType = 'text/markdown') => ({
    id,
    by: 'a',
    do: 'external',
    in: 'shelf',
    name: file,
    mediaType,
    file,
    locator: `ipfs://${cidOf(bytes)}`,
  });
  const shelf = parseSeed(
    {
      schema: 'efs-seed/1',
      curators: { a: { name: 'One' }, b: { name: 'Two' } },
      steps: [
        { id: 'shelf', by: 'a', do: 'path', words: ['shelf'] },
        md('s', 's.md', small),
        md('b', 'b.md', big),
        md('x', 'x.jpg', files['x.jpg'] as Uint8Array, 'image/jpeg'),
      ],
    },
    (f) => {
      const b = files[f];
      if (!b) throw new Error(`${f}: not found`);
      return Buffer.from(b).toString('base64');
    },
  );

  it('puts Markdown up to 16 KiB on the ledger, the same bytes, and names what it skipped', () => {
    const { seed: s, lines } = markdownOnLedgerWithoutGateway(shelf, []);
    expect(s.steps.map((x) => `${x.id}:${x.do}`)).toEqual(['shelf:path', 's:file', 'x:external']);
    const moved = s.steps[1];
    expect(moved?.do === 'file' && new TextEncoder().encode(moved.text)).toEqual(small);
    expect(lines).toEqual([
      '1 Markdown files put on the ledger instead of IPFS: no gateway given (--ipfs-gateway). Local chain only.',
      '1 Markdown files over 16 KiB skipped (IPFS only, no gateway given): b.md.',
    ]);
  });

  it('with a gateway, changes nothing: every file is read back from IPFS', () => {
    expect(markdownOnLedgerWithoutGateway(shelf, ['https://a.example'])).toEqual({
      seed: shelf,
      lines: [],
    });
  });

  it('then leaves the pictures to chooseExternals, which says "files" when a pack mixes types', async () => {
    const { lines } = await chooseExternals(shelf, [], vi.fn());
    expect(lines[0]).toMatch(/^3 IPFS files skipped/);
  });
});

describe('a shelf goes in whole or not at all (client lead 2026-12-14)', () => {
  const page = (n: string) => new TextEncoder().encode(`# ${n}\n`);
  const bytes: Record<string, Uint8Array> = {
    'h1.md': page('h1'),
    'h2.md': page('h2'),
    'c1.md': page('c1'),
  };
  const ext = (id: string, shelf: string, file: string) => ({
    id,
    by: 'a',
    do: 'external',
    in: shelf,
    name: file,
    mediaType: 'text/markdown',
    file,
    locator: `ipfs://${cidOf(bytes[file] as Uint8Array)}`,
  });
  const pack = parseSeed(
    {
      schema: 'efs-seed/1',
      curators: { a: { name: 'One' }, b: { name: 'Two' } },
      steps: [
        { id: 'h', by: 'a', do: 'path', words: ['history'] },
        ext('h1', 'h', 'h1.md'),
        ext('h2', 'h', 'h2.md'),
        { id: 'c', by: 'a', do: 'path', words: ['cypherpunk'] },
        ext('c1', 'c', 'c1.md'),
        { id: 'h-mark', by: 'a', do: 'mark', words: ['history'] },
        { id: 'c-mark', by: 'a', do: 'mark', words: ['cypherpunk'] },
      ],
    },
    (f) => Buffer.from(bytes[f] as Uint8Array).toString('base64'),
  );
  const without = (...ids: string[]) => ({
    ...pack,
    steps: pack.steps.filter((s) => !ids.includes(s.id)),
  });
  const ids = (s: Seed) => s.steps.map((x) => x.id);

  it('a shelf one stray file of which a gateway served is left out whole, its mark too', async () => {
    const readBack = vi.fn(async (s: { id: string }) => ({
      status: s.id === 'h2' ? 'UNAVAILABLE' : 'VERIFIED',
    }));
    const chosen = await chooseExternals(pack, ['https://a.example'], readBack);
    expect([...chosen.refused]).toEqual(['h2']);
    const { seed: out, lines } = wholeShelves(pack, chosen.seed, chosen.refused);
    expect(ids(out)).toEqual(['c', 'c1', 'c-mark']);
    expect(lines).toEqual([
      'Shelf /history/ left out whole: the gateways did not serve 1 of its 2 files, and a shelf goes in whole or not at all.',
    ]);
  });

  it('a shelf none of whose files is here makes no folder and no mark', () => {
    const { seed: out, lines } = wholeShelves(pack, without('h1', 'h2'), new Set());
    expect(ids(out)).toEqual(['c', 'c1', 'c-mark']);
    expect(lines).toEqual([
      'Shelf /history/ left out: none of its 2 files is here; no folder or mark made for it.',
    ]);
  });

  it('every file served: nothing changes, nothing said', () => {
    expect(wholeShelves(pack, pack, new Set())).toEqual({ seed: pack, lines: [] });
  });

  it('a file left out with no gateway at all (the local fallback) leaves the rest of its shelf', () => {
    const { seed: out, lines } = wholeShelves(pack, without('h2'), new Set());
    expect(ids(out)).toEqual(['h', 'h1', 'c', 'c1', 'h-mark', 'c-mark']);
    expect(lines).toEqual([]);
  });

  it('a refusal mid-run leaves the refused file’s shelf out whole on the second run (whole: true)', async () => {
    const runs: string[][] = [];
    const run = vi.fn(async (s: Seed) => {
      runs.push(ids(s));
      if (runs.length === 1) throw new SeedStop('h2 refused');
      return 'ok';
    });
    const said: string[] = [];
    await runLeavingOutExternals(
      pack,
      run,
      (id) => id === 'h' || id === 'h1' || id === 'c' || id === 'c1',
      (l) => said.push(l),
      true,
    );
    expect(runs[1]).toEqual(['c', 'c1', 'c-mark']);
    expect(said.at(-1)).toMatch(/^Shelf \/history\/ left out whole/);
  });
});

describe('a link to a file the launcher left out goes too, named', () => {
  const enc = (t: string) => new TextEncoder().encode(t);
  const bytes: Record<string, Uint8Array> = {
    'yurts.html': enc('<!doctype html><title>yurts</title>\n'),
    'snake.html': enc('<!doctype html><title>snake</title>\n'),
    'wiki.md': enc('# Games\n'),
    'big.md': enc(`# Big\n\n${'x'.repeat(LEDGER_TEXT_MAX)}\n`),
  };
  const ext = (id: string, file: string, mediaType: string, shelf = 'g') => ({
    id,
    by: 'a',
    do: 'external',
    in: shelf,
    name: file,
    mediaType,
    file,
    locator: `ipfs://${cidOf(bytes[file] as Uint8Array)}`,
  });
  const link = (id: string, target: string, name: string, at = 'root') => ({
    id,
    by: 'a',
    do: 'link',
    in: at,
    name,
    target,
  });
  const pack = parseSeed(
    {
      schema: 'efs-seed/1',
      curators: { a: { name: 'One' }, b: { name: 'Two' } },
      steps: [
        { id: 'g', by: 'a', do: 'path', words: ['games'] },
        ext('wiki', 'wiki.md', 'text/markdown'),
        ext('big', 'big.md', 'text/markdown'),
        ext('snake', 'snake.html', 'text/html'),
        ext('yurts', 'yurts.html', 'text/html'),
        { id: 'root', by: 'a', do: 'root' },
        link('root-yurts', 'yurts', 'tiny-yurts.html'),
        link('root-big', 'big', 'big.md'),
        link('root-wiki', 'wiki', 'wiki.md'),
        { id: 'g-mark', by: 'a', do: 'mark', words: ['games'] },
      ],
    },
    (f) => Buffer.from(bytes[f] as Uint8Array).toString('base64'),
  );
  const ids = (s: Seed) => s.steps.map((x) => x.id);
  const yurtsLine = 'Link tiny-yurts.html at / left out: the file it points to was left out.';
  const bigLine = 'Link big.md at / left out: the file it points to was left out.';

  it('no gateway: links to the dropped files go, each named; a link to a file kept on the ledger stays', async () => {
    const moved = markdownOnLedgerWithoutGateway(pack, []);
    expect(ids(moved.seed)).not.toContain('root-big');
    expect(moved.lines).toContain(bigLine);
    const chosen = await chooseExternals(moved.seed, [], vi.fn());
    expect(ids(chosen.seed)).toEqual(['g', 'wiki', 'root', 'root-wiki', 'g-mark']);
    expect(chosen.lines.slice(1)).toEqual([yurtsLine]);
  });

  it('no gateway and no ledger fallback: every link to an external step goes', async () => {
    const { seed: out, lines } = await chooseExternals(pack, [], vi.fn());
    expect(ids(out)).toEqual(['g', 'root', 'g-mark']);
    expect(lines.slice(1)).toEqual([
      yurtsLine,
      bigLine,
      'Link wiki.md at / left out: the file it points to was left out.',
    ]);
  });

  it('a gateway that refused a file: the link to it goes; links to served files stay', async () => {
    const readBack = vi.fn(async (s: { id: string }) => ({
      status: s.id === 'yurts' ? 'UNAVAILABLE' : 'VERIFIED',
    }));
    const { seed: out, lines } = await chooseExternals(pack, ['https://a.example'], readBack);
    expect(ids(out)).toEqual([
      'g',
      'wiki',
      'big',
      'snake',
      'root',
      'root-big',
      'root-wiki',
      'g-mark',
    ]);
    expect(lines).toEqual([
      'IPFS file yurts.html skipped: https://a.example did not serve exactly its bytes (UNAVAILABLE).',
      yurtsLine,
    ]);
  });

  it('Markdown over 16 KiB: the link to it goes, named after the skipped line', () => {
    const { seed: out, lines } = markdownOnLedgerWithoutGateway(pack, []);
    expect(ids(out)).toEqual([
      'g',
      'wiki',
      'snake',
      'yurts',
      'root',
      'root-yurts',
      'root-wiki',
      'g-mark',
    ]);
    expect(lines).toEqual([
      '1 Markdown files put on the ledger instead of IPFS: no gateway given (--ipfs-gateway). Local chain only.',
      '1 Markdown files over 16 KiB skipped (IPFS only, no gateway given): big.md.',
      bigLine,
    ]);
  });

  it('the second run: a link to an external step left out there goes too', async () => {
    const runs: string[][] = [];
    const run = vi.fn(async (s: Seed) => {
      runs.push(ids(s));
      if (runs.length === 1) throw new SeedStop('yurts refused');
      return 'ok';
    });
    const said: string[] = [];
    await runLeavingOutExternals(
      pack,
      run,
      (id) => id !== 'yurts' && !id.startsWith('root') && id !== 'g-mark',
      (l) => said.push(l),
    );
    expect(runs[1]).toEqual([
      'g',
      'wiki',
      'big',
      'snake',
      'root',
      'root-big',
      'root-wiki',
      'g-mark',
    ]);
    expect(said.slice(1)).toEqual([
      'IPFS file yurts.html left out: not read back again this run; nothing was sent for it.',
      yurtsLine,
    ]);
  });

  it('a shelf left out whole takes the links into it along', () => {
    const { seed: out, lines } = wholeShelves(
      pack,
      { ...pack, steps: pack.steps.filter((s) => s.id !== 'yurts') },
      new Set(['yurts']),
    );
    expect(ids(out)).toEqual(['root']);
    expect(lines).toEqual([
      'Shelf /games/ left out whole: the gateways did not serve 1 of its 4 files, and a shelf goes in whole or not at all.',
      yurtsLine,
      bigLine,
      'Link wiki.md at / left out: the file it points to was left out.',
    ]);
  });

  it('transitively: a link to a link that was left out goes too, and a link to a kept file stays', async () => {
    // content.ts lets a link point only at a file or external step; the launcher doesn't rely on it.
    const chain: Seed = {
      ...pack,
      steps: [
        ...pack.steps,
        { id: 'again', by: 'a', do: 'link', in: 'g', name: 'again.html', target: 'root-yurts' },
        { id: 'kept', by: 'a', do: 'link', in: 'g', name: 'kept.md', target: 'root-wiki' },
      ],
    };
    const moved = markdownOnLedgerWithoutGateway(chain, []);
    const { seed: out, lines } = await chooseExternals(moved.seed, [], vi.fn());
    expect(ids(out)).toEqual(['g', 'wiki', 'root', 'root-wiki', 'g-mark', 'kept']);
    expect(lines.slice(1)).toEqual([
      yurtsLine,
      'Link again.html at /games/ left out: the file it points to was left out.',
    ]);
  });
});
