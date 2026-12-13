// The chain keys of the places a listing shows, as saves' effects name them: a folder's record
// (its directory id), an address's padded word (the SDK's homeId), a shared path's topic id in this
// deployment (placeRefId), the shared root's fixed word (the SDK's ROOT_PLACE). Read once per place and network, and kept under both: a path's key
// belongs to one deployment, so another network finds none of the first one's keys, and a read
// that answers after the network changed lands under the network it was read for. Nothing needs
// clearing on a change, so nothing can be missed. A place whose key couldn't be worked out is
// remembered the same way, so its writes say why they're off instead of hiding.

import type { Efs } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import type { NetworkState } from '../../shell/network-state.ts';
import { state } from '../../state/signals.ts';
import { parentKey } from './navigation.ts';
import { ROOT_PLACE_KEY } from './tree-model.ts';

/** The network in view, as a key: its id, chain and deployment; undefined with none set up. */
export function realmOf(network: NetworkState): string | undefined {
  return 'network' in network
    ? JSON.stringify([
        network.network.definition.id,
        network.network.definition.chainId,
        network.network.definition.deployment,
      ])
    : undefined;
}

type TagsModule = Pick<typeof import('@efs/sdk/tags'), 'homeId' | 'placeRefId'>;

export class PlaceKeys {
  readonly #realm: () => string | undefined;
  readonly #load: () => Promise<TagsModule>;
  #keys = state<ReadonlyMap<string, string>>(new Map());
  #failed = state<ReadonlySet<string>>(new Set());

  /**
   * `realm`: the network in view (its id, chain and deployment), read at each call. `load`: the
   * SDK's id code, loaded lazily (it stays out of startup).
   */
  constructor(
    realm: () => string | undefined,
    load: () => Promise<TagsModule> = () => import('@efs/sdk/tags'),
  ) {
    this.#realm = realm;
    this.#load = load;
  }

  #slot(p: ParentRef, realm = this.#realm()): string {
    return JSON.stringify([realm ?? null, parentKey(p)]);
  }

  /** A place's key on the network in view: a folder's at once; another's once read, else undefined. */
  keyOf = (p: ParentRef): string | undefined => {
    if (p.kind === 'root') return ROOT_PLACE_KEY;
    if (p.kind === 'folder') return p.directory.toLowerCase();
    return this.#keys.get().get(this.#slot(p));
  };

  /** Whether this place's key couldn't be worked out on the network in view. */
  failed(p: ParentRef): boolean {
    return p.kind !== 'folder' && p.kind !== 'root' && this.#failed.get().has(this.#slot(p));
  }

  /** Reads an address's or a path's key on the network in view, once; a folder's needs no read. */
  read(efs: Efs, p: ParentRef): Promise<void> {
    if (p.kind === 'folder' || p.kind === 'root') return Promise.resolve();
    const slot = this.#slot(p);
    if (this.#keys.get().has(slot)) return Promise.resolve();
    return this.#load()
      .then(({ homeId, placeRefId }) => {
        const key =
          p.kind === 'home' ? homeId(p.address.toLowerCase() as never) : placeRefId(efs, p);
        this.#keys.set(new Map(this.#keys.get()).set(slot, key.toLowerCase()));
      })
      .catch((error: unknown) => {
        console.error(error);
        this.#failed.set(new Set([...this.#failed.get(), slot]));
      });
  }
}

/**
 * What the listing's toolbar offers at `place`: its write buttons (the key is read and saving is
 * possible here), the line saying writes are off (the key couldn't be worked out on this network:
 * said where the buttons were, never only in the console), or nothing (no place, a shared gateway,
 * or the key still being read).
 */
export function writesAt(
  keys: PlaceKeys,
  place: ParentRef | undefined,
  ready: boolean,
): 'writes' | 'off' | 'none' {
  if (!place || !ready) return 'none';
  if (keys.keyOf(place) !== undefined) return 'writes';
  return keys.failed(place) ? 'off' : 'none';
}
