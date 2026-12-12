// The one base class for EFS custom elements: Lit for rendering, re-rendering automatically
// when a TC39 Signal it read changes. Only this file imports @lit-labs/signals, so a change in
// that experimental bridge touches one place.
import { SignalWatcher } from '@lit-labs/signals';
import { LitElement } from 'lit';

export const EfsElement = SignalWatcher(LitElement);
export { css, html, nothing, render, svg } from 'lit';
/** Renders a fresh element when the key changes (a different new file gets a new editor). */
export { keyed } from 'lit/directives/keyed.js';
/** Binds to the element's value as it is now, not as last rendered (see `press-once.ts`). */
export { live } from 'lit/directives/live.js';
/**
 * Calls back with the element once rendered: for a style property set through the CSSOM (a style
 * attribute is refused by our CSP's style-src-attr, and lit's styleMap writes one on first render).
 */
export { ref } from 'lit/directives/ref.js';
/** A list whose items keep their elements (and focus) when its order changes. */
export { repeat } from 'lit/directives/repeat.js';
