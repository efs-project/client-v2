// Shows an app's panes. On wide containers they sit side by side in nested <wa-split-panel>s
// (keyboard-resizable dividers); on narrow ones a tab per pane shows one at a time. Each view
// element is created once and moved between the two arrangements, so its state survives.
//
// Side by side, the app may ask for other shares for a while (`shares`: the File Browser's
// Overview takes most of the width while a themed folder shows). Only the dividers' positions
// change; no pane moves. A divider the person has moved (by pointer or keyboard) stays where they
// put it: the app's shares no longer move that one. A view with a share of 0 has nothing to show:
// it rests as a strip with its title (its element stays in place, only its body is hidden), and
// the divider beside it holds still until it has something again.
//
// No pane is ever narrower than its view's minimum (`minRem`): each divider is clamped so the panes
// on both sides keep theirs, and where they can't all fit, the panes are tabs (PM, 2026-12-08: the
// Preview read one word per line and file names broke mid-word at 1280 px).
//
// Never while a dialog is open in a pane (PM, 2026-11-27: a phone rotated mid-review). Moving an
// open <wa-dialog> takes its native dialog out of the top layer, and Web Awesome stops its
// rendered-watcher and Escape handling on disconnect and never restarts them: the review would
// sit hidden in a background tab, or shown but not modal, with no Escape. So the arrangement
// holds while a pane's dialog is open (the modal covers the page anyway), and switches once it
// closes: the pane that held it comes to the front, and focus stays where it was.

import { createScope, type OwnerScope } from '../platform/scope.ts';
import { state } from '../state/signals.ts';
import { EfsElement, html, nothing } from '../ui/element.ts';
import type { Translator } from '../ui/i18n.ts';
import type { PaneSpec, ViewDescriptor } from './apps.ts';

/** A view's minimum width side by side when it names none. */
const MIN_PANE_REM = 18;
/** A resting view's strip: its title, written down the strip. */
const STRIP_REM = 2.5;

export class EfsPaneHost extends EfsElement {
  static override properties = {
    panes: { attribute: false },
    views: { attribute: false },
    translator: { attribute: false },
    frontView: { attribute: false },
    frontKey: { attribute: false },
    shares: { attribute: false },
  };
  declare panes: readonly PaneSpec[];
  declare views: ReadonlyMap<string, ViewDescriptor>;
  declare translator: Translator;
  /**
   * The view to bring to the front, as a tab, each time `frontKey` changes to a new value: the
   * app's `linkView` while the route names a link (the link is the key). So a shared file link
   * opens on its Preview, and the person can still switch tabs freely afterwards.
   */
  declare frontView: string | undefined;
  declare frontKey: string | undefined;
  /** The share of the width (0–1) each view should have now; undefined: the layout's. */
  declare shares: Readonly<Record<string, number>> | undefined;

  #scope: OwnerScope | undefined;
  #elements = new Map<string, HTMLElement>();
  /** Narrow (tabs) until measured: a first paint wider than a phone would scroll sideways. */
  #wide = state(false);
  /**
   * The tab shown when narrow. A plain field, not a signal: it changes in `willUpdate`, which
   * runs inside the signal-tracked update, where writing a signal isn't allowed.
   */
  #active = 0;
  /** The link whose view was last brought to the front. */
  #fronted: string | undefined;
  #observer: ResizeObserver | undefined;
  /** Whether the last render was side by side (so a switch to tabs is a move). */
  #shownWide: boolean | undefined;
  /** The pane whose open dialog held the arrangement: it comes to the front once it closes. */
  #held: number | undefined;
  /** The element focused before a switch, to put focus back if the move dropped it. */
  #focused: Element | null = null;
  /** Each divider's position (by depth, outermost 0) as last rendered, and as the person set it. */
  #rendered = new Map<number, number>();
  #moved = new Map<number, number>();
  /**
   * Each divider's clamp (by depth) as last rendered, set as its `--min` and `--max` after render:
   * through the CSSOM, since our CSP blocks a `style` attribute (`style-src-attr`).
   */
  #clamps = new Map<number, { min: string; max: string }>();

  protected override createRenderRoot() {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#scope = createScope();
    // Every pane at its minimum, a resting one too: whether the panes are side by side never
    // changes because a view rests or wakes, only with the width.
    const fits = (width: number) => {
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      const needed = (this.panes ?? []).reduce((sum, pane) => sum + this.#min(pane), 0);
      return width >= Math.max(needed, MIN_PANE_REM) * rem;
    };
    // Decide before the first render when the width is already known (it usually is).
    this.#wide.set(fits(this.clientWidth));
    this.#observer = new ResizeObserver(([entry]) => {
      if (entry) this.#wide.set(fits(entry.contentRect.width));
    });
    this.#observer.observe(this);
    // A dialog closing may let a held switch happen (after its own focus return, queued first).
    this.addEventListener('wa-after-hide', this.#onDialogClosed);
  }

  #onDialogClosed = (): void => {
    setTimeout(() => this.requestUpdate());
  };

  /**
   * The pane holding an open dialog, or undefined: the one with focus first (several may), else
   * the first. Views render in light DOM, so a pane's dialogs are its descendants.
   */
  #openDialogPane(): number | undefined {
    const panes = this.panes ?? [];
    let first: number | undefined;
    for (const [i, pane] of panes.entries()) {
      const element = this.#elements.get(pane.view);
      const dialog = element?.querySelector('wa-dialog[open]');
      if (!dialog) continue;
      if (element?.contains(document.activeElement)) return i;
      first ??= i;
    }
    return first;
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeEventListener('wa-after-hide', this.#onDialogClosed);
    this.#observer?.disconnect();
    this.#scope?.dispose();
    this.#scope = undefined;
    this.#elements.clear();
  }

  /** A new link: its view comes to the front (once; the person's tab choice stands after that). */
  override willUpdate(): void {
    this.#focused = this.contains(document.activeElement) ? document.activeElement : null;
    if (this.frontKey === this.#fronted) return;
    this.#fronted = this.frontKey;
    if (this.frontKey === undefined || this.frontView === undefined) return;
    const index = (this.panes ?? []).findIndex((pane) => pane.view === this.frontView);
    if (index >= 0) this.#active = index;
  }

  #element(view: string): HTMLElement | undefined {
    const descriptor = this.views.get(view);
    if (!descriptor || !this.#scope) return undefined;
    let element = this.#elements.get(view);
    if (!element) {
      element = descriptor.create(this.#scope.child());
      this.#elements.set(view, element);
    }
    return element;
  }

  /** The view's minimum width side by side, in rem. */
  #min(pane: PaneSpec): number {
    return this.views?.get(pane.view)?.minRem ?? MIN_PANE_REM;
  }

  /** Whether the app says the view has nothing to show now (a share of 0). */
  #resting(pane: PaneSpec): boolean {
    return this.shares?.[pane.view] === 0;
  }

  /** The narrowest the pane may be now: a strip while it rests, else its view's minimum. */
  #floor(pane: PaneSpec): number {
    return this.#resting(pane) ? STRIP_REM : this.#min(pane);
  }

  #pane(spec: PaneSpec, resting = false) {
    const descriptor = this.views.get(spec.view);
    if (!descriptor) return nothing;
    return html`<div class="efs-pane" data-view=${spec.view} ?data-resting=${resting}>
      <h2 class="efs-pane-title">${this.translator.t(descriptor.title)}</h2>
      <div class="efs-pane-body">${this.#element(spec.view)}</div>
    </div>`;
  }

  /**
   * start | (start | (start | end)): equal shares unless the app (`shares`) or a pane says
   * otherwise. Each divider splits what is left between its first pane and the rest, clamped so
   * every pane keeps its floor. Beside a resting pane (first, or the only one left) the divider
   * holds the strip and can't be moved.
   */
  #split(panes: readonly PaneSpec[], depth = 0, count = panes.length): unknown {
    const [first, ...rest] = panes;
    if (!first) return nothing;
    if (rest.length === 0) return this.#pane(first, this.#resting(first));
    const share = (pane: PaneSpec) => this.shares?.[pane.view] ?? pane.size ?? 1 / count;
    const left = panes.reduce((sum, pane) => sum + share(pane), 0);
    const startRests = this.#resting(first);
    const endRests = rest.length === 1 && this.#resting(rest[0] as PaneSpec);
    const position = startRests
      ? 0
      : endRests
        ? 100
        : (this.#moved.get(depth) ?? (left > 0 ? (share(first) / left) * 100 : 50));
    this.#rendered.set(depth, position);
    const min = `${this.#floor(first)}rem`;
    const max = startRests
      ? `${STRIP_REM}rem`
      : `calc(100% - ${rest.reduce((sum, pane) => sum + this.#floor(pane), 0)}rem)`;
    this.#clamps.set(depth, { min, max });
    return html`<wa-split-panel
      position=${position}
      class="efs-split"
      data-depth=${depth}
      ?disabled=${startRests || endRests}
      @wa-reposition=${(event: Event) => this.#onReposition(event, depth)}
    >
      <div slot="start" class="efs-split-slot">${this.#pane(first, startRests)}</div>
      <div slot="end" class="efs-split-slot">${this.#split(rest, depth + 1, count)}</div>
    </wa-split-panel>`;
  }

  /**
   * A divider moved. If it isn't where it was last rendered, the person moved it (a pointer or
   * the keyboard): it stays there from now on. Rendering a new position fires this too, at that
   * position, which is not a move. A nested divider's event bubbles here; only its own counts.
   */
  #onReposition(event: Event, depth: number): void {
    if (event.target !== event.currentTarget) return;
    const position = (event.target as HTMLElement & { position: number }).position;
    const rendered = this.#rendered.get(depth);
    if (rendered === undefined || Math.abs(position - rendered) < 0.5) return;
    this.#moved.set(depth, position);
    this.#rendered.set(depth, position);
  }

  /** After a switch, focus goes back to what had it if moving the panes dropped it. */
  override updated(): void {
    for (const split of this.querySelectorAll<HTMLElement>('wa-split-panel.efs-split')) {
      const clamp = this.#clamps.get(Number(split.dataset.depth));
      if (!clamp) continue;
      split.style.setProperty('--min', clamp.min);
      split.style.setProperty('--max', clamp.max);
    }
    const focused = this.#focused;
    this.#focused = null;
    if (!focused?.isConnected || this.contains(document.activeElement)) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    (focused as HTMLElement).focus?.();
  }

  override render() {
    const panes = this.panes ?? [];
    if (panes.length === 0) return nothing;
    let wide = this.#wide.get() || panes.length === 1;
    if (!wide && this.#shownWide) {
      // Narrowed while side by side: hold while a pane's dialog is open, then front that pane.
      const held = this.#openDialogPane();
      if (held !== undefined) {
        this.#held = held;
        wide = true;
      } else if (this.#held !== undefined) {
        this.#active = this.#held;
        this.#held = undefined;
      }
    }
    this.#shownWide = wide;
    if (wide) return this.#split(panes);
    const active = Math.min(this.#active, panes.length - 1);
    return html`<wa-tab-group
      class="efs-pane-tabs"
      active=${`pane-${active}`}
      @wa-tab-show=${(event: CustomEvent<{ name: string }>) => {
        this.#active = Number(event.detail.name.replace('pane-', '')) || 0;
        this.requestUpdate();
      }}
    >
      ${panes.map((pane, i) => {
        const descriptor = this.views.get(pane.view);
        return descriptor
          ? html`<wa-tab slot="nav" panel=${`pane-${i}`}>${this.translator.t(descriptor.title)}</wa-tab>`
          : nothing;
      })}
      ${panes.map(
        (pane, i) => html`<wa-tab-panel name=${`pane-${i}`}>${this.#pane(pane)}</wa-tab-panel>`,
      )}
    </wa-tab-group>`;
  }
}
