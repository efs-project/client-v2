# Folder themes

A folder's look can be chosen by its poll (`view.poll.json`, `file-operations.md`, "A folder's poll"). What the poll votes on is a **theme file**: Web Awesome's own theme vocabulary (its `--wa-*` tokens) in a light and a dark set, plus a backdrop. It is data, never CSS: the client writes every rule itself from checked values. (Until 2026-12-12 a choice was a view settings file, `efs-view/1`, naming a sanitized CSS file that styled the Wiki's box only. That path is gone, with no shim; why is under "Why not CSS" below.)

## What gets themed

- **The area of the three panes** (Wiki, Data, Selected item), their headers included: the shell wraps `<efs-pane-host>` in `<div class="efs-area">` (`shell/shell.ts`), and the app hands it the theme as `AppMount.area` (`shell/apps.ts`).
- **Never** the top bar, the location bar, the navigation tree, the saves banner or any review, cost or wallet dialog: they are outside the area.
- **Inside the area, a trusted block (`.efs-trusted`) takes the theme's colours, font family and corners, and keeps everything else of the app's** (the pin, below): a vote button, a cost, the poll's Test or gate mark, what a vote did. Every `wa-dialog` rendered in a pane (the editor, a vote's review, Start a poll) keeps the app's look exactly.

Each pane keeps its box: a theme never moves a divider or changes a pane's width. Inside each pane's edge is a transparent gutter (1rem, 0.75rem on a screen under 40rem wide; the app's, not the theme's) where the backdrop shows; on a screen 93rem wide or more a 2.5rem band of the backdrop also shows above the cards (height only, so no pane's width changes; no band on a phone). Inside the gutter the pane is Web Awesome's card (`wa-card`, `shell/pane-card.ts`) drawn from the theme's tokens: an opaque card of its `surface-default`, with its panel line (`--wa-panel-border-*`) and corners, and its header on `surface-raised` (`app.css`, "A folder's look"). The backdrop colour is opaque, so under the app's dark cypher look the animated grid and the glass panels stop at the themed area: inside it, only the theme's backdrop and cards (`ui/cypher-look.css` leaves the area alone). A trusted block in a themed card is an opaque inset of the theme's own `surface-default`, never the backdrop.

## Which theme applies

- **The poll's winner** (`pollResult`) applies once someone has voted; on a tie, the first listed of the tied choices. **With no votes the look poll sets nothing** (James 2026-12-13: "If no theme is voted then the folder defaults to the normal EFS user chosen theme"): the area has no `data-efs-theme`, exactly as with no look poll, and nearest-first carries on upward (`polls.ts` `unvotedSetsNothing`, `place-settings.ts` `walk`). The poll panel, its Governance row and the Wiki's line say "No votes yet: this folder keeps the app's look until someone votes". The front-page poll still takes its first choice with no votes (a folder needs a page).
- **Nearest first.** `theme` is a setting that inherits (`polls.ts`, `inherits`): a place takes its own theme poll's winner, else the nearest shared path above it that has one (`place-settings.ts`, `placesUp`). `/humanode/themes/` takes `/humanode/`'s theme. A folder opened by its own link has no path above it the read can name, so only its own poll counts.
- **The reader's appearance picks the set:** the area carries `wa-light` or `wa-dark` with the shell's scheme, live.
- **Plain view** (below) turns it off for that folder.

**Reads.** Entering a place looks up each setting poll by name (`lookupEntry`, one batch, all at once, fixed order). For `theme` at a shared path of depth *d* that is *d* lookups instead of one: **d − 1 added reads per folder page** (none for a folder opened by its link, none for `front-page`, which doesn't inherit). The nearest answer that isn't "none" decides; a nearer place that can't answer is "unknown", never a farther poll. The theme file and its images are read once per winner (keyed by the poll's place, the winning revision and reduced motion), so moving between folders under the same poll reads nothing again.

## The theme file (`efs-theme/1`)

```json
{
  "schema": "efs-theme/1",
  "about": "One line on what it is.",
  "light": {
    "tokens": { "--wa-color-surface-default": "#eef6e4", "--wa-font-family-heading": "rounded", "…": "…" },
    "backdrop": { "color": "#dcebc8", "layers": [{ "gradient": { "type": "radial", "stops": [{ "color": "#f2b705" }, { "color": "#f2b70500", "at": "60%" }] } }] },
    "rule": { "width": "3px", "gradient": { "type": "linear", "angle": 90, "stops": [{ "color": "#f2b705" }, { "color": "#0e8f7e" }] } }
  },
  "dark": { "…": "…" }
}
```

Parsed whole by `apps/files/theme-file.ts`. Any unknown key, anywhere, refuses the file (`theme-invalid`, with where); an unknown schema, including the old `efs-view/1`, is `theme-unknown`. Limits: 16 KiB of UTF-8 JSON (a BOM is allowed).

**Tokens** (`theme-tokens.ts`, `THEME_TOKENS`): a wide allowlist of Web Awesome's own theming tokens, each with a type that says how its value is written:

| Type | Tokens | Value |
|---|---|---|
| colour | surfaces, text, focus, every role's fill/border/on at each level, form controls, tooltips | `#rgb` or `#rrggbb`, opaque |
| colour with alpha | `--wa-color-shadow` | `#rrggbbaa` too |
| font | body, heading, code, longform | a named system stack: `system`, `mono`, `geometric`, `rounded`, `humanist`, `serif`, `slab` (no font is ever loaded) |
| weight | the weights, the form label's | 100 to 900 |
| scale | font size, space, border width and radius, shadow offsets, blur, spread | a number within `SCALE_BOUNDS` |
| length | radii, border widths, panel line, form control border, tooltip radius | px or rem, bounded |
| focus width / style | the focus ring | at least 0.125rem; never `none` |
| border style | the panel line | `solid`, `dashed`, `dotted`, `double` or `none` |
| duration | transitions | 0 to 1000 ms |

Required in both sets: the surfaces, the text colours, focus, the brand's fills and `on` colours, and the neutral quiet fill and its `on` colour. A role's `on` colour and its fill come together or not at all. Nothing that writes text (`content`), loads anything (`url()`), or names a selector can be written: there is no place in the file for it.

**Backdrop:** an opaque colour, and up to 8 layers, each a gradient (linear or radial, repeating or not, 2 to 12 hex stops) or an EFS image, with an optional size, position and tile. **Rule:** an optional gradient band under each pane header (`border-image`).

**Images** are EFS files, named as paths from the poll's folder (at a shared path the names above the last are sub-paths) and read in the poll's Lens through the SDK as VERIFIED bytes. They must sniff as SVG, PNG or WebP by those bytes, never by name. **Limits: 64 KiB per image, 8 per theme** (`view-model.ts`, `THEME_IMAGE_MAX_BYTES`): each becomes a `data:` URL held in a stylesheet in memory for as long as the theme applies, so the cap is what a backdrop tile needs, not what a photo would. An SVG is only ever a CSS image, so its scripts never run. Under `prefers-reduced-motion: reduce` an image that animates by itself is left out. An image that can't be used is left out and counted ("images left out"); the theme still applies.

## Solid surfaces only (the contrast floor)

**Text never sits directly on an image or a gradient.** A theme declares solid, opaque colours for everything that holds text or controls (pane body, rows, headers, panels, form controls, tooltips), and the floor is computed only from the theme's text and indicator tokens against those colours. Images and gradients are decoration behind and between the surfaces: the backdrop in the gutters and the header rule. A surface token that isn't an opaque colour is refused. A design that wants a see-through panel over a starfield fakes it with a solid tint.

Why: a floor computed from tokens is exact, cheap and the same in every browser. Checking text over an image would mean sampling pixels from a canvas, which depends on layout, scaling and the font, can't see what an image will look like at another size, and gives a number that changes from one reader to the next. (PM, 2026-12-12: no canvas sampling.)

**The floor**, computed at load for both sets before anything else is read (`floorPairs`, `floorMiss`):
- 4.5:1 for text: normal, quiet and link text on each surface and on the quiet fills a row sits on when selected or hovered; each role's `on` colour on its fill; a form control's value, label and hint on its background; a tooltip's text on its own.
- 3:1 for indicators: the focus ring, the brand's loud fill (a selected mark, a leading bar) and its loud border on each surface.
- What a trusted block draws (the pin, below): a filled button's edge (the neutral loud fill, Vote) at 3:1 and a plain button's words (neutral on quiet, Withdraw my vote) at 4.5:1 on each surface, and the words on each neutral fill at 4.5:1. Where the theme leaves the neutral role out, a trusted block derives it from the colours every theme must give (`TRUSTED_DERIVED`: the loud fill is the text colour, its words the surface, a border the quiet text), never from Web Awesome's palette, so the floor checks what is drawn.
- A token the theme leaves out is checked as what Web Awesome derives it from (a form control's background is the default surface).

A theme that misses the floor in either set is **refused whole**: the plain view, and the Wiki's line says which pair, which set and the ratio (`theme-contrast`: "The theme's dark colours are too faint to read safely: --wa-color-text-quiet on --wa-color-surface-default is 3.9:1, under the 4.5:1 this app requires."). Under `prefers-contrast: more` quiet text and the surface border take the normal text colour.

## The pin (`pinCss`)

The generated sheet ends with the pin. `:root` keeps the app's value of every pinned token as `--efs-app<token>`; the pinned list is the allowlist plus every token Web Awesome's installed theme declares (`PINNED_TOKENS`), so a token the area re-derives from the theme's values is put back too. A unit test (`theme-tokens.test.ts`) fails if a token in the allowlist or in Web Awesome's `default.css` is missing from the pin. A theme can't name the pin's own tokens (`--efs-app…` isn't on the allowlist).

- **A dialog in the area** (`wa-dialog`: a review, a cost, Start a poll, the editor) is the app's look, exactly: every pinned token put back, with the app's body font, colour and line height.
- **A trusted block** (`.efs-trusted`: a vote button, a cost, the gate's mark, what a vote did) sits on an opaque block of the theme's own `surface-default`, with no background image, so the backdrop never shows under it. A theme may change, in it:
  - its colours: surface, text, the neutral role a button draws, focus ring (every pair the floor checks, above: a theme that misses one is refused whole, the usual line);
  - its font family;
  - its corners.
- A theme can't change, in a trusted block (put back to the app's, `TRUSTED_THEMED`): the type, space and border-width scales, weights, line heights, border styles and shadows. Why: the floor is computed on colours only; a theme could set the border-width scale to 0 or a border style to `none`, which would erase an outlined control's edge; and a cost or a Test mark must never shrink below the app's size.
- **A callout in a trusted block** (what a vote did) keeps the app's colours: its role colours are Web Awesome's palette, which a theme can't see, so the floor couldn't check them against the theme's.
- **The gate's marks** take the colour of the words they sit with, never a role colour, in any theme. Test, verified humans and a custom gate are told apart by their words (the client's own, which a theme can't write), never by colour: `themes.spec.ts` gives every role the same colours and checks the words, names and states still differ.

Before 2026-12-13 a trusted block was the app's look entirely (its font, colours and near-black surface inside a pale theme: James, "the solar punk theme makes the poll page look bad"). The PM's ruling kept every security property of the pin and dropped only the forced font and colours.

## Plain view

The **Plain view** switch sits in the Wiki pane's header, at its inline end (James, 2026-12-11), whenever the folder has a poll: beside the pane's title side by side; where the Wiki is a tab, in the tab strip's row, or just under the tabs where both don't fit (320px). It turns the theme off for all three panes at that folder, and shows its README in place of a front page chosen by vote.
- The choice is kept in the local settings record (per network, at most 256 folders).
- It makes no chain write, no wallet prompt and costs no HMND.
- It is always reachable: it is the app's control, in a pane header the pin doesn't need to protect because a theme can only set token values.

## Why not CSS (the Wiki-box path is gone)

The earlier design let a choice name a CSS file, cleaned by a sanitizer and adopted in the Wiki's own shadow root (`theme.ts`, `theme-rules.ts`). It goes, with no shim:
- **Reach.** A theme now covers three panes, not one box; confining free CSS across panes that hold votes and costs would mean a sanitizer for every selector the app has.
- **Attack surface.** The sanitizer was a long allowlist of rules, functions and properties that every browser change could widen; a theme file has nothing to sanitize, since the client writes every rule.
- **One vocabulary.** Web Awesome's tokens are what the app is already styled with, so a theme restyles every control consistently, and the floor can be computed from them.

The wiki page's box (`efs-files-folder-view`) stays as the Wiki's own shadow root, still contained (`contain: layout paint style`), so a wiki page's layout keeps to its box.

## Residual risk

An image in the backdrop can paint look-alike text or badges. It sits only in the gutters and behind the cards, never under text, and every real label, count and cost is on an opaque surface (`.efs-trusted`: the theme's own surface colour, never an image). What a theme can now do to a trusted block is recolour it and change its font and corners, within the floor: it can make a Test mark the same colour as a verified one, but not change its words, its size or its outline's width. A visitor who distrusts a theme can switch to Plain view.

## Tests

- `apps/files/theme-file.test.ts`: the parser (types, bounds, unknown keys, CSS in a value, outside or climbing image paths), the floor in both sets (faint text, a button's words on its own fill, a focus ring, one-sided pairs), the CSS it writes (every selector the area's, the only `url()` a `data:` URL), and the seeded themes holding the floor.
- `apps/files/theme-tokens.test.ts`: the pin covers the allowlist and every token in Web Awesome's installed theme; a dialog gets every token back, a trusted block all but its colours, font families and corners; the gate's marks never take a role colour, and their words differ.
- `apps/files/place-settings.test.ts`: nearest first, one batch, a nearer "unknown" never falling through.
- `tests/e2e/themes.spec.ts` (every browser, built stylesheet and CSP, no chain): each seeded theme in light and dark with the chrome and a dialog exactly as without it and a trusted block keeping its words and the app's sizes on the theme's surface, in its colours and font, every text in it 4.5:1 or more, axe and zero outside requests; a loud theme; every role the same colour (marks still told apart by words, a busy vote by its state); refusals (hidden text, a hidden button label, CSS in a value, the pin's tokens, a selector, an outside image, the old schema, not JSON); EFS images; reduced motion; Plain view; the scheme switching live; no sideways scroll at 320 px.
- `tests/e2e/folder-themes.spec.ts` (the real app, a seeded poll): the three panes themed and the Test mark in the theme's colours at the app's size; Plain view on and off, remembered, nothing sent; the widths the same themed or plain.
- `tests/e2e/humanode-panes.spec.ts`: the demo's tie (Humanode), a vote that changes it (Solarpunk), and `/humanode/themes/` taking it (nearest first).
