import type { Efs } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { describe, expect, it, vi } from 'vitest';
import { PlaceKeys } from './place-keys.ts';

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
});
