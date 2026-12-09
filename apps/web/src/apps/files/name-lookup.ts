// A name link (`#/humanode/README.md`, `#/notes`): what it opens, from the SDK's reads alone. Pure
// apart from the injected reads, so each rule is tested (name-lookup.test.ts); object-kind.ts acts
// on the answer (PM 2026-12-09).
//
// - The name is looked up first at its parent (a shared path, else the realm's root), case kept,
//   in the Lens given: a file or a folder named that.
// - Nothing named that, or an author in the Lens hid it: the same words as a sub-path, when they
//   fold to one; else "nothing named that here".
// - A parent path nobody registered has no record, so the lookup answers INVALID NO_RECORD. Then
//   the listing's own read decides: proven absent (ABSENT_PROVEN), nothing can be named there, so
//   the same as above. A read that proves nothing stays unknown (Try again).
// - A read that can't answer says so: never a fall through to the sub-path.

import type { Efs, Lens, Reason } from '@efs/sdk';
import type {
  FileRef,
  FolderPage,
  FolderRef,
  OpenResult,
  ParentRef,
  PathResolution,
  ResolvePathOpts,
} from '@efs/sdk/files';

export interface NameReads {
  resolvePath(
    efs: Efs,
    path: { from: ParentRef; segments: readonly string[] },
    o?: ResolvePathOpts,
  ): Promise<PathResolution>;
  openFile(
    efs: Efs,
    target: FileRef,
    o?: { lens?: Lens; signal?: AbortSignal },
  ): Promise<OpenResult>;
  listFolder(
    efs: Efs,
    folder: ParentRef,
    o?: { lens?: Lens; withSize?: boolean; signal?: AbortSignal },
  ): Promise<FolderPage>;
}

export interface NameQuery {
  /** Where the name is looked up: a shared path, or the realm's root folder. */
  readonly from: ParentRef;
  readonly name: string;
  /** The same words as a sub-path, when they fold to one. */
  readonly sub?: readonly string[];
  readonly lens: Lens;
}

export type NameAnswer =
  | { readonly kind: 'file'; readonly file: FileRef; readonly open: OpenResult }
  | { readonly kind: 'folder'; readonly folder: FolderRef }
  /** Nothing named that here (or hidden): open the sub-path, saying so. */
  | { readonly kind: 'sub'; readonly words: readonly string[]; readonly why: 'absent' | 'masked' }
  /** Nothing named that here, and no sub-path to open. */
  | { readonly kind: 'none'; readonly why: 'absent' | 'masked' | 'notFolder' }
  | { readonly kind: 'invalid'; readonly reason: Reason }
  | { readonly kind: 'unknown'; readonly reason: Reason };

function notNamed(q: NameQuery, why: 'absent' | 'masked'): NameAnswer {
  return q.sub ? { kind: 'sub', words: q.sub, why } : { kind: 'none', why };
}

/** Resolves undefined when `signal` aborted. */
export async function lookUpName(
  reads: NameReads,
  efs: Efs,
  q: NameQuery,
  signal: AbortSignal,
): Promise<NameAnswer | undefined> {
  const answer = await reads.resolvePath(
    efs,
    { from: q.from, segments: [q.name] },
    { signal, lens: q.lens },
  );
  if (signal.aborted) return undefined;
  switch (answer.status) {
    case 'PRESENT': {
      const target = answer.target;
      if (target.kind === 'folder') return { kind: 'folder', folder: target };
      const open = await reads.openFile(efs, target, { signal, lens: q.lens });
      if (signal.aborted) return undefined;
      return { kind: 'file', file: target, open };
    }
    case 'ABSENT_PROVEN':
      return notNamed(q, 'absent');
    case 'MASKED':
      return notNamed(q, 'masked');
    case 'NOT_A_FOLDER':
      return { kind: 'none', why: 'notFolder' };
    case 'INVALID': {
      if (q.from.kind !== 'path' || answer.reason.code !== 'NO_RECORD') {
        return { kind: 'invalid', reason: answer.reason };
      }
      // A path nobody registered: the listing's read says whether it is proven absent.
      const page = await reads.listFolder(efs, q.from, { lens: q.lens, withSize: true, signal });
      if (signal.aborted) return undefined;
      if (page.status === 'ABSENT_PROVEN') return notNamed(q, 'absent');
      if (page.status === 'UNKNOWN') return { kind: 'unknown', reason: page.reason };
      return { kind: 'invalid', reason: answer.reason };
    }
    default:
      return { kind: 'unknown', reason: answer.reason };
  }
}
