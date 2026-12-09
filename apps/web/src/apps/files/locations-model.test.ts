import type { OtherLocation, OtherLocations } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import {
  coverageLines,
  locationsBehind,
  locationsState,
  markNotes,
  rowLabel,
  rowMarks,
} from './locations-model.ts';

const alice = '0x00000000000000000000000000000000000a11ce';
const ipfs: OtherLocation = {
  location: { scheme: 'ipfs', uri: 'ipfs://bafyexample', descriptor: '0x01' as never },
  publisher: alice as never,
};
const onChain: OtherLocation = {
  location: { scheme: 'ledger', descriptor: '0x02' as never },
  publisher: alice as never,
  onLedger: { layout: 'chunk', root: '0x03' as never },
};
const sealed: OtherLocation = {
  location: { scheme: 'bzz', descriptor: '0x04' as never },
  publisher: alice as never,
  stranger: true,
  withdrawn: true,
};

describe('Other locations (otherLocations)', () => {
  it('reads PRESENT as rows in the SDK order, INVALID as nothing to retry, the rest as unknown', () => {
    const present = {
      kind: 'efs.otherLocations',
      status: 'PRESENT',
      locations: [onChain, ipfs],
      coverage: { state: 'COMPLETE' },
    } as unknown as OtherLocations;
    expect(locationsState(present)).toEqual({
      phase: 'read',
      rows: [onChain, ipfs],
      coverage: { state: 'COMPLETE' },
    });
    const reason = { code: 'BEHIND' };
    const unknown = { status: 'UNKNOWN', reason } as unknown as OtherLocations;
    expect(locationsState(unknown)).toEqual({ phase: 'unknown', reason });
    expect(locationsBehind(locationsState(unknown))).toBe(true);
    const invalid = { status: 'INVALID', reason: { code: 'X' } } as unknown as OtherLocations;
    expect(locationsState(invalid)).toEqual({ phase: 'invalid' });
    expect(locationsBehind(locationsState(invalid))).toBe(false);
  });

  it('says "none" only of an empty COMPLETE list; anything else says there may be more', () => {
    expect(coverageLines([], { state: 'COMPLETE' }, 32)).toEqual([{ id: 'files.locations.none' }]);
    expect(coverageLines([ipfs], { state: 'COMPLETE' }, 32)).toEqual([]);
    expect(coverageLines([], { state: 'PARTIAL', why: 'INDEX_PARTIAL' }, 32)).toEqual([
      { id: 'files.locations.noneSoFar' },
      { id: 'files.locations.partialIndex' },
    ]);
    // sdk-v2 675d4eb: LIMIT carries what was read (the default scan of 32: 16 oldest, 16 newest).
    const limit = { state: 'PARTIAL', why: 'LIMIT', listed: 32, oldest: 16, newest: 16 } as const;
    expect(coverageLines([ipfs], limit, 32)).toEqual([
      { id: 'files.locations.partialLimit', values: { half: 16 } },
    ]);
    expect(
      coverageLines([], { state: 'UNKNOWN', reason: { code: 'BEHIND' } as never }, 32),
    ).toEqual([{ id: 'files.locations.noneSoFar' }, { id: 'files.locations.coverageUnknown' }]);
  });

  it('names a row by its address, and never spells out one without a uri', () => {
    expect(rowLabel(ipfs)).toEqual({ uri: 'ipfs://bafyexample' });
    expect(rowLabel(onChain)).toEqual({ id: 'files.locations.onChain' });
    expect(rowLabel(sealed)).toEqual({ id: 'files.locations.private' });
  });

  it('marks on-chain, public and withdrawn rows, and explains each mark once', () => {
    expect(rowMarks(ipfs)).toEqual([]);
    expect(rowMarks(onChain)).toEqual(['files.locations.markOnChain']);
    expect(rowMarks(sealed)).toEqual([
      'files.locations.markStranger',
      'files.locations.markWithdrawn',
    ]);
    expect(markNotes([ipfs, onChain])).toEqual([]);
    expect(markNotes([sealed, { ...sealed }])).toEqual([
      'files.locations.strangerNote',
      'files.locations.withdrawnNote',
    ]);
  });
});
