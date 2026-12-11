# Folder themes

A folder's look can be chosen by its poll (`view.poll.json`, `file-operations.md`, "A folder's poll"). What the poll votes on is a **view settings file**. For HumanodeCon (James, 2026-12-08, planning `Decisions.md`), the only setting is a theme: a CSS file that styles the folder's own area and nothing else.

## The view settings file

```json
{ "schema": "efs-view/1", "theme": "themes/night.css" }
```

- `schema` must be exactly `efs-view/1`. Any other schema means the plain view, with a quiet note ("This folder's chosen look isn't used here"). It is never an error.
- `theme` is a path of names relative to the poll's folder. It is read in the poll's Lens and limited to 8 names; empty, `.` or `..` names are refused.
- `panes` is reserved for later. Other keys are ignored.
- Limits: 4 KiB, UTF-8 JSON (a leading BOM is allowed). A file that can't be read, isn't JSON, or isn't the right shape gives the plain view and a reason code.

Which settings file applies:
- **The poll's winner** (`pollResult`) applies.
- **With no votes, or on a tie,** the curator's first listed candidate applies.
- **The result and its gate badge show in chrome** next to the folder, never inside the themed area.

## The theme surface

The themed area is the Wiki pane's folder content (`apps/files/wiki.ts`): the README and the "In this folder" list. The Wiki is shown only while the folder has a README (James, 2026-12-10: dedicated panes for anything important, and a pane with nothing to show is not shown); the folder's summary is the Overview's, outside the themed area. These elements render in their own shadow root (`efs-files-folder-view`), with:
- the page's own stylesheets linked again inside it;
- the theme adopted last, there only.

A theme can style these classes:

| Class | What it is |
|---|---|
| `.efs-view` | The whole area: a grid with a gap |
| `.efs-readme`, `.efs-readme-body`, `.efs-readme-caption` | The README and its caption |
| `.efs-view-list-section`, `.efs-view-list-title` | The list's section and its heading |
| `.efs-view-list` | The list (`<ul>`) |
| `.efs-view-item[data-kind="file"]`, `.efs-view-item[data-kind="folder"]` | One entry |
| `.efs-view-name`, `.efs-view-name-text` | The entry's link or button, and its name |
| `.efs-view-kind`, `.efs-view-size` | The entry's kind and size |

Web Awesome's `--wa-*` custom properties can also be set on `.efs-view` to restyle the controls inside.

Everything else stays outside the themed area:
- the poll (question, its facts: who asked, who can vote, what it decides, standing; counts, gate badge, vote buttons, costs), in a pane of its own, Governance (`apps/files/governance.ts`), shown only while the folder has a poll. It is handed which polls to show and where its winner goes, and nothing else of the File Browser; the winner reaches the Wiki's theme through one signal (`Shared.settings.look` in `apps/files/entry.ts`, the look's row of the setting polls), so a separate Vote app later is a move;
- every review, cost and wallet dialog;
- the Plain view switch and Edit README (a pencil), in the Wiki pane's header (its `headerActions`), and in the Wiki's chrome above the area: what the poll chose;
- the Overview (the folder's summary and "Write a README"), the Files pane and the Preview.

Files are never hidden by the client. A theme can lay the list out however it likes, but it must keep every entry readable (the HumanodeCon themes keep at least 7:1 contrast).

## What a theme may do

The browser parses the CSS (a constructed stylesheet, so `@import` is never fetched). `apps/files/theme.ts` then walks the parsed rules and keeps only what `apps/files/theme-rules.ts` allows. Anything left out is counted, and the chrome says "parts of this theme were left out".

**Rules kept:**
- style rules and their nested rules;
- `@media`, `@supports`, `@container` and `@layer`;
- `@keyframes`, except under `prefers-reduced-motion: reduce`. Under it, every `@keyframes`, `animation-*`, `transition-*` and `scroll-behavior` is dropped, and so is an image that animates by itself (SVG animation, APNG, animated WebP). The preference is followed live: changing it reads the theme again.

**Rules dropped:**
- `@import`, `@font-face`, `@property`, `@counter-style`, `@font-feature-values`, `@page`, `@scope`, `@namespace` and `@starting-style`;
- any rule kind this client doesn't know;
- any selector naming `:host` or `:scope`, and a top-level selector starting with `&`. From inside the shadow root these could style the box itself, and an `!important` rule on it outranks the page's own;
- `@namespace` can't be deleted while other rules remain (CSSOM), so a theme with one is parsed again without it and cleaned from the start, rather than failing.

**Declarations dropped:**
- `behavior`, `-moz-binding`, `view-transition-*`, the anchor-positioning properties, and anything with a backslash escape;
- any function not on the allowlist (`theme-rules.ts`: `url()`, `var()`, colours, gradients, maths, transforms, filters, timing functions, grid tracks and shapes). So `image()`, `image-set()`, `-webkit-image-set()`, `cross-fade()`, `element()`, `paint()`, `attr()`, `src()`, `expression()`, `counter()`, `env()`, `-webkit-named-image()` and any function a browser adds later are refused;
- `content`, unless it is `""`, `none` or `normal`; strings in `quotes`, `text-overflow`, `hyphenate-character` and `text-emphasis-style`; any `list-style-type` other than a shape (`none`, `disc`, `circle`, `square`, `disclosure-*`); and any `counter-reset`, `counter-set` or `counter-increment` other than `none`. A counter at 9213 in `upper-alpha` would draw "MPA.", so a theme can't write words or numbers;
- `url()` anywhere except the image properties (`background-image`, `list-style-image`, `border-image-source`, `mask-image`, `mask-border-source` and their `-webkit-` forms). So `cursor`, `filter` and custom properties never take a `url()`.

**`url()` in an image property:**
- It must be a quoted, relative EFS path with no `:` anywhere. It is resolved from the stylesheet's own folder and may not climb above the poll's folder: in `themes/night.css`, `url("night-grid.svg")` is `themes/night-grid.svg`.
- It is read through the SDK as VERIFIED bytes and must sniff as SVG, PNG or WebP. The type is decided by those verified bytes (`sniffMedia`), never by the file's name or extension: a `grid.svg` whose bytes are a PNG is used as a PNG, and one whose bytes are neither is dropped. Limits: 64 KiB per image, 8 images per theme.
- It becomes a `data:` URL. SVG is only ever an image, so its scripts never run. After the rewrite, every `url()` in the value must be a `data:image/…;base64` URL, or the declaration goes.
- Any other `url()`, including any scheme, `//host`, query or fragment, means the declaration is dropped.

**Limits:** 16 KiB per stylesheet. A larger one gives the plain view (`theme-too-large`).

## Confinement

The `efs-files-folder-view` host has `contain: layout paint style`, `isolation: isolate` and `overflow: clip` (`app.css`). The effects:
- Nothing inside paints or takes clicks outside the box.
- `position: fixed` inside is fixed to the box.
- A `z-index` stays in the box's own stacking context.
- Counters inside don't reach outside.

The box has no visible frame and no caption (James, 2026-12-11: the themed area reads as the page; until then it had a dashed edge and a line above it, "Below: the folder's own look…"). What keeps a theme from passing for the app is not an edge but the containment above and the sanitizer below: nothing it draws leaves the box, it loads nothing from outside, and the poll, its votes and costs, every dialog and the Plain view switch are rendered outside the box (the poll in its own pane, Governance), where no theme reaches. An entry named "Vote yes · 0.5 HMND" is still only an entry: it opens a file or folder, never votes or pays.

The theme can't select anything outside the shadow root.

Everything rendered inside the shadow root is the theme's to style, including a Web Awesome component's insides through `::part()`. So controls (Web Awesome buttons, switches, spinners, dialogs) stay in chrome, outside the themed box. Inside it are only the README or summary and the entry list: links to files and plain buttons that open a subfolder, which a theme may restyle but which only navigate. A reader notice (with its Retry and Settings buttons) or a place is shown in the box unthemed: the theme applies only while the box shows the folder itself. That is what keeps `::part()` harmless; a change that puts a control inside the themed box needs this rule reviewed first.

**The sanitizer is the control; the CSP is a partial backstop.**
- `img-src 'self' data: blob:` and `font-src 'self'` apply to adopted sheets too, so an outside image or font the sanitizer missed would not be fetched from another host.
- `style-src` does not apply to constructed sheets. It still blocks an outside `<link>` stylesheet.
- `'self'` allows the app's own origin. On a shared IPFS path gateway, that origin also serves other people's content, so the CSP alone is not enough there. That is why every `url()` must pass the sanitizer's own checks.

## Plain view

The **Plain view** switch sits in the Wiki pane's header, at its inline end (James, 2026-12-11), whenever the folder has a poll (a view poll, or a front-page poll: `wiki.poll.json`, `file-operations.md`): beside the pane's title side by side; where the Wiki is a tab, in the tab strip's row while the Wiki's tab is in front, or just under the tabs where both don't fit (320px). In the tab order it comes after the tabs and before anything in the folder area. It turns the theme off for that folder only, and shows its README in place of a front page chosen by vote; the line saying what the poll chose stays in the body, where the area starts.
- The choice is kept in the local settings record (per network, at most 256 folders).
- It makes no chain write, no wallet prompt and costs no HMND.
- It is always reachable, because the theme can't style it.

## Width (the wide view)

A theme doesn't change the panes' widths (James, 2026-12-10: the 70% themed Overview was too wide). As for any folder, the Wiki is a prose pane, never wider than 42rem, and Files (or the Preview, with a file open) takes the rest (`shell/pane-widths.ts`, `docs/design/shell.md`); the box stays inside the Wiki's element, never moved to another parent by a theme, so its shadow root, sheet and confinement are untouched. A divider the person has moved, by pointer or keyboard, stays where they put it. Where panes are tabs (narrow screens) nothing changes.

## Residual risk (accepted, PM 2026-12-08)

An image inside the box can still *paint* look-alike text or badges. It stays clipped to the box, and every real label, count and cost sits outside it in chrome. A visitor who distrusts a theme can switch to the plain view.

## Tests

- `tests/e2e/themes.spec.ts` runs the client's own theme code in every browser, with the built stylesheet and CSP. It covers:
  - confinement: a theme trying to cover, hide or fake the TEST badge, the cost or the vote button fails, at the default size and at 1440 px;
  - offline: zero outside requests from the sanitizer alone, and from the CSP alone with unsanitized CSS (outside images, fonts and a `<link>`);
  - no made-up text, including list markers and counters;
  - unknown and vendor functions, `@namespace`, `:scope` and a top-level `&`;
  - `cursor` and `filter` with `url()`;
  - EFS images as `data:` URLs;
  - the 16 KiB cap and bad settings files;
  - reduced motion, including an animated SVG.
- `tests/e2e/folder-themes.spec.ts` runs the real app with a view poll seeded on the fixture chain. It checks:
  - the theme in the folder area only, with the TEST mark in chrome;
  - Plain view on and off, remembered across a reload, with no wallet call and nothing sent;
  - the wide view at 1440 px (Files at its list width, the same themed or plain; Governance a pane of its own), a divider moved by the keyboard staying put, no sideways scroll at 1024 px, and the start link opening on Governance.
- `apps/files/theme-rules.test.ts` covers each declaration rule, the function allowlist, the path rules, moving-image detection and the settings parser.
- The plain-view setting's storage is covered in `platform/settings/model.test.ts`.
