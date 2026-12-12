// The Data View in the address (docs/design/links.md, The Data View): it rides the link's `;view`
// slot, so a link carries its View, and Back and Forward move between Views. The File Browser's
// panes see the link WITHOUT it (`host.location`), so choosing a View never reads anything again
// (no second openObject, no new listing): only the Data pane's filter moves. A link opened from
// here keeps the View in use, unless it names its own. Files, the default, writes nothing.

import type { AppHost, AppLocation } from '../../shell/apps.ts';
import { computed, type ReadonlySignal, state } from '../../state/signals.ts';
import { DATA_VIEWS, type DataViewSpec, viewFromAddress, viewInAddress } from './data-views.ts';
import { viewOf, withView } from './target.ts';

export interface ViewSlot {
  /** The host the panes are given: its location carries no `;view`; its openLink keeps the View. */
  readonly host: AppHost;
  /** The Data View in use. */
  readonly view: ReadonlySignal<DataViewSpec>;
  /** Chooses a View: a new history entry with it in the address (the root, which has no slot: here). */
  setView(view: DataViewSpec): void;
}

function sameLocation(a: AppLocation, b: AppLocation): boolean {
  if (a.kind === 'app' || b.kind === 'app')
    return a.kind === b.kind && (a as { rest: string }).rest === (b as { rest: string }).rest;
  return (
    a.realm.head === b.realm.head && a.realm.isDefault === b.realm.isDefault && a.link === b.link
  );
}

export function viewSlot(host: AppHost, views: readonly DataViewSpec[] = DATA_VIEWS): ViewSlot {
  // The realm's root ('') has no `;view` slot: its View is kept here while it is shown.
  const atRoot = state<DataViewSpec | undefined>(undefined);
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
      host.openLink(withView(link, keep), options);
    },
  };
  return {
    host: wrapped,
    view,
    setView: (next) => {
      const l = host.location.get();
      if (l.kind !== 'realm') return;
      if (l.link === '') {
        atRoot.set(next);
        return;
      }
      const to = withView(l.link, viewInAddress(next, views));
      if (to !== l.link) host.openLink(to);
    },
  };
}
