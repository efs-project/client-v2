// The view control: one compact chip that says whose view this is ("View: Hal Finney, Wei Dai +1",
// or "This link's view: …"), and its editor, a dialog (docs/design/lens-editor.md). The editor
// lists the person's accounts in order, first wins; each moves by keyboard (Move up / Move down,
// focus kept on the moved row) and by pointer (drag), and can be removed; an address can be added
// (duplicates and a full view refused with a plain line); "Reset to this site's view"; and, where
// the view on screen has it, Everyone. Changes are a draft until Save: one save, one re-read.
//
// Its own element, so it can sit wherever the shell places it (today the location row's inline end).
// Only `import type` from the SDK: startup code.

import type { Efs } from '@efs/sdk';
import type { AccountNames } from '../platform/account-names.ts';
import { type ReadonlySignal, state } from '../state/signals.ts';
import { EfsElement, html, nothing, repeat } from '../ui/element.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import { appIcon } from '../ui/icons.ts';
import type { AppLensView } from './apps.ts';
import {
  ADDRESS_INPUT,
  accountName,
  addTo,
  controlNames,
  lensCap,
  moveTo,
  removeFrom,
  sameList,
  type ViewSource,
} from './lens-state.ts';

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
  /** The connected account's principal, lowercase; undefined while none is connected. */
  readonly you: ReadonlySignal<string | undefined>;
  /** The one name lookup for the network in view (platform/account-names.ts). */
  readonly names: ReadonlySignal<AccountNames>;
  /** What the app's view on screen says: a link's Lens, an Everyone switch. */
  readonly app: ReadonlySignal<AppLensView | undefined>;
  /** On a shared IPFS path gateway: the view lasts for the tab only, as every setting there. */
  tabOnly(): boolean;
  /** Saves the person's own list (`undefined`: back to this site's view). */
  save(list: readonly string[] | undefined): Promise<'SAVED' | 'FAILED'>;
  /** Goes to `link` (the same place without the link's Lens). */
  openLink(link: string): void;
}

interface Draft {
  readonly list: readonly string[];
  /** Reset was pressed and nothing changed since: saving removes the person's own list. */
  readonly reset: boolean;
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

  protected override createRenderRoot() {
    return this;
  }

  #dialog(): (HTMLElement & { open: boolean }) | null {
    return this.querySelector('wa-dialog.efs-lens-dialog');
  }

  /** Opens the editor on the view as it is now. */
  open(): void {
    this.#draft.set({ list: [...(this.model.list.get() ?? [])], reset: false });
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

  #name(principal: string): string {
    return accountName(this.model.efs.get(), principal, this.model.names.get());
  }

  /** The most the person's list may hold, and the view's own size it comes from. */
  #limits(): { readonly cap: number; readonly max: number } | undefined {
    const efs = this.model.efs.get();
    if (!efs) return undefined;
    const max = efs.deployment.limits.maxLensPrincipals;
    return { cap: lensCap(max), max };
  }

  #setList(list: readonly string[], said = ''): void {
    this.#draft.set({ list, reset: false });
    this.#said.set(said);
  }

  /** Moves a row, keeping focus on the control that moved it (or its sibling at an end). */
  async #move(from: number, to: number, focus: MoveFocus): Promise<void> {
    const draft = this.#draft.get();
    if (!draft || to < 0 || to >= draft.list.length || from === to) return;
    const t = this.translator.t.bind(this.translator);
    const list = moveTo(draft.list, from, to);
    this.#setList(list, t('lens.editor.moved', { name: this.#name(focus.principal), n: to + 1 }));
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
    this.#setList(list, t('lens.editor.removed', { name: this.#name(principal) }));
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
    this.#setList(check.list, t('lens.editor.added', { name: this.#name(principal) }));
  }

  #reset(): void {
    const site = this.model.site.get();
    if (!site) return;
    const t = this.translator.t.bind(this.translator);
    this.#draft.set({ list: [...site], reset: true });
    this.#problem.set(undefined);
    this.#said.set(t('lens.editor.resetDone'));
  }

  async #save(): Promise<void> {
    const draft = this.#draft.get();
    if (!draft) return;
    this.#saving.set(true);
    this.#failed.set(false);
    const result = await this.model.save(draft.reset ? undefined : draft.list);
    this.#saving.set(false);
    if (result === 'SAVED') this.#close();
    else this.#failed.set(true);
  }

  /** Whether Save would change anything. */
  #changed(draft: Draft): boolean {
    const mine = this.model.source.get() === 'yours';
    if (draft.reset) return mine;
    return !sameList(draft.list, this.model.list.get() ?? []);
  }

  /** Whether Reset would change the draft: it isn't this site's view already. */
  #canReset(draft: Draft): boolean {
    const site = this.model.site.get();
    if (!site || draft.reset) return false;
    return this.model.source.get() === 'yours' || !sameList(draft.list, site);
  }

  /** The control's words: whose view, by name, as compact as the location row allows. */
  #label(t: Translator['t']): string {
    const app = this.model.app.get();
    const link = app?.link;
    const list = link ? link.principals : this.model.list.get();
    if (!list) return t('lens.control.loading');
    const you = link ? undefined : this.model.you.get();
    const parts = controlNames(list, you);
    const named = [
      ...(parts.you ? [t('lens.control.you')] : []),
      ...parts.named.map((p) => this.#name(p)),
    ];
    const listed =
      named.length === 0
        ? t('lens.control.ownersOnly')
        : new Intl.ListFormat(this.translator.locale, { type: 'unit', style: 'short' }).format(
            named,
          );
    const names =
      parts.more > 0 ? t('lens.control.more', { names: listed, more: parts.more }) : listed;
    return t(link ? 'lens.control.link' : 'lens.control.view', { names });
  }

  #row(principal: string, index: number, count: number, t: Translator['t']) {
    const name = this.#name(principal);
    const you = this.model.you.get() === principal;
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
      <span class="efs-lens-name" translate="no" title=${name}>${name}</span>
      ${you ? html`<span class="efs-quiet efs-lens-is-you">${t('lens.editor.isYou')}</span>` : nothing}
      <span class="wa-cluster wa-gap-3xs efs-lens-row-actions">
        <wa-button
          size="s"
          appearance="plain"
          class="efs-lens-up"
          ?disabled=${index === 0}
          @click=${() => void this.#move(index, index - 1, { principal, control: 'up' })}
          >${appIcon('arrow-up', t('lens.editor.up', { name }))}</wa-button
        >
        <wa-button
          size="s"
          appearance="plain"
          class="efs-lens-down"
          ?disabled=${index === count - 1}
          @click=${() => void this.#move(index, index + 1, { principal, control: 'down' })}
          >${appIcon('arrow-down', t('lens.editor.down', { name }))}</wa-button
        >
        <wa-button
          size="s"
          appearance="plain"
          variant="danger"
          class="efs-lens-remove"
          @click=${() => void this.#remove(index)}
          >${appIcon('xmark', t('lens.editor.remove', { name }))}</wa-button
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
    const problem = this.#problem.get();
    const source = draft.reset ? 'site' : this.model.source.get();
    return html`<div class="wa-stack wa-gap-m">
      ${
        app?.link
          ? html`<wa-callout variant="neutral" size="small" class="efs-lens-link">
              <span slot="icon">${appIcon('circle-info')}</span>
              <div class="wa-stack wa-gap-xs">
                <p>
                  ${t('lens.editor.link', {
                    names: new Intl.ListFormat(this.translator.locale, {
                      type: 'unit',
                      style: 'short',
                    }).format(app.link.principals.map((p) => this.#name(p))),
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
      <p class="efs-lens-rule"><strong>${t('lens.editor.rule')}</strong> ${t('lens.editor.intro')}</p>
      <p class="efs-quiet efs-lens-source">${t(SOURCE_LINE[source])}${
        this.model.tabOnly() ? html` ${t('lens.editor.tabOnly')}` : nothing
      }</p>
      ${
        you !== undefined
          ? html`<p class="efs-lens-you">
              ${t('lens.editor.youFirst', { name: this.#name(you) })}
            </p>`
          : html`<p class="efs-quiet efs-lens-you">${t('lens.editor.connectNote')}</p>`
      }
      ${
        draft.list.length === 0
          ? html`<p class="efs-quiet efs-lens-empty">${t('lens.editor.empty')}</p>`
          : html`<ol class="efs-lens-list" aria-label=${t('lens.editor.listLabel')}>
              ${repeat(
                draft.list,
                (p) => p,
                (p, i) => this.#row(p, i, draft.list.length, t),
              )}
            </ol>`
      }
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
    return html`<wa-button
        size="s"
        appearance=${linked ? 'outlined' : 'plain'}
        variant=${linked ? 'brand' : 'neutral'}
        pill
        class="efs-lens-button"
        data-source=${linked ? 'link' : this.model.source.get()}
        @click=${() => this.open()}
      >
        ${appIcon('eye')}
        <span class="efs-lens-text" translate="no">${label}</span>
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
