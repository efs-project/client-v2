import type { RetrievalCheck } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import {
  batchId,
  checkBatch,
  FOUNDATION_UPLOAD,
  isLocalEndpoint,
  originOf,
  retentionOf,
  sameServer,
  verifiedVia,
} from './swarm-upload-model.ts';

const BATCH = 'ab'.repeat(32);

describe('Upload to Swarm: the rules said before and after an upload', () => {
  it('a postage batch is optional, and is 64 hex when given', () => {
    expect(checkBatch('')).toBe('empty');
    expect(checkBatch(BATCH)).toBe('ok');
    expect(checkBatch(`0x${BATCH.toUpperCase()}`)).toBe('ok');
    expect(checkBatch('abc')).toBe('bad');
    expect(checkBatch(`${BATCH}00`)).toBe('bad');
    expect(batchId(`0x${BATCH.toUpperCase()}`)).toBe(BATCH);
  });

  it('retention is the Bee estimate in whole days, "not usable", or unknown: never invented', () => {
    expect(retentionOf(undefined)).toEqual({ kind: 'unknown' });
    expect(
      retentionOf({ kind: 'efs.swarmStamp', status: 'UNKNOWN', reason: { code: 'X' } as never }),
    ).toEqual({ kind: 'unknown' });
    expect(
      retentionOf({ kind: 'efs.swarmStamp', status: 'KNOWN', usable: false, ttlSeconds: 9e6 }),
    ).toEqual({ kind: 'unusable' });
    expect(
      retentionOf({
        kind: 'efs.swarmStamp',
        status: 'KNOWN',
        usable: true,
        ttlSeconds: 30 * 86_400 + 5,
      }),
    ).toEqual({ kind: 'estimate', days: 30 });
    expect(
      retentionOf({ kind: 'efs.swarmStamp', status: 'KNOWN', usable: true, ttlSeconds: 3_600 }),
    ).toEqual({ kind: 'estimate', days: 0 });
  });

  it('says which server the bytes were read back from, and whether that is the one that took them', () => {
    const check = (outcomes: [string, string][]): RetrievalCheck =>
      ({
        kind: 'efs.retrievalCheck',
        status: outcomes.some(([, o]) => o === 'VERIFIED') ? 'VERIFIED' : 'UNAVAILABLE',
        locator: 'bzz://x/',
        attempts: outcomes.map(([location, outcome]) => ({ location, outcome })),
      }) as never;
    const ref = 'b0'.repeat(32);
    const other = check([
      [`http://127.0.0.1:1633/bzz/${ref}/`, 'FAILED'],
      [`https://bzz.limo/bzz/${ref}/`, 'VERIFIED'],
    ]);
    expect(verifiedVia(other)).toBe('https://bzz.limo');
    expect(sameServer(verifiedVia(other), 'http://127.0.0.1:1633')).toBe(false);
    const same = check([[`http://127.0.0.1:1633/bzz/${ref}/`, 'VERIFIED']]);
    expect(sameServer(verifiedVia(same), 'http://127.0.0.1:1633/')).toBe(true);
    expect(verifiedVia(check([[`https://bzz.limo/bzz/${ref}/`, 'FAILED']]))).toBeUndefined();
    expect(sameServer(undefined, FOUNDATION_UPLOAD)).toBe(false);
    // localhost and 127.0.0.1 are one machine: never "read back elsewhere".
    expect(sameServer('http://127.0.0.1:1633', 'http://localhost:1633')).toBe(true);
    expect(sameServer('https://bzz.limo', 'http://localhost:1633')).toBe(false);
    expect(isLocalEndpoint('http://localhost:1633')).toBe(true);
    expect(isLocalEndpoint(FOUNDATION_UPLOAD)).toBe(false);
  });

  it('an origin is only ever of an http(s) URL', () => {
    expect(originOf('https://api.gateway.ethswarm.org/bzz/x/')).toBe(FOUNDATION_UPLOAD);
    expect(originOf('bzz://x/')).toBeUndefined();
    expect(originOf('nonsense')).toBeUndefined();
  });
});
