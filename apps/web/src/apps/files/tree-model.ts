// The navigation tree's nodes as plain data: which folders a listed node shows, and what it can
// honestly say about the rest. Pure, so each rule is tested; the reads are folder-model.ts's.
//
// - Folders only: a node's children are the folder rows of its listing (in the place Lens).
// - A node is a leaf (no expander) only when it was read completely and has no folders.
// - Anything less is said in the node itself: more to read ("More folders…"), a read the network
//   can't vouch for ("There may be more"), or a node that couldn't be listed (Try again).
// - Nodes are keyed by the names from the realm's root, as the trail is (navigation.ts).

import type { FolderRef, PathRef } from '@efs/sdk/files';
import type { ListingState } from './folder-model.ts';
import type { NavStep } from './navigation.ts';

export interface TreeFolder {
  readonly name: string;
  readonly folder: FolderRef;
}

export type TreeTail =
  | { readonly kind: 'none' }
  | { readonly kind: 'loading' }
  /** A next page: "More folders…" (loading while it reads). */
  | { readonly kind: 'more'; readonly loading: boolean }
  /** Reading the next page failed: offered again. */
  | { readonly kind: 'more-failed' }
  /** The read ended, but the network couldn't vouch it saw every folder. */
  | { readonly kind: 'partial' }
  /** The node couldn't be listed: UNKNOWN offers Try again; the others say why. */
  | { readonly kind: 'failed'; readonly code: 'UNKNOWN' | 'ABSENT_PROVEN' | 'INVALID' };

export interface TreeNodeView {
  readonly folders: readonly TreeFolder[];
  readonly tail: TreeTail;
  /** Not read yet: it reads when opened. */
  readonly lazy: boolean;
  /** Read completely, with no folders. */
  readonly leaf?: true;
}

export function treeView(s: ListingState | undefined): TreeNodeView {
  if (!s) return { folders: [], tail: { kind: 'none' }, lazy: true };
  switch (s.phase) {
    case 'loading':
      return { folders: [], tail: { kind: 'loading' }, lazy: false };
    case 'absent':
      return { folders: [], tail: { kind: 'failed', code: 'ABSENT_PROVEN' }, lazy: false };
    case 'invalid':
      return { folders: [], tail: { kind: 'failed', code: 'INVALID' }, lazy: false };
    case 'unknown':
      return { folders: [], tail: { kind: 'failed', code: 'UNKNOWN' }, lazy: false };
    case 'page': {
      const folders: TreeFolder[] = [];
      for (const row of s.rows) {
        if (row.kind === 'folder' && row.target?.kind === 'folder') {
          folders.push({ name: row.name, folder: row.target });
        }
      }
      const tail: TreeTail =
        s.more.status === 'failed'
          ? { kind: 'more-failed' }
          : s.next
            ? { kind: 'more', loading: s.more.status === 'loading' }
            : s.coverage.state === 'UNKNOWN' ||
                (s.coverage.state === 'PARTIAL' && s.coverage.why === 'INDEX_PARTIAL')
              ? { kind: 'partial' }
              : { kind: 'none' };
      const leaf = folders.length === 0 && tail.kind === 'none' && s.coverage.state === 'COMPLETE';
      return { folders, tail, lazy: false, ...(leaf ? { leaf: true as const } : {}) };
    }
  }
}

/** A node's key: the names from the realm's root ("" is the root). */
export function treeKey(names: readonly string[]): string {
  return names.map((n) => `/${encodeURIComponent(n)}`).join('');
}

/**
 * The node of a folder opened by its link (a trail with no names above it), under the tree's
 * "above" node: keyed by its id, so its folders never share a key with the root's.
 */
export function linkedKey(directory: string): string {
  return `~${directory.toLowerCase()}`;
}

/**
 * An address's own node (a home the person opened in this tab), beside the root: keyed by the
 * address, so its folders never share a key with the root's or a linked folder's.
 */
export function homeKey(address: string): string {
  return `@${address.toLowerCase()}`;
}

/**
 * The keys to open along the trail (the root, each folder on it, the folder on screen). A trail
 * that starts at a folder opened by its link starts at that folder's own node (linkedKey), since
 * its place under the root isn't known; one that starts at an address (`base`) at that address's
 * node (homeKey). Undefined for a name missing in the middle.
 */
export function trailKeys(
  path: readonly NavStep[],
  base?: { readonly kind: 'home'; readonly address: string } | { readonly kind: 'path' },
): readonly string[] | undefined {
  // A shared path isn't a node of the folder tree (its sub-paths are listed in Entries).
  if (base?.kind === 'path') return undefined;
  const first = path[0];
  const linked = first?.name === '';
  if (path.slice(linked ? 1 : 0).some((step) => step.name === '')) return undefined;
  const start =
    linked && first
      ? linkedKey(first.folder.directory)
      : base
        ? homeKey(base.address)
        : treeKey([]);
  const keys = [start];
  const names = path.slice(linked ? 1 : 0).map((s) => s.name);
  for (let i = 1; i <= names.length; i++) keys.push(start + treeKey(names.slice(0, i)));
  return keys;
}

/**
 * The shared root's fixed word, keccak256("efs/place/root/1"): the SDK's ROOT_PLACE, a protocol
 * constant (the same in every deployment), written here so the tree needs no SDK module at start.
 * tree-model.test.ts holds it to the SDK's.
 */
export const ROOT_PLACE_KEY = '0x81e7cd723585d98f97fc0d866b6437b847896328a8301d77fac943899a0a96e4';

/**
 * A node's place as saves' effects name it: a folder's record id, the shared root's fixed word, or
 * an address's padded word (the SDK's homeId, from `homeIds`, lowercase address to id). A create
 * directly at an address names the padded word, never the bare address, so comparing the address
 * would leave its node stale (PM review, 2026-12-08). Undefined while an address's id isn't known,
 * and for a shared path.
 */
export function chainKey(
  place: { readonly kind: string; readonly directory?: string; readonly address?: string },
  homeIds: ReadonlyMap<string, string>,
): string | undefined {
  if (place.kind === 'root') return ROOT_PLACE_KEY;
  if (place.kind === 'folder') return place.directory?.toLowerCase();
  if (place.kind === 'home') return homeIds.get(place.address?.toLowerCase() ?? '');
  return undefined;
}

/** A shared path the person opened, with the opened paths below it (pathForest). */
export interface PathNode {
  readonly path: PathRef;
  /** Its words below its parent node's (all of them at the top): what the node is labelled. */
  readonly words: readonly string[];
  readonly children: readonly PathNode[];
}

const startsWith = (words: readonly string[], prefix: readonly string[]) =>
  prefix.length < words.length && prefix.every((w, i) => words[i] === w);

/**
 * The opened shared paths as a forest: each under the longest opened path above it, else at the
 * top; in the order they were opened. Only what was opened: never a sub-path nobody opened here.
 */
export function pathForest(paths: readonly PathRef[]): readonly PathNode[] {
  const build = (parent: readonly string[] | undefined): PathNode[] =>
    paths
      .filter((p) => {
        const above = paths.filter((q) => startsWith(p.words, q.words));
        const nearest = above.reduce<readonly string[] | undefined>(
          (best, q) => (best === undefined || q.words.length > best.length ? q.words : best),
          undefined,
        );
        return parent === undefined
          ? nearest === undefined
          : nearest !== undefined && nearest.join('/') === parent.join('/');
      })
      .map((p) => ({
        path: p,
        words: parent ? p.words.slice(parent.length) : p.words,
        children: build(p.words),
      }));
  return build(undefined);
}

/** A shared path's tree key: never a folder's (those are names from the root, or an id). */
export function pathKey(words: readonly string[]): string {
  return `path:${words.join('/')}`;
}
