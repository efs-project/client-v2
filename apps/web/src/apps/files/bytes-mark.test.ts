import { describe, expect, it } from 'vitest';
import { bytesMark, carrierLabel, carrierScheme, outsideChip, rowTitle } from './bytes-mark.ts';

describe('bytesMark', () => {
  it('gives the check to VERIFIED alone: every other grade, known or not, keeps its words', () => {
    expect(bytesMark('VERIFIED')).toBe('check');
    for (const grade of [
      'UNVERIFIED_RANGE',
      'MISMATCH',
      'UNAVAILABLE',
      'UNSUPPORTED_LOCATOR',
      'POLICY_BLOCKED',
      'UNKNOWN',
      'TOO_LARGE',
      'PENDING',
      'verified',
      'VERIFIED ',
      '',
      'SOMETHING_NEW',
    ]) {
      expect(bytesMark(grade), grade).toBe('words');
    }
  });
});

describe('rowTitle', () => {
  it('names the file, or its kind when no name is known: never a bare check', () => {
    expect(rowTitle('tetris.html', true)).toEqual({ name: 'tetris.html' });
    expect(rowTitle(undefined, true)).toEqual({ label: 'files.game.lineUnnamedAnon' });
    expect(rowTitle(undefined, false)).toEqual({ label: 'files.kind.file' });
    expect(rowTitle('', false)).toEqual({ label: 'files.kind.file' });
  });
});

describe('outsideChip', () => {
  const view = ['0xaa', '0xbb'];
  it('says so for an author neither the reader nor in the view, for any file', () => {
    expect(outsideChip('0xcc', view, '0xdd')).toBe(true);
    expect(outsideChip('0xCC', view, undefined)).toBe(true);
  });
  it('stays quiet for the reader, someone in the view, no author or no view', () => {
    expect(outsideChip('0xaa', view, '0xdd')).toBe(false);
    expect(outsideChip('0xBB', view, '0xdd')).toBe(false);
    expect(outsideChip('0xdd', view, '0xDD')).toBe(false);
    expect(outsideChip(null, view, '0xdd')).toBe(false);
    expect(outsideChip(undefined, view, '0xdd')).toBe(false);
    expect(outsideChip('0xcc', undefined, '0xdd')).toBe(false);
  });
});

describe('carrierLabel', () => {
  it("names where the record says the bytes live, and nothing when it doesn't say", () => {
    expect(carrierLabel('ledger')).toBe('files.preview.carrier.chain');
    expect(carrierLabel('data')).toBe('files.preview.carrier.chain');
    expect(carrierLabel('web3')).toBe('files.preview.carrier.web3');
    expect(carrierLabel('ipfs')).toBe('files.preview.carrier.ipfs');
    expect(carrierLabel('ipns')).toBe('files.preview.carrier.ipfs');
    expect(carrierLabel('ar')).toBe('files.preview.carrier.arweave');
    expect(carrierLabel('bzz')).toBe('files.preview.carrier.swarm');
    expect(carrierLabel('https')).toBe('files.preview.carrier.web');
    expect(carrierLabel('gopher')).toBe('files.preview.carrier.other');
    expect(carrierLabel(undefined)).toBeUndefined();
  });
});

describe('carrierScheme', () => {
  it("names the verified read's location, or the record's when nothing was verified", () => {
    expect(carrierScheme('ipfs', 'ipfs')).toBe('ipfs');
    expect(carrierScheme('https', 'ipfs')).toBe('https');
    expect(carrierScheme(undefined, 'ar')).toBe('ar');
    expect(carrierScheme(undefined, undefined)).toBeUndefined();
  });
  it('names the record\'s own location for a read from the byte cache, never "Elsewhere"', () => {
    expect(carrierScheme('cache', 'ipfs')).toBe('ipfs');
    expect(carrierLabel(carrierScheme('cache', 'ipfs'))).toBe('files.preview.carrier.ipfs');
    expect(carrierLabel(carrierScheme('cache', 'bzz'))).toBe('files.preview.carrier.swarm');
    expect(carrierLabel(carrierScheme('cache', 'data'))).toBe('files.preview.carrier.chain');
    expect(carrierLabel(carrierScheme('cache', undefined))).toBeUndefined();
  });
  it('still says "Elsewhere" when the record\'s own scheme has no name', () => {
    expect(carrierLabel(carrierScheme('cache', 'gopher'))).toBe('files.preview.carrier.other');
    expect(carrierLabel(carrierScheme(undefined, 'gopher'))).toBe('files.preview.carrier.other');
  });
});
