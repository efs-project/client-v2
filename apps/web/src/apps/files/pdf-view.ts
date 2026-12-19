// A verified PDF drawn by pdf.js in the sealed PDF page (docs/design/untrusted-previews.md, "PDF in
// the sealed viewer"). The rules are pdf-model.ts's; this renders and follows them. Which viewer a
// PDF gets (the browser's own, or this one) is decided in one place, preview.ts pdfViewer(): this
// view knows nothing of why it was chosen.
//
// - The frame is pdf.html, sandboxed with scripts alone, from pdfPlace (the page's own address, or
//   the configured player origin). The app hands it pdf.js and the verified bytes once, when the
//   frame it made says it is ready and that it draws in a worker (pdfDrawsInWorker; an older
//   pdf.html, which would draw on the thread the app shares, gets nothing and shows the
//   could-not-show line), and takes back only "working" (its pdf.js worker answered), the page
//   count, "slow", "failed" and a link's address.
// - A draw that has run past a second (the frame's "slow", issue 131) shows Stop at the end of the
//   page-count line. Stop removes the frame, which ends both its workers however busy they are,
//   and shows a short line with "Show PDF again", which makes a fresh frame (a new element, so
//   nothing from the stopped one reaches it). A frame that is gone is followed no more: its
//   messages, deadline and timers are ignored.
// - A link's address (issue 127) is taken only from a frame this view made and handed its file,
//   and only as pdfLinkAddress allows (https:). Nothing opens by itself: the address is shown,
//   whole, isolated and balanced, in a dialog, and opens in a new tab with no opener and no
//   referrer only on the reader's press of Open. No other text from the PDF is shown there. One at
//   a time, and never over another dialog or drawer: a request meanwhile is dropped.
// - pdf.js is fetched (pdf-sources.ts, imported here lazily) only when a frame asks for it.
// - Anything that keeps it from drawing (no place in the page policy, pdf.js not loaded, a file
//   pdf.js can't parse, a frame that never says ready, a worker that never answers after the
//   hand-off: PDF_ANSWER_MS of the page being visible) shows the Preview's could-not-show line instead; "Save a copy" stays
//   below either way.
// - Where the reader's keyboard goes when the line takes the place of the frame or Stop (issue
//   177): to "Save a copy", by the Preview's one rule for every could-not-show line (preview.ts
//   #keepFocus). This view moves focus only between its own controls: Stop to "Show PDF again",
//   that to the fresh frame, and Stop going inert to the frame whose draw finished.

import type { OwnerScope } from '../../platform/scope.ts';
import { state } from '../../state/signals.ts';
import { html, keyed, nothing, ref } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { modalShowing } from '../../ui/modal.ts';
import { freeParts, visible } from '../../ui/visible-text.ts';
import type { PlayerPlace } from './game-model.ts';
import {
  type AnswerDeadline,
  answerDeadline,
  isPdfAnswer,
  isPdfFailed,
  isPdfReady,
  PDF_SANDBOX,
  type PdfjsSources,
  pdfDrawsInWorker,
  pdfLinkAddress,
  pdfMessage,
  pdfPageCount,
  pdfPageLabel,
  pdfSlow,
} from './pdf-model.ts';

/** What a frame this view made is for. */
interface Payload {
  readonly key: string;
  readonly bytes: Uint8Array;
  readonly label: string;
  readonly pageLabel: readonly [string, string];
  readonly pageFailed: string;
}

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
  /** The address a link in the file shown asks to open, until the reader answers. */
  #link = state<{ readonly key: string; readonly address: string } | undefined>(undefined);
  /** The frame whose draw is slow now (it said so): Stop shows for its file. */
  #slow = state<HTMLIFrameElement | undefined>(undefined);
  /** The file the reader stopped: its line and "Show PDF again" in place of the frame. */
  #stopped = state<string | undefined>(undefined);
  /** Frames made for each file: "Show PDF again" makes the next, a new element. */
  #attempt = state<{ readonly key: string; readonly n: number } | undefined>(undefined);
  /** Where focus goes at the next render: after Stop, to "Show PDF again"; after it, the frame. */
  #focus: 'again' | 'frame' | undefined;
  /** Stop, while it is in the document: it goes inert once nothing is slow. */
  #stopButton: HTMLElement | undefined;
  /** What each frame this view made is for, by frame. */
  #payloads = new WeakMap<HTMLIFrameElement, Payload>();
  /** Frame windows already handed their file: exactly one hand-off each. */
  #handed = new WeakSet<object>();
  /** Frame windows that said ready. */
  #ready = new WeakSet<object>();
  /**
   * Each handed frame's deadline for its worker's first answer (PDF_ANSWER_MS, visible time only),
   * cancelled with its timer and visibility listener when the frame goes (#drop).
   */
  #answers = new Map<HTMLIFrameElement, AnswerDeadline>();
  /** The frames on screen now. */
  #frames = new Set<HTMLIFrameElement>();
  #scope: OwnerScope | undefined;

  /** Follows the frames' messages until `scope` ends. */
  start(scope: OwnerScope): void {
    this.#scope = scope;
    addEventListener('message', (event) => this.#onMessage(event), { signal: scope.signal });
    scope.defer(() => {
      for (const frame of [...this.#frames]) this.#drop(frame);
    });
  }

  /** Another read (of this file or another): a file that couldn't be drawn may be tried again. */
  reset(): void {
    // Frames already gone stop waiting; one still shown (the same file read again) keeps its
    // deadline, so a frame whose worker never answers is still found out.
    this.#prune();
    this.#failed.set(undefined);
    this.#count.set(undefined);
    this.#link.set(undefined);
    this.#slow.set(undefined);
    this.#stopped.set(undefined);
  }

  /**
   * The reader stops the draw of `key`'s frame: the frame goes (the browser ends its workers with
   * it), and its line takes its place.
   */
  #stop(key: string): void {
    this.#slow.set(undefined);
    this.#link.set(undefined);
    this.#focus = 'again';
    this.#stopped.set(key);
  }

  /** "Show PDF again": a fresh frame for `key`, read and drawn from the start. */
  #again(key: string): void {
    const last = this.#attempt.get();
    this.#attempt.set({ key, n: last?.key === key ? last.n + 1 : 1 });
    this.#count.set(undefined);
    this.#focus = 'frame';
    this.#stopped.set(undefined);
  }

  #fail(key: string): void {
    this.#failed.set(key);
  }

  /** A frame that is gone: no longer followed, and its deadline (timer, listener) cancelled. */
  #drop(frame: HTMLIFrameElement): void {
    this.#frames.delete(frame);
    this.#payloads.delete(frame);
    this.#answers.get(frame)?.cancel();
    this.#answers.delete(frame);
  }

  /** Drops every frame no longer in the document. */
  #prune(): void {
    for (const known of [...this.#frames]) if (!known.isConnected) this.#drop(known);
  }

  /** From a frame this view made, and nothing else (an opaque origin, its own window). */
  #onMessage(event: MessageEvent): void {
    if (event.origin !== 'null' || !event.source) return;
    for (const frame of this.#frames) {
      const win = frame.contentWindow;
      if (!win || win !== event.source) continue;
      const payload = this.#payloads.get(frame);
      if (!payload) return;
      if (isPdfAnswer(event.data)) this.#answers.get(frame)?.answered();
      const address = pdfLinkAddress(event.data);
      if (address !== undefined) {
        // Only from a frame that has its file: before that it holds no link.
        if (this.#handed.has(win)) this.#ask(payload.key, address);
        return;
      }
      const count = pdfPageCount(event.data);
      const slow = pdfSlow(event.data);
      if (count !== undefined) this.#count.set({ key: payload.key, count });
      else if (slow !== undefined) {
        if (slow) this.#slow.set(frame);
        else if (this.#slow.get() === frame) {
          // Stop is about to go inert: if the reader's keyboard is on it, it moves to the frame
          // whose draw just finished, never to the page's body.
          if (this.#stopButton?.matches(':focus-within')) frame.focus();
          this.#slow.set(undefined);
        }
      } else if (isPdfFailed(event.data)) {
        if (this.#slow.get() === frame) this.#slow.set(undefined);
        this.#fail(payload.key);
      } else if (isPdfReady(event.data) && !this.#handed.has(win)) {
        this.#handed.add(win);
        this.#ready.add(win);
        // A page that doesn't say it draws in a worker (an older pdf.html) would draw on its own
        // thread, the app's on a phone: it is handed nothing.
        if (!pdfDrawsInWorker(event.data)) this.#fail(payload.key);
        else void this.#hand(frame, win, payload);
      }
      return;
    }
  }

  /**
   * A link's address to show for `key`: dropped while one is being asked about, or while any
   * dialog or drawer shows (the reader is answering something else).
   */
  #ask(key: string, address: string): void {
    if (this.#link.get() !== undefined || modalShowing()) return;
    this.#link.set({ key, address });
  }

  /** pdf.js and the bytes, to the frame that said ready; failing that, the could-not-show line. */
  async #hand(frame: HTMLIFrameElement, win: Window, payload: Payload): Promise<void> {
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
    const { message, transfer } = pdfMessage(
      sources,
      payload.bytes,
      payload.label,
      payload.pageLabel,
      payload.pageFailed,
    );
    // An opaque origin can only be posted to with '*'; the window is the frame this view made.
    win.postMessage(message, '*', transfer);
    // From here its worker must answer at all within PDF_ANSWER_MS of the page being visible
    // (issue 164): a frame that is gone, replaced or answered by then, or a view whose scope
    // ended, is left alone. One deadline per frame: a frame loaded afresh replaces its last.
    this.#answers.get(frame)?.cancel();
    this.#answers.set(
      frame,
      answerDeadline(() => {
        this.#answers.delete(frame);
        if (this.#scope?.signal.aborted || !this.#frames.has(frame)) return;
        if (frame.contentWindow !== win || !frame.isConnected) return this.#drop(frame);
        this.#fail(payload.key);
      }),
    );
  }

  #frameRef(frame: Element | undefined, payload: Payload): void {
    this.#prune();
    // Let go of (undefined): the frame may be leaving with this render; once it has, drop it.
    if (frame === undefined) queueMicrotask(() => this.#prune());
    if (!(frame instanceof HTMLIFrameElement) || this.#frames.has(frame)) return;
    this.#payloads.set(frame, payload);
    this.#frames.add(frame);
    if (this.#focus === 'frame') {
      this.#focus = undefined;
      requestAnimationFrame(() => {
        if (frame.isConnected) frame.focus();
      });
    }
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
      return html`<p class="efs-preview-pdf-none efs-preview-unshown">${t('files.preview.mediaFailed')}</p>`;
    }
    if (this.#stopped.get() === key) {
      return html`<div class="efs-preview-pdf-bar wa-split wa-gap-xs">
        <p class="efs-preview-pdf-stopped">${t('files.preview.pdfStopped')}</p>
        <wa-button
          size="s"
          variant="neutral"
          class="efs-preview-pdf-again"
          @click=${() => this.#again(key)}
          ${ref((el) => {
            if (!el || this.#focus !== 'again') return;
            this.#focus = undefined;
            // Once it is in the document: the reader's keyboard stays on this control's place.
            requestAnimationFrame(() => {
              if (el.isConnected) (el as HTMLElement).focus();
            });
          })}
          >${t('files.preview.pdfShowAgain')}</wa-button
        >
      </div>`;
    }
    const count = this.#count.get();
    const link = this.#link.get();
    const slowFrame = this.#slow.get();
    const slow = slowFrame !== undefined && this.#payloads.get(slowFrame)?.key === key;
    const attempt = this.#attempt.get();
    const frameKey = `${key}|${attempt?.key === key ? attempt.n : 0}`;
    const payload: Payload = {
      key,
      bytes,
      label: t('files.preview.pdfPages'),
      pageLabel: pdfPageLabel((page) => t('files.preview.pdfPageName', { page })),
      pageFailed: t('files.preview.pdfPageFailed'),
    };
    // The page count, and Stop at its end while a draw is slow. Stop keeps its place when hidden
    // (out of the tab order and the accessibility tree), so the frame below never moves.
    return html`${
      count?.key === key
        ? html`<div class="efs-preview-pdf-bar wa-split wa-gap-xs">
            <p class="efs-quiet efs-preview-pdf-count">
              ${t('files.preview.pdfPageCount', { count: count.count })}
            </p>
            <wa-button
              size="s"
              variant="neutral"
              class="efs-preview-pdf-stop"
              ?inert=${!slow}
              @click=${() => this.#stop(key)}
              ${ref((el) => {
                this.#stopButton = el instanceof HTMLElement ? el : undefined;
              })}
              ><span slot="start">${appIcon('stop')}</span>${t('files.preview.pdfStop')}</wa-button
            >
          </div>`
        : ''
    }${keyed(
      frameKey,
      html`<iframe
        class="efs-preview-pdf efs-preview-pdf-sealed"
        sandbox=${PDF_SANDBOX}
        src=${place.url}
        title=${t('files.preview.pdfFrame')}
        referrerpolicy="no-referrer"
        ${ref((el) => this.#frameRef(el, payload))}
      ></iframe>`,
    )}${link?.key === key ? this.#prompt(link.address, t) : nothing}`;
  }

  /**
   * Before a PDF's link opens: its whole address, as the URL parser wrote it (exactly what Open
   * opens), isolated and balanced; Open, a link to it in a new tab with no opener or referrer, as a
   * Markdown link opens; Cancel. Nothing else from the PDF.
   */
  #prompt(address: string, t: Translator['t']) {
    const close = (event: Event) => {
      const dialog = (event.currentTarget as HTMLElement).closest('wa-dialog') as
        | (HTMLElement & { open: boolean })
        | null;
      if (dialog) dialog.open = false;
    };
    return html`<wa-dialog
      class="efs-pdf-link-dialog"
      label=${t('files.preview.pdfLink.title')}
      open
      @wa-after-hide=${(event: Event) => {
        if (event.target === event.currentTarget) this.#link.set(undefined);
      }}
    >
      <p class="efs-pdf-link-address">
        <bdi translate="no" dir="ltr">${visible(freeParts(address), t)}</bdi>
      </p>
      <wa-button slot="footer" class="efs-pdf-link-cancel" @click=${close}
        >${t('review.cancel')}</wa-button
      >
      <wa-button
        slot="footer"
        variant="brand"
        class="efs-pdf-link-open"
        href=${address}
        target="_blank"
        rel="noopener noreferrer"
        @click=${close}
        >${t('files.preview.pdfLink.open')}
        <span slot="end">${appIcon('arrow-up-right-from-square')}</span
        ><span class="wa-visually-hidden">${t('files.video.newTab')}</span></wa-button
      >
    </wa-dialog>`;
  }
}
