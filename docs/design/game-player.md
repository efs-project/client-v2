# The HTML player

An HTML file opened in the Preview runs there, in a frame the app can't be reached from. Any HTML
file does, not only games; the chrome says "HTML file" (or the file's name). The rules live in
`apps/web/src/apps/files/game-model.ts`, the view in `game-view.ts`, the player page in
`apps/web/public/player.html` (checked by `tools/build/player.ts` in unit tests and after every
build).

## Shape

```
app page (its origin, CSP frame-src 'self' blob: or <player origin> blob:)
└─ iframe src=player.html (own origin) or <player origin><same path>player.html
   │  sandbox="allow-scripts allow-pointer-lock"
   │  player page: opaque origin, meta policy below, one static inline script
   └─ iframe srcdoc=<bootstrap + the file's verified bytes>
      sandbox="allow-scripts allow-pointer-lock"
      the file: opaque origin, inherits the player page's policy
```

- **Bytes** come through the SDK and are verified against the published fingerprint before
  anything runs. A game has no size cap of its own: it is as large as the Preview reads (the
  reader's whole-file capacity, 50 MiB today; past it the Preview says the file is too large). A
  file that declares a type other than `text/html`, or isn't UTF-8, or doesn't start
  with a doctype or `<html>`, is plain text.
- **Messages.** The player posts `efs-player-ready` to its parent once. The app accepts it only
  from a frame it made (origin `null`, `event.source` is that frame's window) and posts the file
  once per player window, with target `'*'` (an opaque origin can't be named). The player takes
  exactly one hand-off, only from `parent`. The only other message the app takes is
  `efs-player-looped` (below), from the same frame. Neither side acts on anything from the file.

## Which origin the player is framed from

`delivery.playerOrigin` in `efs.config.json` names it, two ways:

- **`"self"`**: the player is framed from the page's own address (`player.html` beside
  `index.html`), and the page's policy says `frame-src 'self' blob:`. The sandbox without
  `allow-same-origin` still gives the player and the file opaque origins: they share nothing with
  the page's origin (no storage, no cookies, no wallet permission, no reach into the page). This is
  what the public site uses, because its gateway decides: it sends `X-Frame-Options: SAMEORIGIN`
  and `Content-Security-Policy: frame-ancestors 'self'` on every response, so a player at any other
  origin can't be framed by the app at all. `tests/e2e/player-guard.spec.ts` and the e2e server
  send those same headers (`static-serve.ts --gateway-headers`).
- **An origin** (https, or http on loopback in development): the player is framed from there, and
  the page's policy names it. It must not be the page's own origin written out (the Preview
  refuses that, and `--player-origin` refuses the site's `--stable-origin`); `"self"` is the
  explicit way to ask for that. It suits a host that lets another origin frame it.

With none set, or a page policy whose frame-src doesn't allow it, the Preview says why and nothing
runs.

**The bake may change `index.html`'s bytes.** The shipped app has `frame-src 'self' blob:` (its
sealed PDF page at its own address, and a verified PDF's `blob:` URL: `untrusted-previews.md`),
which is already what a `"self"` player needs: that bake leaves the page as built. For a player on
another origin, `pnpm site:bake` and `serve:network` rewrite exactly that directive to
`frame-src <origin> blob:` (`tools/serve/player-frame.ts`), and the PDF page is framed from that
origin too. That baked `index.html` therefore differs from the build's: a check of the published
bytes against the build must expect that one file, and that one directive, to differ.

**The player page's own policy** (meta):
`default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline';
img-src data: blob:; media-src data: blob:; font-src data: blob:; base-uri 'none';
form-action 'none'`. `'unsafe-eval'` is there for packed games (Tiny Yurts) and grants nothing
inline script doesn't already have in an opaque document; it is never in the app's policy. data:,
blob: and srcdoc frames inherit their creator's policy (checked in Chromium, Firefox and WebKit,
2026-12-14), so the file can't widen it.

## The player's self-check

A meta policy can carry neither `frame-ancestors` nor `sandbox`. So, where the host's headers
don't forbid it, any site could frame `player.html` with no sandbox and hand it HTML, which would
then run as the player's origin, with that name's storage and any wallet permission given to it.
The player's first statement (`PLAYER_GUARD`) refuses that: unless its origin is opaque
(`self.origin === 'null'`, sandboxed without same-origin) and it has a parent, it does nothing: no
listener, no ready, no frame. The build check fails if anything comes before it.
`tests/e2e/player-guard.spec.ts` opens it top-level, framed at its own address bare and with
`allow-same-origin`, and from another site, in all three engines, and shows the sandboxed one alone
plays.

## The bootstrap

The file isn't written into the nested frame as it is: a short script runs first, in the file's
own realm (`environment()` in `player.html`), and then writes the file with `document.open` /
`write` / `close`. What it sets survives the rewrite in all three engines:

- **Storage**: `localStorage` and `sessionStorage` are in-memory stand-ins for this run (an opaque
  origin has none, and games that touch it would throw). Nothing is kept after Stop.
- **Dialogs**: `alert` does nothing, `confirm` answers yes, `prompt` answers null (no
  `allow-modals`, so the real ones would block or throw).
- **Reload**: a file that reloads itself restarts in its frame. More than 4 loads in 10 s is a
  loop: the player removes the frame and posts `efs-player-looped`; the app stops the file and says
  it kept restarting.
- `RTCPeerConnection`, `webkitRTCPeerConnection` and `RTCDataChannel` are removed from the file's
  window (see the network gap: this is not a barrier).

## When it runs and stops

- It starts when the Preview shows the file (never in a listing, tile or the Wiki). Under
  `prefers-reduced-motion: reduce` it waits for Play, and the line says why.
- Stop sits outside the frame; the same control plays it again. It stops before any dialog or
  drawer opens (every send, review and wallet prompt is one): its frame leaves the DOM, and it
  stays stopped when the dialog closes, until Play. It also stops when its frame is hidden (another
  pane tab in front) and when the Preview leaves the file. Nothing starts by itself while a dialog
  or drawer is open, and a file a dialog stopped stays stopped across a re-read of it (a connect, or
  an account change in the wallet, which can land while a review is open) until Play
  (`gameRuns`, `choiceAfterReread`). Otherwise a re-read, or a new revision, starts it afresh.
  `tests/e2e/game.spec.ts`.
- The frame is a 4:3 box up to 75% of the viewport's height, with a visible edge. It never
  resizes to its content: the file has no channel to say its size, by design.

## Keyboard

The file gets the keyboard only from the person's own action (PM ruling, 2026-12-14):

1. **Play** pressed (pointer or keyboard): once the player loads, the app focuses its frame, the
   guard lets that one entry through (`PlayFocus` in `game-model.ts`: one frame, once; a click
   elsewhere or Tab first cancels it), and the player passes focus on to the file. Stop leaves
   focus on Stop/Play.
2. **Opened by a pointer click or tap on its entry**: the same, when the file starts, if nothing
   else took focus since and the same file is still selected. Not yet built.
3. **Never** for a file opened by keyboard (arrow keys or Enter in a list), by a link, by a page
   load, or by anything the person didn't do. A keyboard user walking the list is never dropped
   into a frame that keeps Tab; Play is their way in.

Otherwise focus entering the frame is the file's own script taking it (autofocus in a
cross-origin frame is blocked by all three engines, but a script's `window.focus()` takes focus in
Chromium and Firefox): the view puts focus back where it was when it enters without a Tab press,
with no pointer over the frame, and without a Play. One entry fires both a window blur and a
focusin; it is judged once.

Measured gaps:

- **Firefox**: no event reaches the app when the file's script takes focus, so the guard can't act
  there. The probe shows this row as a known gap.
- **WebKit 26.6**: the player gets the focus Play gives, but WebKit refuses the player's
  `focus()` into the file's frame; keys reach the file after a click inside it. Pinned in
  `player-guard.spec.ts`.

The way out, in the help popover: Tab or Shift+Tab usually leaves the frame; a file that keeps
those keys can't keep the browser's own: the address-bar key (F6, or Ctrl+L / Cmd+L), then Tab back
to Stop.

## What leaks, and where (the probe)

`tests/e2e/fixtures/games/sandbox-probe.html` checks from inside and reads each row OK or KNOWN
GAP: no `window.ethereum` and no EIP-6963 answer (its top line reports what it saw; untested with a
real extension, so the help says only that EFS doesn't share the wallet or saved data with the
file); an opaque origin; storage only the in-memory stand-in; no reach into the player or the app;
no popup, modal, form post, or navigation of its own frame or the top. `pnpm demo:games` seeds it
with Snake on the local demo.

**The network gap, as measured.** The player's policy blocks fetch, images, WebSocket and Worker
from anywhere. WebRTC is not covered by `default-src`: the `webrtc 'block'` directive was tried
and is rejected by all three engines (Chromium 153, Firefox 155, WebKit 26.6). The bootstrap
removes the RTC constructors from the file's window, but the file can make a nested `srcdoc` frame,
which has its own `RTCPeerConnection` and can open a peer connection and a data channel. So a file
may use the network; the help says so.

## Limits people see

- **No saved progress.** Storage is in memory for the run. Dante's save is lost on Stop.
- **Sound** starts only after a click or key inside the frame (the browsers' autoplay rule).
- **Dialogs** answer without showing (above): Pong and Puzzle Bobble carry on; Dante's confirm
  proceeds.

## Not yet built

- Focus on a pointer open (rule 2 above).
- A stop that is not a removal: the file restarts from the beginning after any dialog.
- WebRTC closed off: no engine supports a policy for it yet.
- A save channel (a file keeping progress through the app).
- The WebKit hand-on of focus into the file after Play.
