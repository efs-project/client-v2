import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { keyFileCommittable, publicDevAddresses, readKey } from './keys.ts';

// Anvil's public key #1: never a real key.
const KEY = '59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const dir = mkdtempSync(join(tmpdir(), 'efs-seed-keys-'));
const file = (name: string, text: string, mode: number) => {
  const p = join(dir, name);
  writeFileSync(p, text);
  chmodSync(p, mode);
  return p;
};

describe('a curator key is read only from a private file or the environment', () => {
  it('reads a mode 600 file or the variable, with or without 0x', () => {
    expect(readKey('a', file('a.key', `0x${KEY}\n`, 0o600), {})).toBe(`0x${KEY}`);
    expect(readKey('b', undefined, { EFS_SEED_KEY_B: KEY.toUpperCase() })).toBe(`0x${KEY}`);
  });

  it('refuses a file other users can read, both ways at once, neither, and a bad key', () => {
    expect(() => readKey('a', file('open.key', KEY, 0o644), {})).toThrow(
      /readable by other users \(mode 644\)/,
    );
    expect(() => readKey('a', file('both.key', KEY, 0o600), { EFS_SEED_KEY_A: KEY })).toThrow(
      /not both/,
    );
    expect(() => readKey('a', undefined, {})).toThrow(/never read from the command line/);
    expect(() => readKey('a', undefined, { EFS_SEED_KEY_A: '1234' })).toThrow(/not 64 hex digits/);
  });

  it('never prints the key in a refusal', () => {
    try {
      readKey('a', undefined, { EFS_SEED_KEY_A: `${KEY}00` });
    } catch (e) {
      expect((e as Error).message).not.toContain(KEY);
    }
  });

  it('treats a file outside every worktree as safe, and an unignored one inside this repo as committable', () => {
    expect(keyFileCommittable(join(dir, 'a.key'))).toBe(false);
    expect(keyFileCommittable(join(import.meta.dirname, 'keys.ts'))).toBe(true);
  });

  it('knows the public anvil accounts', async () => {
    const pub = await publicDevAddresses();
    expect(pub.has('0x70997970c51812dc3a010c7d01b50e0d17dc79c8')).toBe(true);
  });
});
