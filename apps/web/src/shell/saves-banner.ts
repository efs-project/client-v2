// The page banner for saves that need the person or are still settling: "Partially saved (2 of
// 5) — Continue to finish", "Saved · confirming", then "Saved". Continue, Send again and Stop act
// through the writer, so they need the wallet that started the save; a click with no wallet (or
// the wrong network) opens the wallet dialog instead of prompting by itself.
//
// A call that throws never reads as "nothing was sent": the SDK may have broadcast before it
// threw. The banner says it couldn't confirm yet and re-reads the journal and the ledger.

import type { Hex } from '@efs/sdk';
import type { EfsWriter, SequenceProgress } from '@efs/sdk/actions';
import { markEach } from '../platform/marks.ts';
import { onLocalChain } from '../platform/settings/model.ts';
import { state } from '../state/signals.ts';
import { EfsElement, html, live, nothing, repeat } from '../ui/element.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import { appIcon } from '../ui/icons.ts';
import { pressedOnce } from '../ui/press-once.ts';
import { txHashLine } from '../ui/tx-hash.ts';
import type { DraftStore } from './drafts.ts';
import { type Drive, type ElsewhereLine, elsewhereLines } from './drives.ts';
import { faucetLine } from './faucet.ts';
import type { NetworkState } from './network-state.ts';
import { heldMessage, twinStanding } from './save-hold.ts';
import { noticeLines } from './save-notices.ts';
import {
  answerCopy,
  finalityWait,
  holderRow,
  isFault,
  type SaveAction,
  saveAction,
  saveMessage,
  saveValues,
  sentTx,
  shownOutcome,
  thrownOutcome,
} from './save-outcome.ts';
import type { SavesSession } from './saves-state.ts';
import { shortAccount } from './wallet-state.ts';
import type { WriterSession } from './writer-state.ts';

/**
 * A secondary button's label (Stop, Discard, Not now) that gives way to its icon where the banner
 * is narrow (app.css: under 24rem, a phone), so a row's buttons keep to one line and the row its
 * one height. The label stays the button's accessible name.
 */
function narrowIcon(icon: 'ban' | 'clock', label: string) {
  return html`<span class="efs-save-narrow-icon">${appIcon(icon)}</span
    ><span class="efs-save-label">${label}</span>`;
}

/** Marks a row's text cut by its fixed two lines (`data-overflow`; app.css shows "Show all"). */
function markOverflow(text: Element): void {
  if (!(text instanceof HTMLElement) || text.hasAttribute('data-open')) return;
  text.toggleAttribute('data-overflow', text.scrollHeight > text.clientHeight + 1);
}

/** Asks the shell for the wallet dialog (Connect, or Switch network). */
export const REQUEST_WALLET_EVENT = 'efs-request-wallet';

/** A chain id as the person knows it: the network in view's label, else "chain N". */
export function chainName(network: NetworkState, id: number, t: Translator['t']): string {
  return 'network' in network && network.network.definition.chainId === id
    ? network.network.definition.label
    : t('saves.chainId', { id: String(id) });
}

/** What a save's row says, in words (the banner's message; the shell announces the same). */
export function describeSave(
  p: SequenceProgress,
  network: NetworkState,
  translator: Translator,
  later?: ReadonlySet<string>,
): string {
  const t = translator.t.bind(translator);
  const outcome = shownOutcome(p, later);
  const wait = finalityWait(
    outcome,
    'network' in network ? network.network.definition.finalityMinutes : undefined,
  );
  if (wait) return t(wait.id, wait.values);
  return t(
    saveMessage(outcome),
    saveValues(outcome, shortAccount, (id) => chainName(network, id, t), translator.locale),
  );
}

type RowNotice =
  | { readonly kind: 'confirm-abandon' }
  /** "Review changes" would replace a different unsaved edit of the same file. */
  | { readonly kind: 'confirm-replace' }
  | { readonly kind: 'other-account' }
  | { readonly kind: 'message'; readonly id: MessageId };

const PRIMARY: Partial<Record<SaveAction, MessageId>> = {
  continue: 'saves.continue',
  'send-again': 'saves.sendAgain',
  retry: 'saves.retry',
  reopen: 'saves.reopen',
  'send-anyway': 'saves.sendAnyway',
};

export class EfsSavesBanner extends EfsElement {
  static override properties = {
    saves: { attribute: false },
    drives: { attribute: false },
    drafts: { attribute: false },
    writer: { attribute: false },
    network: { attribute: false },
    batch: { attribute: false },
    translator: { attribute: false },
    openRoute: { attribute: false },
    reserve: { attribute: false },
  };
  declare saves: SavesSession;
  /** The site's drives: another drive's open saves are one line each, linking to it. */
  declare drives: readonly Drive[] | undefined;
  /** Unsaved edits: "Review changes" never replaces one without asking. */
  declare drafts: DraftStore;
  declare writer: WriterSession;
  /** The network in view, to name a chain the wallet must switch back to. */
  declare network: NetworkState;
  /** Settings' "Bundle steps into one approval when the wallet can", for Continue's resume. */
  declare batch: 'auto' | 'never' | undefined;
  declare translator: Translator;
  /**
   * Goes to a draft's route (always written with its chain head), unless it names the place
   * already shown: the address bar spells the reader's default network without the head.
   */
  declare openRoute: ((route: string) => void) | undefined;
  /**
   * Rows to hold room for until the journal has been read (banner-hint.ts): the rows listed so far
   * fill it, and the rest are drawn empty, each as tall as every row (app.css `.efs-save-row`).
   */
  declare reserve: number | undefined;

  /** The save whose action is running (its buttons show progress). */
  #busy = state<string | undefined>(undefined);
  /** While a continued save asks the wallet: "Approve part k of N". */
  #approving = state<{ readonly part: number; readonly total: number } | undefined>(undefined);
  /** What the wallet or its node answered while this save still checks the ledger. */
  #answered = state<ReturnType<typeof answerCopy> | undefined>(undefined);
  #notices = state<ReadonlyMap<string, RowNotice>>(new Map());
  /**
   * Saves whose Continue found their record damaged (sdk-v2 a03ba84), in this tab: said as such,
   * never offered again, and Stop reads Discard (PM, 2026-11-27).
   */
  #damaged = state<ReadonlySet<string>>(new Set());
  /** The save whose Stop or Discard the SDK refused while a part was in flight: checked first. */
  #checkingChain = state<string | undefined>(undefined);
  /** Rows whose text the person opened in full ("Show all"), by lowercase id. */
  #open = state<ReadonlySet<string>>(new Set());
  /**
   * Marks each row's text that its two lines cut (`data-overflow`), so its "Show all" shows: as
   * the banner's width changes, and after each render (the text changes, its box doesn't).
   */
  #overflow =
    typeof ResizeObserver === 'undefined'
      ? undefined
      : new ResizeObserver((entries) => {
          for (const entry of entries) markOverflow(entry.target);
        });

  override updated(): void {
    for (const text of this.querySelectorAll('.efs-save-text')) {
      this.#overflow?.observe(text);
      markOverflow(text);
    }
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#overflow?.disconnect();
  }

  /**
   * "Show all" / "Show less" for a row's text, shown only while its two lines cut it
   * (app.css): the full text then opens in the row, at the person's press. Screen readers have
   * it all along (the cut is visual only).
   */
  #more(id: string, open: boolean, t: Translator['t']) {
    const key = id.toLowerCase();
    return html`<button
      type="button"
      class="efs-save-more"
      aria-expanded=${open ? 'true' : 'false'}
      @click=${() => {
        const next = new Set(this.#open.get());
        if (open) next.delete(key);
        else next.add(key);
        this.#open.set(next);
      }}
    >
      ${t(open ? 'saves.showLess' : 'saves.showAll')}
    </button>`;
  }

  protected override createRenderRoot() {
    return this;
  }

  /**
   * Takes the person to a save's row (Show, on a listing's row): focus moves there, which scrolls
   * it into view, and a screen reader reads it as a group named by its message, then Tab reaches
   * its buttons. The row is focusable only until focus leaves it, so a click on its text doesn't
   * take focus. False if it isn't listed.
   */
  focusSave(sequenceId: string): boolean {
    const id = sequenceId.toLowerCase();
    const row = [...this.querySelectorAll<HTMLElement>('.efs-save')].find(
      (r) => r.dataset.sequence?.toLowerCase() === id,
    );
    if (!row) return false;
    row.tabIndex = -1;
    row.addEventListener('blur', () => row.removeAttribute('tabindex'), { once: true });
    row.focus();
    return true;
  }

  #notice(id: string, notice: RowNotice | undefined): void {
    const next = new Map(this.#notices.get());
    if (notice) next.set(id, notice);
    else next.delete(id);
    this.#notices.set(next);
  }

  /**
   * Runs a writer call for `p`, after checking the wallet can act for the save's account.
   * Returns the new progress, or undefined when nothing could be confirmed.
   * One call at a time: it claims the banner (`#busy`) before it awaits anything, so a second
   * press before the page re-renders (a double click, Enter then a click) finds it busy and does
   * nothing. Two resumes of one save would each try to send its open part.
   */
  async #act(
    p: SequenceProgress,
    call: (writer: EfsWriter, id: Hex) => Promise<SequenceProgress>,
  ): Promise<SequenceProgress | undefined> {
    if (this.#busy.get() !== undefined) return undefined;
    const ready = this.writer.availability.get();
    if (ready.status !== 'READY') {
      this.dispatchEvent(new CustomEvent(REQUEST_WALLET_EVENT, { bubbles: true, composed: true }));
      return undefined;
    }
    // Only a writer for the account that started a save can continue it (the SDK refuses others).
    if (ready.account.toLowerCase() !== p.account.toLowerCase()) {
      this.#notice(p.sequenceId, { kind: 'other-account' });
      return undefined;
    }
    this.#notice(p.sequenceId, undefined);
    this.#busy.set(p.sequenceId);
    try {
      const writer = await this.writer.writer();
      if (!writer) return undefined;
      const next = await call(writer, p.sequenceId);
      this.saves.track(next);
      return next;
    } catch (error) {
      console.error(error);
      // A damaged record: nothing was sent, and the same record can't go: Discard only.
      const thrown = thrownOutcome(error);
      if (thrown.kind === 'again' && thrown.outcome.kind === 'damaged') {
        const id = p.sequenceId.toLowerCase();
        this.#damaged.set(new Set([...this.#damaged.get(), id]));
        this.#notice(p.sequenceId, undefined);
        return undefined;
      }
      // It may have been sent before the throw: say so, and let the journal and ledger decide.
      this.#notice(p.sequenceId, {
        kind: 'message',
        id: isFault(error, 'JOURNAL_UNAVAILABLE') ? 'save.noJournal' : 'save.unconfirmed',
      });
      void this.saves.refresh();
      return undefined;
    } finally {
      this.#busy.set(undefined);
      this.#approving.set(undefined);
      this.#answered.set(undefined);
    }
  }

  /**
   * Stop (or Discard, for a damaged record). The SDK refuses while a part is in flight (reason
   * IN_FLIGHT: a funds-refused part may still land, sdk-v2 a61b2e8): then "Checking the chain…",
   * the save settled from the ledger, and Stop or Discard offered again on its row.
   */
  async #abandon(p: SequenceProgress): Promise<void> {
    const after = await this.#act(p, (writer, id) => writer.abandon(id));
    if (!after || after.state === 'ABANDONED' || after.reason?.code !== 'IN_FLIGHT') return;
    this.#checkingChain.set(p.sequenceId.toLowerCase());
    try {
      await this.#act(p, (writer, id) => writer.reconcileSequence(id));
    } finally {
      this.#checkingChain.set(undefined);
    }
  }

  /**
   * Continue, Send again, Try again; and Send anyway past an unanswered earlier request
   * (`passHold`: its planId, NONCE_IN_FLIGHT), the person's choice once they've rejected it.
   */
  #resume(p: SequenceProgress, passHold?: Hex): void {
    void this.#act(p, (writer, id) => {
      markEach('efs:send');
      return writer.resume(id, {
        batch: this.batch ?? 'auto',
        ...(passHold ? { passHold } : {}),
        onProgress: (now, event) => {
          if (event.kind === 'wallet-answer') {
            this.#answered.set(answerCopy(event.reason));
            return;
          }
          const first = event.kind === 'wallet-request' ? event.parts[0] : undefined;
          if (first !== undefined) {
            this.#answered.set(undefined);
            this.#approving.set({ part: first + 1, total: now.total });
          }
        },
      });
    });
  }

  /**
   * "Review changes": stop the old save, then bring the person's edit back on the current file.
   * If they have since started a different unsaved edit of that file, ask first (`replace`):
   * bringing this one back replaces it.
   */
  async #reopen(p: SequenceProgress, replace = false): Promise<void> {
    const draft = this.saves.draftOf(p.sequenceId);
    if (!draft) {
      this.#notice(p.sequenceId, { kind: 'message', id: 'saves.draftNotKept' });
      return;
    }
    const unsaved = this.drafts.get(draft.key ?? draft.route);
    if (!replace && unsaved && unsaved.text !== draft.text) {
      this.#notice(p.sequenceId, { kind: 'confirm-replace' });
      return;
    }
    const stopped = await this.#act(p, (writer, id) => writer.abandon(id));
    if (stopped?.state !== 'ABANDONED') return;
    this.drafts.drop(draft.key ?? draft.route);
    this.saves.reopen(draft);
    if (this.openRoute) this.openRoute(draft.route);
    else if (location.hash !== draft.route) location.hash = draft.route;
  }

  #primary(
    p: SequenceProgress,
    action: SaveAction | undefined,
    t: Translator['t'],
    asking = false,
    passHold?: Hex,
  ) {
    // The RESPLIT ask ends "Continue?": its button says just that.
    const label = asking ? 'saves.resplitContinue' : action ? PRIMARY[action] : undefined;
    if (!label) return nothing;
    return html`<wa-button
      size="s"
      variant="brand"
      class=${
        action === 'reopen'
          ? 'efs-save-reopen'
          : action === 'send-anyway'
            ? 'efs-save-continue efs-save-send-anyway'
            : 'efs-save-continue'
      }
      ?loading=${this.#busy.get() === p.sequenceId}
      .disabled=${live(this.#busy.get() !== undefined)}
      @click=${(e: Event) => {
        if (action === 'reopen') void this.#reopen(p);
        else this.#resume(p, action === 'send-anyway' ? passHold : undefined);
        // Busy with this save means the press started it (#act claims before it awaits).
        if (this.#busy.get() === p.sequenceId) pressedOnce(e);
      }}
      >${t(label)}</wa-button
    >`;
  }

  #row(p: SequenceProgress, t: Translator['t']) {
    const later = this.saves.later.get();
    const outcome = shownOutcome(p, later);
    // A save that now needs more approvals than its review said asks first (RESPLIT).
    const asking = outcome.kind === 'resplit' && !outcome.later;
    // Held back by an earlier save of the same publication: the same save again waits; another
    // save of the same bytes may go on once that one is final.
    const listed = this.saves.state.get();
    const contents = this.saves.contents.get();
    const standing =
      outcome.kind === 'held'
        ? twinStanding(outcome.twin, listed.status === 'READY' ? listed.saves : undefined, {
            mine: contents.get(p.sequenceId.toLowerCase()),
            of: (id) => contents.get(id.toLowerCase()),
          })
        : undefined;
    // A damaged record (found by this tab's Continue): no Continue, and Stop reads Discard.
    const damaged = this.#damaged.get().has(p.sequenceId.toLowerCase());
    const action: SaveAction | undefined = damaged
      ? undefined
      : standing === 'settled'
        ? p.state === 'PARTIAL'
          ? 'continue'
          : 'send-again'
        : saveAction(outcome);
    const notice = this.#notices.get().get(p.sequenceId);
    const open = this.#open.get().has(p.sequenceId.toLowerCase());
    // Held by an earlier save's ledger nonce: Show takes the person to that save's row.
    const holder = holderRow(
      outcome,
      p.sequenceId,
      listed.status === 'READY' ? listed.saves : undefined,
    );
    const tx = sentTx(p);
    const done = outcome.kind === 'saved';
    // The network is deciding: nothing to press, and stopping would be refused (a part is in flight).
    const settling =
      outcome.kind === 'confirming' ||
      outcome.kind === 'checking' ||
      outcome.kind === 'wallet-lost' ||
      outcome.kind === 'undone-checking' ||
      outcome.kind === 'funds-late' ||
      outcome.kind === 'reverted';
    // A reorg, a lost wallet connection, a funds refusal too late to resend or a part that failed
    // on chain is worth a warning while it settles, with the warning's icon.
    const calm =
      outcome.kind !== 'undone-checking' &&
      outcome.kind !== 'wallet-lost' &&
      outcome.kind !== 'funds-late' &&
      outcome.kind !== 'reverted';
    const variant = done || (settling && calm) ? 'success' : 'warning';
    const local = 'network' in this.network && onLocalChain(this.network.network);
    const message = damaged
      ? t('save.damaged')
      : standing
        ? t(heldMessage(standing, local))
        : describeSave(p, this.network, this.translator, later);
    const approving = this.#busy.get() === p.sequenceId ? this.#approving.get() : undefined;
    const answered = this.#busy.get() === p.sequenceId ? this.#answered.get() : undefined;
    // Nothing is in flight in these states, so stopping is allowed (the SDK refuses otherwise).
    // A funds refusal is in flight too (Send again resends it): the SDK refuses to stop it.
    const canStop = !done && !settling && outcome.kind !== 'abandoned' && outcome.kind !== 'funds';
    return html`<wa-callout
      variant=${variant}
      size="small"
      class="efs-save"
      data-outcome=${outcome.kind}
      data-sequence=${p.sequenceId}
      role="group"
      aria-labelledby=${`efs-save-${p.sequenceId}`}
    >
      <span slot="icon"
        >${appIcon(variant === 'success' ? 'circle-check' : 'triangle-exclamation')}</span
      >
      <div class="efs-save-row">
        <div class="efs-save-text" ?data-open=${open}>
          <p class="efs-save-message"><span id=${`efs-save-${p.sequenceId}`}>${message}</span>${
            holder
              ? html` <button
                  type="button"
                  class="efs-save-show-holder"
                  @click=${() => this.focusSave(holder)}
                >
                  ${t('save.nonceShow')}
                </button>`
              : nothing
          }</p>
          ${tx ? txHashLine(tx, t) : nothing}
          ${noticeLines(p.notices).map(
            (line) => html`<p class="efs-quiet efs-save-notice">${t(line.id, line.values)}</p>`,
          )}
          ${
            outcome.kind === 'funds' || outcome.kind === 'funds-late'
              ? faucetLine(
                  'network' in this.network ? this.network.network.definition : undefined,
                  'funds',
                  t,
                )
              : nothing
          }
          ${
            outcome.kind === 'funds-late' && local
              ? html`<p class="efs-save-wait">${t('save.fundsWaitLocal')}</p>`
              : nothing
          }
        </div>
        ${this.#more(p.sequenceId, open, t)}
        <div class="efs-save-actions">
          ${this.#primary(
            p,
            action,
            t,
            asking,
            outcome.kind === 'nonce-held' ? outcome.holder.planId : undefined,
          )}
          ${
            asking
              ? html`<wa-button
                  size="s"
                  appearance="outlined"
                  class="efs-save-not-now"
                  ?disabled=${this.#busy.get() !== undefined}
                  @click=${() => this.saves.putOff(p.sequenceId)}
                  >${narrowIcon('clock', t('save.notNow'))}</wa-button
                >`
              : nothing
          }
          ${
            canStop && notice?.kind !== 'confirm-abandon'
              ? html`<wa-button
                  size="s"
                  appearance="outlined"
                  class="efs-save-stop"
                  ?disabled=${this.#busy.get() !== undefined}
                  @click=${() => this.#notice(p.sequenceId, { kind: 'confirm-abandon' })}
                  >${narrowIcon('ban', t(damaged ? 'saves.discard' : 'saves.abandon'))}</wa-button
                >`
              : nothing
          }
          ${
            done
              ? html`<wa-button
                  size="s"
                  appearance="plain"
                  class="efs-save-dismiss"
                  @click=${() => this.saves.dismiss(p.sequenceId)}
                  >${appIcon('xmark', t('saves.dismiss'))}</wa-button
                >`
              : nothing
          }
        </div>
      </div>
      ${
        this.#checkingChain.get() === p.sequenceId.toLowerCase()
          ? html`<p role="status" class="efs-save-checking-chain">${t('save.checkingChain')}</p>`
          : nothing
      }
      ${
        answered
          ? html`<p role="status">${t(answered.id, answered.values)}</p>`
          : approving
            ? html`<p role="status">${t('saves.approvePart', approving)}</p>`
            : nothing
      }
      ${
        notice?.kind === 'confirm-abandon'
          ? html`<div class="wa-stack wa-gap-xs efs-save-confirm">
              <p>${t('saves.abandonConfirm')}</p>
              <div class="wa-cluster wa-gap-xs">
                <wa-button
                  size="s"
                  variant="danger"
                  class="efs-save-abandon"
                  ?loading=${this.#busy.get() === p.sequenceId}
                  @click=${() => void this.#abandon(p)}
                  >${t(damaged ? 'saves.discard' : 'saves.abandonYes')}</wa-button
                >
                <wa-button size="s" appearance="outlined" @click=${() => this.#notice(p.sequenceId, undefined)}
                  >${t('saves.abandonNo')}</wa-button
                >
              </div>
            </div>`
          : notice?.kind === 'confirm-replace'
            ? html`<div class="wa-stack wa-gap-xs efs-save-confirm">
                <p>${t('saves.replaceConfirm')}</p>
                <div class="wa-cluster wa-gap-xs">
                  <wa-button
                    size="s"
                    variant="danger"
                    class="efs-save-replace"
                    ?loading=${this.#busy.get() === p.sequenceId}
                    @click=${() => void this.#reopen(p, true)}
                    >${t('saves.replaceYes')}</wa-button
                  >
                  <wa-button
                    size="s"
                    appearance="outlined"
                    class="efs-save-keep-unsaved"
                    @click=${() => this.#notice(p.sequenceId, undefined)}
                    >${t('saves.replaceNo')}</wa-button
                  >
                </div>
              </div>`
            : notice?.kind === 'other-account'
              ? html`<p role="alert">
                ${t('saves.otherAccount', { account: shortAccount(p.account) })}
              </p>`
              : notice?.kind === 'message'
                ? html`<p role="alert">${t(notice.id)}</p>`
                : nothing
      }
    </wa-callout>`;
  }

  override render() {
    const t = this.translator.t.bind(this.translator);
    const s = this.saves.state.get();
    if (s.status === 'LOAD_FAILED') {
      return html`<section class="efs-saves" aria-label=${t('saves.label')}>
        <wa-callout variant="danger" size="small">
          <span slot="icon">${appIcon('circle-exclamation')}</span>
          <div class="efs-save-row">
            <div class="efs-save-text"><p>${t('saves.loadFailed')}</p></div>
            <div class="efs-save-actions">
              <wa-button size="s" @click=${() => location.reload()}
                ><span slot="start">${appIcon('rotate-right')}</span>${t('outcome.retry')}</wa-button
              >
            </div>
          </div>
        </wa-callout>
      </section>`;
    }
    const elsewhere = elsewhereLines(this.saves.elsewhere.get(), this.drives ?? []);
    const listed = (s.status === 'READY' ? s.saves.length : 0) + elsewhere.length;
    const held = Math.max(0, (this.reserve ?? 0) - listed);
    if (listed === 0) {
      // Only held room: no landmark, nothing to read (a screen reader never hears an empty
      // banner), and nothing drawn in it.
      return held > 0
        ? html`<div class="wa-stack wa-gap-2xs efs-saves efs-saves-held" aria-hidden="true">
            ${this.#heldRows(held)}
          </div>`
        : nothing;
    }
    return html`<section class="wa-stack wa-gap-2xs efs-saves" aria-label=${t('saves.label')}>
      ${
        s.status === 'READY'
          ? repeat(
              s.saves,
              // Keyed: a row keeps its element (and focus, from Show) when saves are added or
              // reordered.
              (p) => p.sequenceId,
              (p) => this.#row(p, t),
            )
          : nothing
      }
      ${elsewhere.map((line) => this.#elsewhere(line, t))}
      ${this.#heldRows(held)}
    </section>`;
  }

  /**
   * Empty rows, each as tall as every row (app.css `.efs-save-row`: two lines of text and a
   * button's height, whatever the row holds): the same callout, icon and row, with no text,
   * hidden (`.efs-save-held`) and out of the accessibility tree. No live region: the shell's
   * announcer says what arrives.
   */
  #heldRows(count: number) {
    return Array.from(
      { length: count },
      () => html`<wa-callout
        variant="success"
        size="small"
        class="efs-save-held"
        aria-hidden="true"
      >
        <span slot="icon">${appIcon('circle-check')}</span>
        <div class="efs-save-row">
          <div class="efs-save-text"></div>
          <div class="efs-save-actions"></div>
        </div>
      </wa-callout>`,
    );
  }

  /**
   * Another drive's open saves, in one line (PM ruling): "N open on <chain>", a link to that drive,
   * where its banner lists them in full. Nothing here acts on them.
   */
  #elsewhere(line: ElsewhereLine, t: Translator['t']) {
    return html`<wa-callout
      variant="warning"
      size="small"
      class="efs-save-elsewhere"
      data-drive=${line.id}
    >
      <span slot="icon">${appIcon('hard-drive')}</span>
      <div class="efs-save-row">
        <div class="efs-save-text">
          <p class="efs-save-message">
            <a href=${line.route}>${t('saves.elsewhere', { count: line.open, chain: line.label })}</a>
          </p>
        </div>
        <div class="efs-save-actions"></div>
      </div>
    </wa-callout>`;
  }
}
