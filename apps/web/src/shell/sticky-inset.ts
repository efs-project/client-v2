// What stays stuck at the top of the page while it scrolls: <wa-page>'s banner, header and
// location bar and, at phone width, the pane tab strip under them (app.css). At 320 px that is
// over a third of the screen, and a control taking focus just under its edge counts as already in
// view, so the browser leaves it hidden there (WCAG 2.4.11). The stack's block size goes on the
// root as a custom property, which app.css makes the page's scroll-padding: the browser then
// scrolls a focused control clear of it. Web Awesome's own scroll-margin counts only the header and
// location bar, and never reaches a control inside a shadow root (a wa-select's input).

import type { OwnerScope } from '../platform/scope.ts';

/** The custom property on the root that app.css turns into `scroll-padding-block-start`. */
export const STICKY_INSET = '--efs-sticky-inset';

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
 * It is measured again whenever the page or any part of the stack changes size, which covers a
 * part appearing (the banner, once there are saves; the tab strip, once the panes are tabs) as
 * that moves the page, and whenever focus moves within the page, in case one appeared without the
 * page changing size. `remeasure` is for the owner to call after rendering a part itself.
 */
export function followStickyInset(page: Element, scope: OwnerScope): { remeasure(): void } {
  const root = document.documentElement;
  let shown: string | undefined;
  let observed = new Set<Element>();
  const observer = new ResizeObserver(() => remeasure());
  observer.observe(page);
  const remeasure = () => {
    if (scope.signal.aborted) return;
    const parts = new Set(stackOf(page));
    for (const part of observed) if (!parts.has(part)) observer.unobserve(part);
    for (const part of parts) if (!observed.has(part)) observer.observe(part);
    observed = parts;
    const value = `${sizeOf(parts)}px`;
    if (value === shown) return;
    shown = value;
    root.style.setProperty(STICKY_INSET, value);
  };
  remeasure();
  page.addEventListener('focusin', remeasure, { capture: true, signal: scope.signal });
  scope.defer(() => {
    observer.disconnect();
    root.style.removeProperty(STICKY_INSET);
  });
  return { remeasure };
}
