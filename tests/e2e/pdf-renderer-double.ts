// A stand-in for pdf.js's renderer worker that a test controls (issue 131,
// docs/design/pdf-worker-drawing.md, "In CI"). It is pdf.js's real renderer with a short shim put
// before it, in the test's own copy of the module (never the app's): the shim changes what the
// worker sends or takes, on command. No file that is slow to draw is used anywhere: a long draw is
// a held reply, and a costly operation is a plain busy loop in the worker.
//
// pdf.js's MessageHandler shape, which the shim reads: `{ sourceName, targetName, action, data }`
// for a message, plus `callbackId` for a request; a reply is `{ sourceName, targetName, callback:
// 1 (data) or 2 (error), callbackId, data or reason }`. The renderer's first message is its
// `ready` (BOOT's start() waits for it), sent before pdf.js connects.

/** What the stand-in does. */
export type RendererMode =
  /** Each frame sent as it is, then again with no bitmap: one draw, two callbacks. */
  | { readonly kind: 'null-after-good' }
  /** Every frame's bitmap taken away. */
  | { readonly kind: 'null' }
  /** No frame sent at all, and every draw still answered as done: a draw that drew nothing. */
  | { readonly kind: 'no-frame' }
  /**
   * The page `width` points wide (its viewport, as InitializeGraphics carries it) is drawn by the
   * real renderer, its frame sent, and then its draw answered with an ordinary error: a page pdf.js
   * rejects after drawing part of it. Every other page is drawn as usual.
   */
  | { readonly kind: 'page-fails'; readonly width: number }
  /** An uncaught error in the worker once its first frame is sent (the Worker's `error`). */
  | { readonly kind: 'error' }
  /** pdf.js's InitializeGraphics answered with an error: its per-page fallback. */
  | { readonly kind: 'init-fails' }
  /** Everything it sends after its first ready held `ms`, then sent in order: a long draw. */
  | { readonly kind: 'slow'; readonly ms: number }
  /** Its thread blocked for `ms` when first asked to draw: one costly operation. */
  | { readonly kind: 'busy'; readonly ms: number }
  /** It says ready, then takes nothing: pdf.js never connects. */
  | { readonly kind: 'never-answers' };

/** The shim to put before the renderer module's own text, for `mode`. */
export function rendererDouble(mode: RendererMode): string {
  return `(() => {
  const mode = ${JSON.stringify(mode)};
  const post = self.postMessage.bind(self);
  const listen = self.addEventListener.bind(self);
  let readied = false;
  let frames = 0;
  // page-fails: the doomed page's render tasks, and its draw requests awaiting their answer.
  const doomed = new Set();
  const doomedCalls = new Set();
  // And how many frames of the doomed page were sent before its error (read by the test).
  if (mode.kind === 'page-fails') globalThis.__efsDoomedFrames = 0;
  self.postMessage = (message, ...rest) => {
    if (!readied) {
      readied = true;
      return post(message, ...rest);
    }
    if (mode.kind === 'slow') return void setTimeout(() => post(message, ...rest), mode.ms);
    if (mode.kind === 'page-fails' && message?.callback === 1 && doomedCalls.has(message.callbackId)) {
      doomedCalls.delete(message.callbackId);
      return post({
        sourceName: message.sourceName,
        targetName: message.targetName,
        callback: 2,
        callbackId: message.callbackId,
        reason: { name: 'UnknownErrorException', message: 'stand-in page', details: 'stand-in page' },
      });
    }
    if (message?.action !== 'RenderFrame') return post(message, ...rest);
    if (mode.kind === 'page-fails' && doomed.has(message.data?.renderTaskId)) globalThis.__efsDoomedFrames += 1;
    if (mode.kind === 'no-frame') {
      message.data.bitmap?.close();
      return;
    }
    frames += 1;
    if (mode.kind === 'null') {
      message.data.bitmap?.close();
      return post({ ...message, data: { ...message.data, bitmap: null } });
    }
    post(message, ...rest);
    if (mode.kind === 'null-after-good')
      post({ ...message, data: { ...message.data, bitmap: null, annotationBitmaps: null } });
    if (mode.kind === 'error' && frames === 1)
      setTimeout(() => {
        throw new Error('the stand-in renderer fails');
      });
  };
  // Each message once, however many of pdf.js's handlers listen on the worker.
  const seen = new WeakSet();
  let busy = mode.kind === 'busy';
  self.addEventListener = (type, listener, ...rest) => {
    if (type !== 'message') return listen(type, listener, ...rest);
    return listen(
      type,
      (event) => {
        const message = event.data;
        if (mode.kind === 'never-answers') return;
        if (mode.kind === 'page-fails' && !seen.has(event)) {
          if (message?.action === 'InitializeGraphics' && message.data?.viewport?.viewBox?.[2] === mode.width) {
            seen.add(event);
            doomed.add(message.data.renderTaskId);
          }
          if (message?.action === 'ExecuteOperatorList' && doomed.has(message.data?.renderTaskId)) {
            seen.add(event);
            doomedCalls.add(message.callbackId);
          }
        }
        if (mode.kind === 'init-fails' && message?.action === 'InitializeGraphics') {
          if (seen.has(event)) return;
          seen.add(event);
          return post({
            sourceName: message.targetName,
            targetName: message.sourceName,
            callback: 2,
            callbackId: message.callbackId,
            reason: { name: 'UnknownErrorException', message: 'stand-in', details: 'stand-in' },
          });
        }
        if (busy && message?.action === 'ExecuteOperatorList' && !seen.has(event)) {
          seen.add(event);
          busy = false;
          const end = Date.now() + mode.ms;
          while (Date.now() < end) {}
        }
        return listener(event);
      },
      ...rest,
    );
  };
})();`;
}

/**
 * An init script for the sealed frame only (its origin is opaque): counts every call the frame's
 * own thread makes on a 2D canvas, by method (window.__efs2d), and keeps each Worker the page
 * listens on, in order (window.__efsWorkers: the parser, then the renderer).
 */
export const WATCH_FRAME_THREAD = `if (self.origin === 'null' && window.parent !== window) (() => {
  const counts = {};
  Object.defineProperty(window, '__efs2d', { value: counts });
  const C = CanvasRenderingContext2D.prototype;
  for (const name of ['fill', 'stroke', 'fillText', 'strokeText', 'fillRect', 'drawImage', 'putImageData', 'clip']) {
    const real = C[name];
    C[name] = function (...args) {
      counts[name] = (counts[name] ?? 0) + 1;
      return real.apply(this, args);
    };
  }
  const workers = [];
  Object.defineProperty(window, '__efsWorkers', { value: workers });
  const add = EventTarget.prototype.addEventListener;
  Worker.prototype.addEventListener = function (...args) {
    if (!workers.includes(this)) workers.push(this);
    return add.apply(this, args);
  };
})();`;

/** The calls that would be one of the file's operators run on the frame's own thread. */
export const OPERATOR_CALLS = ['fill', 'stroke', 'fillText', 'strokeText', 'clip'] as const;
