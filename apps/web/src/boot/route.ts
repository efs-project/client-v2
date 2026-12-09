/**
 * The OS route, from the URL fragment (docs/design/links.md). Two families, as ruled 2026-12-08
 * (planning Decisions.md, "EFS v2 links follow v1's chain addressing"):
 *
 * - **Realm links** `#<head>/<link>`: public, shareable. The head names the chain: empty for the
 *   reader's default (`#/<link>`), a configured short name (`#sep/<link>`), or a chain number
 *   (`#11155111/<link>`). `<link>` belongs to the SDK (object `~efs/o/…`, revision `~efs/v/…`, a
 *   topic) and is passed through untouched: never parsed here.
 * - **App routes** `#/~efs/app/<app>/<rest>`: an app's own UI state. Bookmarkable, not permanent
 *   links. `~efs` is reserved: no name can take it, so no link collides with an app route.
 *
 * The old forms (`#/r/<realm>/<link>`, `#/files/<rest>`) are retired (PM, 2026-12-09): no such
 * link exists outside the local alpha, and a shared path may start with any word, `r` and `files`
 * included. They read as plain paths now.
 */
export type OsRoute =
  /** A link on a chain: `head` undefined is the reader's default chain. */
  | { readonly kind: 'realm'; readonly head: string | undefined; readonly link: string }
  | { readonly kind: 'app'; readonly app: string; readonly rest: string }
  /** Doesn't follow either family; shown to the person, never guessed at. */
  | { readonly kind: 'malformed'; readonly raw: string }
  /** Longer than MAX_ROUTE_CHARS: refused visibly, never truncated. */
  | { readonly kind: 'too-long'; readonly length: number };

/**
 * A realm the shell has resolved to one of the site's networks: its head (short name, else chain
 * number) and whether it is the reader's default, whose head the address bar leaves out.
 */
export interface RealmRef {
  readonly head: string;
  readonly isDefault: boolean;
}

/** Fits an object link with a 64-entry Lens (about 4.3 KB) with room to spare. */
export const MAX_ROUTE_CHARS = 8192;
const APP_ID = /^[a-z][a-z0-9-]{1,31}$/;
/** A configured short name (ethereum-lists/chains style: `sep`, `arb1`, `zksync-era`). */
export const SHORT_NAME = /^[a-z][a-z0-9-]{0,31}$/;
const CHAIN_NUMBER = /^[1-9][0-9]{0,15}$/;
const APP_PREFIX = '~efs/app/';

/** The same route, field by field. */
export function sameRoute(a: OsRoute, b: OsRoute): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'realm':
      return a.head === (b as typeof a).head && a.link === (b as typeof a).link;
    case 'app':
      return a.app === (b as typeof a).app && a.rest === (b as typeof a).rest;
    case 'malformed':
      return a.raw === (b as typeof a).raw;
    case 'too-long':
      return a.length === (b as typeof a).length;
  }
}

export function parseRoute(url: URL): OsRoute {
  const hash = url.hash;
  if (hash.length - 1 > MAX_ROUTE_CHARS) return { kind: 'too-long', length: hash.length - 1 };
  const slash = hash.indexOf('/');
  // No route, or an in-page anchor (no slash): the default chain's root.
  if (slash < 0) return { kind: 'realm', head: undefined, link: '' };
  const head = hash.slice(1, slash);
  const link = hash.slice(slash + 1);
  if (head !== '') {
    if (!isHead(head)) return { kind: 'malformed', raw: hash.slice(1) };
    return { kind: 'realm', head, link };
  }
  if (link.startsWith(APP_PREFIX)) {
    const [app = '', ...rest] = link.slice(APP_PREFIX.length).split('/');
    if (!APP_ID.test(app)) return { kind: 'malformed', raw: hash.slice(1) };
    return { kind: 'app', app, rest: rest.join('/') };
  }
  return { kind: 'realm', head: undefined, link };
}

/** Whether a head names a chain: a short name or a chain number. */
export function isHead(head: string): boolean {
  return SHORT_NAME.test(head) || (CHAIN_NUMBER.test(head) && Number.isSafeInteger(Number(head)));
}

/** The fragment for an app route. `rest` is passed through untouched; the app owns its encoding. */
export function formatRoute(app: string, rest = ''): string {
  return `#/${APP_PREFIX}${app}/${rest}`;
}

/**
 * The fragment for a realm link, as the address bar shows it: head-less on the reader's default
 * chain. `link` comes from the SDK's link(); never built by hand.
 */
export function formatRealmRoute(realm: RealmRef, link = ''): string {
  return realm.isDefault ? `#/${link}` : `#${realm.head}/${link}`;
}

/** The fragment for a link someone else opens: always with the chain head. */
export function formatSharedRoute(realm: RealmRef, link = ''): string {
  return `#${realm.head}/${link}`;
}
