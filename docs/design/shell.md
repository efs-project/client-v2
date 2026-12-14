# OS shell foundation (slice A)

**Status:** working design for slice A, accepted in scope by the integration owner on 2026-11-24.
**Owner direction (James, 2026-11-24):**
- The client is an OS whose first and only app is the File Browser.
- The layout is a breadcrumb on top, a tree on the left, and configurable column panes (v1's default: README, then the list, then the selected file).
- Web Awesome, Lit and TC39 Signals are the only UI libraries, as web-native as possible.
- Users can configure their RPC endpoints.
- It hosts anywhere.
- It has strong themes that follow the system light/dark setting, and works on mobile.

**Data model:** whether folders and tags are separate is being decided. Nothing in this slice depends on the answer.

## What this slice builds, and what it leaves out

**Builds:**
- the shell (layout, app registry, panes as data, routing);
- settings (store, layers, export/import);
- network configuration (the RPC and gateway lists, handed to the SDK);
- themes and appearance;
- outcome rendering for the SDK's status vocabulary;
- the CSP and Trusted Types;
- the build gates.

**Leaves out:** reading EFS (the SDK's first reads drop), anything folder-, tag- or path-shaped, writes and wallets, the Service Worker and offline mode, and the dev chain supervisor.

## Layers in this repository

```text
boot/       entry: probe result → settings → config → appearance → shell. No app code yet.
platform/   browser adapters with no UI library: scope, locale, appearance, settings/*
state/      Signals adapter (the only signal-polyfill import) and scope-owned effects
ui/         EfsElement (Lit + SignalWatcher), wa/ (the only Web Awesome imports), themes,
            outcome mapping, messages
shell/      efs-shell (<wa-page>), pane host, settings panel, network indicator
apps/       registered apps; files/ is the only one, with placeholder panes
```

Dependency direction: `boot → shell → apps → ui → state/platform`.
- `platform/` and `state/` never import Lit or Web Awesome (enforced by Biome), so the parts of the OS that must survive a UI-library change don't depend on it.
- Apps never import each other or the shell's internals.

## Shell

`<efs-shell>` owns one `<wa-page>`. Following the Web Awesome design skill, the regions are:

| Slot | Content |
|---|---|
| `header` | EFS logo (v1's diamond and "/EFS/", inline SVG in the theme's brand colour, `ui/logo.ts`), the active app's title, the network indicator, the settings button |
| `subheader` | the active app's location bar (the File Browser puts its path bar here, with the shell's view control at its end); for an app whose bar doesn't hold it, the shell's view control at the row's inline end (`efs-lens-control`; `lens-editor.md`) |
| `navigation` | the active app's navigation view (the File Browser puts its tree here). `<wa-page>` turns it into a drawer on narrow screens, so there is no second copy and no media query. |
| default (`<main>`) | the pane host |

Our own `<header>`, `<nav>` and `<main>` elements are slotted (`<wa-page>` adds none), and there is one skip link.

The shell knows nothing about files. It renders whatever the active app provides for its location bar, navigation and panes.

### The path bar (the File Browser's location bar)

James, 2026-12-11: "I really want the path bar"; his reference is v1's location bar (an address field and Go). `apps/files/views.ts`, one `<nav>` landmark named "Location":

- **At rest:** a `wa-breadcrumb` (named "Path") of the place on screen, the last segment the current place (`aria-current="page"`). Each segment with a place to go is a link (`href` its route, so it opens in a new tab too); a plain click goes through the segment's own step, which also moves the folder trail. Names are data (`translate="no"`). Then Copy link (a `wa-copy-button`: the link with its chain head, `links.md`; the icon turns to a check and the outcome is announced; its built-in tooltip is off, since it names the button by `aria-labelledby` and left it unnamed in Chromium) and an edit button (a pencil, "Type a link", with a `wa-tooltip`). A long path (over four segments) folds its middle into a "…" `wa-dropdown` (Web Awesome's breadcrumb dropdown), keeping the first and the last two; where the bar is under 30rem wide (its own width, a `ResizeObserver`: the drawer button and gutters take their share) every segment between the first and the last folds. The menu lists exactly the folded segments, so nothing is dropped. A long name wraps rather than widening the bar: no horizontal scroll at 320px.
- **Editing:** press the pencil, or click the bar's empty area. The bar becomes a `wa-input` ("Link to open", its label for screen readers only) holding the place's link as Copy link writes it, all selected, and Go (or Enter). Escape goes back to the breadcrumb without opening anything and gives focus back to the pencil; so does leaving the field (not while the window itself is in the background, so a person can switch windows to copy something). Go keeps the field focused (a press on it is no blur). A refused copy opens the editor with the link selected and says so, to copy by hand.
- **What it accepts** is what the app's links accept (`links.md`), and only the router and the SDK's parser decide (`apps/files/path-bar.ts`): a copied link or any http(s) address whose fragment is a route, a fragment as the address bar writes it (`#/humanode/`, `#sep/~efs/o/0x…`), or a bare link (`humanode/README.md`, `~efs/o/0x…`) on the network in view. The link after the head goes through `linkState`, the same parse the File Browser opens every link with; it opens through the shell's `openRoute` (`AppHost`), which leaves a link to the place already shown alone. Anything else says so under the field (the input's hint, `role="alert"`, the input marked invalid), keeps the text, and opens nothing.
- **No keyboard shortcut.** Ctrl/Cmd+L (and Alt+D, F6) are the browser's own address bar: taking them would fight it. The pencil is in the tab order right after the breadcrumb.
- **The view control:** the shell's lens chip (`efs-lens-control`, `lens-editor.md`) in the `.efs-pathbar-end` box at the bar's inline end, at rest and editing alike (PM ruling A, 2026-12-11). The shell renders it (`AppHost.viewControl()`) and leaves it out of its own row (`AppMount.placesViewControl`). The box takes at most `min(24rem, 40%)` of the bar; the chip fits its names into that (names first, then "+N", the first cut with an ellipsis), so the path keeps the rest and nothing scrolls sideways at 320 px.
- **Narrow (below 30rem, PM 2026-12-11):** the crumbs (or the link being edited) take the whole row, and Copy link, the pencil and the view control go on a line of their own below, the control at its end with up to 70% of it. The breadcrumb wraps whole crumbs to a new line first, so a crumb breaks inside a word only when that one crumb is wider than the row (`overflow-wrap: anywhere` on its label, `word-break: normal`).

`tests/e2e/path-bar.spec.ts`: the breadcrumb and its links, a segment opening its place, editing with Enter and Go, a refused link, Escape and leaving, Copy link (Chromium's real clipboard) and a refused copy, and at 320px no horizontal scroll and the "…" menu.

## Apps and views

An app is a plain descriptor plus a lazily loaded entry:

```ts
interface AppDescriptor {
  id: string;                    // 'files'
  title: MessageId;
  load(): Promise<AppEntry>;     // literal dynamic import
}
interface AppEntry {
  mount(host: AppHost, scope: OwnerScope): AppMount;  // everything it starts belongs to scope
}
interface AppMount {
  views: ReadonlyMap<string, ViewDescriptor>;          // what this app can show in a pane
  defaultLayout: PaneLayout;                           // plain data
  location?: Element;  navigation?: Element;           // slotted by the shell
}
type PaneLayout = { panes: readonly { view: string; size?: number }[] };
```

- The layout is **data**. The File Browser's panes (Wiki, Data, Selected item; v1's README / list / preview) are its `defaultLayout`. Making panes configurable later means persisting a `PaneLayout` in settings; no code change is needed.
- Panes are keyed on view ids that describe "entries of X", never directory-specific fields, so the shape survives the folder/tag decision.
- **The File Browser's panes** (James, 2026-12-12: three panes), in order, by stable view ids: `wiki` (the folder's front page: its wiki page, which is its `wiki.md`, else its `README.md` (each exact, then in any case; `folder-model.ts` `wikiRow`, from the listing's own rows, no read; James, 2026-12-13: a folder written with a README, the published library's included, keeps its page), or the page its front-page poll chose over either, in the folder's own themed area, with one line under its heading, "Chosen by vote · See the vote", other words for a default, a tie, Plain view or a poll that can't be read), `files` (titled **Data**: the folder's entries through a Data View, Files, Governance, Media or Tagged, the View in the address as `;view`, `docs/design/links.md`) and `preview` (titled **Selected item**: the entry selected, drawn by its data type; a poll draws itself there). Each is one `ViewDescriptor` (id, title, icon, role, `minRem`, `create`, and optionally `heading`, `label` and `headerActions`) whose element loads its own data; no pane id is part of any link. **Every pane is drawn the same, from its declaration alone** (James 2026-12-12: "make this reusable and hopefully a web awesome component … the header of each card should be same height and easy for us to add new ones later"): a Web Awesome card (`wa-card`, `shell/pane-card.ts`) whose header slot holds one header, then the view in the card's body, which is the pane's height less the header and scrolls (`.efs-pane-body`). The header is one line and the same height in every pane (`--efs-pane-head-block-size`: one row of Web Awesome controls at their small size): the title at the start (the view's icon and title; the Selected item's is the selected item's kind, its type's icon and word, "Poll", "File", while its accessible name stays "Selected item: <name>"), the view's header actions at the end. Header actions are data (`PaneAction`: a switch or an icon button, each with its label), drawn by the host as `wa-switch` and `wa-button` at one size; the title shortens with an ellipsis, and the actions that don't fit go, from the last, into the header's More menu (`wa-dropdown`, a switch as a checkbox item), measured by the host (`#fold`), so the header never grows. A new pane is one more entry in the app's `views`: no CSS and no change to the pane host (`shell/pane-card.test.ts` declares a fourth pane and draws it with the standard header). The app's own look keeps panes flat, one line between them; a folder's theme draws them as floating cards from its tokens (`docs/design/themes.md`); the cypher look as glass. **The Wiki is always there at a folder**: with no front page it says so in one quiet line ("Write the front page" for a connected person, the same as the Add menu's item) and sits at its floor (`ViewDescriptor.quiet`: its ideal and cap become its floor). The Selected item shows only while something is selected or a new file is being written (or the banner reopens a draft). The folder's settings (front page, look) come from a place-level settings service looked up on entering the place (`apps/files/place-settings.ts`, `settingFor(place, key)`), never from the Data pane's rows.
- **Side by side, or tabs.** A pane has a pane of its own only where every pane then on screen gets its view's IDEAL width (`idealRem`, else its minimum), with each 4px divider between them, and where every divider shown can then move at least 4rem each way; a minimum (`minRem`, default 18rem) is only how far a drag may narrow a pane, never what the layout is built from (PM 2026-12-10: at 1512 px four panes sat at their floors, the Wiki 226 px wide, and a 190 px drag moved a divider 0). The panes sit side by side in nested `<wa-split-panel>`s, with keyboard-resizable dividers, each named by what it sits between ("Resize Wiki and Governance"). Where they don't fit at their ideals, the first k reading panes (the capped ones the app puts first) share ONE pane as tabs (needing the widest ideal of theirs), for the smallest k that makes the rest fit, and the rest keep a pane of their own. The panes the person works in (the app puts its list and its detail last) never join those tabs while every pane fits at its floor (PM 2026-12-11: at 1280 px a file open put Files behind the Wiki's tab): with the reading panes in one, the shortage comes out of that one first, down to its floor, then out of the Preview, then Files, each down to its floor; ideals decide who has a pane of its own, floors are the last resort. Travel never beats keeping Files and the Preview in their own panes (PM 2026-12-11): squeezed, within a few rem of the floors a divider moves less than 4rem (a folder with no README or poll and a file open, at 1024 px: 3.5rem; the unit tests ask for at least 2rem one way, so a stuck divider still fails). Only below the sum of the floors does the list join the tabs (the narrow layout), and narrower still every pane is a tab (`shell/pane-widths.ts`, `arrangePanes`). Under 40rem of pane area, one pane at a time, every pane a tab, whatever the floors: two panes under 40rem leave neither readable, and Material's compact class, under 600dp, is one pane (PM 2026-12-11; `ONE_PANE_UNDER_REM`). The File Browser's ideals and floors (`apps/files/pane-fits.ts`, rem): Wiki 25 and 16, Data 27 and 20, Selected item 26 and 16 (PM 2026-12-12: at the 1512 px design width the tree 15rem, the Wiki 25, Data 27, the Selected item the rest, about 240 / 400 / 430 / 440 px; Data is never the narrowest; the Wiki gives first). The tree sits beside the panes from 93rem; narrower, it is behind its button (`mobile-breakpoint`) (unit-tested in `apps/files/pane-fits.test.ts`; `tests/e2e/data-views.spec.ts` checks 1512, 1280 and 390 px). Widths (James, 2026-12-10: Files sat narrow, with a dead divider, beside a large blank gap): prose panes (Overview, Wiki, Governance: `maxRem` 42, a 70ch line and padding) take their ideal by default and never more than they can use; when the Preview is shown, Files keeps its own width (its ideal) and the Preview takes the rest, Material 3's list-detail; when it isn't, Files takes the rest. The panes before the main one share what is left equally, each at least its ideal (its floor where they don't all fit) and a capped one at most its ideal, and whatever that leaves goes to the main pane, never to a blank gap (`shell/pane-widths.ts`, `paneWidths`). A person can still drag a prose pane up to its cap. When the window or a divider moves, the panes before the main one keep their widths and the main one takes the difference: the host lays every split out itself (no split has a Web Awesome `primary` side, whose own resize handling fired the same event as a person's move and was recorded as one). Everything is in rem, so the layout follows the person's text size: at a larger text size panes group into tabs sooner rather than squeezing. Prose (a README, rendered Markdown, a poll) stops at 70ch, inside typography's 45–75 characters a line and WCAG 1.4.8's 80, however wide its pane is. Every divider moves, by pointer and by keyboard, clamped (`--min`/`--max`, leaving room for the divider itself) so no pane is ever squeezed below its minimum and no prose pane past its cap, by the layout or by a drag; a divider the person moves keeps that width (by the panes on its sides), saved on this device (below, "Divider widths"), and the panes after it are laid out again across what is left (`tests/e2e/app-layout.spec.ts` drags both dividers at 1920 px). A view may put controls in its pane's header, at the inline end (`ViewDescriptor.headerActions`, called by the pane host with the view's element, returning `PaneAction`s; the Wiki's Plain view, and its Edit wiki page as a pencil icon button named by its hidden text and a tooltip, James 2026-12-11: "little edit buttons next to the header text on columns"): beside the title side by side, those that don't fit in its More menu; as a tab, in the tab strip's row while its tab is in front, the strip keeping their width clear so no tab name runs under them, or on a row just under the tabs where both don't fit (`#placeActions` measures; at 320px). They come after the tabs and before the view in the tab order, and in a named group (the pane's title). In tabs (`<wa-tab-group>`) the tab names the pane, so the pane's own heading is left only for screen readers; a tabbed pane shows the tab the person chose last among its own. Where they chose none at a folder: the Wiki when it has a front page, else Data (James 2026-12-12; `folderTabs`, `apps/files/link-view.ts`). A name in Files stays on one line and ends in an ellipsis where it must, the whole name its title and its accessible text. Each view element is created when first shown and then kept, so switching arrangement or tab loses no state. Arriving by a link (a shared file link, or back to one) brings the app's `linkView` to the front: a folder link Data, a file link the Selected item, the operator's start link its Wiki when it has a front page, else Data (`apps/files/link-view.ts`); after that the person's tab choice stands until the link changes.
- **An app, not a page** (James, 2026-12-10: "The UI shouldn't scroll down"). From 30rem wide and 30rem tall, the page is exactly the screen's height: `main` is `100dvh` less the header and location bar (`--efs-app-block`, never under 16rem, so a short screen can still scroll the page; the saves notifications float over it and take no room), the navigation tree is capped at the same height, and each pane's body (or, as tabs, each tab panel) is its own scroll container with `overscroll-behavior: contain`. Web Awesome leaves a split panel's row `auto`, where a nested split grew to its tallest pane and scrolled the page, so the splits' row is set to the split's height. Nothing sticks inside a pane, so a focused control is never hidden under something sticky there (WCAG 2.4.11); the pane bodies keep a small `scroll-padding`. In every arrangement (side by side, as tabs, every view a tab) the mouse wheel over a view scrolls that view, and at its end moves neither another pane nor the page; after a click on a view's text, or with focus on a control in it, Page Down and Space scroll it. Below 30rem in either direction (a phone, a landscape phone, 200% zoom on a laptop) the page scrolls as a document, as before, with the sticky header, location bar and tab strip and the measured `scroll-padding` above (WCAG 1.4.10 reflow). `tests/e2e/app-layout.spec.ts`: at 1440 × 600 with a long root, the document is the window's height and Files scrolls inside; List or Icons ("Show as") is in view at the top of Files without scrolling.
- **Never while a dialog is open in a pane** (PM, 2026-11-27: a phone rotated mid-review). Switching moves each view element, and moving an open `<wa-dialog>` takes its native dialog out of the top layer; Web Awesome stops its rendered-watcher and Escape handling on disconnect and never restarts them, so the review would sit hidden in a background tab, or shown but not modal. So `<efs-pane-host>` holds the side-by-side arrangement while a pane's dialog is open (the modal covers the page; body scrolling is locked) and switches when it closes (`wa-after-hide`, after the dialog's own focus return): the pane that held it comes to the front (the one with focus, if several did), and focus goes back to what had it if the move dropped it. `a11y-files.spec.ts` pins it: a removal reviewed at desktop width, narrowed to 320 px, stays open, visible, focused, modal (Escape closes it) and axe clean; then Files is in front with focus back on Remove (checked by mutation: without the hold, the review isn't visible).
- **At 320 px three pane tabs fit side by side** (PM, 2026-11-27; with a README, a poll and a file open, five tabs scroll the strip, the active tab kept in view). Web Awesome pads a tab 1.5em a side, which took 324px against a 272px strip, so "Overview" read "erview" half under a scroll button. `.efs-pane-tabs wa-tab::part(base)` pads them 0.75em, about 252px, so the strip needs no scroll buttons. Larger text, or more tabs at a wider phone, still scrolls it. **The tab in front is kept wholly in the strip by the pane host** (`#keepFrontInView`), instantly and by whole pixels (WebKit keeps a scroll position in whole pixels and drops the rest of a fractional scroll, which left the tab 0.91 px under the scroll button), whenever the front tab or the tabs change or the strip or a tab changes size (a ResizeObserver held for the group's life, not a guess of frames), and only then, so a strip the person scrolled stays put until one of those changes: Web Awesome 3.15's `setActiveTab` scrolls the strip only when called with `scroll: false` (its check reads inverted), so a tab fronted by `active`, or pushed along by tabs joining before it, sat cut off (PM 2026-12-11: at 390 px a file link's Preview, last of five tabs, read "P"). **Tabs and their panels are keyed by view** (Lit `repeat`): Web Awesome keeps the front tab as an element, so an unkeyed strip that reused the third tab for another view kept it in front (the same pass: the Preview's tab became Governance's when the Wiki and Governance joined before it), and every view after a joining one moved to another panel. `humanode-panes.spec.ts` checks both at 390 px, and that the Preview's element never moves. `layout.spec.ts` checks at 320px that there are no scroll buttons, that every tab lies wholly inside the group, and that each tab's hit area is still at least 24×24px. **Known Web Awesome behaviour, not hidden:** where Web Awesome 3.15 itself scrolls the strip (its scroll buttons), it uses `scrollTo({ behavior: "smooth" })` from script, which `prefers-reduced-motion` doesn't stop and our CSS can't override; changing it would mean reaching into its shadow DOM, so we leave it (PM, 2026-11-27). The host's own scroll is instant.
- **The Preview is simple first, at every width** (James's feedback 2, 2026-12-08; it replaces the narrow-only "Details" of 2026-11-27). A file shows its name (the row it was opened from) and small badges: whether its bytes checked out, in words, its declared type and its size. Then the file itself, then only the critical actions: Edit, "Save a copy", and "Use this version" when it applies. Everything else is under one closed "Show details": the fingerprint, the facts (with the read's raw result, `VERIFIED` or a code and reason, James's feedback row 5), "Upload a new version" and Tag, the Tags, Versions, Earlier revisions and Other locations sections, and, when no source gave the file, every source tried. Nothing under it is read until it is opened. Why a file can't be shown (a gateway to set up, a host to allow, a version that isn't yours) stays above it, in words. `layout.spec.ts` checks the order at 320 and 1280 px.
- **The tree's column and divider widths** (James, 2026-12-13: the tree "is going to get scrunched with just a few subitems"; "just save whatever is needed locally without any rules stopping you"). Where the window has room for the tree beside the panes (from 93rem), the shell lays it out in a `<wa-split-panel>` of its own (`efs-tree-split`), the divider the panes have: dragged, or moved with the arrow keys (Shift for bigger steps), named "Resize navigation", 4px drawn and 24px to the pointer. Home or a double click puts the default back. Limits (`shell/tree-width.ts`): default 15rem (the width the 93rem rule counts), at least 12rem (a top-level name keeps its icon and about a dozen characters), at most 30rem and half the window (a 30-character name six levels deep; the panes keep the other half, sharing a pane as tabs where they no longer fit). Its start side is Web Awesome's `primary`, so a window resize keeps the tree's width and the panes take the difference. The split is always there, so `<main>` and the panes are never drawn anew when the column comes or goes: in the drawer (narrower) or closed it shows only its end (`data-solo`), with no divider. A folder's name stays on one line, cut with an ellipsis, its whole name in its tooltip (`tooltip()`) and as the item's accessible name; deep down a name keeps 4rem and the column scrolls sideways. A drive's name is never cut (below, "Chains as drives"): it wraps between words. **Divider widths** are kept in the settings record as `layout` (`LayoutWidths`: `tree`, and `panes` by the views from each divider on, in CSS pixels), on this device only, never on chain, written once a drag rests (400 ms) rather than every frame; the tab keeps a width even where the record can't be written (a newer client's, refused storage, a shared gateway). They are read with the record at boot, so the first paint already has them; each is clamped where it is used (the tree to its limits, a pane to its floor and cap), so one saved on another window or text size still lays out, and a value that isn't a finite width is dropped without a word. `tests/e2e/tree-resize.spec.ts` drags, keys, resets, reloads and clamps both.
- **The Folder view's options** (James, 2026-12-08, "One place, many views"). Files shows a folder as a list (the default) or as icons: a grid of tiles, each its icon over its name, with the row's facts and actions below; tag views and the Preview's own lists stay lists. Whether "Show details" starts open is the other option. Both are one plain object, `views.folder` in the settings record (`FolderViewOptions`: `layout`, `details`): the person's own, on this device only, never on chain, the same on every network. A place's config will carry the same object once the SDK reads it (`efs/view`), so nothing in it is about the device. The switch takes effect at once for the tab even where the record can't be written (a newer client's record), and is saved where it can be. `folders.spec.ts` checks both, across a reload.
  - **A deliberate exception to "state is Signals":** the pane host's active tab is a plain field, re-rendered with Lit's `requestUpdate()`. It changes in `willUpdate` (a new link fronts its view), and `SignalWatcher` runs the whole update inside a `Signal.Computed`, where writing a signal throws. The field is private to `<efs-pane-host>`; nothing else reads it, so nothing misses a change.
  - **No signal writes during an element's update, `updated()` included.** `SignalWatcher` runs `willUpdate`, `render` and `updated` inside its computed, so a write there either throws or is never seen: the element doesn't render again. The Move picker stuck on its first frame this way (fixed at 2eae7fc). Derive initial state without writing (the picker's `#pathNow()`), and defer a write or a `dispatchEvent` from `updated()` with `queueMicrotask`, as `folder-picker.ts` and `removed-list.ts` do. Writes from event handlers and after an `await` are fine.
  - **Focus is never dropped on the page.** A `wa-dialog` gives focus back to what opened it, on a timer queued just before `wa-after-hide`; when that control is gone (the wallet button replaced on connect, a removed or moved row, a notice that closed), focus would fall to the body. So, after `wa-after-hide` (deferred with `setTimeout`, so a return that worked is kept): the wallet dialog focuses the wallet button, the folder dialog hands focus to the Files pane (`efs-folder-focus-lost`; the pane has `tabindex="-1"` and a label), and the Preview takes it after a new file is sent, then the new file's Edit once it opens. Focus still inside a closed dialog counts as lost. Tested by keyboard alone in `tests/e2e/a11y-files.spec.ts`, with axe on every dialog and state (after animations: WebKit doesn't list a dialog's own transition in `getAnimations()`).
  - **Never move an open `wa-dialog`** (known Web Awesome 3.15 constraint, found 2026-11-27). Moving the element (re-parenting it, or anything that disconnects and reconnects it) takes its native `<dialog>` out of the top layer, and `disconnectedCallback` stops its rendered-watcher and Escape listeners; `firstUpdated` runs once, so nothing restarts them. The dialog comes back shown but not modal, with no Escape, or hidden. Close it first, or keep it where it is: `<efs-pane-host>` holds its arrangement while any pane has an open dialog (above). Anything new that moves view elements must do the same.
  - **A tooltip nobody asked for takes the Escape** (Web Awesome 3.15, found 2026-12-12 in CI WebKit). A `wa-tooltip` shows on mouseover, which a browser also sends when the layout moves an element under a still pointer (a dialog opening at 320 px, a pane redrawing, a scroll); an open tooltip is the top dismissible, so WA gives it the next Escape (`preventDefault`, `stopPropagation`, hide) and the dialog or drawer the person meant stays open. Every tooltip is drawn by `tooltip()` in `ui/wa/tooltip.ts`, and `boot/main.ts` installs `guardTooltips(document, …)`: a tooltip's `wa-show` is cancelled unless its anchor has focus or the last real pointer move was over it: a `pointermove` to new coordinates (WebKit sends `pointermove` after a layout shift under a still pointer too, but at the same coordinates; the CI case passed a plain `pointermove` check). WCAG 1.4.13 holds for a tooltip the person asked for: hover shows it, it stays while hovered, and the first Escape closes only it. `tools/checks/source-rules.test.ts` fails on a bare `<wa-tooltip>` or a missing guard; `tests/e2e/tooltip-guard.spec.ts` (the Settings drawer) and `start-poll.spec.ts` (a dialog at 390 and 320 px) check that one Escape closes the container.
- Drill-in (choosing an entry moves to the next pane on a phone) arrives with real data.
- There is no compositor, plugin container or service locator. Third-party apps and the Session Shell come later through the module/runner design. A descriptor plus `mount` on a scope is the seam that grows into that.

## Routing

The forms, redirects and copies are in `links.md`. In short:

| Family | Fragment | Who parses it | Permanent? |
|---|---|---|---|
| Object link | `#<head>/[@<lens>/]~efs/o/<subject>` | the SDK's `parseLink` | yes |
| Revision link | `#<head>/~efs/v/<record>` | the SDK's `parseLink` | yes |
| Topic, address, path | `#<head>/<words or 0x…>` | the SDK's `parseLink` | yes |
| App route | `#/~efs/app/<app>/<rest>` | the app | no (bookmarkable UI state) |

- `<head>` is empty for the reader's default network (`#/…`), else a network's short name (`#sep/…`) or its chain number. A head the site doesn't configure is reported as written, never swapped for another network. Copies always carry the head.
- App ids are 2–32 characters of `[a-z0-9-]` starting with a letter, with no dot. App routes live under the reserved `~efs` segment, so they never collide with a link.
- Realm links open in the default app (the File Browser handles links). The route's head picks the network for the view; Settings' choice is the *default network*, used when the route names none.
- Links are replaced with the address bar's form in place (replace, not push): no head on the default network, a short name for a chain number, the SDK's canonical form. The old `#/r/<realm>/…` and `#/files/…` forms are retired (PM, 2026-12-09): they read as plain paths, and nothing redirects them (`docs/design/links.md`).
- **The operator's start link:** an address with no fragment at all opens `efs.config.json`'s `home`, if it names one, replacing the empty fragment before anything renders. `home` must be a link on a network the config lists (`#<head>/<link>`, or `#/<link>` on the default network; at most 8,192 characters, no whitespace); anything else is a settings issue, and the site opens as if there were none. The EFS logo links to `home` too (PM, 2026-12-08), so it goes back to where the site starts. A typed `#/` still opens the realm root, and a link someone shares still opens that link. `site:bake` and `serve:network` set it with `--home` (the link as the seed prints it); `pnpm demo:humanode` sets it to `#/humanode/`.
- **The site's home, said at the root (interim, PM 2026-12-11).** At `#/` the realm root's Overview shows one plain line, "This site's home is /humanode/.", the path a link to the configured `home` exactly as the logo uses it, with a quiet "Set by this site, not by the folder." under it (`apps/files/home-line.ts`). It shows only at the root (also when the root can't be read: the home is still a way on), only when a `home` is set and isn't the root itself (`#/`, or the root folder's own link); a shared path is shown as the app writes one (`/humanode/`), a name link by its name, an object link by its short id. It reads the config only, never the chain, and is never counted in the root's totals (James opened `#/` and expected `/humanode/` among the root's folders: it isn't, correctly, since nothing on chain links a shared path to the root). It is a stand-in: the real fix is root marks after the places release (`efs/purpose/child-mark/1`), and then this line stays only where the home isn't among the root's folders.
- **The realm root lists the realm's shared root folder** (`deployment.root`), a stand-in parent until folders live under an address. **An object link is routed by what it names, decided by `openObject` alone** (the kind is a property of the id, never inferred from a HEAD reading PRESENT; PM ruling 2026-11-25). For a file it also returns the file opened under the Lens, which the Preview reuses once; since sdk-v2 fd3db9b the kind and the HEAD are read in one batch, so a file link costs the same round trips as opening the file. A file whose kind was read but whose HEAD then failed shows in its own pane as "couldn't be confirmed", with Try again (which reads it afresh), never as a folder or a generic error. A folder's link lists the folder (and survives a reload) and is never read as "Confirmed not present". The folder trail (the breadcrumb, and the path a folder restore needs) follows the URL only when the URL changes, once its link's kind is known for the current session: back along the trail to a folder on it, a trail of its own for a folder off it (a reload, a shared link), none at the root. A click changes the trail and then the URL; the URL just left is never acted on (`FolderNav.arrive`). A folder link fronts Files on a phone; a file link fronts Preview. Address (home) and topic links say they're coming soon. A file link opened fresh lists nothing until the person chooses to browse. See `file-operations.md`.
- Routes longer than 8,192 characters (a 64-principal Lens is about 4.3 KB) are refused with a visible message, never truncated.
- Link strings are only ever produced by the SDK's `link()` and parsed by its `parseLink()`. The router reads only the head (and, for old links, the SDK's `splitRealm` from the dependency-free `@efs/sdk/links`).

## Settings

| Layer | Source | Notes |
|---|---|---|
| Built-in | the bundle | no networks; appearance follows the system |
| Operator | `efs.config.json` beside `index.html` | static, public, validated input; never a backend |
| User | IndexedDB `efs-client` / `settings` / `user` | `efs-settings/1`, revisioned |
| Saves (slice C) | IndexedDB `efs-sdk-journal` (the SDK's write journal), created at the first real submission | the SDK's journal records; see `writes.md` |
| Dev persona (named exception) | sessionStorage `efs-dev-persona`, this tab only | the dev account a tab chose on a local test chain (`writes.md`, "Dev accounts") |

- **Writes are compare-and-set on `revision`.** A second tab gets `CONFLICT` instead of silently overwriting. Saves are announced on a BroadcastChannel so other tabs reload.
- **Unknown fields survive.** A settings record from a newer schema is shown read-only and never overwritten, which keeps rollback to an older client safe.
- **Guest visits write nothing.** Boot opens the database without creating it; e2e asserts no database, storage, cookie or worker exists after a visit that also opens Settings.
- **One named exception: the dev persona** (PM, 2026-11-25, for James: "two tabs, two people"). Besides the settings record and the save journal, the client keeps exactly one other key: `efs-dev-persona` in sessionStorage, the dev account a tab picked, so a reload keeps it and each tab can act as a different persona. It is written only when the person picks a dev account, only on a local test chain (a network whose RPCs are all on this computer, `devAccountsOf`), and read and written in try/catch, so blocked storage just asks again. It never exists on a hosted or production config. Any other new storage still needs a decision of its own.
- **Settings → About** replaces C0's diagnostics disclosure. The release manifest is fetched only when Settings opens, never at boot.
- **The boot rule changes**, aligned with system-profiles ("NetworkBootstrap reads LocalSelectionState"):
  - *Before:* "Guest boot stays wallet-free, storage-free and network-free apart from its own static files."
  - *After:* "Guest boot is wallet-free. It reads only the settings record and the operator's `efs.config.json`, writes nothing to storage unless the user saves a setting, and contacts the network only through the selected RPC and gateways."
- **Appearance has a localStorage mirror** that the classic boot probe reads, so the first paint uses the right scheme. IndexedDB remains the truth.
- **The saves banner's row hint is gone** (2026-12-12). `shell/banner-hint.ts` kept `saving.bannerRows` in the settings record so the first paint could hold the banner's rows above the header (PM ruling (a), 2026-12-11). The saves notifications now float over the page and need no room, so nothing writes it; a stored one is dropped on read (no migration: it was never a choice of the person's).
- **A person's own view** (`lens-editor.md`) is a field of the settings record: `network.overrides[<network id>].lens`, the accounts' principal ids in order. It replaces the site's view (the operator's `lensList` and the deployment's own default) on that network until "Reset to this site's view" removes it; on a shared path gateway it lasts for the tab, as every setting does there. No other storage.
- **Export and import** are plain JSON files. The export warns that RPC URLs can contain API keys. Settings are per origin: a different IPFS CID or host starts empty, so export/import is how settings move between them.

## Hosting profiles

Browser storage belongs to an origin, and how a copy is hosted decides what its origin is (decisions: `offline-brief.md`, PM 2026-11-25).

| Hosting | Origin | What the app does |
|---|---|---|
| Static host or custom domain, at the root or under a path prefix | its own | everything; settings and the save journal persist per origin |
| IPFS CID subdomain (`<cid>.ipfs.gateway`) | its own, new for every release | everything; state starts empty at each release |
| IPFS path gateway (`gateway/ipfs/<cid>/…`, `gateway/ipns/<name>/…`) | **shared** with every site that gateway serves | **read-only**: settings last for the tab (no IndexedDB, no appearance mirror), no save journal, no wallet; Connect and Edit explain why and link to the isolated copy |
| Swarm (Bee) path gateway (`gateway/bzz/<ref>/…`, the app as a collection; `hosting-swarm.md`) | **shared**, as an IPFS path gateway | **read-only**, the same way; only a configured isolated copy is offered (Swarm has no subdomain form to derive) |

- **Detection is the address alone** (`platform/hosting.ts`), before any storage is opened.
- **The isolated copy** is the operator's `delivery.isolatedCopy` in `efs.config.json`. Otherwise it is derived: the subdomain-gateway form of the same CID (CIDv1 base32 only) or IPNS name, never on an IP-address host. A Swarm path gateway derives none. With neither, the notice says to open the app from its own address.
- **Install metadata:** `manifest.webmanifest` (fixed `id` `/`; `start_url` and `scope` `./`) is linked only when `delivery.stableOrigin` names this origin. The offline/Service Worker profile will run only there (pending James's choice of origin).

## Network configuration

- An effective network is the operator's definition overlaid with the user's replacement RPC and gateway lists, enabled entries only, in the user's order.
- The client hands the SDK only that ordered list. The SDK records an endpoint as its label or origin, never the full URL (ledger: result shape).
- **Accepted endpoints:**
  - https/wss anywhere;
  - http/ws on loopback only (`localhost`, `127.0.0.1`, `*.localhost`) for a user's own node;
  - no user-info credentials;
  - no IPV6 literals, because CSP can't allow them.
- **The header shows the active network and endpoint label** ("a default endpoint is named input, never invisible authority").
- **Chains as drives:** every network `efs.config.json` lists is a drive, named by its `label`: a top-level node of the File Browser's folder tree, and the first crumb of its location bar, with a drive menu (`wa-dropdown`) when there is more than one. One drive is open at a time; choosing another goes to its root by the route's head (`formatRealmRoute`, `shell/drives.ts`). The shell mounts the app again for each drive, since an app's caches (tree, names, listings, trail) are keyed by path, never by network, and focus follows the choice to the new mount's tree node or drive menu. Other drives open without switching only in a later step. A network's name is never cut where it is drawn, so a local chain's "(Local)" (`pnpm demo:humanode`: "Humanode Testnet (Local)", its count chain "Humanode (Local)") never reads as the real network (PM 2026-12-11): the tree wraps it, the crumb holds it whole at 320 px, and the header's chip draws the name whole and ends only the words after it (" · Local anvil") in an ellipsis.
- **The reader pool** (`shell/reader-state.ts`): a drive's pinned SDK session is kept when another comes into view, so going back is instant (no deployment fetch, no pin reads). `AppHost.reader` is always the drive in view. The pool holds at most `READER_POOL_CAP` (4) sessions, the one in view never pushed out; beyond it the one out of view longest is dropped (its reads aborted) and simply opens and pins again when visited. Why 4: each session holds its own SDK caches, verified bytes up to 32 MiB by the SDK's default byte store, so four keep a tab near 128 MiB at worst, and sites set up one to three networks today; raise it when sites set up more. A drive whose endpoints change in Settings, or whose view the person changes (`lens-editor.md`), is opened again: one new session, its reads made once.
- **Saves on other drives:** the saves banner lists the drive in view's saves in full, and for each other drive with saves still open one line, "N open on <drive>", linking to its root (PM ruling). The counts come from the browser's journal alone (no chain reads), through the pool's instance or one opened for the count and never pinned or kept. What this tab knew of a drive's saves (drafts for "Review changes", paused sends, "Saved" rows) is kept while another is in view; the rows themselves are read again from the journal on return, as after a reload.
- A local node reached from an HTTPS-hosted copy triggers the browser's local-network permission prompt. The UI must distinguish "blocked by browser permission" from "node down".
- **A public network's own fields** (all optional, the operator's to set):
  - `testnet: true` puts a "Test network" tag beside the network's name in the header (and in its accessible name).
  - `nativeCurrency` (`{ name, symbol, decimals: 18 }`, as EIP-3085 has it): a wallet that answers "unknown chain" (4902) to Switch is offered "Add <network> to your wallet" (`wallet_addEthereumChain`, one more prompt, from a click). Only the operator's https RPC endpoints are handed to the wallet, never the person's own (theirs may carry a key); with none, nothing is offered.
  - `faucet` (`{ url, label }`, an https URL; on a `testnet` only, refused elsewhere): where the test coin comes from. The wallet panel and a save stopped for funds link to it ("…get some free from its faucet:"), as a plain link opened in a new tab; the app never contacts it. An optional `swap` (the same `{ url, label }` shape; a malformed one refuses the whole faucet) is for a faucet that pays into the network's native accounts first (no preset has one: Humanode's Testnet 5 bot pays an EVM address directly): the faucet line gets a second line linking where to move the coins to the wallet's account. Faucet and swap URLs come from the network operator's own docs, cited beside the preset, never from a chain list: an impostor faucet bot is a known phishing pattern.
  - `finalityMinutes` (2–240): a confirming save says it "becomes final in about N minutes, with or without this page open", so a public chain's wait (Sepolia: about 15) doesn't read as stuck. Absent, it says only "Saved · confirming".
- **Serving the build for one network:** `pnpm serve:sepolia --deployment <efs-deployment.json>` serves `apps/web/dist` with an `efs.config.json` for Sepolia (Tenderly's public gateway, then PublicNode, `testnet`, `nativeCurrency`, `finalityMinutes: 15`) and the document, both from memory, so nothing is written into the build. `pnpm serve:humanode --deployment <file>` does the same for Humanode Testnet 5 (chain 14853, Humanode's public RPC, `eHMND` as the chain list names it, the Telegram faucet bot, from Humanode's docs, no `finalityMinutes`: blocks are finalized within about 20 s). `pnpm serve:network` takes `--chain-id --label --rpc --currency --testnet --finality-minutes` for any other chain. A document for another chain, one that isn't JSON or one with no core is refused at start. Against a local fork, pass `--rpc http://127.0.0.1:<port>/`. The RPC order matters for writes: PublicNode caps `eth_estimateGas` at 50,000,000 gas, below what an upload part needs, so it comes second; a person's own endpoint (with their key) goes first, by adding it in Settings and moving it to the top.
- **A site anyone can host:** `pnpm site:bake` takes the same options and writes the same two files into a copy of `apps/web/dist` (`--out`, a new or empty folder), so the folder is the whole site: 33 files, about 2.2 MB, under any path on any static host. It names no gateway lists, so a reader gets the client's default public gateways (Filebase and Pinata for IPFS, arweave.net and ArDrive for Arweave, the Swarm Foundation and bzz.limo for Swarm; `reads.md`, Default gateways), used only when a file stored there is opened, and listed by name in Settings to change or remove. Beyond that it fetches nothing but its own files and the network's RPC. It is the build's bytes plus the two data files, so its release identity is the build's. Reading needs no wallet; Connect still works, through the reader's own wallet. With `--home '#<head>/<link>'` the bare address opens that link (see the operator's start link above).

## Appearance and themes

- Web Awesome's theme system is the design system. There's no parallel `--efs-*` vocabulary.
- EFS themes are one stylesheet of `--wa-*` overrides under `.efs-theme-<id>`, in both schemes. `cypher` (the default) is monospace accents, a green-on-black terminal palette in dark and ink-on-paper in light. `paper` is a quieter reading theme.
- `wa-light` / `wa-dark` follow the system unless the user chooses otherwise.
- Stored settings hold only mode and theme ids, never Web Awesome attributes.

## Icons

- `<wa-icon>`'s default mode fetches each SVG and assigns it with `innerHTML`, which enforced Trusted Types forbids: icons silently never render.
- Both icon libraries (`system`, which Web Awesome's components use internally, and `default`, ours) run in sprite-sheet mode against one same-origin sprite, `icons/efs-icons.svg`, generated by `tools/build/icons.ts` from Web Awesome's system set and the app icons listed there (Font Awesome Free, CC BY 4.0, attributed in the sprite and `THIRD_PARTY_LICENSES.txt`). No CDN, no `innerHTML`. `pnpm icons` regenerates; the build fails on drift.
- App code names icons through `appIcon()`, typed against the generated ids, so a typo is a type error.
- Sprite-mode icons give no load or error event (Web Awesome's icon docs say so). Boot fetches the sprite once (`force-cache`, so the `<use>` references reuse it); if that fails, `<html data-efs-icons="missing">` turns icon-only controls into their text labels.

## Failure behaviour

| What fails | What the user sees |
|---|---|
| A required browser feature | The static "can't run" message from the boot probe; none of our code runs |
| A startup module or the stylesheet (Web Awesome and app styles) | The static "didn't load" message with a Reload link to this document |
| The icon sprite | The working shell, with icon-only controls shown as text |
| An app's lazy chunk | The shell, with "This app didn't load" and Try again (a page reload: browsers keep a failed module fetch in their module map, so an in-page retry can't succeed). WebKit needs one more condition: no lazy chunk is preloaded at run time. When Vite's import helper preloads a lazy chunk (`<link rel="modulepreload">`, for each static dependency it lists) and that load fails, WebKit keeps the failed response in its memory cache, and the reloaded page's `import()` reuses it with no request; a failed `import()` alone is not kept (measured 2026-12-08: resource timing showed the reused failure with no fetch; skipping the preload links recovered 3 of 3). So the build writes no runtime preload of a script (`modulePreload.resolveDependencies` in `vite.config.ts`: a dynamic import fetches its own graph; `index.html` keeps its preloads for startup), and `check-graph` fails any runtime preload list naming a script, whatever the chunk split. It replaces slice B's rule (an app's entry chunk imports only startup chunks), which held for one chunk shape: sdk-v2 16e7574's split gave the Files entry four preloaded dependencies and broke Try again in WebKit. `fallback.spec.ts` in WebKit is the guard (240 of 240 on that shape with the fix). |
| The operator config is absent or invalid | The shell; the File Browser explains there is no usable network. The build ships an empty `efs.config.json`, so a normal visit never 404s |

## Outcomes

`ui/outcome.ts` maps the SDK's status vocabulary (read, coverage, bytes, write, pin) to a tone, a message and a retry hint. Statuses are open unions, so an unrecognized code always renders as "unrecognized, not success" with its raw code. Only `COMMITTED` ever renders as done. The mapping is built and tested; the `<efs-outcome>` element that renders it arrives with the first SDK reads, where there is something to render.

## Security policy (CSP)

The meta policy (`apps/web/vite.config.ts`), checked directive by directive in e2e:

```text
default-src 'self'; script-src 'self';
style-src 'self' 'sha256-<wa-page mobile styles>' 'report-sample';
style-src-attr 'unsafe-hashes' 'sha256-<"display: block; height: 0;">' 'report-sample';
img-src 'self' data: blob:; media-src blob:; font-src 'self';
connect-src 'self' https: wss: http://localhost:* http://127.0.0.1:* http://*.localhost:*
            ws://localhost:* ws://127.0.0.1:* ws://*.localhost:*;
worker-src 'self'; object-src 'none'; base-uri 'self'; form-action 'none';
require-trusted-types-for 'script'; trusted-types lit-html
```

- `connect-src` is scheme-wide so users can add any RPC or gateway; `script-src 'self'` and enforced Trusted Types keep that from becoming an exfiltration path.
- **Trusted Types:** the only policy is Lit's own, named `lit-html` (lit-html 3.x creates it, pass-through). Because it passes strings through, `unsafeHTML`/`unsafeSVG`/`unsafeMathML` are banned in our source (Biome). Web Awesome creates no policy. The default no-duplicates rule makes a second Lit copy fail loudly.
- **The two style hashes** cover the only inline styles Web Awesome renders from markup: `<wa-page>`'s mobile-breakpoint `<style>` (depends on the Web Awesome version and `mobile-breakpoint="93rem"`, shell.ts) and one `style` attribute on its empty measuring div. `'unsafe-hashes'` admits only an attribute whose entire text matches that hash; every other inline style stays blocked. Without it, every page load logged a CSP error. e2e recomputes both hashes from the live page and fails with the new value when either drifts (a Web Awesome bump will do this).
- Styles set through CSSOM (`el.style.x = …`, Lit's `styleMap`) are not inline styles under CSP and are unaffected.
- `img-src data:` is for Web Awesome's `native.css` form-control glyphs, and for SVG previews (a `data:` URL of the VERIFIED bytes, never `blob:`; see `reads.md`).
- `img-src blob:` and `media-src blob:` (slice G) are for showing a file's VERIFIED bytes as an image, audio or video in the Preview. The client creates those `blob:` URLs only after verification, from bytes it holds, and revokes them when the read is replaced. Nothing else is fetched through them.
- Unusable Web Awesome helpers under this policy: `wa-markdown` and `wa-include` (they assign HTML strings), `toast.create(…, { allowHtml: true })` (it assigns `innerHTML`; the default plain-text form sets `textContent` and is fine), and that helper's `icon` option (it creates a default-mode `<wa-icon>`, which never renders here; see above). Markdown rendering will need our own Trusted-Types-safe renderer.
- The SDK confirmed (2026-11-24) its browser entry points use no WebAssembly, eval, workers or DOM sinks, so it needs nothing beyond `connect-src`.

## Accessibility of the write flow

- **Two live regions announce saves, always in the shell.** When a save's outcome changes, the shell writes the banner's words into one of two visually hidden paragraphs:
  - progress and success ("Saved · confirming", "Saved") go to the polite `role="status"` one (`.efs-announcer`);
  - a save that needs the person ("Partially saved (1 of 2). You declined part 2 in your wallet.") or may not have gone out ("Your wallet lost its connection. Checking…") goes to the assertive `role="alert"` one (`.efs-announcer-urgent`), so it is heard wherever the person is (PM, 2026-12-04; then the banner scrolled away with the page, now the notifications may be collapsed to one line).

  Which is which is `sayUrgently` (`shell/save-row-state.ts`). Regions inserted along with their text (the banner appears only once there are saves) aren't reliably read out, so banner rows themselves carry no live role. While a modal dialog shows, the page outside it is inert and a change there goes unheard (a save is handed to the banner as its review closes): the shell holds the words until the dialog has closed (`wa-after-hide`, then a timer, so Web Awesome's focus return and the Files app's own don't cut the alert off; focus arriving, or a look every half second, catches a dialog removed while open). Words are held by save, so a save's later news replaces its earlier: a warning that has since settled isn't said late. The same words again are said again (the region is emptied first), and the row's own state carries no live role, so nothing is said twice.
- **A save is said where the person is, too.** A listing row shows the worst state of the unsettled saves at its place, in the banner's words: "Not saved" or "Partially saved (1 of 2)" (it needs the person), then "Checking" (the network decides whether it went out), then "Saving". A save held back for an earlier one of the same bytes reads "Saving" until that one has settled, then "Not saved" (the banner offers to send it). All but "Saving" offer Show, named "Show this save in your saves" as one message (its visible word first, WCAG 2.5.3), which focuses the save's row in the banner: a group named by its message, focusable only until focus leaves it.
- **Focus is never dropped.** Opening Edit focuses the text; closing the editor (sent, cancelled, or "show the newer version") returns focus to Edit once the file is back on screen, or to the Preview pane if Edit isn't offered. A reload enters "opening" at once, so focus waits for the new content rather than landing on the old.
- **Keyboard only, axe clean:** `tests/e2e/a11y-writes.spec.ts` drives Edit → connect → Review → Send from the keyboard and runs axe (WCAG 2.2 A/AA) on the Preview, editor, wallet dialog, review dialog and banner, light and dark.
- **Preferences:** `prefers-contrast: more` (quiet text and borders at full contrast, thicker focus ring) and `prefers-reduced-transparency` (solid overlays) join `forced-colors` and color scheme; Web Awesome handles reduced motion in its components.
- **Not automated:** a screen-reader pass (VoiceOver, NVDA) needs a person; see the PR notes.

## Time budgets

`tests/e2e/budgets.spec.ts` (Chromium, CPU slowed 4×, replayed chain answers so only the client's own work is timed) fails when the shell isn't on screen (`efs:booted`) within **800 ms**, or the first verified file text (`efs:preview-verified`) within **3.8 s**, of navigation start. Each run attaches its numbers (`budgets.json`) to the test report, and the e2e-static job logs them as a `budgets: {…}` line.

The budgets are 2.5× CI's median, rounded up to the next 100 ms (PM, 2026-11-25; they were a provisional 1.5 s and 4 s until CI's numbers were in). They exist to catch big regressions, not small ones: at 2× the slowest sample sat only about 1.4× under the budget, close enough to flake, and a flaky gate gets ignored. CI samples, in ms:

| CI run | booted | preview-verified |
|---|---|---|
| 45559283511 | 390 | 1,955 |
| 45560082736 | 283 | 1,413 |
| 45560815916 | 294 | 1,143 |
| 45560804448 | 488 | 2,458 |
| **Median** | **342** | **1,684** |

CI runners vary about twofold between runs: the last two rows are main with a docs change and main with slice G, which measure the same locally (480–730 ms before G, 480–510 ms after), yet CI put them at 1,143 ms and 2,458 ms. An Apple-silicon laptop measures about 130 ms and 500 ms, so set budgets from CI, never from a laptop. If a run trips a budget with no code change behind it, re-measure and record the new samples here rather than raising the number to make it pass.

**The tag, word and address views** have the same two budgets (`client-budget-views`, its own recorded transcript): each loaded fresh as a guest, the shell within **800 ms** and the view's first list within **3.8 s**. A view's end point is its first rows, or an honest empty or unknown state, marked once per page load (`platform/marks.ts`): `efs:topic-listed` (a tag), `efs:word-listed` (a word's places) and `efs:listing-listed` (an address's entries, or any listing). Their numbers are attached as `budgets-views.json` and logged as `budgets (views): {…}`. Laptop samples, 4× slowed (CI's will be added as they come in; set nothing from these):

| View | booted | listed |
|---|---|---|
| Tag (`/photos/sunsets`) | 127–135 | 505–536 |
| Word (`sunsets`) | 73–76 | 349–367 |
| Address | 74–76 | 434–483 |

CI samples (ms), as they come in:

| CI run | tag booted / listed | word | address |
|---|---|---|---|
| 45738636212 | 272 / 1,336 | 163 / 871 | 241 / 1,420 |

**Tightened 2026-11-27 (PM: 2.5×, not strict 2×)** from 900 ms / 4.3 s to **800 ms / 3.8 s**, from 8 green main runs (45869306155 to 45918927230):

| Measure (ms) | Median | Max | Budget |
|---|---|---|---|
| booted (file) | 304 | 342 | 800 |
| preview-verified | 1,496 | 2,266 | 3,800 |
| tag booted / listed | 323 / 1,580 | 755 / 2,241 | 800 / 3,800 |
| word booted / listed | 214 / 969 | 226 / 1,225 | 800 / 3,800 |
| address booted / listed | 215 / 1,361 | 556 / 2,428 | 800 / 3,800 |

Strict 2× (about 610 ms / 3,000 ms) would have failed a healthy run: a tag view once booted in 755 ms (45913100425). A flaky performance gate gets ignored, which is worse than a looser one. **When a budget fails, its message names the measured value, the budget and CI's median** (`budgets.spec.ts` `CI_MEDIAN_MS`, from the table above), so a real regression is plain. **If one trips twice on healthy commits, re-measure and tell the PM: never just rerun, never just bump.** The 755 ms tag boot sits 45 ms under 800 ms: it is the one to watch.

At 320 px the three views are checked in all three browsers (`tags.spec.ts`, `client-views-320`): the page never scrolls sideways, and nothing in the Files pane reaches past the screen's right edge, which also catches a long path or address that a pane would otherwise clip.

## Startup budget

Lit, Signals and Web Awesome are now startup code, a deliberate change from C0 (whose startup set was 13,615 B brotli). The 250 KiB budget is now a failing gate in `tools/build/check-graph.ts`, and counts the icon sprite as well as everything `index.html` loads.

| | Brotli bytes |
|---|---|
| C0 startup set | 13,615 |
| Slice A startup set (HTML, probe, JS, CSS, sprite) | 118,363 |
| Budget | 256,000 (250 KiB) |

The File Browser's own code is a separate lazy chunk. The SDK will live in that chunk, not in startup: its guest read path is about 24 KB brotli, and it uses viem/ox internals that the startup gate forbids.

## Known Web Awesome 3.15 issues, worked around here

- Sprite-mode `<svg>` has no `viewBox`, so its width fell back to 300px and overflowed the page; our icon mutator sets `width: 100%`.
- The tab group's scroll buttons keep the inner button's padding inside a 1.5em box and spilled past the page at 320px; fixed through `::part(scroll-button__base)`.
- `native.css` gives form controls an explicit `display`, defeating `[hidden]`; an unlayered `[hidden] { display: none }` restores it.
- The drawer's default 25rem is wider than small phones; capped at `100vw`.
- `<wa-page>`'s skip link is `href="#main-content"`, which would rewrite our hash route; the shell intercepts it and moves focus to `<main>`, and in-page anchors never change the route. `<main>` is focusable (`tabindex="-1"`) only from the skip link until focus leaves it: with a standing `tabindex`, a click on plain text in a pane focused `<main>`, and Page Down, Space and the arrows then scrolled from it, which the app layout never scrolls, instead of the pane clicked (PM 2026-12-11; `tests/e2e/app-layout.spec.ts`).
