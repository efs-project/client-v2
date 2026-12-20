// The Data View in the address (docs/design/links.md, The Data View): it rides the link's `;view`
// slot, so a link carries its View, and Back and Forward move between Views. The File Browser's
// panes see the link WITHOUT it (`host.location`), so choosing a View never reads anything again
// (no second openObject, no new listing): only the Data pane's filter moves. A link opened from
// here keeps the View in use, unless it names its own. Files, the default, writes nothing.
// Where the panes are tabs (a phone), an address that names a View is a link to Data, and so is
// a View the person chose in Data (`inData`): the File Browser's linkView fronts Data for both.

import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost, AppLocation } from '../../shell/apps.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, state } from '../../state/signals.ts';
import { DATA_VIEWS, type DataViewSpec, viewFromAddress, viewInAddress } from './data-views.ts';
import { viewOf, withView } from './target.ts';

export interface ViewSlot {
  /** The host the panes are given: its location carries no `;view`; its openLink keeps the View. */
  readonly host: AppHost;
  /** The Data View in use. */
  readonly view: ReadonlySignal<DataViewSpec>;
  /**
   * The address is one for Data: it names one of its Views (`;governance`, `;media`; an old pane
   * name or an unknown word is none), or it is where the person's own choice of View took them
   * (Files, which writes no `;view`, included). Until they go elsewhere.
   */
  readonly inData: ReadonlySignal<boolean>;
  /**
   * Chooses a View: a new history entry with it in the address (the root, which has no slot:
   * here). False when the address won't follow: not a place, or the View it has already.
   */
  setView(view: DataViewSpec): boolean;
}

function sameLocation(a: AppLocation, b: AppLocation): boolean {
  if (a.kind === 'app' || b.kind === 'app')
    return a.kind === b.kind && (a as { rest: string }).rest === (b as { rest: string }).rest;
  return (
    a.realm.head === b.realm.head && a.realm.isDefault === b.realm.isDefault && a.link === b.link
  );
}

export function viewSlot(
  host: AppHost,
  scope: OwnerScope,
  views: readonly DataViewSpec[] = DATA_VIEWS,
): ViewSlot {
  // The realm's root ('') has no `;view` slot: its View is kept here while it is shown.
  const atRoot = state<DataViewSpec | undefined>(undefined);
  // The address setView went to, while the person is still there (cleared once they go elsewhere,
  // so coming back to it later by another way is not their choice of View).
  const chosen = state<string | undefined>(undefined);
  const rawLink = () => {
    const l = host.location.get();
    return l.kind === 'realm' ? l.link : undefined;
  };
  // Only the address is watched (setView names it before the person is there), and the write
  // waits for a microtask: an effect may not write the signals it runs under.
  effect(scope, () => {
    rawLink();
    queueMicrotask(() => {
      const was = chosen.get();
      if (was !== undefined && rawLink() !== was) chosen.set(undefined);
    });
  });
  const inData = computed(() => {
    const link = rawLink();
    if (link === undefined || link === '') return false;
    if (link === chosen.get()) return true;
    const named = viewOf(link);
    return named !== undefined && views.some((v) => v.id === named);
  });
  const location = computed<AppLocation>(
    () => {
      const l = host.location.get();
      if (l.kind !== 'realm') return l;
      const bare = withView(l.link, undefined);
      return bare === l.link ? l : { ...l, link: bare };
    },
    { equals: sameLocation },
  );
  const view = computed<DataViewSpec>(() => {
    const l = host.location.get();
    if (l.kind === 'realm' && l.link === '')
      return atRoot.get() ?? viewFromAddress(undefined, views);
    return viewFromAddress(l.kind === 'realm' ? viewOf(l.link) : undefined, views);
  });
  const wrapped: AppHost = {
    ...host,
    location,
    openLink: (link, options) => {
      const keep = viewOf(link) === undefined ? viewInAddress(view.get(), views) : viewOf(link);
      if (link !== '') atRoot.set(undefined);
      chosen.set(undefined);
      host.openLink(withView(link, keep), options);
    },
  };
  return {
    host: wrapped,
    view,
    inData,
    setView: (next) => {
      const l = host.location.get();
      if (l.kind !== 'realm') return false;
      if (l.link === '') {
        atRoot.set(next);
        return true;
      }
      const to = withView(l.link, viewInAddress(next, views));
      if (to === l.link) return false;
      chosen.set(to);
      host.openLink(to);
      return true;
    },
  };
}
