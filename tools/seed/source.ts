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
// is matched as a pattern and no symlink is followed; each segment must match exactly one entry, by
// its raw bytes, or the path is refused as ambiguous. Replace refs are ignored
// (--no-replace-objects), and the caller's GIT_* variables are not passed to git, so neither can
// swap the objects read. Blobs are read raw (cat-file blob: no filters, no textconv).
//
// A partial clone (--filter=blob:none, --filter=tree:0) answers a question about an object it
// lacks by fetching it from its promisor remote: a network request whose object id the pack chose.
// So git runs with lazy fetching off (--no-lazy-fetch and GIT_NO_LAZY_FETCH=1), every object is
// asked for with `cat-file -e` before it is read, and one this checkout lacks is refused as
// missing, never fetched (source.test.ts proves the object is still missing afterwards).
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
  // Never fetch an object this checkout lacks (a partial clone's lazy fetch). Both forms: the
  // variable, and the option, which makes a git too old to know it (before 2.44) fail loudly on
  // every read instead of quietly ignoring the variable and fetching.
  env.GIT_NO_LAZY_FETCH = '1';
  try {
    return execFileSync('git', ['--no-replace-objects', '--no-lazy-fetch', '-C', dir, ...args], {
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

/** One entry of a tree (ls-tree -z): its mode, type, object id, and its name's raw bytes. */
interface TreeEntry {
  readonly mode: string;
  readonly type: string;
  readonly oid: string;
  /** Exactly the bytes git stores: never decoded, so a name that isn't UTF-8 matches nothing. */
  readonly name: Buffer;
}

/** Whether this checkout holds `oid` itself (lazy fetching is off, so asking never fetches it). */
function holds(dir: string, oid: string): boolean {
  try {
    git(dir, ['cat-file', '-e', oid]);
    return true;
  } catch {
    return false;
  }
}

/** The refusal for an object this checkout doesn't hold: what is true, and what to do. */
const missing = (what: string, oid: string, dir: string): Error =>
  new Error(
    `${what} ${oid} is not in this checkout: ${dir} does not hold it (a partial clone holds only some objects, and the seed never fetches). Fetch it there yourself, then run again`,
  );

/**
 * A tree's entries, split on NUL as bytes. Each name is the raw bytes after the entry's first TAB
 * (git writes mode, type and id in ASCII before it), never decoded: decoding a whole listing as
 * UTF-8 turns a name that isn't UTF-8 into U+FFFD, which a pack's path could then match (Codex,
 * 2026-12-20). A sibling with such a name is simply another entry, matched by nobody.
 */
function treeEntries(dir: string, tree: string): TreeEntry[] {
  const out = git(dir, ['ls-tree', '-z', '--full-tree', tree]);
  const entries: TreeEntry[] = [];
  for (let at = 0; at < out.length; ) {
    let end = out.indexOf(0, at);
    if (end < 0) end = out.length;
    const line = out.subarray(at, end);
    at = end + 1;
    if (line.length === 0) continue;
    const tab = line.indexOf(0x09);
    if (tab < 0) throw new Error(`git ls-tree gave an entry with no name in tree ${tree}`);
    const [mode = '', type = '', oid = ''] = line.subarray(0, tab).toString('latin1').split(' ');
    entries.push({ mode, type, oid, name: Buffer.from(line.subarray(tab + 1)) });
  }
  return entries;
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
    if (!holds(dir, source.commit)) throw missing('commit', source.commit, dir);
    const kind = git(dir, ['cat-file', '-t', source.commit]).toString('utf8').trim();
    if (kind !== 'commit') throw new Error(`${source.commit} is a ${kind} in ${dir}, not a commit`);
    // Walk the commit's tree one path segment at a time: nothing is a pattern, no link is followed,
    // and each tree is asked for before it is listed (a treeless clone lacks them).
    const parts = source.path.split('/');
    // The root tree's id from the commit object itself (`^{tree}` would look the tree up too).
    const header = /^tree ([0-9a-f]{40})\n/.exec(
      git(dir, ['cat-file', 'commit', source.commit]).toString('latin1'),
    );
    if (!header) throw new Error(`commit ${source.commit} names no tree git can read here`);
    let tree = header[1] as string;
    let entry: TreeEntry | undefined;
    for (const [i, part] of parts.entries()) {
      const here = parts.slice(0, i + 1).join('/');
      const folder = i === 0 ? 'the root folder' : parts.slice(0, i).join('/');
      if (!holds(dir, tree)) throw missing(`the tree of ${folder} at that commit,`, tree, dir);
      // Byte for byte against the segment's UTF-8 (well formed: content.ts refuses a lone surrogate).
      const want = Buffer.from(part, 'utf8');
      // Exactly one: a tree can hold a name twice (mktree), and first-match-wins would let the
      // pack's bytes pick which (Codex, 2026-12-20). Only this segment's matches are counted.
      const found = treeEntries(dir, tree).filter((e) => e.name.equals(want));
      if (found.length > 1)
        throw new Error(
          `${here} is ambiguous at commit ${source.commit}: ${found.length} entries in its folder have that name, so the path names no one file`,
        );
      entry = found[0];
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
    if (!holds(dir, last.oid)) throw missing(`the blob of ${source.path},`, last.oid, dir);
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
