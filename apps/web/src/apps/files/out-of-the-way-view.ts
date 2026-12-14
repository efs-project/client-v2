// Hidden and system items as drawn (out-of-the-way.ts is the model): the view menu's two switches,
// the count line a listing shows when it leaves rows out, the badges on a revealed row, the
// Selected item's read-only state and the "already here" note before a create or replace.

import type { FolderViewChange } from '../../platform/settings/model.ts';
import { html, live, nothing } from '../../ui/element.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { tRich } from '../../ui/rich.ts';
import { labelParts } from '../../ui/visible-text.ts';
import {
  type Flags,
  leftWords,
  OUT_OF_THE_WAY,
  type OutOfTheWay,
  type ShowOutOfTheWay,
} from './out-of-the-way.ts';

type T = Translator['t'];

export const REASON_BADGE: Readonly<Record<OutOfTheWay, MessageId>> = {
  hidden: 'files.outOfTheWay.badge.hidden',
  system: 'files.outOfTheWay.badge.system',
};

const SWITCH: Readonly<Record<OutOfTheWay, MessageId>> = {
  hidden: 'files.outOfTheWay.hiddenItems',
  system: 'files.outOfTheWay.systemItems',
};

/** The stored switches that turn these reasons on. */
export const changeFor = (reasons: readonly OutOfTheWay[], on = true): FolderViewChange => ({
  ...(reasons.includes('hidden') ? { showHidden: on } : {}),
  ...(reasons.includes('system') ? { showSystem: on } : {}),
});

/**
 * The menu's switch for one reason: flips that reason's stored switch, the same one the count
 * line's Show turns on (changeFor), so the two never disagree.
 */
export const toggleFor = (show: ShowOutOfTheWay, reason: OutOfTheWay): FolderViewChange =>
  changeFor([reason], !show[reason]);

/** Said wherever the local demo's fixture flags show: they were never read from the chain. */
const simulatedNote = (t: T, simulated: boolean | undefined) =>
  simulated
    ? html`<span class="efs-quiet efs-out-of-the-way-simulated">${t('files.outOfTheWay.simulated')}</span>`
    : nothing;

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
      set(toggleFor(show, reason));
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
    ${OUT_OF_THE_WAY.map(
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
 * The count line: "3 hidden or system items not shown · Show" ("3 not shown so far" while there
 * is more to read). Show turns on every switch the rows left out need (the stored switches, or a
 * picker's own). Nothing when no row was left out.
 */
export function leftOutLine(
  t: T,
  out: { readonly left: number; readonly needs: readonly OutOfTheWay[] },
  more: boolean,
  simulated: boolean | undefined,
  reveal: (reasons: readonly OutOfTheWay[]) => void,
) {
  const words = leftWords(out.left, out.needs, more);
  if (!words) return nothing;
  // Text flow, not a flex row: the count wraps by words, and the dot (not read out) stays with
  // Show by a no-break space, so the separator survives any wrap.
  return html`<p class="efs-quiet efs-out-of-the-way-line" role="status">
    <span class="efs-out-of-the-way-count">${t(words.id, { count: words.count })}</span>
    <span class="efs-out-of-the-way-sep" aria-hidden="true">·</span>&nbsp;<wa-button
      size="s"
      appearance="plain"
      class="efs-out-of-the-way-show"
      @click=${() => reveal(out.needs)}
      >${t('files.outOfTheWay.show')}<span class="wa-visually-hidden">
        ${t(words.what)}</span
      ></wa-button
    >
    ${simulatedNote(t, simulated)}
  </p>`;
}

/** One notice per listing when some flags could not be read: those rows are shown. */
export function incompleteNotice(t: T, incomplete: boolean) {
  return incomplete
    ? html`<p class="efs-quiet efs-out-of-the-way-incomplete" role="status">
        ${t('files.outOfTheWay.incomplete')}
      </p>`
    : nothing;
}

/**
 * A revealed row's reasons: a small badge each, read as part of the row's name ("themes, Folder,
 * system"). The row itself is dimmed by its `data-out-of-the-way` (its icon only: text keeps its
 * contrast).
 */
export function reasonBadges(t: T, reasons: readonly OutOfTheWay[], kind?: string) {
  if (reasons.length === 0) return nothing;
  return html`<span class="wa-visually-hidden">${kind ? `, ${kind}` : ''}</span>${reasons.map(
    (reason) =>
      html`<span class="wa-visually-hidden">, </span><wa-badge
          variant="neutral"
          appearance="outlined"
          class="efs-out-of-the-way-badge"
          data-reason=${reason}
          >${t(REASON_BADGE[reason])}</wa-badge
        >`,
  )}`;
}

/** A row's `data-out-of-the-way`: its reasons, space-separated (none: no attribute). */
export const reasonsAttr = (reasons: readonly OutOfTheWay[]) =>
  reasons.length > 0 ? reasons.join(' ') : nothing;

/**
 * The Selected item pane's read-only state, for each flag that is on (with who decided) or could
 * not be read. No control: Yes / No / Follow Lens comes with the write, later.
 */
export function reasonState(
  t: T,
  flags: Flags,
  simulated: boolean | undefined,
  who: (author: string) => string,
) {
  const lines = OUT_OF_THE_WAY.flatMap((reason) => {
    const flag = flags[reason];
    if (flag.state === 'off') return [];
    if (flag.state === 'unknown') {
      return [
        html`<p class="efs-quiet efs-out-of-the-way-state" data-reason=${reason}>
          ${t(reason === 'hidden' ? 'files.outOfTheWay.state.hiddenUnknown' : 'files.outOfTheWay.state.systemUnknown')}
        </p>`,
      ];
    }
    return [
      html`<p class="efs-out-of-the-way-state wa-cluster wa-gap-xs" data-reason=${reason}>
        <wa-badge variant="neutral" appearance="outlined" class="efs-out-of-the-way-badge"
          >${t(REASON_BADGE[reason])}</wa-badge
        >
        <span
          >${
            flag.by
              ? tRich(
                  t,
                  reason === 'hidden'
                    ? 'files.outOfTheWay.state.hiddenBy'
                    : 'files.outOfTheWay.state.systemBy',
                  { author: labelParts(who(flag.by)) },
                )
              : t(
                  reason === 'hidden'
                    ? 'files.outOfTheWay.state.hidden'
                    : 'files.outOfTheWay.state.system',
                )
          }</span
        >
        ${simulatedNote(t, simulated)}
      </p>`,
    ];
  });
  return lines.length > 0
    ? html`<div class="wa-stack wa-gap-2xs efs-out-of-the-way-states">${lines}</div>`
    : nothing;
}

/**
 * Before a create or replace: an item already at this name is out of the way ("A system item
 * called themes is already here"), with Reveal. Nothing when the name is free or ordinary.
 */
export function alreadyHereNote(
  t: T,
  name: string,
  reasons: readonly OutOfTheWay[],
  reveal: ((reasons: readonly OutOfTheWay[]) => void) | undefined,
) {
  if (reasons.length === 0) return nothing;
  const id =
    reasons.length > 1
      ? 'files.outOfTheWay.alreadyBoth'
      : reasons[0] === 'hidden'
        ? 'files.outOfTheWay.alreadyHidden'
        : 'files.outOfTheWay.alreadySystem';
  return html`<wa-callout variant="warning" size="small" class="efs-out-of-the-way-already">
    <span slot="icon">${appIcon('triangle-exclamation')}</span>
    <p>${tRich(t, id, { name: labelParts(name) })}</p>
    ${
      reveal
        ? html`<wa-button
            size="s"
            class="efs-out-of-the-way-reveal"
            @click=${() => reveal(reasons)}
            >${t('files.outOfTheWay.reveal')}</wa-button
          >`
        : nothing
    }
  </wa-callout>`;
}
