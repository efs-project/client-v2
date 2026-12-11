// Keeping a folder listing in step with saves: which saves touch the folder on screen, whether a
// listing already shows a save's effect (else the RPC that answered was behind: read again), and
// the names still being created here ("Saving" rows). Pure, so each rule is tested.

import type { SequenceProgress } from '@efs/sdk/actions';
import type { FolderRow } from '@efs/sdk/files';

type Effect = SequenceProgress['effect'];
const same = (a: unknown, b: string) =>
  typeof a === 'string' && a.toLowerCase() === b.toLowerCase();

/** Whether `effect` names `folder` (a files-directory/1 record id), at either end of a move. */
export function touchesFolder(effect: Effect, folder: string): boolean {
  const e = effect as Record<string, unknown> | undefined;
  switch (e?.kind) {
    case 'files.create':
    case 'files.createFolder':
      return same(e.folder, folder);
    case 'files.move':
      return (
        Array.isArray(e.moves) &&
        (e.moves as Record<string, unknown>[]).some(
          (m) => same(m.folder, folder) || same(m.toFolder, folder),
        )
      );
    case 'files.remove':
    case 'files.restore':
    case 'files.unhide':
    case 'files.hide':
      return (
        Array.isArray(e.entries) &&
        (e.entries as Record<string, unknown>[]).some((x) => same(x.folder, folder))
      );
    default:
      return false;
  }
}

/**
 * Whether a listing of `folder` already shows `effect` as its signer (`me`, a principal) saved it.
 * False means the endpoint answered from before the save: read again. Unknown effects are
 * "shown" (nothing to wait for).
 */
export function showsEffect(
  effect: Effect,
  folder: string,
  rows: readonly FolderRow[],
  me: string,
): boolean {
  const mine = (name: string) =>
    rows.some((r) => r.name === name && r.author.toLowerCase() === me.toLowerCase());
  const e = effect as Record<string, unknown> | undefined;
  switch (e?.kind) {
    case 'files.create':
    case 'files.createFolder':
      return !same(e.folder, folder) || mine(String(e.name));
    case 'files.restore':
      return (e.entries as Record<string, unknown>[]).every(
        (x) => !same(x.folder, folder) || mine(String(x.name)),
      );
    case 'files.remove':
      return (e.entries as Record<string, unknown>[]).every(
        (x) => !same(x.folder, folder) || !mine(String(x.name)),
      );
    case 'files.hide':
      // A block covers someone else's entry: shown once nothing is listed at the name.
      return (e.entries as Record<string, unknown>[]).every(
        (x) => !same(x.folder, folder) || !rows.some((r) => r.name === String(x.name)),
      );
    case 'files.move':
      return (e.moves as Record<string, unknown>[]).every(
        (m) =>
          (!same(m.toFolder, folder) || mine(String(m.toName))) &&
          (!same(m.folder, folder) ||
            (same(m.toFolder, folder) && m.toName === m.name) ||
            !mine(String(m.name))),
      );
    case 'files.edit':
    case 'files.adopt':
      // The person's own entry shows its new HEAD (a new version, or one chosen); another author's entry (shown before theirs by
      // the Lens) never will, so it isn't waited for.
      return rows.every(
        (r) =>
          !listsFile(r, e.file) ||
          r.author.toLowerCase() !== me.toLowerCase() ||
          same(r.head?.record, String(e.revision)),
      );
    default:
      return true;
  }
}

/**
 * Whether `effect` changes what the listing on screen shows: it names the folder (touchesFolder),
 * or it is a new version of a file listed there, or one chosen (its size, and the sort by size,
 * change).
 */
export function touchesListing(
  effect: Effect,
  folder: string,
  rows: readonly FolderRow[],
): boolean {
  if (touchesFolder(effect, folder)) return true;
  const e = effect as Record<string, unknown> | undefined;
  return (
    (e?.kind === 'files.edit' || e?.kind === 'files.adopt') &&
    rows.some((r) => listsFile(r, e.file))
  );
}

const listsFile = (row: FolderRow, file: unknown) =>
  row.target?.kind === 'file' && same(file, row.target.subject);

/** Names an unsettled save is creating in `folder` that the listing doesn't show yet. */
export function pendingCreates(
  saves: readonly SequenceProgress[],
  folder: string,
  rows: readonly FolderRow[],
  isUnsettled: (p: SequenceProgress) => boolean,
): readonly { readonly name: string; readonly kind: 'folder' | 'file' }[] {
  const shown = new Set(rows.map((r) => r.name));
  const out: { name: string; kind: 'folder' | 'file' }[] = [];
  for (const p of saves) {
    if (!isUnsettled(p)) continue;
    const e = p.effect as Record<string, unknown> | undefined;
    if (
      (e?.kind === 'files.create' || e?.kind === 'files.createFolder') &&
      same(e.folder, folder)
    ) {
      const name = String(e.name);
      if (!shown.has(name) && !out.some((x) => x.name === name)) {
        out.push({ name, kind: e.kind === 'files.createFolder' ? 'folder' : 'file' });
      }
    }
  }
  return out;
}

/** One entry a save renamed or moved: from (folder, name) to (toFolder, toName). */
export interface EntryMove {
  readonly name: string;
  readonly toFolder: string;
  readonly toName: string;
}

/**
 * The entry for `subject` (a file's subject) that `effect` renamed or moved out of `folder`, if it
 * did: the move the address follows when that file is open by its name there.
 */
export function moveOf(effect: Effect, subject: string, folder: string): EntryMove | undefined {
  const e = effect as Record<string, unknown> | undefined;
  if (e?.kind !== 'files.move' || !Array.isArray(e.moves)) return undefined;
  const m = (e.moves as Record<string, unknown>[]).find(
    (x) => same(x.target, subject) && same(x.folder, folder),
  );
  return m
    ? { name: String(m.name), toFolder: String(m.toFolder), toName: String(m.toName) }
    : undefined;
}
