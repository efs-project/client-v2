// An external (IPFS) step is read back through a gateway before anything is sent, always: the
// engine's checkExternals with the SDK's own checkRetrieval, against a stub gateway (no network;
// example hosts only).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { createEfs } from '@efs/sdk';
import { checkRetrieval } from '@efs/sdk/files';
import { describe, expect, it, vi } from 'vitest';
import { classifyContent, isPdf } from '../../apps/web/src/apps/files/preview-model.ts';
import { ipfsCidOf, parseSeed, READER_DEFAULT_MAX_BYTES, rawCidOf, type Step } from './content.ts';
import {
  checkExternals,
  externalReviewProblem,
  gatewayOrigins,
  readBackThrough,
  runGatewayOrigins,
  runSeed,
  SeedStop,
} from './engine.ts';

const deployment = JSON.parse(
  readFileSync(
    `${dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'))}/fixtures/rpc/deployment.json`,
    'utf8',
  ),
);

const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 5]);
const sha256 = `0x${createHash('sha256').update(bytes).digest('hex')}`;
const cid = rawCidOf(createHash('sha256').update(bytes).digest());
const seed = parseSeed(
  {
    schema: 'efs-seed/1',
    curators: { a: { name: 'One' }, b: { name: 'Two' } },
    steps: [
      { id: 'g', by: 'a', do: 'folder', name: 'G' },
      {
        id: 'pic',
        by: 'a',
        do: 'external',
        in: 'g',
        name: 'pic.jpg',
        mediaType: 'image/jpeg',
        file: 'pic.jpg',
        locator: `ipfs://${cid}`,
      },
    ],
  },
  () => Buffer.from(bytes).toString('base64'),
);
const pic = seed.steps[1] as Extract<Step, { do: 'external' }>;
const GATEWAY = 'https://gateway.example';

/** The SDK's read-back through a stub gateway that answers `answer` for this CID. */
function through(answer: () => Response) {
  const fetch = vi.fn(async (url: string | URL) => {
    expect(String(url)).toBe(`${GATEWAY}/ipfs/${cid}`);
    return answer();
  });
  // As the engine creates it: these gateways, and ipfs:// the one scheme read.
  const efs = createEfs({
    rpcs: ['https://rpc.example.net/'],
    deployment,
    gateways: { ipfs: [GATEWAY], allowSchemes: ['ipfs'], timeoutMs: 1000 },
    fetch: fetch as never,
  });
  return { fetch, readBack: readBackThrough(checkRetrieval as never, efs) };
}

describe('an external step is read back before anything is sent (no way to skip it)', () => {
  it('goes on when the gateway serves exactly its bytes', async () => {
    const { fetch, readBack } = through(() => new Response(bytes));
    await expect(checkExternals(seed.steps, [GATEWAY], readBack)).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('stops, sending nothing, when the gateway serves other bytes', async () => {
    const { readBack } = through(() => new Response(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 9])));
    await expect(checkExternals(seed.steps, [GATEWAY], readBack)).rejects.toThrow(
      /do not serve exactly these bytes for 1 of 1 external step\(s\) \(pic: MISMATCH.*Nothing was sent\./,
    );
  });

  it("stops, sending nothing, when the gateway doesn't have it", async () => {
    const { readBack } = through(() => new Response('not found', { status: 404 }));
    const run = checkExternals(seed.steps, [GATEWAY], readBack);
    await expect(run).rejects.toBeInstanceOf(SeedStop);
    await expect(run).rejects.toThrow(/pic: UNAVAILABLE/);
  });

  it("says what each location answered (the SDK's attempts): a 429 is named, not just UNAVAILABLE", async () => {
    const { readBack } = through(() => new Response('slow down', { status: 429 }));
    await expect(checkExternals(seed.steps, [GATEWAY], readBack)).rejects.toThrow(
      new RegExp(`pic: UNAVAILABLE.*\\[${GATEWAY}: FAILED \\(HTTP 429\\)\\]`),
    );
  });

  it('stops before reading anything when the run has no gateway', async () => {
    const readBack = vi.fn();
    await expect(checkExternals(seed.steps, [], readBack)).rejects.toThrow(
      /1 external step\(s\) \(pic\) are read back through an IPFS gateway .* has none \(--ipfs-gateway\)\. Nothing was sent\./,
    );
    expect(readBack).not.toHaveBeenCalled();
  });

  it('reads nothing for a seed with no external step', async () => {
    const readBack = vi.fn();
    await checkExternals(seed.steps.slice(0, 1), [], readBack);
    expect(readBack).not.toHaveBeenCalled();
  });
});

// A file over one chunk (1 MiB) is named by its UnixFS root (bafybei…). The reader needs no change:
// the SDK asks the gateway for <gateway>/ipfs/<root>, the whole file, and takes it only when its
// size and sha256 are the record's. The CID's shape is not part of that check. This is the SDK's own
// checkRetrieval (vendored @efs/sdk), against a stub gateway.
describe('a file over one chunk reads back through the SDK by its UnixFS root (no reader change)', () => {
  const big = new Uint8Array(1024 * 1024 + 1);
  big.set([0xff, 0xd8, 0xff, 0xe0]);
  for (let i = 4; i < big.length; i++) big[i] = (i * 131 + (i >> 9)) & 0xff;
  const root = ipfsCidOf(big);
  const bigSeed = parseSeed(
    {
      schema: 'efs-seed/1',
      curators: { a: { name: 'One' }, b: { name: 'Two' } },
      steps: [
        { id: 'g', by: 'a', do: 'folder', name: 'G' },
        { ...seedStep('big'), locator: `ipfs://${root}` },
      ],
    },
    () => Buffer.from(big).toString('base64'),
  );
  const step = bigSeed.steps[1] as Extract<Step, { do: 'external' }>;
  const serving = (answer: () => Response) => {
    const fetch = vi.fn(async (url: string | URL) => {
      expect(String(url)).toBe(`${GATEWAY}/ipfs/${root}`);
      return answer();
    });
    const efs = createEfs({
      rpcs: ['https://rpc.example.net/'],
      deployment,
      gateways: { ipfs: [GATEWAY], allowSchemes: ['ipfs'], timeoutMs: 1000 },
      fetch: fetch as never,
    });
    return { fetch, efs };
  };

  it('is a dag-pb root, and the record is the whole file: its length and sha256', () => {
    expect(root).toMatch(/^bafybei/);
    expect(step).toMatchObject({
      locator: `ipfs://${root}`,
      length: big.length,
      sha256: `0x${createHash('sha256').update(big).digest('hex')}`,
    });
  });

  it('VERIFIED when the gateway serves exactly the file, and the run goes on', async () => {
    const { fetch, efs } = serving(() => new Response(big));
    const r = await checkRetrieval(efs as never, {
      locator: step.locator,
      length: BigInt(step.length),
      sha256: step.sha256 as `0x${string}`,
    });
    expect(r.status).toBe('VERIFIED');
    await expect(
      checkExternals(bigSeed.steps, [GATEWAY], readBackThrough(checkRetrieval as never, efs)),
    ).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('MISMATCH, and the run stops, when one byte differs (same length; its first)', async () => {
    const other = big.slice();
    other[0] = 0xfe;
    const { efs } = serving(() => new Response(other));
    await expect(
      checkExternals(bigSeed.steps, [GATEWAY], readBackThrough(checkRetrieval as never, efs)),
    ).rejects.toThrow(/big: MISMATCH.*Nothing was sent\./);
  });

  // The read-back asks for the step's own locator (engine.ts readBackThrough: `locator:
  // step.locator`), never for the bytes under some other CID. The same bytes added another way
  // (here 256 KiB chunks, another root) don't make the step's CID served.
  it('stops, sending nothing, when the gateway has the bytes only under another CID', async () => {
    const elsewhere = ipfsCidOf(big, { chunkSize: 256 * 1024 });
    expect(elsewhere).not.toBe(root);
    const fetch = vi.fn(async (url: string | URL) =>
      String(url) === `${GATEWAY}/ipfs/${elsewhere}`
        ? new Response(big)
        : new Response('not found', { status: 404 }),
    );
    const efs = createEfs({
      rpcs: ['https://rpc.example.net/'],
      deployment,
      gateways: { ipfs: [GATEWAY], allowSchemes: ['ipfs'], timeoutMs: 1000 },
      fetch: fetch as never,
    });
    const run = checkExternals(
      bigSeed.steps,
      [GATEWAY],
      readBackThrough(checkRetrieval as never, efs),
    );
    await expect(run).rejects.toBeInstanceOf(SeedStop);
    await expect(run).rejects.toThrow(/big: UNAVAILABLE.*Nothing was sent\./);
    expect(fetch.mock.calls.map(([url]) => String(url))).toEqual([`${GATEWAY}/ipfs/${root}`]);
  });

  it("the read-back is bound by the step's own length, not the reader's 50 MiB default", async () => {
    // checkRetrieval reads up to the length it is given (sdk-v2 files/location.ts), so the seed reads
    // back a file larger than a reader opens by default, and takes it with a warning (content.ts
    // externalSizeWarning). A reader's whole-file read (readBytes) stops at 50 MiB unless raised.
    const { fetch, efs } = serving(() => new Response(big));
    const r = await checkRetrieval(efs as never, {
      locator: step.locator,
      length: BigInt(READER_DEFAULT_MAX_BYTES + 1),
      sha256: step.sha256 as `0x${string}`,
    });
    expect(fetch).toHaveBeenCalledOnce();
    expect(r.status).toBe('MISMATCH');
    expect(JSON.stringify(r.reason)).not.toMatch(/TOO_LARGE/);
  });
});

describe('IPFS gateways are https origins only', () => {
  it('keeps the origin', () => {
    expect(gatewayOrigins(['https://gateway.example', 'https://b.example:8443/'])).toEqual([
      'https://gateway.example',
      'https://b.example:8443',
    ]);
  });
  it('refuses http, a path, credentials, a query and a non-URL', () => {
    for (const g of [
      'http://gateway.example',
      'https://gateway.example/ipfs',
      'https://u:p@gateway.example',
      'https://gateway.example/?x=1',
      'gateway.example',
    ])
      expect(() => gatewayOrigins([g]), g).toThrow(SeedStop);
  });
  // seed.ts hands --ipfs-gateway to runSeed with no opt-in, so it is checked here: https only.
  // The dev launcher takes http on loopback; the seed doesn't (PM 2026-12-20).
  it('refuses http even on this computer: seed.ts --ipfs-gateway stays https only (PM 2026-12-20)', () => {
    for (const g of [
      'http://127.0.0.1:8080',
      'http://localhost:8080',
      'http://kubo.localhost:8080',
    ])
      expect(() => gatewayOrigins([g]), g).toThrow(/must be an https origin only/);
  });
});

// cd62e6f6's gatewayOrigins, verbatim: the https-only rule (every run without the dev opt-in)
// keeps its outputs and its words.
function gatewayOriginsAtCd62e6f6(list: readonly string[]): string[] {
  return list.map((g) => {
    let u: URL;
    try {
      u = new URL(g);
    } catch {
      throw new SeedStop(`the IPFS gateway "${g}" is not a URL. Nothing was sent.`);
    }
    if (
      u.protocol !== 'https:' ||
      u.username ||
      u.password ||
      (u.pathname !== '/' && u.pathname !== '') ||
      u.search ||
      u.hash ||
      /[?#]/.test(g)
    )
      throw new SeedStop(
        `the IPFS gateway "${u.origin}" must be an https origin only (https://host, no path: the SDK adds /ipfs/<cid>). Nothing was sent.`,
      );
    return u.origin;
  });
}
const outcome = (f: () => string[]) => {
  try {
    return { origins: f() };
  } catch (e) {
    return { stop: e instanceof SeedStop, message: (e as Error).message };
  }
};

describe('which IPFS gateways a run reads through (runGatewayOrigins, the shared check)', () => {
  const OLD_VECTORS = [
    'https://gateway.example',
    'https://b.example:8443/',
    'http://gateway.example',
    'https://gateway.example/ipfs',
    'https://u:p@gateway.example',
    'https://gateway.example/?x=1',
    'gateway.example',
    'http://127.0.0.1:8080',
    'http://localhost:8080',
    'http://kubo.localhost:8080',
  ];
  const LISTS = [
    ...OLD_VECTORS.map((g) => [g]),
    ['https://gateway.example', 'https://b.example:8443/'],
    ['https://gateway.example', 'http://127.0.0.1:8080', 'gateway.example'],
    [],
  ];

  it("keeps cd62e6f6's https-only outputs and words on every run without the opt-in", () => {
    for (const list of LISTS) {
      const old = outcome(() => gatewayOriginsAtCd62e6f6(list));
      expect(
        outcome(() => gatewayOrigins(list)),
        list.join(' '),
      ).toEqual(old);
      for (const localChain of [undefined, false, true])
        expect(
          outcome(() =>
            runGatewayOrigins({
              ipfsGateways: list,
              ...(localChain === undefined ? {} : { localChain }),
            }),
          ),
          `${list.join(' ')} localChain ${localChain}`,
        ).toEqual(old);
    }
    // The one difference: a gateway given twice is read through once.
    expect(gatewayOrigins(['https://a.example', 'https://a.example/'])).toEqual([
      ...new Set(gatewayOriginsAtCd62e6f6(['https://a.example', 'https://a.example/'])),
    ]);
  });

  it('(a) a local chain without the opt-in refuses http on this computer', () => {
    for (const g of ['http://127.0.0.1:8080', 'http://localhost:8080'])
      expect(() => runGatewayOrigins({ ipfsGateways: [g], localChain: true }), g).toThrow(
        /must be an https origin only/,
      );
  });

  it('(b) the opt-in off a local chain refuses the run, http on this computer included', () => {
    for (const localChain of [undefined, false])
      for (const ipfsGateways of [['http://127.0.0.1:8080'], ['https://gateway.example'], []])
        expect(
          () =>
            runGatewayOrigins({
              ipfsGateways,
              allowDevLoopbackHttp: true,
              ...(localChain === undefined ? {} : { localChain }),
            }),
          `${ipfsGateways.join(' ')} localChain ${localChain}`,
        ).toThrow(
          /allowDevLoopbackHttp .* is only for the local dev chain \(localChain: true\), and this run is not on one.*Nothing was sent\./,
        );
  });

  it('(c) a local chain with the opt-in takes http on this computer, and only there', () => {
    const local = { localChain: true, allowDevLoopbackHttp: true } as const;
    const given = [
      'http://127.0.0.1:8080/',
      'http://localhost:8080',
      'https://gateway.example/',
      'http://127.0.0.1:8080',
    ];
    const taken = runGatewayOrigins({ ...local, ipfsGateways: given });
    // Exactly the given origins, normalized, in order, once each: nothing added or substituted.
    expect(taken).toEqual([
      'http://127.0.0.1:8080',
      'http://localhost:8080',
      'https://gateway.example',
    ]);
    expect([...new Set(given.map((g) => new URL(g).origin))]).toEqual(taken);
    for (const g of ['http://192.168.1.2:8080', 'http://example.com'])
      expect(() => runGatewayOrigins({ ...local, ipfsGateways: [g] }), g).toThrow(
        /is http on another computer: http is taken only on this computer .*Nothing was sent\./,
      );
    expect(() =>
      runGatewayOrigins({ ...local, ipfsGateways: ['http://127.0.0.1:8080/ipfs'] }),
    ).toThrow(/must be an origin only/);
  });

  it('runSeed refuses each of them before anything is read or sent', async () => {
    // No RPC, deployment or curator is given: any read would fail with other words. fetch is a
    // spy, and so is every wallet: none is called.
    const fetchSpy = vi.fn(async () => new Response(null, { status: 500 }));
    vi.stubGlobal('fetch', fetchSpy);
    const request = vi.fn();
    try {
      for (const [options, words] of [
        [
          { ipfsGateways: ['http://127.0.0.1:8080'], localChain: true },
          /must be an https origin only/,
        ],
        [
          { ipfsGateways: ['http://127.0.0.1:8080'], allowDevLoopbackHttp: true },
          /is only for the local dev chain/,
        ],
        [
          {
            ipfsGateways: ['http://192.168.1.2:8080'],
            allowDevLoopbackHttp: true,
            localChain: true,
          },
          /is http on another computer/,
        ],
      ] as const)
        await expect(
          runSeed({
            ...options,
            // An empty pack: the sourced proof, which runs first, has nothing to read.
            seed: { steps: [] },
            curators: { a: { wallet: { request } }, b: { wallet: { request } } },
          } as unknown as Parameters<typeof runSeed>[0]),
          JSON.stringify(options),
        ).rejects.toThrow(words);
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(request).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('a fresh plan is sent only when it is exactly the step', () => {
  const folder = { kind: 'folder', directory: '0xabc', owner: '0xa1' };
  const want = { author: '0xA1', folder };
  const review = {
    author: '0xa1',
    folder,
    name: 'pic.jpg',
    layout: 'external',
    locator: `ipfs://${cid}`,
    size: BigInt(bytes.length),
    sha256,
    mediaType: 'image/jpeg',
    parts: 1,
  };
  it('passes the plan the step asked for', () => {
    expect(externalReviewProblem(pic, review, 1, want)).toBeUndefined();
  });
  it('names everything that differs', () => {
    expect(
      externalReviewProblem(
        pic,
        {
          ...review,
          author: '0xb2',
          folder: { ...folder, directory: '0xdef' },
          name: 'other.jpg',
          layout: 'inline',
          locator: 'ipfs://bafkreiother',
          size: 1n,
          sha256: `0x${'0'.repeat(64)}`,
          mediaType: 'image/png',
          parts: 2,
        },
        2,
        want,
      ),
    ).toBe(
      'the plan differs from the step in: author, folder, name, layout, locator, size, sha256, mediaType, parts',
    );
  });
});

describe('the read-back has no off switch', () => {
  const source = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
  it('the engine plans an external step with verify: true, never false', () => {
    const engine = source('./engine.ts');
    expect(engine).toMatch(/kind: 'external',[\s\S]{0,200}verify: true,/);
    expect(engine).not.toMatch(/verify:\s*(false|o\.|!)/);
  });
  it('the command line has a gateway option and no option to skip the check', () => {
    const options = source('./seed.ts').match(
      /export const SEED_OPTIONS = \{[\s\S]*?\} as const;/,
    )?.[0];
    expect(options).toContain("'ipfs-gateway': { type: 'string', multiple: true }");
    expect(options).not.toMatch(/verify|unread|skip/i);
  });
});

// A poll may name an external step as a choice (the games poll). It still can't go before what it
// names is read back and published: the loader takes a choice only from an EARLIER step, the run
// reads every external back before its first send (the poll's included), and the steps are sent in
// order, the poll's bytes made from its choices' recorded revisions (engine.ts revisionOf).
describe('a poll over an external choice is sent only after that file is read back (PM 2026-12-14)', () => {
  const second = { ...seedStep('pic'), id: 'pic2', name: 'pic2.jpg' };
  const poll = {
    id: 'poll',
    by: 'a',
    do: 'poll',
    in: 'g',
    name: 'featured.poll.json',
    question: 'Which?',
    choices: [
      { label: 'Pic', target: 'pic' },
      { label: 'Pic 2', target: 'pic2' },
    ],
    gate: 'test',
  };
  const load = (steps: unknown[]) =>
    parseSeed(
      { schema: 'efs-seed/1', curators: { a: { name: 'One' }, b: { name: 'Two' } }, steps },
      () => Buffer.from(bytes).toString('base64'),
    );
  const folderStep = { id: 'g', by: 'a', do: 'folder', name: 'G' };

  it('is refused when it comes before a file it names', () => {
    expect(() => load([folderStep, seedStep('pic'), poll, second])).toThrow(
      /choices\[1\]\.target: "pic2" is not an earlier step/,
    );
  });

  it("stops the whole run, the poll unsent, when a file it names doesn't read back", async () => {
    const withPoll = load([folderStep, seedStep('pic'), second, poll]);
    expect(withPoll.steps.at(-1)?.do).toBe('poll');
    const { readBack } = through(() => new Response('not found', { status: 404 }));
    await expect(checkExternals(withPoll.steps, [GATEWAY], readBack)).rejects.toThrow(
      /2 of 2 external step\(s\).*Nothing was sent\./,
    );
  });
});

// A PDF on IPFS (PM 2026-12-20): the seed takes application/pdf by the one test the client applies
// before it shows bytes as a PDF (preview-model.ts isPdf, inside classifyContent): "%PDF-" at byte
// 0. Binary, so never checked as text; the CID by the same recipe as every external file.
describe('a PDF on IPFS: taken by the signature the client reads it by (PM 2026-12-20)', () => {
  const ascii = (s: string) => new TextEncoder().encode(s);
  const pdf = new Uint8Array([...ascii('%PDF-1.7\n%'), 0xe2, 0xe3, 0xcf, 0xd3, 0x0a, 0x00, 0xff]);
  const pdfStep = (b: Uint8Array, locator = `ipfs://${ipfsCidOf(b)}`) => ({
    id: 'doc',
    by: 'a',
    do: 'external',
    in: 'g',
    name: 'doc.pdf',
    mediaType: 'application/pdf',
    file: 'doc.pdf',
    locator,
  });
  const load = (b: Uint8Array, locator?: string, readerMaxBytes?: number) =>
    parseSeed(
      {
        schema: 'efs-seed/1',
        curators: { a: { name: 'One' }, b: { name: 'Two' } },
        steps: [{ id: 'g', by: 'a', do: 'folder', name: 'G' }, pdfStep(b, locator)],
      },
      () => Buffer.from(b).toString('base64'),
      {},
      readerMaxBytes === undefined ? {} : { readerMaxBytes },
    );
  const taken = (b: Uint8Array) => {
    try {
      load(b);
      return true;
    } catch {
      return false;
    }
  };

  it('is taken with %PDF- at byte 0: its record is the whole file, its length and sha256', () => {
    const s = load(pdf);
    expect(s.steps[1]).toMatchObject({
      do: 'external',
      mediaType: 'application/pdf',
      locator: `ipfs://${rawCidOf(createHash('sha256').update(pdf).digest())}`,
      length: pdf.length,
      sha256: `0x${createHash('sha256').update(pdf).digest('hex')}`,
    });
    expect([...(s.external.get('doc') ?? [])]).toEqual([...pdf]);
    expect(s.warnings).toEqual([]);
  });

  it('is refused without it, in the words every signature type uses', () => {
    for (const bad of [
      ascii(' %PDF-1.7'),
      ascii('%PDF'),
      ascii('%pdf-1.7'),
      ascii('%PDF+1.7'),
      new Uint8Array([0xef, 0xbb, 0xbf, ...ascii('%PDF-1.7')]),
      new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2]),
      new Uint8Array(0),
    ])
      expect(() => load(bad), JSON.stringify([...bad])).toThrow(
        /step doc \(doc\.pdf\): not a PDF \(no PDF signature\)/,
      );
  });

  it('is binary, not text: bytes that are not UTF-8 are taken, a placeholder is only bytes', () => {
    expect(() => new TextDecoder('utf-8', { fatal: true }).decode(pdf)).toThrow();
    expect(taken(pdf)).toBe(true);
    expect(taken(ascii('%PDF-1.7 {{a}}'))).toBe(true);
  });

  it("refuses a CID that isn't these bytes, as for any external file", () => {
    expect(() => load(pdf, `ipfs://${ipfsCidOf(ascii('%PDF-1.7 other'))}`)).toThrow(
      /step doc \(doc\.pdf\): the CID is not these bytes \(their raw CID is bafkrei/,
    );
    const big = new Uint8Array(1024 * 1024 + 1);
    big.set(ascii('%PDF-1.4\n'));
    expect(load(big).steps[1]).toMatchObject({ locator: `ipfs://${ipfsCidOf(big)}` });
    expect(() => load(big, `ipfs://${ipfsCidOf(big, { chunkSize: 256 * 1024 })}`)).toThrow(
      /the CID is not these bytes as this seed adds them \(efs-seed-unixfs\/1/,
    );
  });

  it('warns past what a reader reads of one file by default, as any external file', () => {
    expect(load(pdf, undefined, pdf.length - 1).warnings).toEqual([
      expect.stringMatching(
        new RegExp(
          `^step doc \\(doc\\.pdf\\): ${pdf.length} bytes, over the ${pdf.length - 1} bytes`,
        ),
      ),
    ]);
  });

  it('reads back through the SDK like any external file', async () => {
    const s = load(pdf);
    const at = (s.steps[1] as Extract<Step, { do: 'external' }>).locator.replace('ipfs://', '');
    const fetch = vi.fn(async (url: string | URL) => {
      expect(String(url)).toBe(`${GATEWAY}/ipfs/${at}`);
      return new Response(pdf);
    });
    const efs = createEfs({
      rpcs: ['https://rpc.example.net/'],
      deployment,
      gateways: { ipfs: [GATEWAY], allowSchemes: ['ipfs'], timeoutMs: 1000 },
      fetch: fetch as never,
    });
    await expect(
      checkExternals(s.steps, [GATEWAY], readBackThrough(checkRetrieval as never, efs)),
    ).resolves.toBeUndefined();
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('takes exactly the bytes the client shows as a PDF (isPdf, classifyContent): fails if they drift', () => {
    const vectors = [
      pdf,
      ascii('%PDF-'),
      ascii('%PDF-2.0'),
      ascii('%PDF'),
      ascii('%PDF_'),
      ascii('%pdf-'),
      ascii('x%PDF-'),
      ascii('\n%PDF-1.7'),
      new Uint8Array(0),
      new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      // Each byte of the signature, one off.
      ...[0, 1, 2, 3, 4].map((i) => {
        const b = ascii('%PDF-1.7');
        b[i] = (b[i] as number) ^ 1;
        return b;
      }),
    ];
    for (const b of vectors) {
      const client = classifyContent(b, 'application/pdf').kind === 'pdf';
      expect(isPdf(b), JSON.stringify([...b])).toBe(client);
      expect(taken(b), JSON.stringify([...b])).toBe(client);
    }
    expect(vectors.filter(taken)).toHaveLength(3);
  });
});

/** The raw external step (as in the pack's JSON) for `id`, with the bytes above. */
function seedStep(id: string) {
  return {
    id,
    by: 'a',
    do: 'external',
    in: 'g',
    name: `${id}.jpg`,
    mediaType: 'image/jpeg',
    file: `${id}.jpg`,
    locator: `ipfs://${cid}`,
  };
}
