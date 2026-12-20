// The discarded-attempt advisory (client issue 188, sdk-v2 issue 90, docs/design/
// discarded-attempt-advisory.md in sdk-v2). A transaction the person discarded may still land.
// It collides with a later send of the same ledger, principal and EFS nonce, and that send then
// reverts with its fee spent. The SDK keeps the facts and decides every send. This module only
// says what the person sees:
// - the line, quiet and inline above each paying press (Save, Send, Send again, Continue, a
//   batch), with its explanation behind a help icon;
// - the advisory object the person saw, which the press hands back (reviewedAdvisory).
//
// Where an advisory comes from: a planner's PLANNED answer and writer.review (a dialog's review),
// and a save's progress (runSequence, resume, reconcileSequence, pendingSequences, a reload's
// openJournal(...).pendingSequences()). On ADVISORY_CHANGED the reason carries the current one.
// An onProgress snapshot carries none, and a missing advisory never means NONE: the last one
// given is kept.
//
// "Hide this warning" (writer.hideDiscardWarning) is offered in the line's help for each attempt
// whose record proves nothing, and turned back on in Settings under Data (advisory-hide.ts).

import type { DiscardAdvisory, SequenceOpts, SequenceProgress } from '@efs/sdk/actions';

/**
 * The advisory a save's progress carries: an ADVISORY_CHANGED reason's (the current one, read
 * under the lock), else the progress's own. Undefined when it carries none (an onProgress
 * snapshot, a BUSY answer, a finished save): never read as NONE.
 */
export function advisoryOf(p: SequenceProgress | undefined): DiscardAdvisory | undefined {
  if (p === undefined) return undefined;
  const reason = p.reason;
  if (reason?.code === 'ADVISORY_CHANGED' && reason.advisory !== undefined) return reason.advisory;
  return p.advisory;
}

/** What is shown after `p`: its advisory when it carries one, else the one shown before. */
export function keepAdvisory(
  shown: DiscardAdvisory | undefined,
  p: SequenceProgress | undefined,
): DiscardAdvisory | undefined {
  return advisoryOf(p) ?? shown;
}

/** The two lines: the scoped one, and the conditional one when the journal couldn't be read. */
export type AdvisoryLine = 'save.advisoryActive' | 'save.advisoryUnread';

/**
 * The line above a paying press, keyed on `active` (never on `risk`: it stays UNKNOWN while every
 * attempt is hidden, because the press still counts a hidden one):
 * - some warning shows (`active` not empty): the scoped line;
 * - the journal could not be read (UNREAD): the conditional line;
 * - otherwise (NONE, or every attempt hidden), or no advisory given yet: none.
 */
export function advisoryLine(a: DiscardAdvisory | undefined): AdvisoryLine | undefined {
  if (a === undefined) return undefined;
  if (a.active.length > 0) return 'save.advisoryActive';
  if (a.risk === 'UNREAD') return 'save.advisoryUnread';
  return undefined;
}

/**
 * The line's words for one advisory, memoized on `advisory.id`. The SDK changes the id whenever
 * what the line shows changes (a new discard, a clear, a hide or a restore), so a restored
 * warning never stays hidden behind a stale memo.
 */
export function advisoryMemo(): (a: DiscardAdvisory | undefined) => AdvisoryLine | undefined {
  let key: string | undefined;
  let line: AdvisoryLine | undefined;
  return (a) => {
    if (a === undefined) return undefined;
    if (a.id !== key) {
      key = a.id;
      line = advisoryLine(a);
    }
    return line;
  };
}

/**
 * A paying press's options, handing back the advisory the person saw (`shown`: the one the line on
 * screen was drawn from, never a newer background read). Absent when none was shown: the SDK then
 * acknowledges nothing, and returns once for review if anything is at risk.
 */
export function handBack(opts: SequenceOpts, shown: DiscardAdvisory | undefined): SequenceOpts {
  return shown === undefined ? opts : { ...opts, reviewedAdvisory: shown };
}

/**
 * The advisory a review shows: the last a send of it answered with (or a read after a hide or a
 * Discard since), else the one read after a hide before any send (`own`), else its plan's.
 */
export function reviewShown(
  plan: { readonly advisory?: DiscardAdvisory },
  sent: { readonly advisory?: DiscardAdvisory } | undefined,
  own?: DiscardAdvisory,
): DiscardAdvisory | undefined {
  return sent?.advisory ?? own ?? plan.advisory;
}
