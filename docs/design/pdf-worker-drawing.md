# Drawing the sealed PDF viewer's pages off the main thread (issue 131)

Status: proposal. No code yet. The PM reviews it, then Codex, before anything is built. It
builds on the sealed viewer as it stands at main 5664e849 (`untrusted-previews.md`, "PDF in the
sealed viewer"), and the measurement in that note ("Drawing and the app's thread").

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
onto the page's canvas. Four guards come with it:
- **No drawing on the frame's thread, ever.** pdf.js falls back to it silently; the page refuses
  that fallback and fails closed.
- **A null frame is a failure.** WebKit's null bitmap shows as the could-not-show line, never
  as a blank page that looks drawn.
- **The reader can stop a long draw.** A quiet Stop control in the app ends the frame and its
  workers.
- **No canvas side is larger than every engine draws.** A page that would be larger is drawn
  less sharp, never blank.

The CSP, the sandbox and the app's own policy stay exactly as they are (section 3).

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
  its own `BOOT` URL, and `tools/build/pdf-frame.ts` forbids a worker URL of pdf.js's own.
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
`background`, `pageColors`, or the debugger. `pdf.html` passes `{ canvas, viewport }` only, so
none of those apply.

**Its silent fallback, which this design refuses.** The types say it plainly: "If unavailable
or initialization fails, pages render on the main thread" (`api.d.ts`,
`disableWorkerRendering`). In the source, every one of these leads to drawing on the page's
thread, with only a console warning:
- the port never says ready to pdf.js's `Connect` within `PORT_CONNECTION_TIMEOUT`, 5,000 ms
  (`RendererWorker.#waitForReady`);
- a version mismatch, or the transfer test failing;
- an `error` or `messageerror` from the worker after it is ready ("Falling back to main-thread
  rendering": `RendererWorker` destroys itself, and later pages draw on the page's thread);
- `InitializeGraphics` failing in the worker for one page (`WorkerRenderTask.initialize`).

On the sealed page, drawing on the frame's thread is exactly the freeze. The page must refuse it
(section 4, "The guard").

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
  `drawImage`, then calls `RenderTask.onFrame`.
- The worker has no `fetch`, no `importScripts`, no nested worker, and WebGPU only when
  `enableWebGPU` is set (it is not). Its core-js (3.51.0) has one string-eval form,
  `Function("return this")`, as the other two legacy files do.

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
- **Links (issue 127)** keep working unchanged. `pdf.html` lays its link targets from
  `page.getAnnotations()` and `page.getViewport()`, which is data from the parser worker, read
  on the frame's thread. It never comes from the canvas. Where drawing happens doesn't touch
  them. Link appearances in the PDF are pixels, drawn by the renderer like anything else.
- **Cancelling** a page (`RenderTask.cancel()`, used by `hide()`) rejects the render on the
  page's side at once (`InternalRenderTask.cancel`). In the worker it only marks the task
  aborted (`CleanupRenderTask`), and that is read between slices. A single costly operation
  still runs to its end in the worker, and the next page's draw waits behind it there. Only
  ending the worker stops it (section 4).

**Starting it.** The renderer must be listening before pdf.js sends `Connect`. The page's
`BOOT` script takes one message and then imports the module, so a message that arrives before
the module listens is lost, and pdf.js would time out after 5 s and fall back. So the page
starts the renderer exactly as it starts the parser (`start()` in `pdf.html`). It waits for the
renderer's own first `ready` (the same `action === 'ready'` test). Only then does it set
`GlobalWorkerOptions.rendererPorts = [renderer]` and call `getDocument`. It starts both workers
at once (`Promise.all`), so their start-up times overlap.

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
'function'`, `document.fonts` is missing, or the renderer never says ready, the page posts
`efs-pdf-failed`. The Preview then shows its could-not-show line (`files.preview.mediaFailed`)
and "Save a copy". The page checks the first two itself before `getDocument`, rather than
leaving pdf.js to decide quietly. Per BCD every floor browser has each of these, so this path
is for the unexpected. Nothing falls back to drawing on the frame's thread.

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
  today. Loading a `local()` system font in the worker is to be pinned in a test, since no
  source covers it.
- **The Trusted Types policy** keeps its name, `efs-pdf-worker`, and stays the only one. What
  changes is the page's own `createScriptURL` rule: it accepts the page's `BOOT` URL at most
  twice (one use per worker) and still throws for anything else. That is page code, checked by
  `tools/build/pdf-frame.ts`, not policy text.
- **The script hash** in `script-src` changes, because the inline script changes. That is the
  existing rule (`pdfFramePolicy`: the hash follows the page's one script) and needs no new
  source. The style hash stays if the CSS is untouched, which this design allows.
- **The sandbox** stays `allow-scripts`. Nothing new needs a permission.
- **The app's own CSP** (`frame-src 'self' blob:`, `shell.md`) is untouched.

**No blocker.** If building finds that any engine needs a new directive or sandbox flag, stop
and bring it back to the PM. Don't add it.

## 4. Stopping a draw

**No automatic kill on time.** A slow page on a slow phone is not a hostile one. With drawing
off the app's thread, a long draw no longer costs the app anything, so there is no reason to set
a time limit. The deadline that exists, `PDF_ANSWER_MS`, is only for a worker that never answers
at all (section 6).

**The guard: never on the frame's thread.** For every `render()`, set `task.onContinue = (go) =>
task.isWorkerRendering ? go() : stop()`, where `stop()` cancels the task and fails the file
closed. This uses two public parts of pdf.js. `RenderTask.onContinue` is "called each time the
rendering is paused", and `RenderTask.isWorkerRendering` is "Whether this render task draws in a
renderer worker" (`api.d.ts`). In the source the order holds in both modes:
`initializeGraphics` (which on the fallback path only fills the background), then
`operatorListChanged`, then `_continue`, then `onContinue`, and only after that the first
operator runs. So a fallback is caught before any of the file's drawing runs on the frame's
thread. The order is source-read, so the pdf.js bump check pins it (section 8).

**The reader's way out: Stop.** Ending the worker is the only thing that stops a single costly
operation. MDN: `terminate()` "immediately terminates the Worker. This does not offer the worker
an opportunity to finish its operations." Removing the frame does the same for both its workers.
That path is already built and pinned: Firefox ends them at once, WebKit within about 80 ms, and
Chromium after up to 2 s, on the worker's own thread (`untrusted-previews.md`, "When it stops").
Stop therefore removes the frame. It needs no new frame message, and it works however busy the
worker is.

- **When it shows.** The page tells the app when one page's draw has been running for
  `SLOW_DRAW_MS`, 1 s: `{ type: 'efs-pdf-slow', slow: true }`. When no draw that old is left, it
  sends `slow: false`. The timer is per draw and runs in the page, whose thread stays free
  while the worker draws. A reader flicking through many quick pages never adds up to "slow".
  The app shows Stop while `slow` is true. Why 1 s: it is a display delay, not a limit. In the
  measurement the slowest ordinary page reached the screen in 430 ms (Uniswap v3 at 320 px with
  4× CPU throttle), so ordinary files never flash a control, while a stuck draw offers the way
  out within a second.
- **The control.** One Web Awesome button, like the game player's (`game-view.ts`):
  `<wa-button size="s" variant="neutral">`, with `appIcon('stop')` in its `start` slot (already
  in `APP_ICONS`), and the text `files.preview.pdfStop`, "Stop drawing". It sits at the end of
  the page-count line (`.efs-preview-pdf-count`), which is already on screen by then, so nothing
  below it moves. It comes before the frame in tab order. Targets are at least 24 px and focus
  stays visible. The builder loads the Web Awesome skills first (house rule 10).
- **After Stop.** The frame is removed and the Preview shows a short line,
  `files.preview.pdfStopped`, "Drawing stopped.", with a button `files.preview.pdfShowAgain`,
  "Show again". "Save a copy" stays below, as always. Focus moves to "Show again", as the game
  player keeps focus on its control. "Show again" makes a fresh frame: a new hand-off, a new
  parse, new workers. The stopped state is kept per file key, like `#failed`, and a new read
  clears it (`reset()`).
- **Strings.** The three new MF2 messages go in `en.json`, then `pnpm messages`. The wording is
  for `taste-copywriting` to check at build time.

**A hard stop on memory or canvas size.**
- **Memory: no.** The measurement didn't measure memory, so it gives no reason for one.
- **Canvas size: yes, as a cap on sharpness, not a stop.** One measured page drew blank, with no
  error, on Chromium and WebKit, and failed in pdf.js on Firefox. Its canvas would have been
  larger on one side than those engines draw, though the app stayed responsive. MDN's canvas
  page says "Exceeding the maximum dimensions or area renders the canvas unusable — drawing
  commands will not work", and that "iOS devices limit the canvas size to only 4,096 x 4,096
  pixels". `MAX_PIXELS` already caps the area at that figure. This design also caps each side at
  4,096 in the same scale calculation (the same reason, from the same source). A page larger than
  that is drawn less sharp, never refused and never blank. The measurement doesn't find where
  each engine's limit lies, so the acceptance run checks that this cap draws that page.

## 5. WebKit's null bitmap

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
calls `onFrame()`, and the render resolves as a success. Left alone, the reader would see a white
page that looks drawn. That is the case this guard exists for.

**How the page detects it.** `pdf.html` adds its own `message` listener on the renderer worker
(the `Worker` it made and handed in as the port), beside pdf.js's. It marks the file broken when
a message has `action === 'RenderFrame'` and its `data.bitmap` is not an `ImageBitmap`. pdf.js's
`#sendFrame` sends a null bitmap only for a 0-sized canvas, and the page never draws one
(`Math.max(1, …)`). The `RenderFrame` message arrives before pdf.js's reply to that page's
`ExecuteOperatorList`, since the worker awaits `#sendFrame` before replying. So by the time
`await task.promise` settles, the flag is set, and `show()` checks it there. The message shape
(`{ sourceName, targetName, action, data }` from pdf.js's `MessageHandler`) is internal, so the
bump check pins it. If pdf.js fails the render instead (a `messageerror`, say), the guard or the
render's rejection fails the file the same way.

**What the reader sees.** Any null frame, on any page, fails the whole file closed:
- the page posts `efs-pdf-failed`;
- the Preview replaces the frame with the could-not-show line, "This browser couldn't show or
  play this file. Save a copy to open it." (`files.preview.mediaFailed`), and "Save a copy";
- Stop goes away with the frame.

The whole file fails, not just one page, because the engine's canvas has just given up, and the
next page would likely stall the worker the same way. On WebKit, for the acceptance file, the
reader sees a white page and, after 1 s, Stop. Then, about 15 s in, the could-not-show line, unless
they stopped first. A guard failure (section 4) and a renderer that fails to start show the same
line.

## 6. What the reader sees while a page draws

- **The placeholder.** The page's white sheet, as now: a canvas with `background: #fff`, at the
  page's own proportions (`aspect-ratio`), with links laid over it as soon as the page is read.
  The worker draws on its own canvas. The page's canvas keeps its sheet until a frame lands.
- **Progress.** With `partialFrames: true`, a page that takes more than 500 ms shows what is
  drawn so far, refreshed at most every 500 ms. A heavy file that pdf.js slices (up to about
  30 s in the measurement) fills in visibly instead of staying white. A single costly operation
  shows no progress, since the worker can send nothing while it runs. Ordinary pages finish
  well under 500 ms, so they get no interim frame and cost nothing extra.
- **The page count** shows as now ("3 pages"). Stop appears at its end only for a draw past 1 s
  (section 4).
- **The liveness check, `PDF_ANSWER_MS` (10 s), is unchanged.** It waits only for the parser
  worker's first answer after the hand-off (`efs-pdf-working`), never for drawing. The page
  starts the renderer before `getDocument`, so a renderer that never says ready also means no
  "working", and the same 10 s, visible-time-only deadline shows the could-not-show line. No new
  deadline is needed. The renderer's start-up now overlaps the time to "working" (today 44–104 ms
  in every run), and the acceptance run re-measures it.

## 7. Approaches considered

**A. pdf.js's own renderer worker, with the four guards (recommended).**
- For: it is pdf.js's supported path for exactly this, the version it tests. It is small to add:
  one more pinned file, one more worker started the way the first is, and one option. The CSP,
  the sandbox and the app are untouched. Links, cleanup and cancelling work through the same API.
- Against: pdf.js's silent fallback must be refused (the guard), and the null frame must be
  caught (the tap), and both lean on source-read behaviour that the bump check has to pin. Fonts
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

## 8. Building it (for the builder)

1. **`pdf-sources.ts`, `pdf-model.ts`**: fetch `pdfjs-dist/legacy/build/pdf.renderer.min.mjs`
   with the other two, add `renderer: Blob` to `PdfjsSources`, and carry it in `pdfMessage`.
   Add `efs-pdf-slow` to `isPdfAnswer`, and a reader for its `slow` flag.
   Done when the unit tests in `pdf-model.test.ts` cover the new message.
2. **`pdf.html`**:
   - require `data.renderer instanceof Blob` in the hand-off, failing closed without it;
   - check `OffscreenCanvas` and `document.fonts`;
   - start the parser and renderer with `start()` together;
   - set `GlobalWorkerOptions.rendererPorts = [renderer]`, and only that field;
   - make the Trusted Types rule accept `BOOT` at most twice;
   - add the null-frame tap and the `onContinue` guard;
   - pass `partialFrames: true`;
   - post `efs-pdf-slow` when a draw passes `SLOW_DRAW_MS` (with its reason) and when none is left;
   - add the per-side 4,096 cap to the scale.

   Done when every existing `pdf-frame.spec.ts` case passes in all three engines.
3. **`tools/build/pdf-frame.ts`**: allow exactly two workers from the one policy. Allow
   `GlobalWorkerOptions.rendererPorts` and nothing else on `GlobalWorkerOptions` (still forbid
   `workerSrc`, `workerPort`, `rendererSrc`). Keep everything else.
   **`tools/build/frame-scripts.ts`**: a third declared frame script, checked byte for byte
   against the package, with its known count of one `Function(` (core-js).
   **`tools/build/licenses.ts`**: the `pdfjs-dist` and core-js rows name the renderer file.
   **`tools/dev/frame-scripts-dev.ts`**: answers its path.
   Done when `pnpm build` passes and fails on a deliberately broken copy of each check.
4. **`pdf-view.ts`, `en.json`**: Stop, the stopped line and "Show again" (section 4). Done when
   `pdf-preview.spec.ts` pins them at 390 px with a coarse pointer.
5. **Tests and docs**: the acceptance spec and fixture (section 9), `untrusted-previews.md` "as
   built", and the feature-policy row (section 10).

## 9. Acceptance

Measured as in the 2026-12-18 harness:
- the built app at phone size (390×844 and 320×568, touch), on a live local chain;
- five runs per cell, with the frame handed the file exactly as `pdf-view.ts` does;
- **stall** means the longest gap in a 0 ms timer chain in the app's page from the hand-off to
  the end, also reported for an animation-frame chain.

1. **The acceptance file** (a single costly drawing operation): the app's longest timer gap is
   under 100 ms in every run, on Chromium and Firefox, at both sizes. Today it is a median of
   17–23 s on Chromium and 9–13 s on Firefox. Report the frame chain too. Opening Settings
   during the draw paints within the same bound.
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
3. **WebKit fails closed.** For the acceptance file, every run ends in the could-not-show line
   and "Save a copy", never a white page reported as drawn. Report the app's timer and frame gaps
   (the probe saw at most 10 ms and about 200 ms). If pdf.js's own settings
   (`willReadFrequently`) let WebKit draw the page instead, that passes too, and the note is
   updated.
4. **The e2e acceptance test lands with the fix**, with its fixture, in all three engines:
   - the stall bound in item 1 on Chromium and Firefox;
   - the line in item 3 on WebKit;
   - Stop appears for that file, ends the draw, and the app answers within the bound; "Show
     again" draws again;
   - Stop never appears for the Bitcoin paper.

   Next to it, in the existing specs:
   - inside the renderer worker, a `fetch`, an `import()` and an `importScripts` of an outside
     address are refused before any request (as `pdf-policy.spec.ts` does for the parser);
   - the renderer ends with the frame, like the parser;
   - a renderer that fails to start, or a forced fallback (`disableWorkerRendering: true` in a
     test copy), gives the line and runs no operator on the frame's thread;
   - a renderer that sends a null frame gives the line;
   - the per-side cap draws the page that drew blank before;
   - a PDF with an embedded font and one using a system font both draw in the worker;
   - links still lay and work (the existing issue 127 cases).

   The pdf.js bump check (`pdf-frame.spec.ts`) also pins:
   - the `RenderFrame` message shape;
   - that `onContinue` runs before the first operator in both modes;
   - that the renderer's first message is its `ready`.

## 10. Blast radius

- **In the frame:**
  - `pdf.html` gets a second worker, the guard, the tap, slow-draw messages and the side cap, so its
    script hash changes; the policy's form doesn't.
  - Each page's fonts and images are held on two threads.
  - A stuck page delays later pages of the same file until it ends or the reader stops.
  - Chromium's up-to-2 s teardown now covers two workers, off the app's thread.
- **In the app:**
  - `pdf-sources.ts`, `pdf-model.ts` and `pdf-view.ts` change (Stop, the stopped line and "Show
    again"), with three new strings.
  - No icon is added (`stop` exists).
  - Nothing in the startup set, the shell, the app's CSP, or desktop's native viewer changes.
  - No chain calls change, so no transcript needs re-recording.
- **Mixed builds** (an app and a `pdf.html` from different builds, at a player origin):
  - an older page ignores the renderer Blob and draws as today;
  - a newer page handed no renderer fails closed;
  - an older page sends no slow-draw message, so no Stop shows.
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

## Open questions for Codex

1. **The null-frame tap** reads pdf.js's internal `RenderFrame` message. The other way is a
   custom `CanvasFactory` (a documented `getDocument` option) that notes whether
   `getNoAlphaContext` was called for the page's canvas, which pdf.js does only when a bitmap
   came. Both rest on internals. Which is the better pin?
2. **A null frame, a guard trip or a renderer failure on any page fails the whole file.** Should
   a later page fail alone, with the app's words handed in for "this page couldn't be shown"?
3. **Stop removes the frame,** losing pages already drawn. The other way is the page calling
   `terminate()` on the renderer itself and keeping them, but then pdf.js's `RendererWorker`
   still thinks the worker is alive (no error event comes), and every later draw waits for ever.
   Is frame removal right?
4. **`SLOW_DRAW_MS`**, 1 s, a display delay with its reason in section 4. Agree?
5. **`partialFrames: true`** costs one `createImageBitmap` and one `drawImage` every 500 ms on a
   long page. Ordinary pages never reach it. Keep it on?
6. **The Trusted Types rule:** one `BOOT` URL accepted twice, or two `BOOT` URLs accepted once
   each?
7. **The per-side cap of 4,096** comes from MDN's iOS figure, applied on every engine for one
   rule. Should it be per engine, once measured?
8. **WebKit:** the probe used a plain 2D context, but pdf.js asks for `willReadFrequently: true`.
   If WebKit's null comes from its accelerated canvas, pdf.js's setting may change the result.
   Acceptance item 3 allows either outcome; is that right?

## Sources

- pdf.js 6.5.438, installed `pdfjs-dist`:
  - `types/src/display/worker_options.d.ts`, `renderer_worker_proxy.d.ts`, `api.d.ts`
    (`disableWorkerRendering`, `partialFrames`, `RenderTask`);
  - `legacy/build/pdf.mjs`: `RendererWorker`, `WorkerRenderTask`, `InternalRenderTask`,
    `getDocument`, `PDFPageProxy.render`, `WorkerTransport`;
  - `legacy/build/pdf.renderer.mjs`: its renderer class, `FontLoader`, `ObjectHandler`,
    `OffscreenCanvasFactory`.

  Its README and FAQ say nothing about the renderer worker.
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
