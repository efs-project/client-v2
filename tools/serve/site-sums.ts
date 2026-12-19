// A baked site's checksums: every file of the final folder and its SHA-256, in `sha256sum` format
// (SHA256SUMS: `<hex>  <path>`, one a line, sorted by the path's bytes), and beside it a small JSON
// record of what the folder was baked from (the build's release.json and the network). Both are
// kept beside the folder, never in it: the folder is what gets published, unchanged, and the list
// never names itself. release.json identifies the build; these identify what a reader downloads.
//
//   pnpm site:bake … --out DIR [--sums FILE]   writes FILE (default DIR.SHA256SUMS) and FILE.json
//   pnpm site:sums --dir DIR [--sums FILE]     the same for a folder already baked (and edited)
//   pnpm site:verify --dir DIR [--sums FILE]   offline: every listed file present and unchanged,
//                                              nothing else there, and FILE.json (if kept) agrees
//
// From inside the folder, `sha256sum -c ../DIR.SHA256SUMS` (or `shasum -a 256 -c`) checks it too.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

export const SUMS_SCHEMA = 'efs-site-sums/0-experimental';

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

/** Where the sums go when none is named: beside the folder, `DIR.SHA256SUMS`. */
export const defaultSumsPath = (dir: string) => `${resolve(dir)}.SHA256SUMS`;

/** The identity record kept beside the sums. */
export const identityPath = (sums: string) => `${sums}.json`;

/**
 * Every entry under `dir`: its regular files' relative paths, and anything else (a link, a socket,
 * an empty folder as `path/`: it lists no file, yet it changes the folder's IPFS root CID).
 */
function entries(dir: string, prefix = ''): { files: string[]; other: string[] } {
  const files: string[] = [];
  const other: string[] = [];
  for (const e of readdirSync(join(dir, prefix), { withFileTypes: true })) {
    const path = `${prefix}${e.name}`;
    if (e.isDirectory()) {
      const inner = entries(dir, `${path}/`);
      if (inner.files.length === 0 && inner.other.length === 0) other.push(`${path}/`);
      files.push(...inner.files);
      other.push(...inner.other);
    } else if (e.isFile()) files.push(path);
    else other.push(path);
  }
  return { files, other };
}

const byBytes = (a: string, b: string) => Buffer.compare(Buffer.from(a), Buffer.from(b));

/** `sha256sum` writes a path with a newline or backslash escaped; a site never has one. */
function plainPath(path: string): string {
  if (/[\n\r\\]/.test(path)) throw new Error(`refusing a path sha256sum would escape: ${path}`);
  return path;
}

/** The folder's SHA256SUMS text. Throws on anything but regular files and folders. */
export function sha256sums(dir: string): string {
  const { files, other } = entries(dir);
  if (other.length > 0) throw new Error(`not a regular file: ${other.sort(byBytes).join(', ')}`);
  return files
    .map(plainPath)
    .sort(byBytes)
    .map((path) => `${sha256(readFileSync(join(dir, path)))}  ${path}\n`)
    .join('');
}

/** SHA256SUMS text as path → hash; throws on any line `sha256sums` would not write. */
export function parseSums(text: string): Map<string, string> {
  const sums = new Map<string, string>();
  if (text === '' || !text.endsWith('\n')) throw new Error('bad SHA256SUMS: empty or unterminated');
  for (const line of text.slice(0, -1).split('\n')) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/.exec(line);
    const path = match?.[2];
    if (!match?.[1] || !path || sums.has(path) || /[\r\\]/.test(path))
      throw new Error(`bad SHA256SUMS line: ${line}`);
    sums.set(path, match[1]);
  }
  return sums;
}

interface Json {
  readonly [key: string]: unknown;
}

function readJson(dir: string, path: string): Json {
  const file = join(dir, path);
  if (!existsSync(file)) throw new Error(`${dir} has no ${path}: not a baked site`);
  const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new Error(`${path} is not a JSON object`);
  return value as Json;
}

const object = (value: unknown): Json =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : {};

/**
 * The identity record for `dir` and its `sums`: the sums' own hash, the input build (release.json's
 * sha256, its release identity, and its source) and the network, as the folder's efs.config.json
 * names it. Read from the folder itself, so a folder edited after the bake is described as it is.
 */
export function siteIdentity(dir: string, sums: string): string {
  const listed = parseSums(sums);
  const releaseSha256 = listed.get('release.json');
  if (releaseSha256 === undefined) throw new Error('the sums list no release.json');
  const release = readJson(dir, 'release.json');
  const source = object(release.source);
  const config = readJson(dir, 'efs.config.json');
  const networks = Array.isArray(config.networks) ? config.networks.map(object) : [];
  const network = networks.find((n) => n.id === config.defaultNetwork) ?? networks[0] ?? {};
  const deployment = typeof network.deployment === 'string' ? network.deployment : undefined;
  const count = Array.isArray(config.countNetworks) ? config.countNetworks.map(object) : [];
  const bytes = [...listed.keys()].reduce((n, p) => n + readFileSync(join(dir, p)).length, 0);
  const record = {
    schema: SUMS_SCHEMA,
    sums: { sha256: sha256(sums), files: listed.size, bytes },
    build: {
      releaseSha256,
      schema: release.schema,
      commit: source.commit,
      tree: source.tree,
      dirty: source.dirty,
    },
    network: {
      id: network.id,
      label: network.label,
      chainId: network.chainId,
      core: network.core,
      deployment,
      deploymentSha256: deployment === undefined ? undefined : listed.get(deployment),
    },
    ...(count.length > 0
      ? { countNetworks: count.map((n) => ({ id: n.id, label: n.label, chainId: n.chainId })) }
      : {}),
  };
  return `${JSON.stringify(record, null, 2)}\n`;
}

/** The real path `file` would have, its folder resolved through links (macOS's /var is one). */
function realTarget(file: string): string {
  const parent = dirname(resolve(file));
  return join(existsSync(parent) ? realpathSync(parent) : parent, basename(file));
}

/**
 * Throws unless `sums` (and its identity record) can be written for `dir`: outside it, so the
 * folder stays as baked and the list never names itself, and new, so no kept record is replaced.
 */
export function checkSumsTarget(dir: string, sums: string): void {
  const root = existsSync(dir) ? realpathSync(dir) : resolve(dir);
  for (const file of [sums, identityPath(sums)]) {
    const rel = relative(root, realTarget(file));
    if (rel === '' || (rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel)))
      throw new Error(`${file} is inside ${dir}: keep the sums beside the folder, not in it`);
    if (existsSync(file))
      throw new Error(`${file} exists: give a new path, or remove it on purpose first`);
  }
}

/** Writes `dir`'s SHA256SUMS to `sums` and its identity record beside it (checkSumsTarget first). */
export function writeSiteSums(dir: string, sums: string = defaultSumsPath(dir)) {
  checkSumsTarget(dir, sums);
  const text = sha256sums(dir);
  const identity = siteIdentity(dir, text);
  writeFileSync(sums, text);
  writeFileSync(identityPath(sums), identity);
  return {
    sums: resolve(sums),
    identity: resolve(identityPath(sums)),
    files: parseSums(text).size,
  };
}

export interface Verdict {
  readonly ok: boolean;
  readonly files: number;
  /** Listed, not in the folder. */
  readonly missing: readonly string[];
  /** Listed, with other bytes. */
  readonly changed: readonly string[];
  /** In the folder, not listed (links and other non-files included). */
  readonly extra: readonly string[];
  /** The identity record beside the sums: as the folder says, absent, or not. */
  readonly identity: 'ok' | 'absent' | 'mismatch';
}

/** Checks `dir` against `sums` (SHA256SUMS text) and, when given, its identity record. Offline. */
export function verifySite(dir: string, sums: string, identity?: string): Verdict {
  const listed = parseSums(sums);
  const { files, other } = entries(dir);
  const present = new Set(files);
  const missing = [...listed.keys()].filter((p) => !present.has(p)).sort(byBytes);
  const changed = [...listed]
    .filter(([p, hash]) => present.has(p) && sha256(readFileSync(join(dir, p))) !== hash)
    .map(([p]) => p)
    .sort(byBytes);
  const extra = [...files.filter((p) => !listed.has(p)), ...other].sort(byBytes);
  const clean = missing.length === 0 && changed.length === 0 && extra.length === 0;
  const verdict =
    identity === undefined
      ? 'absent'
      : clean && siteIdentity(dir, sums) === identity
        ? 'ok'
        : 'mismatch';
  return {
    ok: clean && verdict !== 'mismatch',
    files: listed.size,
    missing,
    changed,
    extra,
    identity: verdict,
  };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string' },
      sums: { type: 'string' },
      verify: { type: 'boolean' },
    },
  });
  if (!values.dir) throw new Error('--dir DIR is required (a baked site folder)');
  const sums = values.sums ?? defaultSumsPath(values.dir);
  if (!values.verify) {
    console.log(JSON.stringify({ event: 'summed', ...writeSiteSums(values.dir, sums) }));
    return;
  }
  if (!existsSync(sums)) throw new Error(`no ${sums}: give --sums FILE`);
  const record = identityPath(sums);
  const verdict = verifySite(
    values.dir,
    readFileSync(sums, 'utf8'),
    existsSync(record) ? readFileSync(record, 'utf8') : undefined,
  );
  console.log(JSON.stringify({ event: 'verified', dir: resolve(values.dir), ...verdict }));
  if (!verdict.ok) process.exit(1);
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
