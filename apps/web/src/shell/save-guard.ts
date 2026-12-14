// The save guard (PM and SDK owner, 2026-12-13): a save reaches the wallet only where the SDK's
// journal coordinates sends across this site's tabs. Without Web Locks the journal's lock covers
// one journal instance only (`crossContext: false`): the SDK owner measured two tabs making two
// wallet requests in 6 of 6 trials, and the journal losing the first one's hash. So every send of
// a save (the first, Continue, Send anyway) is refused there before anything is asked of the
// wallet, by the journal's own `crossContext`, never by the page's address. Reading, reviewing and
// the saves already listed stay available. Votes are not saves: their claim is separate.
//
// The one place it is enforced is the writer itself (writer-state.ts wraps every writer it hands
// out): a caller that sends through it can't miss the guard. The review's disabled Send and its
// reason are the same rule said before the press.

import type { Hex } from '@efs/sdk';
import type { EfsWriter } from '@efs/sdk/actions';

/** Thrown by a guarded writer's send in place of asking the wallet. Nothing was sent by it. */
export class CrossContextRefusal extends Error {
  override readonly name = 'CrossContextRefusal';
  /** The save it refused to continue, when it was one already recorded (resume). */
  readonly sequenceId: Hex | undefined;
  constructor(sequenceId?: Hex) {
    super(
      "this browser can't coordinate saves across tabs (no Web Locks): nothing was asked of the wallet",
    );
    this.sequenceId = sequenceId;
  }
}

/** Whether an error is the save guard's refusal. */
export function isCrossContextRefusal(error: unknown): error is CrossContextRefusal {
  return error instanceof CrossContextRefusal;
}

/**
 * The writer, with every method that can reach the wallet (send, run, runSequence, resume)
 * refused unless `crossContext` is true when it is called. Everything else (planning, review,
 * reconcile, the journal's listings, abandon) is the writer's own.
 */
export function guardWriter(writer: EfsWriter, crossContext: () => boolean): EfsWriter {
  const refuse = (sequenceId?: Hex) => Promise.reject(new CrossContextRefusal(sequenceId));
  return {
    ...writer,
    send: (...a) => (crossContext() ? writer.send(...a) : refuse()),
    run: (...a) => (crossContext() ? writer.run(...a) : refuse()),
    runSequence: (...a) => (crossContext() ? writer.runSequence(...a) : refuse()),
    resume: (...a) => (crossContext() ? writer.resume(...a) : refuse(a[0])),
  };
}
