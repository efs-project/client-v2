import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadSeed, parseSeed, rawCidOf, type Seed } from '../seed/content.ts';
import {
  chooseExternals,
  IPFS_GATEWAY_ENV,
  ipfsGatewayConfig,
  ipfsGatewaysFrom,
} from './ipfs-gateways.ts';

const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n]);
const pictures: Record<string, Uint8Array> = {
  'x.jpg': jpeg(1),
  'y.jpg': jpeg(2),
  'small-x.jpg': jpeg(3),
  'small-y.jpg': jpeg(4),
};
const b64 = (f: string) => Buffer.from(pictures[f] as Uint8Array).toString('base64');
const cidOf = (b: Uint8Array) => rawCidOf(createHash('sha256').update(b).digest());
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]).toString('base64');
const seed = parseSeed(
  {
    schema: 'efs-seed/1',
    curators: { a: { name: 'One' }, b: { name: 'Two' } },
    steps: [
      { id: 'gallery', by: 'a', do: 'path', words: ['gallery'] },
      {
        id: 'own',
        by: 'a',
        do: 'file',
        in: 'gallery',
        name: 'own.png',
        text: 'own.png',
        mediaType: 'image/png',
      },
      ...['x', 'y'].map((n) => ({
        id: `tp-${n}`,
        by: 'a',
        do: 'external',
        in: 'gallery',
        name: `${n}.jpg`,
        mediaType: 'image/jpeg',
        file: `${n}.jpg`,
        standIn: { text: `small-${n}.jpg`, mediaType: 'image/jpeg' },
        locator: `ipfs://${cidOf(pictures[`${n}.jpg`] as Uint8Array)}`,
      })),
      { id: 'mark', by: 'a', do: 'mark', words: ['gallery'] },
    ],
  },
  (f) => (f === 'own.png' ? PNG : b64(f)),
);

describe('--ipfs-gateway (the local demo)', () => {
  it('takes repeated flags and the environment, as https origins, once each', () => {
    expect(
      ipfsGatewaysFrom(
        [
          'start',
          '--humanode',
          '--ipfs-gateway',
          'https://a.example',
          '--ipfs-gateway=https://b.example/',
        ],
        { [IPFS_GATEWAY_ENV]: 'https://c.example, https://a.example' },
      ),
    ).toEqual(['https://a.example', 'https://b.example', 'https://c.example']);
    expect(ipfsGatewaysFrom(['start'], {})).toEqual([]);
  });

  it('refuses anything but an https origin, and a flag with no value', () => {
    expect(() => ipfsGatewaysFrom(['--ipfs-gateway', 'http://a.example'], {})).toThrow(
      /must be an https origin only/,
    );
    expect(() => ipfsGatewaysFrom(['--ipfs-gateway', 'https://a.example/ipfs'], {})).toThrow(
      /no path/,
    );
    expect(() => ipfsGatewaysFrom(['--ipfs-gateway'], {})).toThrow(/needs an https URL/);
  });

  it('lists exactly the given gateways in the config, or leaves the config as it was', () => {
    expect(ipfsGatewayConfig(['https://a.example', 'https://b.example:8443'])).toEqual({
      ipfsGateways: [
        { url: 'https://a.example/', label: 'a.example' },
        { url: 'https://b.example:8443/', label: 'b.example:8443' },
      ],
    });
    expect(ipfsGatewayConfig([])).toEqual({});
  });
});

/** Each step as what it seeds: kind, id, name, and a file's bytes (base64). */
const shape = (s: Seed) =>
  s.steps.map((x) =>
    x.do === 'file' || x.do === 'external'
      ? [x.do, x.id, x.name, x.do === 'file' ? x.text : x.locator]
      : [x.do, x.id],
  );

describe('which IPFS pictures the launcher seeds', () => {
  it('with no gateway: no external step, each as its small on-chain copy under its name', async () => {
    const readBack = vi.fn();
    const { seed: kept, lines } = await chooseExternals(seed, [], readBack);
    expect(shape(kept)).toEqual([
      ['path', 'gallery'],
      ['file', 'own', 'own.png', PNG],
      ['file', 'tp-x', 'x.jpg', b64('small-x.jpg')],
      ['file', 'tp-y', 'y.jpg', b64('small-y.jpg')],
      ['mark', 'mark'],
    ]);
    expect(lines).toEqual([
      '2 IPFS pictures not pinned / no gateway given (--ipfs-gateway): showing their small on-chain copies.',
    ]);
    expect(readBack).not.toHaveBeenCalled();
  });

  it('with a gateway: the originals it serves exactly, the small copy for any other', async () => {
    const readBack = vi.fn(async (s: { id: string }) => ({
      status: s.id === 'tp-x' ? 'VERIFIED' : 'UNAVAILABLE',
    }));
    const { seed: kept, lines } = await chooseExternals(seed, ['https://a.example'], readBack);
    expect(shape(kept)).toEqual([
      ['path', 'gallery'],
      ['file', 'own', 'own.png', PNG],
      ['external', 'tp-x', 'x.jpg', `ipfs://${cidOf(pictures['x.jpg'] as Uint8Array)}`],
      ['file', 'tp-y', 'y.jpg', b64('small-y.jpg')],
      ['mark', 'mark'],
    ]);
    expect(lines).toEqual([
      'IPFS picture y.jpg: https://a.example did not serve exactly its bytes (UNAVAILABLE); showing its small on-chain copy.',
    ]);
  });

  it('an external step with no small copy is left out, saying so', async () => {
    const bare = { ...seed, standIns: new Map([...seed.standIns].filter(([id]) => id === 'tp-x')) };
    const none = await chooseExternals(bare, [], vi.fn());
    expect(none.seed.steps.map((s) => s.id)).toEqual(['gallery', 'own', 'tp-x', 'mark']);
    expect(none.lines).toEqual([
      '2 IPFS pictures not pinned / no gateway given (--ipfs-gateway): showing 1 of their small on-chain copies.',
    ]);
    const some = await chooseExternals(
      bare,
      ['https://a.example'],
      vi.fn(async () => ({ status: 'MISMATCH' })),
    );
    expect(some.seed.steps.map((s) => s.id)).toEqual(['gallery', 'own', 'tp-x', 'mark']);
    expect(some.lines[1]).toBe(
      'IPFS picture y.jpg: https://a.example did not serve exactly its bytes (MISMATCH); it has no small copy to show.',
    );
  });

  it('the stand-in is not in the digest, and a small copy is checked as a file is', () => {
    const doc = (standIn: unknown) => ({
      schema: 'efs-seed/1',
      curators: { a: { name: 'One' }, b: { name: 'Two' } },
      steps: [
        { id: 'g', by: 'a', do: 'path', words: ['g'] },
        {
          id: 'x',
          by: 'a',
          do: 'external',
          in: 'g',
          name: 'x.jpg',
          mediaType: 'image/jpeg',
          file: 'x.jpg',
          ...(standIn === undefined ? {} : { standIn }),
          locator: `ipfs://${cidOf(pictures['x.jpg'] as Uint8Array)}`,
        },
      ],
    });
    const read = (f: string) => (f === 'own.png' ? PNG : b64(f));
    const plain = parseSeed(doc(undefined), read);
    const withCopy = parseSeed(doc({ text: 'small-x.jpg', mediaType: 'image/jpeg' }), read);
    expect(withCopy.digest).toBe(plain.digest);
    expect(withCopy.steps).toEqual(plain.steps);
    expect(plain.standIns.size).toBe(0);
    expect(withCopy.standIns.get('x')).toEqual({
      text: b64('small-x.jpg'),
      mediaType: 'image/jpeg',
    });
    expect(() => parseSeed(doc({ text: 'own.png', mediaType: 'image/jpeg' }), read)).toThrow(
      /not a JPEG/,
    );
    expect(() => parseSeed(doc('small-x.jpg'), read)).toThrow(/expected \{ text, mediaType \}/);
  });

  it('a pack with no external step is handed over as it is', async () => {
    const plain = { ...seed, steps: seed.steps.filter((s) => s.do !== 'external') };
    expect(await chooseExternals(plain, [], vi.fn())).toEqual({ seed: plain, lines: [] });
  });
});

describe("the gallery pack's 15 IPFS pictures, as the launcher seeds them", () => {
  const gallery = loadSeed(resolve(import.meta.dirname, '../seed/content/humanode-gallery'));
  const ext = gallery.steps.filter((s) => s.do === 'external');
  /** The pictures the gallery folder gets: one entry per name. */
  const inGalleryOf = (s: Seed) => {
    const inGallery = s.steps.flatMap((x) =>
      (x.do === 'file' || x.do === 'external') && x.in === 'gallery' ? [x] : [],
    );
    expect(new Set(inGallery.map((x) => x.name)).size).toBe(inGallery.length);
    return inGallery;
  };

  it('every external step has a small copy', () => {
    expect(ext).toHaveLength(15);
    for (const s of ext) expect(gallery.standIns.has(s.id), s.id).toBe(true);
  });

  it('no gateway: 15 small copies, no external step, 25 pictures', async () => {
    const { seed: kept } = await chooseExternals(gallery, [], vi.fn());
    expect(kept.steps.filter((s) => s.do === 'external')).toHaveLength(0);
    const copies = kept.steps.filter((s) => ext.some((e) => e.id === s.id));
    expect(copies).toHaveLength(15);
    for (const c of copies) expect(c.do).toBe('file');
    expect(inGalleryOf(kept)).toHaveLength(25);
    expect(kept.digest).toBe(gallery.digest);
  });

  it('a gateway serving 14: 14 originals and one small copy, 25 pictures', async () => {
    const missing = 'tp-vortex-dao';
    const { seed: kept } = await chooseExternals(
      gallery,
      ['https://gateway.example'],
      vi.fn(async (s: { id: string }) => ({
        status: s.id === missing ? 'UNAVAILABLE' : 'VERIFIED',
      })),
    );
    expect(kept.steps.filter((s) => s.do === 'external')).toHaveLength(14);
    expect(kept.steps.find((s) => s.id === missing)?.do).toBe('file');
    expect(inGalleryOf(kept)).toHaveLength(25);
    // Same order as the pack: the stand-in takes the original's place.
    expect(kept.steps.map((s) => s.id)).toEqual(gallery.steps.map((s) => s.id));
  });
});
