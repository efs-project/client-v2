// A poll's row in the Data pane (the poll type's row(), data-types.ts; Governance lists them as
// cards): the question as its title, the file name quiet under it; what it sets and the votes so
// far; "Leading: …"; who can vote ("Verified humans", or "Test" on a test gate) and "You voted: …".
// One press selects it (the Selected item pane shows its panel, poll.ts).
//
// - Drawn at once from the row; the question and who can vote come with the poll's file (opened
//   with the place's other polls, poll-counts.ts), the counts after. Every line has its height
//   from the first frame, so nothing moves when the counts arrive.
// - Reads only through the place's shared read (PollCounts): never a read of its own.

import type { Efs, Lens } from '@efs/sdk';
import type { FileRef } from '@efs/sdk/files';
import type { AppHost } from '../../shell/apps.ts';
import type { ReadonlySignal } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { tRich } from '../../ui/rich.ts';
import { freeParts, labelParts, visible } from '../../ui/visible-text.ts';
import type { AppIcon } from '../../ui/wa/icon-ids.ts';
import { namedChoice } from './poll-choices.ts';
import { type PollCounts, type RowAsk, type RowRead, rowKey } from './poll-counts.ts';
import { markContent, markFace } from './poll-mark.ts';
import { gateCopy, voterFor } from './poll-model.ts';
import { type PollDecides, pollWords, setsNothingYet } from './polls.ts';

let rows = 0;

/** The icon of what a poll sets (none: a plain poll's). */
export const SETS_ICON: Readonly<Record<PollDecides, AppIcon>> = {
  theme: 'palette',
  'front-page': 'house',
  featured: 'arrow-up',
};

/** "Who can vote", in a word or two, by the SDK's label (gateCopy says it in full). */
const WHO: Readonly<Record<string, MessageId>> = {
  VERIFIED_HUMANS: 'files.poll.row.who.verified',
  TEST: 'files.poll.row.who.test',
  CUSTOM: 'files.poll.row.who.custom',
  UNKNOWN: 'files.poll.row.who.unknown',
};

/** The votes slot: the count, or why there is none (reserved from the first frame). */
function votesLine(read: RowRead, t: Translator['t']): unknown {
  switch (read.phase) {
    case 'reading':
    case 'opened':
      return t('files.poll.row.reading');
    case 'uncounted':
      return t('files.poll.row.uncounted');
    case 'counted':
      return read.result.status === 'PRESENT'
        ? t('files.poll.row.votes', { count: Number(read.result.total) })
        : t('files.poll.row.uncounted');
    case 'failed':
      return read.view.phase === 'invalid'
        ? t('files.poll.row.invalid')
        : read.view.phase === 'other-chain'
          ? tRich(t, 'files.poll.row.otherChain', { network: labelParts(read.view.network) })
          : t('files.poll.row.unavailable');
  }
}

export class EfsFilesPollRow extends EfsElement {
  static override properties = {
    host: { attribute: false },
    counts: { attribute: false },
    efs: { attribute: false },
    file: { attribute: false },
    lens: { attribute: false },
    name: { attribute: false },
    decides: { attribute: false },
    selected: { attribute: false },
    onSelect: { attribute: false },
  };
  declare host: AppHost;
  /** The place's shared read (the 'poll-counts' service). */
  declare counts: PollCounts | undefined;
  declare efs: Efs | undefined;
  declare file: FileRef | undefined;
  declare lens: Lens | undefined;
  /** The entry's name at the place ("lunch.poll.json"). */
  declare name: string;
  declare decides: PollDecides | undefined;
  /** It is the Selected item. */
  declare selected: boolean;
  declare onSelect: (() => void) | undefined;

  readonly #id = `efs-poll-row-${++rows}`;
  #read: ReadonlySignal<RowRead> | undefined;
  #key: string | undefined;
  /** What render found to read (it reads the signals the key needs); asked for in updated(). */
  #want: RowAsk | undefined;

  constructor() {
    super();
    this.name = '';
    this.selected = false;
  }

  /** Light DOM: styled by the app's stylesheet, like every row of the Data pane. */
  protected override createRenderRoot() {
    return this;
  }

  #ask(): RowAsk | undefined {
    if (!this.efs || !this.file || !this.host) return undefined;
    return {
      efs: this.efs,
      file: this.file,
      lens: this.lens,
      voter: this.host.saving.readingAccount.get()?.toLowerCase(),
      networks: this.host.countNetworks?.get() ?? [],
    };
  }

  override updated(): void {
    const ask = this.#want;
    if (!ask || !this.counts) return;
    const key = rowKey(ask);
    if (key === this.#key) return;
    this.#key = key;
    this.#read = this.counts.read(ask);
    this.requestUpdate();
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    this.#want = this.#ask();
    const read: RowRead = this.#read?.get() ?? { phase: 'reading' };
    const words = pollWords(this.decides);
    const poll = 'poll' in read ? read.poll : undefined;
    const result =
      read.phase === 'counted' && read.result.status === 'PRESENT' ? read.result : undefined;
    const mine = result && voterFor(result, this.#want?.voter);
    const vote = mine?.vote.voted ? mine.vote : undefined;
    const copy = poll ? gateCopy(poll.gate) : undefined;
    const rowFace = copy ? markFace(copy) : undefined;
    const icon = this.decides ? SETS_ICON[this.decides] : 'check-to-slot';
    // A choice named here, with its tell when another shares its caption (poll-tell.ts, issue 120).
    const named = (id: 'files.poll.row.leading' | 'files.poll.row.voted', index: number) => {
      const n = namedChoice(poll?.poll.choices, index, t);
      return tRich(t, id, { label: n.label }, n.wrap);
    };
    return html`<button
      type="button"
      class="efs-poll-row"
      data-phase=${read.phase}
      aria-current=${this.selected ? 'true' : nothing}
      aria-labelledby=${`${this.#id}-title`}
      aria-describedby=${`${this.#id}-details`}
      @click=${() => this.onSelect?.()}
    >
      <span class="efs-poll-row-icon" aria-hidden="true">${appIcon(icon)}</span>
      <span class="efs-poll-row-title" id=${`${this.#id}-title`}
        >${
          poll
            ? html`<span translate="no" dir="auto">${visible(freeParts(poll.poll.question), t)}</span>`
            : html`<span class="efs-poll-row-placeholder" translate="no" dir="auto">${visible(labelParts(this.name), t)}</span>`
        }</span
      >
      <span class="efs-poll-row-details" id=${`${this.#id}-details`}>
        <span class="efs-poll-row-file" translate="no" dir="auto">${visible(labelParts(this.name), t)}</span>
        <span class="efs-poll-row-sets"
          >${t(words.sets)}<span aria-hidden="true"> · </span
          ><span class="efs-poll-row-votes">${votesLine(read, t)}</span></span
        >
        <span class="efs-poll-row-lead"
          >${
            !result
              ? nothing
              : setsNothingYet(this.decides, result.winner.decidedBy)
                ? t('files.poll.noVotes.look')
                : named('files.poll.row.leading', result.winner.index)
          }</span
        >
        <span class="efs-poll-row-who"
          >${
            copy && poll
              ? html`<span
                  class="efs-trusted efs-poll-mark efs-poll-row-gate"
                  data-variant=${copy.variant}
                  data-label=${poll.gate.label}
                  data-check=${rowFace?.check ? 'true' : nothing}
                  >${
                    // The verified mark as everywhere (poll-mark.ts): a check and "Verified",
                    // its whole meaning as hidden text. The others in the row's own words.
                    rowFace?.check
                      ? markContent(rowFace, t)
                      : t(WHO[poll.gate.label] ?? 'files.poll.row.who.unknown')
                  }</span
                >`
              : nothing
          }${
            vote
              ? html`<span class="efs-poll-row-voted">${named('files.poll.row.voted', vote.choice)}</span>`
              : nothing
          }</span
        >
      </span>
    </button>`;
  }
}
