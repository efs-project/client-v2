// The saves session, the banner's answers and the SDK's own locks, together (client issue 181,
// sdk-v2 issues 77, 81 and 82): the vendored @efs/sdk's writer and journal view, its memory
// journal, and the client's real createSavesSession; no fake between them. Offline: nothing here
// reaches a chain (a plan fails at once: the endpoint is unreachable), so every answer is the
// SDK's own from the journal, and every wallet request is counted (none may come).
//
// One owner per save (ADR 0006): a call that changes a save holds that save's lock for the whole
// call, and a competing call answers BUSY at once, the save as last recorded, nothing asked or
// written. A gate (below) holds one chosen call at one write, so each interleaving is exact.
//
// Two lock kinds, both with two journal handles on one store (two tabs, or a page and its
// reload):
// - "memoryJournal": the SDK's own localLocks (one holder at a time since sdk-v2 issue 85 was
//   fixed in 402e5faf: a waiter that times out leaves the queue). Every race below runs on it AND
//   on the next kind, and each result counts on both.
// - "Web Locks": navigator.locks' semantics (FIFO per name; ifAvailable answers at once; a
//   waiter that times out leaves the queue), the lock the browser's journal takes.
// None of these tests is tuned to the SDK's waits (300 ms of journal-lock waiting per call since
// sdk-v2 issue 86): each asserts what the person sees and what the wallet is asked.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { createEfs, type Hex } from '@efs/sdk';
import {
  type AttemptRecord,
  createWriter,
  DISCARD_WORDS,
  type Journal,
  lockKey,
  memoryJournal,
  openJournal,
  type SequencePart,
  type SequenceProgress,
  type SequenceRecord,
} from '@efs/sdk/actions';
import { afterEach, describe, expect, it } from 'vitest';
import { createScope } from '../platform/scope.ts';
import { state } from '../state/signals.ts';
import en from '../ui/messages/en.json' with { type: 'json' };
import {
  afterDiscard,
  afterPress,
  type DiscardMarks,
  discardHolder,
  markDiscard,
  rowOutcome,
} from './discard.ts';
import type { ReaderState } from './reader-state.ts';
import {
  feeLine,
  pressAnswer,
  pressOutcome,
  rowFee,
  type SaveOutcome,
  saveAction,
  saveMessage,
  saveOutcome,
} from './save-outcome.ts';
import { saveLevel } from './save-row-state.ts';
import { createSavesSession } from './saves-state.ts';

const sdkDir = dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'));
const deployment = JSON.parse(
  readFileSync(join(sdkDir, 'fixtures/rpc/deployment.json'), 'utf8'),
) as unknown;
// Nothing listens there.
const efs = createEfs({ rpcs: ['http://127.0.0.1:9/'], deployment });
const me = '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc' as const;
const d = efs.deployment;
const LOCK = lockKey({ ...d, account: me } as never);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const word = (k: number) => `0x${k.toString(16).padStart(64, '0')}` as Hex;
const json = (x: unknown) => JSON.stringify(x, (_k, v) => (typeof v === 'bigint' ? String(v) : v));

/** Navigator.locks' semantics, one per store (shared by its handles, as tabs share an origin's). */
function webLocks() {
  const held = new Set<string>();
  const queues = new Map<string, (() => void)[]>();
  return async <T>(
    lock: string,
    wait: boolean | number,
    fn: () => Promise<T>,
  ): Promise<T | 'BUSY'> => {
    const q = queues.get(lock) ?? [];
    queues.set(lock, q);
    if (held.has(lock) || q.length > 0) {
      if (wait === false) return 'BUSY';
      let grant = () => {};
      const granted = new Promise<boolean>((r) => {
        grant = () => r(true);
      });
      q.push(grant);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const ok = await Promise.race([
        granted,
        ...(wait === true
          ? []
          : [
              new Promise<boolean>((r) => {
                timer = setTimeout(() => r(false), wait);
              }),
            ]),
      ]);
      clearTimeout(timer);
      if (!ok) {
        const i = q.indexOf(grant);
        if (i >= 0) {
          q.splice(i, 1);
          return 'BUSY';
        }
      }
    }
    held.add(lock);
    try {
      return await fn();
    } finally {
      const next = q.shift();
      if (next) next();
      else held.delete(lock);
    }
  };
}

/** Two handles on one store, and a third for a reload. */
interface Store {
  readonly inner: Journal;
  handle(): Journal;
}
const stores: [string, () => Store][] = [
  [
    'memoryJournal (its localLocks)',
    () => {
      const inner = memoryJournal();
      return { inner, handle: () => ({ ...inner }) };
    },
  ],
  [
    'Web Locks',
    () => {
      const inner = memoryJournal();
      const withLock = webLocks();
      return { inner, handle: () => ({ ...inner, withLock }) as Journal };
    },
  ],
];

/** A handle whose next putSequence of a save (`match`) waits until released: that call holds it. */
function gate(journal: Journal) {
  let match: ((r: SequenceRecord) => boolean) | undefined;
  let reached = () => {};
  let open: Promise<void> = Promise.resolve();
  let release = () => {};
  let writes = 0;
  const put = journal.putSequence.bind(journal) as (...a: unknown[]) => Promise<unknown>;
  const gated = {
    ...journal,
    async putSequence(...a: unknown[]) {
      const r = a[0] as SequenceRecord;
      if (match?.(r)) {
        match = undefined;
        reached();
        await open;
      }
      writes++;
      return put(...a);
    },
  } as Journal;
  return {
    journal: gated,
    writes: () => writes,
    hold(m: (r: SequenceRecord) => boolean) {
      match = m;
      const at = new Promise<void>((r) => {
        reached = r;
      });
      open = new Promise<void>((r) => {
        release = r;
      });
      return { reached: within(at), release: () => release() };
    },
  };
}

/** A hold the code never reaches fails the test, never hangs it. */
function within(p: Promise<void>, ms = 3000): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    p,
    new Promise<never>((_, no) => {
      timer = setTimeout(() => no(new Error(`the held call was not reached in ${ms} ms`)), ms);
    }),
  ]).finally(() => clearTimeout(timer));
}

/** A wallet that counts every request (none may come) and has nothing to sign with. */
function wallet() {
  const w = {
    requests: 0,
    provider: {
      async request(): Promise<unknown> {
        w.requests++;
        throw Object.assign(new Error('unavailable in this test'), { code: 4900 });
      },
    },
  };
  return w;
}
const writerOver = (journal: Journal, w: ReturnType<typeof wallet>) =>
  createWriter(efs, {
    authorizer: { kind: 'eip1193', profile: 'direct', provider: w.provider, account: me },
    journal,
  });

let n = 0;
/** A save of one part, as this SDK makes it (`ownership: 1`) unless `older` (an SDK before it). */
function save(part: Partial<SequencePart> = {}, older = false): SequenceRecord {
  const parts = [{ actions: [], bodies: [], effects: [], ...part }] as unknown as SequencePart[];
  const st = part.planId ? 'IN_FLIGHT' : 'NOT_STARTED';
  return {
    schema: 'efs-sdk-sequence/1',
    sequenceId: word(0x5a7e0000 + ++n),
    lock: LOCK,
    chainId: d.chainId,
    realmId: d.realmId,
    ledger: d.ledger,
    account: me,
    parts,
    state: st,
    ...(older ? {} : { ownership: 1 }),
    history: [{ state: st, at: 1_766_000_000_000 }],
  } as unknown as SequenceRecord;
}

/** An attempt of this account whose record is damaged past recovery (issue 77): in flight. */
function damagedAttempt(planId: Hex): AttemptRecord {
  return {
    schema: 'efs-sdk-attempt/1',
    planId,
    plan: {
      kind: 'efs.plan',
      v: 1,
      id: planId,
      digest: planId,
      chainId: d.chainId,
      realmId: d.realmId,
      ledger: d.ledger,
      genesisBlockHash: d.genesisBlockHash,
      account: me,
      actions: [],
      bodies: [],
      calldata: '0x',
    },
    stage: 'SUBMITTED',
    txHash: `0x${'ab'.repeat(32)}`,
    history: [{ stage: 'SUBMITTED', at: 1 }],
  } as unknown as AttemptRecord;
}

const scopes: ReturnType<typeof createScope>[] = [];
afterEach(() => {
  for (const s of scopes.splice(0)) s.dispose();
});

/**
 * The client's saves session over one handle, as a tab runs it; `checks` counts its checks (each
 * reads the open records first) and `reconciles` its SDK reconciles.
 */
function session(journal: Journal, every: { settleEveryMs?: number } = {}) {
  const reader = state<ReaderState>({ status: 'OFF' });
  const scope = createScope();
  scopes.push(scope);
  const count = { checks: 0, reconciles: 0 };
  const s = createSavesSession(reader, scope, {
    loadJournal: async () =>
      ({
        indexedDbJournal: () => ({
          openSequences: () => {
            count.checks++;
            return journal.openSequences();
          },
          close: () => {},
        }),
      }) as never,
    loadActions: async () =>
      ({
        openJournal: (e: typeof efs) => {
          const view = openJournal(e, { journal });
          const reconcile = view.reconcileSequence.bind(view);
          return Object.assign(Object.create(view), view, {
            reconcileSequence: (...a: Parameters<typeof reconcile>) => {
              count.reconciles++;
              return reconcile(...a);
            },
          });
        },
      }) as never,
    confirmEveryMs: 600_000,
    settleEveryMs: every.settleEveryMs ?? 600_000,
  });
  reader.set({ status: 'PINNED', efs, pin: { kind: 'efs.pin', status: 'VERIFIED' } as never });
  return { s, count };
}

/** The row as the person sees it: the SDK's progress, and what the banner makes of it. */
function seen(saves: ReturnType<typeof session>['s'], id: Hex) {
  const listed = saves.state.get();
  const p =
    listed.status === 'READY'
      ? listed.saves.find((x) => x.sequenceId.toLowerCase() === id.toLowerCase())
      : undefined;
  if (!p) return undefined;
  const outcome = saveOutcome(p);
  return {
    progress: json(p),
    outcome,
    message: saveMessage(outcome),
    action: saveAction(outcome),
    level: saveLevel(outcome),
  };
}

async function until(ok: () => boolean | Promise<boolean>, what: string, ms = 3000): Promise<void> {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error(`never: ${what}`);
    await sleep(5);
  }
}

for (const [kind, make] of stores) {
  describe(`one owner per save, two handles on one store: ${kind}`, () => {
    it('a press while the check owns the save answers BUSY: the row keeps its control, nothing is forgotten, no wallet asked', async () => {
      const store = make();
      const a = gate(store.handle());
      const w = wallet();
      const tab2 = await writerOver(store.handle(), w);
      // A plan its owner assigned with no attempt (a stop before the write-ahead): the check's
      // reconcile writes it back as not planned. That write is held: the check owns the save.
      const stopped = word(0x82);
      const r = save({ planId: stopped, ownedPlanId: stopped, deadline: 1n } as never);
      await store.inner.putSequence(r);
      const held = a.hold((x) => x.sequenceId === r.sequenceId);
      const { s } = session(a.journal);
      await held.reached;
      const before = json(await store.inner.getSequence(r.sequenceId));

      // The person presses Continue, then Stop, in the other tab: BUSY at once.
      const resumed = await tab2.resume(r.sequenceId, { settleMs: 0 });
      const stopped2 = await tab2.abandon(r.sequenceId);
      for (const answer of [resumed, stopped2]) {
        expect(answer.reason?.code).toBe('BUSY');
        // Not sent, nothing asked: the row keeps its view and its control, said as busy
        // elsewhere, never a failure of the save and never "Save again".
        expect(pressAnswer(answer, false)).toBe('busy');
        const outcome = pressOutcome(answer, true);
        expect(outcome).toEqual({ kind: 'busy', save: true });
        expect(saveMessage(outcome)).toBe('save.busyElsewhere');
        expect(saveAction(outcome)).not.toBe('reopen');
      }
      expect(json(await store.inner.getSequence(r.sequenceId)), 'nothing written').toBe(before);
      held.release();
      // The check's write lands (once released), and only then is the save shown again.
      await until(
        async () => (await store.inner.getSequence(r.sequenceId))?.state === 'NOT_STARTED',
        'the check writes',
      );
      await until(() => seen(s, r.sequenceId) !== undefined, 'the check publishes');
      // The check's write lands, and nothing of the press is lost: there was none to lose.
      const after = await store.inner.getSequence(r.sequenceId);
      expect(after?.state).toBe('NOT_STARTED');
      expect(after?.parts[0]?.planId).toBeUndefined();
      expect(w.requests, 'no wallet request').toBe(0);
    });

    it('through advance, the press waits for the check that owns the save, then goes (not BUSY)', async () => {
      const store = make();
      const a = gate(store.handle());
      const w = wallet();
      const tab = await writerOver(store.handle(), w);
      const stopped = word(0x83);
      const r = save({ planId: stopped, ownedPlanId: stopped, deadline: 1n } as never);
      await store.inner.putSequence(r);
      const held = a.hold((x) => x.sequenceId === r.sequenceId);
      const { s } = session(a.journal);
      await held.reached;
      let ran = false;
      const pressed = s.advance(r.sequenceId, async () => {
        ran = true;
        return tab.abandon(r.sequenceId);
      });
      await sleep(20);
      expect(ran, 'the press waits for the check').toBe(false);
      held.release();
      const answer = await pressed;
      expect(answer.reason?.code).not.toBe('BUSY');
      expect(answer.state).toBe('ABANDONED');
      expect((await store.inner.getSequence(r.sequenceId))?.state).toBe('ABANDONED');
      expect(w.requests).toBe(0);
    });

    it('a background check that meets BUSY changes nothing the person sees, and asks no wallet', async () => {
      const store = make();
      const b = gate(store.handle());
      const w = wallet();
      const tab2 = await writerOver(b.journal, w);
      // An older save that lost a part's link: UNRESOLVED, read with no chain.
      const r = save({ planId: word(0x81), deadline: 1n } as never, true);
      await store.inner.putSequence(r);
      const { s, count } = session(store.handle());
      await until(() => seen(s, r.sequenceId) !== undefined, 'the save is listed');
      const shown = seen(s, r.sequenceId);
      expect(shown?.outcome.kind).toBe('unresolved');

      // The other tab's Stop owns the save (its write is held); this tab checks meanwhile.
      const held = b.hold((x) => x.sequenceId === r.sequenceId && x.state === 'ABANDONED');
      const stopping = tab2.abandon(r.sequenceId);
      await held.reached;
      const reconciled = count.reconciles;
      expect(await s.refresh()).toBe('read');
      expect(count.reconciles, 'the check asked the SDK').toBe(reconciled + 1);
      // Row text, actions and state: exactly as before. No "busy", no "Try again".
      expect(seen(s, r.sequenceId)).toEqual(shown);
      expect(w.requests, 'no wallet request').toBe(0);
      held.release();
      expect((await stopping).state).toBe('ABANDONED');
    });

    it('a reload mid-save: the new page lists the save, its check and its press answer BUSY, and nothing is sent', async () => {
      const store = make();
      const a = gate(store.handle());
      const w = wallet();
      const tab1 = await writerOver(a.journal, w);
      const r = save({ planId: word(0x84), deadline: 1n } as never, true);
      await store.inner.putSequence(r);
      // Tab 1's Stop owns the save when the page reloads.
      const held = a.hold((x) => x.sequenceId === r.sequenceId && x.state === 'ABANDONED');
      const stopping = tab1.abandon(r.sequenceId);
      await held.reached;
      const reload = store.handle();
      const { s } = session(reload);
      await until(() => seen(s, r.sequenceId) !== undefined, 'the save is listed after the reload');
      // Listed from the journal as recorded (the check's BUSY keeps that view).
      expect(seen(s, r.sequenceId)?.outcome.kind).toBe('unresolved');
      const again = await writerOver(reload, w);
      const answer = await again.abandon(r.sequenceId);
      expect(pressAnswer(answer, false)).toBe('busy');
      held.release();
      expect((await stopping).state).toBe('ABANDONED');
      expect(await s.refresh()).toBe('read');
      expect(seen(s, r.sequenceId), 'gone once stopped').toBeUndefined();
      expect(w.requests).toBe(0);
    });

    it('Discard (issue 170): BUSY while another call owns the save keeps it unmarked; then it discards, with the SDK words, and the save is abandon-only', async () => {
      const store = make();
      const a = gate(store.handle());
      const w = wallet();
      const tab = await writerOver(store.handle(), w);
      const planId = word(0x170);
      const r = save({ planId, ownedPlanId: planId } as never);
      await store.inner.putSequence(r);
      await store.inner.put(damagedAttempt(planId));
      // The check owns the save (its write held).
      const held = a.hold((x) => x.sequenceId === r.sequenceId);
      const { s } = session(a.journal);
      await held.reached;
      expect(await discardHolder(tab, planId), 'Discard stays').toEqual({ status: 'busy' });
      expect((await store.inner.get(planId))?.discarded).toBeUndefined();
      held.release();
      // Once the check ends (it publishes the save), the save is free.
      await until(() => seen(s, r.sequenceId) !== undefined, 'the check ends');

      const result = await tab.discardDamagedAttempt(planId);
      expect(result.status).toBe('DISCARDED');
      // The confirm shows the SDK's own words: the answer's detail is the exported DISCARD_WORDS,
      // and the catalog's string is that constant, verbatim.
      expect(result.status === 'DISCARDED' && result.reason.detail).toBe(DISCARD_WORDS);
      expect(en['save.discardWords']).toBe(DISCARD_WORDS);
      expect(await discardHolder(tab, planId), 'already discarded').toEqual({
        status: 'discarded',
        sequenceId: r.sequenceId,
      });
      // A save holding a discarded part is abandon-only: no Continue.
      const resumed = await tab.resume(r.sequenceId, { settleMs: 0 });
      expect(resumed.reason?.code).toBe('DISCARDED');
      const outcome = saveOutcome(resumed);
      expect(outcome.kind).toBe('discarded');
      expect(saveAction(outcome)).toBe('abandon');
      expect(saveLevel(outcome)).toBe('needs');
      expect((await tab.abandon(r.sequenceId)).state).toBe('ABANDONED');
      expect(w.requests).toBe(0);
    });
  });
}

describe('UNRESOLVED (sdk-v2 issue 81): needs review, never Continue, never sent', () => {
  it('an older save with a lost link is listed as needing review, and no call sends it', async () => {
    const inner = memoryJournal();
    const w = wallet();
    const writer = await writerOver(inner, w);
    const r = save({ planId: word(0x81), deadline: 1n } as never, true);
    await inner.putSequence(r);
    const { s } = session(inner);
    await until(() => seen(s, r.sequenceId) !== undefined, 'the save is listed');
    const shown = seen(s, r.sequenceId);
    expect(shown?.outcome).toEqual({ kind: 'unresolved', committed: 0, total: 1 });
    expect(shown?.message).toBe('save.unresolved');
    expect(shown?.action, 'never Continue').toBeUndefined();
    expect(shown?.level).toBe('needs');
    // Pressing anything that would resume answers UNRESOLVED again, asking nothing.
    const resumed = await writer.resume(r.sequenceId, { settleMs: 0 });
    expect(resumed.reason?.code).toBe('UNRESOLVED');
    expect(saveOutcome(resumed).kind).toBe('unresolved');
    // "Check wallet activity" says when to look: the save's first recorded time.
    expect(s.started.get().get(r.sequenceId.toLowerCase())).toBe(1_766_000_000_000);
    // Stop is the person's exit.
    expect((await writer.abandon(r.sequenceId)).state).toBe('ABANDONED');
    expect(w.requests).toBe(0);
  });

  it('an older save with a part still in flight reads as checking until it settles', async () => {
    const inner = memoryJournal();
    const planId = word(0x8100);
    const r = save({ planId } as never, true);
    await inner.putSequence(r);
    // Its attempt is journaled and in flight (intact enough to be looked up): resume answers
    // the plain in-flight progress (PR 83 review).
    await inner.put({ ...damagedAttempt(planId), stage: 'SUBMISSION_POSSIBLE' } as never);
    const w = wallet();
    const writer = await writerOver(inner, w);
    const p = await writer.resume(r.sequenceId, { settleMs: 0 });
    expect(p.state).toBe('IN_FLIGHT');
    expect(p.reason, 'the plain in-flight progress').toBeUndefined();
    expect(saveOutcome(p).kind).toBe('checking');
    expect(w.requests).toBe(0);
  });
});

describe('JOURNAL_NOT_EXCLUSIVE (sdk-v2 issue 82): saving off with its reason, reading still works', () => {
  it('an open save is listed with the reason, never Continue; its resume sends nothing', async () => {
    const inner = memoryJournal();
    const shared = { ...inner, crossContext: false } as Journal;
    const r = save();
    await inner.putSequence(r);
    const { s } = session(shared);
    await until(() => seen(s, r.sequenceId) !== undefined, 'the save is listed');
    const shown = seen(s, r.sequenceId);
    // One decider: the SDK's answer maps to the save guard's own outcome and words.
    expect(shown?.outcome).toEqual({ kind: 'no-cross-context' });
    expect(shown?.message).toBe('save.noCrossContext');
    expect(shown?.action).toBeUndefined();
    const w = wallet();
    const writer = await writerOver(shared, w);
    const resumed = await writer.resume(r.sequenceId, { settleMs: 0 });
    expect(resumed.reason?.code).toBe('JOURNAL_NOT_EXCLUSIVE');
    expect(saveOutcome(resumed)).toEqual({ kind: 'no-cross-context' });
    expect((await inner.getSequence(r.sequenceId))?.history).toHaveLength(1);
    expect(w.requests).toBe(0);
  });
});

describe('JOURNAL_NOT_EXCLUSIVE: "Stop this save" stays, and stops it', () => {
  it('pressing Stop on the row asks the wallet nothing and clears the row', async () => {
    const inner = memoryJournal();
    const shared = { ...inner, crossContext: false } as Journal;
    const r = save();
    await inner.putSequence(r);
    const { s } = session(shared);
    await until(() => seen(s, r.sequenceId) !== undefined, 'the save is listed');
    expect(seen(s, r.sequenceId)?.outcome).toEqual({ kind: 'no-cross-context' });
    const w = wallet();
    const writer = await writerOver(shared, w);
    // The banner's Stop: writer.abandon, then the listing read again.
    expect((await writer.abandon(r.sequenceId)).state).toBe('ABANDONED');
    expect(await s.refresh()).toBe('read');
    expect(seen(s, r.sequenceId), 'the row is gone').toBeUndefined();
    expect(w.requests).toBe(0);
  });
});

/** A damaged holder's refusal (NONCE_IN_FLIGHT, after-review) laid on a save's real progress. */
const heldBy = (p: SequenceProgress, holder: { planId: Hex; sequenceId?: Hex }) => {
  const o = saveOutcome({
    ...p,
    reason: {
      code: 'NONCE_IN_FLIGHT',
      retry: 'after-review',
      detail: 'held',
      nonceHolder: { ...holder, stage: 'SUBMITTED', why: 'unchecked', damaged: true },
    },
  } as never);
  if (o.kind !== 'nonce-held') throw new Error(`nonce-held, not ${o.kind}`);
  expect(saveAction(o), 'Discard first').toBe('discard');
  return o;
};
/** What the row offers: its press (the banner's primary), Stop, and the fee line's place. */
const offered = (o: SaveOutcome, editKept: boolean) => ({
  message: saveMessage(o),
  press: saveAction(o),
  fee: feeLine(o, editKept)?.id,
});

/**
 * After Discard of a damaged nonce holder (client-answers.md, "NONCE_IN_FLIGHT with a damaged
 * holder, and what Continue does after its discard"): two shapes, told apart by the refusal's
 * `nonceHolder.sequenceId`. The refusal itself needs a plan (a chain read), so it is the SDK's
 * NONCE_IN_FLIGHT shape laid on this save's real progress; the journal, the discard, the listing
 * and the resume are the SDK's own.
 */
describe('after Discard of a damaged nonce holder: the row follows whose part it was', () => {
  it("this save's own part (a batch): abandon-only, Stop (and Stop and save again with the edit, the fee line above it), never Continue", async () => {
    const inner = memoryJournal();
    const w = wallet();
    const writer = await writerOver(inner, w);
    // Two parts in flight together (one batch request): A refused for funds, B damaged past
    // recovery, so B holds every nonce, A's resend included.
    const a = word(0xba1);
    const b = word(0xba2);
    const r = {
      ...save(),
      state: 'IN_FLIGHT',
      parts: [
        { actions: [], bodies: [], effects: [], planId: a, ownedPlanId: a },
        { actions: [], bodies: [], effects: [], planId: b, ownedPlanId: b },
      ],
      history: [{ state: 'IN_FLIGHT', at: 1_766_000_000_000 }],
    } as unknown as SequenceRecord;
    await inner.putSequence(r);
    await inner.put({
      ...damagedAttempt(a),
      stage: 'SUBMISSION_POSSIBLE',
      txHash: undefined,
      history: [{ stage: 'SUBMISSION_POSSIBLE', at: 1, refusal: 'INSUFFICIENT_FUNDS' }],
    } as never);
    await inner.put(damagedAttempt(b));
    const { s } = session(inner);
    await until(() => seen(s, r.sequenceId) !== undefined, 'the save is listed');
    const listed = s.state.get();
    const p =
      listed.status === 'READY'
        ? listed.saves.find((x) => x.sequenceId === r.sequenceId)
        : undefined;
    if (!p) throw new Error('listed');
    const held = heldBy(p, { planId: b, sequenceId: r.sequenceId });

    const answer = await discardHolder(writer, b);
    // The SDK names the save that held it, under the lock: this one.
    expect(answer).toEqual({ status: 'discarded', sequenceId: r.sequenceId });
    if (answer.status === 'busy') throw new Error('busy');
    // The view's next outcome: the save's own answer, not a cleared hold.
    const next = afterDiscard(held, { sequenceId: r.sequenceId, progress: p }, answer);
    expect(next).toEqual({ kind: 'discarded', committed: 0, total: 2 });
    // The banner's row, read again from the journal (nothing sent): the SDK's DISCARDED.
    expect(await s.refresh({ settle: false })).toBe('read');
    const row = seen(s, r.sequenceId);
    expect(row?.outcome).toEqual(next);
    expect(offered(row?.outcome as SaveOutcome, false)).toEqual({
      message: 'save.discarded',
      press: 'abandon',
      fee: undefined,
    });
    // With the edit kept in this tab: "Stop and save again" too, the fee line above it.
    expect(offered(row?.outcome as SaveOutcome, true).fee).toBe('save.secondFee');
    // Continue sends nothing, that part included: resume answers DISCARDED, retry never.
    const resumed = await writer.resume(r.sequenceId, { settleMs: 0 });
    expect(resumed.reason?.code).toBe('DISCARDED');
    expect(resumed.reason?.retry).toBe('never');
    expect(saveOutcome(resumed).kind).toBe('discarded');
    expect(w.requests).toBe(0);
  });

  for (const [shape, named] of [
    ['another save', true],
    // No sequenceId: no open owner was found, which is not proof nothing was broadcast earlier;
    // so an explicit retry, with the warning, and the SDK checks again at the send.
    ['no open owner found (no save named)', false],
  ] as const) {
    it(`${shape}: this save's part was held back, not sent, so Send again goes, with the race fee line`, async () => {
      const inner = memoryJournal();
      const w = wallet();
      const writer = await writerOver(inner, w);
      const b = word(named ? 0xb07 : 0xb08);
      // The holder: a part of another open save, or an attempt no open save links.
      const other = save({ planId: b, ownedPlanId: b } as never);
      if (named) await inner.putSequence(other);
      await inner.put(damagedAttempt(b));
      // The asking save: refused before anything was sent (NOT_STARTED).
      const mine = save();
      await inner.putSequence(mine);
      const { s } = session(inner);
      await until(() => seen(s, mine.sequenceId) !== undefined, 'the save is listed');
      const listed = s.state.get();
      const p =
        listed.status === 'READY'
          ? listed.saves.find((x) => x.sequenceId === mine.sequenceId)
          : undefined;
      if (!p) throw new Error('listed');
      const held = heldBy(p, named ? { planId: b, sequenceId: other.sequenceId } : { planId: b });

      const answer = await discardHolder(writer, b);
      expect(answer).toEqual(
        named ? { status: 'discarded', sequenceId: other.sequenceId } : { status: 'discarded' },
      );
      if (answer.status === 'busy') throw new Error('busy');
      const next = afterDiscard(held, { sequenceId: mine.sequenceId, progress: p }, answer);
      expect(next).toEqual({ ...held, cleared: true });
      for (const editKept of [false, true])
        expect(offered(next, editKept)).toEqual({
          message: 'save.nonceDiscarded',
          press: 'send-again',
          // The discarded transaction may still land with the same ledger, principal and EFS
          // nonce: this send then reverts with its fee spent (SDK, 2026-12-19). One line, above
          // Send again.
          fee: 'save.discardRaceFee',
        });
      // Nothing of this save was touched: still not started, nothing sent until the press.
      expect(await s.refresh({ settle: false })).toBe('read');
      expect((await inner.getSequence(mine.sequenceId))?.state).toBe('NOT_STARTED');
      expect((await inner.getSequence(mine.sequenceId))?.history).toHaveLength(1);
      // The holder's own save, where there is one, is now abandon-only.
      if (named) expect(seen(s, other.sequenceId)?.outcome.kind).toBe('discarded');
      expect(w.requests).toBe(0);
    });
  }
});

describe("Discard's answer, not the refusal's guess, decides the row", () => {
  it('REFUSED (the holder is settled, INVALID; or not in this journal): nothing changed, the ordinary hold, none of the discarded words, no wallet asked', async () => {
    const inner = memoryJournal();
    const w = wallet();
    const writer = await writerOver(inner, w);
    // The holder's record is settled (COMMITTED): nothing in flight to discard (INVALID).
    const b = word(0xbef);
    await inner.put({ ...damagedAttempt(b), stage: 'COMMITTED' } as never);
    const mine = save();
    await inner.putSequence(mine);
    const { s } = session(inner);
    await until(() => seen(s, mine.sequenceId) !== undefined, 'the save is listed');
    const listed = s.state.get();
    const p =
      listed.status === 'READY'
        ? listed.saves.find((x) => x.sequenceId === mine.sequenceId)
        : undefined;
    if (!p) throw new Error('listed');
    const held = heldBy(p, { planId: b });
    const result = await writer.discardDamagedAttempt(b);
    expect(result.status).toBe('REFUSED');
    const answer = await discardHolder(writer, b);
    expect(answer).toEqual({ status: 'refused' });
    if (answer.status === 'busy') throw new Error('busy');
    const next = afterDiscard(held, { sequenceId: mine.sequenceId, progress: p }, answer);
    const words = (id: string) => (en as Record<string, string>)[id] ?? '';
    for (const editKept of [false, true]) {
      const row = offered(next, editKept);
      expect([
        'save.nonceDiscarded',
        'save.nonceDiscardedPart',
        'save.discarded',
        'save.nonceDamaged',
      ]).not.toContain(row.message);
      expect(words(row.message)).not.toMatch(/discard/i);
      expect(row.press, 'the ordinary press; the SDK decides at the send').toBe('retry');
      expect(row.fee).toBeUndefined();
    }
    expect((await inner.get(b))?.discarded).toBeUndefined();
    // NOT_IN_JOURNAL (no such attempt here): refused the same way.
    expect(await discardHolder(writer, word(0xbee))).toEqual({ status: 'refused' });
    expect(w.requests).toBe(0);
  });

  it("the result's save wins over the refusal's guess: guessed another save, discarded as this save's own part", async () => {
    const inner = memoryJournal();
    const w = wallet();
    const writer = await writerOver(inner, w);
    const b = word(0xbf0);
    // The part is this save's (the journal says so under the lock); the refusal named another.
    const mine = save({ planId: b, ownedPlanId: b } as never);
    await inner.putSequence(mine);
    await inner.put(damagedAttempt(b));
    const { s } = session(inner);
    await until(() => seen(s, mine.sequenceId) !== undefined, 'the save is listed');
    const listed = s.state.get();
    const p =
      listed.status === 'READY'
        ? listed.saves.find((x) => x.sequenceId === mine.sequenceId)
        : undefined;
    if (!p) throw new Error('listed');
    const guess = word(0x07e1);
    const held = heldBy(p, { planId: b, sequenceId: guess });
    const answer = await discardHolder(writer, b);
    expect(answer).toEqual({ status: 'discarded', sequenceId: mine.sequenceId });
    if (answer.status === 'busy') throw new Error('busy');
    expect(afterDiscard(held, { sequenceId: mine.sequenceId, progress: p }, answer).kind).toBe(
      'discarded',
    );
    // And the other way: guessed this save, the result names none (no open owner found under
    // the lock, which is not proof nothing was broadcast earlier: a retry with the warning).
    const c = word(0xbf1);
    await inner.put(damagedAttempt(c));
    const guessedOwn = heldBy(p, { planId: c, sequenceId: mine.sequenceId });
    const other = await discardHolder(writer, c);
    expect(other).toEqual({ status: 'discarded' });
    if (other.status === 'busy') throw new Error('busy');
    expect(afterDiscard(guessedOwn, { sequenceId: mine.sequenceId, progress: p }, other)).toEqual({
      ...guessedOwn,
      cleared: true,
    });
    expect(w.requests).toBe(0);
  });
});

/** The save's listed progress, as the banner reads it. */
function listedProgress(saves: ReturnType<typeof session>['s'], id: Hex): SequenceProgress {
  const listed = saves.state.get();
  const p =
    listed.status === 'READY'
      ? listed.saves.find((x) => x.sequenceId.toLowerCase() === id.toLowerCase())
      : undefined;
  if (!p) throw new Error(`${id} is not listed`);
  return p;
}

/**
 * Codex's review of PR 187 (finding 1): the row the banner draws (rowOutcome over the listed
 * progress and this tab's Discard answers), before and AFTER the listing is read again. The press's
 * refusal is tracked as the banner tracks it; the listing that replaces it doesn't rebuild
 * NONCE_IN_FLIGHT, and the fee warning must not go with it.
 */
describe("after Discard of another's holder, the row keeps its fee warning through a refresh", () => {
  for (const [shape, named] of [
    ['another save', true],
    // No sequenceId: no open owner was found, which is not proof nothing was broadcast earlier;
    // so an explicit retry, with the warning, and the SDK checks again at the send.
    ['no save named', false],
  ] as const) {
    it(`${shape}: tracked as held, discarded, refreshed: Send again, save.nonceDiscarded, save.discardRaceFee above it`, async () => {
      const inner = memoryJournal();
      const w = wallet();
      const writer = await writerOver(inner, w);
      const b = word(named ? 0xc07 : 0xc08);
      const other = save({ planId: b, ownedPlanId: b } as never);
      if (named) await inner.putSequence(other);
      await inner.put(damagedAttempt(b));
      const mine = save();
      await inner.putSequence(mine);
      const { s } = session(inner);
      await until(() => seen(s, mine.sequenceId) !== undefined, 'the save is listed');
      // The press's answer, tracked as the banner tracks it: refused, a damaged holder.
      const refused = {
        ...listedProgress(s, mine.sequenceId),
        reason: {
          code: 'NONCE_IN_FLIGHT',
          retry: 'after-review',
          detail: 'held',
          nonceHolder: {
            planId: b,
            ...(named ? { sequenceId: other.sequenceId } : {}),
            stage: 'SUBMITTED',
            why: 'unchecked',
            damaged: true,
          },
        },
      } as unknown as SequenceProgress;
      s.track(refused);
      let marks: DiscardMarks = new Map();
      const row = () => rowOutcome(listedProgress(s, mine.sequenceId), s.later.get(), marks);
      const held = row();
      if (held.kind !== 'nonce-held') throw new Error(held.kind);
      expect(offered(held, false).press, 'Discard first').toBe('discard');

      const answer = await discardHolder(writer, b);
      if (answer.status === 'busy') throw new Error('busy');
      marks = markDiscard(marks, refused, held, answer);
      const warned = {
        message: 'save.nonceDiscarded',
        press: 'send-again',
        fee: 'save.discardRaceFee',
      };
      expect(offered(row(), false), 'before the refresh').toEqual(warned);
      expect(await s.refresh({ settle: false })).toBe('read');
      for (const editKept of [false, true])
        expect(offered(row(), editKept), `after the refresh (edit kept: ${editKept})`).toEqual(
          warned,
        );
      expect(w.requests).toBe(0);
    });
  }

  it('a newer answer supersedes it: another answer, a part further on, or the save stopped (no warning, no Send again)', async () => {
    const inner = memoryJournal();
    const w = wallet();
    const writer = await writerOver(inner, w);
    const b = word(0xc09);
    await inner.put(damagedAttempt(b));
    const mine = save();
    await inner.putSequence(mine);
    const { s } = session(inner);
    await until(() => seen(s, mine.sequenceId) !== undefined, 'the save is listed');
    const refused = {
      ...listedProgress(s, mine.sequenceId),
      reason: {
        code: 'NONCE_IN_FLIGHT',
        retry: 'after-review',
        nonceHolder: { planId: b, stage: 'SUBMITTED', why: 'unchecked', damaged: true },
      },
    } as unknown as SequenceProgress;
    s.track(refused);
    const held = rowOutcome(listedProgress(s, mine.sequenceId), undefined, new Map());
    if (held.kind !== 'nonce-held') throw new Error(held.kind);
    const answer = await discardHolder(writer, b);
    if (answer.status === 'busy') throw new Error('busy');
    const marks = markDiscard(new Map(), refused, held, answer);
    expect(await s.refresh({ settle: false })).toBe('read');
    const listed = listedProgress(s, mine.sequenceId);
    expect(listed.reason, 'the journal-only listing has no refusal').toBeUndefined();
    expect(
      offered(rowOutcome(listed, undefined, marks), false).fee,
      'held while nothing newer',
    ).toBe('save.discardRaceFee');
    // A newer answer in the same state (another press refused for funds) wins.
    const newer = {
      ...listed,
      reason: { code: 'INSUFFICIENT_FUNDS', retry: 'after-funding' },
    } as unknown as SequenceProgress;
    expect(rowOutcome(newer, undefined, marks)).toEqual(saveOutcome(newer));
    // A listing further on (a part committed since) wins.
    const further = { ...listed, committed: listed.committed + 1 } as SequenceProgress;
    expect(rowOutcome(further, undefined, marks)).toEqual(saveOutcome(further));
    // Stopped: ABANDONED is terminal; the mark never brings the row back as Send again.
    const stopped = await writer.abandon(mine.sequenceId);
    expect(stopped.state).toBe('ABANDONED');
    expect(rowOutcome(stopped, undefined, marks).kind).toBe('abandoned');
    expect(feeLine(rowOutcome(stopped, undefined, marks), false)).toBeUndefined();
    expect(w.requests).toBe(0);
  });

  it('a Discard answered BUSY: the row still offers Discard, before and after a refresh', async () => {
    const inner = memoryJournal();
    const a = gate(inner);
    const w = wallet();
    const writer = await writerOver(inner, w);
    const b = word(0xc0a);
    // The holder is a part of another open save, which this tab's check is writing (held).
    const other = save({ planId: b, ownedPlanId: b } as never);
    await inner.putSequence(other);
    await inner.put(damagedAttempt(b));
    const mine = save();
    await inner.putSequence(mine);
    const hold = a.hold((x) => x.sequenceId === other.sequenceId);
    const { s } = session(a.journal);
    await hold.reached;
    const refused = {
      ...mine,
      kind: 'efs.sequence',
      committed: 0,
      total: 1,
      final: false,
      reason: {
        code: 'NONCE_IN_FLIGHT',
        retry: 'after-review',
        nonceHolder: {
          planId: b,
          sequenceId: other.sequenceId,
          stage: 'SUBMITTED',
          why: 'unchecked',
          damaged: true,
        },
      },
    } as unknown as SequenceProgress;
    s.track(refused);
    const before = rowOutcome(listedProgress(s, mine.sequenceId), undefined, new Map());
    expect(saveAction(before)).toBe('discard');
    // Another call owns the holder's save: BUSY, and nothing changed.
    const busy = await discardHolder(writer, b);
    expect(busy).toEqual({ status: 'busy' });
    if (before.kind !== 'nonce-held') throw new Error(before.kind);
    const marks = markDiscard(new Map(), refused, before, busy);
    hold.release();
    expect(await s.refresh({ settle: false })).toBe('read');
    const after = rowOutcome(listedProgress(s, mine.sequenceId), undefined, marks);
    expect(saveAction(after), 'Discard still offered after the refresh').toBe('discard');
    expect(saveMessage(after)).toBe('save.nonceDamaged');
    expect((await inner.get(b))?.discarded).toBeUndefined();
    expect(w.requests).toBe(0);
  });
});

/** What a banner row offers, with the banner's fee line (rowFee): its words, its press, its line. */
const rowOffer = (p: SequenceProgress, o: SaveOutcome, editKept: boolean) => ({
  message: saveMessage(o),
  press: saveAction(o),
  fee: rowFee(p, o, editKept)?.id,
});

/** The refusal a press on `mine` met: held by the damaged attempt `b` (another save's, or none). */
const heldRefusal = (p: SequenceProgress, b: Hex, holderSave?: Hex) =>
  ({
    ...p,
    reason: {
      code: 'NONCE_IN_FLIGHT',
      retry: 'after-review',
      detail: 'held',
      nonceHolder: {
        planId: b,
        ...(holderSave ? { sequenceId: holderSave } : {}),
        stage: 'SUBMITTED',
        why: 'unchecked',
        damaged: true,
      },
    },
  }) as unknown as SequenceProgress;

/**
 * A recovered retry (Codex, PR 187 round 2): a row whose offer comes from the journal's listing,
 * with no press answer of this tab behind it, says the conditional line above its paying press.
 * The Discard mark lives in the tab that pressed it; a reload, or another tab, has only the
 * journal, which keeps no tie from a discarded attempt to the save it held back.
 */
describe('a recovered retry says the conditional fee line; the tab that discarded says the precise one', () => {
  for (const [shape, named] of [
    ['another save', true],
    // No sequenceId: no open owner was found, which is not proof nothing was broadcast earlier.
    ['no save named', false],
  ] as const) {
    it(`${shape}: after a reload, and in a second tab that never saw the confirm: Send again with save.recoveredFee; never both lines`, async () => {
      const inner = memoryJournal();
      const w = wallet();
      const writer = await writerOver({ ...inner } as Journal, w);
      const b = word(named ? 0xd07 : 0xd08);
      const other = save({ planId: b, ownedPlanId: b } as never);
      if (named) await inner.putSequence(other);
      await inner.put(damagedAttempt(b));
      const mine = save();
      await inner.putSequence(mine);
      // Two tabs open on the same store.
      const { s } = session({ ...inner } as Journal);
      const second = session({ ...inner } as Journal);
      await until(() => seen(s, mine.sequenceId) !== undefined, 'tab 1 lists the save');
      await until(() => seen(second.s, mine.sequenceId) !== undefined, 'tab 2 lists the save');
      // Tab 1 pressed Send again, met the hold, confirmed Discard.
      const refused = heldRefusal(
        listedProgress(s, mine.sequenceId),
        b,
        named ? other.sequenceId : undefined,
      );
      s.track(refused);
      const held = rowOutcome(listedProgress(s, mine.sequenceId), undefined, new Map());
      if (held.kind !== 'nonce-held') throw new Error(held.kind);
      const answer = await discardHolder(writer, b);
      if (answer.status === 'busy') throw new Error('busy');
      const marks = markDiscard(new Map(), refused, held, answer);
      expect(await s.refresh({ settle: false })).toBe('read');
      const p1 = listedProgress(s, mine.sequenceId);
      // Tab 1: the precise line only.
      expect(rowOffer(p1, rowOutcome(p1, s.later.get(), marks), false), 'tab 1').toEqual({
        message: 'save.nonceDiscarded',
        press: 'send-again',
        fee: 'save.discardRaceFee',
      });
      const recovered = {
        message: 'save.notThrough',
        press: 'send-again',
        fee: 'save.recoveredFee',
      };
      // Tab 2, which never saw the confirm: the journal's listing, no marks.
      expect(await second.s.refresh({ settle: false })).toBe('read');
      const p2 = listedProgress(second.s, mine.sequenceId);
      expect(p2.reason, 'the listing names no reason').toBeUndefined();
      expect(rowOffer(p2, rowOutcome(p2, second.s.later.get(), new Map()), false), 'tab 2').toEqual(
        recovered,
      );
      // A reload: a fresh session over a new handle of the same store.
      const reloaded = session({ ...inner } as Journal);
      await until(() => seen(reloaded.s, mine.sequenceId) !== undefined, 'the reload lists it');
      const p3 = listedProgress(reloaded.s, mine.sequenceId);
      expect(
        rowOffer(p3, rowOutcome(p3, reloaded.s.later.get(), new Map()), true),
        'after a reload',
      ).toEqual(recovered);
      expect(w.requests).toBe(0);
    });
  }

  it('Continue on a partial save read from the journal: save.recoveredFee above Continue', async () => {
    const inner = memoryJournal();
    const a = word(0xd11);
    const r = {
      ...save(),
      state: 'PARTIAL',
      parts: [
        {
          actions: [],
          bodies: [],
          effects: [],
          planId: a,
          ownedPlanId: a,
          committed: true,
          final: true,
        },
        { actions: [], bodies: [], effects: [] },
      ],
      history: [{ state: 'PARTIAL', at: 1_766_000_000_000 }],
    } as unknown as SequenceRecord;
    await inner.putSequence(r);
    const { s } = session({ ...inner } as Journal);
    await until(() => seen(s, r.sequenceId) !== undefined, 'the save is listed');
    const p = listedProgress(s, r.sequenceId);
    expect([p.state, p.committed, p.total, p.reason]).toEqual(['PARTIAL', 1, 2, undefined]);
    expect(rowOffer(p, rowOutcome(p, s.later.get(), new Map()), false)).toEqual({
      message: 'save.partial',
      press: 'continue',
      fee: 'save.recoveredFee',
    });
  });

  it('a row this tab answered itself (You declined part 2, with Continue) shows no recovered line', async () => {
    const inner = memoryJournal();
    const a = word(0xd12);
    const r = {
      ...save(),
      state: 'PARTIAL',
      parts: [
        {
          actions: [],
          bodies: [],
          effects: [],
          planId: a,
          ownedPlanId: a,
          committed: true,
          final: true,
        },
        { actions: [], bodies: [], effects: [] },
      ],
      history: [{ state: 'PARTIAL', at: 1_766_000_000_000 }],
    } as unknown as SequenceRecord;
    await inner.putSequence(r);
    const { s } = session({ ...inner } as Journal);
    await until(() => seen(s, r.sequenceId) !== undefined, 'the save is listed');
    // This tab's own press answer: part 2 declined in the wallet.
    s.track({
      ...listedProgress(s, r.sequenceId),
      reason: { code: 'USER_REJECTED', retry: 'same' },
    } as unknown as SequenceProgress);
    const p = listedProgress(s, r.sequenceId);
    const o = rowOutcome(p, s.later.get(), new Map());
    expect(o.kind).toBe('declined');
    expect(saveAction(o)).toBe('continue');
    expect(rowFee(p, o, false), 'no recovered line on its own answer').toBeUndefined();
  });

  it('a retry answered BUSY keeps the Discard mark and its precise line; an answer that moved the save drops it', async () => {
    const inner = memoryJournal();
    const g = gate({ ...inner } as Journal);
    const w = wallet();
    const writer = await writerOver({ ...inner } as Journal, w);
    const b = word(0xd13);
    await inner.put(damagedAttempt(b));
    const mine = save();
    await inner.putSequence(mine);
    const { s } = session({ ...inner } as Journal);
    await until(() => seen(s, mine.sequenceId) !== undefined, 'the save is listed');
    const refused = heldRefusal(listedProgress(s, mine.sequenceId), b);
    s.track(refused);
    const held = rowOutcome(listedProgress(s, mine.sequenceId), undefined, new Map());
    if (held.kind !== 'nonce-held') throw new Error(held.kind);
    const answer = await discardHolder(writer, b);
    if (answer.status === 'busy') throw new Error('busy');
    const marks = markDiscard(new Map(), refused, held, answer);
    expect(await s.refresh({ settle: false })).toBe('read');

    // Send again, while another call owns the save (another tab's Stop, its write held): BUSY.
    const other = await writerOver(g.journal, wallet());
    const hold = g.hold((x) => x.sequenceId === mine.sequenceId);
    const stopping = other.abandon(mine.sequenceId);
    await hold.reached;
    const busy = await writer.resume(mine.sequenceId, { settleMs: 0 });
    expect(busy.reason?.code).toBe('BUSY');
    const kept = afterPress(marks, mine.sequenceId, busy);
    const p = listedProgress(s, mine.sequenceId);
    expect(rowOffer(p, rowOutcome(p, s.later.get(), kept), false), 'after BUSY').toEqual({
      message: 'save.nonceDiscarded',
      press: 'send-again',
      fee: 'save.discardRaceFee',
    });
    // An answer that moved the save (here, the other tab's Stop landing): the mark goes.
    hold.release();
    const stopped = await stopping;
    expect(stopped.state).toBe('ABANDONED');
    expect(afterPress(kept, mine.sequenceId, stopped).has(mine.sequenceId.toLowerCase())).toBe(
      false,
    );
    expect(w.requests).toBe(0);
  });
});

describe('after a BUSY answer, the next check waits for the normal timer', () => {
  it('advance: a press answered BUSY wakes no check at once; a press a check left alone does', async () => {
    const inner = memoryJournal();
    const r = save({ planId: word(0x86), deadline: 1n } as never, true);
    await inner.putSequence(r);
    const { s, count } = session(inner);
    await until(() => seen(s, r.sequenceId) !== undefined, 'the save is listed');
    await sleep(20);

    // A press a check left alone (not BUSY): checked again at once, when it ends.
    let checks = count.checks;
    await s.advance(r.sequenceId, async () => {
      await s.refresh();
      return { state: 'IN_FLIGHT' };
    });
    checks = count.checks;
    await sleep(30);
    expect(count.checks, 'the wake-up check ran').toBe(checks + 1);

    // A press answered BUSY, with a check left alone meanwhile: nothing at once (the timer, 10
    // minutes here, checks it).
    await s.advance(r.sequenceId, async () => {
      await s.refresh();
      return { state: 'IN_FLIGHT', reason: { code: 'BUSY' } };
    });
    checks = count.checks;
    await sleep(50);
    expect(count.checks, 'no check at once after BUSY').toBe(checks);
  });

  it('a Discard answered BUSY (its own answer shape) wakes no check at once, though a check left the save alone meanwhile', async () => {
    const inner = memoryJournal();
    const planId = word(0x187);
    const r = save({ planId, ownedPlanId: planId } as never);
    await inner.putSequence(r);
    await inner.put(damagedAttempt(planId));
    // Another tab's check owns the save (its write held): this tab's Discard is answered BUSY.
    const other = gate({ ...inner } as Journal);
    const held = other.hold((x) => x.sequenceId === r.sequenceId);
    const elsewhere = session(other.journal);
    await held.reached;
    const tab = await writerOver({ ...inner } as Journal, wallet());
    const { s, count } = session({ ...inner } as Journal);
    await until(() => seen(s, r.sequenceId) !== undefined, 'the save is listed');
    await sleep(20);

    // As the banner, the editor and the folder review press it: through the record, then
    // checkLater on BUSY. A check meanwhile leaves the claimed save alone.
    const answer = await s.advance(r.sequenceId, async () => {
      await s.refresh();
      return discardHolder(tab, planId);
    });
    expect(answer).toEqual({ status: 'busy' });
    s.checkLater(r.sequenceId);
    const checks = count.checks;
    await sleep(50);
    expect(count.checks, 'no check at once after a Discard answered BUSY').toBe(checks);
    held.release();
    await tick();
    expect(elsewhere.count.checks).toBeGreaterThan(0);
  });

  it('with no timer armed, a BUSY press arms the normal one: one check after the interval, none before', async () => {
    const inner = memoryJournal();
    // Not started: nothing settles by itself, so no timer is armed after a check.
    const r = save();
    await inner.putSequence(r);
    const { s, count } = session(inner, { settleEveryMs: 300 });
    await until(() => seen(s, r.sequenceId) !== undefined, 'the save is listed');
    await sleep(350);
    const idle = count.checks;
    await sleep(350);
    expect(count.checks, 'no timer while nothing settles').toBe(idle);

    await s.advance(r.sequenceId, async () => ({
      state: 'NOT_STARTED',
      reason: { code: 'BUSY' },
    }));
    const at = count.checks;
    await sleep(150);
    expect(count.checks, 'none before the interval').toBe(at);
    await sleep(300);
    expect(count.checks, 'one on the normal timer').toBe(at + 1);
    await tick();
  });
});
