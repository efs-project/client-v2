// A sourced external step's bytes (content.ts, `source: { repo, commit, path }`), read from the
// operator's own local checkout of the repo, as one exact blob at the named commit: never HEAD,
// never the working tree, never a fetch. A pack names only the repo; which folder holds it is the
// operator's (`--source-repo name=DIR`), so a pack can't make the seed read anywhere else. Any
// clone or mirror that has the commit works: the commit pins the tree, and the step's length,
// sha256 and IPFS root pin the bytes (content.ts sourcedBytesProblem).
//
// Refused, each saying why: a repo with no folder given, a folder that is not a git repo itself
// (git never walks up into a parent repo: GIT_CEILING_DIRECTORIES), a commit the folder doesn't
// have or an object that isn't a commit, a path the commit doesn't hold, and a path that is a
// folder, a symlink (mode 120000), a submodule (160000) or anything else that isn't a plain blob
// (100644 or 100755). Paths are walked through the commit's own trees, entry by entry, so nothing
// is matched as a pattern and no symlink is followed. Replace refs are ignored
// (--no-replace-objects), and the caller's GIT_* variables are not passed to git, so neither can
// swap the objects read. Blobs are read raw (cat-file blob: no filters, no textconv).
import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, statSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { SourceReader, SourceRef } from './content.ts';

/** The command line's `--source-repo NAME=DIR` values as a map, or throws saying which is wrong. */
export function sourceRepos(values: readonly string[]): ReadonlyMap<string, string> {
  const repos = new Map<string, string>();
  for (const value of values) {
    const eq = value.indexOf('=');
    const name = eq > 0 ? value.slice(0, eq) : '';
    const dir = eq > 0 ? value.slice(eq + 1) : '';
    if (!/^[a-z0-9][a-z0-9._-]{0,99}\/[a-z0-9][a-z0-9._-]{0,99}$/.test(name) || dir === '')
      throw new Error(
        `--source-repo ${value}: expected owner/name=DIR (efs-project/content=../content), the repo as the pack names it and a local checkout of it`,
      );
    if (repos.has(name)) throw new Error(`--source-repo ${name} is given twice`);
    const full = resolve(dir);
    if (!existsSync(full) || !statSync(full).isDirectory())
      throw new Error(`--source-repo ${name}=${dir}: no such folder`);
    repos.set(name, realpathSync(full));
  }
  return repos;
}

/** One git command in `dir`, and only there: its stdout, or throws with git's own message. */
function git(dir: string, args: readonly string[], maxBuffer = 16 * 1024 * 1024): Buffer {
  // Nothing of the caller's git setup steers the read: no GIT_DIR, GIT_OBJECT_DIRECTORY,
  // GIT_ALTERNATE_OBJECT_DIRECTORIES or GIT_REPLACE_REF_BASE from the environment.
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env))
    if (v !== undefined && !k.startsWith('GIT_')) env[k] = v;
  env.GIT_CEILING_DIRECTORIES = dirname(dir);
  env.GIT_NO_REPLACE_OBJECTS = '1';
  env.GIT_TERMINAL_PROMPT = '0';
  try {
    return execFileSync('git', ['--no-replace-objects', '-C', dir, ...args], {
      env,
      maxBuffer,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (e) {
    const err = e as { stderr?: Buffer; message?: string };
    const said = err.stderr?.toString('utf8').trim().split('\n')[0];
    throw new Error(said || err.message || 'git failed');
  }
}

/** One entry of a tree (ls-tree -z): its mode, type, object id and name. */
interface TreeEntry {
  readonly mode: string;
  readonly type: string;
  readonly oid: string;
  readonly name: string;
}

function treeEntries(dir: string, tree: string): TreeEntry[] {
  const out = git(dir, ['ls-tree', '-z', '--full-tree', tree]).toString('utf8');
  return out
    .split('\0')
    .filter((line) => line.length > 0)
    .map((line) => {
      const tab = line.indexOf('\t');
      const [mode = '', type = '', oid = ''] = line.slice(0, tab).split(' ');
      return { mode, type, oid, name: line.slice(tab + 1) };
    });
}

/**
 * A SourceReader over local checkouts, by repo name (sourceRepos). Each read checks the folder is
 * a git repo, the commit is a commit there, and the path is a plain blob in that commit's tree,
 * then returns the blob's bytes exactly. content.ts holds them to the step.
 */
export function gitSources(repos: ReadonlyMap<string, string>): SourceReader {
  return (source: SourceRef): Uint8Array => {
    const dir = repos.get(source.repo);
    if (!dir)
      throw new Error(
        `no local checkout of ${source.repo} was given (--source-repo ${source.repo}=DIR): the seed reads the blob from it at the commit and never fetches`,
      );
    try {
      git(dir, ['rev-parse', '--git-dir']);
    } catch (e) {
      throw new Error(`${dir} is not a git repo (${(e as Error).message})`);
    }
    let kind: string;
    try {
      kind = git(dir, ['cat-file', '-t', source.commit]).toString('utf8').trim();
    } catch {
      throw new Error(
        `commit ${source.commit} is not in ${dir}: fetch it there yourself (the seed never fetches)`,
      );
    }
    if (kind !== 'commit') throw new Error(`${source.commit} is a ${kind} in ${dir}, not a commit`);
    // Walk the commit's tree one path segment at a time: nothing is a pattern, no link is followed.
    const parts = source.path.split('/');
    let tree = `${source.commit}^{tree}`;
    let entry: TreeEntry | undefined;
    for (const [i, part] of parts.entries()) {
      const here = parts.slice(0, i + 1).join('/');
      entry = treeEntries(dir, tree).find((e) => e.name === part);
      if (!entry) throw new Error(`commit ${source.commit} has no ${here}`);
      if (i === parts.length - 1) break;
      if (entry.mode === '120000')
        throw new Error(`${here} is a symlink at commit ${source.commit}: not followed`);
      if (entry.mode === '160000')
        throw new Error(`${here} is a submodule at commit ${source.commit}: not read`);
      if (entry.type !== 'tree')
        throw new Error(`${here} is not a folder at commit ${source.commit}`);
      tree = entry.oid;
    }
    const last = entry as TreeEntry;
    if (last.mode === '120000')
      throw new Error(`${source.path} is a symlink at commit ${source.commit}, not a file`);
    if (last.mode === '160000')
      throw new Error(`${source.path} is a submodule at commit ${source.commit}, not a file`);
    if (last.type !== 'blob' || (last.mode !== '100644' && last.mode !== '100755'))
      throw new Error(
        `${source.path} is a ${last.type === 'tree' ? 'folder' : `${last.type} (mode ${last.mode})`} at commit ${source.commit}, not a file`,
      );
    const type = git(dir, ['cat-file', '-t', last.oid]).toString('utf8').trim();
    if (type !== 'blob') throw new Error(`${source.path}'s object is a ${type}, not a blob`);
    const size = Number(git(dir, ['cat-file', '-s', last.oid]).toString('utf8').trim());
    if (!Number.isSafeInteger(size) || size < 0)
      throw new Error(`${source.path}: git gave no size for its blob`);
    const bytes = git(dir, ['cat-file', 'blob', last.oid], size + 1024);
    if (bytes.length !== size)
      throw new Error(`${source.path}: git gave ${bytes.length} of the blob's ${size} bytes`);
    return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  };
}
