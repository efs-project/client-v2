// A folder's view poll in the Overview's chrome (poll-model.ts): the question, the gate's label as
// the SDK decided it, the counts and the winner, the person's own vote, and voting.
//
// - Reads nothing until the folder has a poll entry; the integration loads only then.
// - The winner (the SDK's: no votes or a tie is the curator's first choice) is handed to the
//   Overview (`onWinner`): the revision of its view settings file and its label. The Overview
//   reads the settings and applies the theme inside the folder's own area (folder-view.ts).
// - A vote is one plain call outside the save journal (the SDK's planVote, then sendVote with the
//   wallet, once, after the person reviewed it with its cost). Voting is off while a vote is in
//   flight, and after SUBMITTED or AMBIGUOUS until "Check again" has read the account's vote: never
//   sent again by itself.
// - "Verify with Humanode" is a plain link to the app the SDK lists for this chain, opened only by
//   the person's click; this page never contacts it.

import type { Efs, Lens } from '@efs/sdk';
import type { FileRef } from '@efs/sdk/files';
import type { OpenedPoll, VotePlanResult } from '@efs/sdk/integrations/biomapper';
import type { AppHost } from '../../shell/apps.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { labelParts, visible } from '../../ui/visible-text.ts';
import {
  type BiomapperModule,
  decidedCopy,
  gateCopy,
  loadBiomapper,
  type PollView,
  reviewWhat,
  type SendOutcome,
  sendOutcome,
  shownCoins,
  viewOfOpen,
} from './poll-model.ts';

/** The choice the poll's count picked: its target revision and its label. */
export interface PollWinner {
  readonly target: string;
  readonly label: string;
}

type Planned = Extract<VotePlanResult, { status: 'PLANNED' }>;

type Action =
  | { readonly phase: 'idle' }
  | { readonly phase: 'planning' }
  | { readonly phase: 'review'; readonly planned: Planned }
  | { readonly phase: 'sending' }
  | {
      readonly phase: 'said';
      readonly message: MessageId;
      readonly variant: SendOutcome['variant'];
    };

export class EfsFilesPoll extends EfsElement {
  static override properties = {
    host: { attribute: false },
    efs: { attribute: false },
    file: { attribute: false },
    lens: { attribute: false },
    onWinner: { attribute: false },
  };
  declare host: AppHost;
  declare efs: Efs | undefined;
  /** The folder's poll entry. */
  declare file: FileRef | undefined;
  /** The folder's place Lens: the poll is read where its README is. */
  declare lens: Lens | undefined;
  declare onWinner: ((winner: PollWinner | undefined) => void) | undefined;

  #view = state<PollView>({ phase: 'none' });
  #action = state<Action>({ phase: 'idle' });
  /** After SUBMITTED or AMBIGUOUS: that poll's subject, with no vote there until a fresh read. */
  #locked = state<string | undefined>(undefined);
  #mod: BiomapperModule | undefined;
  #run: AbortController | undefined;
  /** What the last read was for: the poll, the Lens and the voter. */
  #readKey: string | undefined;
  /** "Vote" pressed in the review: sent once the dialog has closed (never while it is open). */
  #confirmed: Planned | undefined;
  /** The button that opened the review: focus goes back to it when the dialog closes. */
  #trigger: HTMLElement | undefined;

  protected override createRenderRoot() {
    return this;
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#run?.abort();
    this.#run = undefined;
    this.#readKey = undefined;
    this.#setWinner(undefined);
  }

  /** The connected account when it can vote here (READY), lowercase. */
  #voter(): string | undefined {
    const a = this.host.saving.availability.get();
    return a.status === 'READY' ? a.account.toLowerCase() : undefined;
  }

  override updated(): void {
    const voter = this.#voter();
    const key = this.efs && this.file ? `${this.file.subject}|${voter ?? ''}` : undefined;
    if (key === this.#readKey) return;
    // Another poll: the last action and its lock belong to the poll they were for.
    if (this.#readKey?.split('|')[0] !== this.file?.subject) {
      this.#action.set({ phase: 'idle' });
      this.#confirmed = undefined;
    }
    this.#readKey = key;
    void this.#read();
  }

  /** Reads the poll and its count again (after a vote, or "Check again"). */
  async #read(o: { unlock?: boolean } = {}): Promise<void> {
    this.#run?.abort();
    const run = new AbortController();
    this.#run = run;
    const { efs, file, lens } = this;
    if (!efs || !file) {
      this.#view.set({ phase: 'none' });
      this.#setWinner(undefined);
      return;
    }
    const voter = this.#voter();
    if (this.#view.get().phase !== 'shown') this.#view.set({ phase: 'reading' });
    try {
      this.#mod ??= await loadBiomapper();
      const mod = this.#mod;
      const open = await mod.openPoll(efs, file, {
        signal: run.signal,
        ...(lens ? { lens } : {}),
      });
      if (run.signal.aborted) return;
      const other = viewOfOpen(open);
      if (other || open.status !== 'PRESENT') {
        this.#view.set(other ?? { phase: 'unavailable', status: open.status });
        this.#setWinner(undefined);
        return;
      }
      const result = await mod.pollResult(efs, open.poll, {
        signal: run.signal,
        ...(voter ? { voter: voter as never } : {}),
      });
      if (run.signal.aborted) return;
      this.#view.set({ phase: 'shown', poll: open.poll, result });
      if (o.unlock && this.#locked.get() === file.subject) this.#locked.set(undefined);
      if (result.status === 'PRESENT')
        this.#setWinner({ target: result.winner.target, label: result.winner.label });
    } catch (error) {
      if (run.signal.aborted) return;
      console.error(error);
      this.#view.set({ phase: 'unavailable', status: 'UNKNOWN' });
    }
  }

  #winner: PollWinner | undefined;

  #setWinner(next: PollWinner | undefined): void {
    if (next?.target === this.#winner?.target && next?.label === this.#winner?.label) return;
    this.#winner = next;
    this.onWinner?.(next);
  }

  /** Plans a vote for `choice`, or taking the vote back: the review, or why not. */
  async #plan(
    poll: OpenedPoll,
    choice: number | 'retract',
    trigger?: EventTarget | null,
  ): Promise<void> {
    this.#trigger = trigger instanceof HTMLElement ? trigger : undefined;
    const wallet = this.host.saving.callWallet();
    const efs = this.efs;
    if (!wallet || !efs) {
      this.host.saving.requestWallet();
      return;
    }
    this.#action.set({ phase: 'planning' });
    try {
      this.#mod ??= await loadBiomapper();
      const account = wallet.account as never;
      const r =
        choice === 'retract'
          ? await this.#mod.planRetract(efs, { account, poll })
          : await this.#mod.planVote(efs, { account, poll, choice });
      switch (r.status) {
        case 'PLANNED':
          this.#action.set(
            reviewWhat(r)
              ? { phase: 'review', planned: r }
              : { phase: 'said', message: 'files.poll.planUnknown', variant: 'neutral' },
          );
          return;
        case 'UNCHANGED':
          this.#action.set({
            phase: 'said',
            message:
              choice === 'retract' ? 'files.poll.unchanged.retract' : 'files.poll.unchanged.vote',
            variant: 'neutral',
          });
          return;
        case 'NOT_ELIGIBLE':
          this.#action.set({
            phase: 'said',
            message: 'files.poll.you.notEligible',
            variant: 'warning',
          });
          return;
        default:
          this.#action.set({
            phase: 'said',
            message: 'files.poll.planUnknown',
            variant: 'neutral',
          });
      }
    } catch (error) {
      console.error(error);
      this.#action.set({ phase: 'said', message: 'files.poll.planUnknown', variant: 'neutral' });
    }
  }

  /** Sends the reviewed vote through the wallet (one prompt), then says how it went. */
  async #send(planned: Planned): Promise<void> {
    const wallet = this.host.saving.callWallet();
    const efs = this.efs;
    if (!wallet || !efs || wallet.account.toLowerCase() !== planned.plan.account.toLowerCase()) {
      this.#action.set({ phase: 'said', message: 'files.poll.walletChanged', variant: 'warning' });
      return;
    }
    const subject = this.file?.subject;
    this.#action.set({ phase: 'sending' });
    let outcome: SendOutcome;
    try {
      this.#mod ??= await loadBiomapper();
      const r = await this.#mod.sendVote(efs, wallet.provider, planned.plan);
      outcome = sendOutcome(r, planned.plan.action);
    } catch (error) {
      // Thrown after the wallet may have been asked: treat it as AMBIGUOUS, never as not sent.
      console.error(error);
      outcome = {
        message: 'files.poll.ambiguous',
        variant: 'warning',
        reread: false,
        locked: true,
      };
    }
    if (outcome.locked) this.#locked.set(subject);
    // The person moved to another poll meanwhile: this outcome isn't about the one shown.
    if (this.file?.subject !== subject) return;
    this.#action.set({ phase: 'said', message: outcome.message, variant: outcome.variant });
    if (outcome.reread) await this.#read();
    await this.updateComplete;
    this.#refocus();
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    const v = this.#view.get();
    switch (v.phase) {
      case 'none':
        return nothing;
      case 'reading':
        return html`<p class="efs-quiet efs-poll-reading" role="status">
          <wa-spinner></wa-spinner> ${t('files.poll.reading')}
        </p>`;
      case 'invalid':
        return html`<p class="efs-quiet efs-poll-invalid">${t('files.poll.invalid')}</p>`;
      case 'other-chain':
        return html`<p class="efs-quiet efs-poll-other">${t('files.poll.otherChain')}</p>`;
      case 'unavailable':
        return html`<p class="efs-quiet efs-poll-unavailable">
          ${t('files.poll.unavailable')}
          <wa-button size="s" appearance="plain" @click=${() => void this.#read()}
            >${t('files.poll.tryAgain')}</wa-button
          >
        </p>`;
      case 'shown':
        return this.#shown(v.poll, v.result, t);
    }
  }

  #mark(copy: ReturnType<typeof gateCopy>, t: Translator['t'], where: string) {
    // The leading space keeps the mark a word of its own in a button's accessible name.
    return copy.mark
      ? html` <span class="efs-poll-mark ${where}" data-variant=${copy.variant}
          >${t(copy.mark)}</span
        >`
      : nothing;
  }

  #shown(
    poll: OpenedPoll,
    result: Extract<PollView, { phase: 'shown' }>['result'],
    t: Translator['t'],
  ) {
    const copy = gateCopy(poll.gate);
    const action = this.#action.get();
    const locked = this.#isLocked();
    const busy =
      locked ||
      action.phase === 'planning' ||
      action.phase === 'review' ||
      action.phase === 'sending';
    const availability = this.host.saving.availability.get();
    const mine = result.status === 'PRESENT' ? result.voter : undefined;
    const myChoice = mine?.vote.voted ? mine.vote.choice : undefined;
    const label = (text: string) => html`<span translate="no" dir="auto"
      >${visible(labelParts(text), t)}</span
    >`;
    const choices =
      result.status === 'PRESENT'
        ? html`<ol class="efs-poll-choices">
            ${poll.poll.choices.map((c, i) => {
              const count = result.counts[i] ?? 0n;
              const winner = result.winner.index === i;
              const yours = myChoice === i;
              return html`<li
                class="efs-poll-choice"
                data-index=${i}
                ?data-winner=${winner}
                ?data-yours=${yours}
              >
                <div class="efs-poll-choice-head">
                  <span class="efs-poll-label">${label(c.label)}</span>
                  <span class="efs-poll-count">${t('files.poll.votes', { count: Number(count) })}</span>
                </div>
                <meter
                  class="efs-poll-meter"
                  aria-hidden="true"
                  min="0"
                  max=${String(Number(result.total) || 1)}
                  value=${String(Number(count))}
                ></meter>
                <div class="wa-cluster wa-gap-xs efs-poll-choice-foot">
                  ${winner ? html`<span class="efs-poll-shown">${t('files.poll.shown')}</span>` : nothing}
                  ${yours ? html`<span class="efs-poll-yours">${appIcon('circle-check')} ${t('files.poll.yours')}</span>` : nothing}
                  ${
                    availability.status === 'READY' && !yours
                      ? html`<wa-button
                          size="s"
                          class="efs-poll-vote"
                          ?disabled=${busy}
                          @click=${(event: Event) => void this.#plan(poll, i, event.currentTarget)}
                          >${t(myChoice === undefined ? 'files.poll.vote' : 'files.poll.change')}<span
                            class="wa-visually-hidden"
                            >${t('files.poll.voteFor', { label: c.label })}</span
                          >${this.#mark(copy, t, 'efs-poll-mark-button')}</wa-button
                        >`
                      : nothing
                  }
                </div>
              </li>`;
            })}
          </ol>
          <p class="efs-quiet efs-poll-decided">
            ${t('files.poll.total', { count: Number(result.total) })} ${t(decidedCopy(result.winner.decidedBy))}
          </p>`
        : html`<p class="efs-quiet efs-poll-result-unknown">
            ${t('files.poll.resultUnknown')}
            <wa-button size="s" appearance="plain" @click=${() => void this.#read()}
              >${t('files.poll.tryAgain')}</wa-button
            >
          </p>`;
    return html`<section class="wa-stack wa-gap-s efs-poll" aria-label=${t('files.poll.title')}>
      <div class="wa-cluster wa-gap-xs efs-poll-head">
        <h3 class="efs-poll-title" tabindex="-1">${t('files.poll.title')}</h3>
        ${this.#mark(copy, t, 'efs-poll-mark-result')}
      </div>
      <p class="efs-poll-question">${label(poll.poll.question)}</p>
      <p class="efs-quiet efs-poll-gate" data-label=${poll.gate.label}>
        ${t(copy.line)} ${copy.oldGeneration ? t('files.poll.gate.oldGeneration') : nothing}
      </p>
      ${
        copy.reason
          ? html`<p class="efs-quiet efs-poll-gate-reason">
              ${t('files.poll.gate.reason')}
              <code translate="no" dir="ltr">${copy.reason}</code>
              <wa-button size="s" appearance="plain" @click=${() => void this.#read()}
                >${t('files.poll.tryAgain')}</wa-button
              >
            </p>`
          : nothing
      }
      ${choices} ${this.#you(poll, result, copy, busy, t)} ${this.#status(t)}
      ${action.phase === 'review' ? this.#review(action.planned, copy, t) : nothing}
    </section>`;
  }

  /** The person's own part: connect, their vote, whether they may vote, and taking it back. */
  #you(
    poll: OpenedPoll,
    result: Extract<PollView, { phase: 'shown' }>['result'],
    copy: ReturnType<typeof gateCopy>,
    busy: boolean,
    t: Translator['t'],
  ) {
    const a = this.host.saving.availability.get();
    if (a.status === 'SHARED_GATEWAY' || a.status === 'NO_SESSION')
      return html`<p class="efs-quiet efs-poll-off">${t('files.poll.off')}</p>`;
    if (a.status !== 'READY')
      return html`<div class="wa-cluster wa-gap-xs">
        <wa-button size="s" class="efs-poll-connect" @click=${() => this.host.saving.requestWallet()}
          >${t(a.status === 'WRONG_CHAIN' ? 'files.poll.switch' : 'files.poll.connect')}</wa-button
        >
      </div>`;
    if (result.status !== 'PRESENT' || !result.voter) return nothing;
    const { vote, eligibility } = result.voter;
    const app =
      eligibility === 'NOT_ELIGIBLE' && poll.gate.label !== 'TEST'
        ? this.#mod?.biomapperChain(poll.poll.count.chainId)?.app
        : undefined;
    return html`<div class="wa-stack wa-gap-xs efs-poll-you">
      <p class="efs-poll-yours-line">
        ${vote.voted ? t('files.poll.you.voted', { label: vote.label }) : t('files.poll.you.none')}
        ${
          eligibility === 'NOT_ELIGIBLE'
            ? t('files.poll.you.notEligible')
            : eligibility === 'UNKNOWN'
              ? t('files.poll.you.eligibilityUnknown')
              : nothing
        }
      </p>
      ${
        app
          ? html`<p class="efs-poll-verify">
              ${t('files.poll.verifyLead')}
              <a href=${app} target="_blank" rel="noopener noreferrer" class="efs-poll-verify-link"
                >${t('files.poll.verify')}</a
              >
            </p>`
          : nothing
      }
      ${
        vote.voted
          ? html`<div class="wa-cluster wa-gap-xs">
              <wa-button
                size="s"
                class="efs-poll-retract"
                ?disabled=${busy}
                @click=${(event: Event) => void this.#plan(poll, 'retract', event.currentTarget)}
                >${t('files.poll.retract')}${this.#mark(copy, t, 'efs-poll-mark-button')}</wa-button
              >
            </div>`
          : nothing
      }
    </div>`;
  }

  /** What the last action came to, and "Check again" while voting is locked. */
  #status(t: Translator['t']) {
    const action = this.#action.get();
    const locked = this.#isLocked();
    if (action.phase === 'planning' || action.phase === 'sending')
      return html`<p class="efs-quiet efs-poll-busy" role="status">
        <wa-spinner></wa-spinner>
        ${t(action.phase === 'planning' ? 'files.poll.planning' : 'files.poll.sending')}
      </p>`;
    if (action.phase !== 'said' && !locked) return nothing;
    return html`<wa-callout
      size="small"
      class="efs-poll-outcome"
      variant=${action.phase === 'said' ? action.variant : 'warning'}
    >
      <div class="wa-stack wa-gap-2xs">
        <p role="status">${action.phase === 'said' ? t(action.message) : t('files.poll.ambiguous')}</p>
        ${
          locked
            ? html`<div class="wa-cluster wa-gap-xs">
                <wa-button
                  size="s"
                  class="efs-poll-check"
                  @click=${() => {
                    this.#action.set({ phase: 'idle' });
                    void this.#read({ unlock: true });
                  }}
                  >${t('files.poll.checkAgain')}</wa-button
                >
              </div>`
            : nothing
        }
      </div>
    </wa-callout>`;
  }

  #isLocked(): boolean {
    const locked = this.#locked.get();
    return locked !== undefined && locked === this.file?.subject;
  }

  /** Focus back on the button that opened the review, or on the poll's heading if it's gone. */
  #refocus(): void {
    const trigger = this.#trigger;
    this.#trigger = undefined;
    if (trigger?.isConnected && !(trigger as HTMLElement & { disabled?: boolean }).disabled) {
      trigger.focus();
      return;
    }
    this.querySelector<HTMLElement>('.efs-poll-title')?.focus();
  }

  /** Closes the review dialog the event came from; wa-after-hide decides what follows. */
  #close(event: Event): void {
    const dialog = (event.currentTarget as HTMLElement).closest('wa-dialog') as
      | (HTMLElement & { open: boolean })
      | null;
    if (dialog) dialog.open = false;
  }

  /** The review: what the vote does, the gate, and its cost before the wallet is asked. */
  #review(planned: Planned, copy: ReturnType<typeof gateCopy>, t: Translator['t']) {
    const what = reviewWhat(planned);
    const n = this.host.network.get();
    const symbol = 'network' in n ? n.network.definition.nativeCurrency?.symbol : undefined;
    const { fee } = planned.review;
    const cost = { expected: shownCoins(fee.expected, 'nearest'), max: shownCoins(fee.max, 'up') };
    return html`<wa-dialog
      class="efs-poll-review"
      label=${t('files.poll.review.title')}
      open
      @wa-after-hide=${(event: Event) => {
        if (event.target !== event.currentTarget || this.#action.get().phase !== 'review') return;
        const confirmed = this.#confirmed;
        this.#confirmed = undefined;
        if (confirmed) {
          void this.#send(confirmed);
          return;
        }
        this.#action.set({ phase: 'idle' });
        void this.updateComplete.then(() => this.#refocus());
      }}
    >
      <div class="wa-stack wa-gap-s">
        ${what ? html`<p class="efs-poll-review-what">${t(what.id, what.values)}</p>` : nothing}
        <p class="efs-poll-review-gate">${this.#mark(copy, t, 'efs-poll-mark-review')} ${t(copy.line)}</p>
        <p class="efs-poll-cost">
          ${t(symbol ? 'files.poll.review.cost' : 'files.poll.review.costNoSymbol', symbol ? { ...cost, symbol } : cost)}
        </p>
        <p class="efs-quiet">${t('files.poll.review.once')}</p>
      </div>
      <wa-button slot="footer" class="efs-poll-cancel" @click=${(event: Event) => this.#close(event)}
        >${t('files.poll.review.cancel')}</wa-button
      >
      <wa-button
        slot="footer"
        variant="brand"
        class="efs-poll-send"
        @click=${(event: Event) => {
          this.#confirmed = planned;
          this.#close(event);
        }}
        >${t(planned.plan.action === 'retract' ? 'files.poll.review.sendRetract' : 'files.poll.review.sendVote')}${this.#mark(copy, t, 'efs-poll-mark-button')}</wa-button
      >
    </wa-dialog>`;
  }
}
