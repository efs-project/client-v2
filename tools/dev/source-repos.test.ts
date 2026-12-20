import { execFileSync } from 'node:child_process';
import { mkdtempSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { devSources, SOURCE_REPO_FLAG, sourceRepoValues } from './source-repos.ts';

describe('the launcher’s --source-repo: the seed’s own parsing, checked before anything starts', () => {
  it('takes each value, both forms, in order; none is no reader', () => {
    expect(
      sourceRepoValues([
        '--humanode',
        SOURCE_REPO_FLAG,
        'efs-project/content=../content',
        '--ipfs-gateway',
        'http://127.0.0.1:8080',
        `${SOURCE_REPO_FLAG}=a/b=/x`,
      ]),
    ).toEqual(['efs-project/content=../content', 'a/b=/x']);
    expect(sourceRepoValues(['--humanode'])).toEqual([]);
    expect(devSources(['--humanode'])).toBeUndefined();
  });

  it('refuses a flag with no value, and a value it can’t use (sourceRepos)', () => {
    for (const argv of [[SOURCE_REPO_FLAG], [SOURCE_REPO_FLAG, '--humanode']])
      expect(() => devSources(argv), argv.join(' ')).toThrow(/--source-repo needs owner\/name=DIR/);
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'efs-dev-source-')));
    for (const bad of [
      'content',
      'Efs-Project/content=' + dir,
      'efs-project/content=' + join(dir, 'missing'),
    ])
      expect(() => devSources([SOURCE_REPO_FLAG, bad]), bad).toThrow();
    expect(() =>
      devSources([SOURCE_REPO_FLAG, `a/b=${dir}`, SOURCE_REPO_FLAG, `a/b=${dir}`]),
    ).toThrow();
  });

  it('reads the blob at the commit named, never the working tree (gitSources)', () => {
    const dir = realpathSync(mkdtempSync(join(tmpdir(), 'efs-dev-source-repo-')));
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
    const git = (args: string[], input = '') =>
      execFileSync('git', args, { cwd: dir, env, input, stdio: ['pipe', 'pipe', 'pipe'] })
        .toString('utf8')
        .trim();
    git(['init', '-q', '--initial-branch=main']);
    const oid = git(['hash-object', '-w', '--stdin'], 'the bytes');
    git(['update-index', '--add', '--cacheinfo', `100644,${oid},d/a.bin`]);
    const commit = git(['commit-tree', git(['write-tree']), '-m', 'c']);
    const read = devSources([SOURCE_REPO_FLAG, `efs-project/content=${dir}`]);
    expect(
      Buffer.from(
        read?.({ repo: 'efs-project/content', commit, path: 'd/a.bin' }) ?? [],
      ).toString(),
    ).toBe('the bytes');
    expect(() => read?.({ repo: 'other/repo', commit, path: 'd/a.bin' })).toThrow();
  });
});
