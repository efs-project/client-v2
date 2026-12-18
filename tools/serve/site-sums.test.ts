import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CSP } from '../../apps/web/vite.config.ts';
import { bake } from './bake-site.ts';
import { siteFilesFromArgs } from './network-site.ts';
import { FRAME_BASE, frameOverlay } from './player-frame.ts';
import {
  defaultSumsPath,
  identityPath,
  parseSums,
  SUMS_SCHEMA,
  sha256sums,
  verifySite,
  writeSiteSums,
} from './site-sums.ts';

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');
const root = mkdtempSync(join(tmpdir(), 'efs-sums-'));
const dist = join(root, 'dist');
const page = `<!doctype html><head><meta http-equiv="Content-Security-Policy" content="${CSP}" /></head>`;
const release = `${JSON.stringify({ schema: 'efs-client-release/0-experimental', source: { commit: 'c'.repeat(40), tree: 't'.repeat(40), dirty: false } }, null, 2)}\n`;
mkdirSync(join(dist, 'assets'), { recursive: true });
mkdirSync(join(dist, 'icons'), { recursive: true });
writeFileSync(join(dist, 'index.html'), page);
writeFileSync(join(dist, 'release.json'), release);
writeFileSync(join(dist, 'THIRD_PARTY_LICENSES.txt'), 'licenses');
writeFileSync(join(dist, 'player.html'), '<!doctype html>player');
writeFileSync(join(dist, 'assets', 'entry-a.js'), 'entry');
writeFileSync(join(dist, 'assets', 'dev-accounts-wJFgJOkM.js'), 'dev');
writeFileSync(join(dist, 'icons', 'efs-icons.svg'), '<svg/>');
const LEDGER = `0x${'ab'.repeat(20)}`;
const deployment = join(root, 'efs-deployment.json');
writeFileSync(deployment, JSON.stringify({ chainId: 14853, ledger: LEDGER }));

/** Bakes the fixture for Testnet 5 with `extra` flags into `name`, sums beside it. */
function bakeSite(name: string, extra: Record<string, string> = {}) {
  const { files } = siteFilesFromArgs({ network: 'humanode-testnet5', deployment, ...extra });
  const out = join(root, name);
  const result = bake(dist, out, frameOverlay(page, files), defaultSumsPath(out));
  return { out, result, sums: readFileSync(result.sums ?? '', 'utf8') };
}

const plain = bakeSite('plain', { 'count-network': 'humanode-mainnet' });

describe('site:bake checksums', () => {
  it('lists the final folder in sha256sum format, sorted, beside it and not in it', () => {
    const lines = plain.sums.trimEnd().split('\n');
    for (const line of lines) expect(line).toMatch(/^[0-9a-f]{64} {2}[^ ]/);
    expect(plain.sums.endsWith('\n')).toBe(true);
    const paths = lines.map((l) => l.slice(66));
    expect(paths).toEqual([
      'THIRD_PARTY_LICENSES.txt',
      'assets/entry-a.js',
      'deployments/humanode-testnet5.json',
      'efs.config.json',
      'icons/efs-icons.svg',
      'index.html',
      'player.html',
      'release.json',
    ]);
    // Every byte listed is the folder's, and the folder holds nothing else: not the list itself.
    for (const [path, hash] of parseSums(plain.sums))
      expect(sha256(readFileSync(join(plain.out, path)))).toBe(hash);
    expect(plain.result.sums).toBe(`${plain.out}.SHA256SUMS`);
    expect(readdirSync(plain.out)).not.toContain('SHA256SUMS');
    expect(readdirSync(root)).toContain('plain.SHA256SUMS');
    expect(readdirSync(root)).toContain('plain.SHA256SUMS.json');
  });

  it('leaves out the dev-only chunk and keeps release.json byte for byte', () => {
    expect(plain.result.dropped).toEqual(['assets/dev-accounts-wJFgJOkM.js']);
    expect(plain.sums).not.toContain('dev-accounts');
    expect(readFileSync(join(plain.out, 'release.json'), 'utf8')).toBe(release);
    expect(parseSums(plain.sums).get('release.json')).toBe(sha256(release));
    // With no frame opted in, index.html is the build's own.
    expect(parseSums(plain.sums).get('index.html')).toBe(sha256(page));
  });

  it('records the input build and the network beside the sums', () => {
    const identity = JSON.parse(readFileSync(identityPath(plain.result.sums ?? ''), 'utf8'));
    expect(identity).toEqual({
      schema: SUMS_SCHEMA,
      sums: { sha256: sha256(plain.sums), files: 8, bytes: plain.result.bytes },
      build: {
        releaseSha256: sha256(release),
        schema: 'efs-client-release/0-experimental',
        commit: 'c'.repeat(40),
        tree: 't'.repeat(40),
        dirty: false,
      },
      network: {
        id: 'humanode-testnet5',
        label: 'Humanode Testnet 5',
        chainId: 14853,
        core: LEDGER,
        deployment: 'deployments/humanode-testnet5.json',
        deploymentSha256: sha256(readFileSync(deployment)),
      },
      countNetworks: [{ id: 'humanode-mainnet', label: 'Humanode', chainId: 5234 }],
    });
  });

  it('is the same, byte for byte, for two bakes of the same inputs', () => {
    const again = bakeSite('again', { 'count-network': 'humanode-mainnet' });
    expect(again.sums).toBe(plain.sums);
    expect(readFileSync(identityPath(again.result.sums ?? ''), 'utf8')).toBe(
      readFileSync(identityPath(plain.result.sums ?? ''), 'utf8'),
    );
  });

  it("lists the player overlay's index.html, not the build's", () => {
    const site = bakeSite('player', { 'player-origin': 'http://localhost:42261' });
    const html = readFileSync(join(site.out, 'index.html'), 'utf8');
    expect(html).toContain('frame-src http://localhost:42261 blob:');
    expect(parseSums(site.sums).get('index.html')).toBe(sha256(html));
    expect(parseSums(site.sums).get('index.html')).not.toBe(sha256(page));
    expect(verifySite(site.out, site.sums).ok).toBe(true);
    // "self" names the build's own policy: its index.html is the build's.
    const self = bakeSite('player-self', { 'player-origin': 'self' });
    expect(parseSums(self.sums).get('index.html')).toBe(sha256(page));
  });

  it("lists the video frame overlay's index.html, not the build's", () => {
    const site = bakeSite('video', { 'video-frame': 'youtube-nocookie' });
    const html = readFileSync(join(site.out, 'index.html'), 'utf8');
    expect(html).toContain(`${FRAME_BASE} https://www.youtube-nocookie.com`);
    expect(parseSums(site.sums).get('index.html')).toBe(sha256(html));
    expect(parseSums(site.sums).get('index.html')).not.toBe(sha256(page));
    expect(verifySite(site.out, site.sums).ok).toBe(true);
  });

  it('refuses sums inside the folder or over a kept record, before writing anything', () => {
    const { files } = siteFilesFromArgs({ network: 'humanode-testnet5', deployment });
    const out = join(root, 'refused');
    expect(() => bake(dist, out, files, join(out, 'SHA256SUMS'))).toThrow(/inside/);
    expect(() => bake(dist, out, files, join(out, 'sub', 'SHA256SUMS'))).toThrow(/inside/);
    expect(() => bake(dist, out, files, plain.result.sums)).toThrow(/exists/);
    const bare = join(root, 'bare');
    mkdirSync(bare);
    writeFileSync(join(bare, 'index.html'), page);
    expect(() => bake(bare, out, files, join(root, 'bare.SHA256SUMS'))).toThrow(/release\.json/);
    expect(existsSync(out)).toBe(false);
  });
});

describe('site:verify', () => {
  const kept = readFileSync(identityPath(plain.result.sums ?? ''), 'utf8');
  const fresh = (name: string) => bakeSite(name, { 'count-network': 'humanode-mainnet' });

  it('passes the folder as baked, with its identity record', () => {
    expect(verifySite(plain.out, plain.sums, kept)).toEqual({
      ok: true,
      files: 8,
      missing: [],
      changed: [],
      extra: [],
      identity: 'ok',
    });
    expect(verifySite(plain.out, plain.sums).identity).toBe('absent');
  });

  it('catches a missing, a changed and an extra file, and a link', () => {
    const site = fresh('tampered');
    rmSync(join(site.out, 'player.html'));
    writeFileSync(join(site.out, 'assets', 'entry-a.js'), 'evil');
    writeFileSync(join(site.out, 'assets', 'dev-accounts-wJFgJOkM.js'), 'dev');
    symlinkSync(join(site.out, 'index.html'), join(site.out, 'link.html'));
    expect(verifySite(site.out, site.sums, kept)).toEqual({
      ok: false,
      files: 8,
      missing: ['player.html'],
      changed: ['assets/entry-a.js'],
      extra: ['assets/dev-accounts-wJFgJOkM.js', 'link.html'],
      identity: 'mismatch',
    });
  });

  it('catches an empty folder: it lists no file, yet it changes the IPFS root CID', () => {
    const site = fresh('empty-folder');
    mkdirSync(join(site.out, 'assets', 'empty'));
    expect(verifySite(site.out, site.sums)).toMatchObject({
      ok: false,
      missing: [],
      changed: [],
      extra: ['assets/empty/'],
    });
    // A folder holding only an empty folder is caught there too.
    rmSync(join(site.out, 'assets', 'empty'), { recursive: true });
    mkdirSync(join(site.out, 'nested', 'empty'), { recursive: true });
    expect(verifySite(site.out, site.sums).extra).toEqual(['nested/empty/']);
  });

  it('catches an identity record that is not for this folder', () => {
    const other = JSON.parse(kept);
    other.network.chainId = 5234;
    expect(verifySite(plain.out, plain.sums, `${JSON.stringify(other, null, 2)}\n`)).toMatchObject({
      ok: false,
      identity: 'mismatch',
    });
  });

  it('refuses a malformed list', () => {
    expect(() => verifySite(plain.out, '')).toThrow(/bad SHA256SUMS/);
    expect(() => verifySite(plain.out, plain.sums.trimEnd())).toThrow(/bad SHA256SUMS/);
    expect(() => verifySite(plain.out, `${'0'.repeat(64)} index.html\n`)).toThrow(/bad/);
    const line = plain.sums.split('\n')[0];
    expect(() => verifySite(plain.out, `${line}\n${line}\n`)).toThrow(/bad/);
  });

  it('refuses to sum a folder with an empty folder in it, at the bake and in site:sums', () => {
    const site = fresh('empty-sums');
    mkdirSync(join(site.out, 'empty'));
    expect(() => sha256sums(site.out)).toThrow(/not a regular file: empty\//);
    const next = join(root, 'empty-sums.after.SHA256SUMS');
    expect(() => writeSiteSums(site.out, next)).toThrow(/not a regular file: empty\//);
    expect(existsSync(next)).toBe(false);
    // The bake sums its own folder, so a build with an empty folder is refused there too.
    const build = join(root, 'dist-empty');
    mkdirSync(join(build, 'empty'), { recursive: true });
    writeFileSync(join(build, 'index.html'), page);
    writeFileSync(join(build, 'release.json'), release);
    const { files } = siteFilesFromArgs({ network: 'humanode-testnet5', deployment });
    const out = join(root, 'empty-bake');
    expect(() => bake(build, out, files, `${out}.SHA256SUMS`)).toThrow(
      /not a regular file: empty\//,
    );
    expect(existsSync(`${out}.SHA256SUMS`)).toBe(false);
  });

  it('sums a folder edited after the bake (site:sums), so the record names what ships', () => {
    const site = fresh('edited');
    const config = join(site.out, 'efs.config.json');
    writeFileSync(
      config,
      readFileSync(config, 'utf8').replace('"testnet": true', '"testnet": true '),
    );
    expect(verifySite(site.out, site.sums).changed).toEqual(['efs.config.json']);
    const next = join(root, 'edited.after.SHA256SUMS');
    const written = writeSiteSums(site.out, next);
    expect(written.files).toBe(8);
    const sums = readFileSync(next, 'utf8');
    expect(sums).toBe(sha256sums(site.out));
    expect(verifySite(site.out, sums, readFileSync(identityPath(next), 'utf8')).ok).toBe(true);
  });
});
