# The view control and its editor

James (2026-12-10): "where is the Lens picker? How do you even specify lenses in the UI?" v2 had none. Every read goes through a Lens, an ordered list of accounts: where two disagree about a name, a join, a hide or a file, the first one wins. This is the control that shows and edits it. v1 had a "N lenses ▾" chip at the end of its address bar; this is its successor.

## The control

`efs-lens-control` (`shell/lens-control.ts`, registered in `shell/define.ts`) is a compact chip, always in the shell, never only in Settings. The shell renders it (`AppHost.viewControl()`); an app whose location bar has room for it says so (`AppMount.placesViewControl`) and puts it there: the File Browser's path bar, in its `.efs-pathbar-end` slot (PM ruling A, 2026-12-11). An app without one leaves it at the inline end of the shell's own location row.

- It says whose view this is, names first: as many of the list's names as fit, then "+N" for the rest ("Hal Finney, Wei Dai +1"). Connected, it starts with "You" (a message, never your name; PM 2026-12-11), counted in the fit and the "+N" like any name: "You, Hal Finney +1". How many fit is measured (`namesThatFit` in `shell/lens-state.ts`, each name in the chip's own font) against the room the slot gives it: `min(24rem, 40%)` of the bar (70% below 30rem, where it has a line of its own under the crumbs), less its eye and padding. A first name too long for that room ends in an ellipsis; the chip is never only an eye and never scrolls sideways (320 px included). You are never named twice: the list's own entry for you is left out after "You" (`chipNames`).
- Its accessible name is the whole view, every name (connected, "you" first): "your view: you, Hal Finney, Wei Dai and Nick Szabo" (`Intl.ListFormat`), as visually hidden text inside the button, since `wa-button` drops `aria-label`.
- A link that carries its own Lens wins for that link. The chip then says "this link's view: …" (outlined, brand colour), and the editor says so, with "Use my view" to open the same place without the link's Lens.

## The editor

A `wa-dialog` ("Whose view you see"), rendered once inside the control and never moved while open.

- One line first: "First in the list wins when two accounts disagree."
- Then who is read, in this order, in words, so nobody has to guess why names they didn't add are there (PM ruling B): you (while connected; "You, once you connect a wallet." otherwise), then the place's owner (whoever made the folder, or the address whose page it is), then this list, then everyone, where a view reads everyone's (a tag's list, its Everyone view; Versions; comments). A folder lists only the accounts above.
- Where the list comes from (this site's, this network's default, or yours).
- Before the saved accounts, the list shows the rows read before them, fixed and numbered with them so the numbers follow the read order above (James, 2026-12-13): while connected, row 1 is you, as a person with Copy for your address, marked "You", with "You always read your own entries first while connected."; then each place's owner, a row that is not a person (it changes from place to place, so naming one would be wrong). Neither has a grip, Move or Remove. Signed out there is no You row and the owner is row 1. These rows are display only: the saved list and its bytes are unchanged. If your account is also in the saved list, it is shown once, as You, and the You row says it is kept in the saved list; moves among the shown rows step over it (`lens-state.ts` `shownIndexes`, `shownNumber`).
- The accounts in order, numbered by the `<ol>`, each shown as a person (`<efs-person>`, `ui/person-element.ts`: its generated picture, the name from the one name lookup, `platform/account-names.ts` `AccountNames`, the shell's `names` signal, and the short address under it; the whole address in its tooltip and Copy), resolved by `shell/principal-display.ts` `authorWho`; the short address alone where it has no name. The move and remove buttons' names use the plain form (`authorLabel`, "Name · 0xShort…"). The chip uses the same lookup, names alone.
- Reorder by keyboard (Move up, Move down; focus stays on the moved row's button, or its other one at an end; a status line says the new place) and by pointer (drag a row onto another's place).
- Remove (focus moves to the next row's Remove, else the add field).
- Add takes an address (`0x` and 40 hex characters; the SDK turns it into its principal). A duplicate is refused with a plain line. The list is capped at what a view can hold: the reader's limit, read from the SDK (`efs.deployment.limits.maxLensPrincipals`, the LensReader's 64; no second constant here), less two, since every place adds you and its owner. When it is full the editor says so, naming the reader's limit of 64.
- A stored or imported list already past that cap (63 or more; past the reader's own 64 too) is kept, never dropped or trimmed, and never read: the session reads this site's view meanwhile (`session/reader.ts` `myLensTooLong`), so no place read is refused. The chip says "Too long: N of 62", the editor shows the list with a line saying how many to remove, and Save waits until it fits.
- "Reset to this site's view" fills the draft with the site's list; Save then removes your own.
- A list emptied to nothing will mean everyone, newest file first (James: a blank list is everyone). The editor says so in words ("An empty list will mean everyone…"; the read order's third line reads "This list: empty."). It can't be saved yet: this app doesn't read a view of everyone alone (the pinned SDK can, as the token alone, but the client's file reads and listings leave the token out; issue 123), so the editor says that too and offers Add or Reset. An empty stored list (an older record, an import) counts as no choice: the site's list is read. Everyone still follows the list as the last source wherever a view reads everyone's, as today.
- Where the view in front has an "Everyone" choice (a tag's list), the editor shows it too; the view's own switch stays.
- Nothing applies until Save. Cancel or Escape drops the draft, and focus returns to the chip.
- Save writes only over the view the editor opened on (Issue 228; `shell/lens-edits.ts`): its network and deployment, whether it was your own list or this site's, and its accounts in order, checked when the save runs, not on the click. If it changed meanwhile (an "Add to my view", another tab), nothing is written: the editor keeps the draft and shows the view as it is now, with "Start again from it" and "Keep my changes"; Save waits for one. Other settings saved meanwhile don't count.
- A draft belongs to the network and deployment it was opened on (`shell/lens-editor-state.ts`). While another network is in view, Save, Reset, "Start again from it" and "Keep my changes" wait, the draft is kept, and the editor says which network it is for; going back to it, or reopening, goes on. Save checks the network in view again inside the queued update. Switching networks replaces the editor element, so an open draft goes with it: the moved state is reached only by a Save still in flight across a switch.
- This site's view, unknown, is never an empty list: opened before the session knows it, the editor says it isn't available yet; a refusal over it says so, and "Start again from it" waits.
- A finished Save belongs to the opening it was pressed in: after Cancel and a reopen it leaves the new draft alone. An edit made while it was stored keeps the editor open, over exactly what that Save wrote (its list, or this site's view inherited), not the view as read then: a later change by another press or tab still refuses the next Save.

## "Add to my view"

Beside an account's name: a file row's author (Files listing, Versions), a poll's "Who asked", and a comment's author in the Governance thread (`apps/files/thread.ts`). An icon button "Add <name> to my view", or "Remove <name> from my view" when it is already there; none beside your own name. Each press saves once (one re-read). Adding past the cap opens the editor instead. Its name shows as a tooltip on hover and focus (every icon-only button in the File Browser has one; `tools/checks/source-rules.test.ts` fails one without). A press changes what every place lists, so it is said in the saves notifications, "Removed <name> from your view." or "Added <name> to your view.", with Undo and ×. Each press is one account in or out of the list as stored when it is saved (two quick presses keep both; the cap, a repeat and the last account are checked there). Undo is shown only for a change that was saved, and is bound to its network and the exact list it left (while another network is in view, the button names its own: "Undo on <network>"): it puts back exactly what was there (no list of your own, for your first change, so this site's view is inherited again), or, if the list moved since, says "Not undone" and changes nothing; it goes by itself after 10 s, its clock stopped while pointed at or focused. No confirm: it is undone in one press (James, 2026-12-13). On a grid card the author is named beside the button even when they own the place (a list row leaves the owner out: the location names them), so the button has a subject.

## Where it lives, and what wins

Stored in the settings record, per network: `network.overrides[<network id>].lens`, principal ids in order (`platform/settings/model.ts` `withMyLens`, `readMyLens`). A malformed stored list is dropped with an issue, never half-read. On a shared path gateway it lasts for the tab, like every setting there.

Precedence, for the place in front (an empty list of yours is no choice; see the editor):

1. a link's own Lens, for that link only;
2. your list, which replaces the whole default: the site's `lensList` and the deployment's own `defaultLensPrincipals` (so every account in it can be removed);
3. the site's `lensList`, then the deployment's own default;
4. the deployment's default alone.

`session/reader.ts` `withLensList` builds the SDK's default Lens from these, so every read that starts from the default follows it. "You" are unchanged: first while connected (`placeLens`, `tagLens`, `readLens`), then the place's owner where the read adds one, then this list.

## One re-read

Saving changes the network's configuration key (`shell/reader-state.ts`), so the reader pool opens one new session: one deployment fetch, one pin, and each view reads once in the new Lens. Draft-then-Save means reordering five rows is still one re-read.

## Not done here

- Versions always lists every author's versions, so it has no Everyone switch to mirror.
- An empty list can't be saved until the SDK can read everyone's files for a folder (see the editor).
- `apps/files/dev-accounts-ui.ts` names "the default curator" from the SDK's default Lens, so with a personal list it names the first account of that list.
