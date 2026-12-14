// Where a settings issue is, in words a person reads (the import confirmation): an issue's literal
// path in the file (SettingsIssue.at) mapped onto the names Settings already uses, with the
// network it belongs to and the entry in a list. A path this client doesn't name is shown as
// written. Pure, so each shape is tested.

import type { SettingsPath } from '../platform/settings/model.ts';
import type { MessageId } from '../ui/i18n.ts';

export interface IssuePlace {
  /** The network the part belongs to: an override's id, as the file names it. */
  readonly network?: string;
  /** The part, as Settings names it; absent when this client has no name for the path. */
  readonly part?: MessageId;
  /** The entry in a list, counted from 1. */
  readonly entry?: number;
}

const TOP: Readonly<Record<string, MessageId>> = {
  '': 'settings.issue.place.file',
  schema: 'settings.issue.place.file',
  appearance: 'settings.appearance.heading',
  'appearance.mode': 'settings.appearance.mode',
  'appearance.theme': 'settings.appearance.theme',
  'appearance.animatedBackground': 'settings.appearance.animatedBackground',
  network: 'settings.network.heading',
  'network.overrides': 'settings.network.heading',
  'network.selected': 'settings.network.select',
  content: 'settings.issue.place.content',
  'content.publisherLocations': 'settings.content.publisherLocations',
  'content.listingPictures': 'settings.content.listingPictures',
  'content.listingPictureMaxMB': 'settings.content.listingPictureMaxMB',
  'content.listingSvgMaxKB': 'settings.content.listingSvgMaxKB',
  'content.listingPictureMaxMegapixels': 'settings.content.listingPictureMaxMegapixels',
  'content.listingPictureReadsAtOnce': 'settings.content.listingPictureReadsAtOnce',
  'saving.bundle': 'settings.saving.bundle',
};

const LISTS: Readonly<Record<string, MessageId>> = {
  rpcs: 'settings.issue.place.rpcs',
  ipfsGateways: 'settings.network.ipfs',
  arweaveGateways: 'settings.network.arweave',
  swarmGateways: 'settings.network.swarm',
};

const UPLOAD: Readonly<Record<string, MessageId>> = {
  '': 'settings.swarmUpload.heading',
  endpoint: 'settings.swarmUpload.url',
  batch: 'settings.issue.place.batch',
};

export function issuePlace(at: SettingsPath): IssuePlace {
  if (at.every((k) => typeof k === 'string') && at.length <= 2) {
    const part = TOP[at.join('.')];
    return part ? { part } : {};
  }
  const [a, b, network, key, rest, more] = at;
  if (a !== 'network' || b !== 'overrides' || typeof network !== 'string') return {};
  if (key === undefined) return { network, part: 'settings.issue.place.networkAll' };
  if (typeof key !== 'string') return {};
  const list = LISTS[key];
  if (list) {
    if (rest === undefined) return { network, part: list };
    return typeof rest === 'number' && more === undefined
      ? { network, part: list, entry: rest + 1 }
      : {};
  }
  if (key === 'swarmUpload' && more === undefined) {
    const part = UPLOAD[rest === undefined ? '' : String(rest)];
    return part ? { network, part } : {};
  }
  return {};
}
