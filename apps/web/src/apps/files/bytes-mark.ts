// What the Preview's header row says about a file's bytes (James, 2026-12-14: "clean and
// minimal"). Pure, so tested.
//
// Trust (PM gate): only a VERIFIED read gets the check beside the name. Every other grade (not
// checked yet, unavailable, mismatch, too large, blocked, an unknown grade the SDK adds later)
// keeps its own words and colour (efs-outcome), never a bare icon and never the check.

import type { MessageId } from '../../ui/i18n.ts';
import { authorOutsideView } from './game-model.ts';

export type BytesMark = 'check' | 'words';

/** The check for VERIFIED alone; words for every other grade, known or not. */
export function bytesMark(grade: string): BytesMark {
  return grade === 'VERIFIED' ? 'check' : 'words';
}

/**
 * What the row names the file by (PM, 2026-12-14): its name, or when none is known (a file opened
 * by its object link) its kind, "HTML file" or "File", so the check always sits beside what it
 * vouches for. Never a bare check.
 */
export function rowTitle(
  name: string | undefined,
  html: boolean,
): { readonly name: string } | { readonly label: MessageId } {
  if (name !== undefined && name !== '') return { name };
  return { label: html ? 'files.game.lineUnnamedAnon' : 'files.kind.file' };
}

/**
 * Whether the row says "By someone outside your view" (PM, 2026-12-14): the author is known and is
 * neither the reader nor in the view the file was read with, for any kind of file.
 */
export function outsideChip(
  author: string | null | undefined,
  view: readonly string[] | undefined,
  me: string | undefined,
): boolean {
  return author !== null && author !== undefined && authorOutsideView(author, view, me);
}

/**
 * The scheme the carrier chip names (PM, 2026-12-17): the location a verified read came from, but
 * the record's own first location when the read came from the SDK's byte cache (scheme `cache`),
 * or when nothing was verified. The chip says where the file is kept, so a repeat open names the
 * same carrier as the first. Wording, not a trust mark.
 */
export function carrierScheme(
  verified: string | undefined,
  recorded: string | undefined,
): string | undefined {
  return verified === undefined || verified === 'cache' ? recorded : verified;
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
