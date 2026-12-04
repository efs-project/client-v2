# PDF and HTML previews (F17): a design note

Status: proposal, held for James's call (the three asks at the end). Nothing is built. v1 parity matrix item F17 (`docs/v1-parity.md`).

**Why.** The content datasets hold whitepapers (PDF) and web games (HTML). Today the Preview offers only "Save a copy" for them.

**Constraints.**
- No new library, so no pdf.js.
- Bytes are shown only after the client verifies them.
- James's v1 call holds: previewed HTML loses network access.
- Trusted Types stay enforced.
- Today the app's CSP allows no frames at all: there is no `frame-src`, and it falls back to `default-src 'self'`.

## PDF: the browser's own viewer, in a frame

- **How.** Show the verified bytes as a `blob:` URL of type `application/pdf` in an `<iframe>`.
- **CSP change.** One line: `frame-src blob:`.
- **Can't be sandboxed.** Browsers turn their PDF viewers off inside sandboxed frames, so this frame has no sandbox. The browser's PDF viewer is the boundary. That is the same exposure as opening the downloaded file in the browser, and Chrome, Firefox and Safari all limit PDF scripting.
- **Where it can't show.** Phone browsers mostly can't show a PDF in a frame. There, and wherever the frame doesn't render, the Preview keeps "Save a copy".
- **To measure before building:**
  - whether `object-src 'none'` stops the viewer in any of the three engines;
  - whether a PDF's own links can navigate the frame (`frame-src` should refuse any non-blob URL).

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
   - **App CSP change:** `frame-src 'self' blob:`.
   - **Residual risks, to state plainly:**
     - CSP doesn't govern WebRTC in Chrome or Safari, so a script could still reach a STUN/TURN server and reveal the reader's IP address.
     - The page can't read the app (different origin), but it can keep the reader's CPU busy.
     - Mitigations: scripts run only after a "Run this page" press per file, with that risk said; never on a shared gateway.

## Asks

1. PDF in the browser's own viewer, unsandboxed, with "Save a copy" as the fallback: yes or no? **Recommended: yes.**
2. HTML scripts off: yes or no? **Recommended: yes.** It is sealed by today's policy.
3. HTML scripts on, after a per-file press, accepting the WebRTC gap: yes, no, or later? **Recommended: later.** Build 1 and 2 first, measure the WebRTC gap in all three engines, then decide.
