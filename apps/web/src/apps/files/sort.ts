// Sorting the listing (docs/v1-parity.md, T1): the rows already read, put in another order here.
// Nothing is read for it, so a listing with more pages is sorted among the rows read so far, and
// the listing says so. "As listed" is the SDK's own order, the default.

import type { FolderRow } from '@efs/sdk/files';

export type SortOrder = 'listed' | 'name' | 'nameDesc' | 'recent' | 'kind' | 'size';

export const SORT_ORDERS: readonly SortOrder[] = [
  'listed',
  'name',
  'nameDesc',
  'recent',
  'kind',
  'size',
];

const KIND_RANK: Readonly<Record<string, number>> = { folder: 0, file: 1 };

const collators = new Map<string, Intl.Collator>();

/** The person's locale's collation, numbers by value ("file 2" before "file 10"); one per locale. */
export function nameCollator(locale: string): Intl.Collator {
  let collator = collators.get(locale);
  if (!collator) {
    try {
      collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
    } catch {
      collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    }
    collators.set(locale, collator);
  }
  return collator;
}

/**
 * `rows` in `order`, as a new array (the SDK's own is kept). Ties fall back to the name, then to
 * the exact code points, so names that collate alike ("a" and "A") always come in the same order.
 */
export function sortRows(
  rows: readonly FolderRow[],
  order: SortOrder,
  collator: Intl.Collator,
): readonly FolderRow[] {
  if (order === 'listed') return rows;
  const byName = (a: FolderRow, b: FolderRow): number =>
    collator.compare(a.name, b.name) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  const compare: (a: FolderRow, b: FolderRow) => number =
    order === 'name'
      ? byName
      : order === 'nameDesc'
        ? (a, b) => byName(b, a)
        : // The entry's latest change in the folder: placed, renamed or moved. A new version moves
          // the file's HEAD, not its entry, so it doesn't count ("Recently added or moved").
          order === 'recent'
          ? (a, b) =>
              a.admission === b.admission ? byName(a, b) : a.admission > b.admission ? -1 : 1
          : order === 'kind'
            ? (a, b) => (KIND_RANK[a.kind] ?? 2) - (KIND_RANK[b.kind] ?? 2) || byName(a, b)
            : // Largest first; a row with no size read (a folder, say) after every sized one.
              (a, b) =>
                a.size === b.size
                  ? byName(a, b)
                  : a.size === undefined
                    ? 1
                    : b.size === undefined
                      ? -1
                      : a.size > b.size
                        ? -1
                        : 1;
  return [...rows].sort(compare);
}
