// The folder's own area in the Wiki: its README (or front page) and its entry list, in a shadow
// root of its own. Until 2026-12-12 a folder's CSS theme was adopted here, and only here; a
// folder's look is now a token theme on the whole area of panes (docs/design/themes.md), which
// reaches in by inheritance like any other custom property, so this box no longer takes a sheet.
//
// The host stays `contain: layout paint; isolation: isolate; overflow: clip` (app.css).
// Base styles: the page's own stylesheets, linked again inside (same files, same CSP), plus the
// page's adopted sheets; then the wrap floor (below).
//
// The wrap floor (PM 2026-12-10: at 1280 and 1512 px a README was cut off mid-word, the area's
// grid as wide as its widest entry and the rest clipped): the area is never wider than its box,
// its parts never forced wider than it by their content, and text breaks anywhere it must.

import { EfsElement, html, nothing } from '../../ui/element.ts';

const FLOOR_CSS = `@layer efs-folder-floor {
  .efs-view {
    box-sizing: border-box !important;
    min-inline-size: 0 !important;
    max-inline-size: 100% !important;
  }
  .efs-view > * {
    min-inline-size: 0 !important;
  }
  .efs-view,
  .efs-view * {
    overflow-wrap: anywhere !important;
  }
}`;

/** Built on first use (no work at module evaluation), shared by every folder area. */
let floor: CSSStyleSheet | undefined;
function floorSheet(): CSSStyleSheet {
  if (!floor) {
    floor = new CSSStyleSheet();
    floor.replaceSync(FLOOR_CSS);
  }
  return floor;
}

export class EfsFilesFolderView extends EfsElement {
  static override properties = {
    content: { attribute: false },
  };
  /** What the folder shows (the Wiki builds it). */
  declare content: unknown;

  /** The page's <style> sheets (dev only: Vite's), copied as constructed sheets, by their text. */
  #copies = new Map<string, CSSStyleSheet>();

  #pageSheets(): CSSStyleSheet[] {
    const out: CSSStyleSheet[] = [...document.adoptedStyleSheets];
    for (const node of document.head.querySelectorAll('style')) {
      const text = node.textContent ?? '';
      let copy = this.#copies.get(text);
      if (!copy) {
        copy = new CSSStyleSheet();
        copy.replaceSync(text);
        this.#copies.set(text, copy);
      }
      out.push(copy);
    }
    return out;
  }

  override updated(): void {
    const root = this.shadowRoot;
    if (!root) return;
    root.adoptedStyleSheets = [...this.#pageSheets(), floorSheet()];
  }

  override render() {
    const links = [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
      .map((l) => l.getAttribute('href'))
      .filter((h): h is string => typeof h === 'string' && h.length > 0);
    return html`${links.map((href) => html`<link rel="stylesheet" href=${href} />`)}
      <div class="efs-view" part="view">${this.content ?? nothing}</div>`;
  }
}
