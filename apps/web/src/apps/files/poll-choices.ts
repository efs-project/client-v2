// A poll's choices as the Selected item pane draws them (poll.ts), from its tally (poll-tally.ts):
// each choice a large row: its label across the row's full width (a link when it stands for a file
// or page the person can open), "Leading" and "Your vote" as words; its tally (one mark per vote,
// or a bar past MARKS_UP_TO); then the number and the percent in words, with the one action at the
// end of that line (PM 2026-12-12). Then the total line and, on a tie or with no votes,
// the one line saying which choice applies and why. A pure template: the panel hands it the
// action cell, and the tally harness (tests/e2e/poll-tally-harness) draws it alone.

import { html, nothing, ref } from '../../ui/element.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { labelParts, visible } from '../../ui/visible-text.ts';
import type { Tally, TallyChoice } from './poll-tally.ts';

export interface ChoicesView {
  readonly tally: Tally;
  /** The line under the choices (totalLine): how many voted. */
  readonly total?: { readonly id: MessageId; readonly values: { readonly count: number } };
  /** A tie's or no votes' line (tieLine): which choice applies, and why. */
  readonly decided?: { readonly id: MessageId; readonly values: { readonly label: string } };
  /** A choice's file, as a link: its address and what a plain click does. */
  readonly linkOf?: (
    target: string,
  ) => { readonly href: string; readonly open: () => void } | undefined;
  /** The action for a choice that isn't the person's vote (Vote, Change to this); none: nothing. */
  readonly action?: (choice: TallyChoice) => unknown;
}

const label = (text: string, t: Translator['t']) =>
  html`<span translate="no" dir="auto">${visible(labelParts(text), t)}</span>`;

function choiceLabel(c: TallyChoice, view: ChoicesView, t: Translator['t']) {
  const link = c.target !== undefined ? view.linkOf?.(c.target) : undefined;
  if (!link) return html`<span class="efs-poll-label">${label(c.label, t)}</span>`;
  return html`<a
    class="efs-poll-label"
    href=${link.href}
    @click=${(event: MouseEvent) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      link.open();
    }}
    >${label(c.label, t)}</a
  >`;
}

/** One mark per vote; the person's own is the last of their choice's, ringed. New ones grow in. */
function marks(c: TallyChoice) {
  return Array.from(
    { length: c.count },
    (_, i) =>
      html`<span
        class="efs-tally-mark"
        ?data-mine=${c.yours && i === c.count - 1}
        ?data-new=${c.grewFrom !== undefined && i >= c.grewFrom}
      ></span>`,
  );
}

/** A bar as wide as the choice's share of all votes (its percent), ringed when it holds yours. */
function bar(c: TallyChoice) {
  const share = `${c.percent}%`;
  return html`<span class="efs-tally-bar"
    ><span
      class="efs-tally-fill"
      ?data-mine=${c.yours}
      ${ref((el) => (el as HTMLElement | undefined)?.style.setProperty('--efs-share', share))}
    ></span
  ></span>`;
}

export function choicesView(view: ChoicesView, t: Translator['t']) {
  const { tally } = view;
  return html`<ol class="efs-poll-choices" data-look=${tally.look}>
      ${tally.choices.map(
        (c) => html`<li
          class="efs-poll-choice"
          data-index=${c.index}
          ?data-winner=${c.leading}
          ?data-yours=${c.yours}
        >
          <div class="efs-poll-choice-head">
            ${choiceLabel(c, view, t)}
            ${c.leading ? html`<span class="efs-poll-leading">${t('files.poll.leading')}</span>` : nothing}
            ${
              c.yours
                ? html`<span class="efs-poll-yours">${appIcon('circle-check')} ${t('files.poll.yours')}</span>`
                : nothing
            }
          </div>
          <div class="efs-poll-tally" aria-hidden="true">
            ${tally.look === 'bars' ? bar(c) : marks(c)}
          </div>
          <span class="efs-poll-count"
            >${t('files.poll.votesShare', { count: c.count, percent: c.percent })}</span
          >
          ${
            c.yours || !view.action
              ? nothing
              : html`<div class="efs-poll-choice-act efs-trusted">${view.action(c)}</div>`
          }
        </li>`,
      )}
    </ol>
    ${view.total ? html`<p class="efs-quiet efs-poll-total">${t(view.total.id, view.total.values)}</p>` : nothing}
    ${
      view.decided
        ? html`<p class="efs-poll-decided">${t(view.decided.id, view.decided.values)}</p>`
        : nothing
    }`;
}
