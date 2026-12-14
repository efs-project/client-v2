# The HTML player

An HTML file opened in the Preview runs there, in a frame the app can't be reached from. Any HTML
file does, not only games; the chrome says "an HTML file". The rules live in
`apps/web/src/apps/files/game-model.ts`, the view in `game-view.ts`, the player page in
`apps/web/public/player.html` (checked by `tools/build/player.ts` in unit tests and after every
build).

## Shape

```
app page (its origin, CSP frame-src <player origin>)
└─ iframe src=<player origin><same path>player.html   sandbox="allow-scripts allow-pointer-lock"
   │  player page: opaque origin, meta policy below, one static inline script
   └─ iframe srcdoc=<the file's verified bytes>        sandbox="allow-scripts allow-pointer-lock"
      the file: opaque origin, inherits the player page's policy
```

- **Bytes** come through the SDK and are verified against the published fingerprint before
  anything runs. A file over `GAME_MAX_BYTES` (4 MiB, reason beside it) is said with its size and
  never run. A file that declares a type other than `text/html`, or isn't UTF-8, or doesn't start
  with a doctype or `<html>`, is plain text.
- **Two origins.** The player is framed from `delivery.playerOrigin` in `efs.config.json`: https,
  or http on loopback in development; never the page's own origin (the Preview refuses it, and
  `--player-origin` refuses the site's `--stable-origin`). With none set, or a page policy whose
  frame-src doesn't name it, the Preview says why and nothing runs. The public site has none yet.
- **Policy.** The shipped app has `frame-src 'none'`; `pnpm site:bake` and `serve:network` rewrite
  exactly that directive to `frame-src <player origin>` (tools/serve/player-frame.ts). A meta
  policy carries frame-src as a header would. The player page's own policy:
  `default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline';
  img-src data: blob:; media-src data: blob:; font-src data: blob:; base-uri 'none';
  form-action 'none'`. `'unsafe-eval'` is there for packed games (Tiny Yurts) and grants nothing
  inline script doesn't already have in an opaque document with no network; it is never in the
  app's policy. data:, blob: and srcdoc frames inherit their creator's policy (checked in
  Chromium, Firefox and WebKit, 2026-12-14), so the file can't widen it.
- **Messages.** The player posts `efs-player-ready` to its parent once. The app accepts it only
  from a frame it made (origin `null`, `event.source` is that frame's window) and posts the file
  once per player window, with target `'*'` (an opaque origin can't be named). The player takes
  exactly one hand-off, only from `parent`. Neither side acts on anything from the file.

## The player's self-check

A meta policy can carry neither `frame-ancestors` nor `sandbox`. So any site can frame
`player.html` from the player origin with no sandbox and hand it HTML, which would then run as the
player origin, with that name's storage and any wallet permission given to it. The player's first
statement (`PLAYER_GUARD`) refuses that: unless its origin is opaque (`self.origin === 'null'`,
sandboxed without same-origin) and it has a parent, it does nothing: no listener, no ready, no
frame. `tests/e2e/player-guard.spec.ts` opens it top-level, unsandboxed, and sandboxed with
`allow-same-origin` from another origin, in all three engines, and shows the sandboxed one alone
plays. Even so, the player origin should be a name people do not use the app on.

## When it runs and stops

- It starts when the Preview shows the file (never in a listing, tile or the Wiki). Under
  `prefers-reduced-motion: reduce` it waits for Play, and the line says why.
- Stop sits outside the frame; the same control plays it again. It stops before any dialog or
  drawer opens (every send and wallet prompt is one), when its frame is hidden (another pane tab in
  front), and when the Preview leaves the file. A new revision starts afresh.
- The frame is a 4:3 box up to 75% of the viewport's height, with a visible edge. It never
  resizes to its content: the file has no channel to say its size, by design.

## Keyboard

- The file never gets keyboard focus by itself: autofocus in a cross-origin frame is blocked by
  all three engines. A script's own `window.focus()` does take focus in Chromium and Firefox; the
  view puts focus back where it was when focus enters the frame without a Tab press and with no
  pointer over it. In Firefox no event reaches the app when that happens, so the guard can't act
  there (see the PR for the headed result).
- The way out, said under the frame: Tab or Shift+Tab usually leaves it; a file that keeps those
  keys can't keep the browser's own: the address-bar key (F6, or Ctrl+L / Cmd+L), then Tab back to
  Stop. Keys typed into the file stay there: it has no network to send them anywhere.

## What the file can't do (the probe)

`tests/e2e/fixtures/games/sandbox-probe.html` checks, from inside: no `window.ethereum` and no
EIP-6963 answer (untested with a real extension); an opaque origin; no storage (`localStorage`
throws; WebKit's cookie jar is empty and keeps nothing); no reach into the player or the app; no
fetch, image, WebSocket or Worker from anywhere; no popup, modal, form post, or navigation of its own
frame or the top. `pnpm demo:games` seeds it with Snake on the local demo.

## Limits people see

- **No saved progress.** An opaque origin has no storage. Dante's save is lost; Tiny Yurts keeps
  its own in-memory shim.
- **Sound** starts only after a click or key inside the frame (the browsers' autoplay rule).
- **No dialogs.** `alert` and `confirm` do nothing (no `allow-modals`); Pong and Puzzle Bobble
  carry on without them.
