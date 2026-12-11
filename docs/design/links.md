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
  a folder's id, an address and the names below it, or bare words: a shared path or a name at one
  (below).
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

## Links at a shared path

Bare words are read with the SDK's shared-path grammar (`parseLink(…, { paths: true })`, its
default fold; PM 2026-12-09):

| Link | What it opens |
|---|---|
| `#/humanode/` | the shared path `humanode/` (a tag that is also a path): its named entries, its look, its sub-paths |
| `#/humanode/README.md` | the file named `README.md` at `humanode/`, case kept; the address bar keeps this link |
| `#/humanode/getting-started` | a name first: when nothing at `humanode/` is named that in the reader's view, the sub-path `humanode/getting-started/` is shown below it, and the address stays `#/humanode/getting-started` (PM 2026-12-11). Copy link there gives the place link with its slash once the listing has proved the place registered |
| `#/notes` | the same at the realm's root: a name there first (a folder opens by its own link), else the path `notes/` below it, the address kept |

- **A place is written with its trailing `/`**: the address bar, Copy link, the location bar's
  words, the tree, sub-path rows and every tag link the app writes (`placeLink`, the SDK's
  `link({ kind: 'place' })`). Both forms are read.
- **A file listed at a path links by its readable name** (`fileLink`, in Entries and on the
  Overview alike: its cards and its README); a name the SDK can't write as a link falls back to
  the file's object link. Opened that way, the Preview shows the file
  with its object link inside (drafts and the save banner key on it) and the address bar keeps the
  readable link; Entries lists the path beside it.
- **A name looked up and not found** (or hidden there) shows the sub-path below it, and **the
  address stays the name link as given**, `@` included (PM 2026-12-11, replacing the 2026-12-09
  redirect to the place link: an absence is never written into the address). A file or folder
  found by name is a thing found, and takes its link as above; "nothing has this name in your
  view" isn't one: it depends on who is looking and when. So the answer is keyed on the reader's
  Lens (its principals, as any name link's lookup is): a Connect, a wallet restore, a lens edit or
  a new save asks again, and a file named so then opens at the same address with no further
  press. Back, and the browser's own copy of the address, give the name link. The same holds for
  a name under a path nobody has registered (the SDK answers `NO_RECORD`): when the listing's own
  read proves that path absent, nothing can be named there. When the sub-path is empty, Entries
  says why: "Nothing in your view is named `<name>` at `<parent>`". A read that can't answer says so with Try
  again; it never falls through to the sub-path.
- **No name link is replaced by its sub-path's place link, even when that place is registered**
  (`#/humanode/getting-started`, where `getting-started/` is a real place). The lookup's answer
  can't prove it: the SDK's not-found answer (`resolvePath`'s `ABSENT_PROVEN`, "Segment `segment`
  (0-based) has no entry under this Lens") speaks of the name's segment only, never of the
  sub-path, and proving the place would take another read. The address bar keeps what was typed;
  the last crumb is the place's link with its slash; Copy link goes by what the page has proved
  (below).
- **A suggested view isn't applied at a shared path yet** (PM ruling, 2026-12-09). For a name link
  (`#/@…/guide/Mine.txt`) the name lookup, the file, the listing, the look and every write use the
  reader's own place Lens, as for any path, and the page says so in place of "The sender's
  suggested view": "This link suggests a view. Suggested views aren't applied at shared paths yet:
  this is your view." The address keeps the `@` as given, a name not found included; no link the
  page writes for a name found carries it, and a folder found by name opens by its object link
  without it. A place link's tag lists still read in the suggested view, as before (so do those of
  the sub-path shown below a name not found, which the page says as at that place); its named
  entries don't, and the page says that too. Object links (`#/@…/~efs/o/…`) are unchanged. Copy
  link copies what the reader sees: at a name link, the link without the `@`; at a place link, the
  link as given (its tag lists read in it). A suggestion makes a link another link: `#/@…/guide/`
  is never the start page `#/guide/`.
- **Copy link at a name not found** (PM 2026-12-11) gives what the page has proved, from the
  listing's own read of the sub-path below it (no read of its own, `copyLink` in `target.ts`):
  the sub-path's place link with its slash (as given, like any place link) only once that read
  proved it a registered place (`#/humanode/getting-started`); the name link as in the address
  (without a suggested view, as at any name link) while that read proves it absent (nobody
  registered it: `#/humanode/nobody.md`, or Tim May's `x.md` before he connects), hasn't answered
  yet, or can't answer. It is never decided from a read that hasn't answered. Once the name is
  found (a Connect), the name link, as at any file found by name. The last crumb is the sub-path's
  place link in every case: a step in the path, not the thing to pass on.
- **A file the app itself just saved at a path** opens by its readable link with the file it holds
  (its subject), never a fresh name lookup that may still lag the save. The tab keeps that until
  the lookup's answer is set (a run cut short leaves it for the next), or until the person goes to
  any other link.
- **A file open by its name that the person renames or moves** takes the address with it, in
  place (replace, not push, so Back goes where it went before the file was opened, never to the
  old name; PM 2026-12-11: after a rename the address kept the old name, and a reload opened an
  empty sub-path by it). It moves at the point the Preview's name follows: the listing's re-read
  once the save is committed shows the move (`listing.ts`, beside `relist`). Renamed in place, it
  becomes the same name link with the new name (`#/humanode/renamed.md`, an `@` kept as written);
  moved into a folder, the file's object link, as its row there links it (`followMove` in
  `target.ts`). It is the person's own save (this browser's save journal, any tab), never a rename
  by another account seen in a re-read: that changes the Preview's name and leaves the address. An
  object link never moves; neither does a folder's address, which is always its object link.
- **"Nothing in your view is named `<name>`"** lasts while the name link is open and nothing has that name:
  any other navigation, the same sub-path by its place link included, takes it away, and so does
  an answer in a new view that finds the name.
- **A start link that is a name** (`#/Guide`) makes the place it lands on (`guide/`, or a folder
  found by name) the start page, on its Overview.
- **Address links** (`#/0x…/…`) keep the home grammar: the names below an address, case kept. The
  SDK's home parse decides first (so `Notes (old)` and `Q&A`, names that aren't words, stay names).
  An address link the home grammar refuses (`0x…/%20Notes/a.txt`) gets its refusal: it is never
  read as an address's paths of words (the client has no reader for those yet), nor ever as a name
  at the top level. Names below an address open what they lead to by its own link; while they are
  looked up, or when they lead nowhere, the link opens on the Preview, which says why, and Entries
  lists no place under it (never the last one browsed): the loading line while the names are looked
  up, then, once the lookup has answered, that the link opens no folder (or couldn't be read yet),
  with Browse the shared folder.
- **Where a start link that is a name landed** is the start page only while that is still the
  operator's start link, and is forgotten with the realm (another network or deployment).
- **A name link and its place** count as one link (the start page, the location bar) only when the
  name as written is the place's last word: `humanode` is `humanode/`, `docs/Guide` is not
  `docs/guide/`.

## The address bar and copies

- **The address bar** leaves the head out on the reader's default network (`#/…`), gives a chain
  number as its short name, and puts the SDK's canonical form in place (replace, not push).
- **Copy link** (the Files location bar, `shell.md`, The path bar) always writes the head, so the link opens on the same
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

## Old links (retired)

The old forms (`#/r/<realm>/<link>` and `#/files/<rest>`) are no longer read (PM, 2026-12-09). No
old-form link exists outside the local alpha (Decisions, 2026-12-08), and a lasting shadow on the
words `r` and `files` would be a limit with no good reason: a shared path may start with any word.
So `#/r/…` and `#/files/…` are plain paths now, a valid path always wins, and links this app writes
never add a head for them. A link that doesn't parse says so in the view, as any bad link does.

## Not yet

- Readable links for folders under the root, and an address's paths of words, wait for the tag talk.
- **Suggested views at a shared path**: their own branch after the demo, its rules written first
  by the PM (rows, crumbs, writes, the look, tab memory).
- **A readable link is read in each reader's own Lens.** `#/guide/Intro.txt` names whatever that
  reader's Lens puts at `guide/Intro.txt`, so a row showing the sender's own file can give someone
  else a different file, or none. The remedy is "Copy permanent link" on a file (its object link:
  a name can be moved or shadowed, its object link can't); after the demo (PM, 2026-12-09).
- The tree keeps every path a link fell through to (`/readme.md/`, `/nothing-here.txt/`): it
  should keep registered paths and those the person wrote to; after the demo.
- A link names the chain, not the ledger: the head names only the chain, so a link follows
  whichever ledger the site sets up for that chain. On the tag-talk agenda (PM, 2026-12-08).
