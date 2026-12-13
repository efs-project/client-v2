// Every wa-tooltip in the app is drawn here, and every one is guarded by `guardTooltips`, which
// the entry installs on the document (boot/main.ts; tools/checks/source-rules.test.ts checks both).
//
// Why: a WA tooltip shows on mouseover, and a browser also sends mouseover when the layout moves an
// element under a pointer that stands still (a dialog opening, a pane redrawing, a scroll). An open
// tooltip is the top dismissible, so WA gives it the next Escape (preventDefault, stopPropagation,
// hide): the person's Escape would be spent on a tooltip they never asked for, and the dialog or
// drawer it was meant for would stay open (CI WebKit, 2026-12-12, Start a poll at 320 px). The
// guard lets a tooltip show only when its anchor has focus or the pointer really moved onto it: a
// pointermove to new coordinates (WebKit also sends pointermove when the layout shifts under a still
// pointer, but at the same coordinates). WCAG 1.4.13 holds: a tooltip the person asked
// for still shows on hover, stays while hovered, and the first Escape closes only it.
import { html, nothing, type TemplateResult } from 'lit';

export type TooltipPlacement = 'top' | 'bottom' | 'left' | 'right';

/** The tooltip for the element with id `anchorId` (the only way to draw a `wa-tooltip`). */
export function tooltip(
  anchorId: string,
  content: unknown,
  placement?: TooltipPlacement,
): TemplateResult {
  return html`<wa-tooltip for=${anchorId} placement=${placement ?? nothing}>${content}</wa-tooltip>`;
}

/** What the guard needs of a tooltip's anchor (an Element in the browser). */
export interface TooltipAnchor {
  matches(selector: string): boolean;
}

/**
 * Whether a tooltip about to show was asked for: its anchor has focus (within it, for a control
 * that delegates focus to its shadow), or the last real pointer move (`movedTo`) was over it (`pointed` is that
 * move's composed path, so a target deep in the anchor's shadow root counts).
 */
export function tooltipAsked(
  anchor: TooltipAnchor | null | undefined,
  pointed: readonly unknown[],
): boolean {
  if (!anchor) return true;
  return anchor.matches(':focus-within') || pointed.includes(anchor);
}

/** A pointer position in the viewport. */
export interface PointerAt {
  readonly x: number;
  readonly y: number;
}

/**
 * Whether a pointermove at `now` is the person's: the pointer is somewhere new. A browser's own
 * move after a layout shift (WebKit sends one, with pointer events, CI 2026-12-12) is at the same
 * place as the last one.
 */
export function movedTo(last: PointerAt | undefined, now: PointerAt): boolean {
  return !last || last.x !== now.x || last.y !== now.y;
}

/**
 * Guards every wa-tooltip under `root` (the document) until `signal` aborts: a tooltip's `wa-show`
 * is cancelled unless `tooltipAsked`. Called by the entry's composition step, never at module
 * evaluation.
 */
export function guardTooltips(root: Document, signal: AbortSignal): void {
  let pointed: readonly EventTarget[] = [];
  let last: PointerAt | undefined;
  const options = { capture: true, passive: true, signal };
  root.addEventListener(
    'pointermove',
    (e) => {
      const now = { x: (e as PointerEvent).clientX, y: (e as PointerEvent).clientY };
      if (!movedTo(last, now)) return;
      last = now;
      pointed = e.composedPath();
    },
    options,
  );
  // The pointer left the page: nothing is under it any more.
  root.addEventListener(
    'pointerout',
    (e) => {
      // The last place is kept: a browser's own move there afterwards is still not the person's.
      if (!(e as PointerEvent).relatedTarget) pointed = [];
    },
    options,
  );
  root.addEventListener(
    'wa-show',
    (e) => {
      const tip = e.composedPath()[0] as (Element & { anchor?: Element | null }) | undefined;
      if (tip?.localName !== 'wa-tooltip') return;
      if (!tooltipAsked(tip.anchor, pointed)) e.preventDefault();
    },
    { capture: true, signal },
  );
}

/**
 * A stable id for a tooltip's anchor, from what the anchor is about (its kind, a row's name, an
 * account): the same parts give the same id on every render, different parts a different one
 * (FNV-1a, 32 bits, over the parts joined by NUL). Any text is safe: the id is hex.
 */
export function tooltipId(...parts: readonly string[]): string {
  let hash = 0x811c9dc5;
  for (const ch of parts.join('\u0000')) {
    hash ^= ch.codePointAt(0) ?? 0;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return `efs-tip-${hash.toString(16).padStart(8, '0')}`;
}
