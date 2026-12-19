// A verified PDF drawn by pdf.js in a sealed page: the rules, free of Lit and the DOM so they run
// in unit tests (docs/design/untrusted-previews.md, "PDF in the sealed viewer"). Today it serves
// browsers with no PDF viewer of their own, and every touch screen (phones and tablets, whatever
// navigator.pdfViewerEnabled says); which viewer a PDF gets is chosen in one place, preview.ts
// pdfViewer(), and nothing here depends on that choice. The Preview renders what
// these decide (pdf-view.ts); the sealed page is apps/web/public/pdf.html, checked by
// tools/build/pdf-frame.ts.
//
// The rules this file keeps:
// - The PDF is parsed and drawn only in pdf.html, framed sandboxed with scripts alone: an opaque
//   origin, never the app's, with its own policy (no network, no frames, no forms).
// - It is framed from where the build's other sealed page, the game player, would be: the
//   configured player origin, or the page's own address when none is configured. The page's
//   frame-src names exactly that one source (tools/serve/player-frame.ts).
// - The verified bytes, and pdf.js itself, go in by one postMessage, once per frame window, and
//   only to a frame whose ready says it draws in a worker (pdfDrawsInWorker; issue 131: an older
//   pdf.html at a player origin draws on its own thread, which the app shares on a phone). The app
//   takes back only "ready", "working", the page count, "slow", "failed" and a link's address, only
//   from the frame it made.
// - A frame whose pdf.js worker never answers at all after the hand-off is taken as failed after
//   PDF_ANSWER_MS of the page being visible (issue 164); a file that takes long to read or draw
//   never is, nor one whose page was hidden (another app in front) while it waited.
// - pdf.js draws in a worker of the frame's own (issue 131, docs/design/pdf-worker-drawing.md). A
//   draw that runs long is never ended on time: the frame says it is "slow" and the reader may
//   stop it (pdf-view.ts removes the frame).
// - A link in the PDF to an https: address reaches the app as that address alone (issue 127). The
//   app never follows it by itself: it shows the address and opens it apart, in a new tab with no
//   opener and no referrer, only when the reader presses Open (pdf-view.ts).

import { PLAYER_SELF } from '../../platform/settings/model.ts';
import { framedPlace, type PlayerPlace } from './game-model.ts';

/** The sealed PDF page, beside index.html in the build (apps/web/public/pdf.html). */
export const PDF_FRAME_FILE = 'pdf.html';

/**
 * The PDF frame's sandbox: scripts (pdf.js runs there), nothing else. No allow-same-origin (the
 * origin is opaque), no top navigation or popups (a PDF's link can't take the app or open a
 * window: none is a live link, only a target that posts its address to the app), no forms, modals
 * or downloads.
 */
export const PDF_SANDBOX = 'allow-scripts';

/**
 * Where pdf.html is framed from. With a game player configured, from the player's origin (the
 * page's frame-src already names it, and only it, beside blob:); with none, from this page's own
 * address ('self', which the build's frame-src names). Either way sandboxed: opaque.
 */
export function pdfPlace(
  configured: string | undefined,
  page: { readonly origin: string; readonly baseUri: string; readonly policy?: string | undefined },
): PlayerPlace {
  return framedPlace(configured ?? PLAYER_SELF, page, PDF_FRAME_FILE);
}

const says = (data: unknown, type: string): data is { readonly type: string } =>
  typeof data === 'object' && data !== null && (data as { type?: unknown }).type === type;

/** pdf.html is listening for its one hand-off. */
export function isPdfReady(data: unknown): boolean {
  return says(data, 'efs-pdf-ready');
}

/**
 * pdf.html's ready says it draws every page in a worker of its own (`draws: 'worker'`, issue 131).
 * An older pdf.html (another build at a player origin) says ready with no such word and would draw
 * on its own thread, which the app's page shares on a phone: the app hands it nothing.
 */
export function pdfDrawsInWorker(data: unknown): boolean {
  return isPdfReady(data) && (data as { draws?: unknown }).draws === 'worker';
}

/**
 * Whether a draw in the frame has been running SLOW_DRAW_MS (pdf.html's `efs-pdf-slow`): true
 * while one has (the Preview shows Stop), false once none has, undefined for any other message.
 */
export function pdfSlow(data: unknown): boolean | undefined {
  if (!says(data, 'efs-pdf-slow')) return undefined;
  const slow = (data as { slow?: unknown }).slow;
  return typeof slow === 'boolean' ? slow : undefined;
}

/** pdf.html couldn't load pdf.js or parse the file: the Preview falls back to its line. */
export function isPdfFailed(data: unknown): boolean {
  return says(data, 'efs-pdf-failed');
}

/**
 * How long after the hand-off, counting only time the page is visible (answerDeadline), the frame
 * has to show its pdf.js worker answered at all (its `efs-pdf-working`, or anything later), before
 * the Preview takes it as not working and shows its could-not-show line (issue 164: Chrome 122 to 127 and Firefox 131 to 133 ran pdf.js 6.5's
 * standard build to a worker that never answered, and the frame stayed blank for good).
 *
 * Why 10 s. The first answer is pdf.js's reply to the document request, sent as the worker takes
 * it, before the file is read: what it waits for is the worker's and the library's start (two
 * scripts of 1.3 MB and 0.5 MB to compile) and one message each way, none of which grows with the
 * file. Measured 2026-12-18 from the hand-off to that answer, the built frame, five runs each: 44
 * to 56 ms (Chromium, Firefox, WebKit, a desktop) and 83 to 90 ms with Chromium's CPU slowed 4
 * times, for a 30-page PDF and for a 19 MB file alike. 10 s is over 100 times that: a phone many
 * times slower still answers well inside it, and a reader whose frame is dead waits 10 s for the
 * line and "Save a copy", not for ever. Not a limit on the PDF: once the worker has answered,
 * reading and drawing have no deadline.
 */
export const PDF_ANSWER_MS = 10_000;

/**
 * pdf.html's frame has shown its worker answered, or is past waiting on it: "working" (the
 * worker's first answer), or anything it says after (the page count, "drawn", "failed", a link,
 * "slow"),
 * which an older pdf.html, with no "working" of its own, says too.
 */
export function isPdfAnswer(data: unknown): boolean {
  return [
    'efs-pdf-working',
    'efs-pdf-pages',
    'efs-pdf-drawn',
    'efs-pdf-failed',
    'efs-pdf-link',
    'efs-pdf-slow',
  ].some((type) => says(data, type));
}

/** What answerDeadline needs of the platform's timers (globalThis's, unless a test's). */
export interface Timers {
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

/** What answerDeadline needs to know of the page's visibility (the document's, unless a test's). */
export interface Visibility {
  /** The page is hidden now (another tab or app in front, a locked screen). */
  hidden(): boolean;
  /** Calls `changed` at each change of visibility, until the function it returns is called. */
  watch(changed: () => void): () => void;
}

/** The document's visibility (Page Visibility: `visibilityState`, `visibilitychange`). */
export const documentVisibility: Visibility = {
  hidden: () => document.visibilityState === 'hidden',
  watch(changed) {
    document.addEventListener('visibilitychange', changed);
    return () => document.removeEventListener('visibilitychange', changed);
  },
};

/** A frame's deadline for its worker's first answer (answerDeadline). */
export interface AnswerDeadline {
  /** The worker answered: never late, from now on. */
  answered(): void;
  /** The frame is gone, replaced or no longer wanted: never late, from now on. */
  cancel(): void;
}

/**
 * The deadline for a frame's first answer: `late` runs once, after `ms` of the page being visible
 * with no `answered()` or `cancel()`. Either of those ends it for good: a later answer or a long
 * silence after one changes nothing.
 *
 * Only visible time counts. A reader who opens a PDF and goes to another app comes back to a page
 * whose worker may have been suspended the whole time, and the could-not-show line has no retry:
 * so if the page is hidden when the deadline is made, when it comes due, or at any time while it
 * runs, it waits for the page to be visible again and then gives a fresh full `ms` (a browser may
 * also hold a hidden page's timers and run them late, just after it is shown again). Nothing is
 * left behind once it is answered, cancelled or late: no timer, no listener.
 */
export function answerDeadline(
  late: () => void,
  ms: number = PDF_ANSWER_MS,
  timers: Timers = globalThis as unknown as Timers,
  visibility: Visibility = documentVisibility,
): AnswerDeadline {
  let done = false;
  let id: unknown;
  let unwatch: (() => void) | undefined;
  const clear = () => {
    if (id !== undefined) timers.clearTimeout(id);
    id = undefined;
    unwatch?.();
    unwatch = undefined;
  };
  const stop = () => {
    done = true;
    clear();
  };
  // A full window from now if the page is visible; else none until it is.
  const arm = () => {
    clear();
    if (done) return;
    if (visibility.hidden()) {
      unwatch = visibility.watch(() => {
        if (!visibility.hidden()) arm();
      });
      return;
    }
    id = timers.setTimeout(() => {
      id = undefined;
      if (visibility.hidden()) return arm();
      stop();
      late();
    }, ms);
    unwatch = visibility.watch(() => {
      if (visibility.hidden()) arm();
    });
  };
  arm();
  return { answered: stop, cancel: stop };
}

/**
 * The page count pdf.html read from the file (a whole number of at least one), or undefined for
 * any other message. Only shown, as a count: it decides nothing here.
 */
export function pdfPageCount(data: unknown): number | undefined {
  if (!says(data, 'efs-pdf-pages')) return undefined;
  const count = (data as { count?: unknown }).count;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 1 ? count : undefined;
}

/**
 * The address a link in the PDF asks the app to show, from pdf.html's `efs-pdf-link` message: an
 * absolute https: URL with no user name or password, as the URL parser serializes it (what is
 * shown is exactly what would be opened). Undefined for any other message, and for every other
 * address: javascript:, data:, http:, blob:, file:, relative or unparseable. The frame lays targets
 * for these only (pdf.html `https`); this is the app's own check, whatever the frame says.
 */
export function pdfLinkAddress(data: unknown): string | undefined {
  if (!says(data, 'efs-pdf-link')) return undefined;
  const value = (data as { url?: unknown }).url;
  if (typeof value !== 'string') return undefined;
  // new URL() in a try, not URL.parse(): that is newer than the browser floor (Chrome 126,
  // Firefox 126, Safari 18), and this runs in the message listener on iOS 17.
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return undefined;
  }
  if (url.protocol !== 'https:' || url.username !== '' || url.password !== '') return undefined;
  return url.href;
}

/** Stands for the page number while the app's words for a page are formatted (pdfPageLabel). */
const NUMBER_MARK = '\uFFFC';

/**
 * The app's words around a page's number, for pdf.html to name each page and each link to a page
 * ("Page " and "" in English): `format` formats the message with the number it is given. The
 * frame has no words of its own and no message formatter, so it is handed the two sides.
 */
export function pdfPageLabel(format: (page: string) => string): readonly [string, string] {
  const text = format(NUMBER_MARK);
  const at = text.indexOf(NUMBER_MARK);
  return at < 0 ? [`${text} `, ''] : [text.slice(0, at), text.slice(at + NUMBER_MARK.length)];
}

/** pdf.js as it is shipped: its three files, as Blobs of their bytes typed as scripts. */
export interface PdfjsSources {
  readonly lib: Blob;
  readonly worker: Blob;
  readonly renderer: Blob;
}

/**
 * The one message the app sends pdf.html: pdf.js (its library, and the parser and renderer code
 * the page runs in two Workers of its own), a copy of the verified bytes (transferred: `transfer` is its buffer),
 * the accessible name of the scrolling page list, the words around a page's number
 * (pdfPageLabel), and the words a page that fails alone shows (the page has no words of its own).
 */
export function pdfMessage(
  sources: PdfjsSources,
  verified: Uint8Array,
  label: string,
  pageLabel: readonly [string, string],
  pageFailed: string,
): {
  readonly message: {
    type: 'efs-pdf';
    lib: Blob;
    worker: Blob;
    renderer: Blob;
    bytes: ArrayBuffer;
    label: string;
    pageLabel: [string, string];
    pageFailed: string;
  };
  readonly transfer: ArrayBuffer[];
} {
  const bytes = verified.slice().buffer;
  return {
    message: {
      type: 'efs-pdf',
      lib: sources.lib,
      worker: sources.worker,
      renderer: sources.renderer,
      bytes,
      label,
      pageLabel: [pageLabel[0], pageLabel[1]],
      pageFailed,
    },
    transfer: [bytes],
  };
}
