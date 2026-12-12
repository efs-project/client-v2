// The services a place's rows share (data-types.ts PlaceServices), held for the whole Files app so
// the Data pane's rows and the Selected item read through the same ones: a poll's row and its panel
// share one count read, and a vote counted in the panel is the rows' news without an event.
//
// Keyed by the place, the reader and whether the reader session is open (listing.ts builds the
// key). The two most recent keys are kept: the Data pane can move on while the Selected item still
// shows an entry of the place before (a link from elsewhere), and neither should tear down the
// other's reads. Older ones are disposed with their scope.

import type { OwnerScope } from '../../platform/scope.ts';
import type { PlaceServices } from './data-types.ts';

export interface PlaceServicesHub {
  /** The services of the place `key` names: made on its first ask, the same object after. */
  at(key: string): PlaceServices;
}

/** The key a place's services are held under (the listing's and the Selected item's alike). */
export function servicesKey(place: string, reader: string | undefined, open: boolean): string {
  return `${place}|${reader ?? ''}|${open ? 'efs' : ''}`;
}

const KEPT = 2;

export function createPlaceServicesHub(scope: OwnerScope): PlaceServicesHub {
  const held = new Map<string, { scope: OwnerScope; made: Map<string, unknown> }>();
  return {
    at(key) {
      let here = held.get(key);
      if (here) {
        // Most recent last.
        held.delete(key);
        held.set(key, here);
      } else {
        here = { scope: scope.child(), made: new Map() };
        held.set(key, here);
        while (held.size > KEPT) {
          const [oldest, old] = held.entries().next().value as [
            string,
            { scope: OwnerScope; made: Map<string, unknown> },
          ];
          held.delete(oldest);
          old.scope.dispose();
        }
      }
      const place = here;
      return {
        service: <T>(name: string, create: (s: OwnerScope) => T): T => {
          if (!place.made.has(name)) place.made.set(name, create(place.scope));
          return place.made.get(name) as T;
        },
      };
    },
  };
}
