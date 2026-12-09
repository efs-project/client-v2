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
// - A poll counted on another network (James 2026-12-08: the library on Testnet 5, its votes on
//   Humanode mainnet) is read there with a count reader made from the person's RPC list for it
//   (efs.config.json `countNetworks`, Settings), with no wallet. Voting there asks the wallet to
//   switch to that network first (a second prompt, said in the review); the wallet is left there.

import type { Efs, Lens } from '@efs/sdk';
import type { FileRef } from '@efs/sdk/files';
import type { CountReader, OpenedPoll, VotePlanResult } from '@efs/sdk/integrations/biomapper';
import { type EffectiveCountNetwork, walletChainOf } from '../../platform/settings/model.ts';
import type { AppHost } from '../../shell/apps.ts';
import type { CallWallet } from '../../shell/writer-state.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { labelParts, visible } from '../../ui/visible-text.ts';
import {
  type BiomapperModule,
  countedOn,
  countNetworkName,
  decidedCopy,
  type Elsewhere,
  gateCopy,
  loadBiomapper,
  type PollView,
  readerConfigs,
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
  /** Asking the wallet to switch to the poll's count network, before the vote is sent. */
  | { readonly phase: 'switching'; readonly network: string }
  | { readonly phase: 'sending' }
  | {
      readonly phase: 'said';
      readonly message: MessageId;
      readonly values?: Readonly<Record<string, string>>;
      readonly variant: SendOutcome['variant'];
    };

/** How long a switched wallet has to say it is on the new chain (chainChanged). */
const SWITCH_WAIT_MS = 10_000;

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
  /** The count readers, made once per RPC list in effect (readerConfigs' key). */
  #readers: readonly CountReader[] = [];
  #readersKey = '[]';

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

  /**
   * Whose vote to read, lowercase: the account that can save here (READY), else the connected
   * account on whatever chain (a poll counted elsewhere is voted on there); none where saving is
   * off altogether.
   */
  #voter(): string | undefined {
    const a = this.host.saving.availability.get();
    if (a.status === 'READY') return a.account.toLowerCase();
    if (a.status === 'SHARED_GATEWAY' || a.status === 'NO_SESSION') return undefined;
    return this.host.saving.wallet.get()?.account.toLowerCase();
  }

  #networks(): readonly EffectiveCountNetwork[] {
    return this.host.countNetworks?.get() ?? [];
  }

  /** The count readers for the RPC lists in effect, made again only when those change. */
  #readersFor(mod: BiomapperModule, networks: readonly EffectiveCountNetwork[]) {
    const { key, configs } = readerConfigs(networks);
    if (key !== this.#readersKey) {
      this.#readers = configs.map((c) =>
        mod.createCountReader({ chainId: c.chainId, rpcs: [...c.rpcs] }),
      );
      this.#readersKey = key;
    }
    return this.#readers;
  }

  /** Where `poll` is counted, when that's a count network with a reader here. */
  #elsewhere(
    poll: OpenedPoll,
    readers: readonly CountReader[],
    networks: readonly EffectiveCountNetwork[],
  ): Elsewhere | undefined {
    const chainId = poll.countChain.chainId;
    const reader = readers.find((r) => r.chainId === chainId);
    if (!reader) return undefined;
    const listed = networks.find((n) => n.definition.chainId === chainId)?.definition;
    const symbol = listed?.nativeCurrency?.symbol;
    const add = listed ? walletChainOf(listed) : undefined;
    return {
      reader,
      chainId,
      network: countNetworkName(poll.countChain, networks),
      ...(symbol ? { symbol } : {}),
      ...(add ? { add } : {}),
    };
  }

  override updated(): void {
    const voter = this.#voter();
    const counts = readerConfigs(this.#networks()).key;
    const key = this.efs && this.file ? `${this.file.subject}|${voter ?? ''}|${counts}` : undefined;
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
      const networks = this.#networks();
      const readers = this.#readersFor(mod, networks);
      const open = await mod.openPoll(efs, file, {
        signal: run.signal,
        ...(lens ? { lens } : {}),
        ...(readers.length > 0 ? { counts: readers } : {}),
      });
      if (run.signal.aborted) return;
      const other = viewOfOpen(open, networks);
      if (other || open.status !== 'PRESENT') {
        this.#view.set(other ?? { phase: 'unavailable', status: open.status });
        this.#setWinner(undefined);
        return;
      }
      const elsewhere = this.#elsewhere(open.poll, readers, networks);
      const result = await mod.pollResult(efs, open.poll, {
        signal: run.signal,
        ...(voter ? { voter: voter as never } : {}),
        ...(elsewhere ? { count: elsewhere.reader } : {}),
      });
      if (run.signal.aborted) return;
      this.#view.set({
        phase: 'shown',
        poll: open.poll,
        result,
        ...(elsewhere ? { elsewhere } : {}),
      });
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
    const elsewhere = this.#shownElsewhere();
    // Counted elsewhere: planned for the connected account on whatever chain the wallet is on now
    // (the send switches it); here, only for the account that can save.
    const from = elsewhere
      ? this.host.saving.wallet.get()?.account
      : this.host.saving.callWallet()?.account;
    const efs = this.efs;
    if (!from || !efs) {
      this.host.saving.requestWallet();
      return;
    }
    this.#action.set({ phase: 'planning' });
    try {
      this.#mod ??= await loadBiomapper();
      const account = from as never;
      const o = elsewhere ? { count: elsewhere.reader } : {};
      const r =
        choice === 'retract'
          ? await this.#mod.planRetract(efs, { account, poll }, o)
          : await this.#mod.planVote(efs, { account, poll, choice }, o);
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
        case 'REFUSED':
          // The gate's own words (the SDK can't vouch for them): said as its word, never as a fact.
          this.#action.set({
            phase: 'said',
            message: 'files.poll.refused',
            values: { said: r.said },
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

  /** The poll shown now is counted elsewhere: where. */
  #shownElsewhere(): Elsewhere | undefined {
    const v = this.#view.get();
    return v.phase === 'shown' ? v.elsewhere : undefined;
  }

  /**
   * The wallet on the poll's count network: as it is, or after asking it to switch (from the
   * person's Vote click; one prompt). Undefined, with the reason said, when it didn't switch.
   */
  async #walletFor(elsewhere: Elsewhere): Promise<CallWallet | undefined> {
    const now = this.host.saving.walletOn(elsewhere.chainId);
    if (now) return now;
    this.#action.set({ phase: 'switching', network: elsewhere.network });
    const r = await this.host.saving.switchWallet(elsewhere.chainId, elsewhere.add);
    // A switch is told through chainChanged: wait a moment for it, never assume it.
    for (let waited = 0; r === 'SWITCHED' && waited < SWITCH_WAIT_MS; waited += 100) {
      const on = this.host.saving.walletOn(elsewhere.chainId);
      if (on) return on;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    this.#action.set({
      phase: 'said',
      message: r === 'UNKNOWN_CHAIN' ? 'files.poll.unknownNetwork' : 'files.poll.notSwitched',
      values: { network: elsewhere.network },
      variant: 'warning',
    });
    return undefined;
  }

  /** Sends the reviewed vote through the wallet (one prompt), then says how it went. */
  async #send(planned: Planned): Promise<void> {
    const elsewhere = this.#shownElsewhere();
    const subject = this.file?.subject;
    const wallet = elsewhere ? await this.#walletFor(elsewhere) : this.host.saving.callWallet();
    if (elsewhere && !wallet) {
      await this.updateComplete;
      this.#refocus();
      return;
    }
    const efs = this.efs;
    if (!wallet || !efs || wallet.account.toLowerCase() !== planned.plan.account.toLowerCase()) {
      this.#action.set({ phase: 'said', message: 'files.poll.walletChanged', variant: 'warning' });
      return;
    }
    this.#action.set({ phase: 'sending' });
    let outcome: SendOutcome;
    try {
      this.#mod ??= await loadBiomapper();
      const r = await this.#mod.sendVote(
        efs,
        wallet.provider,
        planned.plan,
        elsewhere ? { count: elsewhere.reader } : {},
      );
      outcome = sendOutcome(r, planned.plan.action, elsewhere?.network);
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
    this.#action.set({
      phase: 'said',
      message: outcome.message,
      ...(outcome.values ? { values: outcome.values } : {}),
      variant: outcome.variant,
    });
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
        return html`<p class="efs-quiet efs-poll-other">
          ${t(v.noRpc ? 'files.poll.otherChainNoRpc' : 'files.poll.otherChain', { network: v.network })}
        </p>`;
      case 'unavailable':
        return html`<p class="efs-quiet efs-poll-unavailable">
          ${t('files.poll.unavailable')}
          <wa-button size="s" appearance="plain" @click=${() => void this.#read()}
            >${t('files.poll.tryAgain')}</wa-button
          >
        </p>`;
      case 'shown':
        return this.#shown(v.poll, v.result, t, v.elsewhere);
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

  /**
   * Whether a vote button shows: here, for the account that can save (READY); for a poll counted
   * elsewhere, for any connected wallet, wherever saving isn't off altogether.
   */
  #canVote(elsewhere: Elsewhere | undefined): boolean {
    const a = this.host.saving.availability.get();
    if (!elsewhere) return a.status === 'READY';
    return (
      a.status !== 'SHARED_GATEWAY' &&
      a.status !== 'NO_SESSION' &&
      this.host.saving.wallet.get() !== undefined
    );
  }

  /** The chain the files are read on now (the network in view). */
  #filesChain(): number | undefined {
    const n = this.host.network.get();
    return 'network' in n ? n.network.definition.chainId : undefined;
  }

  #shown(
    poll: OpenedPoll,
    result: Extract<PollView, { phase: 'shown' }>['result'],
    t: Translator['t'],
    elsewhere: Elsewhere | undefined,
  ) {
    const copy = gateCopy(poll.gate);
    const action = this.#action.get();
    const locked = this.#isLocked();
    const busy =
      locked ||
      action.phase === 'planning' ||
      action.phase === 'review' ||
      action.phase === 'switching' ||
      action.phase === 'sending';
    const canVote = this.#canVote(elsewhere);
    const counted = countedOn(poll.countChain, this.#filesChain());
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
                    canVote && !yours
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
      ${counted ? html`<p class="efs-quiet efs-poll-counted">${t(counted.id, counted.values)}</p>` : nothing}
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
      ${choices} ${this.#you(poll, result, copy, busy, t, elsewhere)} ${this.#status(t)}
      ${action.phase === 'review' ? this.#review(action.planned, copy, t, elsewhere) : nothing}
    </section>`;
  }

  /** The person's own part: connect, their vote, whether they may vote, and taking it back. */
  #you(
    poll: OpenedPoll,
    result: Extract<PollView, { phase: 'shown' }>['result'],
    copy: ReturnType<typeof gateCopy>,
    busy: boolean,
    t: Translator['t'],
    elsewhere: Elsewhere | undefined,
  ) {
    const a = this.host.saving.availability.get();
    if (a.status === 'SHARED_GATEWAY' || a.status === 'NO_SESSION')
      return html`<p class="efs-quiet efs-poll-off">${t('files.poll.off')}</p>`;
    const connected = this.host.saving.wallet.get();
    if (elsewhere && !connected)
      return html`<div class="wa-cluster wa-gap-xs">
        <wa-button size="s" class="efs-poll-connect" @click=${() => this.host.saving.requestWallet()}
          >${t('files.poll.connect')}</wa-button
        >
      </div>`;
    if (!elsewhere && a.status !== 'READY')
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
    // Plainly, before any click: the wallet is on another network than the one this poll counts on.
    const away =
      elsewhere && connected && connected.chainId !== elsewhere.chainId
        ? html`<p class="efs-poll-elsewhere">${t('files.poll.elsewhere', { network: elsewhere.network })}</p>`
        : nothing;
    return html`<div class="wa-stack wa-gap-xs efs-poll-you">
      ${away}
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
    if (action.phase === 'switching')
      return html`<p class="efs-quiet efs-poll-busy" role="status">
        <wa-spinner></wa-spinner> ${t('files.poll.switching', { network: action.network })}
      </p>`;
    if (action.phase !== 'said' && !locked) return nothing;
    return html`<wa-callout
      size="small"
      class="efs-poll-outcome"
      variant=${action.phase === 'said' ? action.variant : 'warning'}
    >
      <div class="wa-stack wa-gap-2xs">
        <p role="status">
          ${action.phase === 'said' ? t(action.message, action.values) : t('files.poll.ambiguous')}
        </p>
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
  #review(
    planned: Planned,
    copy: ReturnType<typeof gateCopy>,
    t: Translator['t'],
    elsewhere: Elsewhere | undefined,
  ) {
    const what = reviewWhat(planned);
    const n = this.host.network.get();
    // The cost is in the coin of the chain the vote is sent on: the count network's when elsewhere.
    const symbol = elsewhere
      ? elsewhere.symbol
      : 'network' in n
        ? n.network.definition.nativeCurrency?.symbol
        : undefined;
    // Said in the review, before the wallet is asked: it switches first, so it asks twice.
    const switchFirst =
      elsewhere !== undefined && this.host.saving.walletOn(elsewhere.chainId) === undefined;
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
        ${
          switchFirst && elsewhere
            ? html`<p class="efs-poll-review-switch">
                ${t('files.poll.review.switchFirst', { network: elsewhere.network })}
              </p>`
            : nothing
        }
        <p class="efs-quiet">
          ${t(switchFirst ? 'files.poll.review.twice' : 'files.poll.review.once')}
        </p>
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
