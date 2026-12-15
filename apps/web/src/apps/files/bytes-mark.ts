// What the Preview's header row says about a file's bytes (James, 2026-12-14: "clean and
// minimal"). Pure, so tested.
//
// Trust (PM gate): only a VERIFIED read gets the check beside the name. Every other grade (not
// checked yet, unavailable, mismatch, too large, blocked, an unknown grade the SDK adds later)
// keeps its own words and colour (efs-outcome), never a bare icon and never the check.

import type { MessageId } from '../../ui/i18n.ts';

export type BytesMark = 'check' | 'words';

/** The check for VERIFIED alone; words for every other grade, known or not. */
export function bytesMark(grade: string): BytesMark {
  return grade === 'VERIFIED' ? 'check' : 'words';
}

/**
 * Where the bytes live, as the record says (its location's scheme), never which gateway served
 * them: the gateway stays in the details. Undefined when no location is known.
 */
export function carrierLabel(scheme: string | undefined): MessageId | undefined {
  switch (scheme) {
    case undefined:
    case '':
      return undefined;
    case 'ledger':
    case 'data':
      return 'files.preview.carrier.chain';
    case 'web3':
      return 'files.preview.carrier.web3';
    case 'ipfs':
    case 'ipns':
      return 'files.preview.carrier.ipfs';
    case 'ar':
      return 'files.preview.carrier.arweave';
    case 'bzz':
      return 'files.preview.carrier.swarm';
    case 'http':
    case 'https':
      return 'files.preview.carrier.web';
    default:
      return 'files.preview.carrier.other';
  }
}
