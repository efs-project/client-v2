// One poll at a place (poll-model.ts): the poll type's Selected item (data-types.ts). Top to bottom
// (slice 2, the voting case's mockup; the pane draws the entry's name and kind above it): the
// question with the gate's mark (Test) beside it, one sentence of what the winner does; what a
// vote came to ("Your vote is counted", then what it did: the front page's line brings the Wiki
// forward); the choices as large rows with their tally (poll-choices.ts), the total and a tie's
// line; the person's own part; "About this poll" (who asked, who can vote in full, where it is
// counted, standing, the vote's transaction: the jargon lives there only); then the Discussion. The same
// element shows a setting poll (the look, the front page) and a plain poll (polls.ts): only a
// setting poll (`decides`) has a winner that leaves it; a plain poll changes nothing.
//
// - Reads nothing until the folder has a poll entry; the integration loads only then.
// - A setting poll's outcome (the SDK's winner: with no votes the first choice listed, on a tie
//   the earliest listed of those tied; or that it failed) is handed to the Governance pane (`onOutcome`), which hands it to the
//   Wiki: the revision of its view settings file (the look) or of its front page, with its label.
//   The Wiki reads the settings and applies the theme inside the folder's own area
//   (folder-view.ts), and shows the front page in place of the README.
// - A vote is one plain call outside the save journal (the SDK's planVote, then sendVote with the
//   wallet, once, after the person reviewed it with its cost). Voting is off while a vote is in
//   flight, and until the count shows this account's requested change. Never resent by a read.
// - "Verify with Humanode" is a plain link to the app the SDK lists for this chain, opened only by
//   the person's click; this page never contacts it.
// - A refused or unknown eligibility is read again by "Check again" and when the person comes back
//   to the page (PM 2026-12-10). Such a re-read only ever replaces the poll shown with a newer one
//   it read in full: a failed one keeps what is shown (the winner and its theme too); one finishing
//   while a vote is planned, reviewed or sent is dropped and done again once that ends unsent.
// - A poll counted on another network (James 2026-12-08: the library on Testnet 5, its votes on
//   Humanode mainnet) is read there with a count reader made from the person's RPC list for it
//   (efs.config.json `countNetworks`, Settings), with no wallet. Voting there asks the wallet to
//   switch to that network first (a second prompt, a third if it must add it; said in the review;
//   poll-switch.ts); the wallet is left there. The vote goes where it was planned and reviewed
//   (the plan keeps its count network and reader), and only while that poll is still shown.
// - Who asked: the poll's publisher (OpenedPoll.author: the principal that published the poll's
//   revision, the one its id uses), name and verified-human mark (human-mark.ts) from that same
//   account; the mark only when the gate is VERIFIED_HUMANS, read on the poll's count chain
//   through its own reader. When the place's entry is by another account (it adopted the poll),
//   one more line says "Shown here by" that account (askedBy, poll-model.ts).

import type { Efs, Lens } from '@efs/sdk';
import type { FileRef, ParentRef } from '@efs/sdk/files';
import type {
  CountReader,
  GateLabel,
  OpenedPoll,
  VotePlan,
  VotePlanResult,
  VoteSendResult,
} from '@efs/sdk/integrations/biomapper';
import { link } from '@efs/sdk/links';
import { formatRealmRoute } from '../../boot/route.ts';
import { markEach } from '../../platform/marks.ts';
import type { EffectiveCountNetwork } from '../../platform/settings/model.ts';
import type { AppHost } from '../../shell/apps.ts';
import type { CallWallet } from '../../shell/writer-state.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import { help, helpFace } from '../../ui/help.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { person } from '../../ui/person-element.ts';
import { shownValues, tRich } from '../../ui/rich.ts';
import { shortHash, txHashLine } from '../../ui/tx-hash.ts';
import { freeParts, labelParts, visible } from '../../ui/visible-text.ts';
import { HumanMarks, humanSourceOf, sdkHumanCheck } from './human-mark.ts';
import { humanMark, type MarkContext } from './human-mark-view.ts';
import { lensToggle } from './lens-toggle.ts';
import { onPageReturn } from './page-return.ts';
import { placeAndOpen, placeStillSelects, placeToCheck } from './place-settings.ts';
import { choicesView, namedChoice, tellView, toldLabel, valueView } from './poll-choices.ts';
import { POLL_COUNTED_EVENT, type PollCounts } from './poll-counts.ts';
import { markContent, markFace } from './poll-mark.ts';
import {
  askedBy,
  type Ballot,
  type BiomapperModule,
  ballotOf,
  basisForCount,
  countedOn,
  countNetworkName,
  countsKnown,
  type Elsewhere,
  elsewhereOf,
  gateCopy,
  gateSentence,
  loadBiomapper,
  maySendVote,
  mayStillVote,
  nextOutcome,
  onHumanodeMainnet,
  outcomeGoes,
  type PollView,
  pollFacts,
  pollNotice,
  type ReviewWhat,
  readerConfigs,
  reflectsVote,
  reviewWhat,
  rulesLine,
  type SendOutcome,
  type SettingOutcome,
  sameBallot,
  sameOutcome,
  sendOutcome,
  sendsWherePlanned,
  shownCoins,
  totalLine,
  viewOfOpen,
  voterFor,
  voterOffer,
} from './poll-model.ts';
import { deploymentKey, type Pressed, planStands, pressedOn, pressStands } from './poll-press.ts';
import { walletOnCountChain } from './poll-switch.ts';
import { effectLine, type TallyChoice, tallyOf, tieLine } from './poll-tally.ts';
import { choiceTells } from './poll-tell.ts';
import { type PollDecides, pollWords, setsNothingYet, settingPoll } from './polls.ts';
import { reviewDetails } from './public-line.ts';
import type { ThreadSourceLoader } from './thread-source.ts';
import {
  attemptId,
  browserClaims,
  type ClaimState,
  type ClaimStore,
  type ClaimsBefore,
  chainWentBack,
  claimedAlready,
  claimKey,
  claimMismatch,
  countedAboveHead,
  memoryForgotten,
  refusedClear,
  type SeenClaim,
  type StoredClaim,
  seenClaim,
  seenTarget,
  stillSeen,
  type TakeResult,
  type VoteClaim,
} from './vote-claim.ts';
import { authorWho } from './who.ts';

/**
 * A reviewed plan, with where it is counted as it was when planned (the count network and its
 * reader): the send uses these, never the view shown by then (a Settings edit re-reads it).
 */
interface Planned {
  readonly result: Extract<VotePlanResult, { status: 'PLANNED' }>;
  /** The poll's subject the plan is for. */
  readonly subject: string;
  /** The ballot the person reviewed: checked again against a fresh read before the wallet. */
  readonly ballot: Ballot;
  /** The gate label the review showed: a vote goes only on that same, known label (mayStillVote). */
  readonly gate: GateLabel['label'];
  readonly elsewhere: Elsewhere | undefined;
  /**
   * What the review says it does (reviewWhat), made once from the poll the plan was made from (the
   * ballot above), never from a later read: a same-caption choice's tell comes from that revision.
   */
  readonly what: ReviewWhat;
}

// In memory for this tab, across panel changes. A second click or an old tally must not
// release a paid action. A page reload still requires checking the wallet's history.
interface PendingVote {
  readonly plan: VotePlan;
  readonly floor: bigint;
  readonly outcome: SendOutcome;
  readonly receipt: Extract<VoteSendResult, { status: 'COMMITTED' }> | undefined;
  readonly network: string | undefined;
  readonly before: number | undefined;
  readonly sending?: true;
  /** This attempt's id in the browser's claim (vote-claim.ts): read back, that entry goes. */
  readonly claim?: string;
}
const PENDING = new WeakMap<AppHost['saving'], Map<string, PendingVote>>();
// A response may arrive after the panel that asked for it has gone away.
const replies = new EventTarget();
const voteKey = (chain: number, poll: string, account: string) =>
  `${chain}:${poll}:${account.toLowerCase()}`;

// The browser's claims on votes in flight (vote-claim.ts, in IndexedDB): what PENDING can't cover,
// a reload and the site's other tabs. None on a shared gateway origin (whose storage other sites
// share, as boot/main.ts withholds `efs-wallet` there): with no store no claim can be taken, so no
// vote is sent.
let CLAIMS: ClaimStore | undefined;
function claimsFor(host: AppHost): ClaimStore | undefined {
  if (host.saving.hosting.shared) return undefined;
  CLAIMS ??= browserClaims(window);
  return CLAIMS;
}

/**
 * Whether a claim was shown: held, or a value this page can't read. A vote seen counted is not one
 * (it locks nothing and is never "may still be waiting"; a test network reset below it is said by
 * #countedReset instead).
 */
const claimShownIn = (state: ClaimState): boolean =>
  state.kind === 'held' || state.kind === 'unreadable';

/** What is said when a planned vote may not go (mayStillVote, the place check): nothing was sent. */
const MAY_SAID: Record<
  Exclude<ReturnType<typeof mayStillVote>, 'send'> | 'place-changed',
  MessageId
> = {
  changed: 'files.poll.refreshToVote',
  'not-eligible': 'files.poll.notEligibleNow',
  'gate-unknown': 'files.poll.gateUnknownNow',
  'place-changed': 'files.poll.placeChanged',
  unpinned: 'files.poll.refreshToVote',
};

/** What a press that no longer stands says (pressStands; nothing was planned or sent). */
const STANDS_SAID: Record<Exclude<ReturnType<typeof pressStands>, 'carry'>, MessageId> = {
  changed: 'files.poll.pressAgain',
  refresh: 'files.poll.refreshToVote',
  'gate-unknown': 'files.poll.gateUnknownNow',
  'not-eligible': 'files.poll.notEligibleNow',
  already: 'files.poll.unchanged.vote',
  'no-vote': 'files.poll.unchanged.retract',
};

/** What a take that didn't succeed says (nothing was sent). */
const TAKE_SAID: Record<Exclude<TakeResult, 'taken'>, MessageId> = {
  held: 'files.poll.claimed',
  behind: 'files.poll.claimBehind',
  failed: 'files.poll.claimFailed',
  missing: 'files.poll.claimNoStore',
  blocked: 'files.poll.claimBlocked',
  timeout: 'files.poll.claimSlow',
};

/** Counts poll elements, for unique heading ids. */
let polls = 0;

/** "Check again" for the eligibility: what its line says (role=status, polite). */
type Recheck = 'idle' | 'checking' | 'same' | 'canVote' | 'cannotVote' | 'failed';

/** A refusal said by the last plan: cleared when a re-read finds the eligibility changed. */
const REFUSALS: readonly MessageId[] = ['files.poll.you.notEligible', 'files.poll.refused'];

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
      /** The vote's transaction, once the wallet answered one (sdk-v2 9130aa8). */
      readonly txHash?: string;
      /**
       * A counted vote (or take-back), read back: the leader when it was sent. The panel then says
       * what it did ("The front page is now …"), from the read that followed it.
       */
      readonly effectFrom?: number;
      /** Drop an observed effect when a later read no longer supports it. */
      readonly observed?: Pick<PendingVote, 'plan' | 'floor'> & { winner: number };
    };

/** Sent on `document` by the Selected item's panel each time it has read its poll. */
const POLL_READ_EVENT = 'efs-poll-read';
interface PanelRead {
  readonly subject: string;
  readonly author: string;
  readonly view: Extract<PollView, { phase: 'shown' }>;
}

/**
 * Polls the Selected item's panel shows (by file subject; how many panels): the place's hidden
 * setting reader leaves their returns to the panel. Page state, like the DOM it mirrors.
 */
const SHOWN_IN_PANEL = new Map<string, number>();

/**
 * The deployment each opened poll was read through (deploymentKey of the SDK its read used), set
 * as #read and #reread land. A Vote or Take-back button is stamped with this, never with the SDK
 * the element holds at the redraw: a poll read through one deployment is never pressed as
 * another's. A poll shown with none here (the send's last check, which this doesn't touch) takes
 * the one the poll before it was read through, only while the SDK in hand is still of that one
 * (#settle); else a press on it asks for a refresh.
 */
const READ_THROUGH = new WeakMap<OpenedPoll, string | undefined>();
const readThrough = (view: PollView, efs: Efs): void => {
  if (view.phase === 'shown') READ_THROUGH.set(view.poll, deploymentKey(efs.deployment));
};

export class EfsFilesPoll extends EfsElement {
  static override properties = {
    host: { attribute: false },
    efs: { attribute: false },
    file: { attribute: false },
    lens: { attribute: false },
    name: { attribute: false },
    nameOf: { attribute: false },
    shownBy: { attribute: false },
    decides: { attribute: false },
    onOutcome: { attribute: false },
    showWiki: { attribute: false },
    counts: { attribute: false },
    folder: { attribute: false },
    threads: { attribute: false },
  };
  declare host: AppHost;
  declare efs: Efs | undefined;
  /** The poll's entry at the place. */
  declare file: FileRef | undefined;
  /** The Lens the poll is read in (pollLens: at a shared path, its own author's). */
  declare lens: Lens | undefined;
  /** The entry's name at the place ("lunch.poll.json"): a plain poll is called by it. */
  declare name: string | undefined;
  /** How the Governance pane names a principal (askerName): one call, for the names branch. */
  declare nameOf: ((principal: string) => string) | undefined;
  /** Whose entry at the place shows this poll (PlacePoll.author): said when not the publisher. */
  declare shownBy: string | undefined;
  /** The setting the poll's winner is (polls.ts SETTING_POLLS); undefined: nothing (plain). */
  declare decides: PollDecides | undefined;
  /**
   * A setting poll's outcome, for its consumer: its winner, or that it failed (poll-model.ts).
   * `mine`: read right after this person's own vote, change or take-back (the only change that
   * may bring the Wiki forward); a re-read nobody here caused (focus, another window) is not.
   */
  declare onOutcome: ((outcome: SettingOutcome | undefined, mine: boolean) => void) | undefined;
  /** Brings the Wiki pane forward and focuses it (a front-page poll's "The front page is now …"). */
  declare showWiki: (() => void) | undefined;
  /** The place's shared poll read (poll-counts.ts): told the question this panel opened. */
  declare counts: PollCounts | undefined;
  /** The place the poll is at: a shared path's poll has its comment thread below it (thread.ts). */
  declare folder: ParentRef | undefined;
  declare threads: ThreadSourceLoader | undefined;

  #view = state<PollView>({ phase: 'none' });
  /** The poll's marks as last shown, for its thread (#thread). */
  #threadAt: { readonly mark: MarkContext | undefined } | undefined;
  #action = state<Action>({ phase: 'idle' });
  #mod: BiomapperModule | undefined;
  /** The full read in flight (first read, Try again, after a vote, another poll or voter). */
  #run: AbortController | undefined;
  /** The eligibility re-read in flight ("Check again", or back on the page): one at a time. */
  #soft: AbortController | undefined;
  /** A vote's receipt wait (sendVote's signal): ended when the person leaves the poll. */
  #sending: AbortController | undefined;
  /** A re-read was dropped for a vote in progress: done once that ends with nothing sent. */
  #rereadAfter = false;
  #recheck = state<Recheck>('idle');
  /** Bumped when the claims change (here, or in another tab): what reads them draws again. */
  #claimTick = state(0);
  /** The claim store this connection follows (its changes re-render, and may unlock). */
  #subscribed: ClaimStore | undefined;
  /** The recovery's confirm dialog is open ("Vote again anyway…"). */
  #recovering = state(false);
  /** "Allow another vote" pressed in the recovery's dialog: done once it has closed. */
  #recoverConfirmed = false;
  /** The entry the person saw when they opened the recovery: only it may be cleared at confirm. */
  #recoverSeen: SeenClaim | undefined;
  /** That entry as it was read then (undefined: unreadable), shown in the dialog. */
  #recoverClaim: StoredClaim | undefined;
  /** A setting poll's read failed for now: the last winner is kept and shown (keepsLastWinner). */
  #stale = state(false);
  /** What the last read was for: the poll, the voter, the count RPCs and the Lens (its principals). */
  #readKey: string | undefined;
  /** "Vote" pressed in the review: sent once the dialog has closed (never while it is open). */
  #confirmed: Planned | undefined;
  /** The button that opened the review: focus goes back to it when the dialog closes. */
  #trigger: HTMLElement | undefined;
  /** The count readers, made once per RPC list in effect (readerConfigs' key). */
  #readers: readonly CountReader[] = [];
  #readersKey = '[]';
  /** Verified-human marks, made once the integration is loaded; kept while the element lives. */
  #marks: HumanMarks | undefined;
  /** The marks' scope: the poll read shown (a new read, or leaving the page, aborts its reads). */
  #markScope = new AbortController();
  /** The counts last drawn, and for which poll: marks drawn past them grow in (poll-tally.ts). */
  #drawn: { readonly subject: string; readonly counts: readonly number[] } | undefined;
  /** The question's heading, which names the panel's section. */
  readonly #titleId = `efs-poll-${++polls}`;

  protected override createRenderRoot() {
    return this;
  }

  /** Counts again, as on coming back to the page (a vote sent on this poll elsewhere). */
  readAgain(): void {
    void this.#reread('return');
  }

  /** Ends this connection's return listener (onPageReturn). */
  #returns = new AbortController();
  /** Lets the tiles read again (AppHost.holdTiles), held while a vote is in hand. */
  #releaseTiles: (() => void) | undefined;

  override connectedCallback(): void {
    super.connectedCallback();
    this.#returns = new AbortController();
    replies.addEventListener('reply', this.#onReply, { signal: this.#returns.signal });
    // Another tab's claim changes reach this one through the store's subscription (#claimHeld).
    this.#subscribed = undefined;
    onPageReturn(this.#returns.signal, this.#onReturn);
    document.addEventListener(POLL_COUNTED_EVENT, this.#onCounted);
    document.addEventListener(POLL_READ_EVENT, this.#onPanelRead);
  }

  /**
   * Left the page: its reads stop and its outcome is withdrawn. Not when it was only moved: the
   * pane host moves a pane's view between arrangements (a window resized across a breakpoint:
   * Governance side by side, then a tab), taking it out and putting it back in the same task. A
   * move kept tearing down: the Wiki lost the poll's theme and front page and read them again
   * ("Reading the theme…" for a moment, its line two rows tall then one), so what was under the
   * pointer jumped 25 px mid-click (front-page.spec.ts, Firefox, 2026-12-11 trace).
   */
  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#returns.abort();
    document.removeEventListener(POLL_COUNTED_EVENT, this.#onCounted);
    document.removeEventListener(POLL_READ_EVENT, this.#onPanelRead);
    queueMicrotask(() => {
      if (!this.isConnected) this.#leave();
    });
  }

  #leave(): void {
    this.#releaseTiles?.();
    this.#releaseTiles = undefined;
    this.#holdShown();
    this.#sending?.abort();
    this.#sending = undefined;
    this.#run?.abort();
    this.#run = undefined;
    this.#soft?.abort();
    this.#soft = undefined;
    this.#busy();
    this.#rereadAfter = false;
    this.#readKey = undefined;
    this.#markScope.abort();
    this.#stale.set(false);
    this.#setOutcome(undefined);
  }

  /**
   * Whose vote to read, lowercase: who is reading, the connected account on whatever chain the
   * wallet is on (a poll counted elsewhere is voted on there); none with no wallet, or on a shared
   * gateway (SavingHost.readingAccount).
   */
  #voter(): string | undefined {
    return this.host.saving.readingAccount.get()?.toLowerCase();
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

  /** The place's shared read told that this panel reads its poll itself (poll-counts.ts hold). */
  #held: { readonly key: string; readonly release: () => void } | undefined;

  #holdShown(): void {
    const subject = this.isConnected ? this.file?.subject : undefined;
    const key = subject && this.counts ? subject : undefined;
    if (key === this.#held?.key && (key === undefined || this.#heldBy === this.counts)) return;
    this.#held?.release();
    this.#held = undefined;
    this.#heldBy = undefined;
    if (key && this.counts) {
      const counts = this.counts.hold(key);
      SHOWN_IN_PANEL.set(key, (SHOWN_IN_PANEL.get(key) ?? 0) + 1);
      let held = true;
      this.#held = {
        key,
        release: () => {
          if (!held) return;
          held = false;
          counts();
          const n = (SHOWN_IN_PANEL.get(key) ?? 1) - 1;
          if (n > 0) SHOWN_IN_PANEL.set(key, n);
          else SHOWN_IN_PANEL.delete(key);
        },
      };
      this.#heldBy = this.counts;
    }
  }

  #heldBy: PollCounts | undefined;

  override updated(): void {
    this.#holdShown();
    const voter = this.#voter();
    const counts = readerConfigs(this.#networks()).key;
    // The Lens by content, its principals in order (never the object: a parent may hand over a new
    // one each render). It picks which version of the poll file is read: on connect the reader's
    // own principal goes first, and a lens change alone must read again.
    const lens = this.lens?.principals.join(',') ?? '';
    const key =
      this.efs && this.file ? `${this.file.subject}|${voter ?? ''}|${counts}|${lens}` : undefined;
    if (key === this.#readKey) return;
    const last = this.#readKey?.split('|');
    // Another poll: the last action and its lock belong to the poll they were for.
    const [wasPoll, wasVoter] = last ?? [];
    if (wasPoll !== this.file?.subject) {
      // A vote's receipt wait ends: the SDK answers SUBMITTED with the hash (never a throw), and
      // voting on that poll stays locked until a read has its vote.
      this.#sending?.abort();
      this.#sending = undefined;
      this.#setAction({ phase: 'idle' });
      this.#confirmed = undefined;
    } else if (outcomeGoes(this.#action.get().phase, wasVoter, voter)) {
      // Another account: what was said to the one before isn't said to it. A vote it had in hand
      // (planned, reviewed, switching) ends here, and this change says so: the plan's late answer
      // writes nothing (#plan). The same line said already stays, true for the new account too.
      this.#confirmed = undefined;
      const action = this.#action.get();
      const inHand =
        action.phase === 'planning' || action.phase === 'review' || action.phase === 'switching';
      const said = action.phase === 'said' && action.message === 'files.poll.walletChanged';
      this.#setAction(
        inHand || said
          ? { phase: 'said', message: 'files.poll.walletChanged', variant: 'warning' }
          : { phase: 'idle' },
      );
    }
    // Another poll or Lens: its last winner is not this read's to keep (keepsLastWinner). It is
    // forgotten without telling the consumer, so the next read replaces it with no flash between.
    if (wasPoll !== this.file?.subject || last?.at(-1) !== lens) {
      this.#outcome = undefined;
      this.#stale.set(false);
    }
    this.#recheck.set('idle');
    this.#readKey = key;
    this.#markScope.abort();
    this.#markScope = new AbortController();
    void this.#read();
  }

  /**
   * Back on the page after leaving it (the tab shown again, or the window focused again;
   * never a timer, nor a focus with no leave before it: page-return.ts): the poll is read again
   * (PM 2026-12-10), so a vote from another window shows here without a reload, and an account
   * that verified meanwhile gets its Vote buttons. What is shown stays while it is read (no
   * flash); a setting poll then follows nextOutcome. One read per return.
   */
  /**
   * The Selected item's panel read a poll: the place's setting reader showing the same poll (its
   * file subject and author, the poll's identity, never just its name) takes that read as its own,
   * so its outcome (the look, the front page) follows without a second read. Only a reader with no
   * place read of its own (no counts: the hidden setting reader) listens.
   */
  #onPanelRead = (event: Event): void => {
    if (this.counts || !this.file) return;
    const { subject, author, view } = (event as CustomEvent<PanelRead>).detail;
    if (subject !== this.file.subject) return;
    const now = this.#view.get();
    if (now.phase !== 'shown' || now.poll.author.toLowerCase() !== author.toLowerCase()) return;
    this.#settle(view);
  };

  #onReturn = (): void => {
    // Back in view: the claims are read again (a message from another tab may have been missed).
    if (this.host) void claimsFor(this.host)?.refresh();
    // The place's setting reader leaves a return to the Selected item's panel showing the same
    // poll: one read per return, not two. (A vote there is still read here: POLL_COUNTED.)
    if (!this.counts && this.file && SHOWN_IN_PANEL.has(this.file.subject)) return;
    const v = this.#view.get();
    if (v.phase !== 'shown' || v.result.status !== 'PRESENT') return;
    void this.#reread('return');
  };

  /**
   * Another element showing this poll (the Selected item's panel) had a vote counted: this one
   * reads it again too (the place's setting reader, so the Wiki follows the new winner). Its own
   * vote is read by the send already.
   */
  #onCounted = (event: Event): void => {
    if (event.target === this) return;
    if ((event as CustomEvent<string>).detail !== this.file?.subject) return;
    const v = this.#view.get();
    if (v.phase !== 'shown' || v.result.status !== 'PRESENT') return;
    void this.#reread('return');
  };

  /** Planning, reviewing, switching or sending a vote: no re-read may change the view then. */
  #acting(): boolean {
    const phase = this.#action.get().phase;
    return phase !== 'idle' && phase !== 'said';
  }

  /**
   * Every change of the action goes through here: one that ends a vote with nothing sent does
   * the re-read that was dropped while it was on.
   */
  #setAction(next: Action): void {
    this.#action.set(next);
    // A vote in hand holds the listing's tile pictures (no new read starts), so the reads its
    // review makes, and the send's, never wait behind them on the person's RPC.
    const inHand = next.phase !== 'idle' && next.phase !== 'said';
    if (inHand && !this.#releaseTiles) this.#releaseTiles = this.host.holdTiles?.();
    if (!inHand && this.#releaseTiles) {
      this.#releaseTiles();
      this.#releaseTiles = undefined;
    }
    if ((next.phase === 'idle' || next.phase === 'said') && this.#rereadAfter) {
      this.#rereadAfter = false;
      queueMicrotask(() => void this.#reread('return'));
    }
  }

  /** The poll and its count, read in full: what to show. Throws as the SDK does. */
  async #fetch(efs: Efs, file: FileRef, signal: AbortSignal): Promise<PollView> {
    // Each read of the poll, counted by the tests (never timed).
    markEach('efs:poll-read');
    const voter = this.#voter();
    this.#mod ??= await loadBiomapper();
    const mod = this.#mod;
    const networks = this.#networks();
    const readers = this.#readersFor(mod, networks);
    const lens = this.lens;
    const open = await mod.openPoll(efs, file, {
      signal,
      ...(lens ? { lens } : {}),
      ...(readers.length > 0 ? { counts: readers } : {}),
    });
    const other = viewOfOpen(open, networks);
    if (other || open.status !== 'PRESENT')
      return other ?? { phase: 'unavailable', status: open.status };
    const elsewhere = elsewhereOf(open.poll.countChain, readers, networks);
    const basis = basisForCount(open, open.poll.countChain.chainId);
    const result = await mod.pollResult(efs, open.poll, {
      signal,
      ...(basis ? { basis } : {}),
      ...(voter ? { voter: voter as never } : {}),
      ...(elsewhere ? { count: elsewhere.reader } : {}),
    });
    // The blocks the open pinned ride along unshown: a send rests on them (pinnedCount, placeAndOpen).
    return {
      phase: 'shown',
      poll: open.poll,
      result,
      ...(elsewhere ? { elsewhere } : {}),
      pinned: { file: open.basis, ...(basis ? { count: basis } : {}) },
    };
  }

  /**
   * aria-busy while any read of the poll is out: a full read, or a re-read (back on the page,
   * Check again). What is shown may change when it lands, and the page waits on it the same way.
   */
  #busy(): void {
    if (this.#run || this.#soft) this.setAttribute('aria-busy', 'true');
    else this.removeAttribute('aria-busy');
  }

  /** Reads the poll and its count again (the first read, Try again, after a vote). */
  async #read(): Promise<void> {
    this.#run?.abort();
    this.#soft?.abort();
    this.#soft = undefined;
    this.#rereadAfter = false;
    if (this.#recheck.get() === 'checking') this.#recheck.set('idle');
    const run = new AbortController();
    this.#run = run;
    this.#busy();
    const { efs, file } = this;
    if (!efs || !file) {
      this.#run = undefined;
      this.#busy();
      this.#view.set({ phase: 'none' });
      this.#stale.set(false);
      this.#setOutcome(undefined);
      return;
    }
    // A poll already shown stays shown while it is read again (its winner too: no flash).
    if (this.#view.get().phase !== 'shown') this.#view.set({ phase: 'reading' });
    try {
      const view = await this.#fetch(efs, file, run.signal);
      if (run.signal.aborted) return;
      readThrough(view, efs);
      this.#settle(view);
    } catch (error) {
      if (run.signal.aborted) return;
      console.error(error);
      this.#settle({ phase: 'unavailable', status: 'UNKNOWN' });
    } finally {
      if (this.#run === run) {
        this.#run = undefined;
        this.#busy();
      }
    }
  }

  /**
   * Reads the connected account's eligibility again, with the whole poll (PM 2026-12-10):
   * "Check again" (`check`: always says how it went) or back on the page (`return`: says only a
   * change). It only replaces a shown poll with a newer one read in full: a failure keeps what is
   * shown. Never during a vote: dropped if one starts or is on when it finishes, and done again
   * once that ends with nothing sent.
   */
  async #reread(why: 'check' | 'return'): Promise<void> {
    const { efs, file } = this;
    const v = this.#view.get();
    if (!efs || !file || v.phase !== 'shown' || v.result.status !== 'PRESENT') return;
    // A full read is on its way, or this re-read already is (one per return).
    if (this.#run || (this.#soft && why === 'return')) return;
    if (this.#isLocked()) {
      if (why === 'return') await this.#read();
      return;
    }
    if (this.#acting()) {
      this.#rereadAfter = true;
      return;
    }
    this.#soft?.abort();
    const soft = new AbortController();
    this.#soft = soft;
    this.#busy();
    const key = this.#readKey;
    const before = v.result.voter?.eligibility;
    const active = document.activeElement;
    const focused = active instanceof HTMLElement && this.contains(active) ? active : undefined;
    if (why === 'check') this.#recheck.set('checking');
    let next: PollView | undefined;
    try {
      next = await this.#fetch(efs, file, soft.signal);
      readThrough(next, efs);
    } catch (error) {
      if (!soft.signal.aborted) console.error(error);
    } finally {
      if (this.#soft === soft) this.#soft = undefined;
      this.#busy();
    }
    // Aborted (a full read, a vote, another poll): whoever aborted it owns what is shown now.
    if (soft.signal.aborted || key !== this.#readKey) return;
    if (this.#acting()) {
      // A vote started meanwhile (#plan aborts this read; belt and braces): never under it.
      this.#rereadAfter = true;
      if (why === 'check') this.#recheck.set('idle');
      return;
    }
    if (next?.phase !== 'shown' || next.result.status !== 'PRESENT') {
      if (why === 'check') this.#recheck.set('failed');
      // Another ballot, its counts unknown: never shown as the one before (nextOutcome).
      if (next?.phase === 'shown' && !sameBallot(ballotOf(next.poll), ballotOf(v.poll))) {
        this.#settle(next);
        return;
      }
      // Back on the page, a setting poll follows its rule (nextOutcome): a failure for now keeps
      // the winner and says so; a read that says something else replaces it.
      if (why === 'return' && this.decides !== undefined)
        this.#settle(next ?? { phase: 'unavailable', status: 'UNKNOWN' });
      // Otherwise the poll and any message stay shown (only the first read says "unavailable"),
      // marked stale, a plain poll too: what it shows can't be voted on until a read succeeds.
      else this.#stale.set(true);
      return;
    }
    const after = next.result.voter?.eligibility;
    const changed = after !== before;
    // A newer poll read in full: marks not shown yet (not verified, or unread) are read again with
    // it, so an account verified meanwhile gets its mark without a reload ("Check again").
    this.#markScope.abort();
    this.#markScope = new AbortController();
    this.#settle(next);
    const action = this.#action.get();
    if (changed && action.phase === 'said' && REFUSALS.includes(action.message))
      this.#setAction({ phase: 'idle' });
    const said: Recheck =
      after === 'ELIGIBLE' ? 'canVote' : after === 'NOT_ELIGIBLE' ? 'cannotVote' : 'failed';
    if (why === 'check')
      this.#recheck.set(changed ? said : after === 'UNKNOWN' ? 'failed' : 'same');
    // A return re-read that lands says its own change, else clears an older line (one that no
    // longer holds); a failed one, above, leaves the line alone.
    else this.#recheck.set(changed && after !== 'UNKNOWN' ? said : 'idle');
    await this.updateComplete;
    // Focus was in what the re-read took away (the verify link, Check again) and nothing has it
    // now: to the first Vote button, else the poll's title (2.4.3). Focus the person has put
    // elsewhere meanwhile stays there.
    const now = document.activeElement;
    if (focused && !focused.isConnected && (now === null || now === document.body)) {
      const vote = this.querySelector<HTMLElement>('wa-button.efs-poll-vote:not([disabled])');
      (vote ?? this.querySelector<HTMLElement>('.efs-poll-title'))?.focus();
    }
  }

  #outcome: SettingOutcome | undefined;

  /**
   * Shows a read's view and hands on its outcome; true when it kept the last winner instead (PM
   * 2026-12-10, keepsLastWinner): a setting poll whose read failed for now keeps the poll and
   * winner it showed, says it couldn't refresh them, and offers Try again. Anything else a read
   * says replaces what was shown at once.
   */
  #settle(view: PollView): boolean {
    const previous = this.#view.get();
    if (
      previous.phase === 'shown' &&
      view.phase === 'shown' &&
      !sameBallot(ballotOf(previous.poll), ballotOf(view.poll))
    ) {
      // Another ballot (a new revision at this file, another poll id, count chain or counter):
      // nothing reviewed, confirmed or said for the one before carries over to it. A vote in hand
      // for the one before (planned, reviewed, switching, or its last check before the wallet) ends
      // here, and this change says so (Issue 206): the person presses again on the new ballot.
      const phase = this.#action.get().phase;
      const inHand = phase === 'planning' || phase === 'review' || phase === 'switching';
      this.#sending?.abort();
      this.#sending = undefined;
      this.#confirmed = undefined;
      this.#setAction(
        inHand
          ? { phase: 'said', message: 'files.poll.pressAgain', variant: 'warning' }
          : { phase: 'idle' },
      );
    }
    // Only a setting poll keeps its winner (a plain poll decides nothing): it says a failure. It
    // keeps it only for the same ballot as the one shown (nextOutcome).
    const last = this.decides !== undefined ? this.#outcome : undefined;
    const next = nextOutcome(last, view, () => void this.#read(), this.decides, previous);
    // The send's last check read through the deployment it had in hand: the one shown before, if
    // that is still the one in hand (READ_THROUGH).
    if (view.phase === 'shown' && previous.phase === 'shown' && !READ_THROUGH.has(view.poll)) {
      const before = READ_THROUGH.get(previous.poll);
      if (before !== undefined && before === deploymentKey(this.efs?.deployment))
        READ_THROUGH.set(view.poll, before);
    }
    this.#stale.set(next.kept);
    if (!next.kept) this.#view.set(view);
    // The Selected item's heading reads the question through the place's shared read: a poll its
    // row hasn't opened (another View lists no row) is told here.
    if (this.file) {
      if (view.phase === 'shown') {
        this.counts?.note(this.file.subject, view.poll.poll.question);
        // Its rows take this read (poll-counts.ts): one read of the poll, shared. So does the
        // place's setting reader, for the same poll (its file and author): #onPanelRead.
        if (this.counts) {
          this.counts.offer(this.file.subject, view.poll, view.result);
          document.dispatchEvent(
            new CustomEvent<PanelRead>(POLL_READ_EVENT, {
              detail: { subject: this.file.subject, author: view.poll.author, view },
            }),
          );
        }
      } else if (
        view.phase === 'invalid' ||
        view.phase === 'other-chain' ||
        view.phase === 'unavailable'
      )
        this.counts?.note(this.file.subject, null);
    }
    const mine = this.counts !== undefined && view.phase === 'shown' && this.#reconcile(view);
    this.#setOutcome(next.outcome, mine);
    return next.kept;
  }

  #setOutcome(next: SettingOutcome | undefined, mine = false): void {
    if (sameOutcome(next, this.#outcome)) return;
    this.#outcome = next;
    this.onOutcome?.(next, mine);
  }

  /**
   * Plans a vote for the pressed choice, or taking the vote back: the review, or why not. Every
   * press on the ballot still shown reaches the review, visible progress, or a reason said beside
   * the controls (Issue 206); nothing is kept to run later. The press is judged against what its
   * button was drawn for (`pressed`), never the poll object: a same-ballot read landing between the
   * draw and the press carries through to the poll shown now (pressStands).
   */
  async #plan(pressed: Pressed, trigger?: EventTarget | null): Promise<void> {
    const counted = this.counts !== undefined;
    const locked = this.#isLocked();
    const acting = this.#acting();
    // A vote already planned, reviewed, switching or sending (its line, its dialog or the wallet
    // shows it), or one locked (its own line, with Check again; the buttons drawn disabled): left
    // as it is, never cleared to say why a second press stopped.
    if (acting || locked) return;
    const current = this.#view.get();
    // No poll shown any more: its own line says why (reading, unavailable); no button stays.
    if (current.phase !== 'shown') return;
    const say = (message: MessageId, values?: Readonly<Record<string, string>>) =>
      this.#setAction({
        phase: 'said',
        message,
        ...(values ? { values } : {}),
        variant: 'warning',
      });
    const subject = this.file?.subject;
    const efs = this.efs;
    // The page itself can't vote from here (no place counts, no SDK, no poll file): said, never
    // the wallet dialog.
    if (!counted || !efs || !subject) {
      say('files.poll.planUnknown');
      return;
    }
    // No wallet connected at all: the one connect path. It never resumes this press by itself.
    if (!this.host.saving.wallet.get()) {
      this.host.saving.requestWallet();
      return;
    }
    const elsewhere = this.#shownElsewhere();
    // Counted elsewhere: planned for the connected account on whatever chain the wallet is on now
    // (the send switches it); here, only for the account that can save.
    const from = elsewhere
      ? this.host.saving.wallet.get()?.account
      : this.host.saving.callWallet()?.account;
    if (!from) {
      // Connected, but not where this poll can be voted on from here (another network).
      const network = this.#filesNetworkLabel();
      if (network !== undefined) say('files.poll.wrongNetwork', { network });
      else say('files.poll.planUnknown');
      return;
    }
    // What is shown is kept from a read that failed, or its counts couldn't be read: no vote is
    // planned from it. The person refreshes first.
    if (
      !maySendVote({
        counted,
        locked,
        acting,
        stale: this.#stale.get(),
        countsKnown: countsKnown(current.result),
      })
    ) {
      say('files.poll.refreshToVote');
      return;
    }
    const stands = pressStands(pressed, {
      view: current,
      voter: this.#voter(),
      deployment: deploymentKey(efs.deployment),
      shown: READ_THROUGH.get(current.poll),
    });
    if (stands !== 'carry' || from.toLowerCase() !== pressed.voter) {
      say(stands === 'carry' ? 'files.poll.pressAgain' : STANDS_SAID[stands]);
      return;
    }
    // The poll shown now: the one drawn, or a read of the same ballot that replaced it.
    const poll = current.poll;
    const choice = pressed.choice;
    this.#trigger = trigger instanceof HTMLElement ? trigger : undefined;
    // A re-read in flight never lands under the review: dropped, and done again if this ends unsent.
    if (this.#soft) {
      this.#soft.abort();
      this.#soft = undefined;
      this.#busy();
      this.#rereadAfter = true;
    }
    this.#recheck.set('idle');
    const planning = { phase: 'planning' } as const;
    this.#setAction(planning);
    try {
      this.#mod ??= await loadBiomapper();
      const account = from as never;
      const o = elsewhere ? { count: elsewhere.reader } : {};
      const r =
        choice === 'retract'
          ? await this.#mod.planRetract(efs, { account, poll }, o)
          : await this.#mod.planVote(efs, { account, poll, choice }, o);
      // Planned for a poll no longer shown (another folder opened meanwhile), or for an action this
      // panel has ended since (another account, another ballot: that change said why): no review,
      // and nothing written over what is shown now.
      if (!this.#still(subject) || this.#action.get() !== planning) return;
      // What the plan was made with is still in hand: the place counts and an SDK (else nothing
      // here can vote), and the deployment the press was for, with the poll shown read through it
      // (another needs fresh data before a press).
      if (this.counts === undefined || !this.efs) {
        say('files.poll.planUnknown');
        return;
      }
      const shown = this.#view.get();
      if (
        deploymentKey(this.efs.deployment) !== pressed.deployment ||
        shown.phase !== 'shown' ||
        READ_THROUGH.get(shown.poll) !== pressed.deployment
      ) {
        say('files.poll.refreshToVote');
        return;
      }
      if (this.#voter() !== from.toLowerCase()) {
        say('files.poll.walletChanged');
        return;
      }
      // A claim on a vote here landed while planning (another tab's): no review under it. Its own
      // line says so, with Check again.
      if (this.#isLocked()) {
        this.#setAction({ phase: 'idle' });
        return;
      }
      switch (r.status) {
        case 'PLANNED': {
          // The plan's "before" must be the vote the press was drawn with: a review of a change from
          // another vote (made meanwhile in another tab) is never offered for this press.
          if (!planStands(pressed, r.review.previous)) {
            // "Press again" only when the poll shown already has the plan's "before" (its buttons
            // are drawn for it); else a press again would meet the same, so fresh data first.
            const mine = voterFor(shown.result, from);
            const now = mine ? (mine.vote.voted ? mine.vote.choice : null) : undefined;
            say(
              now !== undefined && now === (r.review.previous?.index ?? null)
                ? 'files.poll.pressAgain'
                : 'files.poll.refreshToVote',
            );
            return;
          }
          // The review opens only for the ballot still shown, as the plan read it.
          const ballot = ballotOf(poll);
          const gate = poll.gate.label;
          const may = mayStillVote({
            ballot,
            gate,
            plan: r.plan,
            previous: r.review.previous,
            view: this.#view.get(),
            stale: this.#stale.get(),
            voter: this.#voter(),
          });
          if (may !== 'send') {
            this.#setAction({ phase: 'said', message: MAY_SAID[may], variant: 'warning' });
            return;
          }
          // An action that can't be identified on this ballot stays read-only: no review, no send.
          const what = reviewWhat(r, poll);
          this.#setAction(
            what
              ? { phase: 'review', planned: { result: r, subject, ballot, gate, elsewhere, what } }
              : { phase: 'said', message: 'files.poll.planUnknown', variant: 'neutral' },
          );
          return;
        }
        case 'UNCHANGED':
          this.#setAction({
            phase: 'said',
            message:
              choice === 'retract' ? 'files.poll.unchanged.retract' : 'files.poll.unchanged.vote',
            variant: 'neutral',
          });
          return;
        case 'NOT_ELIGIBLE':
          this.#setAction({
            phase: 'said',
            message: 'files.poll.you.notEligible',
            variant: 'warning',
          });
          return;
        case 'REFUSED':
          // The gate's own words (the SDK can't vouch for them): said as its word, never as a fact.
          this.#setAction({
            phase: 'said',
            message: 'files.poll.refused',
            values: { said: r.said },
            variant: 'warning',
          });
          return;
        default:
          this.#setAction({
            phase: 'said',
            message: 'files.poll.planUnknown',
            variant: 'neutral',
          });
      }
    } catch (error) {
      console.error(error);
      if (this.#still(subject) && this.#action.get() === planning)
        this.#setAction({ phase: 'said', message: 'files.poll.planUnknown', variant: 'neutral' });
    }
  }

  /** The poll shown now is counted elsewhere: where. */
  #shownElsewhere(): Elsewhere | undefined {
    const v = this.#view.get();
    return v.phase === 'shown' ? v.elsewhere : undefined;
  }

  /** Whether the poll `subject` is still the one this element shows (the person hasn't moved on). */
  #still(subject: string): boolean {
    return this.isConnected && this.file?.subject === subject;
  }

  /** Sends the reviewed vote through the wallet (one prompt), then says how it went. */
  async #send(planned: Planned): Promise<void> {
    const { result, subject, elsewhere } = planned;
    const plan = result.plan;
    const still = () => {
      const view = this.#view.get();
      return (
        this.#still(subject) &&
        this.#voter() === plan.account.toLowerCase() &&
        view.phase === 'shown' &&
        view.poll.pollId === plan.pollId &&
        view.poll.countChain.chainId === plan.chainId
      );
    };
    // Never from an element without the place's counts: its lock and reconciling need them.
    if (!still() || this.counts === undefined) {
      this.#setAction({ phase: 'idle' });
      return;
    }
    // The vote goes where it was planned to be counted, by the reader it was planned with.
    if (!sendsWherePlanned(plan.chainId, elsewhere, this.#filesChain())) {
      this.#setAction({ phase: 'said', message: 'files.poll.planStale', variant: 'warning' });
      return;
    }
    // This browser's claim on a vote already in flight for this ballot and account (from before a
    // reload, or another tab's): said, and the wallet is asked nothing at all, not even to switch
    // networks. Taking the claim, below, is still what decides; this only asks nothing sooner.
    // No store at all (a shared gateway) is no claim here: the take below says it can't be taken.
    if (
      claimedAlready(
        claimsFor(this.host),
        claimKey(plan.chainId, plan.to, plan.pollId, plan.account),
      )
    ) {
      this.#claimTick.set(this.#claimTick.get() + 1);
      this.#setAction({ phase: 'said', message: 'files.poll.claimed', variant: 'warning' });
      await this.updateComplete;
      this.#refocus();
      return;
    }
    let wallet: CallWallet | undefined;
    if (elsewhere) {
      const got = await walletOnCountChain(this.host.saving, elsewhere, {
        still,
        onSwitching: () => this.#setAction({ phase: 'switching', network: elsewhere.network }),
      });
      // The person moved to another poll or closed this one while their wallet was asked: nothing
      // more is done for it, and nothing is written over the poll shown now.
      if (got.status === 'GONE' || !still()) return;
      if (got.status === 'SAID') {
        this.#setAction({
          phase: 'said',
          message: got.message,
          values: got.values,
          variant: 'warning',
        });
        await this.updateComplete;
        this.#refocus();
        return;
      }
      wallet = got.wallet;
    } else {
      wallet = this.host.saving.callWallet();
    }
    const efs = this.efs;
    if (!wallet || !efs || wallet.account.toLowerCase() !== plan.account.toLowerCase()) {
      this.#setAction({ phase: 'said', message: 'files.poll.walletChanged', variant: 'warning' });
      return;
    }
    const key = voteKey(plan.chainId, plan.pollId, plan.account);
    const pending = PENDING.get(this.host.saving) ?? new Map<string, PendingVote>();
    PENDING.set(this.host.saving, pending);
    if (pending.has(key)) {
      this.#setAction({ phase: 'idle' });
      await this.#read();
      return;
    }
    // Immediately before the wallet, page state only: the place read again, and the vote goes only
    // if it still shows the reviewed ballot, counted, for this account, its vote unchanged since the
    // review (currentForVote). Else the fresh read is shown and the person refreshes to vote. That
    // the call, estimate, gate and fee still match the poll the review was planned from is the
    // SDK's (planVote's one snapshot, sendVote's unchanged call: sdk-v2 fe3d241), not checked here.
    const checking = { phase: 'planning' } as const;
    this.#setAction(checking);
    const check = new AbortController();
    this.#sending = check;
    let fresh: PollView;
    // A poll offered as deciding this place's setting: the place must still select it, under the
    // same reader and its full listed Lens, by the same entry author, naming the same file
    // (placeStillSelects), at the very files-chain block the fresh open below was made at
    // (placeAndOpen: on a mismatch both reads once more). The file stays readable after its name
    // moves on, so the open alone can't see that. A poll said to decide a place whose place isn't
    // all known here (folder, name, entry author or file missing) is `unknown`: never sent. An
    // exactly opened ballot (no `decides`) is voted on as it is.
    let place: 'same' | 'changed' | 'unknown' = 'same';
    try {
      const { file, folder, name, shownBy, decides } = this;
      const open = (): Promise<PollView> =>
        file
          ? this.#fetch(efs, file, check.signal)
          : Promise.resolve({ phase: 'unavailable', status: 'UNKNOWN' });
      const at = placeToCheck({ decides, file, folder, name, shownBy });
      if (at === 'exact') fresh = await open();
      else if (at === 'unknown') {
        place = 'unknown';
        fresh = await open();
      } else {
        const files = await import('@efs/sdk/files');
        const reader = this.host.saving.readingAccount.get();
        const both = await placeAndOpen(
          {
            place: () =>
              placeStillSelects(efs, files.lookupEntry, {
                ...at,
                reader,
                signal: check.signal,
              }),
            open,
          },
          (v) => (v.phase === 'shown' ? v.pinned?.file : undefined),
        );
        place = both.place;
        fresh = both.fresh;
      }
    } catch (error) {
      if (!check.signal.aborted) console.error(error);
      fresh = { phase: 'unavailable', status: 'UNKNOWN' };
    }
    if (this.#sending === check) this.#sending = undefined;
    if (check.signal.aborted || !still() || this.#action.get() !== checking) return;
    // The fresh read decides, and only it: its tally at the count block its open pinned (a vote and
    // a take-back alike: pinnedCount), the reviewed ballot and vote unchanged, and, for a vote, the
    // gate label the review showed, known, and an eligibility this read could answer and that lets
    // the account vote (mayStillVote). That pinned count block is what the take below rests on.
    const may = pending.has(key)
      ? 'changed'
      : place !== 'same'
        ? 'place-changed'
        : mayStillVote({
            ballot: planned.ballot,
            gate: planned.gate,
            plan,
            previous: result.review.previous,
            view: fresh,
            stale: false,
            voter: this.#voter(),
          });
    if (may !== 'send') {
      if (fresh.phase === 'shown') this.#settle(fresh);
      else this.#stale.set(true);
      this.#setAction({ phase: 'said', message: MAY_SAID[may], variant: 'warning' });
      await this.updateComplete;
      this.#refocus();
      return;
    }
    // The leader as the person saw it when they sent: what the vote did is said against it.
    const shown = this.#view.get();
    if (
      shown.phase !== 'shown' ||
      shown.poll.pollId !== plan.pollId ||
      shown.poll.countChain.chainId !== plan.chainId
    ) {
      this.#setAction({ phase: 'said', message: 'files.poll.planStale', variant: 'warning' });
      return;
    }
    const leaderBefore = shown.result.status === 'PRESENT' ? shown.result.winner.index : undefined;
    // This browser's claim on the vote, taken BEFORE the wallet is asked (vote-claim.ts). If it
    // can't be taken nothing is sent, on every chain alike: a vote without the claim can be paid
    // for twice (a reload, or another tab, would offer it again while the wallet still holds the
    // first). One already there (another tab's, or from before a reload) asks nothing either.
    // Read-back evidence for this vote must be newer than the last read in which the account's vote
    // was seen to differ from it (the fresh read just above: currentForVote checked it was still
    // the review's "before"): a choice that already matched before the send proves nothing.
    const seenAt =
      fresh.phase === 'shown' && fresh.result.status === 'PRESENT'
        ? fresh.result.basis.blockNumber
        : 0n;
    const floor = (seenAt > result.basis.blockNumber ? seenAt : result.basis.blockNumber) + 1n;
    const claims = claimsFor(this.host);
    const claimed = claimKey(plan.chainId, plan.to, plan.pollId, plan.account);
    const claim: VoteClaim = {
      v: 1,
      id: attemptId((bytes) => crypto.getRandomValues(bytes)),
      at: Date.now(),
      status: 'asked',
      choice: plan.action === 'retract' ? 'retract' : (plan.choice ?? -1),
      floor: String(floor),
    };
    // The take rests on the fresh read just judged: its COUNT-chain basis (never the files chain's,
    // never a head fetched apart). A vote this browser saw counted above it refuses the take
    // (`behind`): the person's node hasn't caught up with it. The two checks meet here: mayStillVote
    // above sends only on a tally read at the count block its open pinned (pinnedCount), so the read
    // the take rests on always has a count basis, the pinned one; the missing-basis branch (refused
    // whenever a counted record is there: vote-claim.ts mayTake) is only a guard against a read on
    // another count chain.
    const countBasis =
      fresh.phase === 'shown' &&
      fresh.result.status === 'PRESENT' &&
      fresh.result.basis.chainId === plan.chainId
        ? fresh.result.basis.blockNumber
        : undefined;
    const took: TakeResult =
      claims && (claim.choice === 'retract' || claim.choice >= 0)
        ? await claims.take(claimed, claim, countBasis)
        : 'failed';
    // `taken` is the one answer that may send: the take's transaction has completed (claim-db.ts).
    this.#claimTick.set(this.#claimTick.get() + 1);
    if (took !== 'taken' || !still() || this.#action.get() !== checking || pending.has(key)) {
      // Taken, but the person moved on meanwhile: nothing was asked, so this attempt's claim goes.
      if (took === 'taken') {
        await claims?.clear(claimed, claim.id);
        this.#claimTick.set(this.#claimTick.get() + 1);
      }
      if (!still() || this.#action.get() !== checking) return;
      this.#setAction({
        phase: 'said',
        message: took === 'taken' ? 'files.poll.claimed' : TAKE_SAID[took],
        variant: 'warning',
      });
      await this.updateComplete;
      this.#refocus();
      return;
    }
    this.#setAction({ phase: 'sending' });
    let outcome: SendOutcome;
    let receipt: PendingVote['receipt'];
    let sent: VoteSendResult | undefined;
    // Ends the receipt wait when the person leaves this poll (never the wallet's prompt: the SDK
    // keeps the signal from the wallet). Once the wallet has answered, an abort is SUBMITTED with
    // the hash, never a throw (sdk-v2 9130aa8).
    const sending = new AbortController();
    this.#sending = sending;
    // The panel can be closed and reopened while the wallet is still answering.
    const attempt = {
      plan,
      floor,
      before: leaderBefore,
      network: elsewhere?.network,
      claim: claim.id,
    };
    pending.set(key, {
      ...attempt,
      sending: true,
      receipt: undefined,
      outcome: { message: 'files.poll.sending', variant: 'neutral', locked: true, reread: false },
    });
    try {
      this.#mod ??= await loadBiomapper();
      const r = await this.#mod.sendVote(efs, wallet.provider, plan, {
        signal: sending.signal,
        ...(elsewhere ? { count: elsewhere.reader } : {}),
        // The wallet's hash, the moment it gives one (before any receipt read): written to THIS
        // attempt's record only (mark applies only while the record still holds this attempt id),
        // so a reload or another tab sees it at once. A hash is written once: a later mark with
        // another hash, or none, is refused (vote-claim.ts mayMark). A notice, not a confirmation:
        // nothing is sent again because of it, and nothing waits on it.
        onSubmitted: (txHash) => {
          void claims
            ?.mark(claimed, claim.id, { ...claim, status: 'sent', hash: txHash })
            .then(() => this.#claimTick.set(this.#claimTick.get() + 1));
        },
      });
      sent = r;
      if (r.status === 'COMMITTED') receipt = r;
      outcome = sendOutcome(r, plan.action, elsewhere?.network);
    } catch (error) {
      // The SDK answers every send the wallet has seen with a result (the hash once it has one);
      // a throw is anything else (a fault before the wallet, a bug). Never said as not sent.
      console.error(error);
      outcome = {
        message: 'files.poll.ambiguous',
        variant: 'warning',
        reread: false,
        locked: true,
      };
    }
    // The claim follows the wallet's answer: gone when nothing was sent (NOT_SENT: refused, or the
    // wallet was on another chain or account) or the vote was mined and changed nothing (REVERTED);
    // marked sent, with its hash, once the wallet answered one. Anything else (no answer, a throw)
    // leaves it asked. The SDK's NOT_SENT (sdk-v2 6dbbeab send.js, actions/send.js
    // classifyWalletError) is either before eth_sendTransaction (the wallet's chain or account
    // unreadable, or another) or the wallet's explicit refusal of the request (4001, 4100, 4200,
    // -32602) with no word that a node saw it; a lost connection (4900, 4901), a timeout or any other
    // error after the request was handed over is AMBIGUOUS, so its claim stays. A counted vote's
    // claim becomes the record that it was seen counted, and at which block, when it is read back
    // (#reconcile: settle). Each change
    // applies only while the entry is still this attempt's: an answer arriving after the person's
    // recovery, or after another tab's newer claim, changes nothing.
    if (sent?.status === 'NOT_SENT' || sent?.status === 'REVERTED')
      await claims?.clear(claimed, claim.id);
    // The hash was stored by onSubmitted as soon as the wallet gave it; the result's hash is written
    // again here (the same hash: allowed, no change) in case that write was refused or lost. A
    // different hash, or none, can't replace it (mayMark). Nothing here retries a send or guesses.
    else if (sent && 'txHash' in sent && sent.txHash !== undefined)
      await claims?.mark(claimed, claim.id, { ...claim, status: 'sent', hash: sent.txHash });
    this.#claimTick.set(this.#claimTick.get() + 1);
    const here = this.#sending === sending;
    if (here) this.#sending = undefined;
    const present = here && still();
    if (outcome.locked || !present)
      pending.set(key, {
        ...attempt,
        floor: receipt?.blockNumber ?? attempt.floor,
        receipt,
        outcome,
      });
    else pending.delete(key);
    if (!present) {
      if (here) this.#setAction({ phase: 'idle' });
      replies.dispatchEvent(new CustomEvent('reply', { detail: key }));
      return;
    }
    this.#setAction({
      phase: 'said',
      message: outcome.message,
      ...(outcome.values ? { values: outcome.values } : {}),
      variant: outcome.variant,
      ...(outcome.txHash ? { txHash: outcome.txHash } : {}),
    });
    if (outcome.reread) await this.#read();
    await this.updateComplete;
    this.#refocus();
  }

  override render() {
    const v = this.#view.get();
    if (v.phase === 'none') return nothing;
    if (v.phase === 'shown') {
      // What the thread takes from the poll: its marks, as last read.
      const t = this.host.translator.t.bind(this.host.translator);
      this.#threadAt = { mark: this.#markContext(v.poll, v.elsewhere, t) };
    }
    return html`${this.#body(v)}${this.#thread()}`;
  }

  /** The poll as its read stands: shown, or one line for why it isn't. */
  #body(v: Exclude<PollView, { phase: 'none' }>) {
    const t = this.host.translator.t.bind(this.host.translator);
    if (v.phase === 'shown') {
      // A setting poll whose last read failed for now: the poll last read, and one line saying so.
      const stale = this.#stale.get()
        ? html`<p class="efs-quiet efs-poll-stale" role="status">
            ${t('files.poll.stale')}
            <wa-button size="s" appearance="plain" @click=${() => void this.#read()}
              >${t('files.poll.tryAgain')}</wa-button
            >
          </p>`
        : nothing;
      return html`${stale}${this.#shown(v.poll, v.result, t, v.elsewhere)}`;
    }
    // One quiet line for this poll alone: the others at the place still show. The view poll's in
    // the folder's words; any other's names its file.
    const named = this.decides === undefined || settingPoll(this.decides).notices === 'named';
    const notice = pollNotice(v, named ? this.name : undefined);
    const line = tRich(t, notice.id, shownValues(notice.values, labelParts));
    switch (v.phase) {
      case 'reading':
        return html`<p class="efs-quiet efs-poll-reading" role="status">
          <wa-spinner></wa-spinner> ${line}
        </p>`;
      case 'invalid':
        return html`<p class="efs-quiet efs-poll-invalid">${line}</p>`;
      case 'other-chain':
        return html`<p class="efs-quiet efs-poll-other">${line}</p>`;
      case 'unavailable':
        return html`<p class="efs-quiet efs-poll-unavailable">
          ${line}
          <wa-button size="s" appearance="plain" @click=${() => void this.#read()}
            >${t('files.poll.tryAgain')}</wa-button
          >
        </p>`;
    }
  }

  #mark(copy: ReturnType<typeof gateCopy>, t: Translator['t'], where: string, alone = false) {
    // The leading space keeps the mark a word of its own in a button's accessible name. Alone on
    // its own line, the mark takes its noun ("Test poll"): a bare "Test" reads as the network's.
    // Drawn by poll-mark.ts: the verified mark short, with a check, its whole meaning kept as
    // hidden text.
    const face = markFace(copy, alone);
    return face
      ? html` <span
          class="efs-poll-mark ${where}"
          data-variant=${copy.variant}
          data-check=${face.check ? 'true' : nothing}
          >${markContent(face, t)}</span
        >`
      : nothing;
  }

  /**
   * The mark beside the title and in the review: for Test and Verified, the mark itself is the
   * help, its press showing what it means (the gate's sentence). A custom gate's is drawn plain.
   */
  #markHelp(
    copy: ReturnType<typeof gateCopy>,
    t: Translator['t'],
    where: string,
    id: string,
    about: unknown,
    alone = false,
  ) {
    const face = markFace(copy, alone);
    if (!face?.explained) return this.#mark(copy, t, where, alone);
    return helpFace(id, this.#mark(copy, t, where, alone), about, 'bottom-start');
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

  /**
   * Where a person's verified-human mark is read: the poll's count chain, its generation and its
   * count reader (none of its own), only for a VERIFIED_HUMANS gate (humanSourceOf).
   */
  #markContext(
    poll: OpenedPoll,
    elsewhere: Elsewhere | undefined,
    t: Translator['t'],
  ): MarkContext | undefined {
    const { efs } = this;
    const mod = this.#mod;
    if (!efs || !mod) return undefined;
    const network = countNetworkName(poll.countChain, this.#networks());
    const source = humanSourceOf(efs, poll, elsewhere?.reader, network);
    if (!source) return undefined;
    this.#marks ??= new HumanMarks(sdkHumanCheck(mod));
    return { marks: this.#marks, source, scope: this.#markScope.signal, t };
  }

  /** The poll's author as an address, when its principal is one (a contract's isn't). */
  #authorAddress(poll: OpenedPoll): string | undefined {
    const d = this.efs?.lens.displayOf(poll.author);
    return d?.kind === 'address' ? d.address : undefined;
  }

  /** The chain the files are read on now (the network in view). */
  #filesChain(): number | undefined {
    const n = this.host.network.get();
    return 'network' in n ? n.network.definition.chainId : undefined;
  }

  /** A choice's file as the app's own revision link (its address, and what a plain click does). */
  #revisionLink(target: string): { readonly href: string; readonly open: () => void } | undefined {
    const location = this.host.location.get();
    if (location.kind !== 'realm') return undefined;
    const to = link({ kind: 'revision', recordId: target as never });
    return { href: formatRealmRoute(location.realm, to), open: () => this.host.openLink(to) };
  }

  /** The panel's line for the network the files are read on (About's "Counted on"). */
  #filesNetworkLabel(): string | undefined {
    const n = this.host.network.get();
    return 'network' in n ? n.network.definition.label : undefined;
  }

  #shown(
    poll: OpenedPoll,
    result: Extract<PollView, { phase: 'shown' }>['result'],
    t: Translator['t'],
    elsewhere: Elsewhere | undefined,
  ) {
    const copy = gateCopy(poll.gate);
    const mark = this.#markContext(poll, elsewhere, t);
    const words = pollWords(this.decides);
    const action = this.#action.get();
    const locked = this.#isLocked();
    const busy =
      locked ||
      action.phase === 'planning' ||
      action.phase === 'review' ||
      action.phase === 'switching' ||
      action.phase === 'sending';
    const mine = voterFor(result, this.#voter());
    const canVote =
      this.#canVote(elsewhere) && !!mine && voterOffer(poll.gate, mine.eligibility).vote;
    const counted = countedOn(poll.countChain, this.#filesChain(), this.#networks());
    // No code at the poll's counter (the SDK read it: null), so no votes yet and none to cast: say
    // so, with no Try again and no Connect, rather than "couldn't read the votes".
    const notDeployed = result.status !== 'PRESENT' && poll.counter?.codehash === null;
    const myChoice = mine?.vote.voted ? mine.vote.choice : undefined;
    const subject = this.file?.subject ?? '';
    // What a Vote or Take-back button is drawn for, kept by its handler (#plan, pressStands).
    const voter = this.#voter();
    // The deployment this poll was read through, never the SDK in hand at this redraw.
    const deployment = READ_THROUGH.get(poll);
    const pressOf = (choice: number | 'retract'): Pressed | undefined =>
      voter && mine
        ? pressedOn({ poll, choice, deployment, voter, previous: myChoice ?? null })
        : undefined;
    const choices =
      result.status === 'PRESENT'
        ? this.#choices(poll, result, subject, myChoice, canVote, busy, copy, t, pressOf)
        : notDeployed
          ? html`<p class="efs-quiet efs-poll-not-deployed">
              ${
                counted
                  ? tRich(t, 'files.poll.notDeployed', {
                      network: labelParts(
                        'network' in counted.values ? counted.values.network : counted.values.chain,
                      ),
                    })
                  : t('files.poll.notDeployedHere')
              }
            </p>`
          : html`<p class="efs-quiet efs-poll-result-unknown">
            ${t('files.poll.resultUnknown')}
            <wa-button size="s" appearance="plain" @click=${() => void this.#read()}
              >${t('files.poll.tryAgain')}</wa-button
            >
          </p>`;
    return html`<section class="wa-stack wa-gap-l efs-poll" aria-labelledby=${this.#titleId}>
      <div class="wa-stack wa-gap-2xs efs-poll-head">
        <div class="efs-poll-title-row">
          <h3 class="efs-poll-title" id=${this.#titleId} tabindex="-1">
            <span translate="no" dir="auto">${visible(freeParts(poll.poll.question), t)}</span>
          </h3>
          ${this.#markHelp(
            copy,
            t,
            'efs-poll-mark-result efs-trusted',
            `${this.#titleId}-mark`,
            html`<p class="efs-poll-mark-about">${t(copy.line)}</p>`,
          )}
        </div>
        ${
          canVote && result.status === 'PRESENT' && rulesLine(poll.gate)
            ? html`<div class="efs-with-help efs-review-line">
                <p class="efs-poll-does">${t(words.does)}</p>
                ${help(
                  t,
                  `${this.#titleId}-rules`,
                  t('files.poll.rulesAbout'),
                  html`<p class="efs-trusted efs-poll-rules" data-label=${poll.gate.label}>
                    ${t(rulesLine(poll.gate) as MessageId)}
                  </p>`,
                )}
              </div>`
            : html`<p class="efs-poll-does">${t(words.does)}</p>`
        }
      </div>
      ${
        copy.reason
          ? html`<p class="efs-quiet efs-poll-gate-unknown">
              ${t('files.poll.who.unknown')}
              <wa-button size="s" appearance="plain" @click=${() => void this.#read()}
                >${t('files.poll.tryAgain')}</wa-button
              >
            </p>`
          : nothing
      }
      ${this.#status(t, result)}
      <div class="wa-stack wa-gap-s efs-poll-body">
        ${choices}
        ${notDeployed ? nothing : this.#you(poll, result, copy, busy, t, elsewhere, pressOf)}
      </div>
      ${this.#about(poll, t, mark, copy, counted, action.phase === 'said' ? action.txHash : undefined)}
      ${action.phase === 'review' ? this.#review(action.planned, copy, t) : nothing}
      ${this.#recovering.get() ? this.#recoverDialog(t) : nothing}
    </section>`;
  }

  /**
   * The choices (poll-choices.ts): one row each, its tally, the total, and the tie's line. Marks
   * drawn since this poll's counts were last drawn grow in.
   */
  #choices(
    poll: OpenedPoll,
    result: Extract<Extract<PollView, { phase: 'shown' }>['result'], { status: 'PRESENT' }>,
    subject: string,
    myChoice: number | undefined,
    canVote: boolean,
    busy: boolean,
    copy: ReturnType<typeof gateCopy>,
    t: Translator['t'],
    pressOf: (choice: number) => Pressed | undefined,
  ) {
    const before = this.#drawn?.subject === subject ? this.#drawn.counts : undefined;
    // A look poll with no votes applies nothing: no choice is marked as leading.
    const none = setsNothingYet(this.decides, result.winner.decidedBy);
    const tally = tallyOf({
      choices: poll.poll.choices,
      counts: result.counts,
      winner: none ? -1 : result.winner.index,
      ...(myChoice !== undefined ? { mine: myChoice } : {}),
      ...(before ? { before } : {}),
    });
    this.#drawn = { subject, counts: tally.choices.map((c) => c.count) };
    const total = totalLine(poll.gate, tally.total);
    const decided = tieLine(result.winner.decidedBy, result.winner.label, this.decides);
    return choicesView(
      {
        tally,
        ...(total ? { total } : {}),
        ...(decided ? { decided } : {}),
        ...(this.decides === 'theme'
          ? {}
          : { linkOf: (target: string) => this.#revisionLink(target) }),
        ...(canVote
          ? {
              action: (c: TallyChoice) => {
                const pressed = pressOf(c.index);
                return html`<wa-button
                size="s"
                class="efs-poll-vote"
                ?disabled=${busy}
                @click=${(event: Event) => {
                  if (pressed) void this.#plan(pressed, event.currentTarget);
                }}
                >${t(myChoice === undefined ? 'files.poll.vote' : 'files.poll.change')}<span
                  class="wa-visually-hidden"
                  >${tRich(
                    t,
                    'files.poll.voteFor',
                    { label: freeParts(c.label) },
                    { label: (shown) => toldLabel(shown, c.tell, t) },
                  )}</span
                >${this.#mark(copy, t, 'efs-poll-mark-button')}</wa-button
              >`;
              },
            }
          : {}),
      },
      t,
    );
  }

  /**
   * The poll's comment thread (thread.ts), below the poll and outside its read's states: while the
   * poll reads again (a head moved, the Lens changed) the thread keeps its element, so what is
   * typed in its comment box and a comment being saved stay. Shown once the poll has been read.
   */
  #thread() {
    const at = this.#threadAt;
    if (!at || !this.folder || !this.threads || !this.name) return nothing;
    return html`<efs-files-thread
      .host=${this.host}
      .efs=${this.efs}
      .place=${this.folder}
      .pollName=${this.name}
      .lens=${this.lens}
      .loadSource=${this.threads}
      .mark=${at.mark}
      .nameOf=${this.nameOf}
    ></efs-files-thread>`;
  }

  /**
   * "About this poll" (one disclosure, closed): who asked (with Add to / Remove from my view), who
   * can vote in full (the gate, by the SDK's label; a custom or unknown gate's sentence and reason),
   * where it is counted, and that it is a standing poll. The words a gate, a test gate or a count
   * chain need live here only. Never an end time: polls have none.
   */
  #about(
    poll: OpenedPoll,
    t: Translator['t'],
    mark: MarkContext | undefined,
    copy: ReturnType<typeof gateCopy>,
    counted: ReturnType<typeof countedOn>,
    tx: string | undefined,
  ) {
    const facts = pollFacts(poll.gate, this.decides);
    const sentence = gateSentence(poll.gate);
    const who = this.nameOf ? askedBy(poll.author, this.shownBy, this.nameOf) : undefined;
    const filesNetwork = this.#filesNetworkLabel();
    const where = counted
      ? 'network' in counted.values
        ? visible(labelParts(counted.values.network), t)
        : tRich(t, 'files.poll.about.chain', { chain: labelParts(counted.values.chain) })
      : filesNetwork !== undefined
        ? visible(labelParts(filesNetwork), t)
        : t('files.poll.about.here');
    return html`<wa-details class="efs-section efs-poll-about" appearance="plain" icon-placement="start">
      <span slot="summary">${t('files.poll.about.title')}</span>
      <div class="efs-poll-facts-box">
        <dl class="efs-facts efs-poll-facts">
          ${
            who
              ? html`<dt>${t('files.poll.facts.asked')}</dt>
                  <dd class="efs-poll-asked">
                    ${this.#person(poll.author)}${humanMark(mark, this.#authorAddress(poll))}${lensToggle(this.host, this.efs, poll.author, 'poll-asked')}
                  </dd>
                  ${
                    who.shownBy
                      ? html`<dt>${t('files.poll.facts.followed')}</dt>
                          <dd class="efs-poll-shown-by">${this.#person(this.shownBy as string)}</dd>`
                      : nothing
                  }`
              : nothing
          }
          <dt>${t('files.poll.facts.who')}</dt>
          <dd class="efs-poll-who efs-trusted" data-label=${poll.gate.label}>${t(facts.who)}</dd>
          ${
            poll.counter
              ? html`<dd class="efs-poll-counter">
                  ${t('files.poll.facts.counter', { address: shortHash(poll.counter.address) })}
                </dd>`
              : nothing
          }
          ${
            sentence
              ? html`<dd class="efs-poll-gate efs-trusted" data-label=${poll.gate.label}>
                  ${t(sentence)}
                </dd>`
              : nothing
          }
          ${
            copy.reason
              ? html`<dd class="efs-poll-gate-reason">
                  ${t('files.poll.gate.reason')}
                  <code translate="no" dir="ltr">${copy.reason}</code>
                </dd>`
              : nothing
          }
          <dt>${t('files.poll.facts.counted')}</dt>
          <dd class="efs-poll-counted"><span translate="no" dir="auto">${/* safe-text: shown parts or our own words, above */ where}</span></dd>
          <dt>${t('files.poll.facts.standing')}</dt>
          <dd class="efs-poll-standing">${t(facts.standing)}</dd>
          ${this.#sameNamed(poll, t)}
          ${
            this.name
              ? html`<dt>${t('files.poll.facts.saved')}</dt>
                  <dd class="efs-poll-saved"><span translate="no" dir="auto">${visible(labelParts(this.name), t)}</span></dd>`
              : nothing
          }
          ${
            tx
              ? html`<dt>${t('files.poll.facts.tx')}</dt>
                  <dd class="efs-poll-tx">${txHashLine(tx, t)}</dd>`
              : nothing
          }
        </dl>
      </div>
    </wa-details>`;
  }

  /**
   * In "About this poll", only when two choices share a caption: each such choice with its tell and
   * its whole value (the revision or exact value), so the short form beside it can be checked.
   */
  #sameNamed(poll: OpenedPoll, t: Translator['t']) {
    const tells = choiceTells(poll.poll.choices);
    const told = poll.poll.choices.flatMap((c, i) => {
      const tell = tells[i];
      return tell ? [{ label: c.label, tell }] : [];
    });
    if (told.length === 0) return nothing;
    return html`<dt>${t('files.poll.facts.sameNamed')}</dt>
      ${told.map(
        (c) => html`<dd class="efs-poll-same-named">
          ${toldLabel(html`<span translate="no" dir="auto">${visible(freeParts(c.label), t)}</span>`, c.tell, t)}
          ${c.tell.full ? html`<br />${valueView(c.tell.full, t)}` : nothing}
        </dd>`,
      )}`;
  }

  /** An account in the About facts, as a person: large, picture, name and address. */
  #person(principal: string) {
    return person({
      ...authorWho(this.efs, principal, undefined, this.host.names.get()),
      size: 'large',
      translator: this.host.translator,
    });
  }

  /** The person's own part: connect, whether they may vote, and taking their vote back. */
  #you(
    poll: OpenedPoll,
    result: Extract<PollView, { phase: 'shown' }>['result'],
    copy: ReturnType<typeof gateCopy>,
    busy: boolean,
    t: Translator['t'],
    elsewhere: Elsewhere | undefined,
    pressOf: (choice: 'retract') => Pressed | undefined,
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
    const mine = voterFor(result, this.#voter());
    if (!mine) return nothing;
    const { vote, eligibility } = mine;
    const retract = vote.voted ? pressOf('retract') : undefined;
    const offer = voterOffer(poll.gate, eligibility);
    const app = offer.verify ? this.#mod?.biomapperChain(poll.poll.count.chainId)?.app : undefined;
    const recheck = this.#recheck.get();
    // Not beside the lock's own "Check again" (one name, another job). Loading while it reads: the
    // click is ignored and focus stays on it.
    const checkAgain =
      offer.checkAgain && !this.#isLocked()
        ? html`<wa-button
            size="s"
            appearance="plain"
            class="efs-poll-eligibility-check"
            ?disabled=${busy}
            ?loading=${recheck === 'checking'}
            @click=${() => void this.#reread('check')}
            >${t('files.poll.checkAgain')}</wa-button
          >`
        : nothing;
    // Plainly, before any click: the wallet is on another network than the one this poll counts on.
    const away =
      elsewhere && connected && connected.chainId !== elsewhere.chainId
        ? html`<p class="efs-poll-elsewhere">${tRich(t, 'files.poll.elsewhere', { network: labelParts(elsewhere.network) })}</p>`
        : nothing;
    // The person's vote is a word on its row ("Your vote"); this line says only what stands in
    // their way (the gate refuses them, or couldn't be asked) and what "Check again" found.
    return html`<div class="wa-stack wa-gap-xs efs-poll-you">
      ${away}
      <p class="efs-poll-yours-line">
        ${
          eligibility === 'NOT_ELIGIBLE'
            ? t('files.poll.you.notEligible')
            : eligibility === 'UNKNOWN'
              ? t('files.poll.you.eligibilityUnknown')
              : nothing
        }
        <span class="efs-poll-recheck-status" role="status"
          >${recheck === 'idle' ? nothing : t(`files.poll.recheck.${recheck}`)}</span
        >
      </p>
      ${
        app
          ? html`<p class="efs-poll-verify">
              ${t('files.poll.verifyLead')}
              <a href=${app} target="_blank" rel="noopener noreferrer" class="efs-poll-verify-link"
                >${t('files.poll.verify')}</a
              >
              ${checkAgain}
            </p>`
          : offer.earlier
            ? html`<p class="efs-poll-earlier">${t('files.poll.you.earlierGeneration')}</p>`
            : checkAgain !== nothing
              ? html`<p class="efs-poll-recheck">${checkAgain}</p>`
              : nothing
      }
      ${
        vote.voted && retract
          ? html`<div class="wa-cluster wa-gap-xs efs-trusted efs-poll-retract-row">
              <wa-button
                size="s"
                appearance="plain"
                class="efs-poll-retract"
                ?disabled=${busy}
                @click=${(event: Event) => void this.#plan(retract, event.currentTarget)}
                >${t('files.poll.retract')}${this.#mark(copy, t, 'efs-poll-mark-button')}</wa-button
              >
            </div>`
          : nothing
      }
    </div>`;
  }

  /**
   * What the last action came to (with "Check again" while voting is locked), above the choices:
   * "Your vote is counted", then, once read back, what it did, as a link to the leader's file ("The
   * front page is now …"). A vote being prepared or sent says so in the same place.
   */
  #status(t: Translator['t'], result: Extract<PollView, { phase: 'shown' }>['result']) {
    const action = this.#action.get();
    const locked = this.#isLocked();
    if (action.phase === 'planning' || action.phase === 'sending')
      return html`<p class="efs-quiet efs-poll-busy" role="status">
        <wa-spinner></wa-spinner>
        ${t(action.phase === 'planning' ? 'files.poll.planning' : 'files.poll.sending')}
      </p>`;
    if (action.phase === 'switching')
      return html`<p class="efs-quiet efs-poll-busy" role="status">
        <wa-spinner></wa-spinner> ${tRich(t, 'files.poll.switching', { network: labelParts(action.network) })}
      </p>`;
    if (action.phase !== 'said' && !locked) return nothing;
    const effect =
      action.phase === 'said' && action.effectFrom !== undefined && result.status === 'PRESENT'
        ? effectLine(pollWords(this.decides).effect, action.effectFrom, result.winner)
        : undefined;
    // The front page IS the Wiki: its line brings the Wiki forward and focuses it, never a
    // navigation away (PM 2026-12-12). The look shows where it applies; a plain poll's leader is
    // only said.
    const show = this.decides === 'front-page' ? this.showWiki : undefined;
    // A claim this tab isn't sending (from before a reload, or another tab's): said plainly, with
    // its hash when the wallet answered one, and the recovery beside Check again.
    const held = this.#claimHeld();
    const view = this.#view.get();
    const voter = this.#voter();
    const ours =
      voter && view.phase === 'shown'
        ? PENDING.get(this.host.saving)?.get(
            voteKey(view.poll.countChain.chainId, view.poll.pollId, voter),
          )
        : undefined;
    // A test network reset since the vote was asked (a local re-seed brings back the same chain,
    // counter and poll id): the head is below a block the page had already seen. Said plainly, with
    // the same confirmed recovery; never cleared by itself, and never said on another network.
    // A vote seen counted above the head is the same case (#countedReset).
    const countedReset = this.#countedReset(held.state);
    const reset =
      countedReset ||
      (held.state.kind === 'held' &&
        result.status === 'PRESENT' &&
        result.basis.chainId === (view.phase === 'shown' ? view.poll.countChain.chainId : -1) &&
        this.#testNetwork(result.basis.chainId) &&
        chainWentBack(held.state.claim, result.basis.blockNumber));
    // The stored claim is shown whenever it is not this tab's own attempt in memory: another tab's,
    // one from before a reload, or a newer one beside a stale attempt here. Its hash and what it
    // asked for are never hidden behind this tab's own message.
    const claimShown =
      countedReset ||
      held.state.kind === 'unreadable' ||
      (held.state.kind === 'held' && ours?.claim !== held.state.claim.id);
    const claimMessage: MessageId = reset ? 'files.poll.claimReset' : 'files.poll.claimed';
    // The store not read yet, or not usable: voting is locked, and it says which.
    const unknown: MessageId | undefined =
      ours === undefined && held.state.kind === 'unknown'
        ? held.state.why === 'loading'
          ? 'files.poll.claimChecking'
          : 'files.poll.claimStoreDown'
        : undefined;
    const message: MessageId =
      action.phase === 'said'
        ? action.message
        : claimShown
          ? claimMessage
          : (unknown ?? 'files.poll.ambiguous');
    const claimSaid = message === 'files.poll.claimed' || message === 'files.poll.claimReset';
    const claimHash =
      claimShown && (held.state.kind === 'held' || held.state.kind === 'counted')
        ? held.state.claim.hash
        : undefined;
    // Not offered while this tab still holds its own attempt and another (or an unreadable value) is
    // stored: the stored one is shown beside this tab's line, with Check again, and nothing is
    // cleared here (a dialog must not promise a vote this tab will not offer).
    const recoverable =
      locked &&
      (held.state.kind === 'held' || held.state.kind === 'unreadable' || countedReset) &&
      !ours?.sending &&
      !claimMismatch(ours?.claim, held.state);
    // What this browser asked for, apart from what the chain shows now (never one for the other).
    // A choice by its index: its caption (with its tell, when another shares it), or its number.
    const choices = view.phase === 'shown' ? view.poll.poll.choices : undefined;
    const named = (i: number, id: 'files.poll.claim.asked' | 'files.poll.claim.chainVote') => {
      const n = namedChoice(choices, i, t);
      return tRich(t, id, { label: n.label }, n.wrap);
    };
    const claimLines =
      claimShown && held.state.kind === 'held'
        ? (() => {
            const { choice } = held.state.claim;
            const mine = voterFor(result, voter);
            const asked =
              choice === 'retract'
                ? t('files.poll.claim.askedRetract')
                : named(choice, 'files.poll.claim.asked');
            const now =
              mine === undefined
                ? undefined
                : mine.vote.voted
                  ? named(mine.vote.choice, 'files.poll.claim.chainVote')
                  : t('files.poll.claim.chainNone');
            return html`<p class="efs-poll-claim-asked">${asked}</p>
              ${now ? html`<p class="efs-poll-claim-chain">${now}</p>` : nothing}`;
          })()
        : nothing;
    return html`<div class="efs-trusted efs-poll-status">
      <wa-callout
        size="small"
        class="efs-poll-outcome"
        variant=${action.phase === 'said' ? action.variant : 'warning'}
      >
        <div class="wa-stack wa-gap-2xs">
          <div class="wa-stack wa-gap-2xs" role="status">
            <p
              class=${
                message === 'files.poll.claimed'
                  ? 'efs-poll-claimed'
                  : message === 'files.poll.claimReset'
                    ? 'efs-poll-claimed efs-poll-claim-reset'
                    : ''
              }
            >
              ${tRich(t, message, shownValues(action.phase === 'said' ? action.values : undefined, freeParts))}
            </p>
            ${
              claimShown && !claimSaid
                ? html`<p
                    class=${
                      claimMessage === 'files.poll.claimReset'
                        ? 'efs-poll-claimed efs-poll-claim-reset'
                        : 'efs-poll-claimed'
                    }
                  >
                    ${t(claimMessage)}
                  </p>`
                : nothing
            }
            ${claimLines}
            ${claimHash ? html`<p class="efs-poll-claimed-tx">${txHashLine(claimHash, t)}</p>` : nothing}
            ${
              effect
                ? html`<p class="efs-poll-effect">
                    ${
                      show
                        ? html`<button
                            type="button"
                            class="efs-link-button efs-poll-effect-show"
                            @click=${() => show()}
                          >
                            ${tRich(t, effect.id, shownValues(effect.values, labelParts))}
                          </button>`
                        : tRich(t, effect.id, shownValues(effect.values, labelParts))
                    }
                  </p>`
                : nothing
            }
          </div>
          ${
            locked
              ? html`<div class="wa-cluster wa-gap-xs">
                  <wa-button
                    size="s"
                    class="efs-poll-check"
                    @click=${() => {
                      void claimsFor(this.host)?.refresh();
                      void this.#read();
                    }}
                    >${t('files.poll.checkAgain')}</wa-button
                  >
                  ${
                    recoverable
                      ? html`<wa-button
                          size="s"
                          appearance="plain"
                          class="efs-poll-recover"
                          @click=${() => {
                            // Read now, as the person presses, and remembered: the dialog shows
                            // this attempt, and confirm clears it, never a newer one.
                            const now = this.#claimHeld();
                            if (claimMismatch(ours?.claim, now.state)) {
                              // Changed under the press: this tab's own attempt beside another.
                              this.#claimTick.set(this.#claimTick.get() + 1);
                              return;
                            }
                            this.#recoverSeen = now.key ? seenClaim(now.key, now.state) : undefined;
                            this.#recoverClaim =
                              now.state.kind === 'held' || now.state.kind === 'counted'
                                ? now.state.claim
                                : undefined;
                            if (this.#recoverSeen) this.#recovering.set(true);
                          }}
                          >${t('files.poll.recover.open')}</wa-button
                        >`
                      : nothing
                  }
                </div>`
              : action.phase === 'said' &&
                  (action.message === 'files.poll.refreshToVote' ||
                    action.message === 'files.poll.claimBehind')
                ? html`<div class="wa-cluster wa-gap-xs">
                    <wa-button
                      size="s"
                      class="efs-poll-refresh"
                      @click=${() => {
                        this.#setAction({ phase: 'idle' });
                        void this.#read();
                      }}
                      >${t('files.poll.refresh')}</wa-button
                    >
                  </div>`
                : nothing
          }
        </div>
      </wa-callout>
    </div>`;
  }

  #onReply = (event: Event): void => {
    const view = this.#view.get();
    const voter = this.#voter();
    if (!this.counts || !voter || view.phase !== 'shown' || this.#acting()) return;
    const key = voteKey(view.poll.countChain.chainId, view.poll.pollId, voter);
    if (key !== (event as CustomEvent<string>).detail) return;
    const item = PENDING.get(this.host.saving)?.get(key);
    if (!item || item.sending) return;
    this.#reconcile(view);
    if (item.outcome.reread) void this.#read();
  };

  /** Whether the site's config marks `chainId` a test network (the files network, or a count one). */
  #testNetwork(chainId: number): boolean {
    const n = this.host.network.get();
    if ('network' in n && n.network.definition.chainId === chainId)
      return n.network.definition.testnet === true;
    return this.#networks().some(
      (c) => c.definition.chainId === chainId && c.definition.testnet === true,
    );
  }

  #isLocked(): boolean {
    const view = this.#view.get();
    const voter = this.#voter();
    if (!this.counts || !voter || view.phase !== 'shown') return false;
    return (
      (PENDING.get(this.host.saving)?.has(
        voteKey(view.poll.countChain.chainId, view.poll.pollId, voter),
      ) ??
        false) ||
      this.#claimLocks(this.#claimHeld().state)
    );
  }

  /**
   * Whether the stored state locks voting: a claim (held), an unreadable record, a store not read
   * or not usable. A vote seen counted never does, unless a test network reset put the head below
   * its block (#countedReset): said like a claim above the head, with the same recovery.
   */
  #claimLocks(state: ClaimState): boolean {
    if (state.kind === 'none') return false;
    if (state.kind === 'counted') return this.#countedReset(state);
    return true;
  }

  /** A vote seen counted above the count chain's head, on a test network: only a reset does that. */
  #countedReset(state: ClaimState): boolean {
    const view = this.#view.get();
    return (
      state.kind === 'counted' &&
      view.phase === 'shown' &&
      view.result.status === 'PRESENT' &&
      view.result.basis.chainId === view.poll.countChain.chainId &&
      this.#testNetwork(view.result.basis.chainId) &&
      countedAboveHead(state.claim, view.result.basis.blockNumber)
    );
  }

  /**
   * This browser's claim on a vote in flight for the poll shown and the connected account (its
   * key, and what is stored there): from this tab before a reload, or from another tab.
   */
  #claimHeld(): { readonly key: string | undefined; readonly state: ClaimState } {
    this.#claimTick.get();
    const view = this.#view.get();
    const voter = this.#voter();
    const store = this.host ? claimsFor(this.host) : undefined;
    if (store && this.#subscribed !== store && this.isConnected) {
      this.#subscribed = store;
      store.subscribe(
        (before, mine, recovered) => this.#claimsChanged(before, mine, recovered),
        this.#returns.signal,
      );
    }
    if (!store || !voter || view.phase !== 'shown' || !view.poll.counter)
      return { key: undefined, state: { kind: 'none' } };
    const key = claimKey(
      view.poll.countChain.chainId,
      view.poll.counter.address,
      view.poll.pollId,
      voter,
    );
    return { key, state: store.read(key) };
  }

  /**
   * The claims changed (another tab's write, this tab's, or a re-read): lock or unlock, and read
   * the poll again once unlocked. `before` is what was shown just before: only a claim shown then
   * (held, or unreadable) asks for a read once it has gone. The first read of the store (`loading`
   * before) asks for none: the poll's own read is current. A store usable again by itself after it
   * couldn't be used (`recovered`: its retry, or another tab's message, maybe minutes later) asks
   * for one: another tab's vote may have been counted meanwhile (issue 138). Check again and a
   * return read the poll themselves, so they never come as `recovered`. This tab's own write
   * (`mine`) only draws again: its send and settlement read for themselves (as a storage event
   * never fired in the tab that wrote).
   */
  #claimsChanged(before: ClaimsBefore, mine: boolean, recovered: boolean): void {
    if (mine) {
      this.#claimTick.set(this.#claimTick.get() + 1);
      return;
    }
    const { key: claimed } = this.#claimHeld();
    const view = this.#view.get();
    const voter = this.#voter();
    const pendingHere =
      voter !== undefined &&
      view.phase === 'shown' &&
      (PENDING.get(this.host.saving)?.has(
        voteKey(view.poll.countChain.chainId, view.poll.pollId, voter),
      ) ??
        false);
    const was =
      this.counts !== undefined &&
      (pendingHere || (claimed !== undefined && claimShownIn(before(claimed))));
    this.#claimTick.set(this.#claimTick.get() + 1);
    // The store first read (after a reload) shows a claim the poll's read already settled: the
    // read-back is checked against the view shown now, with no new read (#reconcile).
    if (
      !pendingHere &&
      claimed !== undefined &&
      view.phase === 'shown' &&
      before(claimed).kind === 'unknown' &&
      this.#claimHeld().state.kind === 'held'
    )
      this.#reconcile(view);
    // The recovery is open for an entry that is no longer there as seen (another tab's newer
    // claim, or resolved): it closes, clearing nothing, and the new state is shown.
    const seen = this.#recoverSeen;
    if (this.#recovering.get() && seen) {
      const { key, state: now } = this.#claimHeld();
      if (!key || !stillSeen(seen, key, now)) {
        this.#recoverConfirmed = false;
        this.#recoverSeen = undefined;
        this.#recoverClaim = undefined;
        this.#recovering.set(false);
        void this.updateComplete.then(() => this.#refocus());
      }
    }
    // This tab's own attempt whose stored record moved on in another tab (gone, or counted): read
    // again too, so #reconcile drops it or says it counted (memoryForgotten).
    const forgotten = (() => {
      if (!pendingHere || claimed === undefined || voter === undefined || view.phase !== 'shown')
        return false;
      const item = PENDING.get(this.host.saving)?.get(
        voteKey(view.poll.countChain.chainId, view.poll.pollId, voter),
      );
      const store = claimsFor(this.host);
      return (
        item !== undefined && store !== undefined && memoryForgotten(item, store.read(claimed))
      );
    })();
    if (was && (!this.#isLocked() || forgotten) && !this.#acting()) {
      // The other tab's vote was read back, refused or cleared: no longer "may still be waiting".
      const action = this.#action.get();
      if (action.phase === 'said' && action.message === 'files.poll.claimed')
        this.#setAction({ phase: 'idle' });
      void this.#read();
    } else if (recovered && view.phase === 'shown' && !this.#acting()) void this.#read();
  }

  /**
   * The person's deliberate recovery, after the warning: this browser's claim on the vote shown
   * goes (an unreadable value goes whole), and this tab's own lock with it unless its send is
   * still waiting on the wallet. Voting is offered again: a second vote may be paid for too.
   */
  async #recover(seen: SeenClaim | undefined): Promise<void> {
    const view = this.#view.get();
    const voter = this.#voter();
    // Only the entry the person was shown when they opened the recovery (its attempt id; a value
    // that can't be read goes whole). If it changed meanwhile (another tab's newer claim, or it
    // was resolved), nothing is cleared: the new state is shown instead.
    const { key, state: now } = this.#claimHeld();
    const store = claimsFor(this.host);
    const cleared =
      seen !== undefined &&
      key !== undefined &&
      store !== undefined &&
      stillSeen(seen, key, now) &&
      (await store.clear(key, seenTarget(seen)));
    if (!cleared) {
      this.#claimTick.set(this.#claimTick.get() + 1);
      // Still the entry the person confirmed: the store refused the clear (logged by
      // vote-claim.ts). It is said, never a silent close; the vote stays locked. Changed meanwhile:
      // the new state is shown.
      const after = this.#claimHeld();
      this.#setAction(
        refusedClear(seen, key, after.key === key ? after.state : { kind: 'none' }) === 'failed'
          ? { phase: 'said', message: 'files.poll.recoverFailed', variant: 'warning' }
          : { phase: 'idle' },
      );
      return;
    }
    // This tab's in-memory lock goes only if it is that same attempt (matched by attempt id, so an
    // unreadable value never matches it) and not still waiting on the wallet: a stale attempt here
    // stays until its own read-back.
    if (voter && view.phase === 'shown' && seen?.id) {
      const pending = PENDING.get(this.host.saving);
      const k = voteKey(view.poll.countChain.chainId, view.poll.pollId, voter);
      const item = pending?.get(k);
      if (item && !item.sending && item.claim === seen.id) pending?.delete(k);
    }
    this.#claimTick.set(this.#claimTick.get() + 1);
    this.#setAction({ phase: 'idle' });
  }

  #reconcile(view: Extract<PollView, { phase: 'shown' }>): boolean {
    const voter = this.#voter();
    if (!voter || this.#acting()) return false;
    const key = voteKey(view.poll.countChain.chainId, view.poll.pollId, voter);
    const pending = PENDING.get(this.host.saving);
    const item = pending?.get(key);
    if (!item) {
      // A claim from before a reload or from another tab: reconciled only by the read-back (the
      // account's own vote, the claimed choice, at or past the block it was asked at).
      const held = this.#claimHeld();
      if (held.key && held.state.kind === 'held' && view.result.status === 'PRESENT') {
        const { choice, floor: from } = held.state.claim;
        const plan = {
          chainId: view.poll.countChain.chainId,
          pollId: view.poll.pollId,
          account: voter,
          action: choice === 'retract' ? 'retract' : 'vote',
          ...(choice === 'retract' ? {} : { choice }),
        } as Pick<VotePlan, 'chainId' | 'pollId' | 'account' | 'action' | 'choice'>;
        const floor = BigInt(from);
        if (reflectsVote(plan, floor, view.result)) {
          // Settled at the read-back's own count block (never the floor): only this entry (its
          // attempt id); a newer claim made meanwhile stays.
          void claimsFor(this.host)
            ?.settle(held.key, held.state.claim.id, view.result.basis.blockNumber)
            .then(() => this.#claimTick.set(this.#claimTick.get() + 1));
          this.#setAction({
            phase: 'said',
            message: 'files.poll.observed',
            variant: 'neutral',
            ...(held.state.claim.hash ? { txHash: held.state.claim.hash } : {}),
            observed: { plan: plan as VotePlan, floor, winner: view.result.winner.index },
          });
          this.dispatchEvent(
            new CustomEvent(POLL_COUNTED_EVENT, {
              bubbles: true,
              composed: true,
              detail: this.file?.subject,
            }),
          );
          return false;
        }
      }
      const action = this.#action.get();
      if (action.phase === 'said' && action.observed) {
        const { plan, floor, winner } = action.observed;
        if (
          view.result.status !== 'PRESENT' ||
          view.result.winner.index !== winner ||
          !reflectsVote(plan, floor, view.result)
        )
          this.#setAction({ phase: 'idle' });
      }
      return false;
    }
    const { plan, floor, outcome, receipt, network, before } = item;
    if (!outcome.locked) {
      // A detached request was rejected or reverted. Show it once, including any fee/hash.
      pending?.delete(key);
      this.#setAction({ phase: 'said', ...outcome });
      return false;
    }
    // Memory follows the stored record: this tab's own attempt, no longer waiting on the wallet, is
    // dropped when the store records a counted vote (read back elsewhere, or a counted record put
    // back), or when its record is gone (refused, or allowed again, in another tab) and a read at or
    // past its block shows the account's vote is something else. A read below its block keeps it:
    // the attempt may still be in the pool, and a vote stored later beside it is the mismatch
    // (claimMismatch), shown with Check again. A read showing it counted is said below.
    const store = claimsFor(this.host);
    const stored = store?.read(claimKey(plan.chainId, plan.to, plan.pollId, plan.account));
    const counted = view.result.status === 'PRESENT' && reflectsVote(plan, floor, view.result);
    if (
      stored &&
      memoryForgotten(item, stored) &&
      !counted &&
      (stored.kind === 'counted' ||
        (view.result.status === 'PRESENT' && view.result.basis.blockNumber >= floor))
    ) {
      pending?.delete(key);
      this.#setAction({ phase: 'idle' });
      return false;
    }
    if (
      item.sending ||
      view.result.status !== 'PRESENT' ||
      !reflectsVote(plan, floor, view.result)
    ) {
      this.#setAction({ phase: 'said', ...outcome });
      return false;
    }
    pending?.delete(key);
    // Read back as counted: this attempt's claim becomes counted at the read-back's own count block
    // (only while the entry is still its own; never the floor, never a head estimate).
    if (item.claim !== undefined)
      void claimsFor(this.host)
        ?.settle(
          claimKey(plan.chainId, plan.to, plan.pollId, plan.account),
          item.claim,
          view.result.basis.blockNumber,
        )
        .then(() => this.#claimTick.set(this.#claimTick.get() + 1));
    // For a lost wallet response we know only the choice on record, not which send did it.
    const said = receipt
      ? sendOutcome(receipt, plan.action, network, true)
      : { ...outcome, message: 'files.poll.observed' as const, variant: 'neutral' as const };
    this.#setAction({
      phase: 'said',
      ...said,
      observed: { plan, floor, winner: view.result.winner.index },
      ...(receipt && before !== undefined ? { effectFrom: before } : {}),
    });
    this.dispatchEvent(
      new CustomEvent(POLL_COUNTED_EVENT, {
        bubbles: true,
        composed: true,
        detail: this.file?.subject,
      }),
    );
    return receipt !== undefined;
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

  /**
   * The deliberate recovery's confirm: what being wrong costs (a second fee; on Humanode mainnet,
   * real funds), before this browser's claim on a vote in flight is cleared.
   */
  #recoverDialog(t: Translator['t']) {
    // Open only for the attempt it was opened on: another poll or account in view (the scope), or
    // that entry changed (resolved, or replaced by a newer claim): closed, clearing nothing, and the
    // new state is shown.
    const seen = this.#recoverSeen;
    const held = this.#claimHeld();
    if (!seen || !held.key || !stillSeen(seen, held.key, held.state)) {
      queueMicrotask(() => {
        if (this.#recoverSeen !== seen) return;
        this.#recoverConfirmed = false;
        this.#recoverSeen = undefined;
        this.#recoverClaim = undefined;
        this.#recovering.set(false);
        void this.updateComplete.then(() => this.#refocus());
      });
      return nothing;
    }
    const target = this.#recoverClaim;
    const view = this.#view.get();
    // The choice asked for: its caption (with its tell, when another shares it), or its number.
    const asked =
      target && target.choice !== 'retract'
        ? namedChoice(view.phase === 'shown' ? view.poll.poll.choices : undefined, target.choice, t)
        : undefined;
    const when = target
      ? new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
        }).format(target.at)
      : undefined;
    return html`<wa-dialog
      class="efs-poll-recover-dialog"
      label=${t('files.poll.recover.title')}
      open
      @wa-after-hide=${(event: Event) => {
        if (event.target !== event.currentTarget) return;
        const confirmed = this.#recoverConfirmed;
        const seen = this.#recoverSeen;
        this.#recoverConfirmed = false;
        this.#recoverSeen = undefined;
        this.#recoverClaim = undefined;
        this.#recovering.set(false);
        if (confirmed) void this.#recover(seen);
        void this.updateComplete.then(() => this.#refocus());
      }}
    >
      <div class="wa-stack wa-gap-s">
        <div class="wa-stack wa-gap-2xs efs-poll-recover-target">
          ${
            target
              ? html`<p class="efs-poll-recover-asked">
                    ${
                      target.choice === 'retract'
                        ? t('files.poll.recover.askedRetract', { when: when ?? '' })
                        : tRich(
                            t,
                            'files.poll.recover.asked',
                            { label: asked?.label ?? freeParts(''), when: when ?? '' },
                            asked?.wrap,
                          )
                    }
                  </p>
                  ${
                    target.hash
                      ? html`<p class="efs-poll-recover-tx">${txHashLine(target.hash, t)}</p>`
                      : html`<p class="efs-poll-recover-nohash">${t('files.poll.recover.noHash')}</p>`
                  }`
              : html`<p class="efs-poll-recover-unreadable">
                  ${t('files.poll.recover.unreadable')}
                </p>`
          }
        </div>
        <p>${t('files.poll.recover.check')}</p>
        <p><strong>${t('files.poll.recover.cost')}</strong></p>
      </div>
      <wa-button
        slot="footer"
        class="efs-poll-recover-cancel"
        @click=${(event: Event) => this.#close(event)}
        >${t('files.poll.recover.cancel')}</wa-button
      >
      <wa-button
        slot="footer"
        variant="danger"
        class="efs-poll-recover-confirm"
        @click=${(event: Event) => {
          this.#recoverConfirmed = true;
          this.#close(event);
        }}
        >${t('files.poll.recover.confirm')}</wa-button
      >
    </wa-dialog>`;
  }

  /**
   * The review's sentence, each choice it names with its tell where another choice shares its
   * caption ("Change your vote from Community 0x1a2b…3c4d to Community 0x5e6f…7a8b"), and the
   * whole values behind Details. A poll whose captions are distinct reads as before.
   */
  #reviewWhat(what: ReviewWhat, t: Translator['t']) {
    const told = what.told;
    const wrap = told
      ? Object.fromEntries(
          (['from', 'label'] as const).flatMap((k) => {
            const tell = told[k];
            if (!tell) return [];
            // A previous vote past the ballot's list: its number alone, never the SDK's "#n".
            if (k === 'from' && what.offList) return [[k, () => tellView(tell, t)]];
            return [[k, (shown: unknown) => toldLabel(shown, tell, t)]];
          }),
        )
      : undefined;
    const sentence = html`<p class="efs-poll-review-what">${tRich(t, what.id, shownValues(what.values, freeParts), wrap)}</p>`;
    const values = what.values as Readonly<Record<string, string>>;
    const whole = told
      ? (['from', 'label'] as const).flatMap((k) => {
          const tell = told[k];
          const caption = values[k];
          return tell?.full && caption !== undefined ? [{ caption, tell, full: tell.full }] : [];
        })
      : [];
    if (whole.length === 0) return sentence;
    return html`${sentence}${reviewDetails(
      t,
      html`<dl class="efs-facts efs-poll-review-values">
        ${whole.map(
          (
            w,
          ) => html`<dt>${toldLabel(html`<span translate="no" dir="auto">${visible(freeParts(w.caption), t)}</span>`, w.tell, t)}</dt>
            <dd>${valueView(w.full, t)}</dd>`,
        )}
      </dl>`,
    )}`;
  }

  /** The review: what the vote does, the gate, and its cost before the wallet is asked. */
  #review(planned: Planned, copy: ReturnType<typeof gateCopy>, t: Translator['t']) {
    const { elsewhere, what } = planned;
    const n = this.host.network.get();
    // The cost is in the coin of the chain the vote is sent on: the count network's when elsewhere.
    const symbol = elsewhere
      ? elsewhere.symbol
      : 'network' in n
        ? n.network.definition.nativeCurrency?.symbol
        : undefined;
    // Said in the review, before the wallet is asked: it switches first, so it asks twice (three
    // times if it has to add the chain first, which only the wallet knows).
    const switchFirst =
      elsewhere !== undefined && this.host.saving.walletOn(elsewhere.chainId) === undefined;
    const { fee } = planned.result.review;
    const cost = { expected: shownCoins(fee.expected, 'nearest'), max: shownCoins(fee.max, 'up') };
    const costLine = symbol
      ? t('files.poll.review.cost', { ...cost, symbol })
      : elsewhere
        ? tRich(t, 'files.poll.review.costOn', { ...cost, network: labelParts(elsewhere.network) })
        : t('files.poll.review.costNoSymbol', cost);
    // Votes are public: said before the wallet is asked, by the network the vote is sent to (the
    // count network's when elsewhere, else the one in view).
    const recordedOn =
      elsewhere?.network ?? ('network' in n ? n.network.definition.label : undefined);
    const retract = planned.result.plan.action === 'retract';
    const publicLine = recordedOn
      ? tRich(t, retract ? 'files.poll.review.publicRetract' : 'files.poll.review.public', {
          network: labelParts(recordedOn),
        })
      : t(retract ? 'files.poll.review.publicRetractHere' : 'files.poll.review.publicHere');
    const asks = !switchFirst
      ? t('files.poll.review.once')
      : elsewhere?.add
        ? tRich(t, 'files.poll.review.twiceOrAdd', { network: labelParts(elsewhere.network) })
        : t('files.poll.review.twice');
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
        this.#setAction({ phase: 'idle' });
        void this.updateComplete.then(() => this.#refocus());
      }}
    >
      <div class="wa-stack wa-gap-s">
        ${this.#reviewWhat(what, t)}
        <!-- The account the vote is sent as, as a person (PM, 2026-12-14: the account stays visible). -->
        <dl class="efs-facts efs-poll-review-account">
          <dt>${t('files.poll.review.account')}</dt>
          <dd>${person({
            address: planned.result.plan.account,
            name: this.host.names.get().of(planned.result.plan.account).name,
            size: 'inline',
            translator: this.host.translator,
          })}</dd>
        </dl>
        ${
          // Whose votes count: a Test or Verified mark stays on the page, and a press on it shows
          // its sentence; a custom gate's mark keeps its sentence visible, as a gate with none.
          markFace(copy)?.explained
            ? html`<div class="efs-review-line efs-poll-review-gate-line">
                ${this.#markHelp(
                  copy,
                  t,
                  'efs-poll-mark-review',
                  `${this.#titleId}-review-gate`,
                  html`<p class="efs-poll-review-gate">${t(copy.line)}</p>`,
                  true,
                )}
              </div>`
            : html`${
                copy.mark
                  ? html`<div class="efs-review-line efs-poll-review-gate-line">
                      ${this.#mark(copy, t, 'efs-poll-mark-review', true)}
                    </div>`
                  : nothing
              }<p class="efs-poll-review-gate">${t(copy.line)}</p>`
        }
        <p class="efs-poll-review-public">${publicLine}</p>
        <p class="efs-poll-cost">${this.#mod && onHumanodeMainnet(this.#mod.BIOMAPPER_CHAINS, planned.result.plan.chainId) ? html`<strong>${t('files.poll.review.humanode')}</strong> ` : nothing}${costLine}</p>
        ${
          switchFirst && elsewhere
            ? html`<p class="efs-poll-review-switch">
                ${tRich(t, 'files.poll.review.switchFirst', { network: labelParts(elsewhere.network) })}
              </p>`
            : nothing
        }
        <p class="efs-quiet efs-poll-review-asks">${asks}</p>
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
        >${t(planned.result.plan.action === 'retract' ? 'files.poll.review.sendRetract' : 'files.poll.review.sendVote')}${this.#mark(copy, t, 'efs-poll-mark-button')}</wa-button
      >
    </wa-dialog>`;
  }
}
