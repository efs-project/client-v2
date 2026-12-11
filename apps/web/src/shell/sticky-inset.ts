// What stays stuck at the top of the page while it scrolls: <wa-page>'s banner, header and
// location bar and, at phone width, the pane tab strip under them (app.css). At 320 px that is
// over a third of the screen, and a control taking focus just under its edge counts as already in
// view, so the browser leaves it hidden there (WCAG 2.4.11). The stack's block size goes on the
// root as a custom property, which app.css makes the page's scroll-padding: the browser then
// scrolls a focused control clear of it. Web Awesome's own scroll-margin counts only the header and
// location bar, and never reaches a control inside a shadow root (a wa-select's input).
//
// The stack is measured where its layout is done: in a ResizeObserver callback, which runs after
// layout in the frame. A measure taken in the middle of a render once stuck for good: the shell
// put the Files view's path bar in the location bar in place of the lens chip, measured while
// the bar's elements had not drawn yet (69 px for 107 at 1280 px), and they drew before the next
// frame. The observer, which reports only a size that differs from the one it last reported, saw
// the location bar at 47 px both times and said nothing, so the 69 stayed until the window
// changed size (every guest boot in Chromium and Firefox, some in WebKit).

import type { OwnerScope } from '../platform/scope.ts';

/** The custom property on the root that app.css turns into `scroll-padding-block-start`. */
export const STICKY_INSET = '--efs-sticky-inset';

/**
 * Dispatched (bubbling) by whatever puts a part into the stack or takes one out where neither the
 * page nor a part already in it changes size: the pane host, when the panes change arrangement
 * (a tab strip coming or going).
 */
export const STICKY_STACK_EVENT = 'efs-sticky-stack';

/** The parts of the stack, top to bottom; each sticks just under the ones before it. */
function stackOf(page: Element): Element[] {
  // <wa-page>'s own banner, header and subheader parts are what stick (and what it measures for
  // their offsets), not the elements slotted into them: the saves banner is an inline element.
  const parts = [
    ...(page.shadowRoot?.querySelectorAll(
      '[part~="banner"], [part~="header"], [part~="subheader"]',
    ) ?? []),
  ];
  // The pane tab strip is sticky only while the panes are tabs (app.css, `::part(nav)`).
  const nav = page.querySelector('efs-pane-host wa-tab-group.efs-pane-tabs')?.shadowRoot;
  const strip = nav?.querySelector('[part~="nav"]');
  if (strip) parts.push(strip);
  // A part <wa-page> was told not to stick (`disable-sticky`) scrolls away with the page.
  return parts.filter((part) => getComputedStyle(part).position === 'sticky');
}

/** The stack's block size in CSS pixels: the sum of its parts', since they stack. */
function sizeOf(parts: Iterable<Element>): number {
  let size = 0;
  for (const part of parts) size += part.getBoundingClientRect().height;
  return Math.ceil(size);
}

/**
 * Keeps the root's {@link STICKY_INSET} equal to the stack's size for as long as `scope` lives.
 * One ResizeObserver watches the page and each part of the stack (its border box, what is
 * summed), so any of them changing size measures again, in the frame it changes. `settle` is for
 * the owner to call after rendering (a render may have put in a part, or changed one only for a
 * moment): it brings in any new part and has the observer measure the whole stack at the next
 * frame, whatever changed or didn't. A {@link STICKY_STACK_EVENT} from inside the page does the
 * same. Focus moving within the page measures at once too, since the browser scrolls the control
 * into view before the next frame, then settles.
 */
export function followStickyInset(page: Element, scope: OwnerScope): { settle(): void } {
  const root = document.documentElement;
  let shown: string | undefined;
  let observed = new Set<Element>();
  /** The stack now, each part of it observed (and nothing that has left it). */
  const watch = (): Set<Element> => {
    const parts = new Set(stackOf(page));
    for (const part of observed) if (!parts.has(part)) observer.unobserve(part);
    for (const part of parts) {
      if (!observed.has(part)) observer.observe(part, { box: 'border-box' });
    }
    observed = parts;
    return parts;
  };
  const measure = () => {
    if (scope.signal.aborted) return;
    const value = `${sizeOf(watch())}px`;
    if (value === shown) return;
    shown = value;
    root.style.setProperty(STICKY_INSET, value);
  };
  const observer = new ResizeObserver(measure);
  // A target observed anew is reported at the next frame (its last reported size starts at zero),
  // even if it is the size it was: the page, never empty, is the one to ask that of.
  const settle = () => {
    if (scope.signal.aborted) return;
    watch();
    observer.unobserve(page);
    observer.observe(page);
  };
  observer.observe(page);
  page.addEventListener(STICKY_STACK_EVENT, settle, { signal: scope.signal });
  page.addEventListener(
    'focusin',
    () => {
      measure();
      settle();
    },
    { capture: true, signal: scope.signal },
  );
  scope.defer(() => {
    observer.disconnect();
    root.style.removeProperty(STICKY_INSET);
  });
  return { settle };
}
