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

- His correction (planning 366e175): **"Data and config are different."** Settings are checked against a fixed
  list (the reader's address, then the "OS maintainer" address, then the EFS defaults), never the Lens and
  never "everyone". The device-then-chain and walk-up-the-path parts stand. It replaces the PM's interim
  "everyone" rule (Decisions.md 555229f) and its correction.
- The PM's working defaults (planning a867241, `Reviews/2026-12-08-shared-paths-options.md`, "Working
  defaults"): the lens list and a place's community are settings from that fixed list; a folder's look is data
  read through the resulting lens; the OS maintainer is the address in `efs.config.json`. §2 is built to them.

Nothing here is built. Where an open question changes the client, this page says so.

Reading of the model used here (the PM's version 1, as James has since refined it):
- every folder is a shared path that nobody owns, and a folder is a typed item attached there;
- putting a file in a folder attaches it there, with a name for that folder and its author recorded;
- settings found through loadConfig (this device, then up the path, checking the fixed list at each place)
  decide the lens, and a folder's look is data read through that lens (§2, the PM's working defaults).

## 1. What in the client assumes owned folders

The client's unit of place is `FolderRef = { directory, owner }`. A directory record only its creator can publish.
Almost everything below follows from that one type.

| Where | The assumption | Under shared paths |
|---|---|---|
| `folder-model.ts` `rootFolder`, `placeLens` | The realm root is the deployment's directory and its root principal. A folder is listed through `efs.lens.place({ reader, owner, base })`: **the folder's creator is spliced in after the reader**. Used by the listing, Overview, README, tree, trail, poll and the save dialog's write Lens. | No owner to splice. The place Lens becomes reader → the place's community (`efs/community`, a setting; for a path under an address, the address) → base, with "everyone" last when on. One change in `placeLens`, but every caller's tests and transcripts move. |
| `object-kind.ts`, `target.ts` | A folder is opened by its **object link** `~efs/o/<directory id>`; the URL is replaced with that link ("rename-proof"). Path links `~efs/o/<folder>/<name>…` start from a folder id. | A folder's link *is* its path (`#/humanode/projects/`). Object links stay for files only (the permalink, point 5). `openObject`'s folder branch, the URL rewrite and the path-link walk go. This lands with plan B's URL work. |
| `navigation.ts`, `folder-trail*.ts`, `views.ts` | The trail starts at the realm root or at a home, and is walked back up by names to find a folder's breadcrumb. | The path *is* the breadcrumb: each prefix is a link. The trail state and its walk-up (`folder-trail-state.ts`) mostly go. That's a simplification. |
| `tree.ts` | The tree lists folder entries under the root, and shows homes as top nodes (`kind: 'home'`). | The tree lists sub-paths, read through the place Lens. Whether homes stay top nodes depends on James's question 1 (an address path is "an ordinary path"). |
| `folder-requests.ts` `planCreateFolder` (New folder) | **New folder publishes a directory record owned by the writer**, then an entry naming it. | **A folder is a typed item attached to a path, and may be empty** (James, 7351a02). "New folder" attaches one folder item at `<path>/<name>`, which is one send, as today, but with no owner. Whose folder items show at a path is the Lens's choice, like any attachment. |
| File names (listing rows, the editor's "name", duplicate checks, `names.ts`) | Every entry has a byte-exact name in its folder, and one name per author per folder. | **Names are per folder, with an optional global name** (James, 7351a02; the data model is open). A row's name follows the order already specified (`Reviews/2026-11-25-tag-model-spec.md` §3.7: the tagger's name, the creator's, the first from the lens, then type and short id), with **this folder's name for the item first**, then its global name in the creator's place. One function owns that order, beside `authorLabel`, and serves folders and topics alike. Two authors' names at one path: the Lens picks, and everyone shows all, as today. In a tag view such as `/clouds/`, an item may have no name there, so the row shows its global name or a short id. |
| Rename, move, remove (`folder-save.ts`, `file-operations.md`) | Renaming or moving a folder re-points one entry at the same directory record; its contents travel with it. | **Ruled: a shared folder can't be renamed or moved, only aliased** (or its files attached again at the new path). Folder Rename and Move leave the actions menu for folders; an "Alias this folder" action replaces them once the chain has aliases. Removing and restoring your own attachments stays, since attachments are per author. With names per folder (below), renaming a file is changing the name you give it in this folder, and moving it is attaching it elsewhere and removing your own attachment here. The data model for that is still open. |
| `poll-model.ts`, `view-model.ts` | The poll is **the folder's own entry** `view.poll.json`, read in the folder's place Lens: "whoever curates the folder's default view publishes it". Theme paths are resolved from the poll's folder. | The look in effect (`efs/view`, data through the place Lens) names its poll, and both come from a Lens author such as the place's community (§2). Everything a look names is read pinned to that author. |
| `boot/main.ts`, `efs.config.json` `home` (start route, on main as 508541e) | The bare address opens a configured link: today an object link to Editor A's "Humanode projects" folder. | `home` becomes a path (`#/humanode/`). The config code doesn't change, only its value and the docs. |
| Settings `plainView` keys (`platform/settings/model.ts:144`) | "Plain view" is remembered per **directory id** (`0x<64>`) or `home:<address>`. | Keyed per path id. A stored-settings migration: old keys are dropped, with no error. |
| `object-kind.ts:89` "a file's own place" (you, its creator, the Lens) | A file with no version in the Lens is read in its creator's place. | Unchanged: files keep authors. |
| `topic.ts`, `topic-model.ts`, `attach-notice.ts` | **Already the target shape**: topics and address paths are places nobody owns, read with `topicItems` through `lens.place`, with Lens and public tiers, and "your entry appears at … for anyone whose view includes you". | This is the code to grow from. Keeping James's layers apart: the tag view (`/clouds/`, every item of any kind) is the lower layer. The File Browser's folder view is an app on top, a default config that filters to files and folders. It never redefines what a tag lists. |
| Seed (`tools/seed`, both packs) | Top-level folders live in each curator's home (`{ kind: 'home' }`), and `do: folder` steps create directory records. | The seed attaches to paths. The Humanode library moves to `/humanode/…`, which James's model wants anyway. |
| e2e | About two-thirds of the 35 e2e specs browse folders (rows, the tree, the breadcrumb, `#/r/testnet/` links), and their transcripts record the folder reads. | Re-recorded slice by slice. This is the biggest single cost, but it is mechanical. |

## 2. How a config-driven view would work

**Built to the PM's working defaults** (planning a867241, "Working defaults", the PM's synthesis of James's
statements that night, for him to confirm; none is a ruling yet). One chain of trust:
settings decide the lens, and the lens reads the look.

**1. Settings: `loadConfig(key, P)`, from a fixed list** (James, 366e175: "Data and config are different").
The first setting found wins:
1. **This device** (the client's own layer): the settings record, keyed by network, config key and path, saved
   by "Save on this device". It cascades up the path like the chain does, so a device view saved at `/humanode/`
   also covers `/humanode/projects/`.
2. **The chain**: deepest folder first, up to the root. At each folder only three authors count, in order: the
   user, the **OS maintainer**, the EFS defaults. Depth comes first: a setting at `/humanode/` beats one at the
   root, whoever of the three set it. That is safe because the maintainer already ships the code the user runs.
   The fixed list keeps strangers out, and the order within it is a courtesy. The user can override at any folder.
3. **The client's built-in default**, when the walk finds nothing.

Never the lens, never "everyone". The walk keeps the three rules of James's "Settings inherit down a path"
(`Ideas.md`, 2026-11-25), on the chain and in the device layer alike:
- **An unreadable level stops the walk.** If `/humanode/` can't be read (a dead RPC, a refused read), the
  answer is UNKNOWN for that level, and the UI says so: "Couldn't read this folder's settings · Try again". It
  never falls through to the root's theme, community or lens list (the silent-absence bug class; a config read
  is stricter than browsing, `Designs/efsv2/lens-read-gotchas.md`).
- **A child can block inheritance.** A setting at a folder may say "don't inherit this key from above", and the
  walk stops there with the built-in default.
- **Path-first or trust-first is per kind of setting**, still open with James. The working default above is
  depth first. The client takes the order from the SDK's answer per key, so either drops in.

**The OS maintainer** is named by the site (the address in `efs.config.json`; locally the deployer, which
`pnpm dev` and `demo:humanode` write into the generated config). Its settings are **defaults only**. James wrote
in August that a configuration's author must not become "permanent infrastructure or authority for its users"
(`Designs/web-client-os/system-profiles-and-generations.md`). So Settings shows the maintainer's address, and the
user can replace it with another or remove it. Removing it leaves the user's own settings, then the EFS defaults.
The choice is a device setting, never written for them on chain.

**2. Two settings feed the lens.**
- `efs/lenslist`: the reader's base list (theirs, else the maintainer's, else the client's default list).
- `efs/community`: an address that belongs to a place, **spliced into the lens right after the reader**, the way
  an address is on its own page (ruled 2026-11-25). Because it is a setting, it applies to everything below the
  place too. The maintainer says `/humanode/` belongs to the Humanode community, and the user can say otherwise.
  This answers James's "how we know /humanode/ is associated with the DAO address".

So the place lens at P is: reader → P's community (if any) → the base list, with "everyone" last when on.
A stranger can't put themselves into anyone's lens: both inputs come from the fixed list.

**3. A folder's look is data** (`efs/view`: theme, panes, the poll), read through that lens with the same walk up
the path: the reader's saved view, then the community's, then a public one **only if the reader asks** ("Show a
public view for this folder?", for this visit), then the app's default. Two guards:
- **A look can never change whom the reader trusts.** It can't set `efs/lenslist` or `efs/community`; those
  come only from the fixed list.
- **Everything a look names is read from the look's author only.** That covers the theme, images, the poll and
  its choices, read by a lens of just that author or by revision link. Anyone can attach `themes/paper.css` at
  `/humanode/`, so a path read through the reader's lens could swap a stranger's stylesheet in under the
  community's choice. The SDK's view read returns the author.

Consequences for the client:
- **The poll is named by the look, not found by a file name.** The look says `"poll": { "revision": "<link>" }`.
  Its choices are other looks, and the vote panel appears only when the look in effect names a poll. Today's
  well-known `view.poll.json` in the folder's own place goes.
- **What the page says.** The chrome outside the themed area says where the look came from and who chose it:
  "Your view · Reset", "View: Humanode community's choice (community vote)", "A public view, shown because you
  asked", "Default view". The author is named the way addresses are named everywhere else (their label in your
  view, else the short address), never as an owner of the folder. A voter sees the gate label and their own
  vote, as today. "Plain view" stays one press away.
- **A lens in a link is the sender's suggestion, never the reader's trust** (`Designs/efsv2/lens-spec.md` §8:
  a View can't carry trust, and URL parameters may narrow or decorate, never loosen). A link with `?lens=`
  (or v1's `?lenses=`) opens as "Viewing as <sender>'s suggested view · Use my view", for this visit. It is
  never saved into the reader's lens list without a click ("Add these people to my lens…", a reviewed
  setting). Today's client reads a link's `?lens=` as the whole lens for that view, never saved and never
  carried into copied links. The words and the narrowing rule are the change.
- **Settings shows where trust comes from** (my proposal): the OS maintainer's address, and for this place, its community and
  which of the three set it, with "Use another community here" saving the user's own `efs/community`.
- **The device layer is the client's own code**, alongside today's `plainView` record (which becomes one of
  its keys). It never syncs anywhere. Settings → Data exports and imports it, as today.
- The deployment's `efs.lens.default` stays the chain's own fallback for data reads with no lens at all.
- **The demo is not a cheat.** The seed gains the "Humanode community" account. It publishes `/humanode/`'s
  look, the three choices and the poll. The maintainer (the deployer, locally) sets `efs/community` at
  `/humanode/` to that account. Putting the community in the client's default lens list stays the fallback.
- **Dec 15 is a thin local slice** of this, with today's build as the fallback (PM).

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
  through anyone's Lens that includes them. The review says it is public and permanent. A
  curator's or community's view is the same act from their account.
- **A new device and the chain's settings: open with James.** The active client design says an on-chain
  profile "becomes effective only through an exact local import/activation decision", and that a private local
  overlay is required (`Designs/web-client-os/architecture-and-modules.md`). James said that night that a saved
  lens list fills new devices automatically, and the PM has asked him which he means. The client is written so
  either drops in:
  - the device layer is that private overlay, and always wins;
  - the chain layer is read either way. On a device with no device settings yet, the client either applies it
    (automatic), or first shows one banner, "Use your saved settings? Your lens list and views from <you> ·
    Use them · Not now", and applies them on the click (the activation decision). The choice is kept on the
    device. One flag decides which.
- **The same untrusted-input rules as themes apply**: byte caps, schema check, no URLs except EFS paths, and source shown in chrome outside the themed box.

## 3. What the client needs from the SDK

1. **A path reference in place of `FolderRef`**: path words in, id out (the words' casefold, per the tag ruling), with the byte-exact versus casefolded clash settled (the PM's engineering question; it's chain and SDK).
2. **`listPath(path, { lens, kinds, cursor })`**: the attachments under the path by name (per author, Lens-decided, plus the public tier) and its sub-paths, with the page law and coverage the listing already depends on (COMPLETE, PARTIAL, UNKNOWN). Ideally it is the same read as `topicItems`, so tag and folder views can't disagree.
3. **`lens.place` without an owner**: reader → the place's community (from `efs/community`; the address for an address path) → base (`efs/lenslist`), with everyone last. The SDK composes it from the settings read; the client never splices principals (rule 4 holds).
4. **Link grammar**: path links as the readable folder form, object links for files only, parse and build in the SDK. This merges with plan B and the f333cec re-vendor.
5. **A cascading `loadConfig(key, path, { authors })`**: settings, deepest folder first, checking at each folder
   only the fixed list `authors` (the user, the OS maintainer, the EFS defaults; never a lens, never
   "everyone"). It returns the setting, where it was found and who set it. `efs/lenslist` and `efs/community`
   are its first two keys. The client adds only the device layer in front, and never re-implements the order.
6. **A view read (`readView`, grown from today's)**: `efs/view` through the place lens, the same walk up the
   path, the public tier only when the client asks for it. It returns the look and its author, so everything
   the look names is read from that author. The poll is found from it (`openPoll` and `pollResult`).
7. **Planners**:
   - attach a file at a path under a name (today's create-file, with a path parent);
   - remove or restore your own attachment;
   - a person's own setting at a path (`efs/lenslist`, `efs/community`) and their own look (`efs/view`, "Save as my default");
   - a folder item attached at a path (empty folders are allowed).
8. **Already queued, unrelated**: a per-attempt gateway event (`onAttempt`), so `gateway-activity.ts` can go.

## Size, roughly

These are my estimates, made before the data model for names and folder items is settled. The device layer
of loadConfig adds about a day to the config work.

Once the SDK has items 1–6, the client side is about 4–6 days:
- the place and link changes, 1–2 days;
- the pane registry and config-driven layout, 1–2 days;
- the seed and e2e re-records, 2 days.

Feedback 1 and 2 fold into the pane options instead of being built twice. I'd hold feedback 1 and 2 until this is ruled, and do 3 and 4 (Connect, the deployer account) first, since they don't touch places.
