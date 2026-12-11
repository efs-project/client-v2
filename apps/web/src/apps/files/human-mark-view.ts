// The verified-human mark as a page shows it (human-mark.ts says when): a tiny icon beside a name,
// "Verified human" as its text for assistive technology, and which chain said so in its title.

import { html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { type HumanMarks, type HumanSource, isAccount } from './human-mark.ts';

/** What the render helper needs: the marks, where they are read, the scope, the words. */
export interface MarkContext {
  readonly marks: HumanMarks;
  readonly source: HumanSource;
  readonly scope: AbortSignal;
  readonly t: Translator['t'];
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
  return html`<span class="efs-human-mark" data-mark=${mark ?? nothing}
    >${
      mark === 'verified'
        ? html`<span
            class="efs-human-mark-icon"
            title=${ctx.t('files.human.title', { network: ctx.source.network })}
            >${appIcon('user-check')}<span class="wa-visually-hidden"
              >${ctx.t('files.human.name')}</span
            ></span
          >`
        : nothing
    }</span
  >`;
}
