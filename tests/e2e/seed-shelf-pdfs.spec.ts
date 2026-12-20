// The starter shelf's PDF add-on (tools/seed/content/starter-shelf-pdfs, Codex on pull 232,
// 2026-12-20) as the local launcher seeds it (humanode.ts seedStarterShelf), on a real chain, with
// the gateway the launcher takes on this computer: plain http on loopback, here a small server in
// the test serving each file's bytes by its CID. The base is the launcher's with a gateway: the
// public cut, starter-shelf-public. Then:
//   - without --source-repo, the add-on is one line and sends nothing, and the shelf stands;
//   - a gateway that lacks one of its files, or a checkout that lacks its commit, fails the add-on
//     as a whole, said, before its first send: nothing is sent, and the shelf stands;
//   - with both, the shelf and the add-on's files share /cypherpunk/ (its path step is the shelf's
//     own, so it sends nothing), and the shelf's files are as before;
//   - again: nothing is sent, and every step is proven from the chain.
// The add-on here is a stand-in: the same path step and three sourced files, from a git repo the
// test makes (CI has no checkout of efs-project/content). With EFS_CONTENT_CHECKOUT=DIR, a second
// case seeds the real add-on from that checkout.
//
// Live only (the chains are not recorded), Chromium's run only (no page: once is enough).

import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import { rpcTo } from '../../tools/dev/demo.ts';
import {
  EDITOR_A,
  EDITOR_B,
  HUMANODE_CONTENT,
  STARTER_SHELF_PDFS,
  STARTER_SHELF_PUBLIC,
  seedStarterShelf,
} from '../../tools/dev/humanode.ts';
import { ipfsCidOf, type SourceReader } from '../../tools/seed/content.ts';
import { gitSources, sourceRepos } from '../../tools/seed/source.ts';
import { CHAIN_MODE } from './chain.ts';
import { seedTestPort } from './seed-support.ts';

test.skip(CHAIN_MODE !== 'live', 'live only: the chains are not recorded');
test.skip(({ browserName }) => browserName !== 'chromium', 'no page: Chromium only');

const PACKS = resolve(HUMANODE_CONTENT, '..');
const BASE = resolve(PACKS, STARTER_SHELF_PUBLIC);
const REPO = 'efs-project/content';
type RawStep = Record<string, unknown>;
const stepsOf = (dir: string) =>
  (JSON.parse(readFileSync(join(dir, 'seed.json'), 'utf8')) as { steps: RawStep[] }).steps;
const cidOf = (locator: unknown) => String(locator).replace(/^ipfs:\/\//, '');

/** A loopback gateway: `/ipfs/<cid>` from `files`, 404 for any other, each CID asked recorded. */
async function startGateway(files: Map<string, Uint8Array>) {
  const port = await seedTestPort();
  const asked: string[] = [];
  const server: Server = createServer((req, res) => {
    const cid = (req.url ?? '').match(/^\/ipfs\/([^/?#]+)/)?.[1];
    const bytes = cid ? files.get(cid) : undefined;
    if (cid) asked.push(cid);
    if (!bytes) {
      res.writeHead(404).end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(req.method === 'HEAD' ? undefined : Buffer.from(bytes));
  });
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done));
  return {
    origin: `http://127.0.0.1:${port}`,
    asked,
    stop: () => new Promise<void>((done) => server.close(() => done())),
  };
}

/** The base pack's external files, by CID: the bytes beside its seed.json. */
function baseFiles(): Map<string, Uint8Array> {
  const out = new Map<string, Uint8Array>();
  for (const s of stepsOf(BASE))
    if (s.do === 'external' && typeof s.file === 'string')
      out.set(cidOf(s.locator), readFileSync(join(BASE, s.file)));
  return out;
}

/** git with no GIT_* of the caller's and no user or system config: only this temp repo. */
function gitIn(dir: string) {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v && !k.startsWith('GIT_')) env[k] = v;
  Object.assign(env, {
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_NAME: 'Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
  });
  return (args: string[], input: Uint8Array = new Uint8Array(0)) =>
    execFileSync('git', args, { cwd: dir, env, input, stdio: ['pipe', 'pipe', 'pipe'] })
      .toString('utf8')
      .trim();
}

/**
 * The stand-in add-on: a repo holding three files at one commit, and a pack beside it with the
 * real add-on's path step and a sourced step for each (over 1 MiB for one, so its root has links).
 */
function standIn(root: string) {
  const repo = join(root, 'repo');
  mkdirSync(repo);
  const git = gitIn(repo);
  git(['init', '-q', '--initial-branch=main']);
  const blobs = [
    ['d/one.pdf', 1_572_864],
    ['d/two.pdf', 4_096],
    ['d/three.pdf', 300],
  ].map(([path, size]) => {
    const bytes = Buffer.concat([Buffer.from('%PDF-1.7\n'), randomBytes((size as number) - 9)]);
    const oid = git(['hash-object', '-w', '--stdin'], bytes);
    git(['update-index', '--add', '--cacheinfo', `100644,${oid},${path}`]);
    return { path: path as string, bytes };
  });
  const commit = git(['commit-tree', git(['write-tree']), '-m', 'c']);
  const real = stepsOf(resolve(PACKS, STARTER_SHELF_PDFS));
  // Named as the real one, so the skip line reads the same.
  const pack = join(root, STARTER_SHELF_PDFS);
  mkdirSync(pack);
  const files = new Map<string, Uint8Array>();
  const steps = [
    real[0],
    ...blobs.map(({ path, bytes }) => {
      const cid = ipfsCidOf(bytes);
      files.set(cid, bytes);
      return {
        id: `cp-${path.slice(2).replace('.', '-')}`,
        by: 'a',
        do: 'external',
        in: 'cp-shelf',
        name: path.slice(2),
        mediaType: 'application/pdf',
        source: { repo: REPO, commit, path },
        length: bytes.length,
        sha256: `0x${createHash('sha256').update(bytes).digest('hex')}`,
        locator: `ipfs://${cid}`,
      };
    }),
  ];
  writeFileSync(
    join(pack, 'seed.json'),
    JSON.stringify({
      schema: 'efs-seed/1',
      curators: { a: { name: 'Editor A' }, b: { name: 'Editor B' } },
      steps,
    }),
  );
  return { repo, pack, files, ids: steps.slice(1).map((s) => s?.id as string) };
}

async function startChain() {
  const { startFixtureChain } = await import('@efs/fixture');
  const chain = await startFixtureChain({
    port: await seedTestPort(),
    ttlSeconds: 1800,
    ...(process.env.ANVIL_PATH ? { anvilPath: process.env.ANVIL_PATH } : {}),
  });
  const rpc = rpcTo(chain.rpcUrl);
  const nonce = async (i: number) =>
    Number(
      BigInt(
        (await rpc('eth_getTransactionCount', [chain.accounts.unlocked[i], 'latest'])) as string,
      ),
    );
  const sends = async () => ({ a: await nonce(EDITOR_A), b: await nonce(EDITOR_B) });
  return { chain, sends };
}

/** What a seedStarterShelf run gave and said. */
async function shelfRun(
  chain: Awaited<ReturnType<typeof startChain>>['chain'],
  gateway: string,
  sources: SourceReader | undefined,
  pdfsDir?: string,
) {
  const lines: string[] = [];
  const r = await seedStarterShelf(
    chain as never,
    { gateways: [gateway], say: (l) => lines.push(l) },
    sources,
    ...(pdfsDir ? [pdfsDir] : []),
  );
  return { ...r, lines };
}

test('the PDF add-on beside the public shelf: skipped without a checkout, whole or not at all with one, then proven from the chain', async () => {
  test.setTimeout(1_800_000);
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'efs-shelf-pdfs-')));
  const s = standIn(root);
  const other = join(root, 'other');
  mkdirSync(other);
  gitIn(other)(['init', '-q', '--initial-branch=main']);
  const served = new Map([...baseFiles(), ...s.files]);
  const gw = await startGateway(served);
  const { chain, sends } = await startChain();
  try {
    // No --source-repo: the shelf goes in, and the add-on is one line.
    const first = await shelfRun(chain, gw.origin, undefined, s.pack);
    expect(first.shelf, first.lines.join('\n')).toBeDefined();
    expect(first.pdfs).toBeUndefined();
    expect(first.lines).toContain(
      `3 files from ${REPO} skipped (the ${STARTER_SHELF_PDFS} pack): one.pdf, two.pdf, three.pdf. Start the launcher with --source-repo ${REPO}=DIR to seed them.`,
    );
    for (const cid of s.files.keys()) expect(gw.asked).not.toContain(cid);
    const shelfSent = await sends();
    expect(shelfSent.a).toBeGreaterThan(0);

    // A gateway that lacks one file: the add-on fails before its first send, saying which.
    const [missingCid, missingBytes] = [...s.files][1] as [string, Uint8Array];
    served.delete(missingCid);
    const unserved = await shelfRun(
      chain,
      gw.origin,
      gitSources(sourceRepos([`${REPO}=${s.repo}`])),
      s.pack,
    );
    served.set(missingCid, missingBytes);
    expect(unserved.pdfs).toBeUndefined();
    expect(unserved.shelf).toEqual(first.shelf);
    const said = unserved.lines.find((l) =>
      l.startsWith(`The ${STARTER_SHELF_PDFS} add-on was left out: `),
    );
    expect(said, unserved.lines.join('\n')).toContain(s.ids[1]);
    expect(await sends()).toEqual(shelfSent);

    // A checkout without the commit: the same, from the proof.
    const elsewhere = await shelfRun(
      chain,
      gw.origin,
      gitSources(sourceRepos([`${REPO}=${other}`])),
      s.pack,
    );
    expect(elsewhere.pdfs).toBeUndefined();
    expect(
      elsewhere.lines.some((l) => l.startsWith(`The ${STARTER_SHELF_PDFS} add-on was left out: `)),
      elsewhere.lines.join('\n'),
    ).toBe(true);
    expect(await sends()).toEqual(shelfSent);

    // Both: the add-on's files on /cypherpunk/ beside the shelf's; its path step is the shelf's.
    const sources = gitSources(sourceRepos([`${REPO}=${s.repo}`]));
    const both = await shelfRun(chain, gw.origin, sources, s.pack);
    expect(both.pdfs, both.lines.join('\n')).toBeDefined();
    expect(both.shelf).toEqual(first.shelf);
    expect(both.pdfs?.['cp-shelf']).toBe(first.shelf?.['cp-shelf']);
    for (const id of s.ids) expect(both.pdfs?.[id], id).toMatch(/^0x[0-9a-f]{64}$/);
    const after = await sends();
    expect(after.a).toBeGreaterThan(shelfSent.a);
    expect(after.b).toBe(shelfSent.b);

    // Again: every step proven from the chain, nothing sent.
    const again = await shelfRun(chain, gw.origin, sources, s.pack);
    expect(again.shelf).toEqual(first.shelf);
    expect(again.pdfs).toEqual(both.pdfs);
    expect(await sends()).toEqual(after);
  } finally {
    await chain.stop();
    await gw.stop();
    rmSync(root, { recursive: true, force: true });
  }
});

// The real add-on, from this computer's checkout of efs-project/content (CI has none).
test('the real add-on from a checkout: its three PDFs beside the public shelf, then proven from the chain', async () => {
  const checkout = process.env.EFS_CONTENT_CHECKOUT;
  test.skip(!checkout, 'needs EFS_CONTENT_CHECKOUT=DIR (a checkout of efs-project/content)');
  test.setTimeout(1_800_000);
  const sources = gitSources(sourceRepos([`${REPO}=${checkout}`]));
  const served = baseFiles();
  const pdfs = stepsOf(resolve(PACKS, STARTER_SHELF_PDFS)).filter((s) => s.do === 'external');
  for (const s of pdfs)
    served.set(
      cidOf(s.locator),
      sources(s.source as { repo: string; commit: string; path: string }),
    );
  const gw = await startGateway(served);
  const { chain, sends } = await startChain();
  try {
    const both = await shelfRun(chain, gw.origin, sources);
    expect(both.shelf, both.lines.join('\n')).toBeDefined();
    expect(both.pdfs, both.lines.join('\n')).toBeDefined();
    expect(both.pdfs?.['cp-shelf']).toBe(both.shelf?.['cp-shelf']);
    for (const s of pdfs)
      expect(both.pdfs?.[s.id as string], s.id as string).toMatch(/^0x[0-9a-f]{64}$/);
    const sent = await sends();
    const again = await shelfRun(chain, gw.origin, sources);
    expect(again.shelf).toEqual(both.shelf);
    expect(again.pdfs).toEqual(both.pdfs);
    expect(await sends()).toEqual(sent);
  } finally {
    await chain.stop();
    await gw.stop();
  }
});
