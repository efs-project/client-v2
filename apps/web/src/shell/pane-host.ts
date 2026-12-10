// Shows an app's panes. On wide containers they sit side by side in nested <wa-split-panel>s
// (keyboard-resizable dividers); on narrow ones a tab per pane shows one at a time. Each view
// element is created once and moved between the two arrangements, so its state survives.
//
// Side by side, widths follow each view's role, as Material 3's panes do: a list keeps a width of
// its own (412 px, M3's fixed pane at large widths, or its minimum if wider) and reading views
// share what is left (M3's flexible panes). Widths are in rem, so they follow the person's text
// size. The panes are laid out again when the host's width changes. A divider the person has moved
// (by pointer or keyboard) stays where they put it, in pixels. A view the app says is resting has
// nothing to show: it rests as a strip with its title (its element stays in place, only its body
// is hidden), and the divider beside it holds still until it has something again.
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
import type { PaneRole, PaneSpec, ViewDescriptor } from './apps.ts';
import { paneWidths, STRIP_REM } from './pane-widths.ts';

/** A view's minimum width side by side when it names none. */
const MIN_PANE_REM = 18;
/** Web Awesome's divider (`--divider-width`, 4px): each one takes its width from the panes. */
const DIVIDER_PX = 4;
export class EfsPaneHost extends EfsElement {
  static override properties = {
    panes: { attribute: false },
    views: { attribute: false },
    translator: { attribute: false },
    frontView: { attribute: false },
    frontKey: { attribute: false },
    resting: { attribute: false },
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
  /** The views with nothing to show now: each rests as a strip side by side. */
  declare resting: ReadonlySet<string> | undefined;

  #scope: OwnerScope | undefined;
  #elements = new Map<string, HTMLElement>();
  /** Narrow (tabs) until measured: a first paint wider than a phone would scroll sideways. */
  #wide = state(false);
  /** The host's width in rem, as last measured: the panes are laid out across it. */
  #width = state(0);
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
  /**
   * Each divider's position (by depth, outermost 0) as last rendered (a percentage), and as the
   * person set it: the width of the pane before it, in pixels.
   */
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
    const measure = (width: number) => {
      const rem = this.#rem();
      const panes = this.panes ?? [];
      const needed = panes.reduce((sum, pane) => sum + this.#min(pane), 0);
      const dividers = Math.max(0, panes.length - 1) * DIVIDER_PX;
      this.#wide.set(width >= Math.max(needed, MIN_PANE_REM) * rem + dividers);
      this.#width.set(width / rem);
    };
    // Decide before the first render when the width is already known (it usually is).
    measure(this.clientWidth);
    this.#observer = new ResizeObserver(([entry]) => {
      if (entry) measure(entry.contentRect.width);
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

  /** The root font size in pixels: the person's text size, which every width here follows. */
  #rem(): number {
    return Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  }

  /** The view's minimum width side by side, in rem. */
  #min(pane: PaneSpec): number {
    return this.views?.get(pane.view)?.minRem ?? MIN_PANE_REM;
  }

  #role(pane: PaneSpec): PaneRole {
    return this.views?.get(pane.view)?.role ?? 'reading';
  }

  /** Whether the app says the view has nothing to show now. */
  #resting(pane: PaneSpec): boolean {
    return this.resting?.has(pane.view) ?? false;
  }

  /** The narrowest the pane may be now: a strip while it rests, else its view's minimum. */
  #floor(pane: PaneSpec): number {
    return this.#resting(pane) ? STRIP_REM : this.#min(pane);
  }

  #pane(spec: PaneSpec, resting = false) {
    const descriptor = this.views.get(spec.view);
    if (!descriptor) return nothing;
    return html`<div class="efs-pane" data-view=${spec.view} data-role=${this.#role(spec)} ?data-resting=${resting}>
      <h2 class="efs-pane-title">${this.translator.t(descriptor.title)}</h2>
      <div class="efs-pane-body">${this.#element(spec.view)}</div>
    </div>`;
  }

  /**
   * start | (start | (start | end)), across `width` rem. Each divider gives the pane before it its
   * width by role (paneWidths), or the width the person dragged it to, clamped so every pane keeps
   * its floor; the rest is laid out again across what is left. A list's side of a divider is the
   * split's primary side, so it keeps its width while the window or another divider moves. Beside a
   * resting pane (first, or the only one left) the divider holds the strip and can't be moved.
   */
  #split(panes: readonly PaneSpec[], width: number, depth = 0): unknown {
    const [first, ...rest] = panes;
    if (!first) return nothing;
    if (rest.length === 0) return this.#pane(first, this.#resting(first));
    const fits = panes.map((pane) => ({
      min: this.#min(pane),
      role: this.#role(pane),
      resting: this.#resting(pane),
    }));
    const startRests = this.#resting(first);
    const endRests = rest.length === 1 && this.#resting(rest[0] as PaneSpec);
    // Each divider takes its width from the panes: they are laid out in what the dividers leave.
    const divider = DIVIDER_PX / this.#rem();
    const floorRest =
      rest.reduce((sum, pane) => sum + this.#floor(pane), 0) + (rest.length - 1) * divider;
    const moved = this.#moved.get(depth);
    const firstWidth = startRests
      ? STRIP_REM
      : endRests
        ? width - STRIP_REM
        : Math.min(
            Math.max(
              moved === undefined
                ? (paneWidths(fits, width - divider * rest.length)[0] ?? 0)
                : moved / this.#rem(),
              this.#floor(first),
            ),
            width - divider - floorRest,
          );
    const position = width > 0 ? Math.min(100, Math.max(0, (firstWidth / width) * 100)) : 50;
    this.#rendered.set(depth, position);
    const lone = rest.length === 1 ? (rest[0] as PaneSpec) : undefined;
    const primary =
      !startRests && this.#role(first) === 'list'
        ? 'start'
        : lone && !endRests && this.#role(lone) === 'list'
          ? 'end'
          : undefined;
    // Web Awesome clamps its primary panel (the start one when there is none).
    const clamp =
      primary === 'end' && lone
        ? {
            min: `${this.#floor(lone)}rem`,
            max: `calc(100% - ${this.#floor(first)}rem - ${DIVIDER_PX}px)`,
          }
        : {
            min: `${this.#floor(first)}rem`,
            max: startRests ? `${STRIP_REM}rem` : `calc(100% - ${floorRest}rem - ${DIVIDER_PX}px)`,
          };
    this.#clamps.set(depth, clamp);
    return html`<wa-split-panel
      position=${position}
      primary=${primary ?? nothing}
      class="efs-split"
      data-depth=${depth}
      ?disabled=${startRests || endRests}
      @wa-reposition=${(event: Event) => this.#onReposition(event, depth)}
    >
      <div slot="start" class="efs-split-slot">${this.#pane(first, startRests)}</div>
      <div slot="end" class="efs-split-slot">${this.#split(rest, width - firstWidth - divider, depth + 1)}</div>
    </wa-split-panel>`;
  }

  /**
   * A divider moved. If it isn't where it was last rendered, the person moved it (a pointer or
   * the keyboard): it stays there from now on. Rendering a new position fires this too, at that
   * position, which is not a move. A nested divider's event bubbles here; only its own counts.
   */
  #onReposition(event: Event, depth: number): void {
    if (event.target !== event.currentTarget) return;
    const split = event.target as HTMLElement & { position: number };
    const position = split.position;
    const rendered = this.#rendered.get(depth);
    if (rendered === undefined || Math.abs(position - rendered) < 0.5) return;
    // The pane before the divider, as wide as the person made it, from the position itself: the
    // panel's own box isn't laid out at its new width yet when this fires.
    const px = (position / 100) * split.getBoundingClientRect().width;
    this.#moved.set(depth, px);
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
    if (wide) return this.#split(panes, this.#width.get());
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
