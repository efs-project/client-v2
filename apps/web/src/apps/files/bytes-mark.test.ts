import { describe, expect, it } from 'vitest';
import { bytesMark, carrierLabel } from './bytes-mark.ts';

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
