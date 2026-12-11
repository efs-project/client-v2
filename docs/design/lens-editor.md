# The view control and its editor

James (2026-12-10): "where is the Lens picker? How do you even specify lenses in the UI?" v2 had none. Every read goes through a Lens, an ordered list of accounts: where two disagree about a name, a join, a hide or a file, the first one wins. This is the control that shows and edits it. v1 had a "N lenses ▾" chip at the end of its address bar; this is its successor.

## The control

`efs-lens-control` (`shell/lens-control.ts`, registered in `shell/define.ts`) is a compact chip, always in the shell, never only in Settings. Today it sits at the inline end of the location row (the `subheader`); the path bar that replaces that row leaves a slot for it.

- It says whose view this is, by name: "View: Hal Finney, Wei Dai +1" (`Intl.ListFormat`, two names then a count). While connected it starts with "you".
- A link that carries its own Lens wins for that link. The chip then says "This link's view: …" (outlined, brand colour), and the editor says so, with "Use my view" to open the same place without the link's Lens.
- Below 40rem it shows its eye only; its words stay its accessible name (visually hidden text inside the button, since `wa-button` drops `aria-label`). Where the location doesn't leave room, the chip wraps to the row's end (as on a phone today, where Copy link already takes a second line); it never shrinks under its 24 px eye.

## The editor

A `wa-dialog` ("Whose view you see"), rendered once inside the control and never moved while open.

- One line first: "First in the list wins when two accounts disagree." Then where the list comes from (this site's, this network's default, or yours) and where "you" sit.
- The accounts in order, numbered by the `<ol>`, each named by `apps/files/who.ts` `authorLabel` through one call site (`accountName` in `shell/lens-state.ts`), so the coming name lookup changes one function.
- Reorder by keyboard (Move up, Move down; focus stays on the moved row's button, or its other one at an end; a status line says the new place) and by pointer (drag a row onto another's place).
- Remove (focus moves to the next row's Remove, else the add field).
- Add takes an address (`0x` and 40 hex characters; the SDK turns it into its principal). A duplicate is refused with a plain line. The list is capped at what a view can hold: the SDK's `maxLensPrincipals` (64) less two, since every place adds you and its owner; the editor says why when it is full.
- "Reset to this site's view" fills the draft with the site's list; Save then removes your own.
- Where the view in front has an "Everyone" choice (a tag's list), the editor shows it too; the view's own switch stays.
- Nothing applies until Save. Cancel or Escape drops the draft, and focus returns to the chip.

## "Add to my view"

Beside an account's name: a file row's author (Files listing, Versions) and a poll's "Who asked". An icon button "Add <name> to my view", or "Remove <name> from my view" when it is already there; none beside your own name. Each press saves once (one re-read). Adding past the cap opens the editor instead.

## Where it lives, and what wins

Stored in the settings record, per network: `network.overrides[<network id>].lens`, principal ids in order (`platform/settings/model.ts` `withMyLens`, `readMyLens`). A malformed stored list is dropped with an issue, never half-read. On a shared path gateway it lasts for the tab, like every setting there.

Precedence, for the place in front:

1. a link's own Lens, for that link only;
2. your list, which replaces the whole default: the site's `lensList` and the deployment's own `defaultLensPrincipals` (so every account in it can be removed);
3. the site's `lensList`, then the deployment's own default;
4. the deployment's default alone.

`session/reader.ts` `withLensList` builds the SDK's default Lens from these, so every read that starts from the default follows it. "You" are unchanged: first while connected (`placeLens`, `tagLens`, `readLens`), then the place's owner where the read adds one, then this list.

## One re-read

Saving changes the network's configuration key (`shell/reader-state.ts`), so the reader pool opens one new session: one deployment fetch, one pin, and each view reads once in the new Lens. Draft-then-Save means reordering five rows is still one re-read.

## Not done here

- Comments don't exist in v2 yet; Versions always lists every author's versions, so it has no Everyone switch to mirror.
- `apps/files/dev-accounts-ui.ts` names "the default curator" from the SDK's default Lens, so with a personal list it names the first account of that list.
