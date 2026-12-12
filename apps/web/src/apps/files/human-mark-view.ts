// The verified-human mark as a page shows it (human-mark.ts says when): a tiny icon beside a name,
// "Verified human" as its text for assistive technology, and which chain said so in Web Awesome's
// tooltip (on hover and focus; it was a title attribute).

import { html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { type HumanMarks, type HumanSource, isAccount } from './human-mark.ts';

/** Ids for the tooltips' anchors, unique in the page (a tooltip finds its anchor by id). */
let tooltips = 0;
function tooltipId(): string {
  tooltips += 1;
  return `efs-human-${tooltips}`;
}

/** What the render helper needs: the marks, where they are read, the scope, the words. */
export interface MarkContext {
  readonly marks: HumanMarks;
  readonly source: HumanSource;
  readonly scope: AbortSignal;
  readonly t: Translator['t'];
}

/**
 * The small visible mark a comment's author gets (thread.ts, James's rules review): the icon and
 * the word "Verified", only for a verified human, nothing otherwise (no source, not an address,
 * not verified or not checked yet). It sits after the name, so the line only grows at its end
 * when the answer arrives. Which chain said so is in its title, as for the icon-only mark.
 */
export function humanBadge(ctx: MarkContext | undefined, account: string | undefined) {
  if (!ctx || !isAccount(account)) return nothing;
  if (ctx.marks.of(ctx.source, account, ctx.scope).get() !== 'verified') return nothing;
  const id = tooltipId();
  return html`<wa-badge class="efs-human-badge" variant="success" appearance="outlined" id=${id}
      >${appIcon('user-check')} ${ctx.t('files.human.verified')}</wa-badge
    ><wa-tooltip for=${id}>${ctx.t('files.human.title', { network: ctx.source.network })}</wa-tooltip>`;
}

/**
 * The mark beside a name: nothing at all without a source (no VERIFIED_HUMANS poll, so a local
 * chain never has one) or for something that isn't an address. Otherwise a slot of the icon's
 * size, kept whether or not it fills, so the line never moves when the answer arrives; it holds
 * the icon only for "verified".
 */
export function humanMark(ctx: MarkContext | undefined, account: string | undefined) {
  if (!ctx || !isAccount(account)) return nothing;
  const mark = ctx.marks.of(ctx.source, account, ctx.scope).get();
  const id = mark === 'verified' ? tooltipId() : undefined;
  return html`<span class="efs-human-mark" data-mark=${mark ?? nothing}
    >${
      id
        ? html`<span class="efs-human-mark-icon" id=${id}
              >${appIcon('user-check')}<span class="wa-visually-hidden"
                >${ctx.t('files.human.name')}</span
              ></span
            ><wa-tooltip for=${id}>${ctx.t('files.human.title', { network: ctx.source.network })}</wa-tooltip>`
        : nothing
    }</span
  >`;
}
