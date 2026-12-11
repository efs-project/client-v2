import type { Efs, Lens } from '@efs/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPathLabels, readProperty } from './properties.ts';

/** The SDK's label reads load lazily, answered by each test. */
const sdk = vi.hoisted(() => ({ labelOf: vi.fn(), topicName: vi.fn() }));
vi.mock('@efs/sdk/tags', () => sdk);

const efs = {} as Efs;
const o = { lens: {} as Lens, signal: new AbortController().signal };
const key = { kind: 'label', langs: ['en'] } as const;
const label = (text: string) => ({ text, lang: 'en', author: '0xa1', record: '0x01' });

afterEach(() => vi.resetAllMocks());

describe('properties', () => {
  it('reads a node’s label with who set it; proven absence is null, unknown is undefined', async () => {
    sdk.labelOf.mockResolvedValueOnce({ status: 'PRESENT', label: label('Clouds') });
    expect(await readProperty(efs, { kind: 'path', words: ['clouds'] }, key, o)).toEqual({
      text: 'Clouds',
      by: '0xa1',
      lang: 'en',
    });
    sdk.labelOf.mockResolvedValueOnce({ status: 'ABSENT_PROVEN' });
    expect(await readProperty(efs, { kind: 'home', address: '0xbb' }, key, o)).toBeNull();
    expect(sdk.labelOf.mock.calls[1]?.[1]).toEqual({ kind: 'home', address: '0xbb' });
    sdk.labelOf.mockResolvedValueOnce({ status: 'UNKNOWN' });
    expect(await readProperty(efs, { kind: 'path', words: ['x'] }, key, o)).toBeUndefined();
    sdk.labelOf.mockRejectedValueOnce(new Error('down'));
    expect(await readProperty(efs, { kind: 'path', words: ['x'] }, key, o)).toBeUndefined();
  });

  it('reads every prefix of a path in one call: a label, or null (the word is its name)', async () => {
    sdk.topicName.mockResolvedValueOnce({
      status: 'PRESENT',
      segments: [
        { word: 'clouds', name: 'Clouds', source: 'word', label: label('Clouds') },
        { word: 'cirrus', name: 'cirrus', source: 'none' },
      ],
    });
    expect(await readPathLabels(efs, ['clouds', 'cirrus'], key, o)).toEqual([
      { text: 'Clouds', by: '0xa1', lang: 'en' },
      null,
    ]);
    expect(sdk.topicName).toHaveBeenCalledTimes(1);
    sdk.topicName.mockResolvedValueOnce({ status: 'UNKNOWN' });
    expect(await readPathLabels(efs, ['clouds'], key, o)).toBeUndefined();
  });
});
