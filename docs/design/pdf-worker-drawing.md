# Drawing the sealed PDF viewer's pages off the main thread (issue 131)

Status: accepted with amendments, being built (2026-12-19). The PM reviewed the proposal (36a6ea36)
and answered its eight questions; Codex's design review on issue 131 then said yes "with these
clarifications", and where the two differ, Codex's review stands. This version folds both in:
"Review outcome" lists what changed, and sections 1 to 10 are what gets built. It builds on the
sealed viewer as it stands at main 5664e849 (`untrusted-previews.md`, "PDF in the sealed viewer"),
and the measurement in that note ("Drawing and the app's thread").

**Why.** On a phone the sealed viewer (`apps/web/public/pdf.html`) shares the app's main thread
in all three engines. pdf.js draws a page in short slices, so heavy files stay responsive. A
single costly drawing operation is one native call that no slice can split. While it runs, the
whole app freezes: about 5 s on Chromium and Firefox, about 15 s on WebKit (which then shows a
blank page), and minutes in the extreme. Parsing already runs in a worker. This note moves
drawing into one too. Desktop uses the browser's own viewer and is not affected.

**Recommendation.** Turn on pdf.js 6.5's own renderer worker inside the sealed frame. Start it
the way the parser worker is started now (a second worker from the page's fixed classic `BOOT`
script), and hand it to pdf.js as `GlobalWorkerOptions.rendererPorts`. pdf.js then draws each
page on an `OffscreenCanvas` in that worker, and the frame's thread only copies finished bitmaps
onto the page's canvas. The guards that come with it:
- **No PDF drawing operators on the frame's thread, ever.** pdf.js falls back to it silently; the
  page refuses every fallback and fails closed. Copying a finished bitmap there is allowed; running
  any of the file's operators is not.
- **Every frame is checked.** A frame without a bitmap fails the file, even after a good one, and a
  page that finishes with no frame at all fails it too.
- **A renderer failure fails the file.** An `error` or `messageerror` from the renderer after it
  is ready, or a page's draw that pdf.js rejects, shows the could-not-show line.
- **The reader can stop a long draw.** A quiet Stop control in the app removes the frame and its
  workers, however busy they are.
- **An unfinished page doesn't look finished.** A page whose draw runs long is dimmed, and its link
  targets are live only once it is drawn.
- **No canvas side is larger than every engine draws.** A page that would be larger is drawn
  less sharp, never blank.
- **The app hands a file only to a page that draws in a worker.** An older `pdf.html` (another
  build at a player origin) still draws on its own thread, so the app refuses it.

The CSP, the sandbox and the app's own policy stay exactly as they are (section 3).

## Review outcome

The PM's answers to the proposal's eight questions, then Codex's clarifications. Where they differ,
Codex's stands.

| # | Question | PM | Codex (what is built) |
|---|---|---|---|
| 1 | How to catch a null frame | A `CanvasFactory` tap (lean) | Keep the `RenderFrame` listener. A good frame then a null one gives one draw and two callbacks (`legacy/build/pdf.mjs` 21818–21833, exercised with stubs), so a page that drew once can still end incomplete. Check every frame before pdf.js handles it, leave the bitmap to pdf.js, pin the message shape, require a frame for each successful live task, and test a good interim frame then a null final one. No pixel heuristic: blank pages are legitimate (section 5) |
| 2 | One page or the whole file | The whole file, for now | The whole file on a renderer failure, an invalid frame or a fallback, including `error` and `messageerror` after ready and the `InitializeGraphics` fallback. Cancelling on scroll is not a failure. The guarantee is no PDF drawing operators on the frame's thread, not zero canvas work there (section 4) |
| 3 | What Stop does | It removes the frame | The same. Show again starts fresh. Old messages, timers and completions are ignored. Cancelling a page can settle its promise before the worker is free, so a busy frame stays stoppable after the reader scrolls away (section 4) |
| 4 | `SLOW_DRAW_MS`, 1 s | Yes | A display delay, not a kill deadline. Parser liveness (`PDF_ANSWER_MS`) stays separate |
| 5 | `partialFrames` | On | On, since the good-then-null case is caught. A partial page must not look complete, and its link targets aren't live on a blank or unfinished sheet (section 6) |
| 6 | The Trusted Types rule | Two `BOOT` URLs, accepted once each | One policy made before the parallel start, two distinct `BOOT` URLs, each used once. If either start fails, both are cleaned up. No CSP or sandbox change (sections 1, 3 and 9) |
| 7 | The per-side cap | One 4,096 cap, for now | 4,096 per side plus the existing area limit, checked on the final size after rounding. Repeated scroll, Stop and reopen with image-heavy pages is part of the local run: moving work off the thread still costs memory (sections 4 and 10) |
| 8 | WebKit | Either outcome is accepted | WebKit can draw correctly, or show the could-not-show line and "Save a copy". Check a known final visual marker, not just a resolved promise or a nonblank first frame. Acceptance items 3 and 4 agree. Check responsiveness on either path (section 10) |

Two more points from Codex's review shape the build and the tests:
- **Mixed builds.** An old player page still draws on its own thread, unless the app requires a
  capable frame before the hand-off. How it does: section 7.
- **No slow-file recipe in the public repo.** CI covers the lifecycle and every failure with a
  controlled stand-in for the renderer worker (section 10). The timing evidence on real files is
  local, labelled as emulation, and kept out of the repo. Nothing in the repo describes how to make
  a file slow to draw: no generator, fixture, counts or line widths.

## 1. What pdf.js 6.5.438 offers

All of this is read from the installed `pdfjs-dist@6.5.438`: its types under `types/src/display/`
and its legacy build under `legacy/build/`. "Source" below means that build.

**The option.** pdf.js has a renderer worker. Its file is `legacy/build/pdf.renderer.min.mjs`
(175,127 bytes; 46,459 brotli). It is switched on by one of two `GlobalWorkerOptions` fields
(`worker_options.d.ts`):
- `GlobalWorkerOptions.rendererSrc: string`: a URL pdf.js starts itself, as
  `new Worker(url, { type: "module" })` (source, `RendererWorker`). This is not usable here: the
  sealed page can't start a module worker from a `blob:` URL on Chromium (measured 2026-12-16;
  `untrusted-previews.md`, "Why a classic first script"), its Trusted Types policy accepts only
  its own `BOOT` URLs, and `tools/build/pdf-frame.ts` forbids a worker URL of pdf.js's own.
- `GlobalWorkerOptions.rendererPorts: Worker[]`: "Caller-owned workers, one document per worker"
  (`worker_options.d.ts`). This is the one to use. pdf.js takes the first port no other document
  holds (`RendererWorker.create`), and never terminates a supplied port
  (`RendererWorkerParameters.port`: "Caller-owned worker; never terminated here").
- `getDocument({ disableWorkerRendering })` turns it off. Its default is `false`.
- There is no per-document renderer option: `RendererWorker` is not exported (the export list
  of `pdf.mjs`), so `rendererPorts` is the only public route.

**When pdf.js uses it.** `getDocument` uses worker rendering unless `RendererWorker.isAvailable`
is false. That is false when there is no `rendererSrc` and no port, no `Worker`, no
`OffscreenCanvas` (`FeatureTest.isOffscreenCanvasSupported`), or no `document.fonts`. It is
also off when `ownerDocument` is not the page's own document, or when `disableWorkerRendering`
is true. Per page, `RendererWorker.createRenderTask` returns null (pdf.js draws on the page's
thread) when `render()` is given a `canvasContext` instead of a `canvas`, a non-string
`background`, `pageColors`, or the debugger. `pdf.html` passes `{ canvas, viewport,
partialFrames }` only, so none of those apply.

**Its silent fallback, which this design refuses.** The types say it plainly: "If unavailable
or initialization fails, pages render on the main thread" (`api.d.ts`,
`disableWorkerRendering`). In the source, every one of these leads to drawing on the page's
thread, with only a console warning:
- the port never says ready to pdf.js's `Connect` within `PORT_CONNECTION_TIMEOUT`, 5,000 ms
  (`RendererWorker.#waitForReady`);
- a version mismatch, or the transfer test failing;
- an `error` or `messageerror` from the worker after it is ready ("Falling back to main-thread
  rendering": `RendererWorker` destroys itself, and later pages draw on the page's thread);
- `InitializeGraphics` failing in the worker for one page (`WorkerRenderTask.initialize`): that
  page then gets a 2D context and `CanvasGraphics.beginDrawing` on the page's thread (a background
  fill, none of the file's operators) before its first operator would run.

On the sealed page, running the file's operators on the frame's thread is exactly the freeze. The
page refuses every one of these (section 4, "The guard").

**What the worker does** (source, `pdf.renderer.mjs`):
- Its module's static block listens on `self` when it runs in a worker, and says `ready`.
- Per page, `InitializeGraphics` makes `new OffscreenCanvas(width, height)` the size of the
  page's canvas. It gets a 2D context with `{ alpha: false, willReadFrequently: !enableHWA }`
  (`enableHWA` defaults to false, as on the page's thread today).
- It runs pdf.js's own `CanvasGraphics` there, in slices, yielding through a `MessageChannel`.
- When the page is done it sends `RenderFrame` with `canvas.transferToImageBitmap()`, as a
  transfer.
- `partialFrames: true` (a `render()` parameter, "Only has an effect when the page is rendered
  in a renderer worker", `api.d.ts`) also sends an interim frame at most every 500 ms
  (`PARTIAL_FRAME_TIME`, made with `createImageBitmap(canvas)`).
- On the page's side, `WorkerRenderTask.drawFrame` draws the bitmap onto the page's canvas with
  `drawImage` only `if (frame.bitmap)`, then calls `RenderTask.onFrame` either way.
- The worker has no `fetch`, no `importScripts`, no nested worker, and WebGPU only when
  `enableWebGPU` is set (it is not). Its core-js (3.51.0) has one string-eval form,
  `Function("return this")`, as the other two legacy files do. It never sets `self.onmessage`
  (it listens with `addEventListener`), and ignores any message whose `targetName` isn't its own.

**What moves, and what stays on the frame's thread:**
- **Fonts.** Font data still comes from the parser through the page. The renderer loads each
  font as `new FontFace(name, bytes)` into its own `globalThis.fonts` (its `FontLoader` is made
  with `ownerDocument: globalThis`). A system font is `new FontFace(name, "local(…)")`. If a font
  fails to load there, the renderer asks the page (`FontFallback`), which asks the parser to
  send the glyphs as paths. The page's side still resolves every font for itself too
  (`WorkerTransport`, `commonobj`). So each font is loaded twice, once per thread.
- **Images.** They are decoded where they are today, in the parser worker (`ImageDecoder` where
  pdf.js finds it, else its own decoders). The page forwards each image object to the renderer
  (`sendObj`, `sendCommonObj`), and keeps its own copy. Memory for images is about doubled:
  source-read, not measured.
- **The text layer and pdf.js's annotation layer** build DOM, so they could only run on the
  page's thread. The sealed viewer uses neither, and nothing changes.
- **Links (issue 127)** are laid as today, from `page.getAnnotations()` and `page.getViewport()`,
  data from the parser worker read on the frame's thread, never from the canvas. What changes is
  when they are live: only over a drawn sheet (section 6).
- **Cancelling** a page (`RenderTask.cancel()`, used by `hide()`) rejects the render on the
  page's side at once (`InternalRenderTask.cancel`). In the worker it only marks the task
  aborted (`CleanupRenderTask`), and that is read between slices. A single costly operation
  still runs to its end in the worker, and the next page's draw waits behind it there. Only
  ending the worker stops it (section 4).

**Starting it.** The renderer must be listening before pdf.js sends `Connect`. The page's
`BOOT` script takes one message and then imports the module, so a message that arrives before
the module listens is lost, and pdf.js would time out after 5 s and fall back. So the page
starts the renderer exactly as it starts the parser (`start()` in `pdf.html`), and waits for the
renderer's own first `ready` (the same `action === 'ready'` test). It makes its one Trusted Types
policy first, with the page's two `BOOT` URLs (one per worker), then starts both workers at once
(`Promise.all`), so their start-up times overlap. If either fails to start, both are ended and
every URL is revoked. Only once both are ready does it set `GlobalWorkerOptions.rendererPorts =
[renderer]` and call `getDocument`.

## 2. Browser support

The app's floor is Chrome 120, Firefox 124 and Safari 17.4. pdf.js supports its legacy build
from Chrome 125, Firefox ESR and Safari 18. The support data is MDN's browser-compat-data (BCD,
`mdn/browser-compat-data` at main, 8.1.14, read 2026-12-18), shown on the MDN pages cited.

| What the design uses | Chrome | Firefox | Safari | Below the floor? |
|---|---|---|---|---|
| `OffscreenCanvas`, its `getContext('2d')`, `transferToImageBitmap` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas), [MDN](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas/transferToImageBitmap)) | 69 | 105 | 16.4 | no |
| `OffscreenCanvasRenderingContext2D` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvasRenderingContext2D)): "available in Web Workers"; lacks only `drawFocusIfNeeded` | 69 | 105 | 16.4 | no |
| The same context's `filter` (set by pdf.js's filter code, e.g. for transfer functions) | 69 | 116 | not supported | Safari has `filter` on the page's 2D context only behind a flag (18), so the page's thread is no better there today |
| `WorkerGlobalScope.fonts` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/WorkerGlobalScope/fonts)); `FontFace` and `FontFaceSet` in workers | 69 | 105 | 15 | no |
| `createImageBitmap` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap)); BCD's global entry, which covers workers | 50 | 42 | 15 | no |
| `ImageBitmap`, `close()` | 50 / 52 | 42 / 46 | 15 | no |
| `Worker`, `terminate()` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate)) | 4 | 3.5 | 4 | no |
| Module workers (`type: "module"`, [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Worker/Worker)) | 80 | 114 | 15 | not used: the classic `BOOT` imports the module |
| `HTMLCanvasElement.transferControlToOffscreen` ([MDN](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/transferControlToOffscreen)) | 69 | 105 | 16.4 | not used: pdf.js keeps the page's canvas and draws bitmaps onto it |
| `ImageDecoder` (parser worker only, optional in pdf.js) | 94 | 133 | 27.3 | unchanged by this design |

**Workers from a `blob:` URL in this frame.** MDN: a `blob:` URL "inherits the origin of the
document that created it", so the worker is same-origin with the page that made it. Here that
is the sealed page's opaque origin. MDN says nothing about opaque origins or sandboxed
documents, and its `worker-src` page says nothing about whether a `blob:` worker keeps its
creator's policy. Both are measured instead, not taken from MDN:
- a classic worker from a `blob:` URL starts in the sealed page in all three engines;
- a module worker from one does not start on Chromium;
- the worker keeps the page's policy (`tests/e2e/pdf-policy.spec.ts`);
- a second `blob:` worker under this policy has OffscreenCanvas 2D and `self.fonts`, loads a
  font from bytes, and can't `fetch` (the issue's earlier probe, plain canvas, not pdf.js).

**Where something is missing, the page fails closed.** If `typeof OffscreenCanvas !==
'function'`, `document.fonts` is missing, or the renderer never says ready, the page draws
nothing. The first two it checks itself before `getDocument` and posts `efs-pdf-failed`; a
renderer that never says ready means the parser is never asked, so no "working" comes and the
app's existing deadline (`PDF_ANSWER_MS`) ends it. The Preview then shows its could-not-show line
(`files.preview.mediaFailed`) and "Save a copy". Per BCD every floor browser has each of these, so
this path is for the unexpected. Nothing falls back to drawing on the frame's thread.

## 3. The policy and the sandbox stay exactly as they are

Today's policy, from `apps/web/public/pdf.html`:

```
default-src 'none'; worker-src blob:; script-src 'sha256-etuqogsk92USPVD6vIq60t39oW3QV9kxyHjUKqLr2hc=' blob:; style-src 'sha256-6h8qZD6sVnvpUmAm0ZJ7hluCWJswZuZFrtznoOpNdUI='; base-uri 'none'; form-action 'none'; require-trusted-types-for 'script'; trusted-types efs-pdf-worker
```

Today's sandbox: `pdf-view.ts` frames it with `sandbox=${PDF_SANDBOX}`, and `pdf-model.ts` sets
`PDF_SANDBOX = 'allow-scripts'`, with `referrerpolicy="no-referrer"`.

Why the design needs neither to change:
- **The second worker** is a `blob:` URL: `worker-src blob:` allows it, as it allows the parser.
- **The renderer module** is `import()`ed inside that worker from a second `blob:` URL:
  `script-src blob:` allows it, as it does for the parser module today.
- **The worker's own needs** are no directive at all. It draws on an `OffscreenCanvas`, makes
  `ImageBitmap`s and posts them back. It loads fonts from bytes (`new FontFace(name, bytes)`),
  which is not a fetch. pdf.js already does this on the frame's thread under this same policy
  today. Loading a `local()` system font in the worker is pinned in a test, since no source
  covers it.
- **The Trusted Types policy** keeps its name, `efs-pdf-worker`, and stays the only one. The page
  makes it once, before either worker starts. What changes is the page's own `createScriptURL`
  rule: the page makes two `BOOT` URLs, one per worker, each a `blob:` URL of the same fixed
  `BOOT` text, and the rule accepts each of those two exact strings once (it deletes the string
  from its set as it accepts it) and throws for anything else, a third use included. That is page
  code, checked by `tools/build/pdf-frame.ts`, not policy text.
- **The script hash** in `script-src` changes, because the inline script changes. That is the
  existing rule (`pdfFramePolicy`: the hash follows the page's one script) and needs no new
  source. The style hash stays: the CSS is untouched (the dimming and the hidden link layer in
  section 6 are set from script, through the CSSOM and the `hidden` attribute, which a style
  hash doesn't cover).
- **The sandbox** stays `allow-scripts`. Nothing new needs a permission.
- **The app's own CSP** (`frame-src 'self' blob:`, `shell.md`) is untouched.

**No blocker.** If building finds that any engine needs a new directive or sandbox flag, stop
and bring it back to the PM. Don't add it.

## 4. Failing closed, and stopping a draw

**No automatic kill on time.** A slow page on a slow phone is not a hostile one. With drawing
off the app's thread, a long draw no longer costs the app anything, so there is no reason to set
a time limit. The deadline that exists, `PDF_ANSWER_MS`, is only for a parser worker that never
answers at all (section 6), and stays separate from everything here.

**The guard: never on the frame's thread.** For every `render()`, the page checks
`task.isWorkerRendering` at once, and sets `task.onContinue = (go) => task.isWorkerRendering ?
go() : refuse()`, where `refuse()` marks the file failed, then cancels the task. This uses two
public parts of pdf.js. `RenderTask.onContinue` is "called each time the rendering is paused", and
`RenderTask.isWorkerRendering` is "Whether this render task draws in a renderer worker"
(`api.d.ts`). In the source the order holds in both modes: `initializeGraphics` (which on the
fallback path only gets a context and fills the background), then `operatorListChanged`, then
`_continue`, then `onContinue`, and only after that the first operator runs. So a fallback,
including the `InitializeGraphics` one, is caught before any of the file's operators run on the
frame's thread. The order is source-read, so the pdf.js bump check pins it (section 10).

**What fails the whole file.** Any of these posts `efs-pdf-failed` once, stops every draw, clears
every canvas and hides every link target (a good frame can come before a bad one, so nothing drawn
stays on show), ends both workers, and from then on the page ignores everything:
- the guard above;
- a frame that fails its check (section 5);
- a draw that pdf.js resolves with no frame (section 5): routed to the file's failure directly,
  `if (draw.frames === 0) return fail();`, never through the page's catch below, and pinned by
  the build check;
- an `error` or `messageerror` event on the renderer worker after it is ready (the page listens
  on the `Worker` itself, as pdf.js does);
- a worker that fails to start, or pdf.js failing to open the file;
- page 1's draw failing before any page has drawn (today's rule): the reader would see nothing.

**What fails one page.** Any other draw pdf.js rejects, on a page that is still current, fails
that page alone, as it did before drawing in a worker: its canvas is cleared (an interim frame is
part of a page, so nothing of it stays), it is no longer dimmed or busy, its link targets stay
off, and it stays failed, never drawn again. It must not look like a page that is blank, so the
app hands in its words, `files.preview.pdfPageFailed` ("This page couldn't be shown. Save a copy
to open it."), the way it hands in a page's name, and the page sets them on that sheet, inside its
named group. The other pages draw and stay usable.

This is safe because the guard, not the catch, keeps the file's operators off the frame's thread.
In pdf.js 6.5.438 `InternalRenderTask` draws on the page's thread only when it has no renderer
task: `#rendererTask` is set when the task is made and cleared only in `initializeGraphics`, when
the renderer's `initialize()` fails (`pdf.mjs`, `initializeGraphics` and `_next`). After that,
every step goes through `executeOperatorList` in the renderer, which throws, rather than falls
back, when the renderer is gone. A rejection of a task whose `isWorkerRendering` was true at every
`onContinue` therefore ran none of the file's operators here. A renderer that died behind it is
still caught: its `error` listener fails the file, and the next page's task comes without a
renderer task, which the guard refuses before any operator.

**What fails nothing.** Cancelling a page because the reader scrolled away. And the error of a
call that is no longer current (the page left while its read or draw was pending, or a later call
has the canvas): it is not that page's, and it is ignored, as before drawing in a worker. Nothing
that fails the whole file goes through that catch, so a stale error can never hide one. A stale
call's open draw is closed like a cancelled one (the marker below), since the renderer may still
be on it.

**The reader's way out: Stop.** Ending the worker is the only thing that stops a single costly
operation. MDN: `terminate()` "immediately terminates the Worker. This does not offer the worker
an opportunity to finish its operations." Removing the frame does the same for both its workers.
That path is already built and pinned: Firefox ends them at once, WebKit within about 80 ms, and
Chromium after up to 2 s, on the worker's own thread (`untrusted-previews.md`, "When it stops").
Stop therefore removes the frame. It needs no new frame message, and it works however busy the
worker is.

- **When it shows.** The page tells the app when a draw has been running for `SLOW_DRAW_MS`,
  1 s: `{ type: 'efs-pdf-slow', slow: true }`. When no draw that old is left, it sends `slow:
  false`. The timer is per draw and runs in the page, whose thread stays free while the worker
  draws. A reader flicking through many quick pages never adds up to "slow". The app shows Stop
  while `slow` is true. Why 1 s: it is a display delay, not a limit. In the measurement the
  slowest ordinary page reached the screen in 430 ms (Uniswap v3 at 320 px with 4× CPU throttle),
  so ordinary files never flash a control, while a stuck draw offers the way out within a second.
- **When a draw is over.** A draw that pdf.js finishes or fails is over at once. A draw that is
  cancelled (the reader scrolled away) is over only once the renderer is free of it: cancelling
  settles the page's promise at once, while the worker may still be in the costly operation, and
  the next page's draw waits behind it there. So after a cancel the page posts the renderer a
  marker message, and the draw stays open, its 1 s timer running, until the renderer answers it.
  The answer comes from `BOOT`, not from pdf.js: `BOOT` sets the worker's `onmessage` to answer
  `'efs-ping'` with `'efs-pong'` before it imports the module, and pdf.js's own handlers on both
  sides ignore a message that is not theirs (its `MessageHandler` drops any whose `targetName`
  isn't its own name). Messages are taken in order, so the answer comes only after the costly
  operation and pdf.js's `CleanupRenderTask` are done. Stop therefore stays on screen for as long
  as the worker is busy with a draw that has been running 1 s, whether or not its page is still in
  view.
- **The control.** One Web Awesome button, like the game player's (`game-view.ts`):
  `<wa-button size="s" variant="neutral">`, with `appIcon('stop')` in its `start` slot (already
  in `APP_ICONS`), and the text `files.preview.pdfStop`, "Stop drawing". It sits at the end of
  the page-count line (`.efs-preview-pdf-count`, in a Web Awesome `wa-split` row), which is
  already on screen by then. The button is always there, `inert` and `visibility: hidden` until a
  draw is slow, so the line keeps its height and nothing below it moves. It comes before the
  frame in tab order. Targets are at least 24 px and focus stays visible. If the reader's focus
  is on Stop when the last slow draw ends, it moves to the frame as Stop goes inert, never to the
  page's body.
- **After Stop.** The frame is removed and the Preview shows a short line,
  `files.preview.pdfStopped`, "Drawing stopped." (it echoes the button), with a button `files.preview.pdfShowAgain`, "Show PDF again" (it names what it
  shows). "Save a copy" stays below, as always. Focus moves to "Show PDF again", as the game
  player keeps focus on its control, and after it to the new frame. "Show PDF again" makes a fresh
  frame: a new hand-off, a new parse, new workers (the pdf.js files are fetched once per page and
  reused). The stopped state is kept per file key, like `#failed`, and a new read
  clears it (`reset()`).
- **Old messages, timers and completions.** Every frame the app makes is followed only while it
  is on screen: a frame that is gone (stopped, replaced, the Preview moved on) is dropped, its
  deadline cancelled, and anything it posts later is ignored, a late "slow" or "failed" included.
  "Show PDF again" makes a new `<iframe>` element (keyed by the file and a count of attempts), so
  nothing from the stopped one can reach it. Inside the page, a draw's own timers and callbacks
  check that the draw is still current and the file not failed before they do anything.
- **Strings.** The three new MF2 messages are in `en.json` ("Stop drawing", "This PDF is
  stopped.", "Show PDF again"), checked with `taste-copywriting`. They and Stop's one CSS rule
  (`.efs-preview-pdf-stop[inert]`) are the only part of this change in the startup set (the
  message catalog and `app.css` are startup code): 113 bytes brotli in all.

**A hard stop on memory or canvas size.**
- **Memory: no.** The measurement didn't measure memory, so it gives no reason for one. The local
  acceptance run scrolls, stops and reopens an image-heavy file repeatedly and records what it saw
  (section 10).
- **Canvas size: yes, as a cap on sharpness, not a stop.** One measured page drew blank, with no
  error, on Chromium and WebKit, and failed in pdf.js on Firefox. Its canvas would have been
  larger on one side than those engines draw, though the app stayed responsive. MDN's canvas
  page says "Exceeding the maximum dimensions or area renders the canvas unusable — drawing
  commands will not work", and that "iOS devices limit the canvas size to only 4,096 x 4,096
  pixels". `MAX_PIXELS` already caps the area at that figure. This design also caps each side at
  4,096 (`MAX_SIDE`) in the same scale calculation, and checks the final width and height after
  rounding against both caps. A page larger than that is drawn less sharp, never refused and
  never blank. The measurement doesn't find where each engine's limit lies, so the acceptance run
  checks that this cap draws that page.

## 5. Every frame is checked

**What the probe saw** (plain canvas, not pdf.js; WebKit at 390 px, the costly operation drawn
on an `OffscreenCanvas` in a worker, then `transferToImageBitmap` and `postMessage`):
- in all five runs the worker reported its work done in about 4 ms;
- the message reached the page about 15 s later, and its bitmap was `null`
  (`Object.prototype.toString` gave `[object Null]`);
- the page's `drawImage` then threw `TypeError`;
- meanwhile the page's 0 ms timer never went past 10 ms, while its animation frames went up to
  about 200 ms apart.

MDN says `transferToImageBitmap` returns "A newly-allocated ImageBitmap" and fails by throwing
`InvalidStateError`. It documents no null. Neither MDN nor pdf.js says why WebKit takes 15 s or
hands back null, so the design treats null as WebKit's own failure.

**What pdf.js does with it.** `WorkerRenderTask.drawFrame` draws only `if (frame.bitmap)`, then
calls `onFrame()` either way, and the render resolves as a success. Left alone, the reader would
see a white page that looks drawn. And as Codex found, a good interim frame followed by a null
final one draws once and calls back twice: the page shows its interim picture as if it were the
whole page.

**How the page checks.** `pdf.html` adds its own `message` listener on the renderer worker (the
`Worker` it made and handed in as the port). It adds it before `getDocument`, so it runs before
pdf.js's own handlers, which pdf.js adds to the same `Worker` when the document starts.
- **Every frame.** A message whose `action` is `'RenderFrame'` must have pdf.js's
  `MessageHandler` shape, `{ sourceName, targetName, action, data }` with string names, and its
  `data` must be `{ renderTaskId, bitmap, annotationBitmaps }` with an integer `renderTaskId` and
  a `bitmap` that is an `ImageBitmap`. Anything else fails the file at once. The page never
  touches the bitmap: pdf.js draws it and closes it, as it does today.
- **A frame for each successful live task.** The page counts each draw's frames through
  `task.onFrame` (pdf.js calls it once per frame). When a draw's promise resolves and the draw is
  still current, it must have had at least one frame; a draw with none fails the file, directly
  (`return fail()`). A truly blank page (no content at all) still sends its one frame through the
  real renderer and ends drawn (`pdf-frame.spec.ts`, "a truly blank page"): that is what makes a
  zero count a failure, not a blank page. Since every
  frame was checked as it came, a resolved draw with a frame and no failure ended on a real bitmap.
- **The order.** pdf.js's `#sendFrame` sends a null bitmap only for a 0-sized canvas, and the
  page never draws one (`Math.max(1, …)`). The `RenderFrame` message arrives before pdf.js's reply
  to that page's `ExecuteOperatorList`, since the worker awaits `#sendFrame` before replying. So
  by the time `await task.promise` settles, the check has run.
- **No pixel heuristic.** Blank pages are legitimate; the check reads what pdf.js was sent, not
  what it drew.

The message shape is internal, so the bump check pins it (section 10).

**What the reader sees.** Any bad frame, on any page, fails the whole file closed:
- the page posts `efs-pdf-failed`;
- the Preview replaces the frame with the could-not-show line, "This browser couldn't show or
  play this file. Save a copy to open it." (`files.preview.mediaFailed`), and "Save a copy";
- Stop goes away with the frame.

The whole file fails, not just one page, because the engine's canvas has just given up, and the
next page would likely stall the worker the same way.

**Which check trips on WebKit, as built.** The wide dashed file on WebKit at 390 px fails closed
about 15.1 s in, in five of five acceptance runs at each size. A run with the failing caller
recorded (local, emulation, 2026-12-19) shows it is this check (`check()`): the frame that
arrives about 15 s after the draw began fails it, where the plain-canvas probe above saw that
frame's bitmap come back null.

## 6. What the reader sees while a page draws

- **The placeholder.** The page's white sheet, as now: a canvas with `background: #fff`, at the
  page's own proportions (`aspect-ratio`). The worker draws on its own canvas. The page's canvas
  keeps its sheet until a frame lands.
- **Progress.** With `partialFrames: true`, a page that takes more than 500 ms shows what is
  drawn so far, refreshed at most every 500 ms. A heavy file that pdf.js slices (up to about
  30 s in the measurement) fills in visibly instead of staying white. A single costly operation
  shows no progress, since the worker can send nothing while it runs. Ordinary pages finish
  well under 500 ms, so they get no interim frame and cost nothing extra.
- **An unfinished page looks unfinished.** Once a draw has run `PARTIAL_MS` (500 ms, pdf.js's
  own interval for interim frames), its sheet is dimmed (the canvas at half opacity, set through
  the CSSOM) and marked `aria-busy`, until the draw ends. So an interim frame is always shown dimmed,
  a blank sheet waiting on a stuck draw is dimmed too, and an ordinary page, done in under 500 ms,
  never is.
- **Links are live only over a drawn page.** A page's link targets are laid as soon as it is
  read, as now, but their layer stays `hidden` (out of the pointer's way, the tab order and the
  accessibility tree) until the page is drawn, and is hidden again when the page is cleared far
  from the view. A target that had focus when its layer hides gives focus to its page, so it isn't
  lost. The keyboard reaches every drawn page's links, in reading order, as now.
- **The page count** shows as now ("3 pages"). Stop appears at its end only for a draw past 1 s
  (section 4).
- **The liveness check, `PDF_ANSWER_MS` (10 s), is unchanged.** It waits only for the parser
  worker's first answer after the hand-off (`efs-pdf-working`), never for drawing. The page
  starts the renderer before `getDocument`, so a renderer that never says ready also means no
  "working", and the same 10 s, visible-time-only deadline shows the could-not-show line. No new
  deadline is needed. The renderer's start-up now overlaps the time to "working" (today 44–104 ms
  in every run), and the acceptance run re-measures it.

## 7. Mixed builds

The app and `pdf.html` can come from different builds when a site frames the PDF page from a
configured player origin. An older `pdf.html` would ignore the renderer and draw on its own
thread, the freeze this design ends, so the app requires a capable frame before it hands over the
file:
- **The page says what it is.** This `pdf.html`'s ready message states that it draws in a worker:
  `{ type: 'efs-pdf-ready', draws: 'worker' }`. It says so only because the page's own code does;
  nothing in the file or the hand-off changes it.
- **The app requires it.** `pdf-view.ts` hands pdf.js and the bytes only to a frame whose ready
  says `draws: 'worker'` (`pdfDrawsInWorker`, `pdf-model.ts`). A ready without it is an older page:
  the app hands it nothing and shows the could-not-show line and "Save a copy" at once.
- **An older app with this page.** An older app sends no renderer. This page fails closed on a
  hand-off without one (`efs-pdf-failed`), and the older app shows its line.
- **An older app with an older page** is unchanged, and still draws on the frame's thread, as
  that build always did.

So no build pairing runs the file's operators on the frame's thread with this app.

## 8. Approaches considered

**A. pdf.js's own renderer worker, with the guards (recommended).**
- For: it is pdf.js's supported path for exactly this, the version it tests. It is small to add:
  one more pinned file, one more worker started the way the first is, and one option. The CSP,
  the sandbox and the app are untouched. Links, cleanup and cancelling work through the same API.
- Against: pdf.js's silent fallback must be refused (the guard), and every frame must be checked
  (the listener), and both lean on source-read behaviour that the bump check has to pin. Fonts
  and images are held twice. A stuck page delays the file's next pages in the same worker, until
  it ends or the reader stops.

**B. Our own render worker running pdf.js's display layer.** Run `pdf.mjs` itself in a worker,
draw on a canvas handed over with `transferControlToOffscreen`, and post link boxes back.
- For: one more thread of ours, full control over what runs where.
- Against: pdf.js doesn't document this. In the source its API needs a document: `ownerDocument`
  defaults to `globalThis.document`, `DOMCanvasFactory` and `DOMFilterFactory` make DOM
  elements, and worker rendering is off unless `ownerDocument` is the page's own. It would need
  custom factories, a nested parser worker, and our own copy of the link layer's data path. Each
  pdf.js bump would be a fresh port. It gains nothing over A, whose worker is pdf.js's own
  version of the same idea.

**C. Keep drawing on the frame's thread and limit it.** Use pdf.js's `operationsFilter`
(`render()`) to skip operations judged costly, or a "Keep going" budget per page.
- For: no new worker.
- Against: no script can interrupt one native call (measured), so a budget can't cut the case
  that matters. An operation's cost can't be told from its type before running it; it depends on
  its arguments and on the engine. So a filter would be a guess that drops content from honest
  files. Rejected.

Framing `pdf.html` from another site for its own thread was ruled out by the measurement: no
cross-site frame got its own thread unless isolation was forced (`untrusted-previews.md`).

## 9. Building it (for the builder)

1. **`pdf-sources.ts`, `pdf-model.ts`**: fetch `pdfjs-dist/legacy/build/pdf.renderer.min.mjs`
   with the other two, add `renderer: Blob` to `PdfjsSources`, and carry it in `pdfMessage`.
   Add `efs-pdf-slow` to `isPdfAnswer`, a reader for its `slow` flag (`pdfSlow`), and
   `pdfDrawsInWorker` for the ready message (section 7).
   Done when the unit tests in `pdf-model.test.ts` cover the new messages.
2. **`pdf.html`**:
   - say `draws: 'worker'` in its ready;
   - require `data.renderer instanceof Blob` in the hand-off, failing closed without it;
   - check `OffscreenCanvas` and `document.fonts`;
   - make the one Trusted Types policy with the two `BOOT` URLs, accepting each once, then start
     the parser and the renderer with `start()` together, ending both if either fails;
   - `BOOT` answers `'efs-ping'` with `'efs-pong'` (section 4);
   - set `GlobalWorkerOptions.rendererPorts = [renderer]`, and only that field;
   - add the frame check (section 5), the `error` and `messageerror` listeners, and the guard
     (section 4);
   - fail the whole file on any of section 4's list;
   - pass `partialFrames: true`;
   - post `efs-pdf-slow` when a draw passes `SLOW_DRAW_MS` and when none is left, keeping a
     cancelled draw open until the renderer answers its marker;
   - dim a draw past `PARTIAL_MS`, and keep a page's links hidden unless it is drawn;
   - add the per-side 4,096 cap to the scale, and check the final size.

   Done when every existing `pdf-frame.spec.ts` case passes in all three engines.
3. **`tools/build/pdf-frame.ts`**: allow exactly two workers from the one policy: one
   `createPolicy`, its rule accepting only the page's two `BOOT` URLs once each (`boots.delete`),
   two URLs made of `BOOT` and one `new Worker(`, inside `start()`. Allow
   `GlobalWorkerOptions.rendererPorts = [renderer]` once and nothing else on `GlobalWorkerOptions`
   (still forbid `workerSrc`, `workerPort`, `rendererSrc`, and forbid `disableWorkerRendering`).
   Require the guard (`task.isWorkerRendering` checked and `onContinue` set), the frame check
   (`instanceof ImageBitmap`), and `draws: 'worker'` in the ready. Keep everything else.
   **`tools/build/frame-scripts.ts`**: a third declared frame script, checked byte for byte
   against the package, with its known count of one `Function(` (core-js).
   **`tools/build/licenses.ts`**: the `pdfjs-dist` and core-js rows name the renderer file.
   **`tools/dev/frame-scripts-dev.ts`**: answers its path.
   Done when `pnpm build` passes and fails on a deliberately broken copy of each check.
4. **`pdf-view.ts`, `en.json`**: Stop, the stopped line and "Show PDF again" (section 4); the
   capability check before the hand-off (section 7). Done when `pdf-preview.spec.ts` pins them at
   390 px with a coarse pointer.
5. **Tests and docs**: the specs in section 10, `untrusted-previews.md` "as built", and the feature-policy
   row (section 11).

## 10. Acceptance

### In CI: a controlled stand-in for the renderer

The repo's tests never use a file that is slow to draw. They drive the renderer's lifecycle and
every failure with a stand-in renderer worker the test controls (`tests/e2e/pdf-renderer-double.ts`):
pdf.js's real renderer, handed in as the test's own copy, with a short shim put before it that
changes what it does on command, never the app's copy. One mode per behaviour:
- **good**: unchanged;
- **null final**: each final frame is sent as it is and then again with no bitmap (the good
  interim then null final case: one draw, two callbacks);
- **null**: every frame's bitmap is taken away;
- **error**: an uncaught error in the renderer after its first frame (the `error` event);
- **init fails**: `InitializeGraphics` answered with an error (pdf.js's per-page fallback);
- **slow**: everything the renderer sends after ready held for a set time, then sent in order (a
  long draw the worker yields through);
- **busy**: the renderer's thread blocked, by a plain busy loop, for a set time when it is asked
  to draw (a single costly operation, without any file that causes one);
- **never answers**: a renderer that says ready and then answers nothing.

`messageerror` is dispatched on the renderer `Worker` in the page by the test (no engine makes
one on demand).

The checks, in `pdf-frame.spec.ts`, `pdf-policy.spec.ts` and `pdf-preview.spec.ts`, in all three
engines unless noted:
- **Drawing is in the worker.** A real draw: every page drawn, a known final mark on the page (a
  colour only the page's last operator paints) present on the page's canvas, and on the frame's
  thread no 2D call but `drawImage` (no fill, stroke or text). Two workers, both from the frame's
  `blob:` URLs, the one policy asked for exactly those two, each once.
- **Each failure gives the line and runs no operator on the frame's thread**: null final, null,
  error, `messageerror`, init fails, never answers, a forced fallback (`disableWorkerRendering:
  true` in the test's own copy of pdf.js), and a hand-off with no renderer.
- **The app's thread stays free while the renderer is busy** (busy, 3 s): the app's longest timer
  gap under 100 ms.
- **Stop** (`pdf-preview.spec.ts`, 390 px, coarse pointer; busy): appears after about 1 s, not
  before, without moving the frame; removes the frame and both workers; the stopped line and
  "Show PDF again" take its place, with focus on "Show PDF again", and nothing from the stopped
  frame comes back; "Show PDF again" draws the file in a new frame, and Stop goes once it is drawn.
  Stop never shows for an ordinary draw (the links case).
- **Scrolling away during a long draw** (busy): the page's draw is cancelled at once, `slow` stays
  true until the worker is free, then turns false; the next page draws after.
- **An older `pdf.html`** (a ready without `draws: 'worker'`): no hand-off, the line at once.
- **Unfinished pages** (slow): a page past 500 ms is dimmed and `aria-busy`, its link layer
  hidden; once drawn it is neither, and its links work.
- **The per-side cap**: a page 50 times taller than it is wide (a plain shape, nothing slow to
  draw) gets a canvas no side of which is over 4,096 and whose area is within `MAX_PIXELS`.
- **Fonts in the worker**: the standard font (not embedded, so a system font) draws there.
- **Inside the renderer worker**, a `fetch`, an `import()` and an `importScripts` of an outside
  address are refused before any request (as `pdf-policy.spec.ts` does for the parser), and the
  renderer ends with the frame, like the parser.
- **Links** still lay and work (the existing issue 127 cases).

The pdf.js bump check (`pdf-frame.spec.ts`) also pins:
- the `RenderFrame` message shape;
- that `onContinue` runs before the first operator, in both modes;
- that the renderer's first message is its `ready`.

### Locally: the real files, as evidence only

Measured as in the 2026-12-18 harness, with today's dist against this build's:
- the built app at phone size (390×844 and 320×568, touch), headless engines on a desktop: an
  emulation of a phone, labelled as such;
- five runs per cell, with the frame handed the file exactly as `pdf-view.ts` does, the machine's
  load average recorded with each batch (the `benchmark-checklist` skill);
- **stall** means the longest gap in a 0 ms timer chain in the app's page from the hand-off to
  the end, also reported for an animation-frame chain.

The evidence goes to `EFS/shots/2026-12-19-pdf-worker-131/`, outside the repo, with the files it
used.

1. **The acceptance file** from the measurement (a single costly drawing operation): the app's
   longest timer gap is under 100 ms in every run, on Chromium and Firefox, at both sizes. Today it
   is a median of 17–23 s on Chromium and 9–13 s on Firefox. Report the frame chain too. Opening
   Settings during the draw paints within the same bound.
2. **The ordinary papers are no slower.** Each figure must stay within today's run-to-run spread.
   Today's figures below are medians in ms, with the five-run range where it was more than 15%
   of the median; where no range is shown, the spread was under 15%.

   | 390 px | Chromium | Chromium 4× | Firefox | WebKit |
   |---|---|---|---|---|
   | Bitcoin: page 1 on screen | 115 | 203 (186–351) | 140 | 127 |
   | Bitcoin: all pages | 330 | 603 (465–629) | 345 | 330 |
   | Bitcoin: app's longest gap | 36 (34–54) | 199 (90–217) | 23 | 40 (38–50) |
   | Bitcoin: Settings press to painted | 30 | 87 (60–112) | 32 (26–38) | 50 (48–58) |
   | Uniswap v3: page 1 on screen | 151 | 326 (296–412) | 230 | 173 |
   | Uniswap v3: all pages | 364 | 896 (748–909) | 467 (405–477) | 354 |
   | Uniswap v3: app's longest gap | 65 (51–66) | 242 (198–305) | 46 (38–55) | 39 (38–46) |
   | Uniswap v3: Settings press to painted | 29 | 79 (60–131) | 50 (40–59) | 51 |
   | "Working" (both papers) | 47 | 91–92 | 74 | 44–45 |

   | 320 px | Chromium | Chromium 4× | Firefox | WebKit |
   |---|---|---|---|---|
   | Bitcoin: page 1 on screen | 114 | 186 | 129 | 112 (110–130) |
   | Bitcoin: all pages | 330 | 447 | 352 | 330 |
   | Bitcoin: app's longest gap | 34 (34–44) | 84 | 21 (19–32) | 39 |
   | Uniswap v3: page 1 on screen | 156 | 430 | 232 (198–243) | 171 |
   | Uniswap v3: all pages | 331 | 748 | 432 (371–471) | 347 |
   | Uniswap v3: app's longest gap | 50 (39–55) | 285 | 37 (29–38) | 40 |
   | "Working" (both papers) | 48 | 81–84 | 71–72 | 44–45 |

   The liveness deadline never fires, as today.
3. **WebKit, either way, never a white page that looks drawn.** For the acceptance file, every
   run either draws the page correctly (the file's own final mark is on the canvas) or ends in the
   could-not-show line and "Save a copy". Report which, and the app's timer and frame gaps on
   either path (the probe saw at most 10 ms and about 200 ms). If pdf.js's own settings
   (`willReadFrequently`) let WebKit draw the page, the note is updated.
4. **Stop on the real file**: Stop appears for it, ends the draw, and the app answers within the
   bound; "Show PDF again" draws again; Stop never appears for the Bitcoin paper. Item 3 holds here
   too: on WebKit, Stop or the line, never a white page that looks drawn.
5. **The per-side cap draws the page that drew blank before** (the tall page of the
   measurement), in all three engines.
6. **Memory, looked at, not limited**: an image-heavy file scrolled to its end and back, stopped
   and shown again, several times, without a crash; what each engine reports is recorded.

**As measured (2026-12-19, local, emulation: headless engines on a desktop at phone sizes; today's
build and the fix alternated, five runs a cell).** Items 1, 3 and 5 hold: the wide dashed file's
longest app stall is 10 to 37 ms on Chromium and Firefox (82 ms with a 4× slowed CPU), from 4.3 to
4.9 s; WebKit fails it closed every time (section 5); the tall page draws in all three engines.
For item 2, the Bitcoin paper is within the run-to-run spread everywhere, and Uniswap v3's first
page within a few milliseconds of it, but Uniswap v3's last page arrives later in some cells:
366 → 406 ms in Firefox at 390 px, 347 → 371 and 330 → 356 ms in WebKit, outside the spread. Its
limiter was not profiled. With a 4× slowed CPU both papers are much faster (Uniswap v3's last
page 730 → 468 ms), the drawing no longer sharing the app's thread.

## 11. Blast radius

- **In the frame:**
  - `pdf.html` gets a second worker, the guard, the frame check, slow-draw messages, the marker
    answer in `BOOT`, the dimming, the hidden link layer and the side cap, so its script hash
    changes; the policy's form doesn't, and the style hash stays.
  - Each page's fonts and images are held on two threads.
  - A stuck page delays later pages of the same file until it ends or the reader stops.
  - Chromium's up-to-2 s teardown now covers two workers, off the app's thread.
  - A page pdf.js can't draw still fails alone, as today, now with words on its sheet; what fails
    the whole file is listed in section 4.
- **The links layer (issue 127):** a page's targets are live only while it is drawn. A reader
  who tabs past the last live link leaves the frame for the app's next control (seen in all three
  engines, 2026-12-19): links on pages not drawn yet are out of the tab order, and Tab doesn't
  scroll to them. A target that had focus when its page is cleared hands focus to the page. A link to another page
  scrolls there as now, and that page's targets become live once it is drawn.
- **In the app:**
  - `pdf-sources.ts`, `pdf-model.ts` and `pdf-view.ts` change (Stop, the stopped line and "Show
    again", the capability check), with three new strings.
  - No icon is added (`stop` exists).
  - Nothing in the startup set, the shell, the app's CSP, or desktop's native viewer changes.
  - No chain calls change. The new `pdf-preview.spec.ts` cases are new transcripts, recorded by
    the lead; the existing ones keep theirs.
- **Mixed builds** (section 7): an older page is refused, a newer page handed no renderer fails
  closed.
- **Size.** Lazy only, fetched when a sealed frame says ready. It adds 175,127 bytes (46,459
  brotli). pdf.js then totals 2,040,487 bytes (503,124 brotli), from 1,865,360 (456,665)
  (`untrusted-previews.md`, "Download only when needed"). The 250 KiB brotli startup budget is
  untouched.
- **Licences.** No new package. The `pdfjs-dist` row (Apache-2.0) and the core-js row (MIT,
  3.51.0, which the renderer file embeds too) in `tools/build/licenses.ts` gain the renderer
  file. `THIRD_PARTY_LICENSES.txt` gains no new licence text.
- **Feature-policy rows** (`docs/web-platform/feature-policy.md`, house rule 9), with the evidence
  in the commit or PR:
  - **Row "A PDF drawn by pdf.js in a sealed frame": update.**
    - Features: a second dedicated `Worker` from a `blob:` URL, `OffscreenCanvas` 2D in a worker
      (`transferToImageBitmap`), `createImageBitmap`, `ImageBitmap` transfer, and `FontFace` with
      `WorkerGlobalScope.fonts` in a worker.
    - Support, from BCD: Chrome 69, Firefox 105, Safari 16.4 (fonts in workers from Safari 15),
      all below the floor.
    - Disposition: enhancement; where any is missing, the media line and "Save a copy", never
      drawing on the frame's thread.
    - Where used: `pdf.html`, `pdf-sources.ts`, `pdf-view.ts` (Stop).
    - Guidance: security/security (sandboxing untrusted content, CSP) and
      accessibility/accessibility (the Stop control: target size, focus, its place in tab order),
      from `google-modern-web-guidance@460e5536`, with `web-features@3.40.0`. The web-features
      ids for OffscreenCanvas and font loading are not checked offline.
    - It replaces "drawing to the canvas stays on the frame's thread".
  - **No other row changes.** "Page Visibility" keeps its liveness line, and "Trusted Types" is
    unchanged.

## Sources

- pdf.js 6.5.438, installed `pdfjs-dist`:
  - `types/src/display/worker_options.d.ts`, `renderer_worker_proxy.d.ts`, `api.d.ts`
    (`disableWorkerRendering`, `partialFrames`, `RenderTask`);
  - `legacy/build/pdf.mjs`: `RendererWorker`, `WorkerRenderTask`, `InternalRenderTask`,
    `MessageHandler`, `getDocument`, `PDFPageProxy.render`, `WorkerTransport`;
  - `legacy/build/pdf.renderer.mjs`: its renderer class, `FontLoader`, `ObjectHandler`,
    `OffscreenCanvasFactory`.

  Its README and FAQ say nothing about the renderer worker.
- Codex's design review of 36a6ea36 on issue 131, and the PM's answers to the proposal's
  questions (2026-12-19).
- MDN (read 2026-12-18): [OffscreenCanvas](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas),
  [transferToImageBitmap](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvas/transferToImageBitmap),
  [OffscreenCanvasRenderingContext2D](https://developer.mozilla.org/en-US/docs/Web/API/OffscreenCanvasRenderingContext2D),
  [transferControlToOffscreen](https://developer.mozilla.org/en-US/docs/Web/API/HTMLCanvasElement/transferControlToOffscreen),
  [WorkerGlobalScope.fonts](https://developer.mozilla.org/en-US/docs/Web/API/WorkerGlobalScope/fonts),
  [createImageBitmap](https://developer.mozilla.org/en-US/docs/Web/API/Window/createImageBitmap),
  [Worker()](https://developer.mozilla.org/en-US/docs/Web/API/Worker/Worker),
  [Worker.terminate()](https://developer.mozilla.org/en-US/docs/Web/API/Worker/terminate),
  [CSP worker-src](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/worker-src),
  [`<canvas>`, Maximum canvas size](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/canvas).
  Version data from MDN's browser-compat-data, 8.1.14 (`api/OffscreenCanvas`,
  `api/OffscreenCanvasRenderingContext2D`, `api/HTMLCanvasElement`, `api/WorkerGlobalScope`,
  `api/FontFace`, `api/FontFaceSet`, `api/_globals/createImageBitmap`, `api/ImageBitmap`,
  `api/ImageDecoder`, `api/Worker`).
- Measured, not from either source: the frame sharing the app's thread, the stalls, WebKit's
  15 s and null bitmap, the blank page, the `blob:` worker results, and the teardown times
  (`untrusted-previews.md`).
