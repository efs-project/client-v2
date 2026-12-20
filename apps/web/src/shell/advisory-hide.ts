// "Hide this warning" and its restore (client issue 188; Codex's shape, the PM confirmed). Per
// discarded attempt, never a blanket mute: the hide sits in the line's help (advisory-note.ts) for
// each attempt whose warning shows and whose record proves nothing (`proves: null`: no ledger read
// can ever clear it, so without a hide its line would stay for good). The restore is in Settings
// under Data ("Hidden warnings"), for the connected account on this deployment.
//
// The SDK decides everything (writer.hideDiscardWarning; it never prompts or sends): which attempt
// may be hidden, and what the line shows afterwards. The client never patches an advisory: after a
// hide or a restore it reads the one the SDK lists next (writer.discardAdvisory), and other tabs
// see it at their next listing. A press still counts a hidden attempt (the SDK's handback rule), so
// a review that showed the line and is then hidden elsewhere sends as is (a shrink never answers
// ADVISORY_CHANGED), and one reviewed while hidden and restored elsewhere is asked to review again.
// Nothing here is kept in localStorage or sessionStorage, and the journal is never scanned.
//
// A hide never asks for a wallet ("a local warning preference is not a Connect press", Codex): it
// is offered only while the account the line is about is the connected one, READY on this network
// (hideAllowed), and the press checks that again. If it drifted, the help says so and nothing is
// asked, hidden or sent.

import type { Hex } from '@efs/sdk';
import type { DiscardAdvisory, DiscardedAttempt, EfsWriter, HideResult } from '@efs/sdk/actions';
import type { MessageId } from '../ui/i18n.ts';
import type { WriterAvailability } from './writer-state.ts';

const same = (a: Hex, b: Hex) => a.toLowerCase() === b.toLowerCase();

/**
 * The attempts a hide is offered for, oldest discard first: each one the line shows now (in
 * `active`, so not hidden and still at risk) whose record proves nothing. One that proves its
 * lookup is cleared by the saves check from the ledger instead (the SDK refuses to hide it).
 */
export function hideOffers(a: DiscardAdvisory | undefined): readonly DiscardedAttempt[] {
  if (a === undefined) return [];
  return a.attempts.filter(
    (x) =>
      x.proves === null &&
      x.hidden === undefined &&
      x.collision.state === 'UNKNOWN' &&
      a.active.some((id) => same(id, x.planId)),
  );
}

/**
 * Whether a hide may be offered, or pressed, for `account`'s line: only while it is the connected
 * account, READY on this network (WRONG_CHAIN is not READY). Never a reason to ask for a wallet.
 */
export function hideAllowed(available: WriterAvailability, account: string): boolean {
  return available.status === 'READY' && available.account.toLowerCase() === account.toLowerCase();
}

/** The hidden warnings Settings lists to turn back on: hidden, and still at risk. */
export function hiddenWarnings(a: DiscardAdvisory | undefined): readonly DiscardedAttempt[] {
  if (a === undefined) return [];
  return a.attempts.filter((x) => x.hidden !== undefined && x.collision.state === 'UNKNOWN');
}

/**
 * What to say after a hide (`hidden` true) or a restore: nothing when it's done (the advisory the
 * SDK lists next decides the line); busy words when another call holds the account's lock; and
 * plainly that it couldn't be done when the SDK refuses. The line is left as it was in both.
 */
export function hideAnswer(r: HideResult, hidden: boolean): MessageId | undefined {
  switch (r.status) {
    case 'HIDDEN':
    case 'SHOWN':
      return undefined;
    case 'BUSY':
      // The save's own busy words on a review or a row; Settings has no save to name.
      return hidden ? 'save.busyElsewhere' : 'settings.data.hidden.busy';
    case 'REFUSED':
      return hidden ? 'save.hideRefused' : 'settings.data.hidden.refused';
  }
}

/** What a hide or restore press gives back: words to say, or the advisory to show next. */
export interface HideDone {
  readonly said?: MessageId;
  /** The advisory the SDK lists after it; absent when it couldn't be read (the shown one stays). */
  readonly advisory?: DiscardAdvisory;
}

/** The press: one SDK call (never a send), then, once done, one read of the advisory. */
export async function hideWarning(
  writer: Pick<EfsWriter, 'hideDiscardWarning' | 'discardAdvisory'>,
  planId: Hex,
  hidden: boolean,
): Promise<HideDone> {
  const result = await writer.hideDiscardWarning(planId, { hidden });
  const said = hideAnswer(result, hidden);
  if (said !== undefined) return { said };
  const advisory = await writer.discardAdvisory().catch(() => undefined);
  return advisory === undefined ? {} : { advisory };
}
