# PDF and HTML previews (F17): a design note

Status: PDF stage 1 (desktop, the browser's own viewer) is built (2026-12-15, the owner: "v2 needs to display PDFs ASAP"; below, as built). HTML went another way: the game player (`game-player.md`). Phones (pdf.js) are a later step. v1 parity matrix item F17 (`docs/v1-parity.md`).

**Why.** The content datasets hold whitepapers (PDF) and web games (HTML). Today the Preview offers only "Save a copy" for them.

**Constraints.**
- No new library, so no pdf.js.
- Bytes are shown only after the client verifies them.
- James's v1 call holds: previewed HTML loses network access.
- Trusted Types stay enforced.
- Before PDFs, the app's CSP allowed no frames of its own (`frame-src 'none'`; a game player site named its player's origin).

## PDF: the browser's own viewer, in a frame

- **How.** Show the verified bytes as a `blob:` URL of type `application/pdf` in an `<iframe>`.
- **CSP change.** One line: `frame-src blob:`.
- **Can't be sandboxed.** Browsers turn their PDF viewers off inside sandboxed frames, so this frame has no sandbox. The browser's PDF viewer is the boundary. That is the same exposure as opening the downloaded file in the browser, and Chrome, Firefox and Safari all limit PDF scripting.
- **Where it can't show.** Phone browsers mostly can't show a PDF in a frame. There, and wherever the frame doesn't render, the Preview keeps "Save a copy".
- **As built (2026-12-15).**
  - A PDF is recognized only by its `%PDF-` signature at the very start of VERIFIED bytes (`classifyContent`, kind `pdf`). A declared type other than `application/pdf` (or none) stops it with the existing "says it's …" mismatch line; a declared `application/pdf` never makes other bytes a PDF.
  - The frame always gets a `blob:` URL of a Blob the client builds, typed `application/pdf` whatever the file declared, so the bytes can only reach the PDF viewer, never be parsed as HTML. The URL is revoked when the read is replaced or the pane goes away (`apps/files/preview.ts`).
  - Only where `navigator.pdfViewerEnabled` is true (desktop browsers with the viewer on). Elsewhere (most phones, a viewer turned off, headless test browsers) no frame is made, since such a browser would download the PDF instead; the Preview says it doesn't show PDFs inside a page, and "Save a copy" is always there.
  - Size: a file that declares `application/pdf` loads by itself up to the same default and the same setting as pictures (10 MiB, Settings → Content); larger waits for "Load it", which reads with no app limit, so the SDK's own read cap (50 MiB) applies. No PDF-only cap: by the time a PDF can be shown its bytes are already in the tab (`PDF_MIME`'s note in `preview-model.ts`). The catalog's largest PDF (19,286,327 bytes) shows after "Load it". A PDF that declares no type is known only once read, so it keeps the 1 MiB step.
  - The frame has an accessible title ("PDF viewer"), `referrerpolicy="no-referrer"`, and no `sandbox`.
  - CSP: `frame-src blob:` (`shell.md`). With a game player: `frame-src 'self' blob:` or `frame-src <player origin> blob:`.
- **Measured (2026-12-15, Playwright's headless Chromium, Firefox and WebKit, with the app's policy):**
  - A frame can load `blob:` and nothing else under the build's policy (not the app's own address, another origin or `data:`); with a player, also that one origin.
  - A frame that is a `blob:` document and follows a link in itself (`target=_self`) to another address is refused by `frame-src` in all three engines, and the parent page gets the violation.
  - A frame's content that follows a `target=_top` link after a click moves the whole tab, in all three engines: an unsandboxed frame can do that, and only a sandbox (which turns the viewers off) stops it. Whether a browser's PDF viewer ever does that for a link inside a PDF was not measured here (no headless engine draws a PDF). Even so it is a navigation, not script at our origin: an unsaved edit still asks before the tab leaves (`beforeunload`).
  - Headless Chromium and Firefox report no viewer (`pdfViewerEnabled` false); tests set it true to check the frame's rules.
- **Not measured (needs a desktop browser by hand):** whether `object-src 'none'` stops Chrome's or Safari's viewer in a frame (CSP3 applies `object-src` to `<object>` and `<embed>`, not to a frame's document; an earlier build on 2026-12-10 saw Chrome 159's viewer draw under it); what a link inside a PDF does in each viewer.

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
