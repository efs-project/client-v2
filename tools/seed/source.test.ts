// A sourced external step (content.ts `source`, source.ts gitSources): its bytes are one blob in a
// local git repo at one commit, proven before anything is sent. The repo is a throwaway one, made
// here in a temp folder with git's plumbing (no network, no other repo): a commit holding tiny
// blobs, a symlink, a submodule and a file over one IPFS chunk, then a later HEAD and a working
// tree that both say something else.
//
// - A verified load (parseSeed) reads the blob at the step's commit, never HEAD or the working
//   tree, and refuses an unsafe path, a symlink, a submodule, a folder, HEAD or a short sha, a
//   commit the folder lacks, a folder that isn't a repo, and a length, sha256 or root that isn't
//   the blob's.
// - An inspection (inspectSeedDoc) reads no repo, names what it did not prove, has the same digest
//   and is not a Seed.
// - The engine proves every sourced step before anything else: a bad LAST one behind a good first
//   one sends nothing, reads no gateway and makes no writer (fake SDK, as engine-move.test.ts).
// - Old packs and old progress records are unchanged: digests fixed at b4c74f71.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  declaredLocatorProblem,
  inspectSeedDoc,
  ipfsCidOf,
  loadSeedLeavingOutSourced,
  parseSeed,
  rawCidOf,
  type Seed,
  type SeedInspection,
  type SourceReader,
  sourcedProblems,
} from './content.ts';
import { type CuratorSetup, runSeed, SeedStop } from './engine.ts';
import { memoryProgress, type Progress } from './progress.ts';
import { GAS_SCHEMA, runCli } from './seed.ts';
import { gitSources, sourceRepos } from './source.ts';

/** What the fake SDK was asked, by the engine. */
const fake = vi.hoisted(() => ({
  writers: 0,
  creates: [] as string[],
  readBacks: 0,
  runs: 0,
  sends: 0,
  listeners: [] as ((tx: { hash: string; gasLimit: bigint }) => void)[],
}));

vi.mock('@efs/sdk', async (orig) => ({
  ...(await orig<typeof import('@efs/sdk')>()),
  createEfs: () => ({
    deployment: { chainId: 31337 },
    lens: { mineFirst: (...x: unknown[]) => x, from: (x: unknown) => x },
  }),
}));

vi.mock('@efs/sdk/actions', async (orig) => ({
  ...(await orig<typeof import('@efs/sdk/actions')>()),
  createWriter: async (_efs: unknown, o: { authorizer: { account: string } }) => {
    fake.writers++;
    return {
      principal: `0x${'0'.repeat(24)}${o.authorizer.account.slice(2)}`,
      pendingSequences: async () => [],
      runSequence: async () => {
        fake.runs++;
        for (const l of fake.listeners) l({ hash: `0x${'8'.repeat(64)}`, gasLimit: 1n });
        throw new Error('fake: no chain');
      },
    };
  },
}));

vi.mock('@efs/sdk/files', async (orig) => ({
  ...(await orig<typeof import('@efs/sdk/files')>()),
  checkRetrieval: async () => {
    fake.readBacks++;
    return { status: 'VERIFIED' };
  },
  listRemoved: async () => ({ status: 'PRESENT', rows: [] }),
  // The control run stops here, at the first plan: far enough to show it got past the proof.
  planCreateFile: async (_efs: unknown, _w: unknown, input: { name: string }) => {
    fake.creates.push(input.name);
    throw new Error(`fake: planned ${input.name}`);
  },
}));

const PNG = (...tail: number[]) =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...tail]);
const PNG_V1 = PNG(1, 2, 3);
const PNG_V2 = PNG(4, 5, 6);
const PNG_V3 = PNG(7, 8, 9);
const PAGE = new TextEncoder().encode('# Page\n\nA sourced page.\n');
/** Over one IPFS chunk (1 MiB): its CID is a UnixFS root, which only the bytes give. */
const BIG_PDF = (() => {
  const b = new Uint8Array(1024 * 1024 + 77);
  b.set(new TextEncoder().encode('%PDF-1.7\n'));
  for (let i = 9; i < b.length; i++) b[i] = (i * 7) & 0xff;
  return b;
})();
const REPO = 'efs-project/fixture';
const sha = (b: Uint8Array) => `0x${createHash('sha256').update(b).digest('hex')}`;
const root = (b: Uint8Array) => `ipfs://${ipfsCidOf(b)}`;

/** git with no GIT_* of the caller's and no user or system config: only this temp repo. */
const env = (() => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v && !k.startsWith('GIT_')) e[k] = v;
  return {
    ...e,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_AUTHOR_NAME: 'Fixture',
    GIT_AUTHOR_EMAIL: 'fixture@example.invalid',
    GIT_AUTHOR_DATE: '2026-12-20T00:00:00Z',
    GIT_COMMITTER_NAME: 'Fixture',
    GIT_COMMITTER_EMAIL: 'fixture@example.invalid',
    GIT_COMMITTER_DATE: '2026-12-20T00:00:00Z',
  };
})();
/** git in `dir`. Its stdin is always a pipe given `input` (empty if none), never inherited. */
const git = (dir: string, args: string[], input: Uint8Array = new Uint8Array(0)) =>
  execFileSync('git', args, { cwd: dir, env, input, stdio: ['pipe', 'pipe', 'pipe'] })
    .toString('utf8')
    .trim();

interface Fixture {
  readonly dir: string;
  /** The commit the steps name: v1 of media/pic.png. */
  readonly c1: string;
  /** HEAD, after c1: v2 of media/pic.png. */
  readonly c2: string;
  /** A tree's id, 40 hex like a commit's. */
  readonly tree: string;
  /** A folder that is not a repo, and one inside the repo. */
  readonly notRepo: string;
  readonly inside: string;
}

let fx: Fixture;
beforeAll(() => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'efs-seed-source-')));
  git(dir, ['init', '-q', '--initial-branch=main']);
  const blob = (b: Uint8Array | string) =>
    git(dir, ['hash-object', '-w', '--stdin'], typeof b === 'string' ? Buffer.from(b) : b);
  const put = (mode: string, oid: string, path: string) =>
    git(dir, ['update-index', '--add', '--cacheinfo', `${mode},${oid},${path}`]);
  const commit = (msg: string, parent?: string) =>
    git(dir, [
      'commit-tree',
      git(dir, ['write-tree']),
      '-m',
      msg,
      ...(parent ? ['-p', parent] : []),
    ]);
  put('100644', blob('elsewhere'), 'other.md');
  const c0 = commit('c0');
  put('100644', blob(PNG_V1), 'media/pic.png');
  put('100755', blob(PNG_V1), 'media/run.png');
  put('100644', blob(PAGE), 'docs/page.md');
  put('100644', blob(BIG_PDF), 'big.pdf');
  put('120000', blob('media/pic.png'), 'pic-link.png');
  put('120000', blob('media'), 'media-link');
  put('160000', c0, 'sub');
  const c1 = commit('c1', c0);
  put('100644', blob(PNG_V2), 'media/pic.png');
  const c2 = commit('c2', c1);
  git(dir, ['update-ref', 'refs/heads/main', c2]);
  // The working tree says something else again (never read).
  mkdirSync(join(dir, 'media'), { recursive: true });
  writeFileSync(join(dir, 'media', 'pic.png'), PNG_V3);
  const tree = git(dir, ['rev-parse', `${c1}^{tree}`]);
  const notRepo = realpathSync(mkdtempSync(join(tmpdir(), 'efs-seed-not-a-repo-')));
  fx = { dir, c1, c2, tree, notRepo, inside: join(dir, 'media') };
});

const reader = (repos: Record<string, string> = { [REPO]: fx.dir }) =>
  gitSources(new Map(Object.entries(repos)));

/** A sourced external step for `bytes` at `path` in fx.c1, with its declared values. */
const sourced = (
  id: string,
  path: string,
  bytes: Uint8Array,
  over: Record<string, unknown> = {},
): Record<string, unknown> => ({
  id,
  by: 'a',
  do: 'external',
  in: 'r',
  name: path.split('/').pop(),
  mediaType: path.endsWith('.md')
    ? 'text/markdown'
    : path.endsWith('.pdf')
      ? 'application/pdf'
      : 'image/png',
  source: { repo: REPO, commit: fx.c1, path },
  length: bytes.length,
  sha256: sha(bytes),
  locator: root(bytes),
  ...over,
});

const doc = (steps: unknown[]) => ({
  schema: 'efs-seed/1',
  curators: { a: { name: 'One' }, b: { name: 'Two' } },
  steps: [{ id: 'r', by: 'a', do: 'root' }, ...steps],
});
/** The content folder: one Markdown file (the engine test's `mid`), and nothing for a sourced step. */
const noFiles = (file: string) => {
  if (file === 'mid.md') return '# Mid';
  throw new Error('no content-folder file is read for a sourced step');
};
const load = (steps: unknown[], sources: SourceReader = reader()) =>
  parseSeed(doc(steps), noFiles, {}, { sources });

describe('a verified load reads the blob at the named commit', () => {
  it("takes the commit's bytes, not HEAD's or the working tree's, and binds the declared values", () => {
    const seed = load([
      sourced('pic', 'media/pic.png', PNG_V1),
      sourced('page', 'docs/page.md', PAGE),
    ]);
    expect([...(seed.external.get('pic') ?? [])]).toEqual([...PNG_V1]);
    expect([...(seed.external.get('page') ?? [])]).toEqual([...PAGE]);
    expect(seed.steps[1]).toEqual({
      id: 'pic',
      by: 'a',
      do: 'external',
      in: 'r',
      name: 'pic.png',
      mediaType: 'image/png',
      source: { repo: REPO, commit: fx.c1, path: 'media/pic.png' },
      locator: root(PNG_V1),
      sha256: sha(PNG_V1),
      length: PNG_V1.length,
    });
    // HEAD's version of the same path is refused against c1's declared values only by naming c2.
    expect(() =>
      load([
        sourced('pic', 'media/pic.png', PNG_V1, {
          source: { repo: REPO, commit: fx.c2, path: 'media/pic.png' },
        }),
      ]),
    ).toThrow(/sha256 is 0x[0-9a-f]{64}, and the step declares/);
    expect(
      load([
        sourced('pic', 'media/pic.png', PNG_V2, {
          source: { repo: REPO, commit: fx.c2, path: 'media/pic.png' },
        }),
      ]).external.get('pic'),
    ).toEqual(PNG_V2);
  });

  it('takes an executable blob (100755) and recomputes a multi-chunk UnixFS root', () => {
    expect(load([sourced('run', 'media/run.png', PNG_V1)]).external.get('run')).toEqual(PNG_V1);
    const big = load([sourced('big', 'big.pdf', BIG_PDF)]);
    expect(big.steps[1]).toMatchObject({ locator: root(BIG_PDF) });
    expect(root(BIG_PDF)).toMatch(/^ipfs:\/\/bafybei/);
  });

  it("warns for a file over the reader's default, naming its source", () => {
    const seed = parseSeed(
      doc([sourced('pic', 'media/pic.png', PNG_V1)]),
      noFiles,
      {},
      {
        sources: reader(),
        readerMaxBytes: 5,
      },
    );
    expect(seed.warnings).toHaveLength(1);
    expect(seed.warnings[0]).toContain(`step pic (${REPO}@${fx.c1}:media/pic.png): 11 bytes`);
  });
});

describe('declared and proven give one digest; an inspection is not a Seed', () => {
  it('has the same steps and digest, names the unproven steps, and holds no bytes', () => {
    const steps = [sourced('pic', 'media/pic.png', PNG_V1), sourced('big', 'big.pdf', BIG_PDF)];
    const seed = load(steps);
    const seen = inspectSeedDoc(doc(steps), noFiles);
    expect(seen.digest).toBe(seed.digest);
    expect(seen.steps).toEqual(seed.steps);
    expect(seen.unverified).toEqual(['pic', 'big']);
    expect('external' in seen).toBe(false);
    expect(seed.external.size).toBe(2);
  });

  it('inspects with no repo at all, and still checks the declared grammar', () => {
    const steps = [sourced('pic', 'media/pic.png', PNG_V1)];
    expect(inspectSeedDoc(doc(steps), noFiles).unverified).toEqual(['pic']);
    expect(() =>
      inspectSeedDoc(
        doc([sourced('pic', 'media/pic.png', PNG_V1, { locator: root(PNG_V2) })]),
        noFiles,
      ),
    ).toThrow(/is one raw block .* its CID is .* from the declared sha256/);
    // A file step in the same pack is read and proven, as ever: only sourced steps are unverified.
    const withFile = inspectSeedDoc(
      doc([
        ...steps,
        {
          id: 'f',
          by: 'a',
          do: 'external',
          in: 'r',
          name: 'f.png',
          mediaType: 'image/png',
          file: 'f.png',
          locator: root(PNG_V3),
        },
      ]),
      () => Buffer.from(PNG_V3).toString('base64'),
    );
    expect(withFile.unverified).toEqual(['pic']);
  });

  it('is refused by the type of everything that runs or records a seed', () => {
    const seen: SeedInspection = inspectSeedDoc(
      doc([sourced('pic', 'media/pic.png', PNG_V1)]),
      noFiles,
    );
    // @ts-expect-error a SeedInspection is not a Seed: the engine, a gas reference and a receipt take only a Seed.
    const asSeed: Seed = seen;
    // @ts-expect-error nor does spreading it in bytes make one (only content.ts can).
    const forged: Seed = { ...seen, external: new Map() };
    expect([asSeed, forged]).toHaveLength(2);
  });

  it('refuses a pack with a sourced step when no reader is given', () => {
    expect(() => parseSeed(doc([sourced('pic', 'media/pic.png', PNG_V1)]), noFiles)).toThrow(
      /step pic \(efs-project\/fixture@[0-9a-f]{40}:media\/pic\.png\): no local checkout of efs-project\/fixture was given \(--source-repo efs-project\/fixture=DIR\)/,
    );
  });
});

describe('the step grammar refuses before any repo is read', () => {
  const bad = (over: Record<string, unknown>) => () =>
    inspectSeedDoc(doc([sourced('pic', 'media/pic.png', PNG_V1, over)]), noFiles);
  const at = (path: unknown) => bad({ source: { repo: REPO, commit: fx.c1, path } });

  it('refuses an unsafe path', () => {
    expect(at('/media/pic.png')).toThrow(/source\.path: an absolute path/);
    expect(at('../media/pic.png')).toThrow(/source\.path: a path with a "\.\." segment/);
    expect(at('media/../media/pic.png')).toThrow(/a path with a "\.\." segment/);
    expect(at('./media/pic.png')).toThrow(/a path with a "\." segment/);
    expect(at('media//pic.png')).toThrow(/an empty segment/);
    expect(at('media/')).toThrow(/an empty segment/);
    expect(at('media\\pic.png')).toThrow(/a backslash/);
    expect(at('')).toThrow(/an empty path/);
    expect(at('media/pic\n.png')).toThrow(/a control character/);
    expect(at(3)).toThrow(/source\.path: expected a repo-relative path/);
  });

  it('refuses HEAD, a branch, a tag, a short sha and an upper-case sha for the commit', () => {
    for (const commit of [
      'HEAD',
      'main',
      'v1.0',
      fx.c1.slice(0, 7),
      fx.c1.slice(0, 39),
      fx.c1.toUpperCase(),
    ])
      expect(bad({ source: { repo: REPO, commit, path: 'media/pic.png' } })).toThrow(
        /source\.commit: a full commit sha, 40 lower-case hex digits: never a branch, a tag, HEAD or a short sha/,
      );
  });

  it('refuses a bad repo name, an extra key, and both or neither of file and source', () => {
    for (const repo of ['fixture', 'Efs-Project/fixture', 'a/b/c', '../x', ''])
      expect(bad({ source: { repo, commit: fx.c1, path: 'media/pic.png' } })).toThrow(
        /source\.repo/,
      );
    expect(
      bad({ source: { repo: REPO, commit: fx.c1, path: 'media/pic.png', ref: 'main' } }),
    ).toThrow(/takes only repo, commit and path, not ref/);
    expect(bad({ file: 'pic.png' })).toThrow(/exactly one of `file`/);
    expect(bad({ source: undefined })).toThrow(/exactly one of `file`/);
  });

  it('refuses a malformed sha256 or length, and declared values beside `file`', () => {
    expect(bad({ sha256: sha(PNG_V1).toUpperCase().replace('0X', '0x') })).toThrow(/\.sha256: /);
    expect(bad({ sha256: sha(PNG_V1).slice(2) })).toThrow(/\.sha256: /);
    for (const length of [-1, 1.5, '11', undefined]) expect(bad({ length })).toThrow(/\.length: /);
    const fileStep = {
      id: 'f',
      by: 'a',
      do: 'external',
      in: 'r',
      name: 'f.png',
      mediaType: 'image/png',
      file: 'f.png',
      locator: root(PNG_V1),
    };
    const readPng = () => Buffer.from(PNG_V1).toString('base64');
    expect(() => parseSeed(doc([{ ...fileStep, sha256: sha(PNG_V1) }]), readPng)).toThrow(
      /sha256 and length are declared only with `source`/,
    );
    expect(() => parseSeed(doc([{ ...fileStep, length: PNG_V1.length }]), readPng)).toThrow(
      /declared only with `source`/,
    );
  });
});

describe('a verified load refuses what is not exactly the blob', () => {
  const refused =
    (step: Record<string, unknown>, sources: SourceReader = reader()) =>
    () =>
      load([step], sources);
  const path = (p: string, bytes = PNG_V1) => sourced('x', p, bytes);

  it('refuses a symlink, a path through a symlink, a submodule, a path through one, and a folder', () => {
    expect(refused(path('pic-link.png'))).toThrow(
      /pic-link\.png is a symlink at commit [0-9a-f]{40}, not a file/,
    );
    expect(refused(path('media-link/pic.png'))).toThrow(
      /media-link is a symlink at commit .*: not followed/,
    );
    expect(refused(path('sub'))).toThrow(/sub is a submodule at commit .*, not a file/);
    expect(refused(path('sub/pic.png'))).toThrow(/sub is a submodule at commit .*: not read/);
    expect(refused(path('media'))).toThrow(/media is a folder at commit .*, not a file/);
    expect(refused(path('docs/page.md/x'))).toThrow(/docs\/page\.md is not a folder/);
    expect(refused(path('media/missing.png'))).toThrow(/has no media\/missing\.png/);
  });

  it('refuses a commit the folder lacks, a non-commit object, no mapping, and a folder that is not a repo', () => {
    const at = (commit: string) => ({
      ...path('media/pic.png'),
      source: { repo: REPO, commit, path: 'media/pic.png' },
    });
    expect(refused(at('0123456789abcdef0123456789abcdef01234567'))).toThrow(
      /commit 0123456789abcdef0123456789abcdef01234567 is not in this checkout: .* Fetch it there yourself, then run again/,
    );
    expect(refused(at(fx.tree))).toThrow(new RegExp(`${fx.tree} is a tree in .*, not a commit`));
    expect(refused(path('media/pic.png'), reader({}))).toThrow(
      /no local checkout of efs-project\/fixture was given/,
    );
    expect(refused(path('media/pic.png'), reader({ [REPO]: fx.notRepo }))).toThrow(
      /is not a git repo/,
    );
    // A folder inside a repo is not that repo: git never walks up from the folder given.
    expect(refused(path('media/pic.png'), reader({ [REPO]: fx.inside }))).toThrow(
      /is not a git repo/,
    );
  });

  it('refuses a mismatched length, sha256, media type or root', () => {
    expect(refused(sourced('x', 'media/pic.png', PNG_V1, { length: PNG_V1.length + 1 }))).toThrow(
      /the blob is 11 bytes, and the step declares 12/,
    );
    // Another sha256 with the locator that matches it: the declared values agree, the blob does not.
    expect(
      refused(
        sourced('x', 'media/pic.png', PNG_V1, { sha256: sha(PNG_V2), locator: root(PNG_V2) }),
      ),
    ).toThrow(/the blob's sha256 is 0x[0-9a-f]{64}, and the step declares 0x/);
    expect(refused(sourced('x', 'docs/page.md', PAGE, { mediaType: 'image/png' }))).toThrow(
      /not a PNG/,
    );
    // A UnixFS root that isn't these bytes' (only the bytes give it).
    const otherRoot = `ipfs://${ipfsCidOf(BIG_PDF, { chunkSize: 512 * 1024 })}`;
    expect(otherRoot).toMatch(/^ipfs:\/\/bafybei/);
    expect(refused(sourced('x', 'big.pdf', BIG_PDF, { locator: otherRoot }))).toThrow(
      /the CID is not these bytes as this seed adds them/,
    );
    // A raw root that isn't the declared sha256's, refused from the declared values alone.
    expect(
      refused(
        sourced('x', 'media/pic.png', PNG_V1, {
          locator: `ipfs://${rawCidOf(new Uint8Array(32))}`,
        }),
      ),
    ).toThrow(/its CID is .* from the declared sha256/);
  });

  it('names every unproven step, not only the first (sourcedProblems)', () => {
    const seed = load([
      sourced('pic', 'media/pic.png', PNG_V1),
      sourced('page', 'docs/page.md', PAGE),
    ]);
    expect(sourcedProblems(seed.steps, reader())).toEqual([]);
    const problems = sourcedProblems(seed.steps, reader({}));
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/^pic \(.*\): no local checkout/);
    expect(problems[1]).toMatch(/^page \(.*\): no local checkout/);
    expect(sourcedProblems(seed.steps, undefined)).toHaveLength(2);
  });
});

describe('--source-repo NAME=DIR', () => {
  it('maps names to real folders, and refuses a bad name, a missing folder or a repeat', () => {
    expect(sourceRepos([`${REPO}=${fx.dir}`]).get(REPO)).toBe(fx.dir);
    expect(() => sourceRepos(['fixture=/tmp'])).toThrow(/expected owner\/name=DIR/);
    expect(() => sourceRepos([REPO])).toThrow(/expected owner\/name=DIR/);
    expect(() => sourceRepos([`${REPO}=`])).toThrow(/expected owner\/name=DIR/);
    expect(() => sourceRepos([`${REPO}=${join(fx.dir, 'nope')}`])).toThrow(/no such folder/);
    expect(() => sourceRepos([`${REPO}=${fx.dir}`, `${REPO}=${fx.dir}`])).toThrow(/given twice/);
  });
});

// The engine, on a fake SDK: what it does before its first send.
const A = `0x${'1'.repeat(40)}`;
const B = `0x${'2'.repeat(40)}`;
const curator = (account: string): CuratorSetup => ({
  account,
  authorizer: { kind: 'eip1193', profile: 'direct', provider: {} as never, account } as never,
  journal: { getSequence: async () => undefined, putSequence: async () => {} } as never,
  sent: (l) => {
    fake.listeners.push((tx) => {
      fake.sends++;
      l(tx);
    });
  },
  wallet: {} as never,
});
const run = (seed: Seed, progress: Progress = memoryProgress(), sources?: SourceReader) => {
  const lines: string[] = [];
  const result = runSeed({
    rpcUrl: 'http://127.0.0.1:1/',
    deployment: {},
    seed,
    curators: { a: curator(A), b: curator(B) },
    progress,
    log: (l) => lines.push(l),
    ipfsGateways: ['https://gateway.example'],
    ...(sources ? { sources } : {}),
  });
  return { result, lines };
};

beforeEach(() => {
  Object.assign(fake, { writers: 0, creates: [], readBacks: 0, runs: 0, sends: 0, listeners: [] });
});

describe('the engine proves every sourced step before its first send', () => {
  /** A good first step, a step that would send, and a last sourced step from a second repo. */
  const pack = () =>
    load(
      [
        sourced('first', 'media/pic.png', PNG_V1),
        { id: 'mid', by: 'a', do: 'file', in: 'r', name: 'mid.md', text: 'mid.md' },
        sourced('last', 'docs/page.md', PAGE, {
          source: { repo: 'efs-project/second', commit: fx.c1, path: 'docs/page.md' },
        }),
      ],
      reader({ [REPO]: fx.dir, 'efs-project/second': fx.dir }),
    );

  it('control: with both repos it gets past the proof to the first plan', async () => {
    const { result } = run(
      pack(),
      memoryProgress(),
      reader({ [REPO]: fx.dir, 'efs-project/second': fx.dir }),
    );
    await expect(result).rejects.toThrow(/fake: planned pic\.png/);
    expect(fake.readBacks).toBe(2);
    expect(fake.writers).toBe(2);
    expect(fake.creates).toEqual(['pic.png']);
  });

  const zero = () => {
    expect(fake.sends).toBe(0);
    expect(fake.runs).toBe(0);
    expect(fake.creates).toEqual([]);
    // Before the gateway read-back and before any writer: the first thing the run does.
    expect(fake.readBacks).toBe(0);
    expect(fake.writers).toBe(0);
  };

  it('a bad LAST step (its repo not given now) behind a good first one: zero sends', async () => {
    const { result } = run(pack(), memoryProgress(), reader({ [REPO]: fx.dir }));
    await expect(result).rejects.toThrow(SeedStop);
    await expect(result).rejects.toThrow(
      /^1 sourced external step\(s\) are not proven from their repos: last \(efs-project\/second@[0-9a-f]{40}:docs\/page\.md\): no local checkout of efs-project\/second was given .*Nothing was sent\.$/,
    );
    zero();
  });

  it('a bad LAST step (its blob changed since the load) behind a good first one: zero sends', async () => {
    const real = reader({ [REPO]: fx.dir, 'efs-project/second': fx.dir });
    const changed: SourceReader = (s) =>
      s.repo === 'efs-project/second' ? PAGE.slice(1) : real(s);
    const { result } = run(pack(), memoryProgress(), changed);
    await expect(result).rejects.toThrow(
      /last \(.*\): the blob is 23 bytes, and the step declares 24\. Nothing was sent\./,
    );
    zero();
  });

  it('no reader at all: every sourced step named, zero sends', async () => {
    const { result } = run(pack());
    await expect(result).rejects.toThrow(
      /^2 sourced external step\(s\) are not proven .*first .*last .*Nothing was sent\.$/,
    );
    zero();
  });

  it('on a resume too: with the first two steps done, the bad last one still stops it first', async () => {
    const seed = pack();
    const progress = memoryProgress();
    const [r, first] = seed.steps;
    if (!r || !first) throw new Error('pack');
    progress.put('r', {
      state: 'done',
      digest: progress.stepDigest(r),
      out: { kind: 'folder', ref: { kind: 'root' } },
      parts: 0,
      txs: [],
      measured: true,
    });
    progress.put('first', {
      state: 'done',
      digest: progress.stepDigest(first),
      out: { kind: 'file', subject: `0x${'5'.repeat(64)}`, revision: '0xr1' },
      parts: 1,
      txs: [],
      measured: true,
    });
    const { result } = run(seed, progress, reader({ [REPO]: fx.dir }));
    await expect(result).rejects.toThrow(/last \(.*\): no local checkout .*Nothing was sent\./);
    zero();
  });
});

describe('old packs and old progress records are unchanged (digests computed at b4c74f71)', () => {
  // A file-form external step, exactly as before this change.
  const OLD_CID = 'bafkreid7i63vm5q2i3tnjjgzn4gyurci7bcjeniatuptvukjh5ohopaz5a';
  const old = () =>
    parseSeed(
      doc([
        {
          id: 'pic',
          by: 'a',
          do: 'external',
          in: 'r',
          name: 'pic.png',
          mediaType: 'image/png',
          file: 'pic.png',
          locator: `ipfs://${OLD_CID}`,
        },
      ]),
      () => Buffer.from(PNG_V1).toString('base64'),
    );

  it('has the same pack digest and step digests', () => {
    const seed = old();
    const p = memoryProgress();
    expect(seed.digest).toBe('54d74f975677abb57ec80cd2b2ffc84832739f7f9b860c7a184488c32eaafedc');
    expect(seed.steps.map((s) => p.stepDigest(s))).toEqual([
      'a57a22bdf3b355100400c4353d26f6278e50b2e1e026836c3ad52a470cd3b7ca',
      '5a9d74cdf4805b8fa00a078f1b63fe2a80a91082f62475d5d39d0da9e0172397',
    ]);
  });

  it('resumes a progress record written before: both steps already saved, nothing sent', async () => {
    const progress = memoryProgress();
    progress.put('r', {
      state: 'done',
      digest: 'a57a22bdf3b355100400c4353d26f6278e50b2e1e026836c3ad52a470cd3b7ca',
      out: { kind: 'folder', ref: { kind: 'root' } },
      parts: 0,
      txs: [],
      measured: true,
    });
    progress.put('pic', {
      state: 'done',
      digest: '5a9d74cdf4805b8fa00a078f1b63fe2a80a91082f62475d5d39d0da9e0172397',
      out: { kind: 'file', subject: `0x${'5'.repeat(64)}`, revision: '0xr1' },
      parts: 1,
      txs: [],
      measured: true,
    });
    const { result, lines } = run(old(), progress);
    await result;
    expect(lines).toEqual([
      '[1/2] r (root, curator a): already saved',
      '[2/2] pic (external, curator a): already saved',
    ]);
    // The read-back before any send is unchanged: one for the one external step.
    expect(fake.readBacks).toBe(1);
    expect(fake.sends + fake.runs).toBe(0);
  });
});

describe('pnpm seed:network --source-repo (the command, in this process; nothing fetched)', () => {
  class Exit extends Error {}
  const cli = async (args: string[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'efs-seed-cli-'));
    const lines: string[] = [];
    const say = (...a: unknown[]) => {
      lines.push(a.map(String).join(' '));
    };
    const fetched: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      fetched.push(String(url));
      throw new Error('no network in this test');
    });
    const spies = [
      vi.spyOn(console, 'log').mockImplementation(say),
      vi.spyOn(console, 'error').mockImplementation(say),
      vi.spyOn(console, 'warn').mockImplementation(say),
      vi.spyOn(process, 'exit').mockImplementation((code?: string | number | null) => {
        throw new Exit(`exit ${code}`);
      }),
    ];
    try {
      writeFileSync(join(dir, 'deployment.json'), '{}');
      mkdirSync(join(dir, 'pack'));
      writeFileSync(
        join(dir, 'pack', 'seed.json'),
        JSON.stringify(doc([sourced('pic', 'media/pic.png', PNG_V1)])),
      );
      // A reference measured on other content: a run that got past loading the pack stops here, exit 2.
      writeFileSync(
        join(dir, 'other.json'),
        JSON.stringify({
          schema: GAS_SCHEMA,
          content: '0x0bad',
          measuredOn: { chainId: 1 },
          steps: {},
        }),
      );
      await runCli([
        '--deployment',
        join(dir, 'deployment.json'),
        '--rpc',
        'http://127.0.0.1:9/',
        '--content',
        join(dir, 'pack'),
        '--state',
        join(dir, 'state'),
        '--plan',
        '--gas-reference',
        join(dir, 'other.json'),
        ...args,
      ]);
      lines.push('finished');
    } catch (e) {
      lines.push(e instanceof Error ? e.message : String(e));
    } finally {
      for (const spy of spies) spy.mockRestore();
      vi.unstubAllGlobals();
      rmSync(dir, { recursive: true, force: true });
    }
    return { out: lines.join('\n'), fetched };
  };

  it('refuses a pack with a sourced step and no --source-repo, before anything is fetched', async () => {
    const r = await cli([]);
    expect(r.out).toMatch(
      /seed: step pic \(efs-project\/fixture@[0-9a-f]{40}:media\/pic\.png\): no local checkout of efs-project\/fixture was given/,
    );
    expect(r.fetched).toEqual([]);
  });

  it('refuses a bad --source-repo, before anything is fetched', async () => {
    const r = await cli(['--source-repo', 'fixture']);
    expect(r.out).toContain('--source-repo fixture: expected owner/name=DIR');
    expect(r.out).toContain('Nothing was fetched or sent.');
    expect(r.fetched).toEqual([]);
  });

  it('loads the pack from the repo given, and goes on to its next check', async () => {
    const r = await cli(['--source-repo', `${REPO}=${fx.dir}`]);
    expect(r.out).toContain('was measured on other content');
    expect(r.out).not.toContain('no local checkout');
    expect(r.fetched).toEqual([]);
  });
});

describe('the git the seed runs', () => {
  it('knows --no-lazy-fetch (git 2.44 or later): without it every sourced read is refused', () => {
    const version = git(fx.dir, ['version']);
    expect(() => git(fx.dir, ['--no-lazy-fetch', 'version']), version).not.toThrow();
  });
});

describe('a partial clone: the read never fetches (PM repro, 2026-12-20)', () => {
  /**
   * git asked about an object a partial clone lacks fetches it from the clone's promisor remote,
   * unless lazy fetching is off. Each case: the object is missing before the load, the load is
   * refused, and the object is STILL missing after it (checked with lazy fetching off).
   */
  interface Partial {
    readonly bare: string;
    readonly blobless: string;
    readonly treeless: string;
    /** A commit pushed to the remote after the clones: neither clone has it. */
    readonly later: string;
  }
  let pc: Partial | undefined;
  let why = '';
  const noLazy = { ...env, GIT_NO_LAZY_FETCH: '1' };
  /** Whether `dir` holds `oid`, asked with lazy fetching off (so asking never fetches it). */
  const holds = (dir: string, oid: string) => {
    try {
      execFileSync('git', ['--no-lazy-fetch', 'cat-file', '-e', oid], {
        cwd: dir,
        env: noLazy,
        stdio: 'ignore',
      });
      return true;
    } catch {
      return false;
    }
  };
  beforeAll(() => {
    const base = realpathSync(mkdtempSync(join(tmpdir(), 'efs-seed-partial-')));
    const bare = join(base, 'remote.git');
    try {
      git(base, ['clone', '-q', '--bare', `file://${fx.dir}`, bare]);
      git(bare, ['config', 'uploadpack.allowFilter', 'true']);
      git(bare, ['config', 'uploadpack.allowAnySHA1InWant', 'true']);
      const blobless = join(base, 'blobless');
      const treeless = join(base, 'treeless');
      git(base, ['clone', '-q', '--filter=blob:none', '--no-checkout', `file://${bare}`, blobless]);
      git(base, ['clone', '-q', '--filter=tree:0', '--no-checkout', `file://${bare}`, treeless]);
      // A later commit on the remote, with a blob of its own: pushed after both clones.
      const blob = git(bare, ['hash-object', '-w', '--stdin'], PNG_V3);
      const tree = git(bare, ['mktree'], Buffer.from(`100644 blob ${blob}\tlater.png\n`));
      const later = git(bare, ['commit-tree', tree, '-p', fx.c2, '-m', 'later']);
      git(bare, ['update-ref', 'refs/heads/main', later]);
      pc = { bare, blobless, treeless, later };
    } catch (e) {
      why = `this git can't make a partial clone over file:// (${(e as Error).message.split('\n')[0]})`;
    }
  });
  const ready = (ctx: { skip: (note?: string) => void }): Partial => {
    if (!pc) ctx.skip(why);
    return pc as Partial;
  };
  const refusal =
    /is not in this checkout: .*a partial clone holds only some objects, and the seed never fetches.*Fetch it there yourself, then run again/;

  it('a blobless clone: a blob it lacks is refused, and still missing after', (ctx) => {
    const p = ready(ctx);
    const oid = git(fx.dir, ['rev-parse', `${fx.c1}:media/pic.png`]);
    expect(holds(p.blobless, oid)).toBe(false);
    expect(holds(p.blobless, fx.c1)).toBe(true);
    expect(() =>
      load([sourced('pic', 'media/pic.png', PNG_V1)], reader({ [REPO]: p.blobless })),
    ).toThrow(refusal);
    expect(holds(p.blobless, oid)).toBe(false);
  });

  it('a commit the remote has and the clone lacks is refused, and still missing after', (ctx) => {
    const p = ready(ctx);
    expect(holds(p.bare, p.later)).toBe(true);
    expect(holds(p.blobless, p.later)).toBe(false);
    const step = sourced('later', 'later.png', PNG_V3, {
      source: { repo: REPO, commit: p.later, path: 'later.png' },
    });
    expect(() => load([step], reader({ [REPO]: p.blobless }))).toThrow(refusal);
    expect(holds(p.blobless, p.later)).toBe(false);
  });

  it('a treeless clone: a tree it lacks is refused, and still missing after', (ctx) => {
    const p = ready(ctx);
    expect(holds(p.treeless, fx.c1)).toBe(true);
    expect(holds(p.treeless, fx.tree)).toBe(false);
    expect(() =>
      load([sourced('pic', 'media/pic.png', PNG_V1)], reader({ [REPO]: p.treeless })),
    ).toThrow(refusal);
    expect(holds(p.treeless, fx.tree)).toBe(false);
  });
});

describe('a malformed sourced step is refused before its blob is read', () => {
  it('checks in, name, mediaType, the declared shapes and the source first', () => {
    const reads: string[] = [];
    const spy: SourceReader = (s) => {
      reads.push(s.path);
      return reader()(s);
    };
    const good = sourced('big', 'big.pdf', BIG_PDF);
    for (const over of [
      { in: 'nope' },
      { in: undefined },
      { name: '' },
      { name: undefined },
      { mediaType: 'video/mp4' },
      { length: -1 },
      { sha256: 'abc' },
      { locator: 'https://example.invalid/big.pdf' },
      { locator: root(PNG_V1) },
      { source: { repo: REPO, commit: 'HEAD', path: 'big.pdf' } },
      { source: { repo: REPO, commit: fx.c1, path: '../big.pdf' } },
    ])
      expect(() => load([{ ...good, ...over }], spy), JSON.stringify(over)).toThrow(/^seed: /);
    expect(reads).toEqual([]);
    // The same step, well formed, is read once.
    expect(load([good], spy).external.get('big')?.length).toBe(BIG_PDF.length);
    expect(reads).toEqual(['big.pdf']);
  });
});

describe('a path matches only the exact bytes git stores (Codex, 2026-12-20)', () => {
  const FOUR = new TextEncoder().encode('four');
  let one: { odd: string; real: string; both: string };
  beforeAll(() => {
    const blob = (b: Uint8Array) => git(fx.dir, ['hash-object', '-w', '--stdin'], b);
    const four = blob(FOUR);
    const png = blob(PNG_V1);
    // mktree -z takes each name as raw bytes: 0xFF alone is not UTF-8.
    const tree = (...rows: [string, Buffer][]) =>
      git(
        fx.dir,
        ['mktree', '-z'],
        Buffer.concat(
          rows.flatMap(([oid, name]) => [
            Buffer.from(`100644 blob ${oid}\t`),
            name,
            Buffer.from([0]),
          ]),
        ),
      );
    const commit = (t: string) => git(fx.dir, ['commit-tree', t, '-m', 'names']);
    one = {
      odd: commit(tree([four, Buffer.from([0xff])])),
      real: commit(tree([four, Buffer.from('\uFFFD', 'utf8')])),
      both: commit(tree([four, Buffer.from([0xff])], [png, Buffer.from('ok.png')])),
    };
  });
  const at = (commit: string, path: string, bytes: Uint8Array, mediaType = 'text/markdown') =>
    sourced('n', path, bytes, { mediaType, source: { repo: REPO, commit, path } });

  it('a name that is the raw byte 0xFF is not U+FFFD: refused as absent', () => {
    expect(() => load([at(one.odd, '\uFFFD', FOUR)])).toThrow(/commit [0-9a-f]{40} has no \uFFFD/);
  });

  it('a real file named U+FFFD (EF BF BD) is found', () => {
    expect(load([at(one.real, '\uFFFD', FOUR)]).external.get('n')).toEqual(FOUR);
  });

  it('a plainly absent name is refused', () => {
    expect(() => load([at(one.odd, 'nope.md', FOUR)])).toThrow(/has no nope\.md/);
  });

  it('a valid sibling beside a name that is not UTF-8 is found', () => {
    expect(load([at(one.both, 'ok.png', PNG_V1, 'image/png')]).external.get('n')).toEqual(PNG_V1);
  });

  it('a lone surrogate in a pack path is refused at parse, before any repo is read', () => {
    for (const path of ['a\uD800.md', 'docs/\uDC00', '\uD83D'])
      expect(() =>
        inspectSeedDoc(
          doc([
            sourced('n', 'docs/page.md', PAGE, { source: { repo: REPO, commit: fx.c1, path } }),
          ]),
          noFiles,
        ),
      ).toThrow(/source\.path: a path with an unpaired surrogate/);
    // A paired one (an emoji) is ordinary text.
    expect(() =>
      inspectSeedDoc(
        doc([
          sourced('n', 'docs/page.md', PAGE, {
            source: { repo: REPO, commit: fx.c1, path: 'docs/\uD83D\uDE00.md' },
          }),
        ]),
        noFiles,
      ),
    ).not.toThrow();
  });
});

describe("a large file's declared root must be one a root can be (Codex, 2026-12-20)", () => {
  const B32 = 'abcdefghijklmnopqrstuvwxyz234567';
  /** Multibase "b": lower-case base32, unpadded, as the CID spec writes it. */
  const cidOf = (bytes: number[]) => {
    let out = 'b';
    let bits = 0;
    let value = 0;
    for (const byte of bytes) {
      value = ((value << 8) | byte) & 0xffff;
      bits += 8;
      while (bits >= 5) {
        out += B32[(value >>> (bits - 5)) & 31];
        bits -= 5;
      }
    }
    if (bits > 0) out += B32[(value << (5 - bits)) & 31];
    return out;
  };
  const digest = [...createHash('sha256').update('x').digest()];
  const big = 1024 * 1024 + 1;
  const SHA = sha(new Uint8Array([1]));
  const problem = (cid: string) => declaredLocatorProblem(`ipfs://${cid}`, big, SHA);
  const real = ipfsCidOf(BIG_PDF);

  it('takes a real dag-pb root, and the encoder here gives the same text', () => {
    expect(real).toHaveLength(59);
    expect(problem(real)).toBeUndefined();
    expect(cidOf([0x01, 0x70, 0x12, 0x20, ...digest])).toMatch(/^bafybei[a-z2-7]{52}$/);
    expect(problem(cidOf([0x01, 0x70, 0x12, 0x20, ...digest]))).toBeUndefined();
  });

  it('refuses a root that cannot exist', () => {
    const cases: Record<string, string> = {
      'too short (bafybeia)': 'bafybeia',
      'a hash length of 33': cidOf([0x01, 0x70, 0x12, 0x21, ...digest, 0]),
      'a digest one byte long': cidOf([0x01, 0x70, 0x12, 0x20, ...digest, 7]),
      'a digest one byte short': cidOf([0x01, 0x70, 0x12, 0x20, ...digest.slice(1)]),
      'stray padding bits': real.slice(0, -1) + B32[B32.indexOf(real.slice(-1)) | 1],
      'another codec (dag-cbor)': cidOf([0x01, 0x71, 0x12, 0x20, ...digest]),
      'another hash (sha2-512)': cidOf([0x01, 0x70, 0x13, 0x40, ...digest, ...digest]),
      'upper case': real.toUpperCase(),
      'one upper-case letter':
        real.slice(0, 20) + real.slice(20, 21).toUpperCase() + real.slice(21),
    };
    for (const [what, cid] of Object.entries(cases)) expect(problem(cid), what).toBeDefined();
  });

  it('refuses it at inspection, so an impossible root is never even unverified', () => {
    const step = sourced('big', 'big.pdf', BIG_PDF, { locator: 'ipfs://bafybeia' });
    expect(() => inspectSeedDoc(doc([step]), noFiles)).toThrow(
      /not a UnixFS root this seed's recipe/,
    );
  });
});

describe('each path segment must match exactly one entry (Codex, 2026-12-20)', () => {
  let commit: string;
  beforeAll(() => {
    const blob = (b: Uint8Array) => git(fx.dir, ['hash-object', '-w', '--stdin'], b);
    const first = blob(PNG_V1);
    const second = blob(PNG_V2);
    // mktree -z keeps both entries: one tree holding `x` twice, and the folder `d` twice.
    const mktree = (rows: string[]) =>
      git(fx.dir, ['mktree', '-z'], Buffer.from(rows.map((r) => `${r}\0`).join('')));
    const inner = mktree([`100644 blob ${first}\tpic.png`]);
    const other = mktree([`100644 blob ${second}\tpic.png`]);
    const tree = mktree([
      `100644 blob ${first}\tx`,
      `100644 blob ${second}\tx`,
      `040000 tree ${inner}\td`,
      `040000 tree ${other}\td`,
    ]);
    expect(git(fx.dir, ['ls-tree', tree]).split('\n')).toHaveLength(4);
    commit = git(fx.dir, ['commit-tree', tree, '-m', 'twice']);
  });
  // Each declaration matches the FIRST entry's bytes, so first-match-wins would accept it.
  const at = (path: string) =>
    sourced('t', path, PNG_V1, { mediaType: 'image/png', source: { repo: REPO, commit, path } });

  it('a file the tree holds twice (x) is ambiguous: refused, though its bytes match the first', () => {
    expect(() => load([at('x')])).toThrow(/x is ambiguous at commit [0-9a-f]{40}: 2 entries/);
  });

  it('a folder on the way held twice (d) is ambiguous: refused', () => {
    expect(() => load([at('d/pic.png')])).toThrow(
      /d is ambiguous at commit [0-9a-f]{40}: 2 entries/,
    );
  });
});

describe('the local launcher leaves a sourced step out, never quietly (loadSeedLeavingOutSourced)', () => {
  // tools/dev/arcade.ts seedPack reads no other repo: it loads a pack with its sourced steps left
  // out, the rest proven as loadSeed proves them, and says what it left out.
  const pack = (steps: unknown[]) => {
    const dir = mkdtempSync(join(tmpdir(), 'efs-seed-leaving-out-'));
    writeFileSync(join(dir, 'seed.json'), JSON.stringify(doc(steps)));
    writeFileSync(join(dir, 'mid.md'), '# Mid');
    return dir;
  };
  const mid = { id: 'mid', by: 'a', do: 'file', in: 'r', name: 'mid.md', text: 'mid.md' };
  it('loads the rest, proven, and names each sourced step as declared; reads no repo', () => {
    const dir = pack([sourced('pic', 'media/pic.png', PNG_V1), mid]);
    const { seed, leftOut } = loadSeedLeavingOutSourced(dir);
    expect(seed.steps.map((s) => s.id)).toEqual(['r', 'mid']);
    expect(seed.external.size).toBe(0);
    expect(leftOut.map((s) => [s.id, s.source.path, s.length])).toEqual([
      ['pic', 'media/pic.png', PNG_V1.length],
    ]);
    rmSync(dir, { recursive: true, force: true });
  });
  it("still checks a sourced step's declared grammar, and refuses a step that names one left out", () => {
    const bad = pack([sourced('pic', 'media/pic.png', PNG_V1, { sha256: '0x00' })]);
    expect(() => loadSeedLeavingOutSourced(bad)).toThrow(/sha256/);
    const linked = pack([
      sourced('pic', 'media/pic.png', PNG_V1),
      { id: 'l', by: 'a', do: 'link', in: 'r', name: 'again.png', target: 'pic' },
    ]);
    expect(() => loadSeedLeavingOutSourced(linked)).toThrow(/"pic" is not an earlier step/);
    for (const d of [bad, linked]) rmSync(d, { recursive: true, force: true });
  });
  it('a pack with no sourced step loads exactly as loadSeed loads it', () => {
    const dir = pack([mid]);
    const { seed, leftOut } = loadSeedLeavingOutSourced(dir);
    expect(leftOut).toEqual([]);
    expect(seed.digest).toBe(parseSeed(doc([mid]), noFiles).digest);
    rmSync(dir, { recursive: true, force: true });
  });
});
