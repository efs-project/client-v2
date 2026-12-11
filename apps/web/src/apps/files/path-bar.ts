// What a link typed into the location bar (the path bar's edit state) opens: a route, or why it
// can't be opened. Nothing here parses a link: the route's head is the router's (boot/route.ts)
// and the link after it is checked by the SDK's parser, through the same linkState the File
// Browser opens every link with (target.ts). So the bar accepts exactly what the app's links
// accept (docs/design/links.md):
//
// - a copied link, or any http(s) address whose fragment is a route (`https://…/#sep/humanode/`);
// - a fragment as written in the address bar (`#/humanode/`, `#sep/~efs/o/0x…`);
// - a bare link (`humanode/README.md`, `~efs/o/0x…`, `@0x…/guide/`), on the network in view.

import { formatRealmRoute, parseRoute, type RealmRef } from '../../boot/route.ts';
import { linkState } from './target.ts';

export type TypedLink =
  /** `route` is a fragment (`#<head>/<link>` or an app route), as the URL would hold it. */
  | { readonly kind: 'go'; readonly route: string }
  | { readonly kind: 'invalid'; readonly why: 'empty' | 'not-link' | 'too-long' };

/** The default network's realm, for a bare link typed while no network is in view. */
const DEFAULT_REALM: RealmRef = { head: '', isDefault: true };

const notLink: TypedLink = { kind: 'invalid', why: 'not-link' };

/**
 * The route a typed link opens. `realm` is the network in view (a bare link opens on it; undefined:
 * the reader's default), `href` the page's address (a fragment is read against it).
 */
export function typedLink(text: string, realm: RealmRef | undefined, href: string): TypedLink {
  const typed = text.trim();
  if (typed === '') return { kind: 'invalid', why: 'empty' };
  let fragment: string;
  if (/^https?:\/\//i.test(typed)) {
    let url: URL;
    try {
      url = new URL(typed);
    } catch {
      return notLink;
    }
    fragment = url.hash;
  } else if (typed.startsWith('#')) {
    fragment = typed;
  } else {
    fragment = formatRealmRoute(realm ?? DEFAULT_REALM, typed);
  }
  // A fragment with no `/` is an in-page anchor (or nothing): no link to open.
  if (!fragment.includes('/')) return notLink;
  const url = new URL(fragment, href);
  const route = parseRoute(url);
  switch (route.kind) {
    case 'too-long':
      return { kind: 'invalid', why: 'too-long' };
    case 'malformed':
      return notLink;
    case 'app':
      return { kind: 'go', route: url.hash };
    case 'realm': {
      if (route.link === '') return { kind: 'go', route: url.hash };
      const at: RealmRef = { head: route.head ?? '', isDefault: route.head === undefined };
      const state = linkState({ kind: 'realm', realm: at, link: route.link });
      return state.status === 'invalid' ? notLink : { kind: 'go', route: url.hash };
    }
  }
}
