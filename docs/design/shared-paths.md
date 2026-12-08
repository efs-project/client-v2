# Shared paths and one view model: what changes in the client (analysis)

**Analysis, not a design. 2026-12-08, client-v2 dev, for the PM to merge with the chain and SDK analyses.**

Sources:
- James's direction (planning 3b2daca): `Designs/efsv2/owner-rulings.md`, and
  `Brainstorms/2026-12-08-folder-tag-community-space.md` "Later the same night".
- His answers the same night (planning fc29c6a, "Answers on the shared-paths model"):
  - normal tags have no name;
  - shared folders can't be renamed or moved, only aliased;
  - folders are "some kind of typed thing made from a tag or our type system", with an options paper to come;
  - file names are open (a name tag on the file, or a name on the attachment);
  - a community's vote is data its lens attests to a path (for the demo, the Humanode community DAO's address
    goes in the default lens list).

- His later answers (planning 7351a02, "Layers, names per folder…"), which this page follows where they differ
  from the first reading:
  - **keep the layers apart**: the data model, then tags, then app concepts (files and folders), then complex
    apps. `/clouds/` lists everything tagged clouds, of any kind, not just files and folders;
  - **a folder is a typed item attached to a path**, and it may be empty;
  - **names are per folder, with an optional global name**, shown through a hierarchy like address names
    (ENS > EFS name > raw address). The bytes live on their own and are linked from elsewhere;
  - **"Save my view": both** this device (each device needs its own) and the chain (the person's default);
  - **the default lens list is part of the web client**, and a person can save their own to the chain to fill
    new devices;
  - **settings load through two cascades** (`loadConfig`): by source, this device and then the chain; on the
    chain by place, the deepest folder first and up to the root; at each place, each lens author in order. The
    first setting found wins.

Nothing here is built. Where an open question changes the client, this page says so.

Reading of the model used here (the PM's version 1, as James has since refined it):
- every folder is a shared path that nobody owns, and a folder is a typed item attached there;
- putting a file in a folder attaches it there, with a name for that folder and its author recorded;
- a config found through loadConfig (this device, then up the path through the lens) decides what a path shows.

## 1. What in the client assumes owned folders

The client's unit of place is `FolderRef = { directory, owner }`. A directory record only its creator can publish.
Almost everything below follows from that one type.

| Where | The assumption | Under shared paths |
|---|---|---|
| `folder-model.ts` `rootFolder`, `placeLens` | The realm root is the deployment's directory and its root principal. A folder is listed through `efs.lens.place({ reader, owner, base })`: **the folder's creator is spliced in after the reader**. Used by the listing, Overview, README, tree, trail, poll and the save dialog's write Lens. | No owner to splice. The place Lens becomes reader → (the address, for a path under an address) → base, with "everyone" last when on. One change in `placeLens`, but every caller's tests and transcripts move. |
| `object-kind.ts`, `target.ts` | A folder is opened by its **object link** `~efs/o/<directory id>`; the URL is replaced with that link ("rename-proof"). Path links `~efs/o/<folder>/<name>…` start from a folder id. | A folder's link *is* its path (`#/humanode/projects/`). Object links stay for files only (the permalink, point 5). `openObject`'s folder branch, the URL rewrite and the path-link walk go. This lands with plan B's URL work. |
| `navigation.ts`, `folder-trail*.ts`, `views.ts` | The trail starts at the realm root or at a home, and is walked back up by names to find a folder's breadcrumb. | The path *is* the breadcrumb: each prefix is a link. The trail state and its walk-up (`folder-trail-state.ts`) mostly go. That's a simplification. |
| `tree.ts` | The tree lists folder entries under the root, and shows homes as top nodes (`kind: 'home'`). | The tree lists sub-paths, read through the place Lens. Whether homes stay top nodes depends on James's question 1 (an address path is "an ordinary path"). |
| `folder-requests.ts` `planCreateFolder` (New folder) | **New folder publishes a directory record owned by the writer**, then an entry naming it. | **A folder is a typed item attached to a path, and may be empty** (James, 7351a02). "New folder" attaches one folder item at `<path>/<name>`, which is one send, as today, but with no owner. Whose folder items show at a path is the Lens's choice, like any attachment. |
| File names (listing rows, the editor's "name", duplicate checks, `names.ts`) | Every entry has a byte-exact name in its folder, and one name per author per folder. | **Names are per folder, with an optional global name** (James, 7351a02; the data model is open). A row shows the name this folder gives the item, else its global name, else a short id, the way authors show ENS > EFS name > address. One function owns that order, beside `authorLabel`. Two authors' names at one path: the Lens picks, and everyone shows all, as today. In a tag view such as `/clouds/`, an item may have no name there, so the row shows its global name or a short id. |
| Rename, move, remove (`folder-save.ts`, `file-operations.md`) | Renaming or moving a folder re-points one entry at the same directory record; its contents travel with it. | **Ruled: a shared folder can't be renamed or moved, only aliased** (or its files attached again at the new path). Folder Rename and Move leave the actions menu for folders; an "Alias this folder" action replaces them once the chain has aliases. Removing and restoring your own attachments stays, since attachments are per author. With names per folder (below), renaming a file is changing the name you give it in this folder, and moving it is attaching it elsewhere and removing your own attachment here. The data model for that is still open. |
| `poll-model.ts`, `view-model.ts` | The poll is **the folder's own entry** `view.poll.json`, read in the folder's place Lens: "whoever curates the folder's default view publishes it". Theme paths are resolved from the poll's folder. | The config in effect names its poll, and both come from a Lens author such as the community DAO (§2). Everything a config names is read pinned to that author. |
| `boot/main.ts`, `efs.config.json` `home` (start route, on main as 508541e) | The bare address opens a configured link: today an object link to Editor A's "Humanode projects" folder. | `home` becomes a path (`#/humanode/`). The config code doesn't change, only its value and the docs. |
| Settings `plainView` keys (`platform/settings/model.ts:144`) | "Plain view" is remembered per **directory id** (`0x<64>`) or `home:<address>`. | Keyed per path id. A stored-settings migration: old keys are dropped, with no error. |
| `object-kind.ts:89` "a file's own place" (you, its creator, the Lens) | A file with no version in the Lens is read in its creator's place. | Unchanged: files keep authors. |
| `topic.ts`, `topic-model.ts`, `attach-notice.ts` | **Already the target shape**: topics and address paths are places nobody owns, read with `topicItems` through `lens.place`, with Lens and public tiers, and "your entry appears at … for anyone whose view includes you". | This is the code to grow from. Keeping James's layers apart: the tag view (`/clouds/`, every item of any kind) is the lower layer. The File Browser's folder view is an app on top, a default config that filters to files and folders. It never redefines what a tag lists. |
| Seed (`tools/seed`, both packs) | Top-level folders live in each curator's home (`{ kind: 'home' }`), and `do: folder` steps create directory records. | The seed attaches to paths. The Humanode library moves to `/humanode/…`, which James's model wants anyway. |
| e2e | About two-thirds of the 35 e2e specs browse folders (rows, the tree, the breadcrumb, `#/r/testnet/` links), and their transcripts record the folder reads. | Re-recorded slice by slice. This is the biggest single cost, but it is mechanical. |

## 2. How a config-driven view would work

**Resolution: `loadConfig(key, P)`, James's two cascades (7351a02).** The first setting found wins:
1. **This device** (the client's own layer): the settings record, keyed by network, config key and path, saved
   by "Save on this device". It cascades up the path like the chain does, so a device view saved at `/humanode/`
   also covers `/humanode/projects/`.
2. **The chain** (the SDK's cascading loadConfig): at P, then each parent up to the root. At each place, each
   author in the reader's Lens, in order: the reader first, so "Save as my default" (on chain) beats the
   community's, then the others, such as the Humanode community DAO.
3. **Everyone's**, when "everyone" is on, **only after the whole walk finds nothing from any Lens author** (PM's
   interim call, 2026-12-08, until James rules in the tag talk). A stranger's config at `/humanode/` never beats
   a Lens author's at the root. This is for config keys: anything that changes how a place looks or behaves
   (view, lens list). Data reads keep "everyone" per place, as today: it fills names no Lens author has.
4. **The client's built-in default.**

Consequences for the client:
- **A config is inherited downward.** A theme set at `/humanode/` themes its sub-folders unless a deeper one is
  set. The source line names the place it came from: "View: Humanode community's choice, set at /humanode/".
- **The device layer is the client's own code**, alongside today's `plainView` record (which becomes one of
  its keys). It never syncs anywhere. Settings → Data exports and imports it, as today.
- **The default lens list is part of the web client** (James). It is a client default, overridable by a
  person's on-chain default lens list (read through the same loadConfig) and then by this device's. The
  deployment's `efs.lens.default` stays the chain's own fallback. Which one the site's `efs.config.json` may
  set is a small call for the PM.

The SDK resolves this, not the client (§3). It answers `{ source: 'yours' | 'place' | 'everyone' | 'default', revision?, settings }`, so the page can say where the view came from. For example: "View: chosen by the community vote · Use the plain view", or "Your view · Reset".

**When the config and poll come from a lens entry, not a folder owner** (James's Q3). `/humanode/` is a normal
folder unless the reader's Lens includes the Humanode community DAO (in the demo it does, through the default
lens list):
- **Which config.** The DAO attests a config at `/humanode/`. Read through the Lens, the DAO is the first author
  there with one, so step 2 picks it. A reader whose Lens doesn't include the DAO gets step 3 (if everyone is on)
  or the default: a plain folder, as James said.
- **The poll is named by the config, not found by a file name.** The config says
  `"poll": { "revision": "<link>" }`, the DAO's poll at that path. Its choices are other configs. The vote
  panel appears only when the config in effect names a poll, and the poll's winner becomes the config shown.
  Today's well-known `view.poll.json` in the folder's own place goes.
- **Whose files a config may use.** Today a theme path is read "in the poll's Lens". With shared paths, anyone
  can attach `themes/paper.css` at `/humanode/`, so a path read through the reader's Lens could swap in a
  stranger's stylesheet under the DAO's choice. So everything a config names (theme, images, the poll, the
  choices) is read **pinned to the config's own author**: a Lens of just that author, or by revision link.
  The SDK's view resolution should return that author.
- **What the page says.** The chrome outside the themed area says where the view came from and who chose it:
  "View: Humanode community's choice (community vote)", "Your view", "Everyone's most-used view" or "Default
  view". The author is named the way addresses are named everywhere else (their label in your view, else the
  short address), never as an owner of the folder.
  - When the view came from the Lens, the people who could change it are the ones the Lens names, so a voter
    sees the gate label and their own vote, as today.
  - "Plain view" stays one press away.
  - When the reader's Lens has no view there but the public tier does, the page can offer "Others' views here:
    Humanode community" to try for this visit. It is never applied by itself.
- **The demo.** The seed gains the "Humanode community" account. It publishes `/humanode/`'s config, the three
  choices and the poll. The client's default lens list gains its address (James: the list is part of the web
  client).
  - **Still open in his own words:** how a place is associated with a community's address beyond the demo.
    The client shows whatever the Lens yields, so it doesn't depend on that answer.

**The config file grows from theme to layout.** `efs-view/1` already reserves `panes`. A sketch:

```json
{ "schema": "efs-view/1",
  "theme": "themes/paper.css",
  "panes": [
    { "pane": "overview", "readme": "README.md" },
    { "pane": "entries", "types": ["file", "folder"], "sort": "name", "layout": "list" },
    { "pane": "preview", "details": "collapsed" } ] }
```

- **Panes come only from the client's registry** (overview, entries, preview; later tags, poll, a feed). A config picks and orders them and sets their options; it never carries code or markup. Unknown panes and fields are skipped with a quiet note. A config that fails to parse means the default, as a broken theme means the plain view today.
- **Overview, Entries and Preview become registry panes** that the pane host lays out from the config. The host already takes per-app shares (`AppMount.shares`), and the themed folder already resizes the panes. Today's layout becomes the built-in default config, so nothing changes for a path with no config.
- **Folder view, tag view and community view are configs**:
  - folder view: entries `types: ["file", "folder"]`, sorted by name;
  - tag view: all types, newest first;
  - community view: a theme, plus the poll pane.
  The top-left apps menu can list them as presets.
- **Feedback 1 and 2 fit inside this.** The icon view is `layout: "icons"`, and "Show details" is the Preview's `details` option. I'd build both as pane options now, so they don't have to be redone.
- **Saving a view: both, ruled** (7351a02). "Save on this device" is free, private and per device (phone,
  tablet, TV each their own). "Save as my default" writes the person's view on chain: one send, public, read
  through anyone's Lens that includes them, and used by their new devices. The review says it is public. A
  curator's or community's view is the same act from their account.
- **The same untrusted-input rules as themes apply**: byte caps, schema check, no URLs except EFS paths, and source shown in chrome outside the themed box.

## 3. What the client needs from the SDK

1. **A path reference in place of `FolderRef`**: path words in, id out (the words' casefold, per the tag ruling), with the byte-exact versus casefolded clash settled (the PM's engineering question; it's chain and SDK).
2. **`listPath(path, { lens, kinds, cursor })`**: the attachments under the path by name (per author, Lens-decided, plus the public tier) and its sub-paths, with the page law and coverage the listing already depends on (COMPLETE, PARTIAL, UNKNOWN). Ideally it is the same read as `topicItems`, so tag and folder views can't disagree.
3. **`lens.place` without an owner**: reader → the address for an address path → base, with everyone last. The client never splices principals (rule 4 holds).
4. **Link grammar**: path links as the readable folder form, object links for files only, parse and build in the SDK. This merges with plan B and the f333cec re-vendor.
5. **A cascading `loadConfig(key, path, { lens, everyone })`** (the SDK dev is turning `readView` into this): the
   chain side of §2, up the path and through the Lens at each place, returning the setting, the place it was
   found at and its author, so the client can pin a config's files to that author and say where it came from.
   The poll is found the same way (`openPoll` and `pollResult` on what it returns). The client adds only the
   device layer in front, and never re-implements the chain order.
6. **Planners**:
   - attach a file at a path under a name (today's create-file, with a path parent);
   - remove or restore your own attachment;
   - a person's own setting at a path ("Save as my default"; the default lens list is one such setting);
   - a folder item attached at a path (empty folders are allowed).
7. **Already queued, unrelated**: a per-attempt gateway event (`onAttempt`), so `gateway-activity.ts` can go.

## Size, roughly

These are my estimates, made before the data model for names and folder items is settled. The device layer
of loadConfig adds about a day to the config work.

Once the SDK has items 1–5, the client side is about 4–6 days:
- the place and link changes, 1–2 days;
- the pane registry and config-driven layout, 1–2 days;
- the seed and e2e re-records, 2 days.

Feedback 1 and 2 fold into the pane options instead of being built twice. I'd hold feedback 1 and 2 until this is ruled, and do 3 and 4 (Connect, the deployer account) first, since they don't touch places.
