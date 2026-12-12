// "Write a README" (the Data pane's Add menu) and "Write the front page" (the empty Wiki): one
// action, README.md written in the Selected item's editor as "New text file" is. A shared path's
// key is its topic id (what saves' effects name), from the SDK's tags code, loaded here on demand.

import type { Efs } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { shortAccount } from '../../shell/wallet-state.ts';
import type { Composer } from './compose.ts';
import type { FolderNav } from './navigation.ts';

export interface ReadmePlace {
  readonly folder: ParentRef;
  /** A shared path nobody has named anything at yet: the write registers it too. */
  readonly unregistered?: boolean;
}

/**
 * Starts README.md at `place` in `composer`; false where it can't be started (no reader for a
 * shared path's key, or its key couldn't be worked out; an address's README is its owner's).
 */
export async function writeReadme(
  composer: Composer | undefined,
  efs: Efs | undefined,
  place: ReadmePlace,
  folderName: string,
  route: string,
): Promise<boolean> {
  if (!composer) return false;
  const { folder } = place;
  const base = { folderName, name: 'README.md', route };
  if (folder.kind === 'folder') {
    composer.start({ folder, key: folder.directory.toLowerCase(), ...base });
    return true;
  }
  if (folder.kind !== 'path' || !efs) return false;
  try {
    const { placeRefId } = await import('@efs/sdk/tags');
    composer.start({
      folder,
      key: placeRefId(efs, folder).toLowerCase(),
      ...base,
      ...(place.unregistered ? { newPath: true } : {}),
    });
    return true;
  } catch (error) {
    console.error(error);
    return false;
  }
}

/**
 * Whether README.md may be offered at `place`: a folder or a shared path, with every page read
 * (one on a later page isn't missed), and none there yet.
 */
export function readmeWritable(
  place: { readonly folder: ParentRef; readonly next?: unknown },
  hasReadme: boolean,
): boolean {
  return (
    !hasReadme &&
    place.next === undefined &&
    (place.folder.kind === 'folder' || place.folder.kind === 'path')
  );
}

/** The name the place shown goes by, for the review: its row's name, the path's, the address's. */
export function placeName(nav: FolderNav, rootName: string): string {
  const last = nav.path.get().at(-1)?.name;
  if (last !== undefined) return last;
  const base = nav.base.get();
  if (base?.kind === 'path') return `/${base.words.join('/')}/`;
  return base ? shortAccount(base.address) : rootName;
}
