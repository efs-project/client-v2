# The demo tour

A longer walk through `pnpm demo` than the README's. Each step names the persona to use. The demo chain is fresh on every start, so you can run the tour as often as you like.

Start the demo (it needs Foundry's `anvil` 1.8.3):

```sh
pnpm demo
```

It prints the app's address and links to the places below: a folder, the tag `photos/sunsets`, the word page `sunsets`, Hal Finney's address and an image.

## 1. Read, no wallet needed

- The root lists Guides/, Photos/ and Notes/.
- Open Guides/. Its README.md shows in the Wiki pane.
- Open `getting-started.txt`. It opens in a third pane beside the list. The green check next to its name means its contents matched their published fingerprint. Show details has the fingerprint (SHA-256), the block it was checked at, and the read result.

## 2. Connect a persona

- Click Connect. Under **EFS dev accounts**, pick Satoshi Nakamoto (the "default curator"). No wallet or keys are needed: the local chain signs for the dev accounts, and they exist only there.
- Later, "Switch persona" in the wallet panel changes who you are.

## 3. Files (as Satoshi, in Notes/, which is his)

- Open Add. New folder isn't offered here: a new folder is a path, made at the root or at a shared path.
- Add → New text file. Name it `plan.txt` and choose Write it. Type a line, then Review and save, and Send: one approval. The saves notice reads "Saved · confirming", then "Saved plan.txt" about a minute later.
- Rename it to `plan-v2.txt` from its row: Review, then Send.
- Remove it from its row. The dialog says your plan-v2.txt stops appearing here. After Remove, the listing says "You removed plan-v2.txt from here." with Restore.
- Restore, then Send: it's back.

## 4. A tag (as Satoshi)

- Open `todo.txt`, then Show details, then Tags. It lists `/notes/todo`.
- Choose Tag and type `My Notes`. The dialog says "Saved as /my_notes". Review, then Tag. The pane says "Tagged /my_notes.", and the open Tags list shows it without a reload.
- From that notice, **Open the tag**: `todo.txt` is listed, "tagged by you". (The notice's other link is the word page for `my_notes`.)
- Open `todo.txt` from that list, choose **Remove my tag**, and confirm. Its Tags no longer list `/my_notes`.

## 5. A file at an address (as Satoshi)

- Open Hal Finney's address (the link the demo printed). Satoshi's `welcome.txt` is there, marked "yours".
- Add → New text file `hello-hal.txt`, and save it. It's listed there as "yours".

## 6. Kind filters

- At Hal's address, open the filter menu and choose Folders. It shows `music` and `photos`, and says "3 other entries hidden by the filter".
- Open the tag `photos/sunsets` and its **Tagged** tab. Set Kind to Folders: nothing is listed, and it says "2 other entries hidden by the filter", never "nothing tagged".

## 7. Whose curation applies (on `photos/sunsets`, Tagged tab)

- As Satoshi, under the title: "Names, synonyms and hidden tags from: you". The title reads "Everything tagged /photos/Sunset photos": "Sunset photos" is Satoshi's name for the tag.
- Switch persona to Hal Finney. The line reads "from: you, Satoshi Nakamoto", and the tag is still called "Sunset photos".

## More to try

- **Unfiltered**, on `photos/sunsets`: `getting-started.txt` shows "1 of 2 say it applies". That is Wei Dai's stray tag, which Satoshi said "not this" to.
- **The word page `sunsets`** (the link the demo printed): "2 places use it", the plain tag `/sunsets` first, then `/photos/sunsets`.

`tests/e2e/mvp-tour.spec.ts` walks steps 3 to 7 in this order (replayed in three browsers, and on a live local chain in CI).
