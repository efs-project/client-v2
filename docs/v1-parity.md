# v1 Explorer → client-v2 parity (2026-12-04)

v1 = contracts `packages/nextjs` at main 5ebb75d. v2 = client-v2 main c20794d. Three independent read-only audits (files and writes; lenses, tags, filters and identity; everything else), merged. Their key claims were checked against v2's code: the listing builds its lens from placeLens only, the title was fixed "EFS", planAddLocation is unused, and a 4902 only says "add it in your wallet".

The PM's own sweep is planning `Reviews/2026-12-04-v1-v2-parity-matrix.md` (839a29e). It matches this one; the items it adds are folded in below (L1, and the additions to F2 and F5).

Sizes: **S** under a day, client only. **M** a few days, or needs an SDK addition. **L** needs contracts, an owner ruling, or a new subsystem.

## Already at parity, or past it (no work)

- **Uploads:** one file on-chain (drag and drop beyond v1); the MIME type taken from the bytes; external links read back before linking (ipfs, ar, bzz, https); Swarm read and upload.
- **Folders:** create, rename and move (beyond v1); reviewed remove; restore; Block/Unblock (whiteouts, beyond v1); folder tree.
- **Files:** Versions (beyond v1); editing any text file; preview of image, SVG, audio, video, text and binary; the wiki page (wiki.md, else README.md) in the Wiki.
- **Lenses and tags:** default lens; add a tag; remove my tag (plus "Not this"); tags shown on an item; address as a place; who wrote what (beyond v1).
- **App:** deep links carrying the realm; back and forward; bad links; wrong-network switch; dev personas; network choice without a wallet; own RPC and gateway lists (beyond v1); themes and phone layout; a11y (beyond v1); transaction feedback (beyond v1); gas named when funds are short.

## Differs on purpose (cited ruling)

- **On-chain cap:** about 1 MB; larger files are linked (D3/D13).
- **Fingerprint:** required, and made from a local file (D13).
- **Links:** object links (D12).
- **Removing a folder:** removes only its entry (file-operations.md).
- **Tags:** numbers are T-4 (0 applies, −1 "not this"); names fold with NFKC_Casefold (ruled, but the SDK still uses the interim ASCII fold).
- **EAS explorer:** EAS must re-earn inclusion.
- **Faucet and chain list:** for now, local chain only (Decisions.md:65); operator config.
- **ETH price:** no outbound request without approval.
- **System filter (T8):** v2 has no hidden `system` account the way v1 does, so there is nothing to filter (PM, 2026-12-04). If James wants it later, it's an S.

## Gaps

| # | Gap | v2 today | Size | Needs |
|---|---|---|---|---|
| F1 | New version of any file by re-upload | text files only, via the editor; an upload to a taken name is refused | S | client (planEditFile takes bytes). Built (S): "Upload a new version" in the Preview of a file opened by its object link. The picked file is reviewed in the upload dialog (on chain, linked, or Swarm), held per file while unconfirmed; the review warns when this view shows another version first; a newer version than the one on screen (BASE_CHANGED) is told, with nothing to send. v1-eyes gaps (2026-12-05): the review says whose file it is and who sees the new version; "Earlier revisions" lists what a version was before (revisionHistory); the count reads "Versions · N people" |
| F2 | Add a mirror/location to an existing file, and a read-only list of its locations | Built (2026-12-05): "Other locations" in the Preview (otherLocations, in the order a read tries them, with coverage and marks) and "Add a location" (planAddLocation through the link step: the revision's fingerprint, the address read back once) | S (upper) | client |
| F3 | File name, type and a named download in the Preview | no name; download is efs-<sha> | S | client. Built: the name is the one the file was listed under in this tab ("Listed as"; a file's name is its folder entry's, never its link's), kept current when a listing shows it renamed |
| F4 | Markdown rendered in the Preview | plain text | S | client. Built: by name (.md, .markdown) or a declared text/markdown; the README's subset and link rules (only https: and EFS object or revision links are links) |
| F5 | Write or Edit the README from the Overview, with a markdown preview while editing | no button | S | client. Built: "Write the wiki page" (the Add menu, the Overview and the empty Wiki: one writer, `wiki-write.ts`) writes wiki.md in the folder (James, 2026-12-13; no media type; offered only once every page is read and neither wiki.md nor README.md is there); "Edit wiki page" opens the editor on whichever the Wiki shows, once it is read; Show formatted in the editor. Known limitation (PM ruling 2026-12-04: no media type, since a declared type adds a descriptor, +0.73–0.79M gas per README on prague and several times that on Amsterdam): an untyped README downloads when opened by a raw web3:// object link outside the client; path links show it once the gateway knows .md (contracts asked for `md` → `text/markdown; charset=utf-8`) |
| F6 | Previous/next file and fullscreen | missing | S | client + feature-policy row |
| F7 | Change a file's MIME type later | can't | S | client (planEditFile mediaType) |
| F8 | "Go to" field / paste a link in the address bar | breadcrumbs only | S (paste a link); M (ENS) | client; SDK for ENS |
| F9 | web3:// in the link step | reads web3://, can't link one | S | PM widened D13 (2026-12-04): current network's chain only (web3ChainId; another chain refused with the SDK's reason), fingerprint still required, no default RPC. Built (S): web3:// is one of the link step's schemes, said to be read through the person's RPC endpoints; the read-back checks it on this network's chain; another network's (the SDK's UNSUPPORTED_LOCATOR) is refused in words of its own, with no "Link it without checking" and no "Check again"; one this network doesn't serve (UNAVAILABLE) offers "Check again" but never "Link it without checking" (PM: everyone reads it from the same contract); no chain id or an ENS host is refused as typed (the SDK's checkLocator) |
| F10 | Add an on-chain copy to an existing file | missing | M | SDK |
| F11 | List every mirror (all publishers) | Built with F2: Other locations lists every publisher's; someone outside your Lens is listed only for a carrier address (ipfs://, ar://, bzz://) | M | SDK export (otherLocations) |
| F12 | Find a moved or removed entry by its permanent link | partial | M | SDK files.placements |
| F13 | Several files at once | refused with a note (as in v1) | M | SDK batch planner |
| F14 | Remove your own mirror | v2 erases nothing | L | contracts + owner |
| F15 | Redirects / symlinks | missing in both (aliases deferred, C9) | L | contracts |
| F16 | Custom properties | missing (C5; D8 held) | L | contracts, SDK, owner |
| F17 | PDF and sandboxed HTML preview | PDF in the browser's own viewer on desktop, and drawn by pdf.js in a sealed frame where there is none and on every touch screen (2026-12-15); HTML through the game player (`docs/design/game-player.md`) | L | PDF done (no text selection or links in the pdf.js view yet); `docs/design/untrusted-previews.md` |
| F18 | Folder upload with its structure | missing in both (REQ:39) | M–L | SDK batch |
| T1 | Sort the listing (name, kind, size, recently added, author, reverse) | SDK order only | S (rows already read); M (real dates); L (shared on-chain sorts) | client / SDK / contracts. Built (S): listed order, name A–Z and Z–A, "Recently added or moved" (the entry's ledger order: placing, renaming or moving it; a new version doesn't move it, so it isn't called "changed"), kind, size; says when more pages may follow. A true "Recently changed" needs the HEAD revision's admission on each row, which `FolderRow` doesn't carry (`head` has the record and its revision number): M, SDK |
| T2 | A lens carried in a link applies to folder listings; "Copy link with this view" | the SDK reads ?lens= for files and tags; listings ignore it | S | client |
| T3 | Preview-only "View through…" lens field | missing (design L4/L6: preview only) | S preview / M saved | client + design call |
| L1 | A lens editor: add, remove and reorder a view's lens addresses (v1's "N lenses" chip: override, Apply, Clear) | Built (branch lens-editor): the view control and its editor, "Add to my view" beside named accounts, the person's list kept per network (`docs/design/lens-editor.md`) | S | client |
| T4 | Tag only this version | designed, not built; the SDK accepts RevisionRef | S | client |
| T5 | Custom tag number under More options | not built | S (optional) | client |
| T6 | Browse folder AND tag, AND across tags | tag pages only | M | SDK |
| T7 | Tag include/exclude filter; nsfw hidden by default | missing; nsfw meaning in v2 open | L | HELD: James's answer on applying the Everyone rulings to v2 (his v1 answer: on-chain yes/no counts, ≥ 50% applies, a lens's own tag wins) |
| T8 | System filter | different by design (above) | — | — |
| T9 | "Everyone" for folder listings and the Overview | tags/Versions only | L | HELD: the same question as T7 |
| T10 | ENS names (reverse), ENS in paths and lenses | missing | L (ruling); build M | HELD for James. His v1 order: ENS, then EFS name, then address, the two kinds of name shown differently |
| T11 | EFS names for addresses | dev personas only | L | HELD for James (as T10; squatting) |
| A1 | Tab title follows the folder or file | always "EFS" | S | client |
| A2 | "Add <network> to your wallet" on 4902 | tells the person to add it | S | client (operator RPCs only) |
| A3 | Network facts (ledger, deployment, release) + copyable details | partial | S | client |
| A4 | Account: copy address, explorer link (optional config) | partial; QR S + dependency; balance M (SDK) | S | client (+ config field) |
| A5 | Feedback link (operator config) + built-in intro when the root has no README | missing | S | client |
| A6 | "Not mainnet" banner | partial | S | client |
| A7 | Explorer link on a transaction | the SDK's progress has no tx hash | M | SDK + explorer URL |
| A8 | Phone wallets (WalletConnect) | browser wallets only | L | owner (third-party relay) + dependency |
| A9 | Promptless "Easy Edits" | C13, after M1 | L | contracts + SDK |
| A10 | Lists (create, entries, editions) | missing | L | contracts C7 + SDK |
| A11 | Dev tools (debug contracts/schemas, block explorer) | missing; v1's own docs call them dev tooling | L | owner: ship at all? |
| A12 | Installable app | needs a stable origin | L | owner |
| A13 | Faucet at the first public testnet | n/a while local only | M | faucet service |

## Build order (S, client only, no ruling needed)

Built on `feat/v1-parity`:
- A1: the tab title.
- F3: name, type and named download in the Preview.
- F4: markdown in the Preview.
- F5: wiki page actions (Write the wiki page, Edit wiki page), and Show formatted while editing.
- T1: sort.

Next, in order:
1. F1 and F2 (with the locations list).
2. F9.
3. T2, then L1.
4. A3 and A4.
5. T4.
6. A2: offered only when the operator configured an RPC. The person's own RPC URL is never passed to the wallet.
7. Then F6, F7, F8, A5 and A6.

## Follow-ups found on the way (not v1 parity)

- **Fold finished saves (S, client).** The saves banner lists every save of this tab's journal, so it reached 508 px at 1280 × 720 after the MVP tour's saves. Since 2026-12-04 it scrolls away with the page instead of sticking (PM ruling A, with WCAG 2.4.11's scroll-padding fix), but a block that tall at the top of the page is still a lot. Fold saves that are Saved and final into one "N saved" line, keeping every save that needs the person or is still going shown in full (PM, 2026-12-04: C, a follow-up).
