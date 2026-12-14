import type { EfsWriter } from '@efs/sdk/actions';
import { describe, expect, it, vi } from 'vitest';
import en from '../ui/messages/en.json' with { type: 'json' };
import { CrossContextRefusal, guardWriter, isCrossContextRefusal } from './save-guard.ts';
import { saveAction, saveMessage, thrownOutcome } from './save-outcome.ts';

const ID = `0x${'11'.repeat(32)}` as const;

function fakeWriter() {
  const calls: string[] = [];
  const method =
    (name: string) =>
    async (..._a: unknown[]) => {
      calls.push(name);
      return { name } as never;
    };
  const writer = {
    account: `0x${'ab'.repeat(20)}`,
    send: method('send'),
    run: method('run'),
    runSequence: method('runSequence'),
    resume: method('resume'),
    abandon: method('abandon'),
    reconcileSequence: method('reconcileSequence'),
    pendingSequences: method('pendingSequences'),
    planSequence: method('planSequence'),
    review: method('review'),
  } as unknown as EfsWriter;
  return { writer, calls };
}

describe('the save guard (no Web Locks: no save reaches the wallet)', () => {
  it('refuses every method that can reach the wallet, calling none of them', async () => {
    const { writer, calls } = fakeWriter();
    const guarded = guardWriter(writer, () => false);
    for (const send of [
      () => guarded.send({} as never),
      () => guarded.run({} as never),
      () => guarded.runSequence([]),
      () => guarded.resume(ID, { passHold: ID }),
    ]) {
      await expect(send()).rejects.toBeInstanceOf(CrossContextRefusal);
    }
    expect(calls).toEqual([]);
    // A refused resume names the save it would have continued.
    const refused = await guarded.resume(ID).catch((e: unknown) => e);
    expect(isCrossContextRefusal(refused) && refused.sequenceId).toBe(ID);
  });

  it('leaves planning, review, reconcile, listings and Stop to the writer', async () => {
    const { writer, calls } = fakeWriter();
    const guarded = guardWriter(writer, () => false);
    await guarded.planSequence([]);
    await guarded.review({} as never);
    await guarded.reconcileSequence(ID);
    await guarded.pendingSequences();
    await guarded.abandon(ID);
    expect(calls).toEqual([
      'planSequence',
      'review',
      'reconcileSequence',
      'pendingSequences',
      'abandon',
    ]);
    expect(guarded.account).toBe(writer.account);
  });

  it('sends as before where the journal coordinates across tabs, read at each call', async () => {
    const { writer, calls } = fakeWriter();
    let shared = true;
    const guarded = guardWriter(writer, () => shared);
    await guarded.runSequence([]);
    await guarded.resume(ID);
    shared = false;
    await expect(guarded.send({} as never)).rejects.toBeInstanceOf(CrossContextRefusal);
    expect(calls).toEqual(['runSequence', 'resume']);
  });

  it('is read as "this call sent nothing", with nothing to press, and says why and what to do', () => {
    expect(thrownOutcome(new CrossContextRefusal())).toEqual({
      kind: 'again',
      outcome: { kind: 'no-cross-context' },
    });
    expect(thrownOutcome(new CrossContextRefusal(ID))).toEqual({
      kind: 'again',
      outcome: { kind: 'no-cross-context' },
      sequenceId: ID,
    });
    expect(saveMessage({ kind: 'no-cross-context' })).toBe('save.noCrossContext');
    expect(saveAction({ kind: 'no-cross-context' })).toBeUndefined();
    const words = en['save.noCrossContext'];
    expect(words).toContain("This browser can't coordinate saves across this site's tabs");
    expect(words).toContain("your wallet isn't asked");
    expect(words).toContain(
      'open the site over https or at localhost, in a browser with Web Locks',
    );
    expect(words).not.toMatch(/nothing was sent/i);
  });
});
