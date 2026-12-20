// Changes to the person's own view (docs/design/lens-editor.md), as the shell makes them: "Add to my
// view" and "Remove from my view" (with Undo), and the view editor's Save. Node-testable: it reads
// and writes the settings record only through what OsState gives it (shell.ts builds it).
//
// As on main: each change builds the whole next list from the view as last read and saves it in
// place of the stored one (Issue 228).

import { type UserSettings, withMyLens } from '../platform/settings/model.ts';
import { addTo, insertAt, ownList, removeFrom } from './lens-state.ts';

/** Where a view is kept: a network, and the deployment it is configured with. */
export interface LensScope {
  readonly network: string;
  readonly deployment: string;
}

/**
 * The view as it was when an editor opened on it: its scope, whether it was the person's own list
 * (else this site's view, inherited), and its accounts in order (principal ids).
 */
export interface LensBase {
  readonly scope: LensScope;
  readonly own: boolean;
  readonly ids: readonly string[];
}

export interface LensEditsInput {
  /** OsState.updateSettings: each change is given the settings the save before it left. */
  update(change: (current: UserSettings) => UserSettings): Promise<{ readonly status: string }>;
  /** The settings this tab last read (OsState.settings). */
  settings(): UserSettings;
  /** The scope of the network in view, when there is one. */
  scope(): LensScope | undefined;
  /** The deployment `network` is configured with now. */
  deploymentOf(network: string): string | undefined;
  /** This site's view on the network in view (principal ids), when the session knows it. */
  inherited(): readonly string[] | undefined;
  /** How many accounts a view holds on the network in view (lensCap), when the session knows it. */
  cap(): number | undefined;
}

/** What an Undo puts back (opaque outside this module). */
export type UndoTicket =
  | { readonly kind: 'added'; readonly principal: string }
  | { readonly kind: 'removed'; readonly principal: string; readonly at: number };

export type QuickResult =
  /** Saved, or already so. `undo` only for a change that was saved. */
  | { readonly status: 'SAVED'; readonly undo?: UndoTicket }
  /** The view holds all it may. */
  | { readonly status: 'FULL' }
  /** The last account out would leave an empty list (everyone), which can't be read yet. */
  | { readonly status: 'LAST' }
  | { readonly status: 'FAILED' };

export type EditorResult =
  | { readonly status: 'SAVED' }
  /** The view changed since the editor opened: nothing was written. `current` is it now. */
  | { readonly status: 'STALE'; readonly current: LensBase }
  | { readonly status: 'FAILED' };

export interface LensEdits {
  add(principal: string): Promise<QuickResult>;
  remove(principal: string): Promise<QuickResult>;
  undo(ticket: UndoTicket): Promise<'UNDONE' | 'STALE' | 'FAILED'>;
  /** The view in view as stored, for an editor to start from. */
  base(): LensBase | undefined;
  /** Saves an editor's draft (`undefined`: back to this site's view) over `base`. */
  save(base: LensBase, next: readonly string[] | undefined): Promise<EditorResult>;
}

export function createLensEdits(input: LensEditsInput): LensEdits {
  const stored = (s: UserSettings, network: string) => ownList(s.network.overrides[network]?.lens);
  /** The view as last read: the person's own list, else this site's. */
  const view = (): readonly string[] | undefined => {
    const scope = input.scope();
    if (!scope) return undefined;
    return stored(input.settings(), scope.network) ?? input.inherited();
  };
  const write = async (list: readonly string[] | undefined): Promise<'SAVED' | 'FAILED'> => {
    const scope = input.scope();
    if (!scope) return 'FAILED';
    try {
      const result = await input.update((s) => withMyLens(s, scope.network, list));
      return result.status === 'SAVED' ? 'SAVED' : 'FAILED';
    } catch (error) {
      console.error(error);
      return 'FAILED';
    }
  };
  const add = async (principal: string): Promise<QuickResult> => {
    const list = view();
    const cap = input.cap();
    if (!list || cap === undefined) return { status: 'FAILED' };
    const check = addTo(list, principal, cap);
    if (check.status === 'DUPLICATE') return { status: 'SAVED' };
    if (check.status === 'FULL') return { status: 'FULL' };
    const saved = await write(check.list);
    return saved === 'SAVED'
      ? { status: 'SAVED', undo: { kind: 'added', principal } }
      : { status: 'FAILED' };
  };
  const remove = async (principal: string): Promise<QuickResult> => {
    const list = view();
    if (!list) return { status: 'FAILED' };
    const at = list.findIndex((q) => q.toLowerCase() === principal.toLowerCase());
    const next = removeFrom(list, principal);
    if (next.length === 0) return { status: 'LAST' };
    const saved = await write(next);
    if (saved !== 'SAVED') return { status: 'FAILED' };
    return at >= 0
      ? { status: 'SAVED', undo: { kind: 'removed', principal, at } }
      : { status: 'SAVED' };
  };
  return {
    add,
    remove,
    async undo(ticket) {
      if (ticket.kind === 'added') {
        const result = await remove(ticket.principal);
        return result.status === 'SAVED' ? 'UNDONE' : 'FAILED';
      }
      const list = view();
      const cap = input.cap();
      if (!list || cap === undefined) return 'FAILED';
      const check = insertAt(list, ticket.principal, ticket.at, cap);
      if (check.status === 'DUPLICATE') return 'UNDONE';
      if (check.status === 'FULL') return 'FAILED';
      return (await write(check.list)) === 'SAVED' ? 'UNDONE' : 'FAILED';
    },
    base() {
      const scope = input.scope();
      if (!scope) return undefined;
      const own = stored(input.settings(), scope.network);
      return { scope, own: own !== undefined, ids: [...(view() ?? [])] };
    },
    async save(_base, next) {
      return { status: await write(next) };
    },
  };
}
