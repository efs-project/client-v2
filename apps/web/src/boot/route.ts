import { formatRealm, splitRealm } from '@efs/sdk/links';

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
 * The old forms, `#/r/<realm>/<link>` and `#/<app>/<rest>`, are still read, exactly as narrowly as
 * the old router read them, and the shell redirects them to the new form: never a dead link,
 * never a silent change of chain. On the default chain they shadow topics whose first word is in
 * LEGACY_FIRST_WORDS; those topics take a head (`#sep/files/`), and links this app writes carry
 * one whenever the link would otherwise be read as an old form.
 */
export type OsRoute =
  /** A link on a chain: `head` undefined is the reader's default chain. */
  | { readonly kind: 'realm'; readonly head: string | undefined; readonly link: string }
  | { readonly kind: 'app'; readonly app: string; readonly rest: string }
  /** `#/r/<realm>/<link>`, redirected to the new form once the realm's network is known. */
  | { readonly kind: 'legacy-realm'; readonly realm: LegacyRealm; readonly link: string }
  /** `#/<app>/<rest>`, redirected to `#/~efs/app/<app>/<rest>`. */
  | { readonly kind: 'legacy-app'; readonly app: string; readonly rest: string }
  /** Doesn't follow either family; shown to the person, never guessed at. */
  | { readonly kind: 'malformed'; readonly raw: string }
  /** Longer than MAX_ROUTE_CHARS: refused visibly, never truncated. */
  | { readonly kind: 'too-long'; readonly length: number };

/** The realm of an old `#/r/<realm>/` link: a network id, or `eip155:<chainId>/0x<ledger>`. */
export type LegacyRealm =
  | { readonly kind: 'alias'; readonly id: string }
  | { readonly kind: 'full'; readonly chainId: number; readonly ledger: string };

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

/**
 * First words a head-less link can't start with, because the old router read them as its own
 * forms: `r` (realm links) and every app id that existed before app routes moved under `~efs`.
 * Fixed: a new app id never joins it (new apps only ever had `#/~efs/app/` routes). Listed in
 * docs/design/links.md and pinned by route.test.ts.
 */
export const LEGACY_FIRST_WORDS: readonly string[] = ['files', 'r'];
const LEGACY_APP_IDS: ReadonlySet<string> = new Set(['files']);

/** The same route, field by field (a legacy realm's too). */
export function sameRoute(a: OsRoute, b: OsRoute): boolean {
  if (a.kind !== b.kind) return false;
  switch (a.kind) {
    case 'realm':
      return a.head === (b as typeof a).head && a.link === (b as typeof a).link;
    case 'app':
    case 'legacy-app':
      return a.app === (b as typeof a).app && a.rest === (b as typeof a).rest;
    case 'legacy-realm': {
      const o = b as typeof a;
      if (a.link !== o.link || a.realm.kind !== o.realm.kind) return false;
      return a.realm.kind === 'alias'
        ? a.realm.id === (o.realm as typeof a.realm).id
        : a.realm.chainId === (o.realm as typeof a.realm).chainId &&
            a.realm.ledger === (o.realm as typeof a.realm).ledger;
    }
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
  return legacy(link) ?? { kind: 'realm', head: undefined, link };
}

/** Whether a head names a chain: a short name or a chain number. */
export function isHead(head: string): boolean {
  return SHORT_NAME.test(head) || (CHAIN_NUMBER.test(head) && Number.isSafeInteger(Number(head)));
}

/** The old forms, matched only where the old router matched them. */
function legacy(link: string): OsRoute | undefined {
  const [first = '', ...rest] = link.split('/');
  if (LEGACY_APP_IDS.has(first)) return { kind: 'legacy-app', app: first, rest: rest.join('/') };
  if (first !== 'r') return undefined;
  // The realm grammar is the SDK's (splitRealm from the dependency-free @efs/sdk/links).
  const split = splitRealm(rest.join('/'));
  if (split.status === 'INVALID') return undefined;
  const realm: LegacyRealm =
    split.status === 'ALIAS'
      ? { kind: 'alias', id: split.alias }
      : { kind: 'full', chainId: split.realm.chainId, ledger: split.realm.ledger.toLowerCase() };
  return { kind: 'legacy-realm', realm, link: split.rest };
}

/** How an old realm reads in a message: the network id or the full form. */
export function legacyRealmText(realm: LegacyRealm): string {
  return realm.kind === 'alias'
    ? realm.id
    : formatRealm({ chainId: realm.chainId, ledger: realm.ledger as `0x${string}` });
}

/** Whether a head-less link would be read as an old form (its first word is shadowed). */
export function shadowed(link: string): boolean {
  const first = /^[^/?#]*/.exec(link)?.[0] ?? '';
  return LEGACY_FIRST_WORDS.includes(first);
}

/** The fragment for an app route. `rest` is passed through untouched; the app owns its encoding. */
export function formatRoute(app: string, rest = ''): string {
  return `#/${APP_PREFIX}${app}/${rest}`;
}

/**
 * The fragment for a realm link, as the address bar shows it: head-less on the reader's default
 * chain unless the link would then read as an old form. `link` comes from the SDK's link(); never
 * built by hand.
 */
export function formatRealmRoute(realm: RealmRef, link = ''): string {
  return realm.isDefault && !shadowed(link) ? `#/${link}` : `#${realm.head}/${link}`;
}

/** The fragment for a link someone else opens: always with the chain head. */
export function formatSharedRoute(realm: RealmRef, link = ''): string {
  return `#${realm.head}/${link}`;
}
