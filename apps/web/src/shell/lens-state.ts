// Whose view the person reads (docs/design/lens-editor.md): the rules behind the header's view
// control and its editor, pure so each is unit-tested. A Lens is an ordered list of accounts: their
// names, joins, hides and files, first in the list winning where two disagree.
//
// Which list is the view, first that applies:
//   1. a link that carries a Lens (`@…/`): the sender's, for that link only, never stored;
//   2. the person's own list (Settings record, per network: `overrides[id].lens`);
//   3. this site's view: its lens list (efs.config.json `lensList`), then the deployment's own;
//   4. the deployment's own default Lens.
// 2 to 4 are the SDK's default Lens (session/reader.ts withLensList builds it), so every read that
// falls back to the default reads the person's list. Connected, "you" come first in every place
// read (folder-model.ts placeLens, topic.ts tagLens, object-kind.ts readLens): unchanged here.
//
// Only `import type` from the SDK: this is startup code.

import type { Efs } from '@efs/sdk';
import { authorLabel } from '../apps/files/who.ts';
import type { AccountNames } from '../platform/account-names.ts';

export type ViewSource = 'link' | 'yours' | 'site' | 'deployment';

/** Which list the view on screen is (see above): link > yours > site > deployment. */
export function viewSource(o: {
  /** The link's own Lens, when it carries one. */
  readonly link?: readonly string[] | undefined;
  /** The person's own list (Settings), when they chose one; empty is a choice. */
  readonly mine?: readonly string[] | undefined;
  /** This site's lens list (efs.config.json), when it has one. */
  readonly site?: readonly string[] | undefined;
}): ViewSource {
  if (o.link) return 'link';
  if (o.mine) return 'yours';
  if (o.site?.length) return 'site';
  return 'deployment';
}

/** LensReader's own limit when a deployment names none (MAX_PRINCIPALS). */
export const DEFAULT_MAX_LENS = 64;

/**
 * How many accounts the person's list may hold: what a view reads at most (the deployment's
 * `limits.maxLensPrincipals`), less the two every place read adds before it (you, then the
 * folder's or address's owner), so no folder's view is ever refused as too wide.
 */
export function lensCap(maxLensPrincipals: number): number {
  return Math.max(0, maxLensPrincipals - 2);
}

export type AddCheck =
  | { readonly status: 'OK'; readonly list: readonly string[] }
  /** Already in the list (by principal, case aside). */
  | { readonly status: 'DUPLICATE' }
  /** The list holds `cap` already. */
  | { readonly status: 'FULL'; readonly cap: number };

/** `list` with `principal` added last, or why not. */
export function addTo(list: readonly string[], principal: string, cap: number): AddCheck {
  const p = principal.toLowerCase();
  if (list.some((q) => q.toLowerCase() === p)) return { status: 'DUPLICATE' };
  if (list.length >= cap) return { status: 'FULL', cap };
  return { status: 'OK', list: [...list, p] };
}

/** `list` without `principal` (case aside). */
export function removeFrom(list: readonly string[], principal: string): string[] {
  const p = principal.toLowerCase();
  return list.filter((q) => q.toLowerCase() !== p);
}

/** `list` with the entry at `from` moved to `to` (clamped); the same order for a no-op. */
export function moveTo(list: readonly string[], from: number, to: number): string[] {
  const out = [...list];
  if (from < 0 || from >= out.length) return out;
  const at = Math.max(0, Math.min(out.length - 1, to));
  const [moved] = out.splice(from, 1);
  out.splice(at, 0, moved as string);
  return out;
}

/** Whether two lists are the same accounts in the same order (case aside). */
export function sameList(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((p, i) => p.toLowerCase() === b[i]?.toLowerCase());
}

/** A typed address, as the add field takes it: 0x and 40 hex. Names come later. */
export const ADDRESS_INPUT = /^0x[0-9a-fA-F]{40}$/;

/**
 * An account as the view control and editor name it: today who.ts authorLabel (a dev persona's
 * name and short address, else the short address, else a short id). The one call site for the
 * name lookup: a richer lookup replaces this body and nothing else.
 */
export function accountName(
  efs: Efs | undefined,
  principal: string,
  names: AccountNames | undefined,
): string {
  return authorLabel(efs, principal, undefined, names);
}

/**
 * The accounts the control names, in order: "you" first while connected (`you` is the reader's
 * principal), then the list without them. `shown` of them by name, the rest as a count.
 */
export function controlNames(
  list: readonly string[],
  you: string | undefined,
  shown = 2,
): { readonly you: boolean; readonly named: readonly string[]; readonly more: number } {
  const rest = you ? removeFrom(list, you) : [...list];
  const room = Math.max(0, shown - (you ? 1 : 0));
  return {
    you: you !== undefined,
    named: rest.slice(0, room),
    more: Math.max(0, rest.length - room),
  };
}
