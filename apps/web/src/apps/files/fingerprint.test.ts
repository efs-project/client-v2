import { describe, expect, it } from 'vitest';
import { shortFingerprint } from './fingerprint.ts';

describe('a short fingerprint', () => {
  const sha = `0x${'0123456789abcdef'.repeat(4)}`;

  it('keeps "0x", the first 8 and the last 8 hex digits', () => {
    expect(shortFingerprint(sha)).toBe('0x01234567…89abcdef');
  });

  it('leaves a value too short to shorten as it is', () => {
    expect(shortFingerprint('0x0123456789abcdef')).toBe('0x0123456789abcdef');
  });
});
