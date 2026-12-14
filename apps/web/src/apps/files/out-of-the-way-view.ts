// Hidden and system items as drawn (out-of-the-way.ts is the model): the view menu's two switches,
// the count line a listing shows when it leaves rows out, and the badge on a revealed row.

import type { FolderViewChange } from '../../platform/settings/model.ts';
import { html, live, nothing } from '../../ui/element.ts';
import type { MessageId } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import {
  type LeftOut,
  leftLine,
  type OutOfTheWay,
  type ShowOutOfTheWay,
} from './out-of-the-way.ts';

type T = (id: MessageId, args?: Readonly<Record<string, string | number>>) => string;

export const REASON_BADGE: Readonly<Record<OutOfTheWay, MessageId>> = {
  hidden: 'files.outOfTheWay.badge.hidden',
  system: 'files.outOfTheWay.badge.system',
};

const SWITCH: Readonly<Record<OutOfTheWay, MessageId>> = {
  hidden: 'files.outOfTheWay.hiddenItems',
  system: 'files.outOfTheWay.systemItems',
};

const LEFT: Readonly<Record<OutOfTheWay, MessageId>> = {
  hidden: 'files.outOfTheWay.leftHidden',
  system: 'files.outOfTheWay.leftSystem',
};

const SHOW: Readonly<Record<OutOfTheWay, MessageId>> = {
  hidden: 'files.outOfTheWay.showHidden',
  system: 'files.outOfTheWay.showSystem',
};

/** The stored switch for a reason. */
export const changeFor = (reason: OutOfTheWay, on: boolean): FolderViewChange =>
  reason === 'hidden' ? { showHidden: on } : { showSystem: on };

/**
 * The view menu: "Hidden items" and "System items", each a checkbox item (off by default). The
 * trigger says when either is on, as the filter's does.
 */
export function outOfTheWayMenu(
  t: T,
  show: ShowOutOfTheWay,
  set: (change: FolderViewChange) => void,
) {
  const on = show.hidden || show.system;
  return html`<wa-dropdown
    class="efs-out-of-the-way-menu"
    @wa-select=${(event: CustomEvent<{ item: HTMLElement & { checked?: boolean } }>) => {
      const reason = event.detail.item.dataset.reason as OutOfTheWay | undefined;
      if (reason !== 'hidden' && reason !== 'system') return;
      set(changeFor(reason, !show[reason]));
    }}
  >
    <wa-button
      slot="trigger"
      size="s"
      appearance=${on ? 'filled-outlined' : 'outlined'}
      with-caret
      class="efs-out-of-the-way-button"
      ?data-on=${on}
      ><span slot="start">${appIcon('eye')}</span>${t('files.outOfTheWay.menu')}</wa-button
    >
    <h3 class="efs-menu-heading">${t('files.outOfTheWay.heading')}</h3>
    ${(['hidden', 'system'] as const).map(
      (reason) =>
        html`<wa-dropdown-item
          type="checkbox"
          data-reason=${reason}
          class="efs-out-of-the-way-option"
          .checked=${live(show[reason])}
          >${t(SWITCH[reason])}</wa-dropdown-item
        >`,
    )}
  </wa-dropdown>`;
}

/**
 * The count line: "2 hidden items · Show", one part per reason left out; nothing when none were.
 * `reveal` turns that reason on (the stored switch, or a picker's own).
 */
export function leftOutLine(t: T, left: LeftOut, reveal: (reason: OutOfTheWay) => void) {
  const parts = leftLine(left);
  if (parts.length === 0) return nothing;
  return html`<p class="efs-quiet efs-out-of-the-way-line wa-cluster wa-gap-xs" role="status">
    ${parts.map(
      ({ reason, count }, i) =>
        html`${i > 0 ? html`<span aria-hidden="true">·</span>` : nothing}<span
            class="efs-out-of-the-way-count"
            data-reason=${reason}
            >${t(LEFT[reason], { count })}</span
          ><wa-button
            size="s"
            appearance="plain"
            class="efs-out-of-the-way-show"
            data-reason=${reason}
            @click=${() => reveal(reason)}
            >${t('files.outOfTheWay.show')}<span class="wa-visually-hidden">
                ${t(SHOW[reason])}</span
              ></wa-button
          >`,
    )}
  </p>`;
}

/**
 * A revealed row's reason: a small badge, read as part of the row's name (", system"). The row
 * itself is dimmed by its `data-out-of-the-way` (its icon only: text keeps its contrast).
 */
export function reasonBadge(t: T, reason: OutOfTheWay | undefined, kind?: string) {
  if (!reason) return nothing;
  return html`<span class="wa-visually-hidden">, ${kind ? html`${kind}, ` : nothing}</span
    ><wa-badge variant="neutral" appearance="outlined" class="efs-out-of-the-way-badge"
      >${t(REASON_BADGE[reason])}</wa-badge
    >`;
}

/** The Selected item pane's read-only state: what it is and why it is out of the way. */
export function reasonState(t: T, reason: OutOfTheWay | undefined) {
  if (!reason) return nothing;
  return html`<p class="efs-quiet efs-out-of-the-way-state wa-cluster wa-gap-xs" data-reason=${reason}>
    <wa-badge variant="neutral" appearance="outlined" class="efs-out-of-the-way-badge"
      >${t(REASON_BADGE[reason])}</wa-badge
    >
    <span>${t(reason === 'hidden' ? 'files.outOfTheWay.state.hidden' : 'files.outOfTheWay.state.system')}</span>
  </p>`;
}
