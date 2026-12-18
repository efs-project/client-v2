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
  after it and `?params`; the client keeps them in the link. It acts on `;<view>` only (the Data
  pane's View, below); every link opens in the File Browser.
- `~efs` is reserved: no name can take it, so an app route never collides with a link.

## Links at a shared path

Bare words are read with the SDK's shared-path grammar (`parseLink(…, { paths: true })`, its
default fold; PM 2026-12-09):

| Link | What it opens |
|---|---|
| `#/humanode/` | the shared path `humanode/` (a tag that is also a path): its named entries, its look, its sub-paths |
| `#/humanode/README.md` | the file named `README.md` at `humanode/`, case kept; the address bar keeps this link |
| `#/humanode/getting-started` | a name first: when nothing at `humanode/` is named that, the sub-path `humanode/getting-started/` |
| `#/notes` | the same at the realm's root: a name there first (a folder opens by its own link), else the path `notes/` |

- **A place is written with its trailing `/`**: the address bar, Copy link, the location bar's
  words, the tree, sub-path rows and every tag link the app writes (`placeLink`, the SDK's
  `link({ kind: 'place' })`). Both forms are read. Where a place is only labelled, not linked,
  it is its name alone: the tree's node for an opened path reads `humanode`, as a folder's reads
  `james`, never `/humanode/` (James, 2026-12-13).
- **A file listed at a path links by its readable name** (`fileLink`, in the Data pane and in
  the Wiki alike); a name the SDK can't write as a link falls back to
  the file's object link. Opened that way, the Preview shows the file
  with its object link inside (drafts and the save banner key on it) and the address bar keeps the
  readable link; Entries lists the path beside it.
- **A name looked up and not found** (or hidden there) opens the sub-path, by its link with the
  slash. So does a name under a path nobody has registered (the SDK answers `NO_RECORD`): when the
  listing's own read proves that path absent, nothing can be named there. When the sub-path is
  empty, Entries says why: "Nothing is named `<name>` at `<parent>`". A read that can't answer says
  so with Try again; it never falls through to the sub-path.
- **A suggested view isn't applied at a shared path yet** (PM ruling, 2026-12-09). For a name link
  (`#/@…/guide/Mine.txt`) the name lookup, the file, the listing, the look and every write use the
  reader's own place Lens, as for any path, and the page says so in place of "The sender's
  suggested view": "This link suggests a view. Suggested views aren't applied at shared paths yet:
  this is your view." The address keeps the `@` as given (a fall-through to the sub-path keeps it);
  no link the page writes carries it, and a folder found by name opens by its object link without
  it. A place link's tag lists still read in the suggested view, as before; its named entries
  don't, and the page says that too. Object links (`#/@…/~efs/o/…`) are unchanged. Copy link
  copies what the reader sees: at a name link, the link without the `@`; at a place link, the
  link as given (its tag lists read in it). A suggestion makes a link another link: `#/@…/guide/`
  is never the start page `#/guide/`.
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
- **"Nothing is named `<name>`"** lasts only for the redirect it explains: any other navigation,
  back to the same sub-path included, takes it away.
- **A start link that is a name** (`#/Guide`) makes the place it lands on (`guide/`, or a folder
  found by name) the start page, on its Wiki (else its Data pane).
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

## The Data View in the address (`;view`, 2026-12-12)

The Data pane shows a place through one View at a time (`apps/files/data-views.ts`): **Files**
(the default), **Governance** (polls), **Media** (images, audio and video) and **Tagged** (the
place's tag lists, offered only where it has them). The View is the link's `;<view>` slot, read
and written only through the SDK (`viewOf` and `withView` in `apps/files/target.ts`):

- **Files writes nothing.** `humanode/` is Files; `humanode/;governance`, `humanode/;media` and
  `humanode/;tagged` name the others. A file link keeps the View it was opened in
  (`humanode/featured.poll.json;governance`).
- **Choosing a View pushes a history entry**, so Back and Forward step through Views as through
  places. Moving to another place keeps the View unless the link names one.
- **A View changes nothing that is read.** The panes see the link without its `;view` (one
  comparison, `view-slot.ts`): switching View makes no chain read.
- **Any other `;view` opens Files**: the old pane names (`;overview`, `;wiki`, `;files`,
  `;preview`) and anything unknown. `;tagged` at a place with no tag lists opens Files too. The
  address keeps what was written; nothing is rewritten.
- **A View in the address is a link to Data** where the panes are tabs (a phone): it brings Data
  to the front, at the start link too, which with no View opens on its Wiki (issue 146:
  `#/humanode/;governance` opened on the front page). So does a View the person chooses in Data,
  Files included (`view-slot.ts` `inData`, `link-view.ts`).
- **The realm's root** (`#/`) has no `;view` slot: a View chosen there lasts until the next
  navigation and is never in the address.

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

**Where a suggestion isn't read as written, the location bar says so** (issue 123). Each line is
quiet, and its help says the limit is this app's, for one operation; where the suggestion applies
as written, nothing more is shown (`target.ts` `suggestionLimits`):
- **Everyone alone** (`@everyone/…`): nothing of it is applied, so files, entries and tag lists
  are read in the reader's own view. The page says so in place of "The sender's suggested view"
  ("This link suggests everyone's view. It isn't applied here yet: this is your view."), and the
  view control shows the reader's own view.
- **Accounts, then everyone, at a file link**: the file opens from the listed accounts alone, in
  their order ("This file is read from the sender's accounts only, not from everyone."). Its Tags
  still read everyone's after theirs.
- **A folder's or an address's entries** are listed in the reader's own view, whatever the
  suggestion: a listing never takes a link's Lens ("The entries listed here are in your view:
  suggested views aren't applied to them yet."). The file a link opens and tag lists still take it.

The pinned SDK reads everyone's files (`openFile`, `lookupEntry`, `resolvePath`) and lists a
folder's entries from everyone where the deployment names an everyone reader (`listFolder`,
`readers.topicEveryone`). The client doesn't take them from a link yet: a link never moves a reader
into strangers' data without their choice (`acceptSuggestedLens`), and no file or entry here is
labelled as chosen from everyone. Nothing about a suggestion is saved, and plans never take it.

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
