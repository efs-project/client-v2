// Changes to the person's own view (docs/design/lens-editor.md), as the shell makes them: "Add to my
// view" and "Remove from my view" (with Undo), and the view editor's Save. Node-testable: it reads
// and writes the settings record only through what OsState gives it (shell.ts builds it).
//
// Each change is applied inside OsState's queued update, to the list as stored when it is saved,
// never to the copy a press was drawn from (Issue 228, the shape of Issue 226):
// - A quick Add or Remove is one principal, added to or taken from the latest list of its network
//   (its own list, else this site's view as the session gave it at the press). Duplicates, the cap
//   and the last-entry rule are checked there.
// - Undo is bound to that network and the exact list the change left. It puts back exactly what
//   was there before (no list of the person's own, for their first change: this site's view is
//   inherited again, never a frozen copy of it), and is refused when the list has moved since.
// - The editor's Save carries the view it opened on (LensBase): saved only while that view's
//   network and deployment are the ones in view and the stored view is still it, else refused:
//   MOVED while another network is in view, STALE (with the view as it is now, for the person to
//   start again from or keep their draft over) once it changed. Only the view counts: other
//   settings saved meanwhile don't refuse it. A Save says what it wrote, for the editor to go on
//   from exactly that. This site's view is known only from the session in view, and unknown is
//   never an empty list (ids undefined).
// A refused change writes nothing (OsState.updateSettingsOrRefuse): an unchanged record would still
// be a new revision. Across tabs, the store's own revision check still refuses a write made over a
// record this tab hasn't read yet (CONFLICT); the next try is then checked against what it read.
//
// A link's own Lens and the connected account ("you" first) are never part of this: both are
// applied by the reads, over the list kept here.

import { readMyLens, type UserSettings, withMyLens } from '../platform/settings/model.ts';
import { addTo, ownList, removeFrom, sameList } from './lens-state.ts';

/** Where a view is kept: a network, and the deployment it is configured with. */
export interface LensScope {
  readonly network: string;
  readonly deployment: string;
}

/**
 * The view as it was when an editor opened on it: its scope, whether it was the person's own list
 * (else this site's view, inherited), and its accounts in order (principal ids). `ids` is
 * undefined only for this site's view while the session doesn't know it yet.
 */
export interface LensBase {
  readonly scope: LensScope;
  readonly own: boolean;
  readonly ids: readonly string[] | undefined;
}

/** Whether `a` and `b` are the same network and deployment. */
export const sameLensScope = (a: LensScope | undefined, b: LensScope | undefined): boolean =>
  a !== undefined && b !== undefined && a.network === b.network && a.deployment === b.deployment;

export interface LensEditsInput {
  /** OsState.updateSettingsOrRefuse: each change gets the latest settings; undefined writes nothing. */
  update(
    change: (current: UserSettings) => UserSettings | undefined,
  ): Promise<{ readonly status: string }>;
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

/** What an Undo puts back: on `scope`, the list `before` (undefined: none of the person's own). */
export interface UndoTicket {
  readonly scope: LensScope;
  /** The person's own list the change left: the Undo applies only while it is still so. */
  readonly after: readonly string[];
  readonly before: readonly string[] | undefined;
}

export type QuickResult =
  /** Saved, or already so. `undo` only for a change that was saved. */
  | { readonly status: 'SAVED'; readonly undo?: UndoTicket }
  /** The view holds all it may. */
  | { readonly status: 'FULL' }
  /** The last account out would leave an empty list (everyone), which can't be read yet. */
  | { readonly status: 'LAST' }
  | { readonly status: 'FAILED' };

export type EditorResult =
  /** Saved, or already so: `committed` is the view as this Save left it. */
  | { readonly status: 'SAVED'; readonly committed: LensBase }
  /** The view changed since the editor opened: nothing was written. `current` is it now. */
  | { readonly status: 'STALE'; readonly current: LensBase }
  /** Another network (or deployment) is in view: nothing was written. */
  | { readonly status: 'MOVED' }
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

/** The person's own list on `network` as stored (an empty one is none: lens-state.ts ownList). */
function storedOwn(s: UserSettings, network: string): readonly string[] | undefined {
  return ownList(s.network.overrides[network]?.lens);
}

export function createLensEdits(input: LensEditsInput): LensEdits {
  const sameScope = (scope: LensScope) => input.deploymentOf(scope.network) === scope.deployment;

  /**
   * Runs `edit` inside the queued update: it returns the next list (or undefined for none of the
   * person's own) to write, or `false` to write nothing. Resolves the store's status, NOT_WRITTEN
   * for a refusal, FAILED for a throw.
   */
  const run = async (
    network: string,
    edit: (s: UserSettings) => readonly string[] | undefined | false,
  ): Promise<string> => {
    try {
      const result = await input.update((s) => {
        const next = edit(s);
        return next === false ? undefined : withMyLens(s, network, next);
      });
      return result.status;
    } catch (error) {
      console.error(error);
      return 'FAILED';
    }
  };

  /** One principal in or out of the latest list of the network in view (a quick Add or Remove). */
  const quick = async (principal: string, kind: 'add' | 'remove'): Promise<QuickResult> => {
    // What the press knew: its network, this site's view there and the cap, from the session.
    const scope = input.scope();
    const inherited = input.inherited();
    const cap = input.cap();
    if (!scope || (kind === 'add' && cap === undefined)) return { status: 'FAILED' };
    let outcome: QuickResult = { status: 'FAILED' };
    const status = await run(scope.network, (s) => {
      if (!sameScope(scope)) return false;
      const before = storedOwn(s, scope.network);
      const current = before ?? inherited;
      if (!current) return false;
      let next: readonly string[];
      if (kind === 'add') {
        const check = addTo(current, principal, cap as number);
        if (check.status === 'DUPLICATE') {
          outcome = { status: 'SAVED' };
          return false;
        }
        if (check.status === 'FULL') {
          outcome = { status: 'FULL' };
          return false;
        }
        next = check.list;
      } else {
        const p = principal.toLowerCase();
        if (!current.some((q) => q.toLowerCase() === p)) {
          outcome = { status: 'SAVED' };
          return false;
        }
        next = removeFrom(current, principal);
        if (next.length === 0) {
          outcome = { status: 'LAST' };
          return false;
        }
      }
      const after = readMyLens(next) ?? [...next];
      outcome = { status: 'SAVED', undo: { scope, after, before } };
      return after;
    });
    if (status === 'SAVED' || status === 'NOT_WRITTEN') return outcome;
    return { status: 'FAILED' };
  };

  const base = (): LensBase | undefined => {
    const scope = input.scope();
    if (!scope) return undefined;
    const own = storedOwn(input.settings(), scope.network);
    const ids = own ?? input.inherited();
    return { scope, own: own !== undefined, ids: ids ? [...ids] : undefined };
  };

  return {
    add: (principal) => quick(principal, 'add'),
    remove: (principal) => quick(principal, 'remove'),
    async undo(ticket) {
      let outcome: 'UNDONE' | 'STALE' = 'STALE';
      const status = await run(ticket.scope.network, (s) => {
        const now = storedOwn(s, ticket.scope.network);
        if (!sameScope(ticket.scope) || !now || !sameList(now, ticket.after)) return false;
        outcome = 'UNDONE';
        return ticket.before;
      });
      if (status === 'SAVED' || status === 'NOT_WRITTEN') return outcome;
      return 'FAILED';
    },
    base,
    async save(from, next) {
      const { scope } = from;
      // Normalized as stored (readMyLens), so what is said committed is what was written.
      const list = next === undefined ? undefined : (readMyLens(next) ?? [...next]);
      let outcome: EditorResult = { status: 'FAILED' };
      const status = await run(scope.network, (s) => {
        // The network in view, checked here in the queue: this site's view below is its.
        if (!sameScope(scope) || !sameLensScope(input.scope(), scope)) {
          outcome = { status: 'MOVED' };
          return false;
        }
        const site = input.inherited();
        const known = (ids: readonly string[] | undefined) => (ids ? [...ids] : undefined);
        const now = storedOwn(s, scope.network);
        const unmoved = from.own
          ? now !== undefined && from.ids !== undefined && sameList(now, from.ids)
          : now === undefined;
        if (!unmoved) {
          outcome = {
            status: 'STALE',
            current: { scope, own: now !== undefined, ids: known(now ?? site) },
          };
          return false;
        }
        outcome = {
          status: 'SAVED',
          committed: { scope, own: list !== undefined, ids: known(list ?? site) },
        };
        // Already so: nothing to write.
        if (list === undefined ? now === undefined : now !== undefined && sameList(now, list))
          return false;
        return list;
      });
      if (status === 'SAVED' || status === 'NOT_WRITTEN') return outcome;
      return { status: 'FAILED' };
    },
  };
}
