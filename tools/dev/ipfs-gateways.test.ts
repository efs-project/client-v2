import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { parseSeed, rawCidOf } from '../seed/content.ts';
import {
  chooseExternals,
  IPFS_GATEWAY_ENV,
  ipfsGatewayConfig,
  ipfsGatewaysFrom,
} from './ipfs-gateways.ts';

const jpeg = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n]);
const pictures: Record<string, Uint8Array> = { 'x.jpg': jpeg(1), 'y.jpg': jpeg(2) };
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
        locator: `ipfs://${cidOf(pictures[`${n}.jpg`] as Uint8Array)}`,
      })),
      { id: 'mark', by: 'a', do: 'mark', words: ['gallery'] },
    ],
  },
  (f) => (f === 'own.png' ? PNG : Buffer.from(pictures[f] as Uint8Array).toString('base64')),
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

describe('which IPFS pictures the launcher seeds', () => {
  it('with no gateway: none, reading nothing, in one line saying what the folder shows', async () => {
    const readBack = vi.fn();
    const { seed: kept, lines } = await chooseExternals(seed, [], readBack);
    expect(kept.steps.map((s) => s.id)).toEqual(['gallery', 'own', 'mark']);
    expect(lines).toEqual([
      '2 IPFS pictures skipped: not pinned / no gateway given (--ipfs-gateway). Nothing is published for them.',
    ]);
    expect(readBack).not.toHaveBeenCalled();
  });

  it('with a gateway: those it serves exactly, saying which it left out', async () => {
    const readBack = vi.fn(async (s: { id: string }) => ({
      status: s.id === 'tp-x' ? 'VERIFIED' : 'UNAVAILABLE',
    }));
    const { seed: kept, lines } = await chooseExternals(seed, ['https://a.example'], readBack);
    expect(kept.steps.map((s) => s.id)).toEqual(['gallery', 'own', 'tp-x', 'mark']);
    expect(lines).toEqual([
      'IPFS picture y.jpg skipped: https://a.example did not serve exactly its bytes (UNAVAILABLE). Nothing is published for it.',
    ]);
  });

  it('a pack with no external step is handed over as it is', async () => {
    const plain = { ...seed, steps: seed.steps.filter((s) => s.do !== 'external') };
    expect(await chooseExternals(plain, [], vi.fn())).toEqual({ seed: plain, lines: [] });
  });
});
