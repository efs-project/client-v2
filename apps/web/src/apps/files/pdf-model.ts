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
// - The verified bytes, and pdf.js itself, go in by one postMessage, once per frame window; the
//   app takes back only "ready", the page count and "failed", only from the frame it made.

import { PLAYER_SELF } from '../../platform/settings/model.ts';
import { framedPlace, type PlayerPlace } from './game-model.ts';

/** The sealed PDF page, beside index.html in the build (apps/web/public/pdf.html). */
export const PDF_FRAME_FILE = 'pdf.html';

/**
 * The PDF frame's sandbox: scripts (pdf.js runs there), nothing else. No allow-same-origin (the
 * origin is opaque), no top navigation or popups (a PDF's link can't take the app or open a
 * window: and none is drawn as a live link anyway, only pixels), no forms, modals or downloads.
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

/** pdf.html couldn't load pdf.js or parse the file: the Preview falls back to its line. */
export function isPdfFailed(data: unknown): boolean {
  return says(data, 'efs-pdf-failed');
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

/** pdf.js as it is shipped: its two files, as Blobs of their bytes typed as scripts. */
export interface PdfjsSources {
  readonly lib: Blob;
  readonly worker: Blob;
}

/**
 * The one message the app sends pdf.html: pdf.js (its library, and the worker code the page runs
 * in a Worker of its own), a copy of the verified bytes (transferred: `transfer` is its buffer),
 * and the accessible name of the scrolling page list.
 */
export function pdfMessage(
  sources: PdfjsSources,
  verified: Uint8Array,
  label: string,
): {
  readonly message: {
    type: 'efs-pdf';
    lib: Blob;
    worker: Blob;
    bytes: ArrayBuffer;
    label: string;
  };
  readonly transfer: ArrayBuffer[];
} {
  const bytes = verified.slice().buffer;
  return {
    message: { type: 'efs-pdf', lib: sources.lib, worker: sources.worker, bytes, label },
    transfer: [bytes],
  };
}
