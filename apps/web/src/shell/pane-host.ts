// Shows an app's panes. Each view the app names is a pane of its own where the panes fit side by
// side, in nested <wa-split-panel>s (keyboard-resizable dividers); where they don't, the first
// (reading) ones share one pane as tabs, squeezed down to their floors before the list or the
// detail joins them, and narrower still every pane is a tab (pane-widths.ts). Each view
// element is created the first time it is shown and then kept, moved between arrangements, so its
// state survives.
//
// Side by side, widths follow each view's role and cap (pane-widths.ts): prose views never take
// more than their cap (`maxRem`); beside a detail, a list keeps a width of its own (412 px, M3's
// list-detail) and the detail takes the rest; with none, the list does. Widths are in rem, so they
// follow the person's text size, and the panes are laid out again when the host's width changes.
// Each 4px divider takes its width from the panes, so it is counted wherever they are measured.
// Every divider moves, by pointer or keyboard, between the floors and the cap of the panes on its
// sides; a divider the person has moved keeps that width, in pixels, and the shell saves it on this
// device (settings `layout.panes`), so it is laid out the same after a reload (James, 2026-12-13).
//
// A pane of tabs shows the latest of its views chosen, else its first, or the app's `tabDefault`
// (pane-tabs.ts); the app's `reveal` brings a view into sight (its tab in front, then told so).
//
// A view the app says has nothing to show (`hiddenViews`, the app's `hidden`) isn't shown at all:
// no pane, no tab, and its element isn't created until it is first shown (James, 2026-12-10:
// panes with nothing to show are not shown). No pane is ever narrower than its view's minimum
// (`minRem`): each divider is clamped so the panes on both sides keep theirs.
//
// Never while a dialog is open in a pane (PM, 2026-11-27: a phone rotated mid-review). Moving an
// open <wa-dialog> takes its native dialog out of the top layer, and Web Awesome stops its
// rendered-watcher and Escape handling on disconnect and never restarts them: the review would
// sit hidden in a background tab, or shown but not modal, with no Escape. So the arrangement
// holds while a pane's dialog is open (the modal covers the page anyway), and changes once it
// closes: the pane that held it comes to the front, and focus stays where it was.

import { createScope, type OwnerScope } from '../platform/scope.ts';
import { state } from '../state/signals.ts';
import { EfsElement, html, nothing, repeat } from '../ui/element.ts';
import type { Translator } from '../ui/i18n.ts';
import {
  PANE_REVEAL_EVENT,
  type PaneRole,
  type PaneSpec,
  type RevealRequest,
  type TabDefault,
  type ViewDescriptor,
} from './apps.ts';
import { paneCard } from './pane-card.ts';
import { frontTab, revealFronts } from './pane-tabs.ts';
import { arrangePanes, firstWidth, groupFit, type PaneFit } from './pane-widths.ts';

/** A view's minimum width side by side when it names none. */
const MIN_PANE_REM = 18;
/** Web Awesome's divider (`--divider-width`, 4px): each one takes its width from the panes. */
const DIVIDER_PX = 4;
/**
 * How far every divider shown can move each way from where it starts, in rem; where one couldn't,
 * the panes share a pane as tabs instead (PM 2026-12-10: at 1512 px a divider dragged 190 px
 * moved 0, every pane at its floor).
 */
const MIN_TRAVEL_REM = 4;

/** A slot side by side: one view, or several shown as tabs. */
type Slot = readonly string[];

/** Widths of the pane before each divider, in pixels, by the views from that divider on. */
export type PaneWidths = Readonly<Record<string, number>>;

const slotKey = (slot: Slot) => slot.join(',');
const slotsKey = (slots: readonly Slot[]) => slots.map(slotKey).join('|');

export class EfsPaneHost extends EfsElement {
  static override properties = {
    panes: { attribute: false },
    views: { attribute: false },
    translator: { attribute: false },
    frontView: { attribute: false },
    frontKey: { attribute: false },
    hiddenViews: { attribute: false },
    tabDefault: { attribute: false },
    reveal: { attribute: false },
    savedWidths: { attribute: false },
    keepWidth: { attribute: false },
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
  /** The views with nothing to show now (the app's `hidden`): not shown at all. */
  declare hiddenViews: ReadonlySet<string> | undefined;
  /** Where the person is, and which tab shows first there (the app's `tabDefault`). */
  declare tabDefault: TabDefault | undefined;
  /** A view to bring into sight, once per `seq` (the app's `reveal`). */
  declare reveal: RevealRequest | undefined;
  /** The widths the person set before (saved on this device), laid out as their own moves. */
  declare savedWidths: PaneWidths | undefined;
  /** Told each width the person sets, to keep it (the shell saves it). */
  declare keepWidth: ((key: string, px: number) => void) | undefined;

  #scope: OwnerScope | undefined;
  #elements = new Map<string, HTMLElement>();
  /** The host's width in rem, as last measured (0 until then: every pane a tab). */
  #width = state(0);
  /**
   * The views chosen as tabs, the latest first: a tabbed slot shows the latest of its own (else
   * its first), so a choice stands when panes join or leave the group. And the view to front at
   * the next render. Plain fields, not signals: they change in `willUpdate` and `render`, which
   * run inside the signal-tracked update, where writing a signal isn't allowed.
   */
  #chosen: string[] = [];
  #toFront: string | undefined;
  /** The link whose view was last brought to the front. */
  #fronted: string | undefined;
  /** The place last said (`tabDefault`), and the views the person chose there themselves. */
  #place: string | undefined;
  #chosenHere = new Set<string>();
  /** The last reveal taken, and the view it is waiting to bring into sight (and where from). */
  #revealed: number | undefined;
  #revealing: { readonly view: string; readonly from?: string | undefined } | undefined;
  #observer: ResizeObserver | undefined;
  /** Watches what places a tab strip's header actions (#placeActions), and what it watches. */
  #actionsObserver: ResizeObserver | undefined;
  #actionsWatched = new Set<Element>();
  /** Each tab group's front tab and tabs, as last kept in view in its strip (#keepFrontInView). */
  #inView = new WeakMap<Element, string>();
  /** Watches each tab group's strip and tabs for size, and what it watches (by its group). */
  #stripObserver: ResizeObserver | undefined;
  #stripWatched = new Map<Element, HTMLElement>();
  /** The arrangement last shown, and the view whose open dialog held it. */
  #shown: readonly Slot[] | undefined;
  #held: string | undefined;
  /** The element focused before a switch, to put focus back if the move dropped it. */
  #focused: Element | null = null;
  /**
   * Each divider's position (by the key of the slots from it on) as last rendered (a percentage),
   * and as the person set it: the width of the slot before it, in pixels.
   */
  #rendered = new Map<string, number>();
  #moved = new Map<string, number>();
  /**
   * Each divider's clamp (by depth) as last rendered, set as its `--min` and `--max` after render:
   * through the CSSOM, since our CSP blocks a `style` attribute (`style-src-attr`). And its name,
   * what it sits between: Web Awesome names every divider "Resize" and takes no label.
   */
  #clamps = new Map<number, { min: string; max: string; label: string }>();
  /**
   * Side by side, how many of each pane's header actions are in its "More" menu, and the header's
   * width when the last one went there (wider again, they come back and are measured anew).
   */
  #folded = new Map<string, number>();
  #foldedAt = new Map<string, number>();
  /** Watches each side-by-side header and its actions for size (#fold). */
  #headObserver: ResizeObserver | undefined;
  #headsWatched = new Set<Element>();

  protected override createRenderRoot() {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#scope = createScope();
    const measure = (width: number) => this.#width.set(width / this.#rem());
    // Measure before the first render when the width is already known (it usually is).
    measure(this.clientWidth);
    this.#observer = new ResizeObserver(([entry]) => {
      if (entry) measure(entry.contentRect.width);
    });
    this.#observer.observe(this);
    this.#actionsObserver = new ResizeObserver(() => this.#placeActions());
    this.#headObserver = new ResizeObserver(() => this.#fold());
    this.#stripObserver = new ResizeObserver((entries) => {
      const groups = new Set<HTMLElement>();
      for (const entry of entries) {
        const group = this.#stripWatched.get(entry.target);
        if (group?.isConnected) groups.add(group);
      }
      for (const group of groups) this.#keepFront(group);
    });
    // A dialog closing may let a held switch happen (after its own focus return, queued first).
    this.addEventListener('wa-after-hide', this.#onDialogClosed);
    this.addEventListener('pointerdown', this.#onPointerDown);
  }

  /**
   * While a divider is dragged its split says so (`data-resizing`), so the page can hold still and
   * drop what it composites under the panes (the cypher look's moving backdrop, ui/cypher-look.css):
   * re-laying the panes out every frame over those layers flashed. Web Awesome's divider is in the
   * split's shadow root; the split is that root's host.
   */
  #onPointerDown = (event: PointerEvent): void => {
    const divider = event
      .composedPath()
      .find((node): node is Element => node instanceof Element && node.part.contains('divider'));
    const root = divider?.getRootNode();
    const split = root instanceof ShadowRoot ? root.host : undefined;
    if (!split) return;
    split.toggleAttribute('data-resizing', true);
    const done = () => {
      split.toggleAttribute('data-resizing', false);
      window.removeEventListener('pointerup', done, true);
      window.removeEventListener('pointercancel', done, true);
    };
    window.addEventListener('pointerup', done, true);
    window.addEventListener('pointercancel', done, true);
  };

  #onDialogClosed = (): void => {
    setTimeout(() => this.requestUpdate());
  };

  /**
   * The view holding an open dialog, or undefined: the one with focus first (several may), else
   * the first. Views render in light DOM, so a view's dialogs are its descendants.
   */
  #openDialogView(): string | undefined {
    let first: string | undefined;
    for (const [view, element] of this.#elements) {
      if (!element.isConnected || !element.querySelector('wa-dialog[open]')) continue;
      if (element.contains(document.activeElement)) return view;
      first ??= view;
    }
    return first;
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.removeEventListener('wa-after-hide', this.#onDialogClosed);
    this.removeEventListener('pointerdown', this.#onPointerDown);
    this.#observer?.disconnect();
    this.#actionsObserver?.disconnect();
    this.#headObserver?.disconnect();
    this.#headsWatched.clear();
    this.#stripObserver?.disconnect();
    this.#stripWatched.clear();
    this.#actionsWatched.clear();
    this.#scope?.dispose();
    this.#scope = undefined;
    this.#elements.clear();
  }

  /** A new link: its view comes to the front (once; the person's tab choice stands after that). */
  override willUpdate(): void {
    this.#focused = this.contains(document.activeElement) ? document.activeElement : null;
    // Another place: the person's tab choices there are no longer theirs here. (While the next
    // one loads there is no place; the same one again is the same place.)
    const place = this.tabDefault?.place;
    if (place !== undefined && place !== this.#place) {
      this.#place = place;
      this.#chosenHere.clear();
    }
    const reveal = this.reveal;
    if (reveal && reveal.seq !== this.#revealed) {
      this.#revealed = reveal.seq;
      this.#revealing = { view: reveal.view, from: reveal.from };
    }
    if (this.frontKey === this.#fronted) return;
    this.#fronted = this.frontKey;
    this.#toFront = this.frontKey === undefined ? undefined : this.frontView;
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

  #fit(view: string): PaneFit {
    const descriptor = this.views?.get(view);
    const min = descriptor?.minRem ?? MIN_PANE_REM;
    const fit = { min, role: descriptor?.role ?? 'reading' };
    if (descriptor?.quiet?.get()) return { ...fit, max: min };
    const max = descriptor?.maxRem;
    const ideal = descriptor?.idealRem;
    const withIdeal = ideal !== undefined && ideal > min && (max === undefined || ideal < max);
    if (max === undefined) return withIdeal ? { ...fit, ideal } : fit;
    return withIdeal ? { ...fit, max, ideal } : { ...fit, max };
  }

  #slotFit(slot: Slot): PaneFit {
    return groupFit(slot.map((view) => this.#fit(view)));
  }

  #role(view: string): PaneRole {
    return this.#fit(view).role;
  }

  /** The view chosen as a tab: to the front of the latest choices. */
  #choose(view: string): void {
    this.#chosen = [view, ...this.#chosen.filter((v) => v !== view)];
  }

  /**
   * A pane: its card (pane-card.ts), drawn from the view's declaration alone. Side by side the
   * header's actions that don't fit go into its "More" menu, as many as measured (#fold).
   */
  #pane(view: string, tabbed = false) {
    const descriptor = this.views.get(view);
    if (!descriptor) return nothing;
    return paneCard({
      view,
      role: this.#role(view),
      descriptor,
      element: this.#element(view),
      translator: this.translator,
      tabbed,
      folded: this.#folded.get(view) ?? 0,
    });
  }

  /** The view a slot shows: its one view, or its tab in front. */
  #front(slot: Slot): string {
    if (slot.length === 1) return slot[0] as string;
    return frontTab({
      slot,
      chosen: this.#chosen,
      prefer: this.tabDefault?.prefer,
      chosenHere: this.#chosenHere,
    });
  }

  /** A slot's name, for the divider beside it: the title of the view it shows. */
  #slotTitle(slot: Slot | undefined): string {
    const title = slot && this.views?.get(this.#front(slot))?.title;
    return title ? this.translator.t(title) : '';
  }

  /**
   * A slot: its one pane, or its panes as tabs (the latest chosen in front, else the first). The
   * tabs and their panels are keyed by view: Web Awesome keeps the front tab as an element, so a
   * tab reused for another view kept its place in front (PM 2026-12-11: at 390 px a file link's
   * Preview tab, third, became Governance when the Wiki and Governance joined before it), and a
   * panel reused for another view moved every view element after it. Keyed, a view's tab and panel
   * stay its own, and a view joining or leaving moves none of the others.
   */
  #slot(slot: Slot) {
    if (slot.length === 1) return this.#pane(slot[0] as string);
    const activeOf = () => this.#front(slot);
    return html`<wa-tab-group
      class="efs-pane-tabs"
      active=${`pane-${activeOf()}`}
      @wa-tab-show=${(event: CustomEvent<{ name: string }>) => {
        // A tab group inside a view (the Preview's own) bubbles here too: only ours counts. Showing
        // the tab already in front (as rendering it does) is no choice.
        if (event.target !== event.currentTarget) return;
        const view = event.detail.name.replace(/^pane-/, '');
        if (view === activeOf()) return;
        this.#choose(view);
        this.#chosenHere.add(view);
        this.requestUpdate();
      }}
    >
      ${repeat(
        slot,
        (view) => view,
        (view) => {
          const descriptor = this.views.get(view);
          return descriptor
            ? html`<wa-tab slot="nav" panel=${`pane-${view}`}>${this.translator.t(descriptor.title)}</wa-tab>`
            : nothing;
        },
      )}
      ${repeat(
        slot,
        (view) => view,
        (view) =>
          html`<wa-tab-panel name=${`pane-${view}`}>${this.#pane(view, true)}</wa-tab-panel>`,
      )}
    </wa-tab-group>`;
  }

  /**
   * start | (start | (start | end)), across `width` rem. Each divider gives the slot before it its
   * width (paneWidths), or the width the person dragged it to, clamped so every slot keeps its
   * floor and the slot before it its cap; the rest is laid out again across what is left. Each
   * divider takes its width from the slots: they are laid out in what the dividers leave. The main
   * pane (the one that takes what is left) is always the last, so when the window or a divider
   * moves, every slot before it keeps its width and the main pane takes the difference: the host
   * lays every split out again itself. No split has a `primary` side: Web Awesome would move its
   * divider on a resize and say so with the event a person's move makes (`wa-reposition`), and the
   * host took that for the person's choice (the stale widths of 2026-12-10). Web Awesome draws the
   * start side at `position`% less half a divider.
   */
  #split(slots: readonly Slot[], width: number, depth = 0): unknown {
    const [first, ...rest] = slots;
    if (!first) return nothing;
    if (rest.length === 0) return this.#slot(first);
    const fits = slots.map((slot) => this.#slotFit(slot));
    const firstFit = fits[0] as PaneFit;
    const divider = DIVIDER_PX / this.#rem();
    const floorRest =
      fits.slice(1).reduce((sum, f) => sum + f.min, 0) + (rest.length - 1) * divider;
    const key = slotsKey(slots);
    // A saved width is clamped like a move, so one saved on a wider window still lays out.
    const moved = this.#moved.get(key) ?? this.savedWidths?.[key];
    const start =
      moved === undefined
        ? firstWidth(fits, width, divider)
        : Math.min(
            Math.max(
              Math.min(moved / this.#rem(), firstFit.max ?? Number.POSITIVE_INFINITY),
              firstFit.min,
            ),
            width - divider - floorRest,
          );
    const position =
      width > 0 ? Math.min(100, Math.max(0, ((start + divider / 2) / width) * 100)) : 50;
    this.#rendered.set(key, position);
    // Web Awesome clamps the start panel between --min and --max, by pointer and keys.
    const room = `calc(100% - ${floorRest}rem - ${DIVIDER_PX}px)`;
    this.#clamps.set(depth, {
      min: `${firstFit.min}rem`,
      max: firstFit.max === undefined ? room : `min(${firstFit.max}rem, ${room})`,
      label: this.translator.t('shell.pane.resize', {
        before: this.#slotTitle(first),
        after: this.#slotTitle(rest[0]),
      }),
    });
    return html`<wa-split-panel
      position=${position}
      class="efs-split"
      data-depth=${depth}
      @wa-reposition=${(event: Event) => this.#onReposition(event, key)}
    >
      <div slot="start" class="efs-split-slot">${this.#slot(first)}</div>
      <div slot="end" class="efs-split-slot">${this.#split(rest, width - start - divider, depth + 1)}</div>
    </wa-split-panel>`;
  }

  /**
   * A divider moved. If it isn't where it was last rendered, the person moved it (a pointer or
   * the keyboard): it keeps that width from now on, within its floor and cap, and the splits after
   * it are laid out again across what is left. Rendering a new position fires this too, at that
   * position, which is not a move. A nested divider's event bubbles here; only its own counts.
   */
  #onReposition(event: Event, key: string): void {
    if (event.target !== event.currentTarget) return;
    const split = event.target as HTMLElement & { position: number };
    const position = split.position;
    const rendered = this.#rendered.get(key);
    if (rendered === undefined || Math.abs(position - rendered) < 0.5) return;
    // The slot before the divider, as wide as the person made it, from the position itself (less
    // half a divider, as Web Awesome draws it): the panel's own box isn't laid out at its new width
    // yet when this fires.
    const px = (position / 100) * split.getBoundingClientRect().width - DIVIDER_PX / 2;
    this.#moved.set(key, px);
    this.#rendered.set(key, position);
    this.keepWidth?.(key, Math.round(px));
    this.requestUpdate();
  }

  /**
   * Once the view's tab is in front: focus that was in a tab now hidden goes to the view's tab
   * (never lost to the page), and the view is told it is in sight, to scroll what changed into
   * view in its pane.
   */
  async #intoSight(view: string, focused: Element | null): Promise<void> {
    await this.updateComplete;
    const element = this.#elements.get(view);
    if (!element?.isConnected) return;
    const group = element.closest('wa-tab-group') as
      | (HTMLElement & {
          updateComplete?: Promise<unknown>;
        })
      | null;
    await group?.updateComplete;
    if (group && focused?.isConnected && focused.closest('wa-tab-panel:not([active])')) {
      const tab = [...group.querySelectorAll<HTMLElement>(':scope > wa-tab')].find(
        (t) => t.getAttribute('panel') === `pane-${view}`,
      );
      tab?.focus();
    }
    element.dispatchEvent(new CustomEvent(PANE_REVEAL_EVENT));
  }

  /**
   * Where panes are tabs, the front view's header actions go in the tab strip's row, at its inline
   * end, when the tabs and they fit side by side; else on a row of their own just under the tabs
   * (`data-actions` "inline" or "below" on the tab group). Inline, the strip keeps their width
   * clear at its end, so they never cover a tab name. The sizes go on the tab group as custom
   * properties for app.css: through the CSSOM, since our CSP blocks a `style` attribute.
   * Measured after each render and whenever the strip, a tab or the actions change size.
   */
  #placeActions(): void {
    const watch = new Set<Element>();
    for (const group of this.querySelectorAll<HTMLElement>('wa-tab-group.efs-pane-tabs')) {
      const actions = group.querySelector<HTMLElement>(
        ':scope > wa-tab-panel[active] > .efs-pane > .efs-pane-actions',
      );
      const tabs = [...group.querySelectorAll<HTMLElement>(':scope > wa-tab')];
      const strip = group.shadowRoot?.querySelector('[part~="nav"]');
      // One tab stop per strip, the tab in front, so Tab goes from it to the header actions and
      // the view. Web Awesome gives every new <wa-tab> tabindex 0 and resets them only when the
      // front tab changes, so a tab joining the group (Governance, when the panes regroup) was a
      // second stop between the Wiki's tab and its Plain view.
      const roving = tabs as (HTMLElement & { active?: boolean })[];
      if (roving.some((tab) => tab.active)) {
        for (const tab of roving) {
          const index = tab.active ? 0 : -1;
          if (tab.tabIndex !== index) tab.tabIndex = index;
        }
      }
      watch.add(group);
      for (const tab of tabs) watch.add(tab);
      for (const each of group.querySelectorAll('.efs-pane-actions')) watch.add(each);
      if (strip) watch.add(strip);
      if (!actions || !strip) {
        delete group.dataset.actions;
        continue;
      }
      const box = actions.getBoundingClientRect();
      const tabsWidth = tabs.reduce((sum, tab) => sum + tab.getBoundingClientRect().width, 0);
      const stripBlock = Math.ceil(strip.getBoundingClientRect().height);
      // Where the page scrolls, the actions are pulled up from the top of their pane into the
      // strip's row: by the strip and the tab panel's own top padding (Web Awesome's).
      const panel = actions
        .closest('wa-tab-panel')
        ?.shadowRoot?.querySelector('[part~="tab-panel"]');
      const padding = panel ? Number.parseFloat(getComputedStyle(panel).paddingBlockStart) || 0 : 0;
      group.dataset.actions = tabsWidth + box.width <= group.clientWidth ? 'inline' : 'below';
      group.style.setProperty('--efs-pane-actions-inline', `${Math.ceil(box.width)}px`);
      group.style.setProperty('--efs-pane-strip-block', `${stripBlock}px`);
      group.style.setProperty('--efs-pane-actions-lift', `${stripBlock + padding}px`);
    }
    const observer = this.#actionsObserver;
    if (!observer) return;
    for (const was of this.#actionsWatched) if (!watch.has(was)) observer.unobserve(was);
    for (const now of watch) if (!this.#actionsWatched.has(now)) observer.observe(now);
    this.#actionsWatched = watch;
  }

  /**
   * Keeps every side-by-side header one line: where its actions don't fit beside the title (its
   * shortest, app.css), the last of them shown goes into the "More" menu, one per render until they
   * fit; where the header is wider than when the last one went, they all come back and are
   * measured again. Measured after each render and whenever a header or its actions change size
   * (a control upgrading, a font arriving, a divider moved).
   */
  #fold(): void {
    const watch = new Set<Element>();
    let again = false;
    for (const head of this.querySelectorAll<HTMLElement>(
      'wa-card.efs-pane[data-view] > .efs-pane-head',
    )) {
      const view = (head.parentElement as HTMLElement).dataset.view as string;
      const actions = head.querySelector<HTMLElement>(':scope > .efs-pane-actions');
      watch.add(head);
      if (actions) watch.add(actions);
      const folded = this.#folded.get(view) ?? 0;
      const width = head.clientWidth;
      if (folded > 0 && width > (this.#foldedAt.get(view) ?? Number.POSITIVE_INFINITY) + 1) {
        this.#folded.delete(view);
        this.#foldedAt.delete(view);
        again = true;
        continue;
      }
      if (!actions || width === 0 || actions.scrollWidth <= actions.clientWidth + 1) continue;
      const element = this.#elements.get(view);
      const count = (element && this.views.get(view)?.headerActions?.(element)?.length) || 0;
      if (folded >= count) continue;
      this.#folded.set(view, folded + 1);
      this.#foldedAt.set(view, width);
      again = true;
    }
    const observer = this.#headObserver;
    if (observer) {
      for (const was of this.#headsWatched) if (!watch.has(was)) observer.unobserve(was);
      for (const now of watch) if (!this.#headsWatched.has(now)) observer.observe(now);
      this.#headsWatched = watch;
    }
    if (again) this.requestUpdate();
  }

  /**
   * Keeps each pane of tabs' front tab wholly inside its strip: when the front or the tabs change
   * (a link's view fronted, tabs joining before it; PM 2026-12-11: at 390 px the Preview, last of
   * five, read "P" behind the scroll button), and whenever the strip or a tab changes size (its
   * scroll buttons appearing, a font arriving, a label's width), measured by a ResizeObserver held
   * for the group's life rather than guessed by frames. Web Awesome 3.15's setActiveTab scrolls the
   * strip only when called with `scroll: false` (`&& !options.scroll`, its check reads inverted),
   * so a tab fronted by `active`, or a click, stays where it is; nor does it scroll when tabs join
   * before the front one. Instant, never smooth; a strip the person scrolled stays where they put
   * it until one of those changes.
   */
  #keepFrontInView(): void {
    for (const group of this.querySelectorAll<HTMLElement>('wa-tab-group.efs-pane-tabs')) {
      const front = (group as HTMLElement & { active?: string }).active ?? '';
      const tabs = [...group.querySelectorAll<HTMLElement>(':scope > wa-tab')];
      const key = `${front}|${tabs.map((tab) => tab.getAttribute('panel')).join(',')}`;
      if (this.#inView.get(group) === key) continue;
      this.#inView.set(group, key);
      const updated = (group as HTMLElement & { updateComplete?: Promise<unknown> }).updateComplete;
      void (updated ?? Promise.resolve()).then(() => {
        if (!group.isConnected) return;
        this.#watchStrip(group);
        this.#keepFront(group);
      });
    }
    // A group or tab gone (another arrangement, a pane hidden): no longer watched.
    for (const [watched, group] of this.#stripWatched) {
      if (group.isConnected && watched.isConnected) continue;
      this.#stripObserver?.unobserve(watched);
      this.#stripWatched.delete(watched);
    }
  }

  /** Watches a tab group's strip, its tab list and its tabs for size (#keepFrontInView). */
  #watchStrip(group: HTMLElement): void {
    const observer = this.#stripObserver;
    if (!observer) return;
    const root = group.shadowRoot;
    const parts = [
      root?.querySelector('.nav'),
      root?.querySelector('.tabs'),
      ...group.querySelectorAll(':scope > wa-tab'),
    ];
    for (const part of parts) {
      if (!part || this.#stripWatched.has(part)) continue;
      this.#stripWatched.set(part, group);
      observer.observe(part);
    }
  }

  /**
   * Scrolls a tab group's strip so its front tab is wholly inside, by whole pixels rounded away
   * from the tab: WebKit keeps an element's scroll position in whole pixels and drops the rest of
   * a fractional scroll, which left the tab a fraction of a pixel under the scroll button (replay,
   * 2026-12-11: scrollLeft 60 where the tab needed 60 and a fraction; the strip's end was 61).
   */
  #keepFront(group: HTMLElement): void {
    const front = (group as HTMLElement & { active?: string }).active;
    const nav = group.shadowRoot?.querySelector<HTMLElement>('.nav');
    const tab = [...group.querySelectorAll<HTMLElement>(':scope > wa-tab')].find(
      (t) => t.getAttribute('panel') === front,
    );
    if (!nav || !tab?.isConnected) return;
    const strip = nav.getBoundingClientRect();
    const box = tab.getBoundingClientRect();
    const by =
      box.left < strip.left
        ? Math.floor(box.left - strip.left)
        : box.right > strip.right
          ? Math.ceil(Math.min(box.right - strip.right, box.left - strip.left))
          : 0;
    if (by !== 0) nav.scrollBy({ left: by, behavior: 'instant' });
  }

  /** After a switch, focus goes back to what had it if moving the panes dropped it. */
  override updated(): void {
    for (const split of this.querySelectorAll<HTMLElement>('wa-split-panel.efs-split')) {
      const clamp = this.#clamps.get(Number(split.dataset.depth));
      if (!clamp) continue;
      split.style.setProperty('--min', clamp.min);
      split.style.setProperty('--max', clamp.max);
      // Its divider is in its shadow root, rendered once its own update is done. Lit sets the
      // divider's "Resize" again only when that term changes, so the name stays.
      void (split as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete.then(() => {
        split.shadowRoot
          ?.querySelector('[part~="divider"]')
          ?.setAttribute('aria-label', clamp.label);
      });
    }
    this.#placeActions();
    this.#fold();
    this.#keepFrontInView();
    restoreRadioStops(this);
    const focused = this.#focused;
    this.#focused = null;
    if (!focused?.isConnected || this.contains(document.activeElement)) return;
    if (document.activeElement && document.activeElement !== document.body) return;
    (focused as HTMLElement).focus?.();
  }

  /** The arrangement for the width: the views shown, side by side where they fit. */
  #arrange(width: number): Slot[] {
    const views = (this.panes ?? [])
      .map((pane) => pane.view)
      .filter((view) => this.views?.has(view) && !this.hiddenViews?.has(view));
    return arrangePanes(
      views.map((view) => this.#fit(view)),
      width,
      DIVIDER_PX / this.#rem(),
      MIN_TRAVEL_REM,
    ).map((group) => group.map((i) => views[i] as string));
  }

  override render() {
    const width = this.#width.get();
    let slots: readonly Slot[] = this.#arrange(width);
    if (slots.length === 0 || slots[0]?.length === 0) return nothing;
    const was = this.#shown;
    if (was && slotsKey(was) !== slotsKey(slots)) {
      // A change of arrangement: hold while a view's dialog is open, then front that view.
      const held = this.#openDialogView();
      if (held !== undefined && was.some((slot) => slot.includes(held))) {
        this.#held = held;
        slots = was;
      } else if (this.#held !== undefined) {
        this.#toFront = this.#held;
        this.#held = undefined;
      }
    }
    this.#shown = slots;
    // The view to front, once it is shown (a link's view may be shown a moment after its link).
    const front = this.#toFront;
    if (front !== undefined && slots.some((slot) => slot.includes(front))) {
      this.#choose(front);
      this.#toFront = undefined;
    }
    // A view to bring into sight: in front of its tabs, unless an open dialog is in another tab of
    // the same pane (hiding its panel would take the dialog off screen: it waits until that
    // closes), or the change came from the tab in front of that pane (it stays: revealFronts). A
    // view not shown now has nothing to bring into sight: the request is dropped.
    const reveal = this.#revealing;
    if (reveal !== undefined) {
      const { view, from } = reveal;
      const slot = slots.find((s) => s.includes(view));
      const dialog = this.#openDialogView();
      const held = slot && dialog !== undefined && dialog !== view && slot.includes(dialog);
      if (!held) {
        this.#revealing = undefined;
        if (slot && revealFronts({ slot, front: this.#front(slot), view, from })) {
          this.#choose(view);
          void this.#intoSight(view, this.#focused);
        }
      }
    }
    return this.#split(slots, width);
  }
}

/**
 * A radio group is one tab stop: its checked radio (else its first). A wa-radio makes itself a tab
 * stop again whenever it is connected (WA 3.15 setInitialAttributes), and its group doesn't hear
 * of a move: a view moved between arrangements had every radio of its List/Icons switch and Data
 * Views in the tab order (layout.spec.ts, Shift+Tab at 320 px). Put back as the group keeps it.
 */
function restoreRadioStops(root: ParentNode): void {
  for (const group of root.querySelectorAll<HTMLElement & { disabled?: boolean }>(
    'wa-radio-group',
  )) {
    const radios = [
      ...group.querySelectorAll<HTMLElement & { checked?: boolean; disabled?: boolean }>(
        'wa-radio',
      ),
    ].filter((radio) => radio.closest('wa-radio-group') === group);
    const enabled = radios.filter((radio) => !radio.disabled && !group.disabled);
    const stop = enabled.find((radio) => radio.checked) ?? enabled[0];
    for (const radio of radios) {
      const index = radio === stop ? 0 : -1;
      if (radio.tabIndex !== index) radio.tabIndex = index;
    }
  }
}
