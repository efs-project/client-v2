// The folder's own area: its README, summary and file list, in a shadow root of its own, where a
// theme the folder's poll chose (theme.ts) is adopted and nowhere else.
//
// Confinement (PM, 2026-12-08): the host is `contain: layout paint; isolation: isolate;
// overflow: clip` (app.css), so nothing inside paints outside its box, a `position: fixed` inside
// is fixed to the box, and its stacking stays inside. The theme can't reach the host (theme.ts
// drops :host) or anything outside the shadow root. The poll, its label and costs, every dialog
// and the plain-view switch are rendered outside, in the Governance pane and the Wiki's chrome.
//
// Base styles: the page's own stylesheets, linked again inside (same files, same CSP), plus the
// page's adopted sheets; the theme comes last.

import { EfsElement, html, nothing } from '../../ui/element.ts';

export class EfsFilesFolderView extends EfsElement {
  static override properties = {
    content: { attribute: false },
    theme: { attribute: false },
  };
  /** What the folder shows (the Wiki builds it). */
  declare content: unknown;
  /** The poll's theme, cleaned (theme.ts); undefined is the plain view. */
  declare theme: CSSStyleSheet | undefined;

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
    root.adoptedStyleSheets = [...this.#pageSheets(), ...(this.theme ? [this.theme] : [])];
    this.toggleAttribute('data-themed', this.theme !== undefined);
  }

  override render() {
    const links = [...document.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
      .map((l) => l.getAttribute('href'))
      .filter((h): h is string => typeof h === 'string' && h.length > 0);
    return html`${links.map((href) => html`<link rel="stylesheet" href=${href} />`)}
      <div class="efs-view" part="view">${this.content ?? nothing}</div>`;
  }
}
