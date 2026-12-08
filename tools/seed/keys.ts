// A curator's signing key, read the way contracts-v2's efs-deploy reads its own: from a file only
// its owner can read (mode 600, documented place ~/.config/efs/seed-a.key and seed-b.key), or from
// an environment variable (EFS_SEED_KEY_A, EFS_SEED_KEY_B). Never from the command line, never
// printed, and never one of the keys every anvil node prints, on a network that is not loopback.
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import type { CuratorKey } from './content.ts';

export const KEY_ENV: Readonly<Record<CuratorKey, string>> = {
  a: 'EFS_SEED_KEY_A',
  b: 'EFS_SEED_KEY_B',
};

/** The mnemonic every anvil and hardhat node prints at start: its keys are public. */
export const PUBLIC_DEV_MNEMONIC = 'test test test test test test test test test test test junk';

/** The repository this tool lives in: a key file inside it must be one git ignores. */
const REPO_ROOT = resolve(import.meta.dirname, '..', '..');

/**
 * True when `path` is inside `root`'s git worktree and git does not ignore it, so it could be
 * committed. A path outside every worktree is fine.
 */
export function keyFileCommittable(path: string, root = REPO_ROOT): boolean {
  const real = realpathSync(path);
  const top = spawnSync('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8' });
  const repo = top.status === 0 ? realpathSync(top.stdout.trim()) : null;
  if (!repo || !(real === repo || real.startsWith(`${repo}/`))) return false;
  const ignored = spawnSync('git', ['-C', dirname(real), 'check-ignore', '-q', '--', real]);
  return ignored.status !== 0;
}

/**
 * The curator's key as 0x-prefixed hex, from `file` or the environment variable (one, not both).
 * Throws a message that names where it looked and never the key.
 */
export function readKey(
  curator: CuratorKey,
  file: string | undefined,
  env: NodeJS.ProcessEnv = process.env,
): `0x${string}` {
  const variable = KEY_ENV[curator];
  const fromEnv = env[variable];
  const flag = `--key-file-${curator}`;
  if (file && fromEnv)
    throw new Error(`Give curator ${curator}'s key one way: ${flag} or ${variable}, not both.`);
  if (!file && !fromEnv)
    throw new Error(
      `No key for curator ${curator}: pass ${flag} PATH (a mode 600 file, e.g. ~/.config/efs/seed-${curator}.key) or set ${variable}. A key is never read from the command line.`,
    );
  let text = fromEnv ?? '';
  if (file) {
    const path = resolve(file);
    let mode: number;
    try {
      mode = statSync(path).mode;
    } catch (e) {
      throw new Error(`${flag} ${path}: ${(e as NodeJS.ErrnoException).code ?? 'unreadable'}`);
    }
    if (mode & 0o077)
      throw new Error(
        `${flag} ${path} is readable by other users (mode ${(mode & 0o777).toString(8)}); chmod 600 it. Nothing was read from it.`,
      );
    if (keyFileCommittable(path))
      throw new Error(
        `${flag} ${path} is inside this repository and git does not ignore it, so it could be committed. Move it out (the documented place is ~/.config/efs/seed-${curator}.key, mode 600). Nothing was read from it.`,
      );
    text = readFileSync(path, 'utf8');
  }
  const key = text.trim().replace(/^0x/i, '');
  if (!/^[0-9a-fA-F]{64}$/.test(key))
    throw new Error(`Curator ${curator}'s key (${file ? flag : variable}) is not 64 hex digits.`);
  return `0x${key.toLowerCase()}`;
}

/** The addresses of the public dev mnemonic's first 20 accounts, lower-case. */
export async function publicDevAddresses(): Promise<ReadonlySet<string>> {
  const { mnemonicToAccount } = await import('viem/accounts');
  const out = new Set<string>();
  for (let i = 0; i < 20; i++)
    out.add(mnemonicToAccount(PUBLIC_DEV_MNEMONIC, { addressIndex: i }).address.toLowerCase());
  return out;
}

/**
 * Throwaway demo keys for the two curators, for test networks only (James, 2026-12-08: "Just make
 * up test accounts to get the demo working and we can make it real later"): `dir`/seed-a.key and
 * seed-b.key, created when missing (mode 600, in a mode 700 folder, never overwritten). Nothing
 * here prints, logs or returns a key: only the paths, and which files were created now.
 */
export async function demoKeyFiles(dir: string): Promise<{
  readonly files: Readonly<Record<CuratorKey, string>>;
  readonly created: readonly CuratorKey[];
}> {
  const { generatePrivateKey } = await import('viem/accounts');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const mode = statSync(dir).mode & 0o777;
  if (mode & 0o077)
    throw new Error(
      `${dir} is open to other users (mode ${mode.toString(8)}); chmod 700 it. Nothing was written.`,
    );
  const files = { a: resolve(dir, 'seed-a.key'), b: resolve(dir, 'seed-b.key') };
  const created: CuratorKey[] = [];
  for (const k of ['a', 'b'] as const) {
    try {
      writeFileSync(files[k], `${generatePrivateKey()}\n`, { mode: 0o600, flag: 'wx' });
      created.push(k);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  return { files, created };
}
