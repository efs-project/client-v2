# Tags, topics and homes in the File Browser: design note

**Status:** being built on sdk-v2 7fe5e95 (the tag release). Rewritten for James's yes to the tag model (2026-11-25) and the working spec that applies it.

**Built (stage 1, `apps/files/topic.ts`, `topic-model.ts`):**
- Tag links (`cars/tesla`) and address links (`0x…`) are routed: the Entries pane lists them in place of a folder, and the location bar names the tag's words (each opens its own tag) or the address.
- The list: Mine, Everyone (the default, D11) and Unfiltered, as one control, for the tab; for a tag, "Here and below" (the default) or "Only here".
  - Rows by who decided them (`decider`): the Lens's first ("tagged by …", "tagged by you"), then the public tier under its label, each with how many say it applies. Unfiltered shows "N of M say it applies".
  - A row filed below the tag says where ("filed at /cars/tesla/model_y", read once per topic with `topicPath`).
  - At an address, the address's own rows carry no label; every other row says whose.
  - Only `finished` ends a list ("Keep looking" otherwise); an empty page that isn't the end says "None found yet". UNKNOWN shows why, with Try again. A list longer than the cursor remembers says an item may repeat.
  - "About N tagged things": the tag's own count, plus the count strictly below it in a roll-up (the chain's `below` count leaves the place itself out), so a thing filed at both is counted twice; it's only ever "about".
  - A word the chain's grammar refuses (words go as typed until a fold is ruled) is named with its rule before any read. A one-word tag ending `.eth` says it is a tag, not an address.
- The media gate: a row opened from the public tier opens in Preview on its Type, size and author, with nothing fetched until "Show preview" (tab memory, per file).
- Names under an address (`0x…/photos/cat.jpg`) say they can't be read yet, with "Open the address"; they wait for homes as folders' parents in the SDK.
- **After a tag is saved from the Preview** (PM, 2026-11-26): the Preview says "Tagged /my_notes" (or "You said this isn't /my_notes"), with **Open the tag** (the tag's own list; for one word, the plain tag rather than its word's page) and **The word page for my_notes**, so nobody edits a URL to get there. The file's Tags section reads again once any tag save from this tab settles (`tag-edits.ts`: tag, not this, untag, a name, same as, under): open, it reads at once; closed, on its next opening. Before, it read once when opened, so a tag saved or taken back while the file stayed open didn't show until a reload. The MVP tour opens Tags first, tags the file, sees the new tag, then takes it back from the tag's list with the file beside it and sees it gone.
- **Typed words fold (PM D15, sdk-v2 e229ea3):** the SDK's interim fold (`foldWord`, `FOLD_RULE` "efs-sdk/fold/interim-ascii-1") is the default for its planners, topic reads and `parseLink`. An all-ASCII word is trimmed, a run of white space with any underscores touching it becomes one `_`, and A–Z become a–z; any other word stays as typed. The tag picker shows what a typed path becomes ("Saved as /notes"), never changing it silently, and Review stays on for a word that folds into a valid one. A typed path in the address bar opens the folded tag, and the bar shows the canonical link (`entry.ts` replaces it), so a copied link is canonical. A word the link grammar refuses names itself and why (sdk-v2 96b2a58 `word` and `detail`): "This link names a tag with a word the network doesn't accept: Straße (a capital letter or a space, in a word that isn't all plain letters)". The word is the segment as the link spelled it, so it can hold what broke the rule: it renders as Lit text in a `<bdi translate="no">`, with each hidden character (a control, a bidi override, an invisible character) shown as its own pill element, "U+202E", read as "hidden character U+202E", so no text, a literal "[U+202E]" included, can pass for one; the length is capped (`ui/visible-text.ts`). `detail` is the SDK's closed `WordDetail` (sdk-v2 f27c190), and `topic-model.ts` `badWordReason` maps every one of them (a `Record<WordDetail, MessageId>`, so a reason the SDK adds or renames fails to compile). Since sdk-v2 754f6d2 the link grammar runs the chain's own word rules, so a word the chain can't hold (a bidi override, a zero-width joiner, a no-break space…) is refused there ("a character a tag word can't hold"), never opened as a word page; every tag word the app displays still goes through `wordParts`/`pathParts` (defence in depth). A tag's label (its display name) goes through `labelParts`, lighter rules that keep a label's own spaces, ZWNJ/ZWJ, marks and flag sequences but show bidi and C0/C1 controls, other format characters and noncharacters, capped at the chain's 255 bytes, since a label arrives through the person's RPC. A message holding shown text goes through `tRich` (`ui/rich.ts`; a plain argument can't forge its placeholders); attributes and the page title use the bracket form, "[U+202E]". The pill's outline is quiet text's colour, 3:1 or more on every surface a pill sits on, in both themes and schemes (`a11y-writes.spec.ts`; the loud neutral border measured 2.3–3.0:1). The source holds no raw bidi controls: `tools/checks/bidi-controls.test.ts`, in `pnpm check`, refuses U+202A–202E, U+2066–2069, U+200E/F and U+061C in any tracked text file (write them as `\u` escapes; the pseudo-locale catalogs are generated that way).
- **The write guard (sdk-v2 e229ea3, checkStableWord):** until the tag text rule is chosen, a non-ASCII word that either candidate rule could change (École, Ｔesla, straße, οδος) can't be added: the picker says "This word can't be used until the tag text rule is chosen: École", with Review off. café, kırmızı, 日本語 and 🚗 are fine. Reads, links and taking a statement back still accept such a word, so anything written before can be found and cleaned up (no fixture can make one now, so that path has no e2e).
- **Whose curation applies (PM D16):** tag pages and word pages say whose names, synonyms and hidden tags apply, from the Lens the page actually reads with, in its order ("Names, synonyms and hidden tags from: you, Satoshi Nakamoto"; `who.ts` `curatorsOf`). "you" is the reader; a dev persona is named; anyone else is a short address. Unfiltered reads no Lens, so it says nothing there. On a local test chain the persona chooser marks whoever is in the deployment's default Lens (`defaultLensPrincipals`, never a position in the list): "This chain's default curator: everyone sees what they name, join or hide." Without this line, Satoshi's names showing for every persona while Hal's show only for Hal reads as a bug. "Add to my view" is not built.
- **Names** (sdk-v2 983d70b, `apps/files/names.ts`): a file in a tag's list or on a word page shows its name from the SDK's `fileNames` (its tagger's own entry, else its creator's, else the first Lens author's; the row's Lens decider is passed as the tagger). A row with no name keeps its short id and never says "no name", since a null name from an incomplete read isn't proven absent. A tag's title shows each segment's label from `topicName` in the reader's languages, with the words beside it when a label replaced one (the link holds the words). The location bar, children and word-page groups still show words.
  - Names are keyed by the row they were read for (file and tagger), so one tagger's name for a file never shows on another's row. A name on a public-tier row keeps the file's short id beside it: a name nobody you trust vouched for never stands alone.
  - A Lens the link brought (its `@`, or the older `?lens=`) never names a tag, on any page: no shown name is read in it, so the tag's page, its word's page and a file's Tags show the words (PM 2026-12-11: a link may choose which entries show, never the labels that present them). Before, the tag's page kept the words as its title and put the link's labels on the line below, so a link's author still chose what that line called the tag.
  - Under a Lens the link brought, a file's name in a tag's list or on a word page is not its tagger's (the link chose the taggers) nor read in the link's Lens: it is the creator's, else the first author's in the reader's own Lens (`fileNames` with no tagger; `topic.ts` `#readNames`, `word.ts`).
- **Tags on a file** (sdk-v2 97a257a, `apps/files/file-tags.ts`): the Preview's "Tags" section, closed by default and read only when opened, lists the places the file is tagged at as the view's Lens decides them (`lensTagsOf`, Everyone): the Lens's rows first, then the public tier, labelled; each opens its tag. Places someone you trust said it isn't in are left out and counted. Only `finished` ends the list.
- **Authors** show through the SDK's `displayOf` (`shell/principal-display.ts`, everywhere in the Files app and the view control): an address as its EIP-55 short form ("0xf39F…2266"); an address view's own address also counts as a contract principal (a Safe's home); anything else as its principal's short id.

**Built (stage 2, `apps/files/word.ts`, children in `topic.ts`):**
- **The word page:** a one-word link (`#/tesla`, `#sep/tesla`) opens it, grouped by place from the SDK's `wordPage`, never one mixed list. The plain one-word tag comes first ("/tesla (just the word)"), then the rest in the SDK's order. Lens-first ordering waits for a Lens count. Each group shows "about N" (exact plus below), its 3 most recently added items (the page's choice, not a read bound) and Open.
  - Open on the plain tag shows that tag's own list in place of the page (tab memory: both share one link), with "All places that use tesla" to go back. Open on any other place opens its tag.
  - Groups are read one after another, so a replay sees one order. A group that can't be read says so and is never added in.
  - "N places use it" only for a finished directory; "found so far" with Keep looking otherwise.
  - A word nobody has used is proven absent (sdk-v2 13a733d: the reader's own proof that no word page exists): "No tag uses the word tesla yet". A tag nobody registered has no "Tags under this one". A refused read still shows its code, never as "nothing uses it" or "couldn't be confirmed".
- **Tags under this one** (children), on a tag's list: newest first, from `topicChildren`, the first 8, then "Show all N" for a finished directory ("Show more" otherwise, then Keep looking). Each opens its own tag, with "about N". The junk rule and the Lens tiers wait for the SDK.
- **The location bar's first word** opens that word's page, as the link means.

**Built (stage 3, tagging: `apps/files/tag-picker.ts`, the `tag` request in `folder-requests.ts`, the tag review in `folder-save.ts`):**
- **Tag** on a file's Preview and on every folder row with a file or folder (anyone's: a tag is the tagger's own statement). It opens the folder dialog's tag picker, then the same review, send and banner path as every save.
- **The picker:** a path of words ("cars/tesla"), with the places that already use the last word typed (the SDK's word page, the first 8, each "about N tagged things, from everyone"; Lens counts wait for the SDK). A path no suggestion matches is said to be new ("Nobody has used /notes/todo yet") before anything is signed, and a word the grammar refuses is named, with Review off. Exact words only: no partial-word search.
- **"Applies" (number 0, planTag) or "Not this" (−1, planDeny)**, one choice in the picker. An optional size waits for its "More options".
- **The review** says what the tag does ("Tag note.txt /notes/todo" or "Say note.txt is not /notes/todo"), every tag it creates ("Creates 2 new tags: /notes, /notes/todo"), that it's public and permanent, and for "Not this" its reach ("It says nothing about /notes"). Prompts and the price come from the review, as for every save.
- **"Remove my tag"** on a row you decided, in a tag's or an address's list: planUntag at the tag it was filed under (the thing's kind read first with openObject). Its review says "Your tag goes … Other people's tags stay"; the list reads again once the save completes.
- A tag holds no folder name, so a tag save is held only by unsettled saves the SDK records without an effect (fail-closed), never by a name.
- **Names:** a file tagged from its Preview is named by its short id until the SDK names files in lists (`topicName` and a file's name in a topic are coming); room is left for them in the review and the rows.

**Built (stage 4a, addresses as places, reads; sdk-v2 13a733d homes):**
- **An address (`#<head>/0x…`) lists its own entries in the Entries pane, like a folder** (`listFolder` with the home as the parent), in openHome's Lens: you, then the address's owner (as of the read), then the default. Every row that isn't the owner's says whose, "yours" included, so your own `pet.txt` there shows first and labelled. With nothing of its own: "Nothing is placed at this address yet, in your view."
- **What's tagged at the address** lists below its entries ("Things tagged at 0x…"), as before.
- **The trail can start at an address** (`nav.base`): a folder opened below it keeps the address as the location bar's first crumb ("0x12…ab › docs"). The realm's root, a tree pick, or a folder opened by its own link start a trail of their own.
- **Names under an address** (`0x…/docs/note.txt`) are looked up with openPath, then opened by the entry's own link (the URL replaced), as path links are; a path that leads nowhere stays and says which name, and why.
- Folders below an address are ordinary folders. Tag works everywhere.

**Built (stage 4b, writes at an address):**
- **An address takes the same writes as a folder** once its chain key is read: New folder, New text file and Upload, and Rename, Move, Remove and Show removed on your own entries there. The key is the SDK's `homeId` (the address as a padded word), loaded lazily (`@efs/sdk/tags` stays out of the startup set), so the save holds and the listing's re-reads name a home the way the SDK's effects do. Until it's read, the address is read-only and its places are held fail-closed.
- **Creating at someone else's address says who sees it, in the review, before anything is signed** (§4, `attach-notice.ts`), in the folder dialog and the editor's review alike: "Your entry appears at 0x12…ab for you, for anyone whose view includes you, and for everyone with public on. Where 0x12…ab has its own entry with this name, people viewing the address see theirs first, unless it's you." It's said whenever the address's owner isn't the account that planned, including when no read has seen the owner (never assumed away), and never at your own address.
- **"Block this name here"** on someone else's entry, offered only to the place's owner (the address, or a folder's creator), by the account that is connected: `planHideEntries`. The review names the entry and its author ("Block spam.txt by 0x12…ab here: it stops showing for you, and for anyone whose view puts you before 0x12…ab"), what shows afterwards, and that it's a block, not a deletion ("anyone who puts the author before you still sees the entry"). Once Saved the listing says "You blocked spam.txt here" with **Unblock** (`planUnhideEntries`); later, Show removed lists the block with Unblock. ALREADY_HIDDEN has its own words. It's offered on any row, "other" and invalid included: a block masks the name's place without reading what the entry points at (the SDK plans it from the Lens's heads there), and junk is what an owner most wants gone. The word "hide" is never used (A7).
- **A file opened from a tag (or any file link) whose versions are all by people outside the view's Lens** is read in its own place, as a folder is: you, then its creator, then that Lens. It never reads "Confirmed not present" for that alone. A link carrying its own Lens is read in that Lens only.

**Built ("Name this tag"):**
- **On a tag's page, a connected person can name the tag in their language** (planLabel), or take their name back. The button shows once their own name there has been read (labelOf in a Lens of just them, in the reader's first language), with "You call it … in English." when they have one.
- **The dialog** asks for "Your name for /photos/sunsets in English", checked as typed with the chain's text grammar (checkText: 1–255 bytes, no control or invisible characters), and says the name shows in place of the tag's last word for people whose view includes you, while the words and the link stay. Review is off while the name is unchanged; "Remove my name" is offered when there is one.
- **The review says names are public and permanent** ("anyone can see that you named this tag, and every change is kept"), then one approval. Refusals have their own words: UNCHANGED ("You already call this tag that in this language") and NOT_STATED.
- **After the save completes,** the page reads again and the title shows the name (topicName), with the words below it. A save is held by its (tag, language), the `tags.label` effect's key.

**Built (synonyms, "Same as…" and "Under…"):**
- **A tag's page shows what the view says is the same as it** (topicSynonyms, in the view's Lens): "Also called" (places joined to this one) and "Same word elsewhere" (the words joined to each of its words, at the word level). Each is a link to its own page, never merged into this one's items: a merged read isn't built in the SDK. Each says who said it ("said by you", "said by 0x12…ab") and "through another tag" when more than one hop away.
- **Honest about limits:** when the walk stopped at a bound (`limited`) or the index doesn't vouch for every list (not `complete`), it says "There may be more: the search stops after a few steps", and an empty result then says "No other names found so far". UNKNOWN says it can't be read, never "none". An unregistered tag shows nothing.
- **"Same as…" and "Under…"** (connected): the other tag is picked with the tag picker, without a stance; a tag can't be joined to itself. The review says what it states and that "Saying two tags are the same (or one is under another) is public and permanent: others decide whether to follow you". "Remove mine" plans taking yours back (NOT_STATED: "You haven't said that").
- **"This tag is under" and "Said to be under this tag"** (topicBroader, one hop each way, no closure; the same limits and words as synonyms): each a link of its own, with who said it.
- **"Remove" on your own statement** (a "same as" one hop away, or an "under"/"over"): planned exactly as it was said, from the read's `said` (its two sides, by words via topicPath), so the release names the statement's own direction. A join two hops away is about another tag and offers nothing; neither does a row whose sides' words couldn't be read.
- Saves hold by the tags.same / tags.broader effect's key (topic, other).

**Built (kind filter on a tag and its word page, sdk-v2 141729a):**
- **"Kind"**, the same control as a folder's filter: All, Files, Folders, Addresses, Other. The SDK filters (`kinds`; the chain lists every kind), so a short page may read on, and the filter is part of the listing's cursor.
  - **Files** = files and their versions (`file`, `revision`; the exact tier, so a created subject counts only when its creator's HEAD names a Files revision). A tag on one version is a tag on the file; its row says "this version".
  - **Addresses** stand on their own: tagging an address ("this address is a phishing site") and attaching to one are first-class.
  - **Other** = another app's things and tags (`other`, `topic`, exact).
- **What it left out is said** as a folder's filter says it: "N other entries hidden by the filter" (`counts.filtered`, over every page read). A finished list the filter emptied never reads "Nothing is tagged here".
- **The word page** applies the same filter to each place's items.

**Built ("Include tags that mean the same", topicItemsMerged, sdk-v2 2fec7e2):**
- **A switch on a tag's page, off by default:** the tag's own list stays the default view. On, the list merges the tags the view's Lens says are the same (its "same as" joins, and word swaps of the path by a word's synonyms), newest first, one row per thing.
- **Each row from another tag says which:** "same as /autos/tesla", or for a word swap "same word: tsla" (the words of each list from topicPath). Rows from the tag itself say nothing extra.
- **A "not this" at the page asked for wins:** a thing someone in the Lens (up to the deciding author) says isn't here stays out, even where a related tag lists it; the SDK enforces it.
- **Honest about limits:** lists that couldn't be read are always said ("2 related tags couldn't be read, so their items aren't shown"); a bound that cut the set is "There may be more related tags". The kind filter applies to the merged list too, and "Keep looking" reads on with the merge's own cursor.
- **Not in Unfiltered** (no Lens, so no synonyms): the switch is off there, saying "Unfiltered shows this tag's own list only"; never at an address.

**Build order:**
- The tag views are built once the SDK's tag reads land on the contracts release, with no stand-in before then.
- The file operations come first (`file-operations.md`).

**Sources:**
- planning `Designs/efsv2/owner-rulings.md`, 2026-11-25:
  - T-1 to T-5;
  - view-all;
  - homes follow the lens;
  - "the shared tag" (planning `6c23a51`);
  - depth;
  - newest first.
- planning `Reviews/2026-11-25-tag-model-spec.md` (the spec): §9 is this note's work order, and §7 its pitfalls. Section numbers below (§3.2, §7.5, …) are the spec's.
- planning `Designs/clientv2/file-browser-requirements.md`: L1 to L8, A7, B4.

**Background only:**
- the decision sheet;
- rounds 2 and 3 of the tag discussion;
- the prior-art corpus.

**Design questions** go to the tag PM session, copying the integration owner.

## The model, as the client sees it

**Ruled by James:**
- **A topic is a path of words** (`/cars/tesla`). `/cars/tesla` and `/people/tesla` are different topics: *"The path on tags in my mind was originally for disambiguation."*
- **A word is shared across paths.** The topic `/tesla` is the word's page: every place the word is used, **grouped by place and never merged**.
- **A tag is one author's statement:** "this thing is in this topic, with this number".
  - At 0 or above it applies, and below 0 it means "not this".
  - No statement means the author said nothing.
- **A tag is listed under its topic, under every parent topic** (roll-up), **and under each of its words** (the word pages).
- **An address is a place like any other.** Anyone can attach to it, and viewing it inserts the address into the lens after the reader.
- **A folder is a Files Type** under an address or another folder. It can be tagged like anything else.
- **Tag is system, folder is app (T-1).** A topic shows things of every Type, with a filter.
- **Public lists are newest first:** *"Newest first is the only way that makes sense otherwise data views are static and nearly useless."*
  - **"Newest" means most recently first stated, not most recently changed** (tag PM session, planning `965b5eb`). Changing a number, or removing and re-adding a tag, doesn't move a thing up.
  - So the interface labels the order **"recently added"**, never "newest" or "recent activity".
- **No small depth limit.** Topic paths go to at least 64 words, and folder paths have no limit.

**Still open, for James, so this note doesn't assume them:**
- the fold refinement (NFKC_Casefold, or NFC plus lowercase);
- what a newcomer's default lens contains;
- whether a file's name is its own mechanism or the last word of a path;
- settings that inherit down a path.

**How word pages are served:** from the directory of places that use a word. There are no per-word item lists (planning `965b5eb`). Each group's items come from that place's own list.

**The client never derives a topic id,** folds a word, or builds or parses a link (AGENTS.md rule 4). The SDK does all of that, from vectors shared with the contracts.

## Links

The spec's §5, as the client routes it. Every link goes through the SDK's `parseLink`, which says what kind of target it is.

| Form | Opens |
|---|---|
| `#<head>/<word>/<word>/…` | a topic: the path view |
| `#<head>/<word>` | that word's page: the word view |
| `#<head>/0x<40 hex>/<name>/…` | an address, then folder and file names (which keep their case) |
| `#<head>/~efs/…` | a permanent object or revision link (as built) |

- **Canonical form.** A typed link is replaced by the SDK's canonical one, so `/Cars/Tesla` becomes `/cars/tesla`. Trailing slashes are ignored, and empty segments are refused, by the SDK.
- **Object links stay the default for sharing.**
  - Folder path links are shareable once addresses exist, labelled as lookups a rename can break.
  - No link addresses a named file through a topic (still open), so files in a topic open by their permanent link.
- **No depth limit in the client.** The router's 8,192-character limit is the only cap, and a longer route is refused visibly, never cut.
  - Long paths and breadcrumbs collapse visually: the first word and the last two stay visible, and the middle folds into a "…" menu listing every word.
- **`?lens=` works as on object links:** a shared topic link can carry the sharer's lens.

## Words used in the interface

- **"Tag" in copy, "topic" only internally** (PM). For example, "Everything tagged /cars/tesla".
- **"Remove my tag" and "Not this" are different acts** with different words. The first returns to saying nothing; the second records a negative number.
- **"Remove", never "hide"** (requirement A7).
- **A path segment's display name** (§3.5) is:
  1. a path-level label from the lens;
  2. else the word-level label in the reader's language;
  3. else the word itself.

  The word is always one click away, because it's what the link holds.

## Whose tags: three views, and the default for topics

**One lens, ending in public** (§1.9). From first to last:
1. **you,** the connected account;
2. **the place's owner,** inserted (an address, or a folder's creator; a topic has none);
3. **the people the lens names** (the link's `?lens=`, else the deployment's default lens);
4. **public.**

For each (topic, thing), the first of these with a stance decides (§3.1). An UNKNOWN read never counts as "said nothing".

**The three views are one control,** not two switches:

| View | Copy *(proposed)* | Shows |
|---|---|---|
| Mine | People I trust | the lens without public |
| Everyone | Everyone | the lens, then public; hidden: what lens authors marked "not this" |
| Raw | Unfiltered | everything, with "not this" marks shown greyed, with who made them |

**The public tier is labelled clearly** (pitfall §7.7: a recently-added public order rewards whoever posted last).
- Lens results come first, in their own section.
- Public results follow under "From everyone else · not checked by anyone you trust · recently added".
- Rows reached only through public open the Preview behind the media gate (below).

**Default for topics: Everyone** (PM working default D11, reversible; recommended here).
- **View-all is a ruled requirement,** and James called it *"important for censorship resistance and UX"*.
- **Newcomers have no curators yet** (§7.10). Who's in a newcomer's lens is still open, so Mine would be empty or nearly so. A page saying "nothing here" over thousands of tags is the missing-answer-as-none bug at product scale.
- **Everyone is also the cheaper read.** It's one all-authors list per topic. Mine with roll-up is the expensive view (§7.1).
- **Its risks are spam and the latest poster coming first.** They're answered by:
  - the lens tier on top;
  - the labelled public tier;
  - the media gate;
  - junk children hidden by default;
  - two counts in suggestions.
- **Revisit once a newcomer's default lens exists.** Then Mine may be the better default.
- **Not adaptive.** Mine-when-the-lens-has-something, else Everyone, is rejected: the same link would change for the same person as their lens grew, with no visible cause.

**Until the view-all lists exist** (the contracts release), Everyone and Unfiltered are shown disabled: "Everyone's tags aren't readable on this network yet." So the first build shows Mine whatever the default is.

**The choice is remembered** in the settings record. On a shared IPFS path gateway it lasts for the tab.

**Denials** (§3.2):
- **Only lens authors can hide things.** A stranger's "not this" never hides anything from anyone else. In Everyone it shows only as a count ("1 says not this").
- **A denial is about one place.** "Not this" at `/cars/tesla` hides the thing there and at the place it was filed. It doesn't travel down to children, and says nothing about `/cars`.
- **In Everyone and Unfiltered, a row exists because a statement exists** (tag PM session's pitfall review, planning `e09ae60`).
  - A row never needs a positive tag before it shows. Otherwise a few pre-emptive "not this" statements would hide a thing from public views.
  - The row shows the stances found: "3 say it applies, 1 says not".
  - **When not every author was read** (a PARTIAL page, or a bounded merge), it says so ("from the first 200 tags"), never implying a full count.
  - Only a lens author's "not this" hides the row in Everyone, as above.

**Where the owner goes** (our reading of the ruling, agreed with the PM; James can correct it in one line):
- James: *"automatically add vitalik to our lens list automatically in the middle because we should see that address' data unless we overrode it."*
- Only the reader overrides it, so the owner goes right after "you".
- The reader can take the owner out for a view: "Don't put 0x12…ab first".

**"You" first when a wallet is connected** (PM: yes; it's James's example). It holds with three conditions, recorded in `writes.md`:
1. an unsaved edit keeps its base;
2. a reorder is never silent;
3. the order changes only on an identity change or a lens change the person makes.

**Media gate** (PM: yes):
- Lists load no file bytes; there are no thumbnails in the first build.
- An item reached only through public opens on its Type, size and author, with "Show preview". "Show previews on this page" lifts the gate for the page.

## Every row says whose it is

**Every row that isn't the place owner's says whose it is** (§4). Without that, a reader's own `pet.jpg` at someone else's address looks like the owner's.
- **At an address or in a folder:**
  - the owner's rows carry no label;
  - every other row does, the reader's own included ("yours", "alice.eth's", "0x9f…01's");
  - with public on, the label also says the row is from public.
- **In a topic view** there's no owner, so every row says who tagged it.
- **The L1 rule** ("no lens chrome until it changes an answer") yields to this. At a place, authorship always changes the answer.

## Text direction: every label on its own

**Every label from the chain is rendered isolated for text direction** (tag spec, planning `ba33d7f`): a topic's display name, any chain text shown inline, and names and authors shown next to each other. Each sits in its own element with `dir="auto"` (or `<bdi>`), so it never reorders the text around it.
- **Labels refuse direction-control characters** (the SDK's name rules), but a right-to-left label beside other text can still pull its neighbours into its direction without isolation.
- **Inside messages,** MF2 already wraps each argument in bidi isolates, which a lone PDI escapes (see "Safe text" below). The rule covers labels rendered outside a message: list rows, breadcrumbs, chips and the word view's headings.
- **Built so far** for names in the Files app: entry names in the listing, the removed list and the Move picker, and breadcrumb names, each `translate="no" dir="auto"`.

## Safe text: data is shown, never applied (PM 2026-12-13)

Isolation alone isn't enough. A lone PDI (U+2069) closes the isolate around it, whether that isolate is a `dir="auto"` element or the one MF2 puts around a message argument, and an RLO after it then overrides everything after it in the same paragraph. So every piece of chain or typed data the app draws goes through one of two rules (`ui/visible-text.ts`) and is drawn with `visible()`, which turns each character the rule refuses into a pill:
- **Names** (file and folder names, labels, authors, network names, media types): `labelParts`. Every bidi control and C0/C1 control is a pill.
- **Free text** (comments, poll questions and choice labels): `freeParts`. LRM, RLM and ALM are kept. Isolates and embeddings are kept only when they pair up within their paragraph (the UBA's BD9 pairing, nesting capped at 64). Overrides and every unpaired opener or closer are pills.
- **Sentences:** a message with data inside goes through `tRich` with the parts as its arguments, never `t()` with the plain string. Where the message ends in plain text (an `aria-label`, a `title`, a live-region announcement, the tab title), the data is in its bracket form instead (`labelText`, `freeText`, `plainVisible`), so "U+202E" reads "[U+202E]".
- **Copying:** a pill copies as its bracket form too. Each pill holds "[" and "]" in font-size 0 spans around its code name, so a selection of `x`, a PDI, an RLO and `y` copies as "x[U+2069][U+202E]y". Measured with `getSelection().toString()`: the same in Chromium, Firefox and WebKit. Selecting a whole block also adds that block's own line breaks: none in Chromium, one after in WebKit, two before and one after in Firefox. No copy handler puts the real code points back. The boxes and inputs that hold the stored text (the comment box, the poll form's fields) are left alone, so what is saved is what was typed.
- **Left alone:** a locator or hash in its own `<code dir="ltr">` block. It is a single token in its own block, with no app words after it in the same paragraph to reorder. The person's Markdown, rendered as its own blocks by `markdown.ts`, is also left alone.
- **Measured** (`tests/e2e/safe-text.spec.ts`, by each character's drawn position, before the fix on main, in Chromium, Firefox and WebKit alike). Data in its own block (a comment's quote, a poll question's line) did not disturb the next line. Data inside a sentence did: the app's words after it were drawn reversed in all three engines. The two sentences measured were a poll choice's "(the file …)" in its review, and "Nothing is named … at the top level, so this is the path of that name." in the listing, outside any review. A first save at a shared path also writes folder marks; the review says how many and where through the same helpers ("Also writes 2 folder marks, …: /notes, /notes/todo. Marks are not tags.", `placement-review.ts`, asserted in `tags.spec.ts`). With the rules, every line reads in order and the reviews pass axe.
- **How the sites were found, and what keeps them:** every `t(id, {…})` call with a non-numeric argument (about 200) was listed and read. The lint can't see a plain argument, so this has to be done by reading. `tools/checks/safe-text.test.ts`, in `pnpm check`, refuses any expression drawn into a `dir="auto"` (or `dir=${…}`) element that doesn't start with `visible(` or `tRich(`. An exception carries a `safe-text:` comment on its line giving its reason (for example, already shown parts, or the person's Markdown).

## The path view (a topic)

It opens in the File Browser's panes, which are keyed on "entries of X":
- the Overview: the tag's display name, its counts, and later its definition;
- the Entries: the list;
- the Preview: the selected thing.

```text
Everything tagged /cars/tesla              View: [ Everyone ▾ ]  Type: [ All ▾ ]
About 4,210 tags · 12 your lens            Scope: (•) Here and below  ( ) Only here
───────────────────────────────────────────────────────────────────────────────
Tags under this one
▸ /cars/tesla/model_y      ★ listed first by alice.eth    310 tags
▸ /cars/tesla/roadster                                     42 tags
  Show all 12
From you and the people you trust
  cat.jpg                  Image · tagged by alice.eth
  notes.txt                Text  · tagged by you · filed at /cars/tesla/model_y
From everyone else · not checked by anyone you trust · recently added
  cat.jpg                  Image · tagged by 0x44…7c
  e4                       Chess move · tagged by 0x9f…01
                           [ Show more ]
```

**Scope: here and below, or only here** (§2.3, roll-up).
- "Here and below" is the default, because it's what browsing a topic means.
- In it, each row filed deeper says where ("filed at /cars/tesla/model_y").
- "Only here" lists exactly this topic.

**Rows:**
- **For now a row is one tag, and it names who tagged it** (PM). An item tagged by three people, or filed under two children, can appear more than once.
  - One row per item is the SDK's job (§3.3: duplicates removed by thing, across pages). It comes when the SDK's reads do it, never by the client walking pages.
- **Things of any Type get a row.** A Type the File Browser can't show gets its name if one is known, else its short id. Opening it shows details, never a guess at the contents.
- **Opening a row:** a file opens in the Preview by its permanent link; a folder opens its listing; a sub-entry opens its own path view.
- **The display name of a thing** comes from the SDK in §3.7's order:
  1. the name its tagger gave it in their own home or folders;
  2. else the name its creator gave it;
  3. else the first name from the lens;
  4. else its media type and a short id.

  The client never invents one.

**Tags under this one: junk hidden by default** (§3.6, §7.11, as refined by the tag PM session, planning `aef00e6`).
- **Three tiers, up to 8 rows in all by default** (the row count is the client's):
  1. **Listed by the lens:** children someone in the lens listed with a number of 0 or more, ranked by the number and marked with who listed them.
  2. **Used by the lens:** children someone in the lens has filed something under, ranked by the lens's count. Friends using `/cars/tesla` is an endorsement even if nobody listed it.
  3. **The rest,** by global count.
- **Eligibility for the default rows is the SDK's default,** so every client agrees: a child needs tags from at least 2 different authors. One spammer tagging twice doesn't pass.
- **A child the lens marked "not this" is hidden.** It appears greyed only in Unfiltered.
- **Everything else is behind "Show all N".**
- **A big directory can't be ranked in one read.**
  - The SDK's children read scans a bounded number of entries and reports PARTIAL.
  - The heading then says "Top of the first 500 tags under this one", with "Keep looking". It never implies everything was ranked.
- **Curating is tagging.** A child row's menu offers "List first under /cars/tesla" (a tag of the child into its parent, with a number) and "Don't list under /cars/tesla" (a negative number). Both are ordinary tags, reviewed and signed like any other.

**The Type filter:**
- The SDK filters on each row's header Type id.
- A PARTIAL or fully filtered page says "No images in the first 200 tags. [Keep looking]", never "No images".

**Counts are "about"** (§2.3).
- A list's length counts every statement ever made, including removed and negative ones, so the copy says "About 4,210 tags", never "4,210 items".
- Beside it is the lens's count ("12 your lens"), where the SDK gives it cheaply. Global counts can be inflated at about one tag's gas each (§7.6).

**Honesty rules:**
- an UNKNOWN read shows why, with Try again, never an empty list;
- a page cut short says so and offers more;
- nothing is listed before the pin is VERIFIED.

## The word view (`/tesla`)

It's for "what does anyone mean by `tesla`?". **It's grouped by place, never one mixed list** (§3.4).

```text
Everything tagged with the word "tesla"    View: [ Everyone ▾ ]  Type: [ All ▾ ]
4 places
───────────────────────────────────────────────────────────────────────────────
/tesla (just the word)     about 9 tags                             [ Open ]
/cars/tesla                about 4,210 tags · 12 your lens          [ Open ]
  cat.jpg            Image · tagged by alice.eth
  model-y.pdf        File  · tagged by 0x12…ab
/companies/tesla           about 48 tags                            [ Open ]
  q3-report.pdf      File  · tagged by bob.eth
/people/nikola_tesla       about 4 tags                             [ Open ]
Also: "テスラ" is the same as "tesla" (said by carol.eth) · [ Include ]
```

**Groups:**
- **A group is a place whose own last word is the word** (§3.4, confirmed by the tag PM session). It shows that place's roll-up, with its counts, its few most recently added items, and Open.
  - So `/cars/tesla/model_y` sits in the `/cars/tesla` group, not in a group of its own.
  - **A place below another group isn't a second group.** `/tesla/cars/tesla` is already inside plain `/tesla`.
  - The groups are exactly the contracts' "topics that use a word" directory.
- **Order:**
  1. **the plain one-word topic first,** "/tesla (just the word)", because it's the page's own place;
  2. **then places the lens has used,** by the lens's count;
  3. **then the rest by global count,** largest first.

  So a spammer's count can't jump the lens's places (§7.6), and both counts are shown. Within a group, the lens tier comes first, then public, most recently added first.
- **There's no "all in one list" option.** A bare word mixes the company, the inventor and the unit, and the place is what tells them apart.

**Synonyms, translations and "moved to"** (§3.5):
- They're optional lens statements, at two levels:
  - word level (`car` = `cars`, `汽车` = `cars`);
  - path level (`/cars/tesla` = `/companies/tesla_motors`).
- **Each one is shown as one line with who said it,** plus Include, which adds its places as more groups, marked with where they came from.
- **Include is never automatic.** The SDK bounds it at 4 hops and 16 lists per view, and says when the bound stopped it.
- **"Moved to"** reads "/cars/tesla says it moved to /vehicles/tesla (said by alice.eth) · [ Go there ]". The old place keeps its items.

**Counts and honesty** are the path view's rules. A group whose read is UNKNOWN or PARTIAL says so, and isn't added into a total as if known.

## Addresses are places

An address opens the ordinary place view (the folder listing in `file-operations.md`), with the address inserted after "you".

**A topic and an address must look different.**
- `vitalik.eth` can be an ordinary topic word, and only a first segment of `0x` plus 40 hex digits is ever an address. The contracts refuse address-shaped and `~`-leading words at every level of a path, so `/people/0x…` can't exist (tag PM session).
- **Address views** show an address mark, the word "Address" and the full checksummed address, with the ENS name, when shown, only as a secondary label.
- **Topic views** show the tag mark and the word "Tag".
- **A topic whose word looks like an ENS name** (ends in `.eth`) adds one line: "This is the tag vitalik.eth, not an address." The client does no lookup; ENS is held behind the PM's privacy question.
- The two marks are new icons for `APP_ICONS` when this is built.

```text
0x12…ab  vitalik.eth                       View: [ Everyone ▾ ]  Type: [ All ▾ ]
───────────────────────────────────────────────────────────────────────────────
  pet.jpg        Image · yours                  also: 0x12…ab's, 3 others
  talk.pdf       File
  ▾ dog.png      2 versions from everyone, recently added
      dog.png    Image · 0x44…7c's, from everyone · 20 Nov
      dog.png    Image · 0x9f…01's, from everyone · 2 Oct
```

- **Each name shows its first answer in lens order:** yours, else the address's, else others'. That's James's `pet.jpg` example.
  - "also: …" marks the other versions (requirement L2: a marker, never a merge).
- **Only the address's own rows are unlabelled.** "talk.pdf" above is 0x12…ab's.
- **Several versions from public** of one name are shown as a list, most recently first stated at the top, labelled "recently added".
- **The address is what's shown and what's checked.** ENS is display only, held behind the PM's ENS privacy question.
- **An address with nothing of its own** says "0x12…ab hasn't put anything here", besides whatever the lens finds.
- **Attaching to someone else's address** says first: "Your entry appears at 0x12…ab for you, for anyone whose lens names you, and for everyone with public on. Where 0x12…ab has its own entry with this name, people viewing the address see theirs first, unless it's you."
- **An address can be tagged** (§2.2), for example "this address is a phishing site", even one that has never transacted. The address view has "Tag this address".

## Tagging

**Where it starts:**
- **Tag** on a file's Preview, on an entry's menu, and on an address view;
- for several entries at once, multi-select in the folder operations.

**The dialog:**

```text
Tag "cat.jpg"
 [ tesla|                                                 ]
   Places that use "tesla":
   /cars/tesla             about 4,210 everyone · 12 your lens
   /companies/tesla        about 48 everyone
   /people/nikola_tesla    about 4 everyone
   /tesla                  about 9 everyone
   Use a new place: /tesla/…   (type a path)
 Chosen:  (/cars/tesla ×)  (/nsfw  Not this ×)
 ▸ More options: a number for each tag · tag only this version
                                                  [ Cancel ]  [ Review ]
```

**Suggestions are the main defence against fragmentation** (§7.5).
- **Typing a word lists the existing places that use it,** each with two counts:
  - across everyone, because a shared vocabulary forms only when people see everyone's choices (Centola and Baronchelli);
  - from the reader's lens, because global counts can be gamed (§7.6).
- **Places the lens has used come first,** then the rest by the global count.
- **Typing a path** narrows the suggestions to places under it.
- **Only exact words come from the chain.** Type-ahead on partial words covers topics seen in this tab only, until a local cache or an index service is decided (see the search box).
- **A new place is shown as new** ("nobody has used /cars/teslaa yet"), so a typo is visible before it becomes permanent (§7.8: a typo is forever, and "moved to" is the only repair).
- **Mixed-script look-alikes** get a warning, from the SDK's fold result.

**The number** (§2.2):
- **The default is 0, "applies".** A chip's "Not this" sets −1.
- **An optional size goes under "More options":** a whole number within the width the SDK reports (8 bits at least). The File Browser reads only the sign; apps define the size.
- **Display follows the sign.** Details list each person's number.
- **The File Browser never sorts by the number,** except a child topic's listing rank (above).

**What a tag points at** (§2.2, §7.9):
- **By default, the file,** so the tag outlives edits.
- **"Tag only this version"** points at the revision. It's meant for claims about content, such as safety tags, that an edit could change.

**The review:**
- **New topics.** A first use of a path registers each missing topic and word page in the same publication, with no extra prompt. The review says how many it creates ("Creates 2 new tags: /cars/teslaa, /teslaa").
- **Parts.** A first use of a deep new path may need more than one part (§7.2). The review says how many approvals, as edits do.
- **The price** is in plain figures (T-3).
- **It says the tags are public:** "Tags are public and permanent: anyone can see that you tagged cat.jpg /cars/tesla." (§7.13). Private tags would stay on this device, and aren't in this version.
- **"Not this"** says its reach: "Hides cat.jpg at /cars/tesla for you and for anyone whose lens puts you first. It says nothing about /cars."

## The search box

- **It sits in the File Browser's location bar,** and accepts a path, a word or a link.
- **The chain answers exact words only.**
  - A single word opens its word view.
  - A path opens its path view.
  - Folding is shown when it changes the text: "Showing `tesla` (you typed `Tesla`)".
- **Type-ahead on partial words covers topics seen in this tab only** (PM). A local cache would be new storage, and an index service a new remote party, so each needs a decision and would be off by default.
- **The copy says so:** "Exact matches only. Searching partial words needs an index service, which isn't set up."

## Naming: a named spot first, tags on top

- **A new file always gets a named spot.** That's under the person's own address (or a folder there) once addresses are places; until then, a folder they choose under the realm's shared root, shared only by its permanent link. *(My call for the time before addresses.)*
- **Tags go on top,** in the same review where possible. "New file here" on a path view creates the file under the person's address and tags it with this topic, in one review.
- **Renaming a file changes its name everywhere,** because tags point at the file, not at the name.

## What the client needs from the SDK

Matching the spec's SDK work order (§9):
1. **Fold and the link grammar,** with vectors: topic, word page, address with names, and `~efs` kinds. The fold result carries the canonical words, whether folding changed them, and a mixed-script flag.
2. **`planTag`, `planUntag` and `planDeny`.**
   - Registration is planned automatically and split when deep.
   - The review shows the price, the number of parts, and the new topics it creates.
   - It targets a file or a revision.
3. **Reads for the three views:**
   - the lens rule;
   - here and below, or only here;
   - duplicates removed by thing, when it can;
   - each row's tagger, number, Type, where it was filed, and whether it came from the lens or from public;
   - counts (global, and the lens's where cheap);
   - word pages grouped by place;
   - the synonym merge, within its bounds;
   - the display-name order of §3.7.
4. **Children of a topic,** with the three tiers (listed by the lens, used by the lens, the rest). Eligibility for the default rows is the SDK's default of tags from at least 2 different authors. The scan is bounded and reports PARTIAL, so "top of the first N" is honest.
5. **A place view with the owner inserted** (the pure lens helper), and the owner's rows marked so "whose" labels need no extra read.

## Testing, when this is built

Recorded transcripts from the SDK's fixture chain, never edited by hand. Each rule gets a test that fails when the rule is broken:
- a word page is grouped by place; a test asserts there's no single mixed list;
- every row at a place that isn't the owner's says whose it is, "yours" included;
- PARTIAL, filtered and UNKNOWN never read as empty;
- "Not this" is never shown as "Remove my tag", and its review states its reach;
- a stranger's "not this" hides nothing in Everyone;
- junk children stay behind "Show all". A child tagged twice by one author isn't eligible, and a lens "not this" hides a child;
- a PARTIAL children read says "top of the first N", never implying everything was ranked;
- a word-page group is never a place below another group;
- a topic named `vitalik.eth` and the address view look different;
- media reached only through public isn't loaded until asked;
- James's `pet.jpg` example: yours, then the address's, then public's;
- suggestions show both counts, lens places first;
- a new path's review names the topics it creates.

Plus 320 px, keyboard, and axe in light and dark.

## Decided (2026-11-25)

**By James:**
1. The tag model: paths tell tags apart, and a word's page shows every place, grouped by place.
2. No small depth limit.
3. Public lists are newest first, meaning most recently first stated, and labelled "recently added".

**By the PM:**
1. **The default view for topics is Everyone** (PM working default D11, reversible). It's listed for James as a default he can flip in one line. It follows his *"a lot of people are going to want to… just 'view all'"*. The first build shows Mine until view-all ships.
2. The bare path is a topic. Folders and named files live under an address, and object links are the default for sharing.
3. One lens ending in public, with the owner right after the reader.
4. "You" first when connected, with three conditions.
5. The media gate.
6. Rows are tags for now, each naming who tagged it.
7. "Tag" in copy.
8. Type-ahead from this tab only.

**By the tag PM session** (planning `aef00e6`, spec §3.4 and §3.6):
1. Children come in three tiers; the default rows need tags from at least 2 different authors, an SDK default; big directories report PARTIAL ("top of the first N").
2. A word-page group is a place whose own word is the word, showing its roll-up. A place below another group isn't a second group.
3. Word-page order is plain `/tesla` first, then lens-used places, then by global count.
4. A topic and an address look different.

The default view (Everyone) is the integration owner's call for now, with public-tier media not loaded until asked. James confirms it before launch, because it decides what a newcomer sees first.
