// The saves notifications: one Web Awesome toast item per save that needs the person or is still
// settling: "Partially saved (2 of 5) — Continue to finish", "Saved · confirming", then "Saved".
// They float over the app at the bottom inline-end corner (full width on a phone) and take no part
// in its layout: appearing, changing and going move nothing (James, 2026-12-12). Never taller than
// a third of the window; past that they scroll inside (docs/design/writes.md, "The saves
// notifications"). Continue, Send again and Stop act
// through the writer, so they need the wallet that started the save; a click with no wallet (or
// the wrong network) opens the wallet dialog instead of prompting by itself.
//
// A call that throws never reads as "nothing was sent": the SDK may have broadcast before it
// threw. The banner says it couldn't confirm yet and re-reads the journal and the ledger.

import type { Hex } from '@efs/sdk';
import type { DiscardAdvisory, EfsWriter, SequenceProgress } from '@efs/sdk/actions';
import { markEach } from '../platform/marks.ts';
import { onLocalChain } from '../platform/settings/model.ts';
import { state } from '../state/signals.ts';
import { EfsElement, html, live, nothing, repeat } from '../ui/element.ts';
import { help, helpFace } from '../ui/help.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import { appIcon } from '../ui/icons.ts';
import { pressedOnce } from '../ui/press-once.ts';
import { tRich } from '../ui/rich.ts';
import { txHashLine } from '../ui/tx-hash.ts';
import { labelParts, labelText } from '../ui/visible-text.ts';
import { type AdvisoryLine, advisoryLine, handBack } from './advisory.ts';
import { hideAllowed, hideOffers, hideWarning } from './advisory-hide.ts';
import { advisoryNote, focusAfterHide } from './advisory-note.ts';
import { DISCARD_IDLE, discardConfirm, discardHolder } from './discard.ts';
import type { DraftStore } from './drafts.ts';
import { type Drive, type ElsewhereLine, elsewhereLines } from './drives.ts';
import { faucetLine } from './faucet.ts';
import type { NetworkState } from './network-state.ts';
import { type RowNotice, rowNotice } from './row-notice.ts';
import { heldMessage, twinStanding } from './save-hold.ts';
import { noticeLines } from './save-notices.ts';
import {
  answerCopy,
  feeLine,
  finalityWait,
  goesByItself,
  holderRow,
  isFault,
  payingPress,
  pressAnswer,
  SAVED_STAYS_MS,
  type SaveAction,
  type SaveOutcome,
  saveAction,
  savedName,
  saveMessage,
  saveValues,
  sentTx,
  shownOutcome,
  thrownOutcome,
} from './save-outcome.ts';
import { needsAttention, type SavesSession } from './saves-state.ts';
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

/**
 * The custom property on the root that holds what the notifications cover of the window's bottom
 * (their block size and offset; 0 when there are none): app.css makes it the scrolling regions'
 * end padding, so focus and the last row can always be scrolled clear of them (WCAG 2.4.11).
 */
export const SAVES_INSET = '--efs-saves-inset';

/** Rows shown in full before the rest go under "N more". */
const SHOWN = 3;

/** One notification: its row, and its words for the one-line summary. */
/**
 * A change to the person's view, said here with its Undo (James, 2026-12-13: one click on a
 * row's "Remove from my view" changed every row and said nothing). Made by the shell (AppHost.lens).
 */
export interface ViewNotice {
  readonly key: string;
  readonly words: string;
  readonly icon: 'user-plus' | 'user-minus' | 'circle-info' | 'triangle-exclamation';
  /** None for a notice that only says something (an Undo refused, a change not saved). */
  readonly undo?: () => Promise<unknown>;
  /** The Undo's own words, when "Undo" alone would not say what it acts on (another network). */
  readonly undoLabel?: string;
  readonly dismiss: () => void;
}

/** How long a view notice stays (twice a Saved row's: it has an Undo to reach). */
const VIEW_NOTICE_STAYS_MS = 10_000;

interface Item {
  readonly key: string;
  readonly words: string;
  /** Needs the person (shown first in the one-line summary). */
  readonly urgent?: boolean;
  readonly view: unknown;
}

/**
 * Web Awesome's toast item removes itself from the document when hidden (its close button, a
 * timer). Rows are this element's, rendered from the saves: none may go but by a render. Its own
 * hide only (nested components' wa-hide bubble through it).
 */
function keepItem(event: Event): void {
  if (event.target === event.currentTarget) event.preventDefault();
}

/** Settling on its own or done (confirming, checking, Saved): nothing the person must do. */
function settlingAlone(p: SequenceProgress, later: ReadonlySet<string>): boolean {
  const kind = shownOutcome(p, later).kind;
  return kind === 'confirming' || kind === 'checking' || kind === 'saved';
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
  /** The row's outcome, when the caller has it already (computed once per row). */
  outcome: SaveOutcome = shownOutcome(p, later),
  /** The row draws the discarded-attempt line (saveMessage's `warned`). */
  warned = true,
): string {
  const t = translator.t.bind(translator);
  const wait = finalityWait(
    outcome,
    'network' in network ? network.network.definition.finalityMinutes : undefined,
  );
  if (wait) return t(wait.id, wait.values);
  // Saved, and what: the name its effect gives, when it has one ("Saved hello.txt").
  const name = outcome.kind === 'saved' ? savedName(p.effect) : undefined;
  if (name !== undefined) return t('save.savedName', { name: labelText(name) });
  return t(
    saveMessage(outcome, { warned }),
    saveValues(outcome, shortAccount, (id) => chainName(network, id, t), translator.locale),
  );
}

const PRIMARY: Partial<Record<SaveAction, MessageId>> = {
  continue: 'saves.continue',
  'send-again': 'saves.sendAgain',
  retry: 'saves.retry',
  reopen: 'saves.reopen',
  'send-anyway': 'saves.sendAnyway',
  discard: 'saves.discard',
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
    notice: { attribute: false },
  };
  /** The last change to the person's view, with Undo (shell.ts), shown first while it stays. */
  declare notice: ViewNotice | undefined;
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

  /** The save whose action is running (its buttons show progress). */
  #busy = state<string | undefined>(undefined);
  /** While a continued save asks the wallet: "Approve part k of N". */
  #approving = state<{ readonly part: number; readonly total: number } | undefined>(undefined);
  /** What the wallet or its node answered while this save still checks the ledger. */
  #answered = state<ReturnType<typeof answerCopy> | undefined>(undefined);
  #notices = state<ReadonlyMap<string, RowNotice>>(new Map());
  /** The row (lowercase id) whose line's "Hide this warning" is running (advisory-hide.ts). */
  #hiding = state<string | undefined>(undefined);
  /**
   * What a row's last hide met (busy, refused), by lowercase id, about one attempt: drawn in the
   * line's help only while a hide is still offered for that attempt (advisory-note.ts).
   */
  #hideSaid = state<ReadonlyMap<string, { readonly planId: Hex; readonly id: MessageId }>>(
    new Map(),
  );
  /**
   * Saves whose Continue found their record damaged (sdk-v2 a03ba84), in this tab: said as such,
   * never offered again, and Stop reads Discard (PM, 2026-11-27).
   */
  #damaged = state<ReadonlySet<string>>(new Set());
  /** The running press asked the wallet (a wallet-request event): a BUSY after it may have sent. */
  #asked = false;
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

  /**
   * One full row's block size, as last measured (0 until a row has been drawn open; the
   * shortest). Rows are one
   * height (app.css `.efs-save-row`), so one is enough to tell whether a row fits the third of the
   * window the notifications may take; when it doesn't, they collapse to one line (#cramped).
   */
  #rowBlock = state(0);
  /** The window's block size, followed: the third the notifications may take is of this. */
  #viewBlock = state(typeof innerHeight === 'number' ? innerHeight : 0);
  /**
   * Follows this element's box: its {@link SAVES_INSET} on the root (what it covers of the window's
   * bottom, for the scrolling regions' end padding), and one row's size. Measured in the observer's
   * callback, after layout, so a collapse lands before the frame is painted.
   */
  #box =
    typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(() => this.#measure());
  #onResize = () => {
    this.#viewBlock.set(innerHeight);
    this.#measure();
  };

  #measure(): void {
    const root = document.documentElement;
    const box = this.getBoundingClientRect();
    const inset = box.height > 0 ? Math.max(0, Math.ceil(innerHeight - box.top)) : 0;
    const value = `${inset}px`;
    if (root.style.getPropertyValue(SAVES_INSET) !== value)
      root.style.setProperty(SAVES_INSET, value);
    // Collapsed to one line: what its head takes of the third, so the list opened under it
    // scrolls in what is left (app.css `.efs-saves-summary .efs-saves-scroller`).
    const section = this.querySelector<HTMLElement>('.efs-saves-cramped');
    const head = section
      ?.querySelector('wa-details')
      ?.shadowRoot?.querySelector('[part~="header"]')
      ?.getBoundingClientRect();
    if (section && head && head.height > 0) {
      const value = `${Math.ceil(head.bottom - section.getBoundingClientRect().top) + 8}px`;
      if (section.style.getPropertyValue('--efs-saves-head') !== value)
        section.style.setProperty('--efs-saves-head', value);
    }
    // The shortest row drawn: every row is one height until the person presses in one (its
    // confirm or "Show all" grows it), and that must never collapse the list under their focus.
    // Rows inside a closed details measure 0: the last open measure stands.
    let height = 0;
    for (const row of this.querySelectorAll('wa-toast-item')) {
      // A row the person pressed in (a confirm, or its text opened) is measured at rest only.
      if (row.querySelector('.efs-save-confirm, .efs-discard-confirm, .efs-save-text[data-open]'))
        continue;
      // Without its "Show all" line: that line shows only while the text is cut, and the cut
      // depends on the layout this measure chooses, so counting it could flip the list between
      // its two layouts for ever.
      const more = row.querySelector('.efs-save-more')?.getBoundingClientRect().height ?? 0;
      const h = Math.ceil(row.getBoundingClientRect().height - more);
      if (h > 0 && (height === 0 || h < height)) height = h;
    }
    if (height > 0 && height !== this.#rowBlock.get()) this.#rowBlock.set(height);
  }

  /**
   * Plain "Saved" rows go by themselves after SAVED_STAYS_MS (James, 2026-12-13), each with the
   * time it has left. The clock stops while a pointer is over the notifications or focus is in
   * them, as Web Awesome's toasts pause on hover and focus (WCAG 2.2.1), and while the tab is
   * hidden (nobody has seen it yet). Web Awesome's own timer runs only inside a <wa-toast> (its
   * startTimer is internal), which these rows don't use (docs/design/writes.md): so it is kept here,
   * and each row's duration stays 0. Going is Dismiss: the session forgets the save.
   */
  #going = new Map<string, { readonly ms: number; readonly gone: () => void }>();
  #clocks = new Map<string, { left: number; since?: number; timer?: number | undefined }>();
  #pointer = false;
  #focused = false;
  #held = () => this.#pointer || this.#focused || document.visibilityState === 'hidden';
  #onPointer = (event: PointerEvent) => {
    if (
      event.type === 'pointerenter' &&
      event.pointerType !== 'mouse' &&
      event.pointerType !== 'pen'
    )
      return;
    this.#pointer = event.type === 'pointerenter';
    this.#runClocks();
  };
  #onFocus = (event: FocusEvent) => {
    this.#focused =
      event.type === 'focusin' ||
      (event.relatedTarget instanceof Node && this.contains(event.relatedTarget));
    this.#runClocks();
  };
  #onVisibility = () => this.#runClocks();

  /** Starts, stops and forgets each plain row's clock, as the rows and the pause state are now. */
  #runClocks(): void {
    const now = performance.now();
    for (const [id, clock] of this.#clocks) {
      if (this.#going.has(id)) continue;
      if (clock.timer !== undefined) clearTimeout(clock.timer);
      this.#clocks.delete(id);
    }
    for (const [id, going] of this.#going)
      if (!this.#clocks.has(id)) this.#clocks.set(id, { left: going.ms });
    const held = this.#held();
    for (const [id, clock] of this.#clocks) {
      if (held && clock.timer !== undefined) {
        clearTimeout(clock.timer);
        clock.left -= now - (clock.since ?? now);
        clock.timer = undefined;
      } else if (!held && clock.timer === undefined) {
        clock.since = now;
        clock.timer = window.setTimeout(
          () => {
            this.#clocks.delete(id);
            this.#going.get(id)?.gone();
          },
          Math.max(0, clock.left),
        );
      }
    }
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#box?.observe(this, { box: 'border-box' });
    addEventListener('resize', this.#onResize);
    this.addEventListener('pointerenter', this.#onPointer);
    this.addEventListener('pointerleave', this.#onPointer);
    this.addEventListener('focusin', this.#onFocus);
    this.addEventListener('focusout', this.#onFocus);
    document.addEventListener('visibilitychange', this.#onVisibility);
  }

  override updated(): void {
    for (const text of this.querySelectorAll('.efs-save-text')) {
      this.#overflow?.observe(text);
      markOverflow(text);
    }
    // A row's size can change with no change of this element's (inside the scroller): observed.
    for (const row of this.querySelectorAll('wa-toast-item')) this.#box?.observe(row);
    this.#runClocks();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#overflow?.disconnect();
    this.#box?.disconnect();
    removeEventListener('resize', this.#onResize);
    document.documentElement.style.removeProperty(SAVES_INSET);
    this.removeEventListener('pointerenter', this.#onPointer);
    this.removeEventListener('pointerleave', this.#onPointer);
    this.removeEventListener('focusin', this.#onFocus);
    this.removeEventListener('focusout', this.#onFocus);
    document.removeEventListener('visibilitychange', this.#onVisibility);
    for (const clock of this.#clocks.values())
      if (clock.timer !== undefined) clearTimeout(clock.timer);
    this.#clocks.clear();
  }

  /**
   * Whether one full row doesn't fit in the third of the window the notifications may take (a
   * short window, or text zoomed far: 320×256 is 400% of 1280×1024). Then they are one line, and
   * "the whole list" opens under it, scrolling inside the same third.
   */
  #cramped(): boolean {
    const row = this.#rowBlock.get();
    return row > 0 && row > this.#viewBlock.get() / 3;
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
    const go = () => {
      row.tabIndex = -1;
      row.addEventListener('blur', () => row.removeAttribute('tabindex'), { once: true });
      row.focus();
    };
    // Collapsed (one line, or among the "N more"): opened first, then focused once it shows.
    const details = row.closest<HTMLElement & { open: boolean; updateComplete: Promise<unknown> }>(
      'wa-details',
    );
    if (details && !details.open) {
      details.open = true;
      void details.updateComplete.then(go);
    } else go();
    return true;
  }

  #notice(id: string, notice: RowNotice | undefined): void {
    const next = new Map(this.#notices.get());
    if (notice) next.set(id, notice);
    else next.delete(id);
    this.#notices.set(next);
    if (notice?.kind.startsWith('confirm-')) void this.#showConfirm(id);
  }

  /**
   * A confirm before a press (Stop, Stop and save again, Discard, Replace) shows whole: its words
   * and both buttons. The list scrolls inside a third of the window, so once drawn the confirm is
   * scrolled into view there and focus moves into it, onto its safe answer (No, Keep it): a
   * keyboard or screen reader user lands on the question, and Enter never confirms by accident.
   */
  async #showConfirm(id: string): Promise<void> {
    await this.updateComplete;
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const row = [...this.querySelectorAll<HTMLElement>('.efs-save')].find(
      (r) => r.dataset.sequence?.toLowerCase() === id.toLowerCase(),
    );
    const confirm = row?.querySelector<HTMLElement>('.efs-save-confirm, .efs-discard-confirm');
    if (!confirm) return;
    confirm.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const buttons = confirm.querySelectorAll<HTMLElement>('wa-button');
    buttons[buttons.length - 1]?.focus();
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
    check = false,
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
    this.#asked = false;
    // This tab is advancing the save from here: the saves session's check leaves it alone, and
    // the call waits for a check of it already under way (client issue 181).
    return this.saves.advance(p.sequenceId, async () => {
      try {
        const writer = await this.writer.writer();
        if (!writer) return undefined;
        const next = await call(writer, p.sequenceId);
        // BUSY (sdk-v2 issues 81, 82): another call owns this save. Checked again on the normal
        // timer, never at once (advance arms it).
        const answer = pressAnswer(next, this.#asked);
        if (answer === 'busy') {
          // Nothing was asked or changed: the row keeps its view and its control. A follow-up
          // check (`check`) says nothing, as a background check doesn't.
          if (!check) this.#notice(p.sequenceId, { kind: 'message', id: 'save.busyElsewhere' });
          return next;
        }
        if (answer === 'sent-checking') {
          // What this call sent is journaled; a check settles it. Shown as sent and being
          // checked, never sent again.
          if (next.state === 'IN_FLIGHT') this.saves.track(next);
          else this.#notice(p.sequenceId, { kind: 'message', id: 'save.checking' });
          return next;
        }
        this.saves.track(next);
        return next;
      } catch (error) {
        console.error(error);
        // A damaged record: this attempt sent nothing, and the same record can't go: Discard only.
        const thrown = thrownOutcome(error);
        if (thrown.kind === 'again' && thrown.outcome.kind === 'damaged') {
          const id = p.sequenceId.toLowerCase();
          this.#damaged.set(new Set([...this.#damaged.get(), id]));
          this.#notice(p.sequenceId, undefined);
          return undefined;
        }
        // The SDK proves this call sent nothing (its fault's mayHaveSent is false: a rejected Web
        // Lock request lands here, as INVARIANT, before any write-ahead), or the save guard refused
        // it: said as it is (not sent, nothing new sent, the guard's reason), never "couldn't
        // confirm". The row stays, with its action.
        if (thrown.kind === 'again') {
          this.#notice(p.sequenceId, {
            kind: 'message',
            id: saveMessage(thrown.outcome),
            // None of these outcomes names an account or a chain; "not sent" names the SDK's code.
            values: saveValues(thrown.outcome, String, String, this.translator.locale),
          });
          void this.saves.refresh();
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
    });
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
      // A check: BUSY leaves it to the normal timer, never fired again at once.
      await this.#act(p, (writer, id) => writer.reconcileSequence(id), true);
    } finally {
      this.#checkingChain.set(undefined);
    }
  }

  /**
   * Continue, Send again, Try again; and Send anyway past an unanswered earlier request
   * (`passHold`: its planId, NONCE_IN_FLIGHT), the person's choice once they've rejected it.
   * `shown`: the advisory the row's line was drawn from, handed back as seen (client issue 188);
   * the SDK sends only when nothing at risk is missing from it, else answers ADVISORY_CHANGED.
   */
  #resume(p: SequenceProgress, shown: DiscardAdvisory | undefined, passHold?: Hex): void {
    void this.#act(p, (writer, id) => {
      markEach('efs:send');
      return writer.resume(
        id,
        handBack(
          {
            batch: this.batch ?? 'auto',
            ...(passHold ? { passHold } : {}),
            onProgress: (now, event) => {
              if (event.kind === 'wallet-request') this.#asked = true;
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
          },
          shown,
        ),
      );
    });
  }

  /**
   * Discard, pressed after the SDK's words (client issue 170): the damaged earlier record holding
   * `p`'s nonce. Never sends. BUSY keeps Discard (said once); once discarded, `p` is offered again.
   */
  async #discard(
    p: SequenceProgress,
    held: Extract<SaveOutcome, { kind: 'nonce-held' }>,
  ): Promise<void> {
    const planId = held.holder.planId;
    const holderSave = held.holder.sequenceId;
    if (this.#busy.get() !== undefined) return;
    const ready = this.writer.availability.get();
    if (ready.status !== 'READY') {
      this.dispatchEvent(new CustomEvent(REQUEST_WALLET_EVENT, { bubbles: true, composed: true }));
      return;
    }
    if (ready.account.toLowerCase() !== p.account.toLowerCase()) {
      this.#notice(p.sequenceId, { kind: 'other-account' });
      return;
    }
    this.#busy.set(p.sequenceId);
    try {
      // Claimed through the record, as every press is: the save whose lock the discard takes (the
      // holder's, when the refusal named one), and this one; this tab's check then leaves both
      // alone, so it can't answer the press BUSY.
      const answer = await this.saves.advance(holderSave ?? p.sequenceId, async (known) => {
        known(p.sequenceId);
        const writer = await this.writer.writer();
        return writer ? discardHolder(writer, planId) : undefined;
      });
      if (answer?.status === 'busy') {
        this.saves.checkLater(p.sequenceId);
        this.#notice(p.sequenceId, { kind: 'message', id: 'save.busyElsewhere' });
      } else if (answer) {
        // The listing below decides the row, from the SDK alone: abandon-only when this save's
        // own part was discarded; otherwise the same save, sent again by the person's press, under
        // the advisory's line (the listing carries it, in every tab and after a reload); or the
        // ordinary hold when refused.
        this.#notice(p.sequenceId, undefined);
      }
    } catch (error) {
      console.error(error);
      this.#notice(p.sequenceId, { kind: 'message', id: 'save.unconfirmed' });
    } finally {
      this.#busy.set(undefined);
    }
    // The rows follow the SDK's answers, read from the journal (nothing sent, no chain read): this
    // save's own DISCARDED when its part was the holder, and the holder's save's when another's.
    void this.saves.refresh({ settle: false });
  }

  /**
   * "Hide this warning", pressed in a row's line help for one discarded attempt (client issue 188).
   * Never sends. Done: the saves are listed again from the journal, and the row's line is the
   * advisory the SDK lists next (never patched here); other tabs see it at their next listing.
   * Busy or refused: said in the help, and the line stays. Offered only while the row's account
   * is the connected one on this network; never a wallet request or Connect (Codex): if that
   * drifted by the press, the help says so, and nothing is asked, hidden or sent.
   */
  async #hide(p: SequenceProgress, planId: Hex): Promise<void> {
    const id = p.sequenceId.toLowerCase();
    if (this.#hiding.get() !== undefined || this.#busy.get() !== undefined) return;
    const say = (said: MessageId) =>
      this.#hideSaid.set(new Map(this.#hideSaid.get()).set(id, { planId, id: said }));
    if (!hideAllowed(this.writer.availability.get(), p.account)) {
      say('save.hideDrifted');
      return;
    }
    const next = new Map(this.#hideSaid.get());
    next.delete(id);
    this.#hideSaid.set(next);
    this.#hiding.set(id);
    let said: MessageId | undefined;
    try {
      // Claimed through the save, as every press is: this tab's check of it leaves the account's
      // lock alone meanwhile, so it can't answer the press BUSY.
      const done = await this.saves.advance(p.sequenceId, async () => {
        const writer = await this.writer.writer();
        if (
          writer === undefined ||
          !hideAllowed(this.writer.availability.get(), p.account) ||
          !hideAllowed(this.writer.availability.get(), writer.account)
        ) {
          return { said: 'save.hideDrifted' as const };
        }
        return hideWarning(writer, planId, true);
      });
      said = done?.said;
    } catch (error) {
      console.error(error);
      said = 'save.hideFailed';
    } finally {
      this.#hiding.set(undefined);
    }
    if (said !== undefined) {
      say(said);
      return;
    }
    await this.saves.refresh({ settle: false });
    await this.updateComplete;
    const row = [...this.querySelectorAll<HTMLElement>('.efs-save')].find(
      (r) => r.dataset.sequence?.toLowerCase() === id,
    );
    focusAfterHide(row, row?.querySelector<HTMLElement>('.efs-save-actions wa-button'));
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
    shown?: DiscardAdvisory,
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
            : action === 'discard'
              ? 'efs-save-discard'
              : 'efs-save-continue'
      }
      ?loading=${this.#busy.get() === p.sequenceId}
      .disabled=${live(this.#busy.get() !== undefined)}
      @click=${(e: Event) => {
        if (action === 'discard') {
          // Bound to the holder it was opened for: a listing that changes the hold drops it.
          if (passHold) this.#notice(p.sequenceId, { kind: 'confirm-discard', planId: passHold });
          return;
        }
        if (action === 'reopen') void this.#reopen(p);
        else this.#resume(p, shown, action === 'send-anyway' ? passHold : undefined);
        // Busy with this save means the press started it (#act claims before it awaits).
        if (this.#busy.get() === p.sequenceId) pressedOnce(e);
      }}
      >${t(label)}</wa-button
    >`;
  }

  /** The explanation behind a help button, for the rows that need one (quiet UI). */
  #about(p: SequenceProgress, kind: string, t: Translator['t']) {
    const id = p.sequenceId.toLowerCase();
    if (kind === 'unresolved')
      return help(
        t,
        `efs-help-unresolved-${id}`,
        t('save.unresolvedAbout'),
        html`<p>${t('save.unresolvedHelp')}</p>`,
      );
    if (kind === 'no-cross-context')
      return help(
        t,
        `efs-help-no-cross-${id}`,
        t('save.noCrossContextAbout'),
        html`<p>${t('save.noCrossContextHelp')}</p>`,
      );
    return nothing;
  }

  /** "Check wallet activity": where to look, and from when (the save's first recorded time). */
  #checkWallet(p: SequenceProgress, t: Translator['t']) {
    const at = this.saves.started.get().get(p.sequenceId.toLowerCase());
    const account = shortAccount(p.account);
    const words =
      at === undefined
        ? t('save.checkWalletHowNoTime', { account })
        : t('save.checkWalletHow', {
            account,
            started: new Intl.DateTimeFormat(this.translator.locale, {
              dateStyle: 'medium',
              timeStyle: 'short',
            }).format(at),
          });
    return helpFace(
      `efs-check-wallet-${p.sequenceId.toLowerCase()}`,
      t('saves.checkWallet'),
      html`<p>${words}</p>`,
      'top',
    );
  }

  #row(p: SequenceProgress, t: Translator['t']) {
    const later = this.saves.later.get();
    // Computed once, and passed on as is.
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
    const kept = this.#notices.get().get(p.sequenceId);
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
    const shown = this.saves.advisories.get().get(p.sequenceId.toLowerCase());
    const message = damaged
      ? t('save.damaged')
      : standing
        ? t(heldMessage(standing, local))
        : // The words point at the line only while one shows (saveMessage's `warned`). They differ
          // only after ADVISORY_CHANGED, whose press (Send again, Continue) always pays and has no
          // Discard confirm, so its line is exactly advisoryLine(shown), as `warn` below.
          describeSave(
            p,
            this.network,
            this.translator,
            later,
            outcome,
            advisoryLine(shown) !== undefined,
          );
    // UNRESOLVED (sdk-v2 issue 81): the fee line on every such row, before any press; "Stop and
    // save again" beside Stop when the person's edit is kept here.
    const unresolved = outcome.kind === 'unresolved';
    // A discarded save (abandon-only) whose edit this tab holds: "Stop and save again" too, a new
    // save, with the fee line above it (client-answers.md, the damaged holder's discard).
    const editKept = this.saves.draftOf(p.sequenceId) !== undefined;
    const againDraft = (unresolved || outcome.kind === 'discarded') && editKept;
    // Nothing is in flight in these states, so stopping is allowed (the SDK refuses otherwise).
    // A funds refusal is in flight too (Send again resends it): the SDK refuses to stop it.
    const canStop = !done && !settling && outcome.kind !== 'abandoned' && outcome.kind !== 'funds';
    // The one notice this row draws, from its state now (row-notice.ts): a confirm opened for an
    // earlier state of the row (a listing moved it, another tab acted) is dropped, never drawn,
    // and the row's own action and line come back. The warning, the primary action and the
    // confirm below all read this one value.
    const notice = rowNotice(kept, {
      outcome,
      action: asking ? 'continue' : action,
      canStop,
      againDraft,
    });
    if (kept !== undefined && notice === undefined) {
      const id = p.sequenceId;
      queueMicrotask(() => {
        if (this.#notices.get().get(id) === kept) this.#notice(id, undefined);
      });
    }
    // The one fee line: above the actions, or inside the open confirm of its press (feeLine).
    const line = feeLine(outcome, editKept, notice?.kind);
    const feeAt = line?.at;
    const feeWords = line ? html`<p class="efs-save-second-fee">${t(line.id)}</p>` : nothing;
    // The discarded-attempt line (client issue 188) above a paying press, from the advisory the
    // save last carried; the press hands that same advisory back. A row with the fee line has no
    // paying press (Stop, Stop and save again), so the two never meet.
    const warn: AdvisoryLine | undefined =
      payingPress(asking ? 'continue' : action) && notice?.kind !== 'confirm-discard'
        ? advisoryLine(shown)
        : undefined;
    // The ask block (fee line or the advisory's line, Check wallet activity, help) shows while it
    // holds something.
    const fee = feeAt === 'row' || (feeAt === 'confirm' && unresolved) || warn !== undefined;
    const about = this.#about(p, outcome.kind, t);
    const approving = this.#busy.get() === p.sequenceId ? this.#approving.get() : undefined;
    const answered = this.#busy.get() === p.sequenceId ? this.#answered.get() : undefined;
    // Saved with nothing more to say or ask: it goes by itself (#runClocks).
    const asked =
      notice !== undefined ||
      answered !== undefined ||
      approving !== undefined ||
      holder !== undefined ||
      damaged ||
      standing !== undefined ||
      action !== undefined ||
      this.#checkingChain.get() === p.sequenceId.toLowerCase();
    if (goesByItself(outcome, { notices: noticeLines(p.notices).length, asked }))
      this.#going.set(p.sequenceId, {
        ms: SAVED_STAYS_MS,
        gone: () => this.saves.dismiss(p.sequenceId),
      });
    return html`<wa-toast-item
      variant=${variant}
      size="s"
      duration="0"
      class="efs-save"
      @wa-hide=${keepItem}
      data-outcome=${outcome.kind}
      data-sequence=${p.sequenceId}
      role="group"
      aria-labelledby=${`efs-save-${p.sequenceId}`}
    >
      <span slot="icon"
        >${appIcon(variant === 'success' ? 'circle-check' : 'triangle-exclamation')}</span
      >
      <div
        class=${[
          'efs-save-row',
          fee ? 'efs-save-row-ask' : '',
          about !== nothing && !fee ? 'efs-save-row-about' : '',
        ]
          .filter(Boolean)
          .join(' ')}
      >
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
        ${
          // The row's help, beside its message box (or, on a row that asks, at the end of the ask,
          // right above the actions): never inside the clamped text.
          about !== nothing && !fee ? html`<div class="efs-save-about">${about}</div>` : nothing
        }
        ${this.#more(p.sequenceId, open, t)}
        ${
          // UNRESOLVED: the fee line, right above (or, where the banner is wide, before) the
          // actions, outside the text's clamp: seen before any press (PM, 2026-12-19).
          fee
            ? html`<div class="efs-save-ask">
                ${
                  feeAt === 'row'
                    ? feeWords
                    : advisoryNote(t, warn, p.sequenceId.toLowerCase(), false, {
                        offers: hideOffers(shown),
                        allowed: hideAllowed(this.writer.availability.get(), p.account),
                        working: this.#hiding.get() !== undefined,
                        said: this.#hideSaid.get().get(p.sequenceId.toLowerCase()),
                        locale: this.translator.locale,
                        hide: (planId) => void this.#hide(p, planId),
                      })
                }
                ${unresolved ? this.#checkWallet(p, t) : nothing}${about}
              </div>`
            : nothing
        }
        <div class="efs-save-actions">
          ${this.#primary(
            p,
            // Discard's confirm stands in for it while open, as Stop's does.
            notice?.kind === 'confirm-discard' ? undefined : action,
            t,
            asking,
            outcome.kind === 'nonce-held' ? outcome.holder.planId : undefined,
            shown,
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
            againDraft && notice?.kind !== 'confirm-stop-again'
              ? html`<wa-button
                  size="s"
                  appearance="outlined"
                  class="efs-save-stop-again"
                  ?disabled=${this.#busy.get() !== undefined}
                  @click=${() => this.#notice(p.sequenceId, { kind: 'confirm-stop-again' })}
                  >${t('saves.stopSaveAgain')}</wa-button
                >`
              : nothing
          }
          ${
            // Stop stays beside "Stop and save again" (UNRESOLVED, discarded): someone who found
            // in their wallet that the part landed wants to stop, not save again.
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
          : notice?.kind === 'confirm-stop-again'
            ? html`<div class="wa-stack wa-gap-xs efs-save-confirm">
                <p>${t('saves.stopSaveAgainConfirm')}</p>
                ${feeAt === 'confirm' ? feeWords : nothing}
                <div class="wa-cluster wa-gap-xs">
                  <wa-button
                    size="s"
                    variant="danger"
                    class="efs-save-stop-again-yes"
                    ?loading=${this.#busy.get() === p.sequenceId}
                    @click=${() => void this.#reopen(p)}
                    >${t('saves.stopSaveAgain')}</wa-button
                  >
                  <wa-button size="s" appearance="outlined" @click=${() => this.#notice(p.sequenceId, undefined)}
                    >${t('saves.abandonNo')}</wa-button
                  >
                </div>
              </div>`
            : notice?.kind === 'confirm-discard' && outcome.kind === 'nonce-held'
              ? discardConfirm(
                  t,
                  { ...DISCARD_IDLE, asking: true, working: this.#busy.get() === p.sequenceId },
                  {
                    keep: () => this.#notice(p.sequenceId, undefined),
                    discard: () => void this.#discard(p, outcome),
                  },
                )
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
                    ? html`<p role="alert">${t(notice.id, notice.values)}</p>`
                    : nothing
      }
    </wa-toast-item>`;
  }

  override render() {
    this.#going = new Map();
    const t = this.translator.t.bind(this.translator);
    const s = this.saves.state.get();
    if (s.status === 'LOAD_FAILED') {
      return this.#layout(
        [
          {
            key: 'load-failed',
            words: t('saves.loadFailed'),
            view: html`<wa-toast-item
              variant="danger"
              size="s"
              duration="0"
              class="efs-saves-failed"
              @wa-hide=${keepItem}
            >
              <span slot="icon">${appIcon('circle-exclamation')}</span>
              <div class="efs-save-row">
                <div class="efs-save-text"><p>${t('saves.loadFailed')}</p></div>
                <div class="efs-save-actions">
                  <wa-button size="s" @click=${() => location.reload()}
                    ><span slot="start">${appIcon('rotate-right')}</span>${t('outcome.retry')}</wa-button
                  >
                </div>
              </div>
            </wa-toast-item>`,
          },
        ],
        t,
      );
    }
    const later = this.saves.later.get();
    const saves = s.status === 'READY' ? s.saves : [];
    const notice = this.notice;
    if (notice) this.#going.set(notice.key, { ms: VIEW_NOTICE_STAYS_MS, gone: notice.dismiss });
    const items: Item[] = [
      ...(notice
        ? [{ key: notice.key, words: notice.words, view: this.#viewNotice(notice, t) }]
        : []),
      // Newest first (saves-state.ts).
      ...saves.map((p) => ({
        key: p.sequenceId,
        words: describeSave(
          p,
          this.network,
          this.translator,
          later,
          undefined,
          advisoryLine(this.saves.advisories.get().get(p.sequenceId.toLowerCase())) !== undefined,
        ),
        urgent: needsAttention(p) && !settlingAlone(p, later),
        view: this.#row(p, t),
      })),
      ...elsewhereLines(this.saves.elsewhere.get(), this.drives ?? []).map((line) => ({
        key: `elsewhere:${line.id}`,
        words: t('saves.elsewhere', { count: line.open, chain: labelText(line.label) }),
        view: this.#elsewhere(line, t),
      })),
    ];
    if (items.length === 0) return nothing;
    return this.#layout(items, t);
  }

  /**
   * The notifications, laid out in their third of the window: every row, with its buttons, as
   * long as there are at most {@link SHOWN} and one fits; past {@link SHOWN}, the newest and "N
   * more" (a details) for the rest; where one row doesn't fit, one line (a details summarising the
   * most urgent) with the whole list under it. A labelled region, not a live one: the shell's
   * announcers say what changes (shell.ts #say).
   */
  #layout(items: readonly Item[], t: Translator['t']) {
    const list = (rows: readonly Item[]) =>
      repeat(
        rows,
        // Keyed: a row keeps its element (and focus, from Show) when saves are added or reordered.
        (item) => item.key,
        (item) => item.view,
      );
    if (this.#cramped()) {
      const top = items.find((item) => item.urgent) ?? items[0];
      const others = items.length - 1;
      return html`<section class="efs-saves efs-saves-cramped" aria-label=${t('saves.label')}>
        <wa-details class="efs-saves-summary" appearance="filled-outlined">
          <span slot="summary" class="efs-saves-line"
            ><span class="efs-saves-line-words">${top?.words}</span>${
              others > 0
                ? html`<span class="efs-saves-line-more">${t('saves.more', { count: others })}</span>`
                : nothing
            }</span
          >
          <wa-scroller orientation="vertical" class="efs-saves-scroller">
            <div class="wa-stack wa-gap-2xs">${list(items)}</div>
          </wa-scroller>
        </wa-details>
      </section>`;
    }
    const shown = items.slice(0, SHOWN);
    const rest = items.slice(SHOWN);
    return html`<section class="efs-saves" aria-label=${t('saves.label')}>
      <wa-scroller orientation="vertical" class="efs-saves-scroller">
        <div class="wa-stack wa-gap-2xs">
          ${list(shown)}
          ${
            rest.length > 0
              ? html`<wa-details
                  class="efs-saves-more"
                  appearance="filled-outlined"
                  summary=${t('saves.more', { count: rest.length })}
                >
                  <div class="wa-stack wa-gap-2xs">${list(rest)}</div>
                </wa-details>`
              : nothing
          }
        </div>
      </wa-scroller>
    </section>`;
  }

  /** "Removed Hal Finney from your view." with Undo and ×, one row as a Saved row is. */
  #viewNotice(notice: ViewNotice, t: Translator['t']) {
    return html`<wa-toast-item
      variant="neutral"
      size="s"
      duration="0"
      class="efs-save efs-view-notice"
      @wa-hide=${keepItem}
      role="group"
      aria-labelledby=${`efs-notice-${notice.key}`}
    >
      <span slot="icon">${appIcon(notice.icon)}</span>
      <div class="efs-save-row">
        <div class="efs-save-text">
          <p class="efs-save-message"><span id=${`efs-notice-${notice.key}`}>${notice.words}</span></p>
        </div>
        <div class="efs-save-actions">
          ${
            notice.undo
              ? html`<wa-button
                  size="s"
                  appearance="outlined"
                  class="efs-view-undo"
                  @click=${() => void notice.undo?.()}
                  >${notice.undoLabel ?? t('lens.undo')}</wa-button
                >`
              : nothing
          }
          <wa-button
            size="s"
            appearance="plain"
            class="efs-save-dismiss"
            @click=${() => notice.dismiss()}
            >${appIcon('xmark', t('saves.dismiss'))}</wa-button
          >
        </div>
      </div>
    </wa-toast-item>`;
  }

  /**
   * Another drive's open saves, in one line (PM ruling): "N open on <chain>", a link to that drive,
   * where its banner lists them in full. Nothing here acts on them.
   */
  #elsewhere(line: ElsewhereLine, t: Translator['t']) {
    return html`<wa-toast-item
      variant="warning"
      size="s"
      duration="0"
      class="efs-save-elsewhere"
      data-drive=${line.id}
      @wa-hide=${keepItem}
    >
      <span slot="icon">${appIcon('hard-drive')}</span>
      <div class="efs-save-row">
        <div class="efs-save-text">
          <p class="efs-save-message">
            <a href=${line.route}
              >${tRich(t, 'saves.elsewhere', { count: line.open, chain: labelParts(line.label) })}</a
            >
          </p>
        </div>
        <div class="efs-save-actions"></div>
      </div>
    </wa-toast-item>`;
  }
}
