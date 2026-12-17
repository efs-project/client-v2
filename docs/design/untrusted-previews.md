# PDF and HTML previews (F17): a design note

Status: PDF stage 1 (desktop, the browser's own viewer) and step 2 (pdf.js in a sealed frame where the browser has no viewer, and on every touch screen) are built (2026-12-15, the owner: "v2 needs to display PDFs ASAP"; below, as built). HTML went another way: the game player (`game-player.md`). v1 parity matrix item F17 (`docs/v1-parity.md`).

**Why.** The content datasets hold whitepapers (PDF) and web games (HTML). Today the Preview offers only "Save a copy" for them.

**Constraints.**
- One new library, for PDFs only: pdf.js (`pdfjs-dist`, pinned, Apache-2.0), downloaded only where the browser has no PDF viewer of its own, and run only in a sealed frame (step 2, below). It replaces the earlier "no new library, so no pdf.js".
- Bytes are shown only after the client verifies them.
- James's v1 call holds: previewed HTML loses network access.
- Trusted Types stay enforced.
- Before PDFs, the app's CSP allowed no frames of its own (`frame-src 'none'`; a game player site named its player's origin).

## PDF: the browser's own viewer, in a frame

- **How.** Show the verified bytes as a `blob:` URL of type `application/pdf` in an `<iframe>`.
- **CSP change.** One line: `frame-src blob:`.
- **Can't be sandboxed.** Browsers turn their PDF viewers off inside sandboxed frames, so this frame has no sandbox. The browser's PDF viewer is the boundary. That is the same exposure as opening the downloaded file in the browser, and Chrome, Firefox and Safari all limit PDF scripting.
- **Where it can't show.** Phone browsers can't show a PDF in a frame (Chrome on Android reports no viewer; Safari on iOS likely reports one, but its viewer serves a top-level page only). There the sealed pdf.js viewer draws it (step 2, below); "Save a copy" is always there.
- **As built (2026-12-15).**
  - A PDF is recognized only by its `%PDF-` signature at the very start of VERIFIED bytes (`classifyContent`, kind `pdf`). A declared type other than `application/pdf` (or none) stops it with the existing "says it's …" mismatch line; a declared `application/pdf` never makes other bytes a PDF.
  - The frame always gets a `blob:` URL of a Blob the client builds, typed `application/pdf` whatever the file declared, so the bytes can only reach the PDF viewer, never be parsed as HTML. The URL is revoked when the read is replaced or the pane goes away (`apps/files/preview.ts`).
  - Only where `navigator.pdfViewerEnabled` is true and the main pointer is not coarse (desktop browsers with the viewer on). Elsewhere no frame of a `blob:` URL is made, since a browser without a viewer would download the PDF instead; the sealed pdf.js viewer draws it (step 2), and "Save a copy" is always there. `pdfViewerEnabled` false was recorded for Chrome on Android only (and for a viewer turned off and headless test browsers); WebKit on iOS likely reports true (a viewer for the top-level page only), so a touch screen (`(pointer: coarse)`) gets the sealed viewer whatever it reports. No user-agent check.
  - Size: a file that declares `application/pdf` loads by itself up to the same default and the same setting as pictures (10 MiB, Settings → Content); larger waits for "Load it", which reads with no app limit, so the SDK's own read cap (50 MiB) applies. No PDF-only cap: by the time a PDF can be shown its bytes are already in the tab (`PDF_MIME`'s note in `preview-model.ts`). The catalog's largest PDF (19,286,327 bytes) shows after "Load it". A PDF that declares no type is known only once read, so it keeps the 1 MiB step.
  - The frame has an accessible title ("PDF viewer"), `referrerpolicy="no-referrer"`, and no `sandbox`.
  - CSP: `frame-src blob:` (`shell.md`). With a game player: `frame-src 'self' blob:` or `frame-src <player origin> blob:`.
- **Measured (2026-12-15, Playwright's headless Chromium, Firefox and WebKit, with the app's policy):**
  - A frame can load `blob:` and nothing else under the build's policy (not the app's own address, another origin or `data:`); with a player, also that one origin.
  - A frame that is a `blob:` document and follows a link in itself (`target=_self`) to another address is refused by `frame-src` in all three engines, and the parent page gets the violation.
  - A frame's content that follows a `target=_top` link after a click moves the whole tab, in all three engines: an unsandboxed frame can do that, and only a sandbox (which turns the viewers off) stops it.
  - Headless Chromium and Firefox report no viewer (`pdfViewerEnabled` false); tests set it true to check the frame's rules.
- **Measured by hand (2026-12-15, a Chromium 156 based desktop browser, with the app's page policy in its `frame-src 'self' blob:` form):**
  - `object-src 'none'` does NOT block the built-in PDF viewer in the frame: it draws, and no violation is reported (CSP3 applies `object-src` to `<object>` and `<embed>`, not to a frame's document).
  - A link inside a PDF in the browser's own viewer DOES take the whole app tab to its address. Tracked as client-v2 issue 127, and accepted for stage 1: it is a navigation, not script at our origin, and an unsaved edit still asks before the tab leaves (`beforeunload`). The sealed viewer (step 2) draws no live links at all.
- **Not measured:** the same two facts in Firefox's and Safari's own viewers.

## PDF in the sealed viewer (step 2, pdf.js)

Where the browser has no PDF viewer of its own (`navigator.pdfViewerEnabled` false: recorded for Chrome on Android; also a viewer turned off, headless test browsers), and on every touch screen (`(pointer: coarse)`, whatever `pdfViewerEnabled` says: Safari on iOS likely reports true though its viewer serves only a top-level page), the Preview draws the verified PDF with pdf.js in a sealed frame instead of offering only "Save a copy". v1 did the same (its ADR-0070); this follows it, with the differences below.

- **Which viewer.** Chosen in one place, `preview.ts` `pdfViewer()`: `'native'` (stage 1) only when `pdfViewerEnabled` is true and the pointer is not coarse, else `'sealed'` (this; pinned: a viewer reported and a coarse pointer give the sealed frame and no PDF Blob, `pdf-preview.spec.ts`). The sealed viewer knows nothing of why it was chosen, so it can serve desktops too later, with text selection and links that open apart, without moving that choice.
- **The frame.** `apps/web/public/pdf.html`, a static page shipped as written and checked on every build (`tools/build/pdf-frame.ts`), like the game player's `player.html`. A `srcdoc` or `blob:` frame would inherit the app's own policy (`script-src 'self'`, Trusted Types), where pdf.js and an inline script can't run, so it has to be a page of its own with its own policy. It is framed `sandbox="allow-scripts"`: no `allow-same-origin` (an opaque origin), no `allow-top-navigation` or `allow-popups` (nothing in it can move the app or open a window; and nothing is drawn as a live link anyway), no forms, modals or downloads. Titled "PDF viewer", `referrerpolicy="no-referrer"`.
- **Its own policy (meta):** `default-src 'none'; worker-src 'none'; script-src '<sha256 of its one inline script>' blob:; style-src '<sha256 of its one inline style>'; base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types 'none'`. Every other fetch directive falls back to `default-src 'none'`: no `connect-src`, images, fonts, media or frames, so no network of any kind (pinned in `tests/e2e/pdf-frame.spec.ts`: a `fetch` and an image from inside are refused, in all three engines). A worker falls back to `script-src`, not `default-src`, so `worker-src 'none'` is named: without it the page's `blob:` would let it start a worker from a Blob URL it made (the build fails without it, `tools/build/pdf-frame.ts`). `blob:` is for pdf.js's two modules, imported from Blob URLs the page makes itself. No `'unsafe-eval'` and no `'unsafe-inline'`: pdf.js 6 has no eval path at all (the build fails if a shipped pdf.js file ever contains `eval(` or `new Function(`), so pdf.js's old `isEvalSupported: false` isn't needed (the option is gone in 6). No WASM: `useWasm: false`, and no `'wasm-unsafe-eval'`.
- **Its self-check.** As `player.html`: its first statement does nothing unless its origin is opaque and it has a parent (a meta policy can carry neither `frame-ancestors` nor `sandbox`). Opened top-level or framed without the sandbox, it neither listens nor speaks (pinned in all three engines).
- **The hand-off.** The page posts `efs-pdf-ready` to its parent once. The app takes it only from a frame it made (origin `null`, `event.source` that frame's window), then fetches pdf.js and posts, once per frame window: pdf.js's two files as Blobs, a COPY of the VERIFIED bytes (transferred), and the page list's accessible name. Never by URL. The page takes exactly one hand-off, only from `parent`, and answers only the page count, "drawn" or "failed"; the app shows the count and acts on nothing else.
- **Why pdf.js comes in as Blobs.** An opaque origin can't load the app's own module files (they'd be cross-origin module loads, which need CORS headers a static host won't send). So the app fetches them from its own address (its `connect-src 'self'`), as v1 did, and the frame imports them from its own `blob:` URLs (measured working in Chromium, Firefox and WebKit).
- **The worker.** pdf.js parses on the frame's own thread, through its "fake worker" (`globalThis.pdfjsWorker` set to the imported worker module, so pdf.js never calls its own non-literal `import(workerSrc)`). That is our design, and the page refuses a worker outright, not just leaves one unused. Trusted Types refuse first: `new Worker()` takes only a `TrustedScriptURL` here, and no policy can make one. Past them, `worker-src 'none'` refuses it, with a `worker-src` violation; a copy of the page without the directive starts a `blob:` worker in all three engines, Chromium included, though the frame's origin is opaque (pinned in `tests/e2e/pdf-policy.spec.ts`; measured 2026-12-16 in Chromium 153, Firefox 155 and WebKit 26.6). So the directive is what refuses it in a browser without Trusted Types. pdf.js 6's separate renderer worker is off (no `rendererSrc`). Cost: a heavy PDF parses on the frame's thread; on a phone that usually shares the app's renderer, so a hostile PDF can slow the app, as in v1.
- **What it draws.** Canvases only: no text layer and no annotation (link) layer, so no PDF link is ever live and nothing in the frame is selectable (pinned: the frame holds no `a`, `span`, input or frame). Link annotations' appearances may show as pixels.
- **What it can't draw.** With no network pdf.js loads no WASM image decoders (JPEG 2000 and JBIG2 may draw blank), no standard-font files (non-embedded fonts use system substitutes), no CJK CMaps and no colour profiles. "Save a copy" gets the real file.
- **Limits, each with its reason.**
  - No page cap (v1 stopped at 300): pages are placed a few at a time (`STEP`, a step, not a cap) only as the reader scrolls near the end, drawn as they come within two screens of the view and cleared again beyond that (`IntersectionObserver` on the page list, whose margin a cross-origin frame honours only for an explicit root). Clearing frees both the canvas and what pdf.js keeps for the page (its operator list and decoded images) through the page's `cleanup()`, as pdf.js's own viewer does: pdf.js 6.5 cleans a page up by itself only after printing, so without it every page visited would stay in memory (pinned: page 1 is cleaned up once scrolled far away, `pdf-frame.spec.ts`). `cleanup()` waits for a draw being cancelled, and a later draw of the page calls it off. Memory follows what is on screen, never the page count a file claims.
  - One draw per canvas: a page that leaves and comes back while its first read is pending is drawn once, by the latest call (each call holds a token and goes on only while it is current, and removes only its own draw). Before, both calls drew onto one canvas, which pdf.js refuses, so the page could stay failed (pinned: `pdf-frame.spec.ts`; the test failed first on the old page, `EFS/shots/2026-12-15-pdf/step2/race-before-fix.log`).
  - A canvas has at most 4096 × 4096 pixels (`MAX_PIXELS`), and pdf.js skips any single image larger than that (`maxImageSize`): that is the largest canvas iOS Safari draws (a larger one draws nothing, with no error), and a PDF's page and image sizes are its author's to choose. A page larger than that is drawn less sharp, never refused.
  - The app waits 2 s after a frame loads for its "ready" (`READY_GRACE_MS`, `pdf-view.ts`), since the page posts it while it parses, before its load event; a frame that loaded and stayed silent is not `pdf.html` (an error page, an older build at a player origin, a frame the host refused). Not a limit on the PDF: drawing has no deadline.
  - The read itself is stage 1's (the picture default and setting, then "Load it" and the SDK's 50 MiB).
- **Fail safe.** If the page policy doesn't allow the frame, pdf.js can't be fetched, pdf.js can't parse the file or draw its first page, or the frame never says ready, the Preview says "This browser couldn't show or play this file" (`files.preview.mediaFailed`, the media line: a missing pdf.js, a damaged file and a password look alike from the app, and none of them means the browser has no viewer) and "Save a copy" (pinned: pdf.js blocked in `pdf-preview.spec.ts`; bytes pdf.js can't read in `pdf-frame.spec.ts`).
- **Accessibility.** The frame has a title; inside it the page list is one focusable scroll region named "PDF pages" (from `en.json`, handed in), so arrow keys, Page Down and End scroll it (pinned). The page count shows beside it ("3 pages"). No horizontal scroll at 320 px (pinned, in the frame and the app at 375 px). The page itself shows no words; every visible string is the app's.
- **Download only when needed.** pdf.js (`pdf.min.mjs` 474,284 bytes and `pdf.worker.min.mjs` 1,271,915 bytes; about 113 KB and 311 KB brotli) ships as two hashed assets, emitted unchanged (checked byte for byte against the pinned package: `tools/build/frame-scripts.ts`), and is fetched by `apps/files/pdf-sources.ts`, a lazy chunk, only when a sealed frame says ready. Never in the startup set; a browser with its own viewer never fetches it. On the dev server (`pnpm dev`) Vite would answer those URLs (`/@fs/…`) with a transformed module that imports `/@vite/client`, which the sealed page can't load; a dev-only middleware (`tools/dev/frame-scripts-dev.ts`, `apply: 'serve'`) answers exactly those two paths with the package's bytes instead (pinned by `tools/dev/frame-scripts-dev.test.ts`, which starts a dev server with the app's config).

### Where the frame is framed from, and the app's `frame-src`

The frame has to be a URL the app's `frame-src` allows, in all three bake cases:

| Site | App page `frame-src` | `pdf.html` framed from |
|---|---|---|
| No game player (the build as shipped) | `'self' blob:` | the page's own address |
| Game player `"self"` | `'self' blob:` (unchanged) | the page's own address |
| Game player on another origin | `<player origin> blob:` | the player origin, at the page's path |

- **The one CSP change:** the build's `frame-src blob:` becomes `frame-src 'self' blob:`. A `"self"` player site keeps exactly that (the bake no longer changes its `index.html`); a site whose player is on another origin keeps exactly what it had (`<player origin> blob:`, the bake's rewrite now replacing `'self'`), and frames `pdf.html` from there, where the same build is served. Nothing else in the page policy changes.
- **Does a sandboxed frame of a same-origin URL "never run at our origin"? Yes.** The HTML standard gives a document loaded in a frame sandboxed without `allow-same-origin` a new opaque origin, whatever URL it came from: no storage, cookies, IndexedDB, service worker, wallet permission or script access to the app, and its requests carry `Origin: null` (measured: `self.origin` is `'null'` inside it, in all three engines). What `'self'` widens is only which URLs the app's own page may frame, not what any frame can do. The risks it leaves, and what holds them:
  - Something framing `pdf.html` (or any of the build's files) without the sandbox would run it at our origin. Only the app's own code makes frames (`script-src 'self'`, Trusted Types, no `unsafeHTML`), and `pdf.html` itself refuses to act unless its origin is opaque. Another site framing it is the same question as for `player.html` (`game-player.md`, "The player's self-check"), with the same answer.
  - A frame can navigate itself; `frame-src` decides where. With `'self'` a compromised pdf.js could send its own frame to another of the build's pages (the app itself, say), still sandboxed and opaque, and never to another site. With a player origin, likewise only there.
  - `'self'` can't be narrowed to the one path: CSP paths need a host, and the build is host-free.
- **Residual risks, as for the player.** A script that escaped pdf.js could keep the frame's thread busy, or reach a STUN/TURN server over WebRTC (no CSP directive covers it in any engine); it can't read the app, its storage or the wallet.


## HTML: two levels

1. **Scripts off (sealed; works with today's policy plus `frame-src blob:`).**
   - An `<iframe sandbox>` with no `allow-*` flags shows a `blob:` URL of the verified bytes.
   - A blob document inherits the app's CSP. With no scripts, it can't load remote images, fonts or styles, and can't submit forms.
   - The frame can't navigate itself away (`frame-src`).
   - Static pages, papers and articles work. Games don't.
2. **Scripts on, with no network (for games).**
   - The app ships one more static file, `sandbox.html`, on its own origin. No new host and no outside request.
   - It is loaded in `<iframe sandbox="allow-scripts">`: an opaque origin, with no `allow-same-origin`, no popups and no top navigation.
   - Its own meta CSP: `default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline' blob:; img-src data: blob:; media-src blob:; font-src data: blob:; connect-src 'none'; frame-src blob:; form-action 'none'`.
   - The verified bytes arrive by `postMessage`. `sandbox.html` renders them in a nested `blob:` frame, which inherits that no-network policy. A game's inline scripts run; `fetch`, XHR, WebSocket, remote images and navigation away are all refused.
   - **App CSP change:** `frame-src 'self' blob:`. (Not built: the game player replaced this, `game-player.md`.)
   - **Residual risks, to state plainly:**
     - CSP doesn't govern WebRTC in Chrome or Safari, so a script could still reach a STUN/TURN server and reveal the reader's IP address.
     - The page can't read the app (different origin), but it can keep the reader's CPU busy.
     - Mitigations: scripts run only after a "Run this page" press per file, with that risk said; never on a shared gateway.

## Asks

1. PDF in the browser's own viewer, unsandboxed, with "Save a copy" as the fallback: yes or no? **Recommended: yes.**
2. HTML scripts off: yes or no? **Recommended: yes.** It is sealed by today's policy.
3. HTML scripts on, after a per-file press, accepting the WebRTC gap: yes, no, or later? **Recommended: later.** Build 1 and 2 first, measure the WebRTC gap in all three engines, then decide.
