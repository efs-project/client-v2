// A verified PDF drawn by pdf.js in the sealed PDF page (docs/design/untrusted-previews.md, "PDF in
// the sealed viewer"). The rules are pdf-model.ts's; this renders and follows them. Which viewer a
// PDF gets (the browser's own, or this one) is decided in one place, preview.ts pdfViewer(): this
// view knows nothing of why it was chosen.
//
// - The frame is pdf.html, sandboxed with scripts alone, from pdfPlace (the page's own address, or
//   the configured player origin). The app hands it pdf.js and the verified bytes once, when the
//   frame it made says it is ready, and takes back only the page count and "failed".
// - pdf.js is fetched (pdf-sources.ts, imported here lazily) only when a frame asks for it.
// - Anything that keeps it from drawing (no place in the page policy, pdf.js not loaded, a file
//   pdf.js can't parse, a frame that never says ready) shows the Preview's could-not-show line instead;
//   "Save a copy" stays below either way.

import type { OwnerScope } from '../../platform/scope.ts';
import { state } from '../../state/signals.ts';
import { html, keyed, ref } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import type { PlayerPlace } from './game-model.ts';
import {
  isPdfFailed,
  isPdfReady,
  PDF_SANDBOX,
  type PdfjsSources,
  pdfMessage,
  pdfPageCount,
} from './pdf-model.ts';

/**
 * How long a loaded frame may stay silent before it is taken as not working: its ready is posted
 * while it parses, before its load event, so a frame that loaded and never said ready is not
 * pdf.html (a host's error page, an older build at the player origin, a frame the host refused).
 * Not a limit on the PDF: the drawing itself has no deadline.
 */
const READY_GRACE_MS = 2000;

export class PdfFrameView {
  /** The file (its link and revision) the frame couldn't draw: the could-not-show line instead. */
  #failed = state<string | undefined>(undefined);
  /** The page count the frame read, for the file shown. */
  #count = state<{ readonly key: string; readonly count: number } | undefined>(undefined);
  /** What each frame this view made is for, by frame. */
  #payloads = new WeakMap<
    HTMLIFrameElement,
    { readonly key: string; readonly bytes: Uint8Array; readonly label: string }
  >();
  /** Frame windows already handed their file: exactly one hand-off each. */
  #handed = new WeakSet<object>();
  /** Frame windows that said ready. */
  #ready = new WeakSet<object>();
  /** The frames on screen now. */
  #frames = new Set<HTMLIFrameElement>();
  #scope: OwnerScope | undefined;

  /** Follows the frames' messages until `scope` ends. */
  start(scope: OwnerScope): void {
    this.#scope = scope;
    addEventListener('message', (event) => this.#onMessage(event), { signal: scope.signal });
    scope.defer(() => this.#frames.clear());
  }

  /** Another read (of this file or another): a file that couldn't be drawn may be tried again. */
  reset(): void {
    this.#failed.set(undefined);
    this.#count.set(undefined);
  }

  #fail(key: string): void {
    this.#failed.set(key);
  }

  /** From a frame this view made, and nothing else (an opaque origin, its own window). */
  #onMessage(event: MessageEvent): void {
    if (event.origin !== 'null' || !event.source) return;
    for (const frame of this.#frames) {
      const win = frame.contentWindow;
      if (!win || win !== event.source) continue;
      const payload = this.#payloads.get(frame);
      if (!payload) return;
      const count = pdfPageCount(event.data);
      if (count !== undefined) this.#count.set({ key: payload.key, count });
      else if (isPdfFailed(event.data)) this.#fail(payload.key);
      else if (isPdfReady(event.data) && !this.#handed.has(win)) {
        this.#handed.add(win);
        this.#ready.add(win);
        void this.#hand(frame, win, payload);
      }
      return;
    }
  }

  /** pdf.js and the bytes, to the frame that said ready; failing that, the could-not-show line. */
  async #hand(
    frame: HTMLIFrameElement,
    win: Window,
    payload: { readonly key: string; readonly bytes: Uint8Array; readonly label: string },
  ): Promise<void> {
    let sources: PdfjsSources;
    try {
      sources = await (await import('./pdf-sources.ts')).pdfjsSources();
    } catch (error) {
      console.error(error);
      if (this.#frames.has(frame)) this.#fail(payload.key);
      return;
    }
    // Replaced or gone while pdf.js loaded: nothing to hand.
    if (!this.#frames.has(frame) || frame.contentWindow !== win) return;
    const { message, transfer } = pdfMessage(sources, payload.bytes, payload.label);
    // An opaque origin can only be posted to with '*'; the window is the frame this view made.
    win.postMessage(message, '*', transfer);
  }

  #frameRef(
    frame: Element | undefined,
    payload: { readonly key: string; readonly bytes: Uint8Array; readonly label: string },
  ): void {
    for (const known of this.#frames) if (!known.isConnected) this.#frames.delete(known);
    if (!(frame instanceof HTMLIFrameElement) || this.#frames.has(frame)) return;
    this.#payloads.set(frame, payload);
    this.#frames.add(frame);
    frame.addEventListener('load', () => {
      const win = frame.contentWindow;
      setTimeout(() => {
        if (this.#scope?.signal.aborted || !frame.isConnected) return;
        if (!win || !this.#ready.has(win)) this.#fail(payload.key);
      }, READY_GRACE_MS);
    });
  }

  /**
   * The sealed viewer for one file's verified bytes (`key`: its link and revision), or, when it
   * can't draw them here, the Preview's line that this file couldn't be shown (pdf.js not loading,
   * a damaged file, a password and a refused frame look alike from here; none means the browser
   * has no viewer).
   */
  view(key: string, bytes: Uint8Array, place: PlayerPlace, t: Translator['t']) {
    if (place.status !== 'ready' || this.#failed.get() === key) {
      return html`<p class="efs-preview-pdf-none">${t('files.preview.mediaFailed')}</p>`;
    }
    const count = this.#count.get();
    const payload = { key, bytes, label: t('files.preview.pdfPages') };
    return html`${
      count?.key === key
        ? html`<p class="efs-quiet efs-preview-pdf-count">
            ${t('files.preview.pdfPageCount', { count: count.count })}
          </p>`
        : ''
    }${keyed(
      key,
      html`<iframe
        class="efs-preview-pdf efs-preview-pdf-sealed"
        sandbox=${PDF_SANDBOX}
        src=${place.url}
        title=${t('files.preview.pdfFrame')}
        referrerpolicy="no-referrer"
        ${ref((el) => this.#frameRef(el, payload))}
      ></iframe>`,
    )}`;
  }
}
