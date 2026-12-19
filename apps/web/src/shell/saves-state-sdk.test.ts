// The saves session's check against the SDK's own reconcile (the vendored @efs/sdk, its memory
// journal): no fakes between the check and the journal. A reconcile reads a save's record first
// and writes it last; a press that writes the record in between loses that write (client issue
// 181, sdk-v2 issues 81 and 82). Through `advance`, the press starts only after that write.
import type { Efs, Hex } from '@efs/sdk';
import { lockKey, memoryJournal, openJournal, type SequenceRecord } from '@efs/sdk/actions';
import { describe, expect, it } from 'vitest';
import { createScope } from '../platform/scope.ts';
import { state } from '../state/signals.ts';
import type { ReaderState } from './reader-state.ts';
import { createSavesSession } from './saves-state.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const deployment = {
  chainId: 31337,
  realmId: `0x${'aa'.repeat(32)}` as Hex,
  ledger: `0x${'bb'.repeat(20)}` as Hex,
};
const account = `0x${'cc'.repeat(20)}` as const;
const X = `0x${'0a'.repeat(32)}` as Hex;
/** Part 2's attempt, never journaled (a crash before its write-ahead): the reconcile drops it. */
const lost = `0x${'d1'.repeat(32)}` as Hex;
/** Part 2 sent again by the press: its plan id is the record's only trace of that send. */
const sent = `0x${'d2'.repeat(32)}` as Hex;

const record = (part2: SequenceRecord['parts'][number]): SequenceRecord =>
  ({
    schema: 'efs-sdk-sequence/1',
    sequenceId: X,
    lock: lockKey({ ...deployment, account }),
    ...deployment,
    account,
    parts: [{ actions: [], bodies: [], effects: [], committed: true, final: true }, part2],
    state: 'IN_FLIGHT',
    history: [{ state: 'IN_FLIGHT', at: 0 }],
  }) as unknown as SequenceRecord;

/**
 * A memory journal that holds a reconcile between its read and its write, the way a chain read or
 * a busy IndexedDB would: once the record has been read by id (a reconcile; listings read it
 * otherwise), the next attempt read waits for `release`.
 */
function heldJournal() {
  const journal = memoryJournal();
  let release: () => void = () => {};
  const held = new Promise<void>((r) => (release = r));
  let armed = false;
  let reading = false;
  const get = journal.get.bind(journal);
  const getSequence = journal.getSequence.bind(journal);
  journal.getSequence = async (id) => {
    if (!reading) armed = true;
    return getSequence(id);
  };
  journal.get = async (planId) => {
    if (armed && !reading) {
      reading = true;
      await held;
    }
    return get(planId);
  };
  return { journal, release: () => release(), reading: () => reading };
}

async function race(throughAdvance: boolean): Promise<SequenceRecord['parts'][number] | undefined> {
  const { journal, release, reading } = heldJournal();
  await journal.putSequence(record({ actions: [], bodies: [], effects: [], planId: lost }));
  const efs = { deployment } as unknown as Efs;
  const reader = state<ReaderState>({ status: 'OFF' });
  const session = createSavesSession(reader, createScope(), {
    loadJournal: async () =>
      ({
        indexedDbJournal: () => ({
          openSequences: () => journal.openSequences(),
          close: () => {},
        }),
      }) as never,
    loadActions: async () => ({ openJournal: (e: Efs) => openJournal(e, { journal }) }) as never,
    confirmEveryMs: 600_000,
    settleEveryMs: 600_000,
  });
  reader.set({ status: 'PINNED', efs, pin: { kind: 'efs.pin', status: 'VERIFIED' } as never });
  // The check's SDK reconcile has read the record, and is between that read and its write.
  while (!reading()) await tick();
  // The press: the writer sends part 2 again, journals the attempt and records it on the part
  // (resume's write-ahead), and it lands.
  const press = async () => {
    await journal.put({
      schema: 'efs-sdk-attempt/1',
      planId: sent,
      plan: { ...deployment, account } as never,
      stage: 'COMMITTED',
      final: true,
    } as never);
    const now = (await journal.getSequence(X)) as SequenceRecord;
    await journal.putSequence({
      ...now,
      parts: [now.parts[0], { ...now.parts[1], planId: sent }] as SequenceRecord['parts'],
    });
  };
  const pressed = throughAdvance ? session.advance(X, press) : press();
  await tick();
  release();
  await pressed;
  while ((await journal.getSequence(X))?.history.length === 1) await tick();
  await tick();
  return (await journal.getSequence(X))?.parts[1];
}

describe("the check's SDK reconcile and a press on the same save", () => {
  it("without the record, the reconcile writes last and the press's sent part is forgotten", async () => {
    const part = await race(false);
    expect(part?.planId).toBeUndefined();
  });

  it('through advance, the press goes after the reconcile and its sent part stays recorded', async () => {
    const part = await race(true);
    expect(part?.planId).toBe(sent);
  });
});
