import { readFileSync } from 'node:fs';
import type { Efs } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { describe, expect, it, vi } from 'vitest';
import { PlaceKeys, writesAt } from './place-keys.ts';

const efsA = { name: 'A' } as unknown as Efs;
const efsB = { name: 'B' } as unknown as Efs;
const path = { kind: 'path', words: ['humanode'] } as unknown as ParentRef;
const home = { kind: 'home', address: '0xAbCd' } as unknown as ParentRef;
const folder = { kind: 'folder', directory: '0xDIR' } as unknown as ParentRef;

/** A path's topic id is the deployment's: here, which SDK instance asked. */
const tags = (fail = false) => ({
  homeId: (a: string) => `0xHOME-${a}`,
  placeRefId: (efs: Efs) => {
    if (fail) throw new Error('no key');
    return `0xTOPIC-${(efs as unknown as { name: string }).name}`;
  },
});

describe('place keys (PM 2026-12-10, item 15)', () => {
  it("one path on two networks: the second never shows the first's key", async () => {
    let realm = 'A';
    const keys = new PlaceKeys(
      () => realm,
      async () => tags() as never,
    );
    await keys.read(efsA, path);
    expect(keys.keyOf(path)).toBe('0xtopic-a');
    realm = 'B';
    expect(keys.keyOf(path)).toBeUndefined();
    await keys.read(efsB, path);
    expect(keys.keyOf(path)).toBe('0xtopic-b');
    // Back on the first network, its own key, read once.
    realm = 'A';
    expect(keys.keyOf(path)).toBe('0xtopic-a');
  });

  it('a read that answers after the network changed lands under the network it was read for', async () => {
    let realm = 'A';
    let release: (m: ReturnType<typeof tags>) => void = () => {};
    const keys = new PlaceKeys(
      () => realm,
      () => new Promise((resolve) => (release = resolve as never)) as never,
    );
    const reading = keys.read(efsA, path);
    realm = 'B';
    release(tags());
    await reading;
    expect(keys.keyOf(path)).toBeUndefined();
    realm = 'A';
    expect(keys.keyOf(path)).toBe('0xtopic-a');
  });

  it('a key that cannot be worked out is said for that network only, and read again on another', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let realm = 'A';
    let fail = true;
    const keys = new PlaceKeys(
      () => realm,
      async () => tags(fail) as never,
    );
    await keys.read(efsA, path);
    expect(keys.failed(path)).toBe(true);
    expect(keys.keyOf(path)).toBeUndefined();
    realm = 'B';
    expect(keys.failed(path)).toBe(false);
    fail = false;
    await keys.read(efsB, path);
    expect(keys.keyOf(path)).toBe('0xtopic-b');
    expect(error).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it("a folder's key needs no read; an address's is its padded word, read once", async () => {
    const load = vi.fn(async () => tags() as never);
    const keys = new PlaceKeys(() => 'A', load);
    expect(keys.keyOf(folder)).toBe('0xdir');
    expect(keys.failed(folder)).toBe(false);
    await keys.read(efsA, folder);
    await keys.read(efsA, home);
    await keys.read(efsA, home);
    expect(keys.keyOf(home)).toBe('0xhome-0xabcd');
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('the writes-off line: said where the buttons were, on the failed network only (PM 2026-12-10)', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    let realm = 'A';
    let release: () => void = () => {};
    const keys = new PlaceKeys(
      () => realm,
      async () => {
        if (realm === 'B') await new Promise<void>((r) => (release = r));
        return tags(realm === 'A') as never;
      },
    );
    // Nothing until the key is read; nothing on a shared gateway; nothing with no place.
    expect(writesAt(keys, path, true)).toBe('none');
    await keys.read(efsA, path);
    expect(writesAt(keys, path, true)).toBe('off');
    expect(writesAt(keys, path, false)).toBe('none');
    expect(writesAt(keys, undefined, true)).toBe('none');
    // Another network: its own key, read; until it is in, neither buttons nor the line.
    realm = 'B';
    const reading = keys.read(efsB, path);
    expect(writesAt(keys, path, true)).toBe('none');
    release();
    await reading;
    expect(writesAt(keys, path, true)).toBe('writes');
    // A folder's key needs no read: its buttons at once.
    expect(writesAt(keys, folder, true)).toBe('writes');
    // The line says what is wrong and that nothing can be saved here until it is fixed.
    const en = JSON.parse(
      readFileSync(new URL('../../ui/messages/en.json', import.meta.url), 'utf8'),
    ) as Record<string, string>;
    expect(en['files.list.writesOff']).toMatch(/^Nothing can be saved here until this is fixed: /);
    expect(en['files.list.writesOff']).toContain("network key couldn't be worked out");
    error.mockRestore();
  });
});
