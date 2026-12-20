// The view control: one compact chip that says whose view this is, names first, as many as fit,
// then "+N" ("Hal Finney, Wei Dai +1"; a link's own Lens outlined in the brand colour), and its
// editor, a dialog (docs/design/lens-editor.md). The editor says the read order in words (you while
// connected, the place's owner, this list, then everyone where a view reads everyone's), lists the
// person's accounts in order, first wins; each moves by keyboard (Move up / Move down, focus kept on
// the moved row) and by pointer (drag), and can be removed; an address can be added (duplicates and
// a full view refused with a plain line, the cap read from the SDK's reader limit); "Reset to this
// site's view"; and, where the view on screen has it, Everyone. Changes are a draft until Save: one
// save, one re-read. An emptied list (everyone) can't be saved yet: the SDK can't read it.
//
// Its own element, so it can sit wherever the shell places it (the path bar's inline end, through
// AppHost.viewControl). Only `import type` from the SDK: startup code.

import type { Efs } from '@efs/sdk';
import type { AccountNames } from '../platform/account-names.ts';
import { type ReadonlySignal, state } from '../state/signals.ts';
import { EfsElement, html, nothing, repeat } from '../ui/element.ts';
import { help } from '../ui/help.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import { appIcon } from '../ui/icons.ts';
import { person } from '../ui/person-element.ts';
import { tRich } from '../ui/rich.ts';
import { labelParts, labelText } from '../ui/visible-text.ts';
import type { AppLensView } from './apps.ts';
import type { EditorResult, LensBase } from './lens-edits.ts';
import {
  ADDRESS_INPUT,
  addTo,
  chipNames,
  lensCap,
  moveTo,
  namesThatFit,
  removeFrom,
  sameList,
  shownIndexes,
  shownNumber,
  type ViewSource,
} from './lens-state.ts';
import { authorLabel, authorWho } from './principal-display.ts';
import { shortAccount } from './wallet-state.ts';

/** What the control reads and does: built by the shell (shell.ts), nothing ambient. */
export interface LensControlModel {
  /** The session's SDK instance (names, principal ids, the view's size), when there is one. */
  readonly efs: ReadonlySignal<Efs | undefined>;
  /** The person's view in order (principal ids): their own list, else this site's. */
  readonly list: ReadonlySignal<readonly string[] | undefined>;
  /** Where that list comes from (never 'link': the app says that, below). */
  readonly source: ReadonlySignal<Exclude<ViewSource, 'link'>>;
  /** This site's view, for Reset (principal ids), when known. */
  readonly site: ReadonlySignal<readonly string[] | undefined>;
  /**
   * The person's own list is longer than a view holds (`count` of `cap`; the reader's `max`), so
   * this site's view is read until it's shortened (session/reader.ts openReader). `list` is still
   * their list, for the editor to shorten.
   */
  readonly tooLong: ReadonlySignal<
    { readonly count: number; readonly cap: number; readonly max: number } | undefined
  >;
  /** The connected account's principal, lowercase; undefined while none is connected. */
  readonly you: ReadonlySignal<string | undefined>;
  /** The one name lookup for the network in view (platform/account-names.ts). */
  readonly names: ReadonlySignal<AccountNames>;
  /** What the app's view on screen says: a link's Lens, an Everyone switch. */
  readonly app: ReadonlySignal<AppLensView | undefined>;
  /** On a shared IPFS path gateway: the view lasts for the tab only, as every setting there. */
  tabOnly(): boolean;
  /**
   * The view as stored (the person's own list, else this site's), for the editor to start from:
   * never a link's Lens, nor "you" first (shell/lens-edits.ts).
   */
  base(): LensBase | undefined;
  /**
   * Saves the person's own list (`undefined`: back to this site's view) over `base`, the view the
   * editor started from: STALE, unwritten, once the stored view is no longer that.
   */
  save(base: LensBase, list: readonly string[] | undefined): Promise<EditorResult>;
  /** Goes to `link` (the same place without the link's Lens). */
  openLink(link: string): void;
}

interface Draft {
  readonly list: readonly string[];
  /** Reset was pressed and nothing changed since: saving removes the person's own list. */
  readonly reset: boolean;
  /** The view this draft was made from: Save writes only while the stored view is still it. */
  readonly base: LensBase | undefined;
  /**
   * The view as stored when a Save was refused for it (Issue 228): shown beside the draft until
   * the person starts again from it or keeps their draft over it. Save waits meanwhile.
   */
  readonly stale?: LensBase;
}

/** Which control of a row to focus once it has moved. */
type MoveFocus = { readonly principal: string; readonly control: 'up' | 'down' | 'drag' };

export class EfsLensControl extends EfsElement {
  static override properties = {
    model: { attribute: false },
    translator: { attribute: false },
  };
  declare model: LensControlModel;
  declare translator: Translator;

  #draft = state<Draft | undefined>(undefined);
  /** The add field's plain line (why an address wasn't added). */
  #problem = state<{ id: MessageId; values?: Record<string, string | number> } | undefined>(
    undefined,
  );
  /** What the last change did, said politely (moved, added, removed). */
  #said = state('');
  #saving = state(false);
  #failed = state(false);
  /** The row being dragged (its index in the draft). */
  #dragFrom: number | undefined;
  /** How many of the chip's names fit beside the path (namesThatFit); all until measured. */
  #fit = state<number>(Number.POSITIVE_INFINITY);
  #resize: ResizeObserver | undefined;
  #measureCanvas: HTMLCanvasElement | undefined;

  protected override createRenderRoot() {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    // The row the chip shares (the path bar, or the shell's location row): its width decides how
    // many names fit. Never the chip's own box, which its names size.
    const row = this.closest('.efs-pathbar') ?? this.parentElement;
    if (row && typeof ResizeObserver !== 'undefined') {
      this.#resize = new ResizeObserver(() => this.#measure());
      this.#resize.observe(row);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#resize?.disconnect();
    this.#resize = undefined;
  }

  protected override updated(): void {
    this.#measure();
  }

  /**
   * Names first, as many as fit: the chip may take the end of its row up to its cap (app.css
   * `.efs-pathbar-end`: min(24rem, the bar's `--efs-lens-share`), 40% or, narrow, 60% on its own
   * line); what its eye and padding take is the chip's width less
   * its words'. Each name is measured in the chip's own font. The room is also the words' own
   * width cap (`--efs-lens-room`), so a first name too long for it ends in an ellipsis.
   */
  #measure(): void {
    const button = this.querySelector<HTMLElement>('wa-button.efs-lens-button');
    const words = this.querySelector<HTMLElement>('.efs-lens-text');
    const row = this.closest('.efs-pathbar') ?? this.parentElement;
    const names = this.#chipLabels();
    if (!button || !words || !row || names.length === 0) return;
    const style = getComputedStyle(words);
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    // What isn't words: the button's padding (its width less its label's) and what the label holds
    // before them (the eye), from the label's inline start. Never the button's width less the
    // words', which is wrong once the slot's cap squeezes the button.
    const box = button.getBoundingClientRect();
    const said = words.getBoundingClientRect();
    const label = button.shadowRoot?.querySelector('[part~="label"]')?.getBoundingClientRect();
    const rtl = style.direction === 'rtl';
    const chrome = label
      ? Math.max(0, box.width - label.width) +
        Math.max(0, rtl ? label.right - said.right : said.left - label.left)
      : Math.max(0, box.width - said.width);
    const share =
      Number.parseFloat(getComputedStyle(row).getPropertyValue('--efs-lens-share')) || 0.4;
    const room = Math.max(
      0,
      Math.min(24 * rem, row.getBoundingClientRect().width * share) - chrome,
    );
    words.style.setProperty('--efs-lens-room', `${Math.floor(room)}px`);
    this.#measureCanvas ??= document.createElement('canvas');
    const ctx = this.#measureCanvas.getContext('2d');
    if (!ctx) return;
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const t = this.translator.t.bind(this.translator);
    const width = (text: string) => ctx.measureText(text).width;
    const fit = namesThatFit({
      count: names.length,
      room,
      name: (i) => width(names[i] ?? ''),
      gap: width(', '),
      more: (n) => width(` ${t('lens.control.more', { more: n })}`),
    });
    // Measured after a render (updated()), so a new fit asks for one more: a signal set here
    // isn't seen by the render that just finished, and nothing else would render again.
    if (fit !== this.#fit.get()) {
      this.#fit.set(fit);
      this.requestUpdate();
    }
  }

  #dialog(): (HTMLElement & { open: boolean }) | null {
    return this.querySelector('wa-dialog.efs-lens-dialog');
  }

  /** Opens the editor on the view as it is now. */
  open(): void {
    const base = this.model.base();
    this.#draft.set({ list: [...(base?.ids ?? this.model.list.get() ?? [])], reset: false, base });
    this.#problem.set(undefined);
    this.#said.set('');
    this.#failed.set(false);
    const dialog = this.#dialog();
    if (dialog) dialog.open = true;
  }

  #close(): void {
    const dialog = this.#dialog();
    if (dialog) dialog.open = false;
  }

  /** An account in the editor: the one name lookup's name and its short address (principal-display.ts). */
  #name(principal: string): string {
    return authorLabel(this.model.efs.get(), principal, undefined, this.model.names.get());
  }

  /** An account on the chip: the one lookup's name alone, else the short address, else an id. */
  #short(principal: string): string {
    const d = this.model.efs.get()?.lens.displayOf(principal as never);
    if (d?.kind !== 'address') return this.#name(principal);
    return this.model.names.get().of(d.address).name ?? shortAccount(d.address);
  }

  /** The reader's limit (the SDK's: 64 unless the deployment names fewer), and the cap from it. */
  #limits(): { readonly cap: number; readonly max: number } | undefined {
    const efs = this.model.efs.get();
    if (!efs) return undefined;
    const max = efs.deployment.limits.maxLensPrincipals;
    return { cap: lensCap(max), max };
  }

  /** A new draft list (a move, a remove, an add): what the add field said was about the old one. */
  #setList(list: readonly string[], said = ''): void {
    const draft = this.#draft.get();
    this.#draft.set({ ...(draft ?? { base: undefined }), list, reset: false });
    this.#problem.set(undefined);
    this.#said.set(said);
  }

  /** Moves a row, keeping focus on the control that moved it (or its sibling at an end). */
  async #move(from: number, to: number, focus: MoveFocus): Promise<void> {
    const draft = this.#draft.get();
    if (!draft || to < 0 || to >= draft.list.length || from === to) return;
    const t = this.translator.t.bind(this.translator);
    const list = moveTo(draft.list, from, to);
    const you = this.model.you.get();
    const at = shownIndexes(list, you).findIndex((i) => list[i] === focus.principal);
    this.#setList(
      list,
      t('lens.editor.moved', {
        name: labelText(this.#name(focus.principal)),
        n: shownNumber(at, you !== undefined),
      }),
    );
    await this.updateComplete;
    const row = [...this.querySelectorAll<HTMLElement>('.efs-lens-row')].find(
      (r) => r.dataset.principal === focus.principal,
    );
    if (!row || focus.control === 'drag') return;
    const up = row.querySelector<HTMLElement & { disabled?: boolean }>('wa-button.efs-lens-up');
    const down = row.querySelector<HTMLElement & { disabled?: boolean }>('wa-button.efs-lens-down');
    const first = focus.control === 'up' ? up : down;
    const other = focus.control === 'up' ? down : up;
    const target = first && !first.disabled ? first : other;
    await (target as { updateComplete?: Promise<unknown> } | null)?.updateComplete;
    target?.focus();
  }

  async #remove(index: number): Promise<void> {
    const draft = this.#draft.get();
    const principal = draft?.list[index];
    if (!draft || principal === undefined) return;
    const t = this.translator.t.bind(this.translator);
    const list = removeFrom(draft.list, principal);
    this.#setList(list, t('lens.editor.removed', { name: labelText(this.#name(principal)) }));
    await this.updateComplete;
    // Focus stays in the list: the row now at this place, else the one before, else the add field.
    const rows = this.querySelectorAll<HTMLElement>('.efs-lens-row wa-button.efs-lens-remove');
    const next = rows[Math.min(index, rows.length - 1)];
    if (next) next.focus();
    else this.querySelector<HTMLElement>('wa-input.efs-lens-add-input')?.focus();
  }

  #add(form: HTMLFormElement): void {
    const draft = this.#draft.get();
    const efs = this.model.efs.get();
    const input = form.querySelector<HTMLElement & { value: string }>(
      'wa-input.efs-lens-add-input',
    );
    const text = (input?.value ?? '').trim();
    if (!draft || !efs) return;
    if (!ADDRESS_INPUT.test(text)) {
      this.#problem.set({ id: 'lens.editor.add.invalid' });
      return;
    }
    const principal = efs.lens.principalOf(text as `0x${string}`).toLowerCase();
    const limits = this.#limits();
    const check = addTo(draft.list, principal, limits?.cap ?? draft.list.length + 1);
    if (check.status === 'DUPLICATE') {
      this.#problem.set({ id: 'lens.editor.add.duplicate' });
      return;
    }
    if (check.status === 'FULL') {
      this.#problem.set({
        id: 'lens.editor.add.full',
        values: { cap: check.cap, max: limits?.max ?? check.cap },
      });
      return;
    }
    this.#problem.set(undefined);
    if (input) input.value = '';
    const t = this.translator.t.bind(this.translator);
    this.#setList(check.list, t('lens.editor.added', { name: labelText(this.#name(principal)) }));
  }

  #reset(): void {
    const site = this.model.site.get();
    if (!site) return;
    const t = this.translator.t.bind(this.translator);
    const draft = this.#draft.get();
    this.#draft.set({ ...(draft ?? { base: undefined }), list: [...site], reset: true });
    this.#problem.set(undefined);
    this.#said.set(t('lens.editor.resetDone'));
  }

  async #save(): Promise<void> {
    const draft = this.#draft.get();
    if (!draft?.base || draft.stale) return;
    this.#saving.set(true);
    this.#failed.set(false);
    const base = draft.base;
    const result = await this.model.save(base, draft.reset ? undefined : draft.list);
    this.#saving.set(false);
    const now = this.#draft.get();
    if (result.status === 'SAVED') {
      // An edit made while this Save was stored (the rows stay live during it) is not dropped:
      // the editor stays open on it, over the view as now stored, so Save is on for what is left.
      const stored = now && now !== draft && now.base === base ? this.model.base() : undefined;
      if (now && stored) this.#draft.set({ ...now, base: stored });
      else this.#close();
      return;
    }
    // Said on the draft the editor holds now while it is still on the base that was refused,
    // whatever its list became meanwhile (the rows stay live during the save); a draft opened
    // again since has a base of its own (open()), so it is left alone.
    if (now?.base !== base) return;
    if (result.status === 'STALE') {
      // Nothing written: the draft stays, beside the view as it is now. Save waits for a choice,
      // so focus goes to the first of them (Save is disabled under it).
      this.#draft.set({ ...now, stale: result.current });
      await this.updateComplete;
      this.querySelector<HTMLElement>('.efs-lens-stale wa-button')?.focus();
    } else this.#failed.set(true);
  }

  /** Starts the draft again from the view as it is now (after a refused Save). */
  #reload(): void {
    const draft = this.#draft.get();
    if (!draft?.stale) return;
    const now = draft.stale;
    this.#draft.set({ list: [...now.ids], reset: false, base: now });
    this.#problem.set(undefined);
    this.#said.set('');
  }

  /** Keeps the draft over the view as it is now: the person's choice, so the next Save may write. */
  #keep(): void {
    const draft = this.#draft.get();
    if (!draft?.stale) return;
    const { stale, ...rest } = draft;
    this.#draft.set({ ...rest, base: stale });
  }

  /** Whether Save would change anything (an emptied list can't be saved: everyone, unreadable). */
  #changed(draft: Draft): boolean {
    if (!draft.base || draft.stale) return false;
    if (!draft.reset && draft.list.length === 0) return false;
    // Longer than a view holds: every place read would be refused, so it waits until shortened.
    const limits = this.#limits();
    if (!draft.reset && limits && draft.list.length > limits.cap) return false;
    if (draft.reset) return draft.base.own;
    return !sameList(draft.list, draft.base.ids);
  }

  /** Whether Reset would change the draft: it isn't this site's view already. */
  #canReset(draft: Draft): boolean {
    const site = this.model.site.get();
    if (!site || draft.reset || draft.stale) return false;
    return draft.base?.own === true || !sameList(draft.list, site);
  }

  /** A refused Save: the view as it is now, beside the kept draft, and the two ways on. */
  #stale(now: LensBase, t: Translator['t']) {
    return html`<wa-callout variant="warning" size="s" class="efs-lens-stale">
      <span slot="icon">${appIcon('triangle-exclamation')}</span>
      <div class="wa-stack wa-gap-xs">
        <p role="alert">${t('lens.editor.stale')}</p>
        <p>${t(now.own ? 'lens.editor.staleNow' : 'lens.editor.staleNowSite')}</p>
        ${
          now.ids.length > 0
            ? html`<ol class="efs-lens-stale-now">
                ${now.ids.map((p) => html`<li translate="no">${labelText(this.#name(p))}</li>`)}
              </ol>`
            : nothing
        }
        <div class="wa-cluster wa-gap-xs">
          <wa-button size="s" class="efs-lens-stale-reload" @click=${() => this.#reload()}
            >${t('lens.editor.staleReload')}</wa-button
          >
          <wa-button
            size="s"
            appearance="outlined"
            class="efs-lens-stale-keep"
            @click=${() => this.#keep()}
            >${t('lens.editor.staleKeep')}</wa-button
          >
        </div>
      </div>
    </wa-callout>`;
  }

  /**
   * The chip's accounts, by name, in read order (chipNames): the link's Lens, else the person's
   * view, which connected starts with "You" (`you`: "you", for the screen reader's list).
   */
  #chipLabels(
    you: 'lens.control.you' | 'lens.control.youInList' = 'lens.control.you',
  ): readonly string[] {
    const link = this.model.app.get()?.link;
    // Too long to read: the chip says so instead of names it isn't reading (#label).
    if (!link && this.model.tooLong.get()) return [];
    const list = link ? link.principals : this.model.list.get();
    if (!list) return [];
    const chip = chipNames(list, link ? undefined : this.model.you.get());
    const names = chip.names.map((p) => labelText(this.#short(p)));
    return chip.you ? [this.translator.t(you), ...names] : names;
  }

  /**
   * The chip's words: names first, as many as fit, then "+N" (shown); then, for a screen reader,
   * whose view it is with every name (hidden, after the shown words). A link's own Lens says so.
   */
  #label(t: Translator['t']): {
    readonly shown: string;
    readonly more: number;
    readonly all: string;
  } {
    const link = this.model.app.get()?.link;
    const list = link ? link.principals : this.model.list.get();
    if (!list) return { shown: t('lens.control.loading'), more: 0, all: '' };
    const over = link ? undefined : this.model.tooLong.get();
    if (over) {
      return {
        shown: t('lens.control.tooLong', { count: over.count, cap: over.cap }),
        more: 0,
        all: t('lens.control.tooLongAll'),
      };
    }
    const names = this.#chipLabels();
    const heard = this.#chipLabels('lens.control.youInList');
    const whose = link ? 'lens.control.link' : 'lens.control.view';
    if (names.length === 0) {
      const shown = t('lens.control.ownersOnly');
      return { shown, more: 0, all: t(whose, { names: shown }) };
    }
    const fit = Math.min(names.length, Math.max(1, this.#fit.get()));
    const all = new Intl.ListFormat(this.translator.locale, {
      type: 'unit',
      style: 'short',
    }).format(heard);
    return {
      shown: names.slice(0, fit).join(', '),
      more: names.length - fit,
      all: t(whose, { names: all }),
    };
  }

  /**
   * The rows read before the saved list, numbered as the order above says (James, 2026-12-13): the
   * connected account, fixed, as a person (copy its address), and each place's owner, fixed and
   * not a person (it varies by place). Neither moves, nor can be removed.
   */
  #fixed(you: string | undefined, saved: readonly string[], t: Translator['t']) {
    const also = you !== undefined && saved.includes(you);
    return html`${
      you !== undefined
        ? html`<li class="efs-lens-fixed efs-lens-you-row" data-principal=${you}>
            <span class="efs-lens-name"
              >${person({
                ...authorWho(this.model.efs.get(), you, undefined, this.model.names.get()),
                translator: this.translator,
              })}</span
            >
            <strong class="efs-lens-you-mark">${t('lens.control.you')}</strong>
            ${help(
              t,
              'efs-help-lens-you',
              t('lens.editor.youAbout'),
              html`<p class="efs-lens-fixed-hint">
                ${t('lens.editor.youFirst')}${also ? html` ${t('lens.editor.youAlsoSaved')}` : nothing}
              </p>`,
            )}
          </li>`
        : nothing
    }<li class="efs-lens-fixed efs-lens-owner-row">
        <span class="efs-lens-fixed-icon" aria-hidden="true">${appIcon('folder')}</span>
        <span class="efs-lens-fixed-what">${t('lens.editor.ownerRow')}</span>
        ${help(
          t,
          'efs-help-lens-owner',
          t('lens.editor.ownerRow'),
          html`<p class="efs-lens-fixed-hint">${t('lens.editor.ownerHint')}</p>`,
        )}
      </li>`;
  }

  #row(principal: string, index: number, at: number, shown: readonly number[], t: Translator['t']) {
    const name = this.#name(principal);
    const above = shown[at - 1];
    const below = shown[at + 1];
    return html`<li
      class="efs-lens-row"
      data-principal=${principal}
      draggable="true"
      @dragstart=${(event: DragEvent) => {
        this.#dragFrom = index;
        event.dataTransfer?.setData('text/plain', principal);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
      }}
      @dragover=${(event: DragEvent) => {
        if (this.#dragFrom === undefined) return;
        event.preventDefault();
        if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
      }}
      @drop=${(event: DragEvent) => {
        event.preventDefault();
        const from = this.#dragFrom;
        this.#dragFrom = undefined;
        const moving = from === undefined ? undefined : this.#draft.get()?.list[from];
        if (from !== undefined && moving !== undefined)
          void this.#move(from, index, { principal: moving, control: 'drag' });
      }}
      @dragend=${() => {
        this.#dragFrom = undefined;
      }}
    >
      <span class="efs-lens-grip" aria-hidden="true">${appIcon('grip-vertical')}</span>
      <span class="efs-lens-name"
        >${person({
          ...authorWho(this.model.efs.get(), principal, undefined, this.model.names.get()),
          translator: this.translator,
        })}</span
      >
      <span class="wa-cluster wa-gap-3xs efs-lens-row-actions">
        <wa-button
          size="s"
          appearance="plain"
          class="efs-lens-up"
          ?disabled=${above === undefined}
          @click=${() =>
            above !== undefined && void this.#move(index, above, { principal, control: 'up' })}
          >${appIcon('arrow-up', t('lens.editor.up', { name: labelText(name) }))}</wa-button
        >
        <wa-button
          size="s"
          appearance="plain"
          class="efs-lens-down"
          ?disabled=${below === undefined}
          @click=${() =>
            below !== undefined && void this.#move(index, below, { principal, control: 'down' })}
          >${appIcon('arrow-down', t('lens.editor.down', { name: labelText(name) }))}</wa-button
        >
        <wa-button
          size="s"
          appearance="plain"
          variant="danger"
          class="efs-lens-remove"
          @click=${() => void this.#remove(index)}
          >${appIcon('xmark', t('lens.editor.remove', { name: labelText(name) }))}</wa-button
        >
      </span>
    </li>`;
  }

  #body(t: Translator['t']) {
    const draft = this.#draft.get();
    if (!draft) return nothing;
    const app = this.model.app.get();
    const efs = this.model.efs.get();
    const you = this.model.you.get();
    const limits = this.#limits();
    const full = limits !== undefined && draft.list.length >= limits.cap;
    const over = limits !== undefined && !draft.reset && draft.list.length > limits.cap;
    const problem = this.#problem.get();
    const source = draft.reset ? 'site' : this.model.source.get();
    const shown = shownIndexes(draft.list, you);
    const sourceLine =
      source === 'yours' && this.model.tooLong.get()
        ? 'lens.editor.source.tooLong'
        : SOURCE_LINE[source];
    return html`<div class="wa-stack wa-gap-m">
      ${
        app?.link
          ? html`<wa-callout variant="neutral" size="small" class="efs-lens-link">
              <span slot="icon">${appIcon('circle-info')}</span>
              <div class="wa-stack wa-gap-xs">
                <p>
                  ${tRich(t, 'lens.editor.link', {
                    names: new Intl.ListFormat(this.translator.locale, {
                      type: 'unit',
                      style: 'short',
                    })
                      .formatToParts(app.link.principals.map((p) => this.#name(p)))
                      .flatMap((x) => (x.type === 'element' ? labelParts(x.value) : [x.value])),
                  })}
                </p>
                ${
                  app.link.mine !== undefined
                    ? html`<div>
                        <wa-button
                          size="s"
                          class="efs-lens-use-mine"
                          @click=${() => {
                            const mine = app.link?.mine;
                            this.#close();
                            if (mine !== undefined) this.model.openLink(mine);
                          }}
                          >${t('lens.editor.useMine')}</wa-button
                        >
                      </div>`
                    : nothing
                }
              </div>
            </wa-callout>`
          : nothing
      }
      <!-- The list below is the UI; how it is read is behind the rule's help (James, 2026-12-14). -->
      <div class="efs-with-help efs-review-line">
        <p class="efs-lens-rule"><strong>${t('lens.editor.rule')}</strong></p>
        ${help(
          t,
          'efs-help-lens-order',
          t('lens.editor.orderAbout'),
          html`<p>${t('lens.editor.intro')}</p>
            <div class="wa-stack wa-gap-3xs efs-lens-order">
              <p id="efs-lens-order-title">${t('lens.editor.order.title')}</p>
              <ol aria-labelledby="efs-lens-order-title">
                <li class="efs-lens-you">
                  ${
                    you !== undefined
                      ? tRich(t, 'lens.editor.order.you', { name: labelParts(this.#name(you)) })
                      : t('lens.editor.order.youOff')
                  }
                </li>
                <li>${t('lens.editor.order.owner')}</li>
                <li>${t(draft.list.length === 0 ? 'lens.editor.order.listEmpty' : 'lens.editor.order.list')}</li>
                <li>${t('lens.editor.order.everyone')}</li>
              </ol>
            </div>`,
        )}
      </div>
      ${draft.stale ? this.#stale(draft.stale, t) : nothing}
      <p class="efs-quiet efs-lens-source">${t(sourceLine)}${
        this.model.tabOnly() ? html` ${t('lens.editor.tabOnly')}` : nothing
      }</p>
      <ol class="efs-lens-list" aria-label=${t('lens.editor.listLabel')}>
        ${this.#fixed(you, draft.list, t)}
        ${repeat(
          shown,
          (i) => draft.list[i],
          (i, at) => this.#row(draft.list[i] as string, i, at, shown, t),
        )}
      </ol>
      ${draft.list.length === 0 ? html`<p class="efs-lens-empty">${t('lens.editor.empty')}</p>` : nothing}
      <p class="wa-visually-hidden" role="status">${this.#said.get()}</p>
      <form
        class="wa-stack wa-gap-xs efs-lens-add"
        @submit=${(event: SubmitEvent) => {
          event.preventDefault();
          this.#add(event.currentTarget as HTMLFormElement);
        }}
      >
        <div class="efs-lens-add-row">
          <wa-input
            class="efs-lens-add-input"
            name="address"
            size="s"
            autocomplete="off"
            spellcheck="false"
            label=${t('lens.editor.add.label')}
            hint=${t('lens.editor.add.hint')}
            ?disabled=${!efs}
            @input=${() => this.#problem.set(undefined)}
          ></wa-input>
          <wa-button type="submit" size="s" class="efs-lens-add-button" ?disabled=${!efs}
            ><span slot="start">${appIcon('plus')}</span>${t('lens.editor.add.button')}</wa-button
          >
        </div>
        ${
          problem
            ? html`<p class="efs-field-error efs-lens-problem" role="alert">${t(problem.id, problem.values)}</p>`
            : over && limits
              ? html`<p class="efs-field-error efs-lens-too-long">
                  ${t('lens.editor.tooLong', {
                    count: draft.list.length,
                    cap: limits.cap,
                    max: limits.max,
                    over: draft.list.length - limits.cap,
                  })}
                </p>`
              : full && limits
                ? html`<p class="efs-quiet efs-lens-full">
                  ${t('lens.editor.add.full', { cap: limits.cap, max: limits.max })}
                </p>`
                : nothing
        }
      </form>
      ${
        app?.everyone
          ? html`<div class="wa-stack wa-gap-3xs">
              <wa-switch
                class="efs-lens-everyone"
                size="s"
                hint=${t('lens.editor.everyoneHint')}
                ?checked=${app.everyone.on}
                @change=${(event: Event) =>
                  app.everyone?.set((event.target as HTMLInputElement).checked)}
                >${t('lens.editor.everyone')}</wa-switch
              >
            </div>`
          : nothing
      }
      ${this.#failed.get() ? html`<p class="efs-field-error" role="alert">${t('lens.editor.saveFailed')}</p>` : nothing}
    </div>`;
  }

  override render() {
    const t = this.translator.t.bind(this.translator);
    const draft = this.#draft.get();
    const label = this.#label(t);
    const linked = this.model.app.get()?.link !== undefined;
    const over = !linked && this.model.tooLong.get() !== undefined;
    return html`<wa-button
        size="s"
        appearance=${linked || over ? 'outlined' : 'plain'}
        variant=${linked ? 'brand' : over ? 'warning' : 'neutral'}
        pill
        class="efs-lens-button"
        data-source=${linked ? 'link' : this.model.source.get()}
        @click=${() => this.open()}
      >
        ${appIcon('eye')}
        <span class="efs-lens-text" translate="no"
          ><span class="efs-lens-names">${label.shown}</span>${
            label.more > 0
              ? html`<span class="efs-lens-more"> ${t('lens.control.more', { more: label.more })}</span>`
              : nothing
          }</span
        ><span class="wa-visually-hidden">${label.all ? html`, ${label.all}` : nothing}</span>
      </wa-button>
      <wa-dialog class="efs-lens-dialog" label=${t('lens.editor.title')}>
        ${this.#body(t)}
        ${
          draft
            ? html`<div slot="footer" class="wa-cluster wa-gap-xs efs-lens-footer">
                <wa-button
                  size="s"
                  appearance="plain"
                  class="efs-lens-reset"
                  ?disabled=${!this.#canReset(draft)}
                  @click=${() => this.#reset()}
                  >${t('lens.editor.reset')}</wa-button
                >
                <wa-button size="s" appearance="outlined" class="efs-lens-cancel" @click=${() => this.#close()}
                  >${t('lens.editor.cancel')}</wa-button
                >
                <wa-button
                  size="s"
                  variant="brand"
                  class="efs-lens-save"
                  ?loading=${this.#saving.get()}
                  ?disabled=${!this.#changed(draft)}
                  @click=${() => void this.#save()}
                  >${t('lens.editor.save')}</wa-button
                >
              </div>`
            : nothing
        }
      </wa-dialog>`;
  }
}

const SOURCE_LINE: Readonly<Record<Exclude<ViewSource, 'link'>, MessageId>> = {
  yours: 'lens.editor.source.yours',
  site: 'lens.editor.source.site',
  deployment: 'lens.editor.source.deployment',
};
