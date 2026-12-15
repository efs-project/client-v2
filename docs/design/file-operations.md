# File operations in the File Browser: flows and copy

**Status:** partly built (on main since 2026-11-25; folder links through `openObject` since sdk-v2 c8ed37a; "Show removed" on a6bf367).
- **Built:**
  - listing from the realm root, with whose-labels, the kind filter and honest coverage;
  - in-tab navigation, the breadcrumb, and the folder tree in the navigation pane (`apps/files/tree.ts`: folders read as they're opened, in the place Lens; it follows the trail both ways; a node is a leaf only when read completely, and otherwise says "More folders…", "There may be more…" or Try again; it reads nothing until the person browses, like the listing);
  - per-(folder, name) holds;
  - New folder, Rename, and Remove (a release), with Restore offered right after;
  - "Show removed": the person's own removed entries in the folder on screen, each with Restore (`apps/files/removed-list.ts`);
  - Move, with the folder picker and `via` (`apps/files/folder-picker.ts`);
  - New text file: named in the folder dialog, written in the editor's create mode (`apps/files/compose.ts`, `editor.ts`);
  - Upload, one file at a time, from the toolbar or a drop (`apps/files/upload-model.ts`);
  - multi-select: the person's own rows, Move or Remove as one review and one plan, with "Leave these out" (`listing.ts`, `folder-requests.ts` `withoutIndices`);
  - "Remove and block this name" for the place's owner (judged by the account that planned), with Restore unblocking it;
  - one review-and-send dialog (`apps/files/folder-save.ts`).
- **Not yet:**
  - uploading several files at once (one review for several creates needs a batch planner in the SDK);
  - the lazy "also: …" marker.

Draft flows and copy for the integration owner's (PM's) review. Revised for the 2026-11-25 decision-sheet defaults (folder paths live under an address; a folder opened from a link shows its creator's files; public lists newest first, labelled "recently added"; no small depth limit) and for the SDK dev's confirmed removal semantics (Remove releases). No code yet. Each flow is wired only to the SDK's real exports, once they land. There's no protocol stand-in in the meantime.

**Scope:**
- **In scope:** list a folder; create a file; create a folder; rename and move; remove your own entry and restore it; filter by kind.
- **Needs no contracts change.** Under T-1 a folder is a Files directory, so all of this needs only the SDK (planning M1 integration brief, 2026-11-25 row "Tag work order, split by the T-2 re-check").
- **Waits for a contracts release:** tags, homes, and hiding another author's entry (`tags.md`).

**Sources:**
- the read and planner shape agreed by the SDK dev and the PM (2026-11-25, below), and SDK draft PR #36's hard cases 1–3 and 7;
- planning `Designs/clientv2/file-browser-requirements.md`: A1 organize, A2 ingest, A7 and B4 honest removal, A9 keyboard, L1–L5 lenses;
- `writes.md`: review, the banner, and the copy rules, which every flow here reuses unchanged.

## The rules every operation follows

1. **One review, one approval.**
   - Every operation is planned by the SDK, shown in the existing review dialog, then sent with `runSequence` and tracked by the banner.
   - Typically that's one wallet prompt (D4). A batch the SDK splits by gas says how many approvals it needs, as edits already do.
   - The review carries the gas figure in plain numbers (T-3).
2. **No wallet before Review.** Choosing a name or a destination needs no wallet. Review asks for the connected writer, on the network in view, through `requestWallet()`.
3. **Your entries only.**
   - In EFS v2 a folder's entries are per author, and the lens decides which one a name shows.
   - Rename, Move and Remove are offered only on entries the connected account wrote. On another author's entry they're shown disabled, with the reason: "This is <author>'s entry. You can rename, move or remove only your own."
   - Hiding another author's entry waits on contracts.
4. **Pending isn't done.**
   - Until the banner says "Saved", the listing shows the change with a "Saving" badge (A1's optimistic UI over the journal).
   - A save that stops for the person says so on the row in the banner's words ("Not saved", "Partially saved (1 of 2)", or "Checking" while the network decides), with Show, which focuses the save in the banner. Several saves at one place show the worst state, not the newest (`shell/save-row-state.ts`; `shell.md`).
   - **Which rows are pending comes from the save's effect,** not from the client's guess. Each folder effect names the places it touches as (folder, name) pairs, and those rows carry the badge. A second operation on a held place waits, as a second edit of the same file does.
     - `files.create` and `files.createFolder`: `{ folder, name, … }`;
     - `files.remove` (with `hide`) and `files.restore`: `entries[]` of `{ folder, name, target }`;
     - `files.move`: `moves[]` of `{ folder, name, toFolder, toName, target }`, so both ends.

     That's the SDK's shape at `64bc33c`, which may change in review.
   - **The hold rule** (`shell/save-hold.ts`, PM 2026-11-25). An unsettled save of the same account holds a new one when:
     - both are `files.edit` of the same file (as today); or
     - both are folder effects, and any (folder, name) pair is shared. A move counts both (`folder`, `name`) and (`toFolder`, `toName`).
   - **It stays fail-closed.** A pending save whose effect is missing, or of a kind this version doesn't recognize, still holds every new save of that account, as a folder save does today, because today's check knows only `files.edit`.
   - **An edit and a folder operation hold each other only by that fallback.** An edit changes a file's contents and names no (folder, name); a folder operation changes placements, not contents.
   - The release rules (`pastDeadline`, PARTIAL and NOT_STARTED waiting for the person) don't change.
   - **Tests, when wired:** an unrelated (folder, name) doesn't wait; a shared one waits; a move holds both ends; an unknown or missing effect holds everything.
   - A stop shown in the banner (partial, "undone by the network") also shows on the row.
   - A pending entry is never shown as a settled one.
5. **Names are checked by the SDK, as the person types.**
   - `checkName` (files-name/3) is already exported, and its rule picks the inline message. The client has no name rules of its own.
   - Review is offered only for a VALID name. The planners treat an invalid name as MISUSE before any read, so a MISUSE here is a client bug: it's reported as one, never shown as a refusal.
   - A name that isn't in NFC form is allowed, as the profile allows it. The dialog says so: "This name isn't in the usual Unicode form, so a name that looks the same could be a different name. It will be saved exactly as typed."
6. **A listing never reads as empty when it isn't known.**
   - Pages are COMPLETE or PARTIAL (#36 hard case 1). An empty PARTIAL page says "Nothing in the first 200 entries. [Keep looking]".
   - **The SDK enforces this too** (folder-ops at `d3ff919`). An empty page is PRESENT only when COMPLETE, or at the end of a resumed listing; otherwise it's UNKNOWN.
   - **A PARTIAL page with the reason `INDEX_PARTIAL`** says "The network's index hasn't caught up with this folder yet", with Try again, never "nothing here".
   - UNKNOWN shows its reason with Try again (`reads.md`).
7. **Read-only where writes can't happen.**
   - On a shared IPFS path gateway, and while the reader session isn't VERIFIED, the operations aren't offered.
   - A read-only gateway shows the existing explanation and the isolated-copy link.

## Listing a folder

```text
/ photos / 2026                                      [ New ▾ ]  Type: [ All ▾ ]
───────────────────────────────────────────────────────────────────────────
▸ trips            Folder
  cat.jpg          Image · 48 KB                              ⋯
  notes.txt        Text · 2 KB · Saving                       ⋯
  draft.md         Text · 0x9f…01's                   (not yours, actions off)
                                                      [ Show more ]
```

- **Links** (decision-sheet default, 2026-11-25).
  - **Folder paths live under an address:** `#<head>/0x…/photos/2026`. A bare path is a topic, never a folder.
  - **The realm's shared root folder gets no link of its own.** Until addresses are places (contracts C8), a folder opens by its permanent object link (`~efs/o/<directory>`; since sdk-v2 c8ed37a a folder's id is its record, so `openObject` tells it from a file and the link survives a reload).
  - **Object links stay the default for sharing** (PM, 2026-11-25).
    - Until addresses are places, no folder path link is shared at all.
    - Once they are, a folder path link can be shared, labelled as a lookup that a rename can break: "This link finds whatever is called this here, and can break if it's renamed."
    - No link ever addresses a named file through a topic. Whether a file's name is its own mechanism or a path's last word is still open.
  - **No depth limit** on folder paths under an address (James, 2026-11-25). The only cap is the router's 8,192 characters, and a longer route is refused visibly, never cut.
  - The canonical form replaces a typed link, as object links do today.
  - **A path from a folder by its id opens** (`~efs/o/<folder>/<name>/…`, sdk-v2 db9dc26). The app reads it, and still never gives one out:
    - `openPath` looks the names up: under the link's own Lens, else you first, then the start folder's creator, then the default.
    - What the names lead to opens by its own object link, which replaces the path in the URL, as clicking through the names would. A folder gets the trail of the folders the names passed through (a start other than the shared root comes first, by its short id). A file is read in the Lens its row was chosen in.
    - **So a pasted path link becomes the object link once it resolves** (PM, 2026-11-25). An object link is permanent, while a path is a lookup that a rename can break, and the rest of the app routes by object links. A copied URL is therefore the object link, never the path.
    - A path that leads nowhere stays in the URL and says which name, and why: nothing by that name, hidden by an author in the Lens, or a file in the middle of the path. An id that isn't a folder (a file included) is INVALID; an id nothing has is "Confirmed not present".
    - `~root` and `~home` are reserved names: refused as links before any read.
- **The breadcrumb.**
  - **For a folder path under an address,** it comes from the resolved chain, with each segment's author, so "whose `/photos`" is answerable (#36 hard case 4).
  - **For a folder opened by its object link,** it shows how the person got there in this tab, because folders form a graph and have no single parent (#36 hard case 5).
  - **Opened fresh from a link (a reload, a shared link), it shows the path read above it** (PM, 2026-11-27; the SDK's `folderNames`, sdk-v2 5fb807a; `apps/files/folder-trail.ts` and `folder-trail-state.ts`). That is one path, the one the folder's chosen name sits in, never "the" path. A trail the person clicked through is never rewritten.
    - **The walk.** It reads one level per `folderNames` call, upward through each name's place, in the connected reader's place Lens. A name is chosen in the spec §3.7 order: the reader's own entry in a folder they own, else the folder's creator's, else the first Lens author's, never a stranger's. With no wallet there is no reader, so every name is someone else's. The walk stops at the realm's root, at an address, at a folder nobody in that order names, at a loop, at 12 levels, or at a read that couldn't be made. The bar shows the walk as it grows. Levels already read are kept for the tab, per reader, and a save that lands forgets them.
    - **A root trail only when the names lead back down** (PM condition). When the walk reaches the root, each name is looked up again downward (`lookupEntry`), each in its folder's place Lens, as the tree lists it. Only if every name selects the walked folder does the trail become the one from the root: "Root > A > B > X", the tree opening along it and selecting X. Another author's "B" under A can win the Lens's choice on the way down, and then the path is shown in the "above" form instead, so the trail never claims a path the tree won't follow.
    - **An address trail, the same way** (James, 2026-12-08). When the walk reaches an address, the address is opened first (`openHome`, for its owner, so its own entries are in the Lens) and the names are followed down from it the same way. If they lead back, the trail becomes the one from the address: "0x1234…abcd > A > X", the tree opening along it under the address's node. If they don't, or the address can't be opened, the walk is shown as it ended, with the address above it.
    - **What's above, when it isn't the root.** An address: its short form first, opening the address. Otherwise one crumb stands for it, each said in words to a screen reader: "…" for not known (nobody names the topmost folder, or the 12-level cap), "Loop" for names that loop, "…" for names that reach the root but lead elsewhere on the way down, and "…" with Try again for a read that couldn't be made, which never reads as "nothing above". The walked folders follow it, each opening by its link (and walking up from there).
    - **Words, not controls** (PM, 2026-11-27). "…" and "Loop" are words in the item's start slot; the item's own label (Web Awesome renders it as a button whenever it has no link) is taken out, so nothing announces a button that does nothing, and there is no tab stop. Only "…" with Try again is a button. The folder on screen is `aria-current="page"` (wa-breadcrumb sets it).
    - **A walk that stops BEHIND walks again once by itself** (PM, 2026-11-27; `CatchUpRetry`, as the Preview, Versions and Tags do): when a read in this client next catches up with the floor, it walks again, quietly. If that one is BEHIND too, Try again is the way out; Try again restores the one re-walk.
    - **Each walked name** shows its text, or the folder's short id when no name is proven. The folder on screen shows "named by …" when the name isn't the reader's own; ancestors carry it in hidden text and in the "…" menu, since at 320 px a visible one on every crumb would wrap. A name from a scan that didn't reach the list's end (`complete: false`, an older entry could still outrank it) shows a quiet "?", said as "(this name may change)". files-name/3 refuses "?", so it can't be mistaken for part of a name.
    - **The tree** shows the same: beside the root, an "above" node (the same words) holding the walked folders, ending at the folder's own node, which lists its folders like any other and is selected. Choosing a walked folder opens it by its link.
    - **A folder whose path isn't known can't restore a folder** (the SDK needs the path for its cycle check), as before; one the walk turned into a root trail can.
    - `tests/e2e/folder-writes.spec.ts` pins it on the fixture: two levels down from the root (and another author's name, "named by"), a loop (planFolderEntry), and names that lead elsewhere on the way down; `folders.spec.ts` the reload. `folder-trail.test.ts` pins every stop and the downward check; `folder-trail-state.test.ts` the root trail and the BEHIND re-walk (once by itself, again after Try again; checked by mutation).
  - **Deep paths collapse visually, never by depth.** The first segment and the last two stay visible, and the middle folds into a "…" menu listing every segment (Web Awesome's breadcrumb, with a dropdown). Nothing is dropped.
- **Whose entries.**
  - A folder view reads through the lens with the folder's creator inserted right after "you", and public last, on by default.
    - So a folder opened from a link shows its creator's files even when the creator isn't in the reader's view (decision-sheet default). Without that, a shared folder link would open empty.
    - The person can take the creator out for this view, as with an address.
  - The lens line, the "everyone" switch and the media gate are the ones in `tags.md`.
  - **With public on, several versions from everyone** of one name, none from the lens, show as one row that opens a list, most recently first stated at the top and labelled "recently added". James: oldest first would make public views static. Changing an entry doesn't move it up.
- **What a path that doesn't resolve shows** (`resolvePath`, one call per segment, no depth cap):
  - **ABSENT_PROVEN at a segment:** "Nothing is called "2026" in /photos now. It may have been renamed or moved." When the SDK offers `files.placements`, it adds "Find it by its permanent link".
  - **MASKED at a segment:** "Removed and blocked by someone in your lens."
  - **NOT_A_FOLDER:** "photos/2026 is a file, not a folder." It offers to open the file.
  - **UNKNOWN:** the reason, with Try again. **INVALID:** "This link isn't a folder path this version can read."
- **Several people's entries under one name** (`lookupEntry`):
  - `selected` is the row shown.
  - `candidates` (in lens order, each with `firstBound`) feed the row's "also: …" marker and its list of versions. With public on, the client sorts the versions from everyone by `firstBound`, most recent first ("recently added").
  - A `conflict` shows the existing "Authors in your lens disagree".
- **Rows** (`listFolder`, 50 a page). There's one row per name, by the lens law.
  - Folders come first, then files, each in the SDK's order, plus Type and size.
  - **Every row that isn't the folder owner's says whose it is,** the person's own included ("yours"). That's tag spec §4; without it, the person's own `pet.jpg` in someone else's folder looks like the owner's. The owner's rows carry no label. This overrides lens requirement L1 here, because at a place authorship always changes the answer.
  - **An entry of kind `invalid`** gets a row saying "This entry can't be read." It's never hidden, and never shown as a file.
  - **Skipped rows are counted:** `skipped.hidden` says "3 hidden by a block in your lens", and `skipped.filtered` is the kind filter's count (below).
- **Opening.**
  - A folder opens its listing.
  - A file opens in the Preview, by its object link. That keeps the permanent link in the address bar, and keeps the Preview's existing verified-read path.
- **The tree keeps every address the person opened or walked to in this tab** (James, 2026-12-08: leaving the Humanode start folder by Root or docs lost the address, and the address's node opened Root). Each is a top-level node beside Root, with a house icon and its short form, in the order they came; it lists its folders like any other, opens the address when chosen, and is the node selected while the address is on screen. Tab memory only (`FolderNav.homes`), never stored; an address known only by its id (a walk that couldn't open it) is opened before its folders are listed.
- **The tree** (the navigation pane) shows folders only, loaded one level at a time when expanded, never recursively (#36 hard case 5: folders form a graph, not a tree). A cycle is legitimate (any author may write an entry in any folder, and a Lens shows several authors), so the tree's nodes are keyed by their path of names and each turn round a cycle is a new node, read only when the person expands it: `folder-writes.spec.ts` builds one on the fixture (the SDK's tests-only `planFolderEntry`, sdk-v2 a61b2e8) and expands it five levels, one level per expand, nothing read below.
- **Phone.** Choosing an entry moves to the next pane (`shell.md`'s planned drill-in, which arrives with real data).

## A folder's poll (HumanodeCon, 2026-12-08)

A folder's entry named exactly `view.poll.json` is its poll: which of its choices becomes the folder's view settings, today a theme (`themes.md`). It is the client's convention, not a protocol rule; the poll's format, its count, its gate and its label all come from the SDK (`@efs/sdk/integrations/biomapper`).
- **Read where the README is:** in the folder's place Lens, with `openPoll`, then `pollResult` for the counts, the winner and the person's own vote.
- **The view is the SDK's winner:** with no votes, the first choice listed; on a tie, the earliest of the tied choices (`decidedBy`). The winner is an `efs-theme/1` theme file, read by the revision the poll counted; the images it names are read by path from the poll's folder, in the poll's Lens. It applies to the area of the three panes, for the folder and the shared paths under it (nearest first), never to the top bar, location bar or tree (`themes.md`). Anything unreadable, or under the contrast floor, is the plain view with a reason.
- **Chrome, not content:** the poll, its result and gate badge, the vote buttons and costs and the "Theme: …" line render above the folder's area, and the Plain view switch in the Wiki pane's header, where no theme reaches.
- **Its facts, beside the vote** (PM 2026-12-10: the thing a vote changes is on screen beside the vote): above the counts, four plain lines in chrome. *Who asked*: the poll's publisher (the SDK's `OpenedPoll.author`, the principal that published the poll's revision and that its id uses), by the name the app gives an address (a dev account's name beside its short address, else the short address; `askerName` in `governance.ts`, one call), with the verified-human mark of that same account. When the place's entry is by another account (it adopted the poll), one more line: "Shown here by <that account>" (`askedBy` in `poll-model.ts`; PM 2026-12-10: never one account's name beside another's mark). *Who can vote*: from the SDK's gate label (`gateCopy(…).who`): "Accounts verified by Humanode's Biomapper (this generation) · one counted vote per verified account" ("(an earlier generation)" for one that has ended); never an unqualified "every human". *What it decides*: "This folder's look", for the view poll only. *Standing poll*: "The leading choice applies now. You can change your vote at any time." for the view poll; a plain poll applies nothing, so it says "Always open. You can change your vote at any time." No poll has an end time, so nothing implies one (`pollFacts` in `poll-model.ts`).
- **The gate's longer sentence only where the facts can't say it** (PM 2026-12-10; `gateSentence`): for a custom gate (with what it can't say) and an unknown one (with its reason and Try again). Elsewhere each fact it held is on screen once: who verifies (the mark beside the title, "Verified unique humans (Humanode Biomapper)"), an earlier Biomapper generation (the who line), and that a test poll's votes are not people (the who line). "Counted on <network>" always stays; the review dialog keeps the sentence beside its mark.
- **The Governance pane is a list of polls,** which one function supplies (`pollsAt` in `polls.ts`): every file entry at the place named `<something>.poll.json`, from the place's own listing (the place Lens), `view.poll.json` first, then the others by name (code point order). An empty list hides the pane. Where polls are looked for is that function's one line; if they move to a `governance/` sub-folder, that line names its entries instead (that sub-folder's listing, read in the same Lens, handed in) and the filter, order and callers stay.
- **A plain poll** (any other `*.poll.json`, PM 2026-12-10, a client convention) is read, counted and voted on by the same code as the view poll (`poll.ts`, parametrised by the file), with the same gate handling and the same facts but no "What it decides": it changes nothing. It is titled by its name ("Poll: lunch"), its winner is "Leading", never "Shown now", and nothing calls it the folder's look. At a shared path each poll is read in its own author's Lens (`pollLens`, the look's rule). A poll file that can't be counted or read shows one quiet line naming it, and the others still show. Only a setting poll's outcome leaves the pane.
- **Setting polls** are one table, `SETTING_POLLS` in `polls.ts`: a row per setting (its exact file name, its title, "What it decides", its "decided" lines), read, counted and voted on by the same code. A setting poll hands its setting's consumer one outcome (`settingOutcome` in `poll-model.ts`): the SDK's winner, or that it failed (it can't be counted, couldn't be read, or is counted where the site has no reader), through one sink per setting (`Shared.settings` in `entry.ts`). A third setting later is a row and its consumer. A winner read successfully stays while the poll is read again (PM 2026-12-10, `nextOutcome`): no flash to the default look or the README. If that read fails for now (it threw, or the SDK or the count said UNKNOWN), the winner stays, marked as what the chain last told us, with one quiet line that the poll couldn't be refreshed and Try again, in Governance and beside the setting in the Wiki. Only with no successful read yet does the place show its default with the "couldn't be read" line; a read that says something else (another winner, not a poll, gone, masked, conflicting, counted elsewhere) replaces it at once. Another poll or Lens starts afresh. Back on the page (the tab shown again or the window focused, never a timer) each poll at the place is read again under the same rule, so a vote from another window shows without a reload; a new winner keeps the page or theme shown until its own is read (`holdLastPage` in `front-page.ts`; the look in `wiki.ts`). Each setting's poll is the entry the place's own listing shows at its name (the place Lens: the reader, the owner, then the site's default list; never a Lens a link suggested), read at a shared path in that one author's Lens (`settingLens` in `folder-model.ts`, the look's rule).
- **The front-page poll** (`wiki.poll.json`, PM 2026-12-10): its choices are revisions of Markdown files; "What it decides": "This folder's front page"; with no votes, the first choice. The Wiki pane shows the winning revision in the wiki page's place (over wiki.md or README.md), read and formatted through the wiki page's own path (VERIFIED text only, the EFS Markdown subset), with one line above it in chrome: "Front page: <label>, chosen by vote in the poll <question>" (the question links to the poll: the place's own link, opening on the Governance pane, which brings that poll into view and focuses its heading, also where Governance is already on screen) "· Open this page on its own" (the revision's own link). A poll that can't be read shows the README with "This folder's front-page poll couldn't be read, so its README is shown." and a link to the poll; a winning page that can't be shown shows the README and names the choice. Nothing else ever stands in as the winner: not another author's entry, a parent's, or another place's outcome (`front-page.ts`). Plain view shows the README. The Wiki is shown at a folder with a README or a front-page poll.
- **What brings the Wiki forward** (PM 2026-12-10): only a setting's winner changed by this person's own vote, change or take-back (`PlaceOutcome.mine`; `entry.ts`). A change a re-read found that nobody here caused (the tab shown again, the window focused: another window's vote) moves no tab, focus or scroll: the Wiki and Governance update where they are. Where the Wiki and Governance are tabs of one pane and Governance is the one in front (1280 px), the voter stays on the poll, its new count in view, and the new look is a tab away (PM 2026-12-11: the vote put the Wiki in front, the count a tab away; the reveal carries `from: 'governance'`, `revealFronts` in `shell/pane-tabs.ts`); where Governance has a pane of its own (1440 px), the Wiki still comes to the front of its tabs.
- **The featured poll** (`featured.poll.json`, PM 2026-12-14): a third setting poll; its choices are revisions of files in the folder. Its vote takes the setting polls' path (the place is checked again before a send). Its winner's FILE (the file the winning revision belongs to: known from a row whose HEAD is that revision, else one `openFile` by revision, kept; one the RPC doesn't answer is tried at most twice per visit to the folder, so repaints never turn into requests) is listed first in the "As listed" order; a card with a newer version since stays featured. Only by votes: with no votes nothing is featured; a tie is the SDK's first tied choice, as for every setting poll; a winner not in the list, a poll that failed or is still read, or one whose publisher is outside the place Lens: nothing, and nothing is said. Paged listings: only among the rows read so far, as the sorts are; the featured file moves first once the page holding it is read. A hidden or system file left out of the list is not brought back. The person's own sort wins. The order is never shown from "last seen": the place's settings are read again on each visit (`featured.ts`). Cost: each setting poll in a folder costs about 26 requests on a cold open (its lookup, its open and its count: measured for the featured poll on /humanode/, 102 to 128 requests); the SDK's batched settings read is what removes it. With 200 ms added to every RPC answer (local demo, guest, cold, three runs each), the first listing came at the same time with and without the featured poll (2.5 to 2.7 s, one 3.9 s outlier without), and the featured file moved first about 5 s later (7.3 to 7.8 s): the reorder arrives after first paint, as accepted. Until it arrives, a place whose lookup found a featured poll says "Reading the vote…" by the list's controls (the Wiki's words for its own pending vote; a status line, read from the setting alone, so no read is added); a place with no featured poll says nothing, not even during the lookup. Follow-up after the talk: apply the order from the last-seen settings at once with no mark, and show the mark only after the re-read, so a returning visitor sees no jump.
- **Starting one** (James 2026-12-10): Start a poll, in the Files pane's actions where writes are, makes a plain poll (`<name>.poll.json`), or this folder's front-page poll (`wiki.poll.json`, its choices the folder's Markdown pages, where the folder has two and no front-page poll yet), with the SDK's `encodePoll`, through the folder dialog's review and one approval, offering only the gates the SDK lists for the chain (or a local chain's `devTestPoll`). See `start-a-poll.md`.
- **Only the SDK's label is shown,** never one worked out here. VERIFIED_HUMANS reads "Verified unique humans (Humanode Biomapper)"; TEST is marked beside the result and on every vote button; CUSTOM counts but says nothing about who voted; UNKNOWN has no mark and shows the SDK's reason code with Try again.
- **Vote, change and take back:** `planVote` or `planRetract`, then a review with the cost in the network's coin before the wallet is asked once (`sendVote`). Votes are public, and the review says so: "Your vote is recorded on <network> with your address. You can change it later." (for a take-back, that taking it back is recorded too). NOT_ELIGIBLE and UNCHANGED say why and send nothing. SUBMITTED and AMBIGUOUS lock voting until "Check again" reads the vote: a vote isn't in the save journal, so it is never resent by itself.
- **An account the gate refuses** (`eligibility` NOT_ELIGIBLE, read with the counts) gets no Vote or Change button, only the line that its gate doesn't let it vote (Take back stays for a past vote). UNKNOWN eligibility keeps the buttons, and the plan decides (`voterOffer` in `poll-model.ts`; PM, 2026-12-10).
- **"Verify with Humanode"** (the SDK's `biomapperChain(chainId).app`) is a plain link, opened only by a click (nothing is fetched from it), shown only where verifying can help: a refused account on a VERIFIED_HUMANS poll in Biomapper's current generation.
- **"Check again"** reads the eligibility again, for every refused account except on a poll counting an earlier Biomapper generation (TEST and CUSTOM too: a TEST gate can let anyone in), and for an eligibility that couldn't be read (UNKNOWN). Never beside the lock's own "Check again". While it reads it is loading (the click is ignored, focus stays on it), and a polite status says how it went: "Checked again: no change.", that the account can (or can't) vote now, or "Couldn't check right now." The same re-read runs, once, when the person comes back to the page (window focus, or the tab shown again) while refused or unknown; it says only a change.
- **A re-read never takes a poll away** (PM, 2026-12-10): it replaces what is shown only with a newer poll it read in full; a failed one keeps the poll, its winner (the folder's theme) and any message. Only the first read and Try again say "unavailable". It never changes the view while a vote is planned, reviewed, switched or sent: one in flight when Vote or Take back is pressed is dropped, one starting then isn't started, and either is done once the vote ends with nothing sent. A refusal the plan said goes when a re-read finds the eligibility changed. Focus in what a re-read removed (the verify link, Check again) goes to the first Vote button, else the poll's title.
- **The poll is read again when its Lens changes** (PM, 2026-12-10), as when the poll file, the voter or the count RPCs change: the Lens decides which version of the poll file is read, and it is compared by its principals in order, never as an object. The bug it fixes: after connecting, the poll could stay read through the guest lens list until something else read it again. It showed only where the reader, or someone ahead of the curator in their list, had their own version of `view.poll.json` there. The poll is `aria-busy` while any read of it is out: a full read, or a re-read back on the page or for Check again (nothing visible changes; it says when what is shown may change, and tests wait on it the same way). Test: `count-chain-verified.spec.ts` once pinned this with a wallet that connected on another network and then came to this one; since the reader is the connected address on any network (PM, 2026-12-11; `writes.md`), that case now pins the opposite, that a network change alone changes no Lens: anvil #6's own version is read from the start and stays. A Lens-only change with the same voter (a guest's own lens list edited) has no replayed test of its own yet. On replay no test acts while a read is out (connect waits for none before and after; CI run 48516352216 connected during the first read, and its calls weren't the recording's; `comments.spec.ts` holds its send at the wallet until the return re-read lands, which racing the send read either head). The browser's own return events (window focus, visibilitychange) are exercised by no replayed test, only dispatched ones; the rehearsal checks them for real once.
- **A poll counting an earlier Biomapper generation** keeps "Verified unique humans" (the counter, gate and log are the pinned ones); its who line says it is open to humans verified in an earlier Biomapper generation. A refused account is told verifying now won't let it vote there, with no verify link. Tests: `count-chain-verified.spec.ts` (the mocked 5234: refused then Check again; an earlier generation then back on the page; a failing re-read; a refused account that voted, with a review open; a plan's refusal cleared). Known and left: when the connected account changes, the last account's offer shows until the new read returns (nothing can be sent for it: the plan is for the wallet's account).
- **Not built yet:** a "verified human" mark beside a person's name (room is left for it).
- **Seeding:** the seed engine's `poll` and `vote` steps; `tools/seed/content/humanode-library-rehearsal/` creates the rehearsal view poll over the three themes on the TEST gate, with both demo curators voting (local chains only: it deploys the poll contracts only on loopback).

## The Files pane's toolbar (James 2026-12-10)

One compact row, after v1's Files pane, each control a small button that shows its state, so
nothing has to be opened to see it:

- **Add ▾** (a menu button with a plus): New folder, New text file, Upload a file and Start a poll
  (`start-a-poll.md`). Shown only where writes are. An item that isn't available here stays listed,
  quiet, with its reason under its name (New folder at a shared path: "isn't available at a shared
  path yet…"). It is `aria-disabled` but still reached by the arrow keys, so its reason is read too
  (a disabled `wa-dropdown-item` is skipped). Choosing it does nothing and the menu stays open.
- **Sort ▾**: the order in use on the button ("As listed ▾"). The menu lists every order, the
  current one checked.
- **Kind** (a filter icon button): the menu lists All, Folders, Files and Other, the current one
  checked. While a filter is on, the button shows a dot and the kind it keeps ("● Folders ▾").
- **List or Icons**: two icon buttons as one radio group (one tab stop, arrow keys between them),
  each named by hidden text ("List", "Icons"), the group named "Show as".
- **Show removed**, with an account, after them.

The menus are Web Awesome's (`wa-dropdown`): Enter, Space or a click opens one with its first item
focused, the arrow keys move, Enter chooses, and Escape closes it and gives focus back to its
button. Each button keeps a visible or accessible name: `wa-button` doesn't forward `aria-label`,
so the names are hidden text inside, the visible words first ("As listed, sort order"). Each control
is at least 24 × 24 px. At 320 px the row wraps with no sideways scroll.

## Filter by kind

It's named a kind filter until topic views bring a filter by Type id (SDK dev, 2026-11-25).
- **The SDK filters on each row's header Type id.** The chain enforced that Type, so it can't be spoofed, and no contracts work is needed.
- **The menu offers All, Folders, Files and Other.** "Files" is every Files content Type. "Other" covers Types the File Browser doesn't show, such as a chess app's.
- **Rows the filter removed are counted, never hidden silently:** "Showing folders · 14 other entries hidden by the filter". An empty filtered page says "No folders in the first 200 entries. [Keep looking]", never "No folders".
- **The filter is view state, kept for this tab.** It isn't put in the link, so a shared folder link isn't filtered for the person who opens it.

## Tile pictures (2026-12-14)

Where the listing draws its rows as tiles (the Files View's icons layout, the Media View's grid),
an image entry's tile shows the image itself in place of its type icon. Audio and video keep their
icons. No new view, link form, address slot or stored state: the layouts and Views are as before.
Code: `apps/files/gallery-model.ts` (the rules), `gallery-thumb.ts` (one tile).

**A tile is not a click.** Opening a file in the Preview is the person asking for it; a tile reads
by itself, so it reads less, and only what it can check:

- **Which bytes.** The listed entry's own version: the tile carries the HEAD revision the listing's
  Lens selected for that row and opens that revision, never the file's mutable HEAD again. The
  open must name the row's own file and that revision, so a later save or another author's head
  can't put other bytes in the tile. A new revision is a new tile read. Only from the reader's own
  view: a row or a version from the everyone tier (an author outside the reader's Lens) keeps its
  icon, and opens in the Preview as before.
- **Whether.** Settings first: "Show pictures in listings" (this device, on by default; off,
  icons and no tile fetches) and the most one tile fetches by itself. Then the reader's media
  policy (the Preview's media gate) and the listed size, all before a read is queued; then the
  opened size, declared type and where the bytes are, before any byte is read.
- **Where from (James, 2026-12-14).** Ledger content over the person's own RPC, and ipfs, ar and
  bzz content through the reader's own listed gateways for that carrier, the Preview's lists and
  order ("Gateways give us a good user experience"). Never a publisher's own http(s) location,
  even with "fetch from publishers' own web addresses" on (a revision naming one keeps its icon),
  and no fallback to the digest list's other locations. The SDK verifies length and sha256
  against the record before anything is drawn. No retry. Requests go without credentials (the
  SDK's `credentials: "omit"`) and without a referrer (the page's `<meta name="referrer"
  content="no-referrer">`; the page address names the folder being browsed). A listed gateway
  that answers by redirect within itself is followed, as the Preview follows it on open.
- **How much.** Three defaults, each with its reason beside it in gallery-model.ts, each
  raisable in Settings:
  - 10 MiB of source per tile (`TILE_DEFAULT_MAX_BYTES`; James: thumbnails should be small and
    never a video);
  - 64 KiB per SVG tile (`TILE_SVG_DEFAULT_MAX_BYTES`): an SVG's cost is its markup, which
    nothing bounds at decode; the demo's largest is 5.3 KiB;
  - 24 megapixels per tile (`TILE_DEFAULT_MAX_PIXELS`): a 10 MB JPEG can decode to hundreds of
    megapixels. Read from the image's own header before decoding; a header that doesn't say
    (AVIF) keeps the icon.

  The upper bound of a raised setting is the Preview's own cap for that type (`MEDIA_MAX_BYTES.image`,
  `SVG_MAX_BYTES` in media.ts; `tileCap`): a tile never reads more than the Preview would show.
  The cap is checked on the opened size before any byte, and again on the bytes read. A larger
  image keeps its icon and opens in the Preview as before. Images only: a revision declaring
  audio or video is never fetched, whatever its size.
- **What shows.** The Preview's rule: the bytes' signature says image and agrees with the declared
  type; SVG only from a `data:` URL in an `<img>`, never inline; a raster image from a `blob:` URL
  revoked when the tile goes away.
- **When.** Only tiles on or near the screen read (an `IntersectionObserver`), at most two at once
  across the pane by default (Settings, `content.listingPictureReadsAtOnce`: the public RPC is
  rate-limited and shared with everything else the page reads). While a vote is being planned,
  reviewed or sent, no new tile read starts (`AppHost.holdTiles`), so the vote's reads never wait
  behind tiles; reads already started run on, bounded by the SDK's own RPC (10 s) and gateway
  (15 s) timeouts, one attempt per visit. Navigation or a policy change cancels what no tile still waits for. Reads are shared: one read per revision across both Views, kept in the tab's
  memory for the listing's life (nothing stored), and a read no tile still waits for is stopped.

Any miss keeps the generic type icon, quietly, as file browsers do (James, 2026-12-14): no
gateway listed, a gateway error, wrong bytes, a timeout, over a ceiling, or the switch off. No
error text in the grid, no broken-image mark (an `<img>` is put in only once its bytes verified,
and taken out again if the browser cannot draw them), no layout shift (the picture box has a fixed
4:3 shape either way), and the name and the row's link work as before. One attempt per visit:
within a folder visit a picture that could not be had is not asked for again (a redraw or a View
switch reuses the miss); moving to another folder and back tries again (`TileReads.newVisit`).
The timeout is the reader's own gateway timeout, `GATEWAY_TIMEOUT_MS` (15 s per gateway, then the
next listed one; reason in carriers.ts: a cold public gateway can take that long, and the next
visit usually finds it cached). A slow gateway holds one of the two read slots meanwhile, so the
other tiles keep filling.

The pixel budget is checked on the image's own header before anything is decoded, walked as a
decoder walks it: a GIF to its trailer, every frame inside the logical screen; a WebP's chunks,
every animation frame inside the canvas and a still bitstream equal to it; a JPEG's markers with
fill bytes skipped, standalone markers without a length, every segment length at least 2 and
inside the buffer, and no scan before the frame. Anything unexpected keeps the icon. Then the
browser decodes it off the DOM (`createImageBitmap`, released at once) and the decoded size must
equal the header's: a header that lies keeps the icon. That costs one extra decode per drawn
tile, bounded by the pixel budget.

**What stands for a row** is decided in one place, `rowPicture` (gallery-model.ts): today a demo
card's sibling image, else the row's own selected revision when it is an image. The direction
(James, 2026-12-14) is a stored thumbnail first: the row's `thumbnail` property naming a small
image revision, falling back to the file itself, so a folder view stops pulling every full file;
the Preview keeps showing the real file. A tile needs only "the thumbnail's revision and how to
open it" (`TileRequest`), so the thumbnail may be content with no folder entry, or a named system
file. Trust: read under the same lens as the entry, and by default only the entry's own author's
thumbnail stands in. Not built yet. Until then, only tiles on or near the screen read, and a
folder of large pictures costs their full bytes.

### The demo's project cards (a reading convention, not a Files rule)

In the Files View at a folder, as icons, a Markdown card `x.md` shows the image `x.<ext>` from the
same folder as its picture (`botkiller.md` with `botkiller.svg` in `/humanode/`). Only from the
rows already listed, at the same basis; the exact stem, no extension hunt; exactly one image with
that stem (two is ambiguous: the icon); both rows placed by the same named author, neither row nor
its HEAD from `everyone`, no different HEAD author named; and once opened, the image revision's
publisher must be that author (never inferred from a HEAD author the listing leaves out). Masked,
uncertain, ambiguous, another author's or unavailable: the card's own icon. The image keeps its
own row, and neither file changes meaning. The card's name opens the Markdown; the picture is the
image's own link and opens the image. This is a restriction on the sample, not a ban on credited
artwork by someone else.

The lasting form is not a filename rule: it is the card author's own `thumbnail` property on the
card's file subject, naming an exact image revision (SDK `tags/keyform.ts`, `THUMBNAIL_KEY`),
resolved in Lens order and verified like any read. Target only; not built.

## Create a file

**Add ▾** offers New folder, New text file, Upload a file and Start a poll (see the toolbar, above).

- **New text file**
  1. **Name** (`checkName` as typed), in a small dialog. No wallet is needed to name or type.
  2. **Write:** the Preview opens the existing editor in its create mode on an empty document, with the name still editable (so a refusal is fixed in place).
  3. **Save:** "Review and save" plans `planCreateFile({ folder, name, content })` in the folder's place Lens, and the review says "Creates <name> in <folder>." Send, holds and the banner are the edit path's, held on the new file's (folder, name).
  - The unsaved-edit rules of slice H apply from the first keystroke. A new file's draft is kept under its realm, folder and name (`newFileKey`) until it's sent; the banner then keeps its text for "Review changes", which brings it back in the editor at its folder.
  - **Leaving keeps it.** The composer shows only where it was started; leaving ends it, and the folder lists the unsaved file as "Not saved yet", which opens it again ("Your unsaved new file is back").
  - **Once Saved,** the new file opens by its own link (if the person is still where they wrote it), read in the folder's place Lens.
- **Upload files**
  - Upload uses a file picker, or drag and drop onto the Entries pane (the button is always the keyboard path). One file at a time for now: several at once say so and read nothing.
  - The file is named in the folder dialog, its own name first, then reviewed and sent like a new folder: "Uploads <name> to <folder>", its size, and its type.
  - The media type comes from the bytes, never from the extension alone (`upload-model.ts`): a known signature decides ("Its type, from its contents: image/png", even for a PNG named `.txt`); text keeps the browser's textual type, else `text/plain`; anything else stores no type. Every candidate passes the SDK's `normalizeMediaType`. The Preview checks bytes against the type again.
  - Size limits are the SDK's (TOO_LARGE: "This file is too large to save here. Files up to about 1 MB can be saved here for now", with no Retry). Today's ceiling is the SDK's 64 publications per save times the deployment's 16 KiB of body per publication; whether larger files can go as more parts is with the SDK dev. A file too large for one save shows its part count in the review, before Send. Files over 50 MB aren't read into memory at all.
- **A name that's already taken** in this folder:
  - **By the person's own entry:** the planner refuses it with `NAME_TAKEN_MINE`, and the dialog says "You already have something called "notes.txt" here. Choose another name, or open it to save a new version." That's the skip / new version / rename choice of A2.
  - **By another author's entry:** planned, because entries are per author. `review.visibleInLens` is false and `review.shownInstead` names who the view shows, so the review warns as edits do: "Your file will be saved, but this view shows <author>'s "notes.txt" first."
- **After Send:**
  - the row appears with "Saving";
  - the banner says "Saved · confirming", then "Saved";
  - the new file opens in the Preview once its object link exists.

### Link a file stored elsewhere (PM working default D13, option A)

For a file larger than the chain stores (about 1 MB), or by choice: **"Store it elsewhere and link it"** saves only the file's fingerprint and where its bytes are (planCreateFile's external content, files-external/1), in one approval at any size. No EFS servers, no keys, and no uploading on the person's behalf (pinning services, option B, are out of scope).
- **Where it's offered:** in Upload's naming step, beside Review; after a plan that says the file is too large for the chain; and alone for a file over 50 MB (too large to read here as an upload: its bytes are read once, to fingerprint, and its type is as the device reports it).
- **The person puts the file somewhere first** (IPFS, Arweave or a web address), then pastes its address. The app fingerprints the picked file on this device (WebCrypto SHA-256 and its exact length, up to 1 GB, read whole); it uploads and fetches nothing (`link-model.ts`).
- **The address is checked as typed:** this feature's schemes (ipfs://, ar:// or https://) and plain ASCII with no spaces here, then the SDK's `checkLocator` for whether it could ever be read (a well-formed CID or Arweave id, no path escape, no credentials in a URL); Review stays off until both pass. Whether a reader's policy fetches it (https off by default, no gateway) is each reader's, so it doesn't block a link. The planner refuses an unreadable address again (MISUSE) before anything is signed: "The network doesn't accept this address", with "Change the address".
- **The review says plainly:** "The bytes stay where you put them. The chain keeps only their fingerprint. If that host loses them, the file reads as unavailable, never as different bytes." It shows the address, the fingerprint and size, and the type. For a web address it adds that readers' apps fetch those only once the reader allows that site.
- **Reading one:** the Preview verifies by the fingerprint, as for every file. Copies whose bytes differ are rejected ("don't match the published fingerprint"), never shown; none at all reads as unavailable; copies all larger than the app opens (50 MB) say so.
- **Gateways (PM working default D14, superseded for reads on 2026-12-08: the client now has default public gateways, `reads.md`; what follows still holds where a list is `[]`):** the client shipped no default gateway, nor does the SDK (sdk-v2 141729a): an ipfs:// or ar:// read with none answers POLICY_BLOCKED (rule "no-gateway"). When a file stored on IPFS or Arweave is opened and the network has none of that kind turned on, the Preview says what it is ("This file is stored on Arweave. You have no Arweave gateway set up…") and offers **"Use public gateways"**, naming them (today Filebase, Pinata; arweave.net, ArDrive; the Swarm Foundation, bzz.limo) and saying they see your IP address and which file you read, or **"Add my own gateway"** (Settings). The choice is saved into the network's own list, a per-browser setting shown and changeable in Settings; nothing is turned on without the person's click (`platform/settings/public-gateways.ts`, the host's `usePublicGateways`).

## Create a folder

- **New folder** opens a name dialog, then a review of `planCreateFolder({ folder, name })`, then Send.
- **The same name rules and the same name-taken handling** as files apply.
- **An empty new folder says** "This folder is empty". That copy is used only when the SDK reports COMPLETE.

## Rename and move

They are one SDK operation: one atomic change of placement. It releases the entry at the old place and binds it at the new one in a single publication (SDK dev, 2026-11-25).

- **Rename.**
  - It starts from the entry's ⋯ menu or F2, and edits the name in place (A9).
  - It opens with the name selected up to its last dot, as file managers do: all of it when there's no dot, or when the only dot is first (`.env`) (PM 2026-12-11; `renameStemEnd` in `folder-requests.ts`). Not over a key or click the person made while the dialog was opening.
  - Enter goes to the review, and Escape cancels.
  - The review says: "Rename "notes.txt" to "plans.txt". Links to this file keep working. Links that use its old path won't find it there."
  - **It also says what the old name shows afterwards,** from the review's `shownAfter`: "After this, "notes.txt" here shows Alice's file" or "…shows nothing".
- **Move.**
  - It starts from "Move" on the entry's row, which opens a folder picker (folders only, each listed through its place Lens). It opens at the folder the entry is in when the trail's names are known, else at the root, and walks down by names, so the destination's path is always known. "Move here" is off where the entry already is.
  - The person can move an entry into any folder, including one another author made. The review says who will see it there: "Your entry appears in /team/plans for you, for anyone whose lens names you, and for everyone with public on."
  - **A folder can't be moved into itself or below itself.**
    - The picker greys those out, and the SDK refuses them too.
    - **Moving a folder passes `via: { from, segments }`,** and the SDK resolves it itself (`d3ff919`).
      - `from` is always the start of the person's view: their address, or the folder the view was opened from.
      - It's never a subfolder of what's being moved. The SDK can't detect a `from` below the moved folder, so the client never derives `from` from the selection.
      - If the path no longer ends at the destination, the refusal is `PATH_CHANGED`.
    - Folders form a graph seen through a lens, so the review says how far the check goes: "Checked under this lens: the destination isn't inside this folder."
  - **The review says what the old place shows at that name afterwards** (`shownAfter`), as for a rename.
- **Links:**
  - Object and revision links are unaffected, because a link names the file and not its place.
  - A file open by its name at a path (`#/humanode/notes.txt`) that the person renames or moves takes the address with it, in place: the new name link, or its object link once it is in a folder (`links.md`, Links at a shared path).
  - A folder path link (under an address, once those exist) to the old place answers ABSENT_PROVEN, with the copy above.
- **Several at once.**
  - Selecting several entries and choosing Move, or Remove, makes one review and one prompt (A1: "reorganizing 50 items is one ceremony"). `planMoveEntries` and `planRemoveEntries` take the whole selection.
  - The SDK splits the batch by gas, and a partial batch uses the banner's existing Continue / Stop.
    - Since sdk-v2 db9dc26 each part counts the kernel's per-bind index floor, so no part goes over the 2^24 cap (batches of about 40 or more were refused on every try before). The live-only 64-file case (`folder-writes.spec.ts`) asserts completion, never part counts, and logs them (`select-64`). On db9dc26 Move took 5 parts and Remove 2. The tag release (a7b2471) reserves 7,400 gas per bind instead of 120,000: measured there, Move takes 3 parts and Remove 1.
  - **A batch is all or nothing at plan time.** If any item is refused, nothing is planned. The answer is REFUSED, with each refused item's `index` and `code`.
  - The dialog then lists those items with their reasons, and offers "Leave these out and review the rest", which plans again without them. It never sends a part of the selection silently.

### Linking an existing file into another folder (not built)

The SDK's `planLinkEntries` puts the same file in one more place (a hardlink: a version saved through any place shows in all). `pnpm demo:arcade` uses it to put one editor's card in another editor's collection. A future "Link to my collection" button must plan under a Lens that includes the file's author (for example `mineFirst(me, from([author]))`): under the person's own Lens alone the plan refuses NOT_IN_LENS, by design, because the link would list as something that can't be opened (PM, 2026-12-06; not built now).

## Remove and restore

The words are "Remove" and "Restore", never "Delete" or "Hide" (A7, B4). Removing takes an entry out of a place. It doesn't destroy anything.

```text
Remove "pet.jpg" from 0x12…ab?

 · Your pet.jpg stops appearing here.
 · After this, this view shows 0x12…ab's pet.jpg here.
 · The file and its history stay on the network, and anyone with its
   link can still open it.
 · This removal is itself public. You can restore it.
                                         [ Keep it ]  [ Remove ]
```

- **This dialog is the review.** It's planned first, with `planRemoveEntries`, so it also shows the gas figure, and Remove sends it: one approval, with no second dialog.
- **Remove releases the person's own entry by default** (SDK dev, 2026-11-25).
  - The next author's file with the same name, in the view's lens order, shows through, as in v1.
  - A mask would also have hidden the owner's `pet.jpg` from the person's view, and from everyone who trusts them.
- **The second line comes from the review's `shownAfter`** (`{ author }` or null): "After this, this view shows <author>'s <name> here" or "After this, nothing is called <name> here in this view".
- **Removing and blocking the name** is the masking form (`hide: true`). Built: the remove review offers "Remove and block this name instead" when the account that planned owns the folder; it plans again with `hide: true`, and the review then says "Your <name> stops appearing here, and the name is blocked", what other people's same-named files do ("won't show here either, for anyone whose view puts you before them"), that it's this app's rule ("other apps may still show those files"), and `shownAfter`. The notice says "You removed and blocked <name>"; a blocked entry is listed as "Removed and blocked" under Show removed, and its Restore says "This also unblocks the name here".
  - It's offered only to the place's owner (the address, or the folder's creator), to stop someone squatting a name they removed.
  - It's labelled "Remove and block this name", with the line "Other people's files called <name> won't show here either, for anyone whose view puts you first".
  - The word "hide" is still never used (A7).
- **Keep it is focused first,** as in the discard dialog, so Enter or Escape keeps the entry.
  Focus leaves it only by the person's own key or pointer inside the dialog: a focus the browser or
  Web Awesome places on open (even on Remove) is not a choice, and Keep it takes focus back once the
  dialog has shown.
- **Removing a folder:**
  - It removes the folder's entry from its parent. Its contents stay inside it, still reachable by its link.
  - The dialog adds: "Items inside it stay inside it."
- **Restore.**
  - Restore plans a bind at the same place and name (`planRestoreEntries`), after either a removal or a block.
  - **Right after a removal,** the banner offers it: "Removed · Restore".
  - **Later,** "Show removed" (a switch in the listing's toolbar, with a connected account) lists the person's own removed entries in the folder on screen, each with Restore and its state ("Removed", or "Removed and blocked"). It reads `listRemoved` for the connected account, never the Lens: it shows what *you* removed, not what anyone hid (L5: shadowing is inspectable).
    - **Nothing is said to be empty unless the whole list was read** (COMPLETE): "You haven't removed anything here." An empty page with more to read says "None found yet", with Keep looking. A list the network can't vouch for says so. Anything but PRESENT is "can't be listed right now", with Try again, never "nothing removed". Coverage only gets weaker across pages, as in the listing (`removed-model.ts`).
    - **Row labels come from a table keyed by the row's state,** so the tag release's states (you hid someone else's entry: Unhide) slot in without reshaping the row. A state the client doesn't know shows raw.
    - **What a row offers follows its history** (`last`, sdk-v2 a7b2471):
      - KNOWN: Restore puts back its last target, as before.
      - NEVER_BOUND: a block with nothing of yours before it, so someone else's entry at that name is hidden. The row says "You blocked someone else's entry at this name" and offers **Unblock** (`planUnhideEntries`, which releases your block). The review says what shows at the name afterwards. The word "hide" is still never used (A7).
      - UNKNOWN: the history is too deep to read, for that row only. The row says so and offers nothing; it is never a guess.
      - Restore's refusals NEVER_BOUND and HISTORY_UNKNOWN, and Unblock's NOT_HIDDEN, each have their own words.
      - An Unblock's save names its effect (`files.unhide`, sdk-v2 13a733d), as a block's does (`files.hide`): the listing re-reads for it from any tab, and the save hold keys it by (folder, name).
      - A request whose parent is an address (a home) is keyed by the address's padded word (the SDK's `homeId`, read lazily by the listing): until that's read it holds, and is held by, every unsettled save of the account (fail-closed).
    - **It reads again** whenever a save touching the folder lands, keeping its rows shown meanwhile.
  - **Restoring a folder needs the path to it** (`via`: from the realm's root, by the names on the trail), so the SDK can check it never lands inside itself. In a folder opened by its link the trail has no names: a folder's Restore is disabled there, with "Open this folder from the root to restore a folder here." A file restores anywhere. The SDK checks the path against the chain, so a stale trail is refused, never trusted.
  - **The review says where else the target is placed now** (`alsoPlaced`, by anyone): "It's in N other places now too; restoring puts it here as well." Nothing is said when the index can't vouch for the count (never "0").
  - If someone else's entry now holds the name, Restore says so before the review.
- **Another author's entry** has no Remove. Hiding it waits on contracts.

## Copy

These are proposed `en.json` messages, with MF2 arguments. The wording follows `writes.md`'s rules: plain, specific, no blame, and never "saved" before COMPLETE.

| Id (proposed) | Text |
|---|---|
| `files.new.menu` | New |
| `files.new.textFile` | New text file |
| `files.new.folder` | New folder |
| `files.new.upload` | Upload files |
| `files.name.label` | Name |
| `files.name.taken.mine` | You already have something called {$name} here. Choose another name, or open it to save a new version. |
| `files.name.taken.lens` | Your file will be saved, but this view shows {$author}'s {$name} first. |
| `files.name.rule.empty` | Enter a name. |
| `files.name.rule.tooLong` | That name is too long ({$bytes} of 255 bytes). |
| `files.name.rule.reservedCharacter` | A name can't use # ? % / \\ < > " \| : * or ;. (files-name/3) |
| `files.name.rule.trailingDot` | A name can't end with a dot. (files-name/3: so "." and ".." too) |
| `files.name.rule.reserved` | Names can't start with "~efs". |
| `files.name.rule.character` | This name has a character that isn't allowed (position {$at}). |
| `files.name.rule.space` | A name can't start or end with a space. |
| `files.name.notNfc` | This name isn't in the usual Unicode form, so a name that looks the same could be a different name. It will be saved exactly as typed. |
| `files.rename.review` | Rename {$from} to {$to}. Links to this file keep working. Links that use its old path won't find it there. |
| `files.shownAfter.author` | After this, this view shows {$author}'s {$name} here. |
| `files.shownAfter.none` | After this, nothing is called {$name} here in this view. |
| `files.move.checkedUnderLens` | Checked under this lens: the destination isn't inside this folder. |
| `files.link.lookup` | This link finds whatever is called this here, and can break if it's renamed. |
| `files.move.picker` | Move to… |
| `files.move.review` | Your entry appears in {$folder} for you, for anyone whose lens names you, and for everyone with public on. |
| `files.move.intoSelf` | A folder can't be moved into itself. |
| `files.remove.title` | Remove {$name} from {$folder}? |
| `files.remove.here` | Your {$name} stops appearing here. |
| `files.remove.block` | Remove and block this name |
| `files.remove.blockDetail` | Other people's files called {$name} won't show here either, for anyone whose view puts you first. |
| `files.remove.stays` | The file and its history stay on the network, and anyone with its link can still open it. |
| `files.remove.public` | This removal is itself public. You can restore it. |
| `files.remove.folder` | Items inside it stay inside it. |
| `files.remove.keep` | Keep it |
| `files.remove.yes` | Remove |
| `files.restore` | Restore |
| `files.restore.taken` | Someone else's entry is now called {$name} here. Restoring puts yours back beside it; your lens decides which one shows. |
| `files.removed.toggle` | Show removed |
| `files.notYours` | This is {$author}'s entry. You can rename, move or remove only your own. |
| `files.list.partialEmpty` | Nothing in the first {$count} entries. |
| `files.list.keepLooking` | Keep looking |
| `files.list.empty` | This folder is empty. |
| `files.list.absent` | Nothing is called {$name} in {$folder} now. It may have been renamed or moved. |
| `files.list.masked` | Removed and blocked by someone in your lens. |
| `files.filter.label` | Kind |
| `files.filter.all` / `.folders` / `.files` / `.other` | All / Folders / Files / Other |
| `files.filter.hidden` | {$count} other entries hidden by the filter |
| `files.filter.partialEmpty` | No {$type} in the first {$count} entries. |
| `saves.removed` | Removed |
| `files.pending` | Saving |
| `files.refused.folderAbsent` | That folder isn't there any more. |
| `files.refused.entryAbsent` | {$name} isn't here any more. |
| `files.refused.notRemoved` | {$name} isn't removed, so there's nothing to restore. |
| `files.refused.unknown` | Couldn't plan this ({$code}). |
| `files.refused.leaveOut` | Leave these out and review the rest |
| `files.refused.pathChanged` | The way to that folder changed while you were choosing. Choose the destination again. |
| `files.list.indexPartial` | The network's index hasn't caught up with this folder yet. |
| `files.list.invalid` | This entry can't be read. |
| `files.list.hidden` | {$count} hidden by a block in your lens |
| `files.list.notAFolder` | {$path} is a file, not a folder. |

## What the client needs from the SDK

The shape agreed by the SDK dev and the PM (2026-11-25), all from `@efs/sdk/files`. It's wired only when these exports land.

**Reads:**
- `listFolder(efs, folder, { lens?, kinds?, limit = 50, cursor? })` returns one of:
  - PRESENT `{ rows, skipped { hidden, filtered }, coverage, next?, basis }`;
  - UNKNOWN;
  - INVALID.

  It gives one row per name, by the lens law. `kinds` is any of folder, file, other or invalid. An empty PARTIAL page means keep reading.
- `lookupEntry(efs, { folder, name }, { lens? })` returns one of:
  - PRESENT `{ selected, candidates, conflict }`;
  - MASKED;
  - ABSENT_PROVEN;
  - UNKNOWN;
  - INVALID.

  Candidates come in lens order, each with `firstBound`, and the client chooses the display order.
- `resolvePath(efs, { from: folder, segments })` returns one of:
  - PRESENT `{ target, entry, chain }`;
  - ABSENT_PROVEN or MASKED `{ segment }`;
  - NOT_A_FOLDER;
  - UNKNOWN;
  - INVALID.

  There's no depth cap; it takes one call per segment.

**Writes,** each `PLANNED { parts, review }` for `runSequence`:
- `planCreateFile({ folder, name, content, mediaType?, lens? })` and `planCreateFolder({ folder, name })`.
  - `mediaType` is set only from Upload's checked type, validated with `normalizeMediaType` as it's typed.
  - A new text file sends none.
- `planMoveEntries({ moves: [{ from, to: { folder?, name?, via? } }] })`: a release plus a bind, atomic. Rename is a move with only `name`. `via` (`{ from: FolderRef, segments }`) is required for a folder move; `from` is the start of the view.
- `planRemoveEntries({ entries, hide? })`: releases by default, and `hide` masks (offered only to the place's owner).
- `planHideEntries({ entries })`: "Block this name here" on someone else's entry, offered only to the place's owner (`tags.md`, stage 4b).
- `planRestoreEntries({ entries })`.

**Refusals** are REFUSED `{ refused: [{ index, code }] }`, with nothing planned if any part is refused. Each code has its own copy:

| Code | Copy (proposed) |
|---|---|
| `NAME_TAKEN_MINE` | `files.name.taken.mine` |
| `NOT_YOURS` | `files.notYours` |
| `FOLDER_ABSENT` | "That folder isn't there any more." |
| `ENTRY_ABSENT` | "{$name} isn't here any more." |
| `NOT_REMOVED` | "{$name} isn't removed, so there's nothing to restore." |
| `PATH_CHANGED` | "The way to that folder changed while you were choosing. Choose the destination again." |

`INTO_ITSELF` is a MISUSE, not a refusal. The picker greys those destinations out, so reaching it is a client bug, reported as one.

An unrecognised code is shown as "Couldn't plan this ({$code})", with its raw code, and never as success.

**In every review:**
- `visibleInLens` and `shownInstead`, for a name someone else holds;
- `shownAfter` on remove and move;
- the gas figure.

**Effects:** `files.create`, `files.createFolder`, `files.move`, `files.remove` and `files.restore`, each naming its (folder, name) pairs (shapes under "Pending isn't done"). They drive the per-name "Saving" badges and holds.

**Answers so far** (PM, 2026-11-25; the SDK dev confirms when the exports land):
- **What a row carries:** author, position, kind, Type id and size. Size may sit behind an option if it costs a read per row.
  - A count of other candidates comes only if the page reader gives it cheaply.
  - Otherwise the client calls `lookupEntry` lazily, for visible rows only, to draw the "also: …" marker. A row whose lookup hasn't answered shows no marker yet, never "no others".
- **Lens order belongs to the SDK.** A pure helper applies reader, then the place's owner, then the named lens. The client never splices principals itself.
- **Single-item planners refuse with the same REFUSED shape,** at index 0.
- **"Public" can't be in the lens yet.** It waits for the view-all lists in the contracts release, so the "everyone" switch is shown off and disabled ("Everyone's entries aren't readable on this network yet").

**Not in this shape yet:** `files.placements(object)`, later, for "find it by its permanent link".

## Testing

Each operation is recorded once against the SDK's fixture chain (`pnpm transcripts:record`), and replayed in every browser. Transcripts are never edited by hand.

- **Create a file, then a folder:** each appears with "Saving", then settled, with one send each.
- **Rename:** the object link still opens the file; the old path answers ABSENT_PROVEN with the copy above.
- **Move into another folder:** the entry leaves one listing and joins the other. A folder can't be moved into itself.
- **Remove:** "Keep it" is focused and Escape keeps the entry.
  - Removing takes it out, and the dialog's `shownAfter` line matches what the view then shows: another author's same-named file showing through, or nothing.
  - Restore from the banner brings it back, and "Show removed" lists it.
  - "Remove and block this name" is offered only to the place's owner.
- **Another author's entry:** actions disabled, with the reason.
- **Batch refusals:** a selection with one refused item plans nothing and lists the item with its code's copy. "Leave these out" plans the rest; an unknown code shows raw.
- **Pending rows** come from the effect's (folder, name) pairs: only the touched names show "Saving", and a second operation on a held name waits.
- **`resolvePath` statuses:** NOT_A_FOLDER, MASKED and ABSENT_PROVEN each name their segment.
- **An `invalid` entry** shows as "can't be read", never as a file and never hidden.
- **Filter by kind:** a PARTIAL filtered page shows "Keep looking", never "No folders".
- **Name rules:** each `checkName` rule maps to its message. A mutation check confirms a rule's message is the one shown.
- **Accessibility and layout:** keyboard-only rename (F2, Enter, Escape) and remove; axe in light and dark; 320 px with no sideways scroll.

## Known and accepted

The PM accepted these as they are in the review of the 032f237 re-pin (2026-12-10). No code is planned for them now.

- **The tree checks a node's leaf state when Web Awesome's `wa-collapse` arrives, not when the node was drawn.** A node read as a leaf loses its expander, and that collapse isn't the person's, so the node stays open. A forced re-read landing between the draw and the event could still read as the person closing it.
- **A listing keeps its rows on screen while the same folder is read again.** That includes a Lens change (connecting) and a kind filter change, until the new read answers. Only the rows stay: every write plans through a fresh Lens, built from its own folder (`lensSource` in `folder-requests.ts`).
- **Every move to another folder shows "Reading this folder…" first, Back and Forward included.** A themed folder's Overview clears for that moment too. Before, the folder left behind showed its rows, README and theme under the new folder's name, and the create dialogs targeted it. A per-folder cache is a speed lever for after the demo.

Two rules keep the wrong-folder write from coming back:
- The create controls (New folder, New text file, Upload, and a drop) are offered only while the folder on screen is the one navigation is on.
- Every row dialog plans through its own entry's folder. With nothing ready to plan through, the dialog says so ("This page is still reading…") and never stays silent.
