// "Write the wiki page" (the Data pane's Add menu, the Overview, and the empty Wiki): one action,
// wiki.md written in the Selected item's editor as "New text file" is (James, 2026-12-13: wiki.md,
// not README.md). A shared path's key is its topic id (what saves' effects name), from the SDK's
// tags code, loaded here on demand.

import type { Efs } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { shortAccount } from '../../shell/wallet-state.ts';
import type { Composer } from './compose.ts';
import { WIKI_PAGE } from './folder-model.ts';
import type { FolderNav } from './navigation.ts';
import { ROOT_PLACE_KEY } from './tree-model.ts';

export interface WikiPlace {
  readonly folder: ParentRef;
  /** A shared path nobody has named anything at yet: the write registers it too. */
  readonly unregistered?: boolean;
}

/**
 * Starts wiki.md at `place` in `composer`; false where it can't be started (no reader for a shared
 * path's key, or its key couldn't be worked out; an address's wiki page is its owner's).
 */
export async function writeWikiPage(
  composer: Composer | undefined,
  efs: Efs | undefined,
  place: WikiPlace,
  folderName: string,
  route: string,
): Promise<boolean> {
  if (!composer) return false;
  const { folder } = place;
  const base = { folderName, name: WIKI_PAGE, route };
  if (folder.kind === 'folder') {
    composer.start({ folder, key: folder.directory.toLowerCase(), ...base });
    return true;
  }
  if (folder.kind === 'root') {
    // The shared root's key is the SDK's fixed word (its saves' effects name ROOT_PLACE).
    composer.start({ folder, key: ROOT_PLACE_KEY, ...base });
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
 * Whether "Write the wiki page" may be offered at `place`: a folder or a shared path, with every
 * page read (one on a later page isn't missed), and neither wiki.md nor README.md there yet (a
 * README folder never gets a second page by accident).
 */
export function wikiWritable(
  place: { readonly folder: ParentRef; readonly next?: unknown },
  hasPage: boolean,
): boolean {
  return (
    !hasPage &&
    place.next === undefined &&
    (place.folder.kind === 'folder' || place.folder.kind === 'path' || place.folder.kind === 'root')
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
