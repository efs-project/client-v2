// The view editor's draft and its Save (shell/lens-control.ts draws it): node-testable, so the
// orders a Save can finish in are forced in tests (lens-edits.test.ts). Startup code: no SDK.
//
// As at 82f1fbf8: a finished Save is matched to the draft by its base; on success with a later
// edit the draft takes the view as now stored.

import { state } from '../state/signals.ts';
import type { EditorResult, LensBase, LensScope } from './lens-edits.ts';
import { sameList } from './lens-state.ts';

export interface LensEditorInput {
  /** The view in view as stored (lens-edits.ts base()). */
  base(): LensBase | undefined;
  /** The person's view in order, as shown (its own list, else this site's). */
  list(): readonly string[] | undefined;
  /** The scope of the network in view. */
  scope(): LensScope | undefined;
  /** This site's view on the network in view (Reset), when known. */
  site(): readonly string[] | undefined;
  /** How many accounts a view holds (lensCap), when known. */
  cap(): number | undefined;
  /** lens-edits.ts save(). */
  save(base: LensBase, next: readonly string[] | undefined): Promise<EditorResult>;
}

export interface LensDraft {
  /** Which opening of the editor this draft belongs to. */
  readonly opening: number;
  readonly list: readonly string[];
  /** Reset was pressed and nothing changed since: saving removes the person's own list. */
  readonly reset: boolean;
  /** The view this draft was made from: Save writes only while the stored view is still it. */
  readonly base: LensBase | undefined;
  /**
   * The view as stored when a Save was refused for it: shown beside the draft until the person
   * starts again from it or keeps their draft over it. Save waits meanwhile.
   */
  readonly stale?: LensBase;
}

/** What a finished Save asks of the editor's dialog. */
export type SaveOutcome =
  /** Saved: close. */
  | 'CLOSE'
  /** Saved, with an edit made during it: stay open on that edit. */
  | 'STAY'
  /** Refused, nothing written: the draft shows the view as it is now. */
  | 'STALE'
  /** Not saved: say so. */
  | 'FAILED'
  /** Not saved: the network in view isn't the one the draft was opened on. */
  | 'MOVED'
  /** Not this draft's Save any more (the editor was reopened): nothing to do. */
  | 'IGNORED';

export interface LensEditor {
  readonly draft: { get(): LensDraft | undefined };
  /** Opened where this site's view isn't known yet: nothing to edit until it is reopened. */
  readonly unavailable: { get(): boolean };
  open(): void;
  setList(list: readonly string[]): void;
  /** Fills the draft with this site's view. False when it can't. */
  reset(): boolean;
  /** Starts again from the view as it is now (after a refused Save). False when it can't. */
  reload(): boolean;
  /** Keeps the draft over the view as it is now (after a refused Save). False when it can't. */
  keep(): boolean;
  /** The network in view isn't the one the draft was opened on. */
  moved(): boolean;
  /** Whether Save would change anything. */
  changed(): boolean;
  /** Whether Reset would change the draft. */
  canReset(): boolean;
  save(): Promise<SaveOutcome>;
}

export function createLensEditor(input: LensEditorInput): LensEditor {
  const draft = state<LensDraft | undefined>(undefined);
  const unavailable = state(false);
  let openings = 0;
  return {
    draft,
    unavailable,
    open() {
      openings += 1;
      const base = input.base();
      draft.set({
        opening: openings,
        list: [...(base?.ids ?? input.list() ?? [])],
        reset: false,
        base,
      });
    },
    setList(list) {
      const now = draft.get();
      if (now) draft.set({ ...now, list, reset: false });
    },
    reset() {
      const site = input.site();
      const now = draft.get();
      if (!site || !now) return false;
      draft.set({ ...now, list: [...site], reset: true });
      return true;
    },
    reload() {
      const now = draft.get();
      if (!now?.stale) return false;
      draft.set({ opening: now.opening, list: [...now.stale.ids], reset: false, base: now.stale });
      return true;
    },
    keep() {
      const now = draft.get();
      if (!now?.stale) return false;
      const { stale, ...rest } = now;
      draft.set({ ...rest, base: stale });
      return true;
    },
    moved: () => false,
    changed() {
      const d = draft.get();
      if (!d?.base || d.stale) return false;
      if (!d.reset && d.list.length === 0) return false;
      // Longer than a view holds: every place read would be refused, so it waits until shortened.
      const cap = input.cap();
      if (!d.reset && cap !== undefined && d.list.length > cap) return false;
      if (d.reset) return d.base.own;
      return !sameList(d.list, d.base.ids);
    },
    canReset() {
      const d = draft.get();
      const site = input.site();
      if (!d || !site || d.reset || d.stale) return false;
      return d.base?.own === true || !sameList(d.list, site);
    },
    async save() {
      const d = draft.get();
      if (!d?.base || d.stale) return 'IGNORED';
      const base = d.base;
      const result = await input.save(base, d.reset ? undefined : d.list);
      const now = draft.get();
      if (result.status === 'SAVED') {
        const stored = now && now !== d && now.base === base ? input.base() : undefined;
        if (now && stored) {
          draft.set({ ...now, base: stored });
          return 'STAY';
        }
        return 'CLOSE';
      }
      if (now?.base !== base) return 'IGNORED';
      if (result.status === 'STALE') {
        draft.set({ ...now, stale: result.current });
        return 'STALE';
      }
      return 'FAILED';
    },
  };
}
