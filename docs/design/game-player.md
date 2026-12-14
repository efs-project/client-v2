# The HTML player

An HTML file opened in the Preview runs there, in frames the app can't be reached from. Any HTML
file does, not only games. It is the first piece of the DOCUMENT render mode in the planning
design (`planning/Designs/clientv2/kernel-capability-model.md`, "Render surface modes"): a
sandboxed, opaque-origin, scripts-only frame for untrusted document bytes, with the host drawing
the chrome. What tonight's version leaves out is under "Not yet built".

Code: rules in `apps/web/src/apps/files/game-model.ts`; the view in `game-view.ts`; the player
page `apps/web/public/player.html`, checked by `tools/build/player.ts` in unit tests and after
every build; the page policy rewrite in `tools/serve/player-frame.ts`.

## Shape

```
app page (CSP frame-src 'self' or <player origin>)
└─ iframe src=player.html                 sandbox="allow-scripts allow-pointer-lock"
   │  player page: opaque origin, its own meta policy, one static inline script
   └─ iframe srcdoc=<bootstrap>           sandbox="allow-scripts allow-pointer-lock"
      bootstrap, then document.open/write of the file's verified text: opaque origin,
      the player's policy inherited
```

- **Bytes** come through the SDK and are verified against the published fingerprint before
  anything runs. Over `GAME_MAX_BYTES` (4 MiB, reason beside it) the size is said and nothing runs.
  A file that declares a type other than `text/html`, isn't UTF-8, or doesn't start with a doctype
  or `<html>` is plain text. A file over the Preview's automatic read limit keeps its "Load it"
  step.
- **Why not data:, blob: or same-origin.** data:, blob: and srcdoc frames inherit their creator's
  policy (checked in Chromium, Firefox and WebKit, 2026-12-14), so a file framed straight from the
  app would run under the app's policy: its script refused, or the app's policy loosened for it. A
  blob: URL also carries the app's origin. Same-origin with the app is never allowed: a file's code
  would share the app's storage and wallet connection. So the file runs two frames down, under the
  player's own policy, in an opaque origin.
- **The player's policy:** `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval';
  style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data: blob:;
  base-uri 'none'; form-action 'none'`. No connect, no frames, no forms. `'unsafe-eval'` is there
  for packed games (Tiny Yurts) and is never in the app's policy.
- **Messages.** The player posts `efs-player-ready` once, and `efs-player-looped` if it stopped a
  file. The app takes them only from a frame it made (`event.source` is that frame's window,
  origin `null`) and posts the file once per player window with target `'*'`. The player takes
  exactly one hand-off, only from `parent`. Nothing from the file is acted on.

## Which origin the player is framed from

`delivery.playerOrigin` in `efs.config.json` (`--player-origin` for `site:bake` and
`serve:network`):

- **Another name for the same site** (`https://play.example`, or http on loopback in development):
  preferred wherever the host allows framing. The file's frames then never sit at an address the
  app is used on. The page's `frame-src` names that origin.
- **`"self"`, chosen by name:** the player is framed from the page's own origin by a path relative
  to the page, so it works under whatever name or gateway path the site is opened on; `frame-src
  'self'`. **The public site uses this.** Its gateway (eth.limo) sends `x-frame-options:
  SAMEORIGIN` and `content-security-policy: frame-ancestors 'self'` on every response (read by the
  PM, 2026-12-14), so no page there can be framed from another name. The player document at the
  site's address runs only our static script, and it acts only sandboxed (below); the file's code
  runs only in the nested opaque frame. An origin that merely equals the page's (not `"self"`) is
  refused, in the Preview and by `--player-origin` against `--stable-origin`.
- **None:** the Preview says why and runs nothing. A page policy whose frame-src doesn't name the
  player is also said, not a blank frame.

With a player origin set, the bake changes index.html's bytes (its frame-src: the one change), so
the site's CID and release digest differ from the plain build's: anything that records or
compares a build digest has to know. The shipped build has `frame-src 'none'`.

The e2e suite serves the build with the gateway's five headers (`static-serve.ts`
`GATEWAY_HEADERS`), so every spec runs as the public site does.

## The player's self-check

A meta policy can carry neither `frame-ancestors` nor `sandbox`. So, where a host allows framing,
any site could frame `player.html` with no sandbox and hand it HTML, which would then run as the
player's address, with that name's storage and any wallet permission given to it. The player's
first statement (`PLAYER_GUARD`, pinned as the first statement by the build check) refuses that:
unless its origin is opaque (`self.origin === 'null'`: sandboxed, without same-origin) and it has
a parent, it does nothing, with no listener, no ready and no frame.
`tests/e2e/player-guard.spec.ts`, in Chromium, Firefox and WebKit under the gateway headers: opened
top-level, and framed at its own address with no sandbox or with `allow-same-origin`, it does
nothing; sandboxed, it plays; another site can't frame it at all. A unit test pins both frames'
sandbox strings exactly (never `allow-same-origin`).

## The bootstrap

The nested frame's srcdoc is a small bootstrap with the file's text as a script literal (JSON,
every `<` escaped). It sets up what an opaque origin lacks, so games don't throw, then, after its
own parse (during it, `document.open` would only append), writes the file into a fresh document
with `document.open` and `document.write`. The file's bytes are not changed. Checked in all three
engines: the bootstrap's window globals survive `document.open`; listeners it added before do not
(as specified); the file's doctype is honoured. A file with no doctype renders in standards mode in
Chromium and WebKit (a srcdoc document is never in quirks mode) and in quirks mode in Firefox; of
the 15 starter games only Tiny Yurts has none.

- `localStorage` and `sessionStorage`: in memory, with the Storage shape and property access
  (`localStorage.best = 5`), for this run only. Tiny Yurts' own shim installs only if
  `localStorage.getItem` throws, so ours is used.
- `alert` does nothing, `confirm` returns true, `prompt` returns null (no `allow-modals`). Of the 15
  only three ask: Dante's Restart button asks "Restart game?" and, answered yes, wipes its
  (in-memory) save and reloads; Pong asks before abandoning a round on the player's own key; Puzzle
  Bobble shows "Game Over" and reloads. None calls `prompt`.
- `RTCPeerConnection`, `webkitRTCPeerConnection` and `RTCDataChannel` are removed: a speed bump,
  not a wall (below).
- A file that reloads itself gets the bootstrap and itself again. More than 3 reloads in 10 s is a
  loop: the player removes the frame and says so, and the Preview shows "kept restarting itself,
  so it was stopped"; Play runs it again.

## When it runs and stops

- It starts when the Preview shows the file, whoever wrote it (James, 2026-12-14: opening it is
  the click). Never in a listing, a tile or the Wiki. Under `prefers-reduced-motion: reduce` it
  waits for Play, and the line says why.
- Stop sits outside the frame; the same control plays it again. It stops before any dialog or
  drawer opens (every send and wallet prompt is one), when its frame is hidden (another pane tab
  in front), and when the Preview leaves the file. A new revision starts afresh.
- The frame is a 4:3 box up to 75% of the viewport's height, with a visible edge, never sized to
  its content (the file has no channel to say its size, by design).

## The chrome

Visible: the file's name and author ("HTML file" when opened by link with no name; the author as
the app's person element), Stop/Play, and a help button ("About running files", a wa-popover). The
popover holds what the file can't see (the wallet, the page, anything saved here), never to type a
password or recovery phrase into it, that it may use the network, that progress is not kept, and
the keyboard way out. The one caution that stays on the page shows only when the file's author is
outside the reader's view (their own list, else the site's): "By someone outside your view. Don't
type a recovery phrase into it." Stopped, waits-for-Play and no-player states keep one short line
each.

## Keyboard

- The file never gets keyboard focus by itself: autofocus in a cross-origin frame is blocked by
  all three engines. A script's own `window.focus()` takes focus in Chromium and Firefox; the view
  puts focus back where it was when focus enters the frame without a Tab press and with no pointer
  over it. Measured: headless Chromium, the guard returns focus; headed WebKit, the app keeps focus;
  headless Firefox, no event reaches the app, so the guard can't act; headed Firefox, the probe
  inside reports it does not have focus while the app's active element is the frame.
- The way out (WCAG 2.1.2), in the help popover, which is before the frame in tab order: Tab or
  Shift+Tab usually leaves it; a file that keeps those keys can't keep the browser's own: the
  address-bar key (F6, or Ctrl+L / Cmd+L), then Tab back to Stop.

## What leaks, and where

- **WebRTC: open in all three engines.** `connect-src` doesn't cover it. `webrtc 'block'` was tried
  in the player's meta policy and rejected as an unknown directive by Chromium 153, Firefox 155
  and WebKit 26.6 (Playwright's builds, 2026-12-14), so it was dropped; a follow-up can retry it as
  a response header where a host allows headers. The bootstrap removes the RTC constructors, but a
  script in a nested srcdoc frame has them again (below). So an HTML file can open a WebRTC connection, which
  shows the visitor's network address to a server the file's author chose, the same as visiting any
  web page. It still cannot see the wallet, the page or anything stored. The chrome makes no "no
  network" claim in any engine.
- **Nested frames**: frame-src falls back to `default-src 'none'`, so the file can frame no URL,
  data: or blob: (refused in all three engines). It can still make its own srcdoc frames: they
  inherit the same policy and sandbox (each its own opaque origin, unreachable from the file), and
  a script inside one has a fresh `RTCPeerConnection` and can create a connection and data channel
  (checked in all three engines, 2026-12-14). That is why the constructor removal is only a speed
  bump.
- **Typed text**: keys typed into the file go to the file, and through the WebRTC gap could leave.
  Hence the caution and the popover line about recovery phrases.

## What the file can't do (the probe)

`tests/e2e/fixtures/games/sandbox-probe.html` checks, from inside: no `window.ethereum` and no
EIP-6963 answer (untested with a real extension); an opaque origin; no reach into the player or the
app; no fetch, image, WebSocket or Worker from anywhere; no popup, form post, or navigation of the
top. `pnpm demo:games` (`node tools/dev/dev.ts start --demo --games`; `--games` combines with any
mode) seeds it with Snake on the local demo, with the player in `"self"` mode.

## Tested

- Unit: the model (what counts as HTML, the ceiling, the player's place in each mode, messages,
  the outside-view predicate), the player page's exact shape, the policy rewrite.
- e2e: `player-guard.spec.ts`, three engines, under the gateway headers.
- Played: each of the 15 starter games run by the built player in `"self"` mode under the gateway
  headers, with scripted input, in headed Firefox and WebKit and headless Chromium (headed Chromium
  screenshots hang on the build Mac): `/Users/james/Code/EFS/shots/2026-12-14-game-player/played/`.

## Not yet built

- **Persistent saves** (a host-minted storage capability over a message port, per file, in the
  app's own IndexedDB store, memory only on a shared gateway, cleared from the chrome and Reset).
  Today progress is not kept.
- **The message-port protocol** (v1, schema-checked, size- and rate-limited) the above needs.
- **A host line for dialog text and policy reports** ("The file asked: 'Restart game?' Answered
  yes."; "this file reported…", never certifying).
- **The 15 × 3 automated matrix** on a host page driving the real player (no chain), and a few
  chain-backed Preview cases.
- **The full lane design and the rename** to a document lane (`docs/design/document-lane.md`,
  modules named for documents).
- **The focus pinning test** (each engine's behaviour pinned, so a change shows up).
- **A file reached by page load waits once.** A link straight to an HTML file runs it with no click
  in this session, so a file that hangs the tab hangs it again on reload. The fix: a file reached
  by loading the page, not by a click here, waits for Play once.
- IndexedDB, cookies, fullscreen and workers are not provided; the gamepad API is whatever the
  engine gives an opaque frame.
