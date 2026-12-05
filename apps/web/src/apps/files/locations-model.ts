// "Other locations" in the Preview: where else the same bytes are stored (the SDK's otherLocations,
// the digest list of the file's sha256), read only when the person opens the section.
//
// - Rows come in the order a whole-file read tries them (the SDK's order): on-chain copies, the
//   file's author, the Lens, anyone else, anything withdrawn last. Nothing is re-sorted here.
// - Coverage is said whenever it isn't COMPLETE, and an empty list is "none" only when it is:
//   not COMPLETE never means "no other location" (the SDK's rule).
// - A location with no uri is never spelled out: an encrypted Swarm reference carries its key.

import type { Reason } from '@efs/sdk';
import type { OtherLocation, OtherLocations, OtherLocationsCoverage } from '@efs/sdk/files';
import type { MessageId } from '../../ui/i18n.ts';

export type LocationsState =
  | { readonly phase: 'closed' }
  | { readonly phase: 'loading' }
  /** No endpoint gave a reply that reads, or the deployment isn't verified: try again later. */
  | { readonly phase: 'unknown'; readonly reason?: Reason }
  /** The deployment keeps no digest list: there is nothing to try again. */
  | { readonly phase: 'invalid' }
  | {
      readonly phase: 'read';
      readonly rows: readonly OtherLocation[];
      readonly coverage: OtherLocationsCoverage;
    };

/** One otherLocations answer as the section's state. */
export function locationsState(result: OtherLocations): LocationsState {
  switch (result.status) {
    case 'PRESENT':
      return { phase: 'read', rows: result.locations, coverage: result.coverage };
    case 'INVALID':
      return { phase: 'invalid' };
    default:
      return { phase: 'unknown', reason: result.reason };
  }
}

export interface Line {
  readonly id: MessageId;
  readonly values?: Readonly<Record<string, number>>;
}

/**
 * What the list vouches for, said under it: "none" only for an empty COMPLETE list; for anything
 * not COMPLETE, why there may be more (and "none so far" first when nothing was listed).
 */
export function coverageLines(
  rows: readonly OtherLocation[],
  coverage: OtherLocationsCoverage,
  maxSiblings: number,
): Line[] {
  if (coverage.state === 'COMPLETE')
    return rows.length === 0 ? [{ id: 'files.locations.none' }] : [];
  const lines: Line[] = rows.length === 0 ? [{ id: 'files.locations.noneSoFar' }] : [];
  if (coverage.state === 'UNKNOWN') lines.push({ id: 'files.locations.coverageUnknown' });
  else if (coverage.why === 'LIMIT')
    lines.push({ id: 'files.locations.partialLimit', values: { half: maxSiblings / 2 } });
  else lines.push({ id: 'files.locations.partialIndex' });
  return lines;
}

/** How a row is named: its address as written, else what it is (never an encrypted reference's). */
export function rowLabel(
  row: OtherLocation,
): { readonly uri: string } | { readonly id: MessageId } {
  if (row.location.uri) return { uri: row.location.uri };
  return { id: row.onLedger ? 'files.locations.onChain' : 'files.locations.private' };
}

/** A row's marks, in a fixed order. */
export function rowMarks(row: OtherLocation): MessageId[] {
  const marks: MessageId[] = [];
  if (row.onLedger) marks.push('files.locations.markOnChain');
  if (row.stranger) marks.push('files.locations.markStranger');
  if (row.withdrawn) marks.push('files.locations.markWithdrawn');
  return marks;
}

/** The notes that explain the marks shown, once each, under the list. */
export function markNotes(rows: readonly OtherLocation[]): MessageId[] {
  const notes: MessageId[] = [];
  if (rows.some((r) => r.stranger)) notes.push('files.locations.strangerNote');
  if (rows.some((r) => r.withdrawn)) notes.push('files.locations.withdrawnNote');
  return notes;
}

/** A read behind the chain's head re-reads itself once the SDK catches up. */
export function locationsBehind(s: LocationsState): boolean {
  return s.phase === 'unknown' && s.reason?.code === 'BEHIND';
}
