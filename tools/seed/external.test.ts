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
import { parseSeed, rawCidOf, type Step } from './content.ts';
import {
  checkExternals,
  externalReviewProblem,
  gatewayOrigins,
  readBackThrough,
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
