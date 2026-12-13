// One pane, drawn the same for every view of every app: a Web Awesome card (`wa-card`) with one
// header, then the view. The pane host (pane-host.ts) arranges the cards; this draws one from its
// view's declaration (ViewDescriptor, shell/apps.ts) and nothing else, so a new pane needs no CSS
// and no change to the host (James 2026-12-12: "make this reusable and hopefully a web awesome
// component … the header of each card should be same height and easy for us to add new ones").
//
// The header (side by side): the title at the start (the view's icon and title, or its `heading`,
// the Selected item's kind) and the view's header actions at the end, each a Web Awesome control
// at the header's one size. It is one line, always the same height (app.css, `.efs-pane-head`):
// the title shortens with an ellipsis, and actions that don't fit go, from the last, into the
// header's "More" menu (a `wa-dropdown`); the host measures and says how many (`folded`).
//
// As a tab the tab names the pane: the card has no header (plain appearance, the tab group is the
// surface); its title is for screen readers only, and its actions come just before the view, where
// the host places them in the tab strip's row (pane-host.ts #placeActions).

import { html, nothing } from '../ui/element.ts';
import type { Translator } from '../ui/i18n.ts';
import { appIcon } from '../ui/icons.ts';
import type { AppIcon } from '../ui/wa/icon-ids.ts';
import { tooltip } from '../ui/wa/tooltip.ts';
import type { PaneAction, PaneRole, ViewDescriptor } from './apps.ts';

/** What a pane's header says: shown (icon, text) and its name for assistive tech. */
export interface PaneTitle {
  readonly icon?: AppIcon | undefined;
  readonly text: string;
  readonly name: string;
}

/** The pane's title, from its declaration: its heading where it has one, else icon and title. */
export function paneTitle(descriptor: ViewDescriptor, translator: Translator): PaneTitle {
  const heading = descriptor.heading?.get();
  const text = heading?.text ?? translator.t(descriptor.title);
  return {
    icon: heading ? heading.icon : descriptor.icon,
    text,
    name: descriptor.label?.get() ?? text,
  };
}

/** A control's id in the document: unique per pane and action. */
const controlId = (view: string, action: PaneAction) => `efs-pane-${view}-${action.id}`;

/** An action beside the title (or in the tab strip's row). */
function inline(view: string, action: PaneAction) {
  if (action.kind === 'switch')
    return html`<wa-switch
      class=${`efs-${action.id}`}
      size="small"
      .checked=${action.checked}
      ?disabled=${action.disabled === true}
      @change=${async (event: Event) => {
        const box = event.target as HTMLInputElement;
        if (!(await action.onChange(box.checked))) box.checked = !box.checked;
      }}
      >${action.label}</wa-switch
    >`;
  const id = controlId(view, action);
  return html`<wa-button
      id=${id}
      class=${`efs-${action.id}`}
      size="small"
      appearance="plain"
      ?disabled=${action.disabled === true}
      @click=${() => action.onActivate()}
      >${appIcon(action.icon, action.label)}</wa-button
    >${tooltip(id, action.label, 'bottom')}`;
}

/** An action in the header's "More" menu. */
function item(action: PaneAction) {
  return action.kind === 'switch'
    ? html`<wa-dropdown-item
        class=${`efs-${action.id}`}
        type="checkbox"
        value=${action.id}
        ?checked=${action.checked}
        ?disabled=${action.disabled === true}
        >${action.label}</wa-dropdown-item
      >`
    : html`<wa-dropdown-item
        class=${`efs-${action.id}`}
        value=${action.id}
        ?disabled=${action.disabled === true}
        ><wa-icon slot="icon" name=${action.icon}></wa-icon>${action.label}</wa-dropdown-item
      >`;
}

/** The header's "More" menu: the actions that don't fit beside the title. */
function more(menu: readonly PaneAction[], translator: Translator) {
  if (menu.length === 0) return nothing;
  return html`<wa-dropdown
    class="efs-pane-more"
    placement="bottom-end"
    @wa-select=${(
      event: CustomEvent<{ item: HTMLElement & { value: string; checked: boolean } }>,
    ) => {
      const chosen = event.detail.item;
      const action = menu.find((a) => a.id === chosen.value);
      if (action?.kind === 'switch') void action.onChange(chosen.checked);
      else action?.onActivate();
    }}
  >
    <wa-button slot="trigger" size="small" appearance="plain"
      >${appIcon('ellipsis', translator.t('shell.pane.more'))}</wa-button
    >
    ${menu.map(item)}
  </wa-dropdown>`;
}

export interface PaneCardInput {
  readonly view: string;
  readonly role: PaneRole;
  readonly descriptor: ViewDescriptor;
  /** The view's element (created once by the host and kept). */
  readonly element: HTMLElement | undefined;
  readonly translator: Translator;
  /** Shown as a tab: no header (the tab names it), actions just before the view. */
  readonly tabbed: boolean;
  /** How many of the actions, from the last, go into the "More" menu (side by side only). */
  readonly folded: number;
}

/** One pane: its card, header and body. */
export function paneCard(input: PaneCardInput) {
  const { view, descriptor, element, translator, tabbed } = input;
  const title = paneTitle(descriptor, translator);
  const actions = (element && descriptor.headerActions?.(element)) || [];
  const folded = tabbed ? 0 : Math.min(Math.max(input.folded, 0), actions.length);
  const shown = actions.slice(0, actions.length - folded);
  const menu = actions.slice(actions.length - folded);
  const said = title.name !== title.text;
  const heading = html`<h2 class=${tabbed ? 'efs-pane-title wa-visually-hidden' : 'efs-pane-title'}>
    ${
      said
        ? html`<span class="efs-pane-title-text" aria-hidden="true"
              >${title.icon ? appIcon(title.icon) : nothing}<span>${title.text}</span></span
            ><span class="wa-visually-hidden">${title.name}</span>`
        : html`<span class="efs-pane-title-text"
            >${title.icon ? appIcon(title.icon) : nothing}<span>${title.text}</span></span
          >`
    }
  </h2>`;
  const group =
    actions.length === 0
      ? nothing
      : html`<div class="wa-cluster wa-gap-xs efs-pane-actions" role="group" aria-label=${title.name}>
          ${shown.map((action) => inline(view, action))}${more(menu, translator)}
        </div>`;
  return html`<wa-card
    class="efs-pane"
    appearance=${tabbed ? 'plain' : 'outlined'}
    ?with-header=${!tabbed}
    data-view=${view}
    data-role=${input.role}
  >
    ${
      tabbed
        ? html`${heading}${group}`
        : html`<div slot="header" class="efs-pane-head">${heading}${group}</div>`
    }
    <div class="efs-pane-body">${element}</div>
  </wa-card>`;
}
