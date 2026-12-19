// A folder's view poll (contracts-v2 docs/BIOMAPPER-VOTE.md): one person, one vote with
// Humanode's Biomapper, through the SDK's integration (@efs/sdk/integrations/biomapper, loaded only
// when a folder has a poll). This file is the pane's logic, free of Lit: which entry is the poll,
// what the gate's label says, and what a vote's review and outcome say. The SDK alone decides the
// label (openPoll), the counts and the winner (pollResult); nothing here recomputes them.
//
// - The poll is the folder's own file entry named VIEW_POLL (view-model.ts), read in the folder's
//   Lens (the same place Lens as its README): whoever curates the folder's default view publishes it.
// - The winner (most votes; a tie goes to the earliest tied choice; no votes, the first choice) is
//   a theme file (efs-theme/1): look.ts reads it and the shell puts it on the panes' area.
// - A setting poll's outcome (settingOutcome) is what leaves the pane for the setting's consumer:
//   its winner, or that it failed (invalid, unreadable, or counted where this site has no reader).

import type {
  CountChain,
  CountReader,
  Eligibility,
  GateLabel,
  OpenedPoll,
  PollOpenResult,
  PollResult,
  VotePlan,
  VotePlanResult,
  VoteSendResult,
} from '@efs/sdk/integrations/biomapper';
import { type EffectiveCountNetwork, walletChainOf } from '../../platform/settings/model.ts';
import type { WalletChain } from '../../platform/wallet/connect.ts';
import type { MessageId } from '../../ui/i18n.ts';
import { choiceTells, type Tell } from './poll-tell.ts';
import { type PollDecides, setsNothingYet, settingRow } from './polls.ts';

export type BiomapperModule = typeof import('@efs/sdk/integrations/biomapper');
export const loadBiomapper = (): Promise<BiomapperModule> =>
  import('@efs/sdk/integrations/biomapper');

/**
 * Whether a vote on `chainId` is paid in real funds on Humanode mainnet: the SDK's Biomapper chain
 * named "Humanode" (its other, Testnet 5, is named as one), never a chain id written here.
 */
export function onHumanodeMainnet(
  chains: BiomapperModule['BIOMAPPER_CHAINS'],
  chainId: number,
): boolean {
  return chains[chainId]?.name === 'Humanode';
}

/** The choice the poll's count picked: its target revision, its label, and the poll's question. */
export interface PollWinner {
  readonly target: string;
  readonly label: string;
  readonly question: string;
  /** Why it won: most votes, a tie (the first tied choice), or no votes yet (the first choice). */
  readonly decidedBy?: 'votes' | 'tie' | 'no-votes';
}

/**
 * What a setting poll hands its setting's consumer: the winner, that the winner changes nothing,
 * or that the poll failed (it can't be counted, couldn't be read, or is counted where this site
 * has no reader). A failure is never a winner: the consumer shows what it shows without the
 * setting, and says so.
 *
 * `no-change` (sdk-v2 fcf5779): the winning choice stands for no revision (its `target` absent: a
 * text-only choice, its label alone). The SDK's word: "a winner with no target has no effect, so
 * what the poll decides shows as it would with no poll". A valid outcome, never a failure: the
 * consumer shows what it shows without the poll, and says nothing of a failure.
 *
 * `stale` (PM 2026-12-10): a winner read successfully earlier, kept because a later read of the
 * same poll failed for now (`keepsLastWinner`). The consumer still applies it, says the poll
 * couldn't be refreshed and that this is what the chain last told us, and offers `retry`.
 */
export type SettingOutcome =
  | {
      readonly phase: 'won';
      readonly winner: PollWinner;
      readonly stale?: { readonly retry: () => void };
    }
  | { readonly phase: 'no-change'; readonly label: string; readonly question: string }
  /** Counted with no votes, for a setting that waits for one (polls.ts setsNothingYet). */
  | { readonly phase: 'unvoted'; readonly question: string }
  | { readonly phase: 'failed' };

/**
 * Whether a read of a setting poll that ended in `view` keeps the last winner (PM 2026-12-10):
 * only after a successful read (`last` won), and only when this read failed for now (it threw,
 * the SDK said UNKNOWN, or the count couldn't be read). A read that says something (the file isn't
 * a poll, is gone, masked or conflicting, is counted where the site has no reader, or another
 * winner) replaces it at once; with no successful read yet, a failure shows as one.
 */
export function keepsLastWinner(
  last: SettingOutcome | undefined,
  view: PollView,
  shown?: PollView,
): boolean {
  if (last?.phase !== 'won') return false;
  // A read that failed outright names no ballot: what is shown is kept, labelled stale.
  if (view.phase === 'unavailable') return view.status === 'UNKNOWN';
  // A read that names a ballot keeps the last winner only for that same ballot (the file and its
  // revision, the poll id, its count chain and counter): never A's winner for B (iteration plan
  // 2026-12-13). With no shown read to compare, nothing is kept.
  return (
    view.phase === 'shown' &&
    view.result.status !== 'PRESENT' &&
    shown?.phase === 'shown' &&
    sameBallot(ballotOf(shown.poll), ballotOf(view.poll))
  );
}

/**
 * A setting poll's outcome after a read that ended in `view`, given the last one handed on and
 * the view shown when it was (poll.ts #settle): the last winner kept and marked stale, with
 * `retry` (`kept`: the poll shows what it last read, and says so); else the view's own outcome.
 */
export function nextOutcome(
  last: SettingOutcome | undefined,
  view: PollView,
  retry: () => void,
  decides?: PollDecides,
  shown?: PollView,
): { readonly kept: boolean; readonly outcome: SettingOutcome | undefined } {
  if (last?.phase === 'won' && keepsLastWinner(last, view, shown))
    return { kept: true, outcome: { phase: 'won', winner: last.winner, stale: { retry } } };
  return { kept: false, outcome: settingOutcome(view, decides) };
}

/** A poll view's outcome for its setting; undefined while there is none yet (none or reading). */
export function settingOutcome(view: PollView, decides?: PollDecides): SettingOutcome | undefined {
  switch (view.phase) {
    case 'none':
    case 'reading':
      return undefined;
    case 'shown': {
      if (view.result.status !== 'PRESENT') return { phase: 'failed' };
      const { winner } = view.result;
      const question = view.poll.poll.question;
      // The look with no votes sets nothing (James 2026-12-13): the place is as with no poll.
      if (setsNothingYet(decides, winner.decidedBy)) return { phase: 'unvoted', question };
      // A choice may stand for nothing since sdk-v2 fcf5779 (`target` absent: its label alone).
      // A poll it wins has no effect: the setting shows as it would with no poll (this form writes
      // a target for every choice, but a poll file from elsewhere need not).
      return winner.target === undefined
        ? { phase: 'no-change', label: winner.label, question }
        : {
            phase: 'won',
            winner: {
              target: winner.target,
              label: winner.label,
              question,
              decidedBy: winner.decidedBy,
            },
          };
    }
    default:
      return { phase: 'failed' };
  }
}

/** Whether two outcomes say the same (so the consumer isn't told twice). */
export function sameOutcome(a: SettingOutcome | undefined, b: SettingOutcome | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.phase !== b.phase) return false;
  if (a.phase === 'failed' || b.phase === 'failed') return true;
  if (a.phase === 'unvoted' || b.phase === 'unvoted')
    return a.phase === 'unvoted' && b.phase === 'unvoted' && a.question === b.question;
  if (a.phase === 'no-change' || b.phase === 'no-change')
    return (
      a.phase === 'no-change' &&
      b.phase === 'no-change' &&
      a.label === b.label &&
      a.question === b.question
    );
  return (
    (a.stale === undefined) === (b.stale === undefined) &&
    a.winner.target === b.winner.target &&
    a.winner.label === b.winner.label &&
    a.winner.question === b.winner.question &&
    // The Wiki's line says why it won (by votes, a tie, no votes yet): a change there is news.
    a.winner.decidedBy === b.winner.decidedBy
  );
}

export type PollView =
  | { readonly phase: 'none' }
  | { readonly phase: 'reading' }
  /** Opened and counted (the result may still be UNKNOWN: the counts couldn't be read). */
  | {
      readonly phase: 'shown';
      readonly poll: OpenedPoll;
      readonly result: PollResult;
      /** Counted on another network than the one in view: read and voted on there. */
      readonly elsewhere?: Elsewhere;
      /**
       * The blocks the open pinned (not shown; a send rests on them): the files chain's (`file`, the
       * open's basis) and the count chain's (`count`, basisForCount: absent when the open couldn't
       * pin one, so the tally read latest). See pinnedCount and samePlaceBasis.
       */
      readonly pinned?: { readonly file: Basis; readonly count?: Basis };
    }
  /** The entry is there but isn't a poll the SDK counts. */
  | { readonly phase: 'invalid' }
  /**
   * Counted on a network this site has no reader for: `network` names it; `noRpc` when the site
   * lists it but no RPC for it is on: 'off' when the person turned them all off (Settings), 'none'
   * when its list has none at all (the operator's were all refused, or the person removed them).
   */
  | {
      readonly phase: 'other-chain';
      readonly network: string;
      readonly noRpc: false | 'off' | 'none';
    }
  /** Not opened: absent, hidden, conflicting or unreadable now. */
  | { readonly phase: 'unavailable'; readonly status: string };

/** A poll counted on another network (a count network in the site's config). */
export interface Elsewhere {
  readonly reader: CountReader;
  readonly chainId: number;
  /** As the page names it (countNetworkName). */
  readonly network: string;
  /** Its coin's symbol, from the site's config ("HMND"), if it gives one. */
  readonly symbol?: string;
  /** What a wallet that doesn't know the chain is asked to add (walletChainOf), if it can be. */
  readonly add?: WalletChain;
}

/** The view for an open's result (a PRESENT one still needs its count: see `shown`). */
export function viewOfOpen(
  open: PollOpenResult,
  networks: readonly EffectiveCountNetwork[] = [],
): Exclude<PollView, { phase: 'shown' }> | undefined {
  switch (open.status) {
    case 'PRESENT':
      return undefined;
    case 'INVALID':
      return { phase: 'invalid' };
    case 'OTHER_CHAIN': {
      const listed = networks.find((n) => n.definition.chainId === open.chainId);
      return {
        phase: 'other-chain',
        network: countNetworkName(open.countChain, networks),
        noRpc:
          listed === undefined || listed.rpcs.length > 0
            ? false
            : listed.listed > 0
              ? 'off'
              : 'none',
      };
    }
    default:
      return { phase: 'unavailable', status: open.status };
  }
}

/**
 * What the page says about the gate, by the SDK's label only (PM rules, 2026-12-08):
 * VERIFIED_HUMANS names Biomapper; TEST is marked wherever the result or a vote button is; CUSTOM
 * counts but claims nothing about who voted; UNKNOWN has no mark at all.
 */
export interface GateCopy {
  /** The short mark beside the result and on each vote button; none for UNKNOWN. */
  readonly mark?: MessageId;
  /**
   * The mark where it stands alone on its own line (the vote review), when the short one would
   * read as the network's: "Test poll", never a bare "Test" (PM, 2026-12-14). Else `mark`.
   */
  readonly alone?: MessageId;
  readonly line: MessageId;
  /** "Who can vote", in a few plain words (the poll's facts, pollFacts). */
  readonly who: MessageId;
  readonly variant: 'success' | 'warning' | 'neutral';
  /** UNKNOWN only: the SDK's reason code for the read that failed. */
  readonly reason?: string;
}

export function gateCopy(label: GateLabel): GateCopy {
  switch (label.label) {
    case 'VERIFIED_HUMANS':
      return {
        mark: 'files.poll.mark.verified',
        // The label stays for the pinned counter, gate and log; the sentence says which generation.
        line: label.currentGeneration
          ? 'files.poll.gate.verified'
          : 'files.poll.gate.verifiedEarlier',
        who: label.currentGeneration ? 'files.poll.who.verified' : 'files.poll.who.verifiedEarlier',
        variant: 'success',
      };
    case 'TEST':
      return {
        mark: 'files.poll.mark.test',
        alone: 'files.poll.mark.testAlone',
        line: 'files.poll.gate.test',
        who: 'files.poll.who.test',
        variant: 'warning',
      };
    case 'CUSTOM':
      return {
        mark: 'files.poll.mark.custom',
        line: 'files.poll.gate.custom',
        who: 'files.poll.who.custom',
        variant: 'neutral',
      };
    case 'UNKNOWN':
      return {
        line: 'files.poll.gate.unknown',
        who: 'files.poll.who.unknown',
        variant: 'neutral',
        reason: label.reason.code,
      };
  }
}

/**
 * A poll's facts in its "About this poll" (slice 2, 2026-12-12: the words a vote needs are on the
 * panel; the rest, with its jargon, is one disclosure). Who asked is the poll entry's author, named
 * by the pane; these are who can vote in full (the SDK's gate label, through gateCopy) and that it
 * is a standing poll. What the winner does is the panel's own line under the question
 * (pollWords). No poll has an end time, so none of these implies one.
 */
export interface PollFacts {
  readonly who: MessageId;
  readonly standing: MessageId;
}

export function pollFacts(gate: GateLabel, decides: PollDecides | undefined): PollFacts {
  return {
    who: gateCopy(gate).who,
    // A plain poll applies nothing: its line never says "applies" (PM 2026-12-10).
    standing: decides !== undefined ? 'files.poll.standing' : 'files.poll.standingPlain',
  };
}

/**
 * The line under the choices: how many have voted, one vote each, by the gate's label (only a
 * VERIFIED_HUMANS gate's votes are said to be people's). None with no votes: the no-votes line
 * (tieLine) says so.
 */
export function totalLine(
  gate: GateLabel,
  total: number,
): { readonly id: MessageId; readonly values: { readonly count: number } } | undefined {
  if (total <= 0) return undefined;
  return {
    id: gate.label === 'VERIFIED_HUMANS' ? 'files.poll.total.verified' : 'files.poll.total',
    values: { count: total },
  };
}

/**
 * Who asked, and whose entry shows the poll here. The asker is the poll's publisher (OpenedPoll's
 * `author`: the principal that published the poll's revision, which its id uses; never the place
 * entry's author, who may have adopted it), so the name and the verified-human mark beside it are
 * the same account's. `shownBy` only when the place's entry is by another account.
 */
export function askedBy(
  publisher: string,
  entryAuthor: string | undefined,
  nameOf: (principal: string) => string,
): { readonly asked: string; readonly shownBy?: string } {
  const asked = nameOf(publisher);
  return entryAuthor && entryAuthor.toLowerCase() !== publisher.toLowerCase()
    ? { asked, shownBy: nameOf(entryAuthor) }
    : { asked };
}

/**
 * The gate's longer sentence under the facts, only where "Who can vote" can't carry it (PM
 * 2026-12-10): a custom gate (it counts, but this app can't say who may vote) and an unknown one
 * (with its reason and Try again). For the others every fact it held is on screen once already:
 * who verifies (the mark beside the title names Humanode Biomapper), an earlier Biomapper
 * generation (the who line), and that a test poll's votes are not people (the who line).
 */
export function gateSentence(gate: GateLabel): MessageId | undefined {
  return gate.label === 'CUSTOM' || gate.label === 'UNKNOWN' ? gateCopy(gate).line : undefined;
}

/**
 * The one line beside the vote action, by the SDK's gate label (PM working rulings, 2026-12-12):
 * who a vote counts for, that it is public, and that it can be changed or withdrawn. A test poll
 * says its votes are not people. None for UNKNOWN: who may vote couldn't be read.
 */
export function rulesLine(gate: GateLabel): MessageId | undefined {
  switch (gate.label) {
    case 'VERIFIED_HUMANS':
      return 'files.poll.rules.verified';
    case 'TEST':
      return 'files.poll.rules.test';
    case 'CUSTOM':
      return 'files.poll.rules.custom';
    case 'UNKNOWN':
      return undefined;
  }
}

/** What the page offers the connected account, from its eligibility as the SDK read it. */
export interface VoterOffer {
  /** Vote and Change: never for an account the gate refuses (the plan would refuse it too). */
  readonly vote: boolean;
  /** "Verify with Humanode": only where verifying can let it vote (Biomapper's current generation). */
  readonly verify: boolean;
  /** Refused by a Biomapper poll counting an earlier generation: verifying now can't help. */
  readonly earlier: boolean;
  /**
   * "Check again": read the eligibility again (after verifying in another tab, being let through a
   * TEST gate, or a failed read). For every refused account but the earlier-generation one, and
   * for an eligibility that couldn't be read.
   */
  readonly checkAgain: boolean;
}

/**
 * Per the PM (2026-12-10): no vote controls for NOT_ELIGIBLE (UNKNOWN keeps them; the plan
 * decides); the verify link only for a VERIFIED_HUMANS poll in the current generation; for an
 * earlier generation, say so instead, with no Check again (nothing done now can change it).
 */
export function voterOffer(gate: GateLabel, eligibility: Eligibility): VoterOffer {
  const refused = eligibility === 'NOT_ELIGIBLE';
  const biomapper = gate.label === 'VERIFIED_HUMANS';
  const current = biomapper && gate.currentGeneration;
  const earlier = refused && biomapper && !gate.currentGeneration;
  return {
    vote: !refused,
    verify: refused && current,
    earlier,
    checkAgain: (refused && !earlier) || eligibility === 'UNKNOWN',
  };
}

/**
 * A count network as the page names it: the SDK's name for the chain ("Humanode"), else the
 * site's label for it, else its chain number.
 */
export function countNetworkName(
  chain: CountChain,
  networks: readonly EffectiveCountNetwork[],
): string {
  return (
    chain.name ??
    networks.find((n) => n.definition.chainId === chain.chainId)?.definition.label ??
    String(chain.chainId)
  );
}

/**
 * The SDK count readers to make: one per count network with at least one RPC on, from the
 * person's list in effect (URLs only, in their order). `key` changes exactly when they do.
 */
export function readerConfigs(networks: readonly EffectiveCountNetwork[]): {
  readonly key: string;
  readonly configs: readonly { readonly chainId: number; readonly rpcs: readonly string[] }[];
} {
  const configs = networks
    .filter((n) => n.rpcs.length > 0)
    .map((n) => ({ chainId: n.definition.chainId, rpcs: n.rpcs.map((e) => e.url) }));
  return { key: JSON.stringify(configs), configs };
}

/**
 * The line saying where a poll's votes are counted, by the one name the panel uses for that chain
 * (countNetworkName): on another network always (by its name, else its number); on the network in
 * view only when the SDK names it (a local chain has no name).
 */
export function countedOn(
  chain: CountChain,
  filesChain: number | undefined,
  networks: readonly EffectiveCountNetwork[] = [],
):
  | { readonly id: 'files.poll.countedOn'; readonly values: { readonly network: string } }
  | { readonly id: 'files.poll.countedOnChain'; readonly values: { readonly chain: string } }
  | undefined {
  if (chain.chainId === filesChain && !chain.name) return undefined;
  const name = countNetworkName(chain, networks);
  return name === String(chain.chainId)
    ? { id: 'files.poll.countedOnChain', values: { chain: name } }
    : { id: 'files.poll.countedOn', values: { network: name } };
}

/**
 * Where `poll` is counted, when that's a count network with a reader here: the reader, the name,
 * the coin, and what a wallet that doesn't know the chain is asked to add. The add offers only the
 * operator's https RPCs the person has kept on, and the SDK's name for the chain where it lists one.
 */
export function elsewhereOf(
  countChain: CountChain,
  readers: readonly CountReader[],
  networks: readonly EffectiveCountNetwork[],
): Elsewhere | undefined {
  const chainId = countChain.chainId;
  const reader = readers.find((r) => r.chainId === chainId);
  if (!reader) return undefined;
  const listed = networks.find((n) => n.definition.chainId === chainId);
  const network = countNetworkName(countChain, networks);
  const symbol = listed?.definition.nativeCurrency?.symbol;
  const on = new Set(listed?.rpcs.map((e) => e.url));
  const add = listed
    ? walletChainOf({
        ...listed.definition,
        label: countChain.name ?? listed.definition.label,
        rpcs: listed.definition.rpcs.filter((e) => on.has(e.url)),
      })
    : undefined;
  return {
    reader,
    chainId,
    network,
    ...(symbol ? { symbol } : {}),
    ...(add ? { add } : {}),
  };
}

/**
 * Whether a reviewed plan still goes where it was reviewed to: counted elsewhere, its count network
 * and that network's reader are on the plan's chain; here, the files chain is. A plan made before a
 * Settings edit re-read the poll is sent with what it was planned with, never what is shown now.
 */
export function sendsWherePlanned(
  planChain: number,
  elsewhere: Pick<Elsewhere, 'chainId' | 'reader'> | undefined,
  filesChain: number | undefined,
): boolean {
  if (!elsewhere) return planChain === filesChain;
  return elsewhere.chainId === planChain && elsewhere.reader.chainId === planChain;
}

/** The one quiet line a poll shows when it isn't shown in full. */
export interface PollNotice {
  readonly id: MessageId;
  readonly values?: { readonly network?: string; readonly name?: string };
  /** Whether "Try again" goes beside it (a read that failed now). */
  readonly retry: boolean;
}

/**
 * The quiet line for a poll that is reading, can't be counted, is counted where this site has no
 * reader, or couldn't be read: one line for that poll alone, so the others at the place still
 * show. The view poll's says what that means for the folder's look, as before; a plain poll's
 * (`plain`: its file name, "lunch.poll.json") names it.
 */
export function pollNotice(
  view: Exclude<PollView, { phase: 'shown' } | { phase: 'none' }>,
  plain?: string,
): PollNotice {
  const named = plain === undefined ? {} : { name: plain };
  switch (view.phase) {
    case 'reading':
      return plain === undefined
        ? { id: 'files.poll.reading', retry: false }
        : { id: 'files.poll.plain.reading', values: named, retry: false };
    case 'invalid':
      return plain === undefined
        ? { id: 'files.poll.invalid', retry: false }
        : { id: 'files.poll.plain.invalid', values: named, retry: false };
    case 'other-chain': {
      const values = { ...named, network: view.network };
      if (plain === undefined)
        return {
          id:
            view.noRpc === 'off'
              ? 'files.poll.otherChainNoRpc'
              : view.noRpc === 'none'
                ? 'files.poll.otherChainAddRpc'
                : 'files.poll.otherChain',
          values,
          retry: false,
        };
      return {
        id:
          view.noRpc === 'off'
            ? 'files.poll.plain.otherChainNoRpc'
            : view.noRpc === 'none'
              ? 'files.poll.plain.otherChainAddRpc'
              : 'files.poll.plain.otherChain',
        values,
        retry: false,
      };
    }
    case 'unavailable':
      return plain === undefined
        ? { id: 'files.poll.unavailable', retry: true }
        : { id: 'files.poll.plain.unavailable', values: named, retry: true };
  }
}

/**
 * Wei as a number of coins for display. A vote costs tens of HMND, far inside a double's exact
 * range; this is never used for anything but showing.
 */
export function coins(wei: bigint): number {
  const whole = wei / 10n ** 18n;
  const rest = wei % 10n ** 18n;
  return Number(whole) + Number(rest) / 1e18;
}

/**
 * A cost as shown in the review (`:number maximumSignificantDigits=4`): its first four digits,
 * however small, so a cost that isn't zero never reads as 0 (a local chain's fee is a few
 * hundred-thousandths of a coin; it read "Costs about 0, at most 0", PM 2026-12-08). "at most"
 * rounds up, so the bound shown is never below the real one; "about" rounds to nearest.
 */
export function shownCoins(wei: bigint, round: 'nearest' | 'up'): number {
  if (wei <= 0n) return 0;
  const scale = 10n ** BigInt(Math.max(wei.toString().length - 4, 0));
  let kept = wei / scale;
  const rest = wei % scale;
  if (round === 'up' ? rest > 0n : rest * 2n >= scale) kept += 1n;
  return coins(kept * scale);
}

/**
 * What a planned vote's review says it does, from the SDK's review (never its English text). `told`:
 * for a choice it names whose caption another choice shares, what tells it apart (poll-tell.ts),
 * by the message argument it goes with; absent when every caption named is distinct. `offList`: the
 * account's previous vote is for an index past the ballot's list (the counter counts a number, not
 * a choice): it is named by its number alone (`told.from`, a position: 1 for the first), and the
 * person can still change it or take it back, as the contract lets them.
 */
export type ReviewWhat = (
  | { readonly id: 'files.poll.review.vote'; readonly values: { readonly label: string } }
  | {
      readonly id: 'files.poll.review.change';
      readonly values: { readonly from: string; readonly label: string };
    }
  | { readonly id: 'files.poll.review.retract'; readonly values: { readonly from: string } }
) & {
  readonly told?: { readonly from?: Tell; readonly label?: Tell };
  readonly offList?: true;
};

type ReviewedChoice = NonNullable<
  Extract<VotePlanResult, { status: 'PLANNED' }>['review']['previous']
>;

/**
 * Whether the SDK's reviewed choice is the ballot's choice at its index, on the very poll the plan
 * was made from: its caption, and its target or value where the review carries one (`yes`); or an
 * index past the ballot's list (`off-list`: nothing there to disagree with); else `no`, a real
 * inconsistency. A /1 review leaves out the previous choice's target (sdk-v2 vote.ts names only the
 * picked one's): that is read from the same choice index on the same opened revision, never from a
 * later read of the file.
 */
function identified(
  c: ReviewedChoice,
  choices: OpenedPoll['poll']['choices'],
): 'yes' | 'off-list' | 'no' {
  if (!Number.isInteger(c.index) || c.index < 0) return 'no';
  if (c.index >= choices.length) return 'off-list';
  return matches(c, choices) ? 'yes' : 'no';
}

function matches(c: ReviewedChoice, choices: OpenedPoll['poll']['choices']): boolean {
  const at = choices[c.index];
  if (!at || at.label !== c.label) return false;
  if ('value' in at) return c.value !== undefined && sameValue(c.value, at.value);
  if (c.value !== undefined) return false;
  return c.target === undefined || c.target.toLowerCase() === at.target?.toLowerCase();
}

function sameValue(
  a: NonNullable<ReviewedChoice['value']>,
  b: NonNullable<ReviewedChoice['value']>,
) {
  if (a.kind !== b.kind) return false;
  if (a.kind === 'text') return b.kind === 'text' && a.text === b.text;
  if (a.kind === 'address')
    return b.kind === 'address' && a.address.toLowerCase() === b.address.toLowerCase();
  return 'id' in b && a.id.toLowerCase() === b.id.toLowerCase();
}

/**
 * The review's sentence for a plan made from `poll` (the OpenedPoll handed to planVote or
 * planRetract: the verified ballot revision the review is of). Undefined, so the review never opens
 * and nothing is sent, only for a real inconsistency: the plan is for another poll, nothing is
 * named, the choice picked isn't the plan's or isn't on the ballot, or a choice named is on the
 * ballot but isn't that ballot's choice at its index (another caption, target or value). A previous
 * vote past the list is no inconsistency: the page is never stricter than the contract (a take-back
 * needs no eligibility, and a change may leave such a vote): it is named by its number (`offList`).
 */
export function reviewWhat(
  plan: Extract<VotePlanResult, { status: 'PLANNED' }>,
  poll: Pick<OpenedPoll, 'pollId' | 'poll'>,
): ReviewWhat | undefined {
  const { review, plan: p } = plan;
  if (p.pollId !== poll.pollId || review.pollId !== poll.pollId) return undefined;
  const { choices } = poll.poll;
  const previous = review.previous;
  const was = previous ? identified(previous, choices) : 'yes';
  if (was === 'no') return undefined;
  const offList = was === 'off-list' && previous !== null;
  const tells = choiceTells(choices);
  const tellOf = (c: ReviewedChoice | null): Tell | undefined =>
    !c
      ? undefined
      : offList && c === previous
        ? { by: 'position', position: c.index + 1 }
        : tells[c.index];
  const told = (from: Tell | undefined, label: Tell | undefined) => ({
    ...(from || label ? { told: { ...(from ? { from } : {}), ...(label ? { label } : {}) } } : {}),
    ...(offList ? { offList: true as const } : {}),
  });
  if (p.action === 'retract')
    return previous
      ? {
          id: 'files.poll.review.retract',
          values: { from: previous.label },
          ...told(tellOf(previous), undefined),
        }
      : undefined;
  const choice = review.choice;
  if (!choice || choice.index !== p.choice || identified(choice, choices) !== 'yes')
    return undefined;
  return previous
    ? {
        id: 'files.poll.review.change',
        values: { from: previous.label, label: choice.label },
        ...told(tellOf(previous), tellOf(choice)),
      }
    : {
        id: 'files.poll.review.vote',
        values: { label: choice.label },
        ...told(undefined, tellOf(choice)),
      };
}

/** A block a read was made at: its chain, height and hash. */
export type Basis = Extract<PollOpenResult, { status: 'PRESENT' }>['basis'];

/** Whether two reads were made at the same block: chain, height and hash. */
export function sameBasis(
  a: Pick<Basis, 'chainId' | 'blockNumber' | 'blockHash'>,
  b: Pick<Basis, 'chainId' | 'blockNumber' | 'blockHash'>,
): boolean {
  return (
    a.chainId === b.chainId &&
    a.blockNumber === b.blockNumber &&
    a.blockHash.toLowerCase() === b.blockHash.toLowerCase()
  );
}

/**
 * Whether a read's tally rests on the count block its open pinned: the open had one (it read the
 * gate and counter at it), and the result was read at that same block. An open that couldn't pin
 * one lets the tally read latest, which may be shown but is never sent on (Codex 2026-12-13 13:28:
 * "useful for display, not for paid consent").
 */
export function pinnedCount(view: PollView): boolean {
  if (view.phase !== 'shown' || view.result.status !== 'PRESENT') return false;
  const pin = view.pinned?.count;
  return pin !== undefined && sameBasis(pin, view.result.basis);
}

/** A failed external lookup has no count block. Leave it out so the SDK can retry on that chain. */
export function basisForCount(
  open: Pick<Extract<PollOpenResult, { status: 'PRESENT' }>, 'basis' | 'countBasis'>,
  chainId: number,
) {
  const basis = open.countBasis ?? open.basis;
  return basis.chainId === chainId ? basis : undefined;
}

/** A setting can keep its old tally during an outage; the old wallet's vote isn't shared. */
export function voterFor(result: PollResult, account: string | undefined) {
  return result.status === 'PRESENT' &&
    account &&
    result.voter?.account.toLowerCase() === account.toLowerCase()
    ? result.voter
    : undefined;
}

/**
 * Which ballot a poll read showed: the poll file and its revision, the poll id, the chain it is
 * counted on and its counter. Two reads are of the same ballot only when all of these agree; a
 * vote reviewed for one is never sent for another.
 */
export interface Ballot {
  readonly file: string;
  readonly revision: string;
  readonly pollId: string;
  readonly chainId: number;
  /** Lowercase; undefined when the SDK read no counter. */
  readonly counter: string | undefined;
}

export function ballotOf(
  poll: Pick<OpenedPoll, 'file' | 'pollId' | 'countChain' | 'counter'>,
): Ballot {
  return {
    file: poll.file.file,
    revision: poll.file.revision,
    pollId: poll.pollId,
    chainId: poll.countChain.chainId,
    counter: poll.counter?.address.toLowerCase(),
  };
}

export function sameBallot(a: Ballot, b: Ballot): boolean {
  return (
    a.file === b.file &&
    a.revision === b.revision &&
    a.pollId === b.pollId &&
    a.chainId === b.chainId &&
    a.counter === b.counter
  );
}

/**
 * Whether a read's counts are known: the SDK counted them (PRESENT). A poll nobody has voted on
 * is counted, its counts all zero: known. Only a count that couldn't be read is unknown.
 */
export function countsKnown(result: PollResult): boolean {
  return result.status === 'PRESENT';
}

/**
 * Whether a vote may be planned or sent from this element. Only an element given the place's
 * counts (poll-counts.ts) may: the per-(chain, poll, account) lock that stops a second send, and
 * its reconciling after a reply, read those counts. A poll element without them (the hidden
 * setting reader, governance.ts) counts and shows, and never votes. Never from what is shown as
 * stale (kept from a read that failed: it may be shown, labelled, but not voted on), and never
 * while the counts are unknown.
 */
export function maySendVote(o: {
  readonly counted: boolean;
  readonly locked: boolean;
  readonly acting: boolean;
  readonly stale: boolean;
  readonly countsKnown: boolean;
}): boolean {
  return o.counted && !o.locked && !o.acting && !o.stale && o.countsKnown;
}

/**
 * Whether a planned vote is still for the ballot in front of the person: page state only, checked
 * as the review opens (against what is shown) and again just before the wallet is asked (against a
 * fresh read of the place): the same ballot (file, revision, poll id, count chain, counter), counts
 * known and not stale, the same account, and that account's vote still the one the review called
 * "before" (another tab or device may have voted meanwhile). Anything else: refresh, send nothing.
 *
 * Not here, by design: that the plan's call, estimate, gate and fee match the opened poll they were
 * planned from. That is the SDK's (planVote binds the review and the call to one snapshot of the
 * OpenedPoll it is given; sendVote sends that call unchanged: sdk-v2 fe3d241).
 */
export function currentForVote(o: {
  readonly ballot: Ballot;
  readonly plan: Pick<VotePlan, 'account'>;
  readonly previous: { readonly index: number } | null;
  readonly view: PollView;
  readonly stale: boolean;
  readonly voter: string | undefined;
}): boolean {
  const { ballot, plan, view, voter } = o;
  if (o.stale || view.phase !== 'shown' || !countsKnown(view.result)) return false;
  if (!sameBallot(ballot, ballotOf(view.poll))) return false;
  if (!voter || plan.account.toLowerCase() !== voter.toLowerCase()) return false;
  const mine = voterFor(view.result, voter);
  if (!mine) return false;
  return o.previous === null
    ? !mine.vote.voted
    : mine.vote.voted && mine.vote.choice === o.previous.index;
}

/**
 * Whether a planned vote may still go, from a read just made: `changed` (not current for the
 * ballot: currentForVote; refresh, send nothing), `not-eligible` (a vote, not a take-back, by an
 * account the gate now refuses: voterOffer of that same read; a paid vote would revert, so nothing
 * is sent), `gate-unknown` (a vote, not a take-back, whose eligibility this read couldn't answer:
 * Vote stays shown, per the published policy, but no fee is spent on it; also a gate label this read
 * couldn't read, or not the one the review showed), `unpinned` (a vote or a take-back whose tally
 * isn't at the count block its open pinned: pinnedCount), else `send`. A take-back never depends on
 * eligibility or the gate.
 */
export function mayStillVote(o: {
  readonly ballot: Ballot;
  /**
   * The gate label the review showed (kept beside the ballot, not in it: a label that flickers to
   * UNKNOWN must not reset the review, only stop the send).
   */
  readonly gate: GateLabel['label'];
  readonly plan: Pick<VotePlan, 'account' | 'action'>;
  readonly previous: { readonly index: number } | null;
  readonly view: PollView;
  readonly stale: boolean;
  readonly voter: string | undefined;
}): 'send' | 'changed' | 'not-eligible' | 'gate-unknown' | 'unpinned' {
  if (!currentForVote(o) || o.view.phase !== 'shown') return 'changed';
  // A vote and a take-back alike rest on the count block the open pinned (Codex 13:28).
  if (!pinnedCount(o.view)) return 'unpinned';
  if (o.plan.action === 'retract') return 'send';
  const mine = voterFor(o.view.result, o.voter);
  if (!mine) return 'changed';
  // Eligible is not the same as a known gate (Codex 13:28): the gate's code read can fail while the
  // tally still reaches eligible(). A vote goes only on a known label, the one the review showed.
  const label = o.view.poll.gate.label;
  if (label === 'UNKNOWN' || label !== o.gate) return 'gate-unknown';
  // Display and sending differ for an eligibility that couldn't be read: the page still shows Vote
  // (voterOffer, the published UNKNOWN policy: a failed read is never "no"), but nothing is paid
  // for on a gate this read couldn't answer (the SDK owner, 2026-12-13 12:54, 13:28).
  if (mine.eligibility === 'UNKNOWN') return 'gate-unknown';
  return voterOffer(o.view.poll.gate, mine.eligibility).vote ? 'send' : 'not-eligible';
}

/**
 * Whether a read shows the planned vote as the account's own, read at or past the `floor` on the
 * count chain. A successful transaction is not a fresh tally, and neither is a matching tally or a
 * choice that already matched before the send: only the account's vote, read at or past the floor.
 * Never use the files chain's block as the floor.
 */
export function reflectsVote(
  plan: Pick<VotePlan, 'chainId' | 'pollId' | 'account' | 'action' | 'choice'>,
  floor: bigint,
  result: PollResult,
): boolean {
  if (
    result.status !== 'PRESENT' ||
    result.pollId !== plan.pollId ||
    result.countChain.chainId !== plan.chainId ||
    result.basis.chainId !== plan.chainId ||
    result.basis.blockNumber < floor ||
    result.voter?.account.toLowerCase() !== plan.account.toLowerCase()
  )
    return false;
  const vote = result.voter.vote;
  return plan.action === 'retract' ? !vote.voted : vote.voted && vote.choice === plan.choice;
}

/** A receipt or an uncertain send keeps voting locked until a matching voter read. */
export interface SendOutcome {
  readonly message: MessageId;
  /** The message's values: the count network's name for a wrong-network refusal. */
  readonly values?: { readonly network: string };
  readonly variant: 'success' | 'warning' | 'danger' | 'neutral';
  readonly reread: boolean;
  readonly locked: boolean;
  /**
   * The vote's transaction, once the wallet has answered one (sdk-v2 9130aa8: every result after
   * that carries it, AMBIGUOUS when it can): shown with the outcome, copyable, so a vote whose
   * fate isn't known yet can be looked up ("check this transaction").
   */
  readonly txHash?: string;
}

/**
 * `elsewhere`: the count network's name, for a poll counted on another network (its outcomes say
 * where the wallet is left, and a wrong network names the right one).
 */
export function sendOutcome(
  r: VoteSendResult,
  action: 'vote' | 'retract',
  elsewhere?: string,
  reflected = false,
): SendOutcome {
  const said = sendSaid(r, action, elsewhere, reflected);
  return 'txHash' in r && r.txHash !== undefined ? { ...said, txHash: r.txHash } : said;
}

function sendSaid(
  r: VoteSendResult,
  action: 'vote' | 'retract',
  elsewhere: string | undefined,
  reflected: boolean,
): SendOutcome {
  const network = elsewhere ?? '';
  switch (r.status) {
    case 'COMMITTED':
      if (!reflected)
        return {
          message: 'files.poll.awaitingCount',
          variant: 'warning',
          reread: true,
          locked: true,
        };
      return elsewhere !== undefined
        ? {
            message:
              action === 'vote'
                ? 'files.poll.done.voteElsewhere'
                : 'files.poll.done.retractElsewhere',
            values: { network },
            variant: 'success',
            reread: true,
            locked: false,
          }
        : {
            message: action === 'vote' ? 'files.poll.done.vote' : 'files.poll.done.retract',
            variant: 'success',
            reread: true,
            locked: false,
          };
    case 'REVERTED':
      return { message: 'files.poll.reverted', variant: 'danger', reread: true, locked: false };
    case 'SUBMITTED':
      return { message: 'files.poll.submitted', variant: 'warning', reread: false, locked: true };
    case 'NOT_SENT':
      // The wallet moved off the poll's network between the review and the send: say so plainly.
      return r.reason.code === 'WALLET_MISMATCH' && elsewhere !== undefined
        ? {
            message: 'files.poll.wrongNetwork',
            values: { network },
            variant: 'warning',
            reread: false,
            locked: false,
          }
        : { message: 'files.poll.notSent', variant: 'neutral', reread: false, locked: false };
    case 'AMBIGUOUS':
      // The wallet may have sent it. With the hash it answered: "check this transaction".
      return {
        message: r.txHash !== undefined ? 'files.poll.ambiguousTx' : 'files.poll.ambiguous',
        variant: 'warning',
        reread: false,
        locked: true,
      };
  }
}

/**
 * Whether what the poll says after a vote (its outcome: "Your vote is counted on …") goes when
 * the poll is read again: it was said to the account that voted, so another account (or none)
 * no longer hears it (PM 2026-12-10: the Deployer, who can't vote, still saw the last account's
 * green outcome). An old review isn't consent from a new voter. A wallet send already under
 * way still needs its answer; another poll clears the panel, not the outstanding transaction.
 */
export function outcomeGoes(
  phase: string,
  wasVoter: string | undefined,
  voter: string | undefined,
): boolean {
  return phase !== 'sending' && phase !== 'idle' && (wasVoter ?? '') !== (voter ?? '');
}
