# Video links (slice 1a)

A YouTube video in EFS is a link file: the address, not the video. The Preview shows it as a card
that loads nothing until the person asks, then plays it in YouTube's privacy-enhanced player. The
design is the planning vault's `Designs/media-library/video-and-watch-links.md`; the rules live in
`apps/web/src/apps/files/watch-link.ts`, the view in `video-view.ts`. Saved copies, a `watch`
property and "Other versions" are later slices.

## The file

Media type `text/uri-list`, on the ledger. Its bytes are exactly one ASCII HTTPS address and CRLF:
no BOM, no comment, no second line. Only three forms count, with an 11-character id of
`[A-Za-z0-9_-]`:

- `https://www.youtube.com/watch?v=<id>`
- `https://youtube.com/watch?v=<id>`
- `https://youtu.be/<id>`

Nothing else: no other parameter, credentials, port, percent-encoding, second `v`, embed or Shorts
address, other host or case. Anything else, and the same bytes under any other type, stays plain
text, exactly as before. The Preview reads it from the bytes it already verified
(`watchLinkOf`); a listing never reads a file to find one, and no extension makes one.

## The card

The file's name (as listed), a local film icon, "Play video", one quiet line ("Playing loads
the video from YouTube.") and "Open on YouTube": the canonical watch address in a new tab,
`rel="noopener noreferrer"`, outside any frame, always shown. Nothing goes to YouTube or Google
before the press: no poster, thumbnail or resource hint.

## The frame

On the press, exactly one frame, its address built from the checked id, never taken from the file:

```
<iframe src="https://www.youtube-nocookie.com/embed/<id>?autoplay=1"
        sandbox="allow-scripts allow-same-origin"
        allow="autoplay; fullscreen"
        referrerpolicy="strict-origin-when-cross-origin"
        title="YouTube video">
```

16:9, as wide as the pane, never under 200 × 200. The keyboard moves into it; Stop removes it and
puts the keyboard back on Play video. A new file, or the same one read again, is a card again.

Each choice was measured in Chromium, Firefox and WebKit on 2026-12-17 (the measurement report is
kept with the slice's evidence, `EFS/shots/2026-12-17-video-1a/measure.md`):

- **`allow-same-origin`** is the narrowest sandbox the player works in: without it the frame's
  origin is opaque, its storage throws, and it stays blank. `allow-presentation` and `allow-forms`
  changed nothing.
- **No popup flags.** With `allow-popups-to-escape-sandbox`, Firefox let the popup navigate this
  tab through `opener.top` (reverse tabnabbing). Without popups the player's own links do nothing,
  so the external link is ours.
- **`allow="autoplay; fullscreen"`**: without `fullscreen` the player can't fill the screen;
  `autoplay` with `?autoplay=1` makes the person's press start the video (all three engines did).
  Where a browser refuses, the player's own Play button is the fallback.
- **The referrer, per frame.** The page keeps `<meta name="referrer" content="no-referrer">`. With
  no referrer the player refuses to play (Error 153, every time), so the frame alone sends
  `strict-origin-when-cross-origin`: the site's origin, never its path.
- **The press is the consent.** Inserting the frame contacts YouTube and Google hosts at once,
  before the player's own Play.

## The opt-in

Off unless the site asks for it. `efs.config.json` `delivery.videoFrame: "youtube-nocookie"` (the
only name, `VIDEO_FRAMES` in `platform/settings/model.ts`), written by `--video-frame
youtube-nocookie` on `pnpm site:bake`, `pnpm serve:network` and `pnpm dev`. The bake and
serve:network then add exactly `https://www.youtube-nocookie.com` to the page's `frame-src`
(`tools/serve/player-frame.ts`); nothing else in the policy changes (`docs/design/shell.md`). The
card plays only where the config names the player and the page's policy allows its origin
(`videoPlace`; the dev server has no meta policy, so there the config decides). Otherwise it offers
only the external link, and nothing is requested from those hosts.

## Add a video link

In the New menu of Files only: Media lists by the name's extension and a link has none, so one
added there would land only in Files. The address is read as it is pasted (`readPasted`, nothing
fetched) and shown as the canonical `https://www.youtube.com/watch?v=<id>` before saving; one
line says when a start time, a playlist or other details (`si=`, tracking) were left out, and a
short line refuses any other form, naming the two to paste (`https://www.youtube.com/watch?v=…`
or `https://youtu.be/…`). The name is asked, as for a new text file. Review plans one
ordinary file create through the existing review and approval: the canonical address and CRLF,
typed `text/uri-list` (so it is stored under a descriptor that carries its type).

## Tests

No test or CI run loads YouTube. `watch-link.test.ts` (forms, every refusal, CRLF/LF, BOM, trailing
data, the paste cleaner, the frame's address and place), `settings/model.test.ts`,
`tools/serve/player-frame.test.ts`, `network-site.test.ts` and `tools/dev/video-frame.test.ts`;
`tests/e2e/video-link.spec.ts` (a stub answers the player's address; any request to a YouTube or
Google host before the press fails the test) and `tests/e2e/pdf-policy.spec.ts` (the policy with
and without the opt-in, with either game player).
