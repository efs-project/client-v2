# Links

How the address bar names a place, and what a copied link carries. The grammar after the head is
the SDK's (`link()` and `parseLink()` from `@efs/sdk/links`); the client never builds or parses a
link by hand. The router is `apps/web/src/boot/route.ts`; the shell resolves the head and
redirects (`apps/web/src/shell/shell.ts`).

**Rulings:** James, 2026-12-08: "# is default chain. #sep is sepolia. … #1337 is whatever chainid
1337 is", aligned with v1's ADR-0060 (short names, chain number as the fallback) and ADR-0031
(`?lenses=`). The PM's plan B and ruling (a), same day (planning `Decisions.md`).

## The forms

| Fragment | What it is | Example |
|---|---|---|
| `#/<link>` | a link on the reader's default network | `#/~efs/o/0x…` |
| `#<short name>/<link>` | a link on the network with that short name | `#sep/~efs/o/0x…` |
| `#<chain number>/<link>` | a link on the network on that chain | `#11155111/~efs/o/0x…` |
| `#/~efs/app/<app>/<rest>` | an app's own UI state: bookmarkable, not a permanent link | `#/~efs/app/files/` |
| `#` alone, no fragment, or an in-page anchor (no `/`) | the default network's root | `#efs-main` |

- **`<link>`** is the SDK's: an object link `~efs/o/<id>`, a revision `~efs/v/<record>`, a path from
  a folder's id, an address and the names below it, or a topic (bare words, `cars/tesla`). Bare
  words stay topics until the "folders are tags" talk (C1).
- **The head** is a network's `shortName` in `efs.config.json` (lowercase, starting with a letter,
  as ethereum-lists/chains spells it: `sep`, `arb1`), else its chain number. Each network's head is
  unique in a config: a second network with the same head is refused with a settings issue, never
  silently shadowed. With no short name that issue says to add one (`needsShortName`: another
  network is on the same chain); with one, that it is already another's (`headTaken`). A chain number also reaches a network that has a short name, when it is the
  only network on that chain; two networks on one chain are reached only by their short names.
- **A head the site doesn't set up** shows "This link is for a network this site doesn't set up"
  with the head as written. It is never swapped for another network.
- **A Lens is written as an `@` segment** before the link (`@0xab…,0xcd…/~efs/o/…`; sdk-v2
  9788128). The older `?lenses=` (ADR-0031) and `?lens=` are still read; two forms at once are
  refused by the SDK (`two-lens-forms`). The SDK also reads `~<app>/` before a link, `;<view>`
  after it and `?params`; the client keeps them in the link but acts on none of them yet (every
  link opens in the File Browser).
- `~efs` is reserved: no name can take it, so an app route never collides with a link.

## The address bar and copies

- **The address bar** leaves the head out on the reader's default network (`#/…`), gives a chain
  number as its short name, and puts the SDK's canonical form in place (replace, not push).
- **Copy link** (the Files location bar) always writes the head, so the link opens on the same
  chain for anyone, whatever their default network. Drafts and the save banner key files by the
  same headed form, so changing the default network never loses an unsaved edit.
- Links the dev and seed tools print, and `--home` for `site:bake`/`serve:network`, carry the head
  too (`#sep/…`, `#31337/…`).

## The sender's suggested view

A link that carries a Lens (`@…/`, or the older `?lenses=`) is read with it, for that link only:
the SDK parses it as a `suggested` view, and the client accepts it for that link
(`acceptSuggestedLens`). That is the client's policy (PM, 2026-12-08); the SDK itself never
applies a suggestion. A suggested Lens is never the reader's explicit lens, and nothing that runs
(an app a link names with `~<app>/`) is ever loaded under a suggested Lens without the reader's
click. It is never stored
and never becomes the reader's view. Every view says so in the location bar: "The sender's
suggested view", with **Use my view**, the same link without the Lens (rebuilt by the SDK's
`link()`).

## Old links

The old forms are still read, and the shell replaces them with the new form:

| Old | New |
|---|---|
| `#/r/<network id>/<link>` | `#<head>/<link>`, or `#/<link>` on the default network |
| `#/r/eip155:<chain>/0x<ledger>/<link>` | the same, for the network with that chain and ledger |
| `#/files/<rest>` | `#/~efs/app/files/<rest>` |

- They are matched exactly as narrowly as the old router matched them: `#/r/` followed by a realm
  the SDK's `splitRealm` accepts, or `files` as a whole first segment. Anything the old router
  refused (`#/r/Sepolia/x`, `#/files?x`) is a topic now, not a guess at an old link.
- An old link to a network this site doesn't set up stays as it is and says so: never a dead link,
  never a silent change of chain.

### Shadowed first words

On the default network a head-less link whose first word is one of these is read as an old link,
so a topic with that first word is reached only with a head (`#sep/files/`):

| Word | Why |
|---|---|
| `files` | the File Browser's old app route |
| `r` | the old realm links |

The list is fixed (`LEGACY_FIRST_WORDS` in `boot/route.ts`, pinned by `route.test.ts`): a new app
id never joins it, because new apps only ever had `#/~efs/app/` routes. Links this app writes add
the head whenever a link would otherwise start with one of these words. No old-form link exists
outside the local alpha, so retiring both redirects is on the tag-talk agenda with C1.

## Not yet

- Readable folder paths in the address bar, and paths from the shared root, wait for the tag talk.
- "Copy permanent link" beside a readable path waits for readable paths: today every link the
  app opens is already the permanent object link.
- A link names the chain, not the ledger. The old full form (`#/r/eip155:<chain>:<ledger>/…`)
  named both; the new head names only the chain, so a link follows whichever ledger the site
  sets up for that chain. An old full link still opens only on its own ledger, and says so when
  the site sets up another. On the tag-talk agenda (PM, 2026-12-08).
