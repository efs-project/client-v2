// What a save's result means to the person. Pure, so tested against every state and the SDK's
// real (code, retry) pairs.
//
// Copy rules (PM, 2026-11-24): never say "saved" before COMPLETE; "Saved · confirming" until
// final, then "Saved"; a reorg is "undone by the network" and re-sending is the person's choice;
// abandoning is not undo; a race with another author reads as "someone else changed it", never
// as the person's save failing; "nothing was sent" only when the SDK proves it.
//
// Order, as the PM's ledger says: the state, then reason.code, then reason.retry. Structured
// fields (`revert`, `wallet`) refine a code; `detail` is free text for logs and never decides.
// Continue is offered only when the same plan can go on: by code (a declined part, a wallet
// switched away) or, for codes this version doesn't name, by retry "transient"/"after-reconcile".

import type { Hex, Reason } from '@efs/sdk';
import type { SequenceProgress, WalletAnswerReason } from '@efs/sdk/actions';
import type { MessageId } from '../ui/i18n.ts';
import { isCrossContextRefusal } from './save-guard.ts';

export type SaveOutcome =
  | { readonly kind: 'saved' }
  | { readonly kind: 'confirming' }
  /** Some parts are on chain. `canContinue`: the same plan can finish ("Continue to finish"). */
  | {
      readonly kind: 'partial';
      readonly committed: number;
      readonly total: number;
      readonly canContinue: boolean;
    }
  /** The person declined part `part` (1-based) of a save already partly on chain. */
  | {
      readonly kind: 'declined';
      readonly committed: number;
      readonly total: number;
      readonly part: number;
    }
  /** Sent; the network hasn't answered yet (or the answer was lost). Settles by itself. */
  | { readonly kind: 'checking' }
  /** The wallet lost its connection mid-send: it may have relayed. Settles by itself. */
  | { readonly kind: 'wallet-lost' }
  /** A reorg took a committed part back and it was dropped. Sending again is the person's choice. */
  | { readonly kind: 'undone' }
  /** A reorg took a committed part back; it's in flight again and may still land. Settles itself. */
  | { readonly kind: 'undone-checking' }
  /**
   * Sent, but proven not committed before its deadline (EXPIRED). Nothing of it was saved;
   * `committed` > 0 means earlier parts are on chain. Send again (resume) is the person's click.
   */
  | {
      readonly kind: 'expired';
      readonly committed: number;
      readonly total: number;
    }
  /** Not started and no reason recorded (e.g. listed after a reload): it didn't go through. */
  | { readonly kind: 'not-through' }
  /** Declined in the wallet before anything was sent. */
  | { readonly kind: 'refused' }
  /**
   * The file changed after it was opened (an edit by the same account won the race). When some
   * parts were already sent (`committed` > 0) they stay on chain but won't appear as a file.
   */
  | { readonly kind: 'changed'; readonly committed: number }
  /** This plan can't be sent as prepared; `error` names the ledger's refusal when known. */
  | { readonly kind: 'stale'; readonly error?: string }
  /**
   * The wallet moved to another account or network before this part was sent; switch back,
   * Continue. "Nothing was sent" only with nothing committed; past that, "The rest wasn't sent".
   */
  | {
      readonly kind: 'wallet-mismatch';
      readonly committed: number;
      readonly total: number;
      readonly account?: string;
      readonly chainId?: number;
    }
  /**
   * Too large for one transaction (OVER_TX_GAS_CAP), after the SDK split what it can: what's left
   * is one file's content or one statement. `parts`: how many transactions it needs
   * (`reason.gas.suggestedParts`; absent on a save recorded by an older SDK). Never "failed".
   */
  | {
      readonly kind: 'too-large';
      readonly committed: number;
      readonly total: number;
      readonly parts?: number;
    }
  /**
   * The wallet can't cover the transaction's gas limit (INSUFFICIENT_FUNDS, sdk-v2 4043ce7). The
   * save stays in flight, and Send again sends the same plan again (sdk-v2 f1c5625), so it can
   * never land twice: after a top-up it goes at once. `gasLimit` is set for a single send, never
   * for a batch. A save is charged only the gas it uses: never say it costs `gasLimit`.
   */
  | { readonly kind: 'funds'; readonly gasLimit?: bigint }
  /**
   * Not sent: every network connection that answered refused to simulate the part, for its own
   * eth_estimateGas cap (RPC_ERROR with `reason.rpcGasCap`, sdk-v2 e94943a; Geth and reth cap it
   * at 50M by default). `cap` is the lowest cap; `need` is the part's planned whole gas, when the
   * caller holds the plan (the banner's resume doesn't). An endpoint without that cap can estimate
   * it, so the same plan may go again once one is added. No endpoint is named.
   */
  | {
      readonly kind: 'gas-cap';
      readonly committed: number;
      readonly total: number;
      readonly cap: bigint;
      readonly need?: bigint;
    }
  /**
   * Send again after a funds refusal, with under a minute left before the plan's deadline: the
   * same plan isn't sent again (IN_FLIGHT, ALREADY_ATTEMPTED, no twin). It waits until reconcile
   * proves it never went out (EXPIRED); then Send again plans it anew. Nothing to press meanwhile.
   */
  | { readonly kind: 'funds-late' }
  /**
   * The deployment document's fee schedule isn't this chain's (UNSUPPORTED_PROFILE with
   * `reason.feeSchedule`). Nothing was sent. `schedules` is every schedule the chain's price fits,
   * in the SDK's order; empty for a price the SDK doesn't know.
   */
  | {
      readonly kind: 'fee-schedule';
      readonly document: string;
      readonly schedules: readonly string[];
    }
  /**
   * BUSY (sdk-v2 issues 81, 82): another call owns this save, or holds this account's journal, so
   * this call asked no wallet and changed nothing. `save`: the press was on a save already
   * recorded (Continue, Send again, Stop, Discard): it is busy elsewhere (never cancelled, never "press again now"). Without it, a
   * new save met another submission of the account. Never a failure of the save; a background
   * check's BUSY is never shown at all (saves-state.ts keeps the last view).
   */
  | { readonly kind: 'busy'; readonly save?: true }
  /**
   * UNRESOLVED (sdk-v2 issue 81, retry "after-review"): a part may already be on chain but this
   * device can't prove it (an older SDK's save, or a link another writer left), so the SDK never
   * sends it again on its own. Needs the person's review, never "checking": they check their
   * wallet's activity, or stop and save again, knowing that can cost a second fee. Never Continue.
   */
  | { readonly kind: 'unresolved'; readonly committed: number; readonly total: number }
  /**
   * DISCARDED (sdk-v2 issue 77): the person discarded a part's damaged attempt, so the save is
   * abandon-only: Stop, never Continue.
   */
  | { readonly kind: 'discarded'; readonly committed: number; readonly total: number }
  /** This browser won't keep the save journal (e.g. some private modes): saving is off here. */
  | { readonly kind: 'no-journal' }
  /**
   * Not sent: the SDK's journal can't coordinate saves across this site's tabs here (no Web Locks,
   * `crossContext: false`), so the save guard asked the wallet nothing (save-guard.ts). Nothing to
   * press: it goes once the site is opened where it can.
   */
  | { readonly kind: 'no-cross-context' }
  | { readonly kind: 'abandoned' }
  /** Not sent, for a reason this version doesn't name. Never shown as success. */
  | { readonly kind: 'not-sent'; readonly code: string; readonly canRetry: boolean }
  /**
   * Nothing was sent: the plan's deadline has passed on this device's clock and the network has
   * made no block since (CHAIN_STALLED, sdk-v2 daf14c8). The same plan goes once a block lands.
   * `minutes` since the last block, when that is 2 or more.
   */
  | { readonly kind: 'stalled'; readonly minutes?: number }
  /**
   * A call threw, and the SDK says that call sent nothing, but earlier parts of the save may be on
   * chain (or it can't tell): "nothing new was sent", never "nothing was saved".
   */
  | { readonly kind: 'nothing-new' }
  /**
   * RESPLIT (sdk-v2 a03ba84): a part turned out too large for one transaction, and cutting it
   * needs more wallet approvals than the review said (`before`; `now`). Nothing more was sent,
   * and the save asks first: "This save now needs N approvals (it was M). Continue?" Continue
   * resumes; "Not now" leaves it, PARTIAL (`committed` of `total` saved) or not started, listed,
   * with Continue. `later`: the person said "Not now" (the caller's record, never the SDK's).
   */
  | {
      readonly kind: 'resplit';
      readonly committed: number;
      readonly total: number;
      readonly before?: number;
      readonly now?: number;
      readonly later?: boolean;
    }
  /**
   * The save's record doesn't match what it recorded (EfsFault INVARIANT, sdk-v2 a03ba84):
   * corrupted, or written by another version. This attempt sent nothing (parts sent before it, on
   * a resume, stay sent: never "nothing was sent"); never offered again (no retry loop).
   */
  | { readonly kind: 'damaged' }
  /**
   * Held back (ALREADY_ATTEMPTED): the same publication is already on its way, an earlier attempt
   * (`twin`) still open or committed and not yet final. This call sent nothing, and the twin may
   * land or have landed, so never "nothing was saved". Whether it's the same save again or another
   * save of the same bytes is the caller's to tell (`twinStanding`, from the saves listed).
   */
  | {
      readonly kind: 'held';
      readonly committed: number;
      readonly total: number;
      readonly twin?: Twin;
    }
  /**
   * Not sent: an earlier attempt of this journal holds the ledger nonce this save would use
   * (NONCE_IN_FLIGHT, sdk-v2 3d1b08f + 99463f3), so only one of the two could land. `holder` is the
   * SDK's: `unanswered` when no answer from its wallet request was recorded (a hidden prompt, a
   * reload mid-prompt, or a hash the journal lost): the request may still be open, or the wallet may
   * already have sent it. So: check the wallet's activity, reject any request still open, and Send
   * anyway (`passHold`) only if the earlier one wasn't sent, since otherwise it can cost a second
   * fee (SDK owner, 2026-12-13). Otherwise ("pending": no receipt yet; "unchecked": its receipt
   * couldn't be read) this one waits for it and goes again by the person's press. Every case says
   * this save wasn't sent, never "nothing was sent": the earlier one may have been.
   */
  | {
      readonly kind: 'nonce-held';
      readonly committed: number;
      readonly total: number;
      readonly holder: NonceHolder;
      /**
       * The holder's record is damaged past recovery (sdk-v2 issue 77: `holder.damaged`, retry
       * "after-review"; a recovered one, "after-reconcile", holds only its own nonce and settles
       * like any other): it holds every nonce of the account until the person discards it.
       */
      readonly lost?: true;
      /**
       * That record was discarded here (the caller's record of the person's press, never the
       * SDK's): this save may go again by their press, and the SDK decides at the send.
       */
      readonly cleared?: true;
    }
  /**
   * The part in flight has a receipt that says reverted (SequenceProgress.current.receipt, sdk-v2
   * 3d1b08f): its transaction failed on chain, said at once, before finality. The part stays in
   * flight until the SDK proves it EXPIRED (a reorg could still change the receipt), then Send
   * again. Nothing to press meanwhile.
   */
  | { readonly kind: 'reverted'; readonly committed: number; readonly total: number }
  /**
   * Not sent (ADVISORY_CHANGED, client issue 188): an earlier discarded transaction that could
   * still go through was not in the review the person pressed from. Nothing was sent for this
   * step and no wallet was asked; parts already paid for stand. The review comes back with the
   * line from the reason's advisory, and the person's press continues the same save
   * (resume, never a new runSequence), handing that advisory back. Never resent by itself.
   */
  | { readonly kind: 'advisory-changed'; readonly committed: number; readonly total: number }
  /**
   * Not sent (PLAN_ID_TAKEN): this browser's record under the plan's id belongs to another
   * deployment. Nothing was sent and no wallet was asked. A different plan is prepared and
   * reviewed by the person; never retried by itself (a plan made again can have the same id).
   */
  | { readonly kind: 'plan-id-taken'; readonly committed: number; readonly total: number };

/** The earlier attempt a held-back save waits for (sdk-v2 31ee83a). */
export type Twin = NonNullable<NonNullable<SequenceProgress['reason']>['twin']>;

/** The earlier attempt that holds a save's ledger nonce (NONCE_IN_FLIGHT, sdk-v2 3d1b08f). */
export type NonceHolder = NonNullable<NonNullable<SequenceProgress['reason']>['nonceHolder']>;

/**
 * The chain refused because a head the save rests on moved: the editor's own HEAD
 * (compare-and-swap, E_CAS), or, on a Realm with the read-set guard (sdk-v2 9a44046), any head
 * the guard bound (E_READSET_STALE: the person's own, a Lens author's ranked before the base's, a
 * folder entry's). Either way nothing of that part landed, and planning again shows what's there.
 */
const HEAD_RACES: ReadonlySet<string> = new Set(['E_CAS', 'E_READSET_STALE']);
const isCasRace = (reason: SequenceProgress['reason']): boolean =>
  HEAD_RACES.has(reason?.revert?.error ?? '');

/** Every reason code the SDK names, without the open-ended `string` it also admits. */
type Named<T> = T extends string ? (string extends T ? never : T) : never;
export type KnownReasonCode = Named<NonNullable<Reason['code']>>;

/**
 * The codes a stopped save (PARTIAL or NOT_STARTED) has an outcome of its own for: the cases of
 * `saveOutcome`'s inner switch. Every other code the SDK names is said generically, by its retry
 * class (`otherwise`).
 */
export const OWN_STOP_CODES = [
  'REORGED',
  'REORGED_DROPPED',
  'EXPIRED',
  'JOURNAL_UNAVAILABLE',
  'WALLET_MISMATCH',
  'USER_REJECTED',
  'BUSY',
  'OVER_TX_GAS_CAP',
  // Said as such only with `rpcGasCap` (every connection caps the estimate); otherwise generic.
  'RPC_ERROR',
  'UNSUPPORTED_PROFILE',
  // Said as such only on a save not started; a partial one is said by its retry class.
  'CHAIN_STALLED',
  'ALREADY_ATTEMPTED',
  'STALE',
  'RESPLIT',
  // The double-send hold (sdk-v2 3d1b08f + 99463f3): said as such with `nonceHolder`.
  'NONCE_IN_FLIGHT',
  // sdk-v2 a2b21abe (issues 77, 81, 82). UNRESOLVED needs review; JOURNAL_NOT_EXCLUSIVE is the save
  // guard's own outcome (no-cross-context: one place decides); DISCARDED is abandon-only;
  // RECORD_DAMAGED is damaged, as the thrown fault is.
  'UNRESOLVED',
  'JOURNAL_NOT_EXCLUSIVE',
  'DISCARDED',
  'RECORD_DAMAGED',
  // sdk-v2 c86c9178 (issue 90, client issue 188): the discarded-attempt advisory's recheck, and a
  // plan id another deployment's record already holds.
  'ADVISORY_CHANGED',
  'PLAN_ID_TAKEN',
] as const satisfies readonly KnownReasonCode[];
type OwnStopCode = (typeof OWN_STOP_CODES)[number];

/**
 * Every other code the SDK names, said generically. Keyed by the SDK's own union, so a code a new
 * SDK adds is a type error until it is placed: here, or in OWN_STOP_CODES with a case of its own
 * (as RESPLIT was, sdk-v2 a03ba84).
 */
export const GENERIC_STOP_CODES: Readonly<Record<Exclude<KnownReasonCode, OwnStopCode>, true>> = {
  RPC_UNAVAILABLE: true,
  CHAIN_MISMATCH: true,
  BASIS_STALE: true,
  // sdk-v2 24b1c72 (#63): no endpoint held the read's pinned block; transient, read again.
  PIN_NOT_HELD: true,
  LIMIT_EXCEEDED: true,
  NOT_VERIFIED_DEPLOYMENT: true,
  // The deployment document doesn't match the chain (sdk-v2 1ee625b): a read refusal, never a stop.
  LIMITS_MISMATCH: true,
  GATEWAY_UNAVAILABLE: true,
  DIGEST_MISMATCH: true,
  POLICY_BLOCKED: true,
  INVALID_RESUME_TOKEN: true,
  TOO_LARGE: true,
  WALLET_UNAUTHORIZED: true,
  WALLET_UNSUPPORTED: true,
  WALLET_INVALID_PARAMS: true,
  WALLET_DISCONNECTED: true,
  WALLET_CHAIN_DISCONNECTED: true,
  INSUFFICIENT_FUNDS: true,
  NOT_YET_DECIDABLE: true,
  BEHIND: true,
  // Named since sdk-v2 a61b2e8 (returned before): none has words of its own when a save stops.
  IN_FLIGHT: true,
  RESPONSE_LOST: true,
  ABORTED: true,
  CANCELLED: true,
  INVALID: true,
  NOT_IN_JOURNAL: true,
  // Named since sdk-v2 62e2309, never a save's stop: NO_RECORD is a read's (INVALID, transient:
  // no record has that id at the block read); FIXED_FEE_CHANGED is a notice a send still goes with.
  NO_RECORD: true,
  FIXED_FEE_CHANGED: true,
  // Named since sdk-v2 8d7002c: a notice a send still goes with (the node's tip was over the
  // ceiling, and the save offered the ceiling), never a stop.
  TIP_OVER_CEILING: true,
  // Named since sdk-v2 fcf5779. Reads' answers, never a save's stop: the everyone token's reads
  // (UNFINISHED, CURSOR_REFUSED, NO_LISTED_AUTHORS, VIEW_NAMES_EVERYONE; EVERYONE_NOT_YET went
  // with S3b, b050cec) and the word fold's chunk (FOLD_UNAVAILABLE; a planner can stop on it,
  // said generically).
  UNFINISHED: true,
  CURSOR_REFUSED: true,
  NO_LISTED_AUTHORS: true,
  VIEW_NAMES_EVERYONE: true,
  FOLD_UNAVAILABLE: true,
  // Named since sdk-v2 6dbbeab: a poll-decided read's answer (effectiveProperty, nameToShow), never
  // a save's stop; this client reads no poll-decided setting yet.
  POLL_DOES_NOT_DECIDE_THIS: true,
};

/**
 * Whether the same plan may go again (Continue, Send again), by the SDK's retry class, for codes
 * said generically. Keyed by the SDK's union, so a new class is a type error until decided.
 * `after-review` (RESPLIT) goes on only once the person has seen what changed: its own ask, never
 * an unexplained Continue.
 */
const SAME_AGAIN: Readonly<Record<Reason['retry'], boolean>> = {
  transient: true,
  'after-reconcile': true,
  'after-replan': false,
  'after-review': false,
  never: false,
};

/** The same plan may go again: the SDK says so for codes this version doesn't name. */
const sameAgain = (retry: string | undefined): boolean =>
  retry === undefined || (Object.hasOwn(SAME_AGAIN, retry) && SAME_AGAIN[retry as Reason['retry']]);

/** A part as the plan carries it: its batch estimate, and its whole gas on amsterdam. */
export interface PlannedPart {
  readonly gas?: number;
  readonly total?: number;
}

/**
 * The save's outcome. `parts`: the plan's parts, when the caller holds them (the review dialogs),
 * for what the part that stopped needs; never computed here.
 */
export function saveOutcome(p: SequenceProgress, parts?: readonly PlannedPart[]): SaveOutcome {
  const reason = p.reason;
  const code = reason?.code;
  // The state first, then the code. A reorg is always the network's doing: while its part is in
  // flight again it may still land (REORGED: the banner keeps checking); once it is proven
  // dropped, re-sending is the person's choice (REORGED_DROPPED: Send again, which resumes).
  switch (p.state) {
    case 'COMPLETE':
      return p.final ? { kind: 'saved' } : { kind: 'confirming' };
    case 'IN_FLIGHT':
      // Needs review, never "checking" (waiting does not change it): a link this device can't check.
      if (code === 'UNRESOLVED')
        return { kind: 'unresolved', committed: p.committed, total: p.total };
      // A discarded part stays linked (in flight) but is no longer tracked: abandon-only.
      if (code === 'DISCARDED')
        return { kind: 'discarded', committed: p.committed, total: p.total };
      // A funds resend held by a damaged record past recovery (client-answers.md: only this save's
      // own other part, sent in the same batch, or another save): waiting never ends it, so
      // Discard, as when nothing was sent. A hold that settles by itself stays "checking".
      if (
        code === 'NONCE_IN_FLIGHT' &&
        reason?.nonceHolder?.damaged === true &&
        reason.retry === 'after-review'
      )
        return {
          kind: 'nonce-held',
          committed: p.committed,
          total: p.total,
          holder: reason.nonceHolder,
          lost: true,
        };
      // A receipt that says reverted is said at once (a report, never a stage: the SDK proves
      // EXPIRED later). A reorg's own words come first: its part may land again.
      if (code !== 'REORGED' && p.current?.receipt?.status === 'reverted')
        return { kind: 'reverted', committed: p.committed, total: p.total };
      return code === 'REORGED'
        ? { kind: 'undone-checking' }
        : code === 'WALLET_DISCONNECTED' || code === 'WALLET_CHAIN_DISCONNECTED'
          ? { kind: 'wallet-lost' }
          : code === 'INSUFFICIENT_FUNDS'
            ? reason?.funds
              ? { kind: 'funds', gasLimit: reason.funds.gasLimit }
              : { kind: 'funds' }
            : code === 'ALREADY_ATTEMPTED' && !reason?.twin
              ? { kind: 'funds-late' }
              : { kind: 'checking' };
    case 'ABANDONED':
      return { kind: 'abandoned' };
    case 'PARTIAL':
    case 'NOT_STARTED': {
      const partial = p.state === 'PARTIAL';
      switch (code) {
        case 'REORGED':
        case 'REORGED_DROPPED':
          return { kind: 'undone' };
        case 'EXPIRED':
          return { kind: 'expired', committed: p.committed, total: p.total };
        case 'JOURNAL_UNAVAILABLE':
          return { kind: 'no-journal' };
        case 'WALLET_MISMATCH': {
          const expected = reason?.wallet?.expected;
          const counts = { committed: p.committed, total: p.total };
          return expected
            ? {
                kind: 'wallet-mismatch',
                ...counts,
                account: expected.account,
                chainId: expected.chainId,
              }
            : { kind: 'wallet-mismatch', ...counts };
        }
        case 'USER_REJECTED':
          return partial
            ? { kind: 'declined', committed: p.committed, total: p.total, part: p.committed + 1 }
            : { kind: 'refused' };
        case 'BUSY':
          return { kind: 'busy' };
        case 'UNRESOLVED':
          return { kind: 'unresolved', committed: p.committed, total: p.total };
        case 'DISCARDED':
          return { kind: 'discarded', committed: p.committed, total: p.total };
        // The SDK refuses a paid step where the journal's lock can't exclude every tab: the save
        // guard's own case (save-guard.ts), said in its words.
        case 'JOURNAL_NOT_EXCLUSIVE':
          return { kind: 'no-cross-context' };
        case 'RECORD_DAMAGED':
          return { kind: 'damaged' };
        case 'ADVISORY_CHANGED':
          return { kind: 'advisory-changed', committed: p.committed, total: p.total };
        case 'PLAN_ID_TAKEN':
          return { kind: 'plan-id-taken', committed: p.committed, total: p.total };
        case 'OVER_TX_GAS_CAP': {
          const parts = reason?.gas?.suggestedParts;
          return parts === undefined
            ? { kind: 'too-large', committed: p.committed, total: p.total }
            : { kind: 'too-large', committed: p.committed, total: p.total, parts };
        }
        case 'RPC_ERROR': {
          const cap = reason?.rpcGasCap;
          if (cap === undefined) return otherwise(p, code, reason?.retry);
          const part = parts?.[p.current?.index ?? p.committed];
          const need = part?.total ?? part?.gas;
          return {
            kind: 'gas-cap',
            committed: p.committed,
            total: p.total,
            cap,
            ...(need === undefined ? {} : { need: BigInt(Math.ceil(need)) }),
          };
        }
        case 'UNSUPPORTED_PROFILE': {
          // Named only when nothing of the save is on chain; a partial save is said as stuck.
          const fee = reason?.feeSchedule;
          if (fee && !partial) {
            return { kind: 'fee-schedule', document: fee.document, schedules: fee.schedules };
          }
          return otherwise(p, code, reason?.retry);
        }
        case 'ALREADY_ATTEMPTED': {
          const twin = reason?.twin;
          return twin
            ? { kind: 'held', committed: p.committed, total: p.total, twin }
            : { kind: 'held', committed: p.committed, total: p.total };
        }
        case 'NONCE_IN_FLIGHT': {
          const holder = reason?.nonceHolder;
          if (!holder) return otherwise(p, code, reason?.retry);
          const lost = holder.damaged === true && reason?.retry === 'after-review';
          return lost
            ? { kind: 'nonce-held', committed: p.committed, total: p.total, holder, lost: true }
            : { kind: 'nonce-held', committed: p.committed, total: p.total, holder };
        }
        case 'CHAIN_STALLED': {
          if (partial) return otherwise(p, code, reason?.retry);
          const seconds = reason?.stall?.secondsSinceHead;
          const minutes = seconds === undefined ? 0 : Math.floor(seconds / 60);
          return minutes >= 2 ? { kind: 'stalled', minutes } : { kind: 'stalled' };
        }
        case 'RESPLIT': {
          const prompts = reason?.prompts;
          return {
            kind: 'resplit',
            committed: p.committed,
            total: p.total,
            ...(prompts ? { before: prompts.before, now: prompts.now } : {}),
          };
        }
        case 'STALE': {
          if (isCasRace(reason)) return { kind: 'changed', committed: p.committed };
          const error = reason?.revert?.error;
          return partial
            ? { kind: 'partial', committed: p.committed, total: p.total, canContinue: false }
            : error
              ? { kind: 'stale', error }
              : { kind: 'stale' };
        }
        case undefined:
          // No reason recorded: a partial save can go on; one not started didn't go through
          // (never sent, or sent and dropped): never "not sent", which it may not be.
          return partial
            ? { kind: 'partial', committed: p.committed, total: p.total, canContinue: true }
            : { kind: 'not-through' };
        default:
          return otherwise(p, code, reason?.retry);
      }
    }
    default:
      return { kind: 'not-sent', code: String(p.state), canRetry: false };
  }
}

/**
 * A press's outcome (Send again, Continue, Stop, Discard): BUSY on a save already recorded
 * (`resumed`) is "busy elsewhere", never a failure of the save (sdk-v2 issues 81, 82).
 */
export function pressOutcome(
  p: SequenceProgress,
  resumed: boolean,
  parts?: readonly PlannedPart[],
): SaveOutcome {
  // BUSY at any stage (an IN_FLIGHT save's own outcome would read "checking"): nothing was done.
  if (p.reason?.code === 'BUSY') return resumed ? { kind: 'busy', save: true } : { kind: 'busy' };
  return saveOutcome(p, parts);
}

/**
 * What a press's answer does to the save's row (sdk-v2 issues 81, 82), decided by BUSY alone:
 * - 'progress': the save's new progress, shown as usual;
 * - 'busy': another call owns the save, and this one asked no wallet and changed nothing: the row
 *   keeps its last view and its control, with "busy elsewhere" (it updates when that finishes);
 * - 'sent-checking': BUSY after this call asked the wallet (`asked`: its wallet-request event):
 *   what it sent is journaled, and a check settles it. Shown as sent and being checked; never a
 *   resend.
 * Either BUSY is checked again on the normal timer, never at once.
 */
export function pressAnswer(
  p: SequenceProgress,
  asked: boolean,
): 'progress' | 'busy' | 'sent-checking' {
  if (p.reason?.code !== 'BUSY') return 'progress';
  return asked ? 'sent-checking' : 'busy';
}

/**
 * A save's outcome as this tab shows it: a RESPLIT ask the person answered "Not now" is said as
 * waiting, with Continue, and asks no more (`later`, the saves session's record of the answer).
 */
export function shownOutcome(p: SequenceProgress, later?: ReadonlySet<string>): SaveOutcome {
  const outcome = saveOutcome(p);
  return outcome.kind === 'resplit' && later?.has(p.sequenceId.toLowerCase())
    ? { ...outcome, later: true }
    : outcome;
}

/** A code this version doesn't name: partial saves continue, others retry, as `retry` says. */
function otherwise(p: SequenceProgress, code: string, retry: string | undefined): SaveOutcome {
  return p.state === 'PARTIAL'
    ? { kind: 'partial', committed: p.committed, total: p.total, canContinue: sameAgain(retry) }
    : { kind: 'not-sent', code, canRetry: sameAgain(retry) };
}

/**
 * What a "wallet-answer" progress event says while the save still checks the ledger (sdk-v2
 * f1c5625): the wallet or its node answered and the send may have gone out. Shown at once, in
 * place of "Approve in your wallet, then wait for the network…", before the settle wait (up to
 * 60 s) ends. Exactly the SDK's WALLET_ANSWER_CODES.
 */
export function answerCopy(reason: WalletAnswerReason): {
  readonly id: MessageId;
  readonly values: Record<string, string | number>;
} {
  switch (reason.code) {
    case 'INSUFFICIENT_FUNDS':
      return reason.funds
        ? { id: 'save.fundsChecking', values: { gasLimit: Number(reason.funds.gasLimit) } }
        : { id: 'save.fundsCheckingNoLimit', values: {} };
    case 'WALLET_DISCONNECTED':
    case 'WALLET_CHAIN_DISCONNECTED':
      return { id: 'save.walletLost', values: {} };
    default:
      // RESPONSE_LOST, and any code a later SDK adds to the list: it may have gone out.
      return { id: 'save.checking', values: {} };
  }
}

/**
 * The copy that names the document's fee schedule and every one the chain's price fits (a send
 * refused, or a plan that never was): one price can fit several ("prague or shanghai", in the
 * locale's words), and the SDK lists them all, so all are shown.
 */
export function feeScheduleCopy(
  fee: { readonly document: string; readonly schedules: readonly string[] },
  locale: string,
): {
  readonly id: MessageId;
  readonly values: Record<string, string>;
} {
  if (fee.schedules.length === 0)
    return { id: 'save.feeScheduleUnknown', values: { document: fee.document } };
  const chain = new Intl.ListFormat(locale, { type: 'disjunction' }).format(fee.schedules);
  return { id: 'save.feeSchedule', values: { document: fee.document, chain } };
}

/**
 * What a fault thrown out of runSequence/resume says about sending (sdk-v2 #32; absent on older
 * SDKs and on other faults, which then count as "may have sent").
 */
export interface ThrownSave {
  /** The save's record, once it exists (always for resume). */
  readonly sequenceId?: `0x${string}`;
  /** This call may have broadcast something. */
  readonly mayHaveSent?: boolean;
  /** Some part of this save may be on chain, from this call or an earlier one. */
  readonly sequenceMayHaveSent?: boolean;
}

/** An SDK fault thrown (not returned) with this code, e.g. JOURNAL_UNAVAILABLE on a first save. */
export function isFault(error: unknown, code: string): boolean {
  // Matched by name, not instanceof: the shell keeps the SDK's runtime out of its startup code.
  return (
    error instanceof Error &&
    error.name === 'EfsFault' &&
    (error as Error & { code?: unknown }).code === code
  );
}

export const SAVE_MESSAGE: Readonly<Record<SaveOutcome['kind'], MessageId>> = {
  saved: 'save.saved',
  confirming: 'save.confirming',
  partial: 'save.partial',
  declined: 'save.declinedPart',
  checking: 'save.checking',
  'wallet-lost': 'save.walletLost',
  undone: 'save.undone',
  'undone-checking': 'save.undoneChecking',
  expired: 'save.expired',
  'not-through': 'save.notThrough',
  refused: 'save.refused',
  changed: 'save.changed',
  stale: 'save.stale',
  'wallet-mismatch': 'save.walletMismatch',
  'too-large': 'save.tooLarge',
  funds: 'save.funds',
  'funds-late': 'save.fundsLate',
  'gas-cap': 'save.gasCap',
  'fee-schedule': 'save.feeSchedule',
  busy: 'save.busy',
  unresolved: 'save.unresolved',
  discarded: 'save.discarded',
  'no-journal': 'save.noJournal',
  'no-cross-context': 'save.noCrossContext',
  abandoned: 'save.abandoned',
  'not-sent': 'save.notSent',
  stalled: 'save.stalledRecent',
  'nothing-new': 'save.nothingNew',
  held: 'save.held',
  resplit: 'save.resplit',
  damaged: 'save.damaged',
  'nonce-held': 'save.nonceWaiting',
  reverted: 'save.reverted',
  'advisory-changed': 'save.advisoryChanged',
  'plan-id-taken': 'save.planIdTaken',
};

/**
 * A confirming save on a chain whose operator says how long finality takes (`finalityMinutes`):
 * "final in about N minutes", so a public chain's long wait doesn't read as stuck. Undefined
 * otherwise, and for every other outcome: the table's words stand.
 */
export function finalityWait(
  o: SaveOutcome,
  finalityMinutes: number | undefined,
): { readonly id: MessageId; readonly values: Record<string, string> } | undefined {
  return o.kind === 'confirming' && finalityMinutes !== undefined
    ? { id: 'save.confirmingFor', values: { minutes: String(finalityMinutes) } }
    : undefined;
}

/** The message for an outcome, with the detail some outcomes add. */
export function saveMessage(
  o: SaveOutcome,
  /**
   * `warned`: whether the surface draws the discarded-attempt line beside these words. After
   * ADVISORY_CHANGED the words point at that line; once none shows (the last warning hidden since),
   * they say only what was sent, never asking to read a warning that isn't there (PM, issue 188).
   */
  { warned = true }: { readonly warned?: boolean } = {},
): MessageId {
  if (o.kind === 'advisory-changed' && !warned)
    return o.committed > 0 ? 'save.advisoryChangedClearPart' : 'save.advisoryChangedClear';
  if (o.kind === 'busy' && o.save) return 'save.busyElsewhere';
  if (o.kind === 'unresolved' && o.committed > 0) return 'save.unresolvedPart';
  if (o.kind === 'discarded' && o.committed > 0) return 'save.discardedPart';
  if (o.kind === 'changed' && o.committed > 0) return 'save.changedPartly';
  if (o.kind === 'stalled' && o.minutes !== undefined) return 'save.stalled';
  if (o.kind === 'partial' && !o.canContinue) return 'save.partialStuck';
  if (o.kind === 'stale' && o.error) return 'save.refusedByLedger';
  if (o.kind === 'wallet-mismatch') {
    // Parts already out: never "Nothing was sent" (the same committed rule as every Part string).
    if (o.committed > 0) return o.account ? 'save.walletMismatchToPart' : 'save.walletMismatchPart';
    if (o.account) return 'save.walletMismatchTo';
  }
  if (o.kind === 'expired' && o.committed > 0) return 'save.expiredPart';
  if (o.kind === 'too-large') {
    if (o.committed > 0)
      return o.parts === undefined ? 'save.partialStuck' : 'save.tooLargeSplitPart';
    return o.parts === undefined ? 'save.tooLarge' : 'save.tooLargeSplit';
  }
  if (o.kind === 'funds' && o.gasLimit === undefined) return 'save.fundsNoLimit';
  if (o.kind === 'gas-cap') {
    if (o.committed > 0) return o.need === undefined ? 'save.gasCapPartNoNeed' : 'save.gasCapPart';
    return o.need === undefined ? 'save.gasCapNoNeed' : 'save.gasCap';
  }
  if (o.kind === 'fee-schedule')
    return o.schedules.length === 0 ? 'save.feeScheduleUnknown' : 'save.feeSchedule';
  if (o.kind === 'nonce-held') {
    const part = o.committed > 0;
    if (o.lost)
      return o.cleared
        ? part
          ? 'save.nonceDiscardedPart'
          : 'save.nonceDiscarded'
        : part
          ? 'save.nonceDamagedPart'
          : 'save.nonceDamaged';
    if (o.holder.unanswered) return part ? 'save.nonceUnansweredPart' : 'save.nonceUnanswered';
    if (o.holder.why === 'unchecked')
      return part ? 'save.nonceUncheckedPart' : 'save.nonceUnchecked';
    return part ? 'save.nonceWaitingPart' : 'save.nonceWaiting';
  }
  if (o.kind === 'reverted' && o.committed > 0) return 'save.revertedPart';
  if (o.kind === 'advisory-changed' && o.committed > 0) return 'save.advisoryChangedPart';
  if (o.kind === 'plan-id-taken' && o.committed > 0) return 'save.planIdTakenPart';
  if (o.kind === 'resplit') {
    // Put off: a partial save is said as partial; one not started says it's waiting.
    if (o.later) return o.committed > 0 ? 'save.partial' : 'save.resplitLater';
    return o.now === undefined || o.before === undefined ? 'save.resplitMore' : 'save.resplit';
  }
  return SAVE_MESSAGE[o.kind];
}

/** The values the outcome's message names (chain names resolved by the caller). */
export function saveValues(
  o: SaveOutcome,
  shortAccount: (a: string) => string,
  chainName: (id: number) => string,
  locale: string,
): Record<string, string | number> {
  switch (o.kind) {
    case 'partial':
      return { committed: o.committed, total: o.total };
    case 'declined':
      return { committed: o.committed, total: o.total, part: o.part };
    case 'expired':
      return { committed: o.committed, total: o.total, part: o.committed + 1 };
    case 'stale':
      return o.error ? { error: o.error } : {};
    case 'too-large':
      return {
        committed: o.committed,
        total: o.total,
        part: o.committed + 1,
        ...(o.parts === undefined ? {} : { parts: o.parts }),
      };
    case 'nonce-held':
    case 'unresolved':
    case 'discarded':
    case 'advisory-changed':
    case 'plan-id-taken':
      return { committed: o.committed, total: o.total };
    case 'reverted':
      return { committed: o.committed, total: o.total, part: o.committed + 1 };
    case 'gas-cap':
      return {
        committed: o.committed,
        total: o.total,
        part: o.committed + 1,
        cap: Number(o.cap),
        ...(o.need === undefined ? {} : { need: aboutGas(o.need) }),
      };
    case 'funds':
      // A gas limit, in gas (never a price): it fits a double exactly.
      return o.gasLimit === undefined ? {} : { gasLimit: Number(o.gasLimit) };
    case 'fee-schedule':
      return feeScheduleCopy(o, locale).values;
    case 'stalled':
      return o.minutes === undefined ? {} : { minutes: o.minutes };
    case 'not-sent':
      // The SDK's own code for what stopped it: the one thing a screenshot can carry back to us.
      return { code: o.code };
    case 'resplit':
      return {
        committed: o.committed,
        total: o.total,
        ...(o.now === undefined ? {} : { now: o.now }),
        ...(o.before === undefined ? {} : { before: o.before }),
      };
    case 'wallet-mismatch': {
      const counts = o.committed > 0 ? { committed: o.committed, total: o.total } : {};
      return o.account
        ? {
            ...counts,
            account: shortAccount(o.account),
            chain: o.chainId === undefined ? '' : chainName(o.chainId),
          }
        : counts;
    }
    default:
      return {};
  }
}

/**
 * "About" a planned figure: up to the next million, so it's never said as less than it is (a need
 * of 50.3M against a 50M cap reads 51,000,000, never 50,000,000). Under a million, exact.
 */
export function aboutGas(gas: bigint): number {
  const million = 1_000_000n;
  return Number(gas < million ? gas : ((gas + million - 1n) / million) * million);
}

export type SaveAction =
  | 'continue'
  | 'send-again'
  | 'reopen'
  | 'retry'
  | 'abandon'
  /** Past the double-send hold, by the person's choice (`passHold`, the holder's planId). */
  | 'send-anyway'
  /**
   * Discard the earlier attempt whose damaged record holds this save's nonce
   * (writer.discardDamagedAttempt, the holder's planId), by the person's press, after the SDK's
   * own words (DISCARD_WORDS). Never called otherwise.
   */
  | 'discard';

/**
 * A press that can send and so cost a fee: Continue, Send again, Try again and Send anyway (each a
 * resume of the same save). The advisory's line goes above these, and only these (client issue
 * 188). Review changes, Stop and Discard send nothing.
 */
export function payingPress(action: SaveAction | undefined): boolean {
  return (
    action === 'continue' ||
    action === 'send-again' ||
    action === 'retry' ||
    action === 'send-anyway'
  );
}

/** What the person can do next: finish, re-send, edit again, or stop offering to continue. */
export function saveAction(o: SaveOutcome): SaveAction | undefined {
  switch (o.kind) {
    case 'partial':
      return o.canContinue ? 'continue' : 'abandon';
    case 'declined':
    case 'wallet-mismatch':
    case 'resplit':
      return 'continue';
    case 'gas-cap':
      // Transient (sdk-v2 e94943a): the same plan goes once a connection without the cap is added.
      return o.committed > 0 ? 'continue' : 'retry';
    case 'undone':
    case 'expired':
    case 'not-through':
    case 'funds':
      return 'send-again';
    case 'changed':
    case 'stale':
    // Another deployment's record holds this plan's id: a different plan, made and reviewed again.
    case 'plan-id-taken':
      return 'reopen';
    // The review comes back with the current line; the person's press continues the same save.
    case 'advisory-changed':
      return o.committed > 0 ? 'continue' : 'send-again';
    // Abandon-only: Stop, never Continue (the banner's Stop is offered for every stopped save).
    case 'discarded':
      return 'abandon';
    case 'refused':
    case 'busy':
    case 'nothing-new':
    // The same plan goes once the network makes a block.
    case 'stalled':
      return 'retry';
    case 'not-sent':
      return o.canRetry ? 'retry' : undefined;
    // Never sent by itself: once the earlier save has landed (or the person rejected its request
    // in the wallet), the person's press sends it. Past an unanswered request only by choice.
    case 'nonce-held':
      if (o.lost && !o.cleared) return 'discard';
      // Its holder discarded (another save's, or one with no open owner found, which is not proof
      // nothing was broadcast earlier): this save's part was held back, not sent, so the person's
      // explicit press sends it ("You can send this save now"), with the fee warning, or the save
      // continues; the SDK checks again at the send.
      if (o.cleared) return o.committed > 0 ? 'continue' : 'send-again';
      if (o.holder.unanswered && !o.holder.damaged) return 'send-anyway';
      return o.committed > 0 ? 'continue' : 'retry';
    default:
      return undefined;
  }
}

/**
 * A row's one fee line before a press that can cost a fee, and where it is drawn: above the row's
 * actions ('row'), or inside the open confirm of that press, directly above its buttons
 * ('confirm'), so it is in view with the press. Never both; undefined where the row has none.
 * save.secondFee: UNRESOLVED, and a discarded save with the edit kept; its press is "Stop and save
 * again", whose confirm takes the line while open. A discarded attempt that may still go through
 * is said by the advisory's line above a paying press (advisory.ts, client issue 188), never here:
 * a row with this line has no paying press, so the two never meet.
 */
export function feeLine(
  o: SaveOutcome,
  editKept: boolean,
  confirm?: string,
): { readonly id: 'save.secondFee'; readonly at: 'row' | 'confirm' } | undefined {
  if (!secondFeeShown(o, editKept)) return undefined;
  return {
    id: 'save.secondFee',
    at: confirm === 'confirm-stop-again' && editKept ? 'confirm' : 'row',
  };
}

/**
 * Whether a row says the second fee ("Saving this again costs a second fee if that part was already saved") above
 * its actions, before any press: on every UNRESOLVED row, and on a discarded save's row where this tab holds the
 * edit (its "Stop and save again" is a new save, and the discarded attempt may still go through). Never on a save
 * whose holder was another's (or had no open owner found) and was discarded: this save's part was
 * held back, not sent; its paying press has the advisory's line instead (client issue 188).
 */
export function secondFeeShown(o: SaveOutcome, editKept: boolean): boolean {
  return o.kind === 'unresolved' || (o.kind === 'discarded' && editKept);
}

/**
 * A review's way past the double-send hold (NONCE_IN_FLIGHT): Send anyway, naming the holder
 * (`passHold`, its planId), only when its wallet request was never answered; and whether the save
 * that holds the nonce is listed in the saves banner (`listed`: the dialog says so, being modal; a
 * banner row has Show). Nothing for any other outcome.
 */
export function nonceShown(
  outcome: SaveOutcome | undefined,
  saves: readonly SequenceProgress[] | undefined,
): { readonly passHold?: Hex; readonly listed: boolean } {
  if (outcome?.kind !== 'nonce-held') return { listed: false };
  const listed = holderRow(outcome, '', saves) !== undefined;
  return outcome.holder.unanswered && !outcome.holder.damaged
    ? { passHold: outcome.holder.planId, listed }
    : { listed };
}

/**
 * The listed save that holds this one's ledger nonce (NONCE_IN_FLIGHT), when it is another row of
 * this banner: Show takes the person to it. Undefined when the SDK named no save, or it isn't
 * listed (another tab's, not read yet; or a plan sent outside a save).
 */
export function holderRow(
  outcome: SaveOutcome,
  self: string,
  listed: readonly SequenceProgress[] | undefined,
): string | undefined {
  if (outcome.kind !== 'nonce-held') return undefined;
  const id = outcome.holder.sequenceId?.toLowerCase();
  if (!id || id === self.toLowerCase()) return undefined;
  return listed?.find((x) => x.sequenceId.toLowerCase() === id)?.sequenceId;
}

/**
 * Whether a save's row or outcome names a part that was sent, with its transaction's hash: the
 * part in flight, a reverted or expired one, or a part whose answer was lost. Never once the save
 * is complete or stopped (no part is current then).
 */
export function sentTx(p: SequenceProgress): string | undefined {
  if (p.state === 'COMPLETE' || p.state === 'ABANDONED') return undefined;
  return p.current?.txHash;
}

/** What the editor does when runSequence/resume throws instead of returning progress. */
export type ThrownOutcome =
  /** It may have been sent: "We couldn't confirm this save yet", re-read, hold new sends. */
  | {
      readonly kind: 'unconfirmed';
      readonly noJournal: boolean;
      /** The save's record, when the SDK says it exists: the hold lasts until a check finds it. */
      readonly sequenceId?: `0x${string}`;
    }
  /** This call sent nothing: the same save is offered again (continued when its record exists). */
  | { readonly kind: 'again'; readonly outcome: SaveOutcome; readonly sequenceId?: `0x${string}` };

/**
 * Reads a thrown fault (sdk-v2 #32). Only `mayHaveSent === false` proves this call sent nothing;
 * "nothing was saved" additionally needs `sequenceMayHaveSent === false` (a resumed save can have
 * earlier parts on chain). Anything else, including errors that aren't SDK faults, may have sent.
 */
export function thrownOutcome(error: unknown): ThrownOutcome {
  // The save guard refused before the SDK was called: this call asked the wallet nothing.
  if (isCrossContextRefusal(error)) {
    return error.sequenceId
      ? { kind: 'again', outcome: { kind: 'no-cross-context' }, sequenceId: error.sequenceId }
      : { kind: 'again', outcome: { kind: 'no-cross-context' } };
  }
  const noJournal = isFault(error, 'JOURNAL_UNAVAILABLE');
  const fault =
    error instanceof Error && error.name === 'EfsFault' ? (error as Error & ThrownSave) : undefined;

  if (fault?.mayHaveSent !== false) {
    return fault?.sequenceId
      ? { kind: 'unconfirmed', noJournal, sequenceId: fault.sequenceId }
      : { kind: 'unconfirmed', noJournal };
  }
  // A plan or a save record that isn't what it recorded (RECORD_DAMAGED, sdk-v2 a61b2e8: an
  // altered plan, a resume whose parts don't hash to the recorded ones, a funds resend's stored
  // plan): nothing was sent, and the same record can't go as it stands, so it's said as damaged,
  // with Discard and never Send again. Every other fault, INVARIANT included, is as before.
  if (isFault(error, 'RECORD_DAMAGED')) {
    return fault.sequenceId
      ? { kind: 'again', outcome: { kind: 'damaged' }, sequenceId: fault.sequenceId }
      : { kind: 'again', outcome: { kind: 'damaged' } };
  }
  const code = (fault as { code?: unknown }).code;
  const outcome: SaveOutcome = noJournal
    ? { kind: 'no-journal' }
    : fault.sequenceMayHaveSent === false
      ? { kind: 'not-sent', code: typeof code === 'string' ? code : 'FAULT', canRetry: true }
      : { kind: 'nothing-new' };
  return fault.sequenceId
    ? { kind: 'again', outcome, sequenceId: fault.sequenceId }
    : { kind: 'again', outcome };
}

/**
 * The one name a save is about, from its effect (the SDK's display data, no read): a new file or
 * folder, a single entry moved or renamed (its new name), removed, restored, blocked or linked.
 * Undefined for an edit (its effect names the file by id only), a save of several entries, a tag
 * or a setting, and a save written before effects existed: then it is plain "Saved".
 */
export function savedName(effect: SequenceProgress['effect']): string | undefined {
  const e = (effect ?? {}) as Record<string, unknown>;
  const one = (list: unknown, key: string): string | undefined => {
    if (!Array.isArray(list) || list.length !== 1) return undefined;
    const name = (list[0] as Record<string, unknown>)[key];
    return typeof name === 'string' && name !== '' ? name : undefined;
  };
  switch (effect?.kind) {
    case 'files.create':
    case 'files.createFolder':
      return typeof e.name === 'string' && e.name !== '' ? e.name : undefined;
    case 'files.move':
      return one(e.moves, 'toName');
    case 'files.remove':
    case 'files.restore':
    case 'files.hide':
    case 'files.unhide':
    case 'files.link':
      return one(e.entries, 'name');
    default:
      return undefined;
  }
}

/** How long a plain "Saved" stays before it goes by itself, while nobody points at or focuses it. */
export const SAVED_STAYS_MS = 5_000;

/**
 * Whether a save's row is a plain success that goes by itself (James, 2026-12-13: "the Saved
 * toasts never go away and don't actually show any useful information"): Saved, with nothing else
 * to say or do. Anything else stays until dismissed: a save still confirming, one that needs the
 * person, a failure, and a Saved row with a notice, an answer or a question on it.
 */
export function goesByItself(
  outcome: SaveOutcome,
  row: { readonly notices: number; readonly asked: boolean },
): boolean {
  return outcome.kind === 'saved' && row.notices === 0 && !row.asked;
}
