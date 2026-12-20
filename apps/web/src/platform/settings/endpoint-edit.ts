// One edit to an ordered endpoint list (RPCs or gateways), applied to the list as stored when the
// edit is saved, never to the copy a press was drawn from: two quick presses then give both changes
// (Issue 226). An entry is named by its URL, so an edit still means the same endpoint after an
// earlier one moved things; one whose URL is gone by then does nothing. A URL is unique in a list
// as read (model.ts readEndpoints merges copies); should a list ever hold one twice, an edit naming
// it does nothing rather than act on whichever copy comes first.

import type { Endpoint, NetworkOverrides, UserSettings } from './model.ts';
import { MAX_ENDPOINTS } from './model.ts';

export type EndpointEdit =
  | { readonly kind: 'enable'; readonly url: string; readonly enabled: boolean }
  | { readonly kind: 'move'; readonly url: string; readonly delta: number }
  | { readonly kind: 'remove'; readonly url: string }
  /** An endpoint already checked by the URL rules (checkEndpoint). */
  | { readonly kind: 'add'; readonly endpoint: Endpoint }
  /** Back to the operator's list. */
  | { readonly kind: 'reset' };

/** The endpoint lists in a network's overrides. */
export type EndpointListKey = 'rpcs' | 'ipfsGateways' | 'arweaveGateways' | 'swarmGateways';

/**
 * `current` with `edit` applied: undefined for the operator's list, and `current` itself (the same
 * array) when the edit changes nothing.
 */
export function applyEndpointEdit(
  current: readonly Endpoint[],
  edit: EndpointEdit,
): readonly Endpoint[] | undefined {
  switch (edit.kind) {
    case 'reset':
      return undefined;
    case 'add':
      // The form refused a duplicate or a full list against the list it showed; this is the same
      // rule against the stored one.
      if (current.length >= MAX_ENDPOINTS || current.some((e) => e.url === edit.endpoint.url))
        return current;
      return [...current, edit.endpoint];
  }
  const index = current.findIndex((e) => e.url === edit.url);
  const item = current[index];
  // Gone, or (never from a read list) there twice: which row was meant can't be told.
  if (item === undefined || current.findLastIndex((e) => e.url === edit.url) !== index)
    return current;
  switch (edit.kind) {
    case 'enable':
      if (item.enabled === edit.enabled) return current;
      return current.map((e, i) => (i === index ? { ...e, enabled: edit.enabled } : e));
    case 'remove':
      return current.filter((_, i) => i !== index);
    case 'move': {
      const to = index + edit.delta;
      if (edit.delta === 0 || to < 0 || to >= current.length) return current;
      const next = [...current];
      next.splice(index, 1);
      next.splice(to, 0, item);
      return next;
    }
  }
}

/**
 * The settings with `edit` applied to one network's list as stored in `settings` (its override, else
 * `defaults`, the operator's list). For OsState's updater, which hands it the latest stored settings.
 * An edit that changes nothing gives `settings` back unchanged, so no list of the person's own is
 * made for it; the queue still saves that record (a new revision, the same values).
 */
export function withEndpointEdit(
  settings: UserSettings,
  network: string,
  key: EndpointListKey,
  defaults: readonly Endpoint[],
  edit: EndpointEdit,
): UserSettings {
  const overrides: NetworkOverrides = settings.network.overrides[network] ?? {};
  const current = overrides[key] ?? defaults;
  const next = applyEndpointEdit(current, edit);
  if (next === current) return settings;
  const { [key]: _removed, ...others } = overrides;
  const updated: NetworkOverrides = next === undefined ? others : { ...others, [key]: next };
  return {
    ...settings,
    network: {
      ...settings.network,
      overrides: { ...settings.network.overrides, [network]: updated },
    },
  };
}
