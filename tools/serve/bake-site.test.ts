import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bake } from './bake-site.ts';

const root = mkdtempSync(join(tmpdir(), 'efs-bake-'));
const dist = join(root, 'dist');
mkdirSync(join(dist, 'assets'), { recursive: true });
writeFileSync(join(dist, 'index.html'), '<!doctype html>');
writeFileSync(join(dist, 'assets', 'a.js'), 'x');
writeFileSync(join(dist, 'assets', 'dev-accounts-wJFgJOkM.js'), 'dev');
writeFileSync(join(dist, 'assets', 'not-dev-accounts-x.js'), 'y');
writeFileSync(join(dist, 'efs.config.json'), '{"networks":[]}');
const files = new Map([
  ['efs.config.json', '{"defaultNetwork":"n"}\n'],
  ['deployments/n.json', '{"chainId":1}'],
]);

describe('site:bake', () => {
  it('copies the build and writes the config and deployment over it', () => {
    const out = join(root, 'site');
    expect(bake(dist, out, files)).toEqual({
      files: 5,
      bytes: 15 + 1 + 1 + 23 + 13,
      dropped: ['assets/dev-accounts-wJFgJOkM.js'],
    });
    expect(readFileSync(join(out, 'efs.config.json'), 'utf8')).toBe('{"defaultNetwork":"n"}\n');
    expect(readFileSync(join(out, 'deployments', 'n.json'), 'utf8')).toBe('{"chainId":1}');
    expect(readFileSync(join(dist, 'efs.config.json'), 'utf8')).toBe('{"networks":[]}');
  });

  it('leaves out the dev wallet chunk and keeps everything else (client lead 2026-12-14)', () => {
    const out = join(root, 'site');
    expect(existsSync(join(out, 'assets', 'dev-accounts-wJFgJOkM.js'))).toBe(false);
    expect(existsSync(join(dist, 'assets', 'dev-accounts-wJFgJOkM.js'))).toBe(true);
    expect(readFileSync(join(out, 'assets', 'not-dev-accounts-x.js'), 'utf8')).toBe('y');
  });

  it('refuses a folder with files in it, a build without index.html, and a path outside', () => {
    expect(() => bake(dist, join(root, 'site'), files)).toThrow(/not empty/);
    expect(() => bake(join(root, 'nothing'), join(root, 'x'), files)).toThrow(/pnpm build first/);
    expect(() => bake(dist, join(root, 'y'), new Map([['../evil.json', '{}']]))).toThrow(/outside/);
    expect(existsSync(join(root, 'y'))).toBe(false);
  });
});
