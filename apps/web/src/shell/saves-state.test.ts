import type { Efs } from '@efs/sdk';
import type { SequenceProgress } from '@efs/sdk/actions';
import { describe, expect, it, vi } from 'vitest';
import { createScope } from '../platform/scope.ts';
import { state } from '../state/signals.ts';
import type { ReaderState } from './reader-state.ts';
import { createSavesSession, isBusy, needsAttention } from './saves-state.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const efs = {} as Efs;
const verified: ReaderState = {
  status: 'PINNED',
  efs,
  pin: { kind: 'efs.pin', status: 'VERIFIED' } as never,
};

const progress = (over: Partial<SequenceProgress>): SequenceProgress =>
  ({
    kind: 'efs.sequence',
    sequenceId: `0x${'01'.repeat(32)}`,
    account: `0x${'ab'.repeat(20)}`,
    state: 'PARTIAL',
    final: false,
    total: 5,
    committed: 2,
    ...over,
  }) as SequenceProgress;

function setup(
  open: unknown[],
  listed: SequenceProgress[],
  settle = (p: SequenceProgress) => p,
  confirmEveryMs = 60_000,
) {
  const reader = state<ReaderState>({ status: 'OFF' });
  const journal = {
    openSequences: vi.fn(async () => open),
    close: vi.fn(),
    get: vi.fn(async () => undefined),
  };
  const view = {
    pendingSequences: vi.fn(async () => listed),
    reconcileSequence: vi.fn(async (id: string) =>
      settle(listed.find((p) => p.sequenceId === id) as SequenceProgress),
    ),
  };
  const loadActions = vi.fn(async () => ({ openJournal: () => view }) as never);
  const session = createSavesSession(reader, createScope(), {
    loadJournal: async () => ({ indexedDbJournal: () => journal }) as never,
    loadActions,
    confirmEveryMs,
  });
  return { reader, session, journal, view, loadActions };
}

describe('createSavesSession', () => {
  it('a browser that never saved loads no write code and stays idle', async () => {
    const { reader, session, loadActions } = setup([], []);
    reader.set(verified);
    await tick();
    await tick();
    expect(session.state.get()).toEqual({ status: 'IDLE' });
    expect(loadActions).not.toHaveBeenCalled();
  });

  it("reads what each open save sends from its journal record, by its parts' content", async () => {
    const A = `0x${'0a'.repeat(32)}`;
    const B = `0x${'0b'.repeat(32)}`;
    const C = `0x${'0c'.repeat(32)}`;
    const part = (body: string) => ({ actions: [{ body }], bodies: [`0x${body}`] });
    // A and B share their first part; C repeats A exactly. A record with no parts isn't known.
    const records = [
      { sequenceId: A, parts: [part('11'), part('22')] },
      { sequenceId: B, parts: [part('11'), part('33')] },
      { sequenceId: C.toUpperCase().replace('0X', '0x'), parts: [part('11'), part('22')] },
      { sequenceId: `0x${'0d'.repeat(32)}` },
    ];
    const { reader, session, loadActions } = setup(records, [progress({})]);
    const hash = (actions: readonly { body: string }[]) => actions.map((a) => a.body).join('+');
    loadActions.mockImplementation(
      async () =>
        ({
          openJournal: () => ({ pendingSequences: async () => [progress({})] }),
          actionsHash: hash,
        }) as never,
    );
    reader.set(verified);
    await vi.waitFor(() => expect(session.contents.get().size).toBe(3));
    const contents = session.contents.get();
    expect(contents.get(A)).toBe(contents.get(C));
    expect(contents.get(A)).not.toBe(contents.get(B));
    // A save about to be sent, in the same terms.
    expect(await session.contentOf([part('11'), part('22')] as never)).toBe(contents.get(A));
  });

  it('says when the journal has been read, and again per deployment', async () => {
    const { reader, session } = setup([{}], [progress({})]);
    expect(session.checked.get()).toBe(false);
    reader.set(verified);
    await vi.waitFor(() => expect(session.checked.get()).toBe(true));
    expect(session.state.get().status).toBe('READY');
    // Another deployment: not read yet, until its own check finishes.
    reader.set({ ...verified, efs: {} as Efs });
    await tick();
    await vi.waitFor(() => expect(session.checked.get()).toBe(true));
    // A browser that never saved: read, and nothing in it.
    const never = setup([], []);
    never.reader.set(verified);
    await vi.waitFor(() => expect(never.session.checked.get()).toBe(true));
    expect(never.session.state.get()).toEqual({ status: 'IDLE' });
  });

  it('waits for a verified session before reading anything', async () => {
    const { session, journal } = setup([{}], []);
    await tick();
    expect(journal.openSequences).not.toHaveBeenCalled();
    expect(session.state.get()).toEqual({ status: 'IDLE' });
  });

  it('settles in-flight and confirming saves silently and lists what needs the person', async () => {
    const partial = progress({ sequenceId: `0x${'01'.repeat(32)}`, state: 'PARTIAL' });
    const inFlight = progress({ sequenceId: `0x${'02'.repeat(32)}`, state: 'IN_FLIGHT' });
    const confirming = progress({
      sequenceId: `0x${'03'.repeat(32)}`,
      state: 'COMPLETE',
      committed: 5,
    });
    const { reader, session, view } = setup([{}], [partial, inFlight, confirming], (p) =>
      p.state === 'IN_FLIGHT' ? { ...p, state: 'PARTIAL', committed: 3 } : p,
    );
    reader.set(verified);
    await vi.waitFor(() => expect(session.state.get().status).toBe('READY'));
    expect(view.reconcileSequence).toHaveBeenCalledTimes(2);
    const saves = (session.state.get() as unknown as { saves: SequenceProgress[] }).saves;
    expect(saves.map((p) => [p.state, p.committed])).toEqual([
      ['PARTIAL', 2],
      ['PARTIAL', 3],
      ['COMPLETE', 5],
    ]);
  });

  it('keeps re-checking a confirming save until it is final, then shows "Saved" until dismissed', async () => {
    const confirming = progress({ state: 'COMPLETE', committed: 5 });
    let rounds = 0;
    const { reader, session } = setup(
      [{}],
      [confirming],
      (p) => {
        rounds++;
        return rounds >= 2 ? { ...p, final: true } : p;
      },
      100,
    );
    reader.set(verified);
    await vi.waitFor(() => expect(session.state.get().status).toBe('READY'), { interval: 5 });
    await vi.waitFor(
      () =>
        expect(session.state.get()).toEqual({
          status: 'READY',
          saves: [{ ...confirming, final: true }],
        }),
      { timeout: 500 },
    );
    expect(rounds).toBeGreaterThanOrEqual(2);
    session.dismiss(confirming.sequenceId);
    expect(session.state.get()).toEqual({ status: 'IDLE' });
  });

  it('a save first seen already final (settled elsewhere) is not announced', async () => {
    const elsewhere = progress({ state: 'COMPLETE', committed: 5 });
    const { reader, session, view } = setup([{}], [elsewhere], (p) => ({ ...p, final: true }));
    reader.set(verified);
    await vi.waitFor(() => expect(view.reconcileSequence).toHaveBeenCalled());
    await tick();
    expect(session.state.get()).toEqual({ status: 'IDLE' });
  });

  it("track shows the writer's progress at once and settles it from there", async () => {
    const sent = progress({ state: 'COMPLETE', committed: 1, total: 1 });
    // The journal lists it from now on; the next check finds it final.
    const { reader, session, view } = setup([{}], [sent], (p) => ({ ...p, final: true }), 50);
    reader.set(verified);
    await vi.waitFor(() => expect(view.pendingSequences).toHaveBeenCalledTimes(1));
    await tick();
    session.track(sent);
    expect(session.state.get()).toEqual({ status: 'READY', saves: [sent] });
    await vi.waitFor(() =>
      expect(session.state.get()).toEqual({ status: 'READY', saves: [{ ...sent, final: true }] }),
    );
  });

  it("one save that can't be read right now keeps its last state and hides nothing", async () => {
    const a = progress({ sequenceId: `0x${'0a'.repeat(32)}`, state: 'IN_FLIGHT' });
    const b = progress({ sequenceId: `0x${'0b'.repeat(32)}`, state: 'PARTIAL' });
    const { reader, session } = setup([{}], [a, b], () => {
      throw new Error('rpc down');
    });
    reader.set(verified);
    await vi.waitFor(() => expect(session.state.get()).toEqual({ status: 'READY', saves: [a, b] }));
  });

  it('a superseded session aborts its reconcile calls and never shows their results', async () => {
    const inFlight = progress({ state: 'IN_FLIGHT' });
    const reader = state<ReaderState>({ status: 'OFF' });
    let seenSignal: AbortSignal | undefined;
    const view = {
      pendingSequences: vi.fn(async () => [inFlight]),
      reconcileSequence: vi.fn(
        (_id: string, o?: { signal?: AbortSignal }) =>
          new Promise<SequenceProgress>((_resolve, reject) => {
            seenSignal = o?.signal;
            o?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ),
    };
    const session = createSavesSession(reader, createScope(), {
      loadJournal: async () =>
        ({
          indexedDbJournal: () => ({ openSequences: async () => [{}], close: () => {} }),
        }) as never,
      loadActions: async () => ({ openJournal: () => view }) as never,
    });
    reader.set(verified);
    await vi.waitFor(() => expect(view.reconcileSequence).toHaveBeenCalled());
    expect(seenSignal?.aborted).toBe(false);
    reader.set({ status: 'OFF' });
    await vi.waitFor(() => expect(seenSignal?.aborted).toBe(true));
    await tick();
    expect(session.state.get()).toEqual({ status: 'IDLE' });
  });

  it('a failed load is reported', async () => {
    const reader = state<ReaderState>(verified);
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const session = createSavesSession(reader, createScope(), {
      loadJournal: () =>
        Promise.reject(new TypeError('Failed to fetch dynamically imported module')),
    });
    await vi.waitFor(() => expect(session.state.get()).toEqual({ status: 'LOAD_FAILED' }));
    error.mockRestore();
  });

  it('a browser that refuses IndexedDB shows no banner (reads never need the journal)', async () => {
    const reader = state<ReaderState>(verified);
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const fault = Object.assign(new Error('blocked'), {
      name: 'EfsFault',
      code: 'JOURNAL_UNAVAILABLE',
    });
    const session = createSavesSession(reader, createScope(), {
      loadJournal: async () =>
        ({
          indexedDbJournal: () => ({
            openSequences: async () => {
              throw fault;
            },
            close: () => {},
          }),
        }) as never,
    });
    await vi.waitFor(() => expect(info).toHaveBeenCalled());
    expect(session.state.get()).toEqual({ status: 'IDLE' });
    info.mockRestore();
  });

  it('a save handed over while a check is reading is kept, not replaced by the older listing', async () => {
    const reader = state<ReaderState>({ status: 'OFF' });
    let release: (list: SequenceProgress[]) => void = () => {};
    const view = {
      pendingSequences: vi.fn(
        () => new Promise<SequenceProgress[]>((resolve) => (release = resolve)),
      ),
      reconcileSequence: vi.fn(async (id: string) => progress({ sequenceId: id as never })),
    };
    const session = createSavesSession(reader, createScope(), {
      loadJournal: async () =>
        ({
          indexedDbJournal: () => ({ openSequences: async () => [{}], close: () => {} }),
        }) as never,
      loadActions: async () => ({ openJournal: () => view }) as never,
      confirmEveryMs: 60_000,
    });
    reader.set(verified);
    await vi.waitFor(() => expect(view.pendingSequences).toHaveBeenCalled());
    // The editor hands a save over while the listing (taken before it) is still being read.
    const handed = progress({
      sequenceId: `0x${'0c'.repeat(32)}`,
      state: 'COMPLETE',
      committed: 1,
      total: 1,
    });
    session.track(handed);
    release([]);
    await tick();
    await tick();
    expect(session.state.get()).toEqual({ status: 'READY', saves: [handed] });
  });

  it('keeps the draft a save was made from, in memory, for "Review changes"', async () => {
    const { reader, session } = setup([], []);
    reader.set(verified);
    await tick();
    await tick();
    const p = progress({ state: 'PARTIAL' });
    const draft = { route: '#/r/testnet/x', link: 'x', text: 'my edit' };
    session.track(p, draft);
    expect(session.draftOf(p.sequenceId)).toEqual(draft);
    expect(session.takeReopen('x')).toBeUndefined();
    session.reopen(draft);
    expect(session.takeReopen('other')).toBeUndefined();
    expect(session.takeReopen('x')).toEqual(draft);
    expect(session.reopening.get()).toBeUndefined();
  });

  it('refresh() resolves only once the check it started has finished reading', async () => {
    const reader = state<ReaderState>({ status: 'OFF' });
    let release: (list: SequenceProgress[]) => void = () => {};
    let calls = 0;
    const view = {
      pendingSequences: vi.fn(() => {
        calls++;
        return calls === 1
          ? Promise.resolve([])
          : new Promise<SequenceProgress[]>((resolve) => (release = resolve));
      }),
      reconcileSequence: vi.fn(),
    };
    const session = createSavesSession(reader, createScope(), {
      loadJournal: async () =>
        ({
          indexedDbJournal: () => ({
            openSequences: async () => [{}],
            close: () => {},
            get: async () => undefined,
          }),
        }) as never,
      loadActions: async () => ({ openJournal: () => view }) as never,
    });
    reader.set(verified);
    await vi.waitFor(() => expect(view.pendingSequences).toHaveBeenCalledTimes(1));
    let done = false;
    void session.refresh().then(() => {
      done = true;
    });
    await vi.waitFor(() => expect(view.pendingSequences).toHaveBeenCalledTimes(2));
    await tick();
    expect(done).toBe(false);
    release([]);
    await vi.waitFor(() => expect(done).toBe(true));
  });

  it('a journal lost on a later check keeps the saves already shown, and keeps checking', async () => {
    const reader = state<ReaderState>({ status: 'OFF' });
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    const fault = Object.assign(new Error('dropped'), {
      name: 'EfsFault',
      code: 'JOURNAL_UNAVAILABLE',
    });
    let lost = false;
    const inFlight = progress({ state: 'IN_FLIGHT', committed: 0, total: 1 });
    const view = {
      pendingSequences: vi.fn(async () => [inFlight]),
      reconcileSequence: vi.fn(async () => inFlight),
    };
    const session = createSavesSession(reader, createScope(), {
      loadJournal: async () =>
        ({
          indexedDbJournal: () => ({
            openSequences: async () => {
              if (lost) throw fault;
              return [{}];
            },
            close: () => {},
            get: async () => undefined,
          }),
        }) as never,
      loadActions: async () => ({ openJournal: () => view }) as never,
      settleEveryMs: 20,
    });
    reader.set(verified);
    await vi.waitFor(() =>
      expect(session.state.get()).toEqual({ status: 'READY', saves: [inFlight] }),
    );
    lost = true;
    await session.refresh();
    expect(session.state.get()).toEqual({ status: 'READY', saves: [inFlight] });
    // Still scheduled: once the journal is back, the save is settled from there.
    lost = false;
    const calls = view.pendingSequences.mock.calls.length;
    await vi.waitFor(() => expect(view.pendingSequences.mock.calls.length).toBeGreaterThan(calls));
    info.mockRestore();
  });

  it('a refresh that hangs (a lost IndexedDB connection) times out; it never reads as done', async () => {
    const reader = state<ReaderState>({ status: 'OFF' });
    let hang = false;
    const session = createSavesSession(reader, createScope(), {
      loadJournal: async () =>
        ({
          indexedDbJournal: () => ({
            openSequences: () => (hang ? new Promise(() => {}) : Promise.resolve([])),
            close: () => {},
            get: async () => undefined,
          }),
        }) as never,
    });
    reader.set(verified);
    await tick();
    await tick();
    hang = true;
    expect(await session.refresh({ timeoutMs: 20 })).toBe('timeout');
  });

  it('an unconfirmed send stays marked until a successful check finds its save', async () => {
    const reader = state<ReaderState>({ status: 'OFF' });
    const id = `0x${'1a'.repeat(32)}` as const;
    let failing = true;
    let listed: SequenceProgress[] = [];
    const view = {
      pendingSequences: vi.fn(async () => listed),
      reconcileSequence: vi.fn(async (sid: string) =>
        progress({ sequenceId: sid as never, state: 'IN_FLIGHT' }),
      ),
    };
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const session = createSavesSession(reader, createScope(), {
      loadJournal: async () =>
        ({
          indexedDbJournal: () => ({
            openSequences: async () => {
              if (failing) throw new TypeError('IndexedDB connection lost');
              return [{}];
            },
            close: () => {},
            get: async () => undefined,
          }),
        }) as never,
      loadActions: async () => ({ openJournal: () => view }) as never,
      settleEveryMs: 60_000,
    });
    reader.set(verified);
    await vi.waitFor(() => expect(session.state.get().status).toBe('LOAD_FAILED'));
    session.markUnconfirmed({ file: '0xfile', sequenceId: id });
    expect(await session.refresh()).toBe('failed');
    expect(session.unconfirmed.get()).toEqual([{ file: '0xfile', sequenceId: id }]);
    // The journal answers, but a journal-only read that doesn't list it can't clear it.
    failing = false;
    expect(await session.refresh({ settle: false })).toBe('read');
    expect(session.unconfirmed.get()).toHaveLength(1);
    // Listed: found. The banner holds it as usual from here.
    listed = [progress({ sequenceId: id, state: 'IN_FLIGHT' })];
    expect(await session.refresh()).toBe('read');
    expect(session.unconfirmed.get()).toEqual([]);
    error.mockRestore();
  });

  it('a save that never becomes final is re-checked less and less often, never stopped', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const confirming = progress({ state: 'COMPLETE', final: false });
      const reader = state<ReaderState>({ status: 'OFF' });
      const view = {
        pendingSequences: vi.fn(async () => [confirming]),
        reconcileSequence: vi.fn(async () => confirming),
      };
      createSavesSession(reader, createScope(), {
        loadJournal: async () =>
          ({
            indexedDbJournal: () => ({
              openSequences: async () => [{}],
              close: () => {},
              get: async () => undefined,
            }),
          }) as never,
        loadActions: async () => ({ openJournal: () => view }) as never,
        confirmEveryMs: 10,
        backoffAfter: 2,
        slowestEveryMs: 80,
      });
      reader.set(verified);
      const checksBy = async (ms: number) => {
        await vi.advanceTimersByTimeAsync(ms);
        return view.reconcileSequence.mock.calls.length;
      };
      // The first look, then every 10 ms while the backoff hasn't started: 10, 20, 30.
      expect(await checksBy(35)).toBe(4);
      // Then 20, 40, 80, 80 … ms apart: never more often, and never stopped.
      const at = await checksBy(400);
      expect(at).toBeGreaterThan(4 + 3);
      expect(at).toBeLessThan(4 + 10);
      const later = await checksBy(800);
      expect(later - at).toBe(10);
    } finally {
      vi.useRealTimers();
    }
  });

  it('only final completed and abandoned saves need no attention', () => {
    expect(needsAttention(progress({ state: 'COMPLETE', final: true }))).toBe(false);
    expect(needsAttention(progress({ state: 'ABANDONED' }))).toBe(false);
    expect(needsAttention(progress({ state: 'NOT_STARTED' }))).toBe(true);
    expect(needsAttention(progress({ state: 'COMPLETE', final: false }))).toBe(true);
  });
});

describe('other drives (networks)', () => {
  const efsA = { name: 'a' } as unknown as Efs;
  const efsB = { name: 'b' } as unknown as Efs;
  const pinned = (efs: Efs): ReaderState => ({
    status: 'PINNED',
    efs,
    pin: { kind: 'efs.pin', status: 'VERIFIED' } as never,
  });

  /** Drive a in view; b's saves are in the same journal, read through b's own instance. */
  function twoDrives(records: unknown[], onA: SequenceProgress[], onB: SequenceProgress[]) {
    const reader = state<ReaderState>({ status: 'OFF' });
    const journal = { openSequences: vi.fn(async () => records), close: vi.fn() };
    const views = new Map(
      [
        [efsA, onA],
        [efsB, onB],
      ].map(([efs, listed]) => [
        efs,
        {
          pendingSequences: vi.fn(async () => listed as SequenceProgress[]),
          // Only a listed save is found again (the chain read, in this fake).
          reconcileSequence: vi.fn(async (id: string) => {
            const p = (listed as SequenceProgress[]).find((l) => l.sequenceId === id);
            if (!p) throw new Error(`no sequence ${id} in this fake journal`);
            return p;
          }),
        },
      ]),
    );
    const bEfs = vi.fn(async () => efsB);
    const session = createSavesSession(reader, createScope(), {
      loadJournal: async () => ({ indexedDbJournal: () => journal }) as never,
      loadActions: async () => ({ openJournal: (efs: Efs) => views.get(efs) }) as never,
      otherDrives: () => [{ id: 'b', efs: bEfs }],
    });
    return { reader, session, views, bEfs };
  }

  it("counts another drive's open saves from the journal, with no chain reads", async () => {
    const mine = progress({ sequenceId: `0x${'01'.repeat(32)}`, state: 'PARTIAL' });
    const there = [
      progress({ sequenceId: `0x${'02'.repeat(32)}`, state: 'PARTIAL' }),
      progress({ sequenceId: `0x${'03'.repeat(32)}`, state: 'NOT_STARTED' }),
    ];
    const { reader, session, views, bEfs } = twoDrives([{}, {}, {}], [mine], there);
    reader.set(pinned(efsA));
    await vi.waitFor(() => expect(session.elsewhere.get()).toEqual([{ drive: 'b', open: 2 }]));
    // The drive in view keeps its own full list.
    expect(session.state.get()).toEqual({ status: 'READY', saves: [mine] });
    expect(bEfs).toHaveBeenCalledTimes(1);
    expect(views.get(efsB)?.reconcileSequence).not.toHaveBeenCalled();
  });

  it('asks no other drive anything when every open save is the one in view', async () => {
    const mine = progress({ state: 'PARTIAL' });
    const { reader, session, bEfs } = twoDrives([{}], [mine], []);
    reader.set(pinned(efsA));
    await vi.waitFor(() => expect(session.state.get().status).toBe('READY'));
    await tick();
    expect(bEfs).not.toHaveBeenCalled();
    expect(session.elsewhere.get()).toEqual([]);
  });

  it("going back to a drive finds this tab's memory of its saves: drafts and paused sends", async () => {
    // Saves this fake journal doesn't hold are "not found again" (a warning, by design).
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { reader, session } = twoDrives([], [], []);
    reader.set(pinned(efsA));
    await tick();
    await tick();
    const p = progress({ state: 'PARTIAL' });
    const draft = { route: '#/x', link: 'x', text: 'my edit' };
    session.track(p, draft);
    // A send that threw, its save not found yet: saving that file stays paused on drive a.
    const sent = `0x${'09'.repeat(32)}` as const;
    session.markUnconfirmed({ file: '0xfile', sequenceId: sent });
    reader.set(pinned(efsB));
    await tick();
    await tick();
    // Another deployment's saves are not this one's.
    expect(session.draftOf(p.sequenceId)).toBeUndefined();
    expect(session.unconfirmed.get()).toEqual([]);
    reader.set(pinned(efsA));
    await tick();
    await tick();
    expect(session.draftOf(p.sequenceId)).toEqual(draft);
    expect(session.unconfirmed.get()).toEqual([{ file: '0xfile', sequenceId: sent }]);
    warn.mockRestore();
  });
});

describe('a save this tab is advancing (client issue 181)', () => {
  const X = `0x${'0a'.repeat(32)}` as const;
  const Y = `0x${'0b'.repeat(32)}` as const;
  const N = `0x${'0c'.repeat(32)}` as const;
  const at = (sequenceId: `0x${string}`, over: Partial<SequenceProgress> = {}) =>
    progress({ sequenceId, state: 'IN_FLIGHT', committed: 1, total: 3, ...over });

  function deferred<T = void>() {
    let resolve: (v: T) => void = () => {};
    let reject: (e: unknown) => void = () => {};
    const promise = new Promise<T>((a, b) => {
      resolve = a;
      reject = b;
    });
    return { promise, resolve, reject };
  }

  /**
   * One deployment's saves: `listed` is what the journal lists now (its records and its open
   * saves), `reconcile` the chain's answer. No timer fires within a test (`everyMs`), unless one
   * passes a short one: a fresh check after a press is the press's own wake-up.
   */
  function guarded(
    listed: () => SequenceProgress[],
    reconcile: (id: string, o?: { signal?: AbortSignal }) => Promise<SequenceProgress>,
    everyMs = 600_000,
  ) {
    const reader = state<ReaderState>({ status: 'OFF' });
    const view = {
      pendingSequences: vi.fn(async () => listed()),
      reconcileSequence: vi.fn(reconcile),
    };
    const session = createSavesSession(reader, createScope(), {
      loadJournal: async () =>
        ({
          indexedDbJournal: () => ({
            openSequences: async () => listed().map((p) => ({ sequenceId: p.sequenceId })),
            close: () => {},
            get: async () => undefined,
          }),
        }) as never,
      loadActions: async () => ({ openJournal: () => view }) as never,
      confirmEveryMs: everyMs,
      settleEveryMs: everyMs,
    });
    const reconciled = () => view.reconcileSequence.mock.calls.map(([id]) => id);
    return { reader, session, view, reconciled };
  }

  it('check, then press (listed): the press waits for the reconcile under way, which writes first', async () => {
    const log: string[] = [];
    const gate = deferred();
    let held = true;
    const { reader, session, view } = guarded(
      () => [at(X)],
      async (id) => {
        if (held) {
          held = false;
          await gate.promise;
          log.push(`check wrote ${id.slice(0, 4)}`);
        }
        return at(X);
      },
    );
    reader.set(verified);
    await vi.waitFor(() => expect(view.reconcileSequence).toHaveBeenCalledTimes(1));
    const work = vi.fn(async () => {
      log.push('press');
      return 'sent';
    });
    const press = session.advance(X, work);
    await tick();
    await tick();
    expect(work).not.toHaveBeenCalled();
    // A newer check aborts the old one's reads, but a write already under way still lands: the
    // press keeps waiting, and the newer check leaves the save alone.
    await session.refresh();
    expect(view.reconcileSequence).toHaveBeenCalledTimes(1);
    expect(work).not.toHaveBeenCalled();
    gate.resolve();
    expect(await press).toBe('sent');
    expect(log).toEqual(['check wrote 0x0a', 'press']);
  });

  it('check, then press (watched, no longer listed): the same wait', async () => {
    const log: string[] = [];
    const gate = deferred();
    const { reader, session, view } = guarded(
      () => [],
      async () => {
        await gate.promise;
        log.push('check wrote');
        return at(X, { state: 'COMPLETE', committed: 3, final: true });
      },
    );
    reader.set(verified);
    await tick();
    await tick();
    session.track(at(X));
    void session.refresh();
    await vi.waitFor(() =>
      expect(view.reconcileSequence).toHaveBeenCalledWith(X, expect.anything()),
    );
    const work = vi.fn(async () => {
      log.push('press');
    });
    const press = session.advance(X, work);
    await tick();
    await tick();
    expect(work).not.toHaveBeenCalled();
    gate.resolve();
    await press;
    expect(log).toEqual(['check wrote', 'press']);
  });

  it('press, then check: no reconcile of the save being advanced, the others as usual, and a fresh check after', async () => {
    const { reader, session, view, reconciled } = guarded(
      () => [at(X), at(Y)],
      async (id) => at(id as `0x${string}`),
    );
    reader.set(verified);
    await vi.waitFor(() => expect(view.reconcileSequence).toHaveBeenCalledTimes(2));
    view.reconcileSequence.mockClear();
    const done = deferred();
    const press = session.advance(X, () => done.promise);
    expect(await session.refresh()).toBe('read');
    expect(reconciled()).toEqual([Y]);
    // Left alone, it keeps its last known progress.
    expect(session.state.get()).toEqual({ status: 'READY', saves: [at(X), at(Y)] });
    done.resolve();
    await press;
    await vi.waitFor(() => expect(reconciled()).toContain(X));
  });

  it('press, then check: a press that throws gets the same fresh check', async () => {
    const { reader, session, view, reconciled } = guarded(
      () => [at(X), at(Y)],
      async (id) => at(id as `0x${string}`),
    );
    reader.set(verified);
    await vi.waitFor(() => expect(view.reconcileSequence).toHaveBeenCalledTimes(2));
    view.reconcileSequence.mockClear();
    const done = deferred();
    const press = session.advance(X, () => done.promise);
    await session.refresh();
    expect(reconciled()).toEqual([Y]);
    done.reject(new Error('wallet gone'));
    await expect(press).rejects.toThrow('wallet gone');
    await vi.waitFor(() => expect(reconciled()).toContain(X));
  });

  it('press, then check: a fresh check after it even when what is shown arms no timer', async () => {
    // Shown as waiting for the person (PARTIAL: no re-check is timed); the journal no longer
    // lists it (the press moved it on). Short timers: any that were armed would fire at once.
    const { reader, session, view, reconciled } = guarded(
      () => [],
      async (id) => at(id as `0x${string}`, { state: 'COMPLETE', committed: 3, final: true }),
      5,
    );
    reader.set(verified);
    await tick();
    await tick();
    const waiting = at(X, { state: 'PARTIAL' });
    session.track(waiting);
    const done = deferred();
    const press = session.advance(X, () => done.promise);
    await session.refresh();
    await new Promise((r) => setTimeout(r, 30));
    expect(view.reconcileSequence).not.toHaveBeenCalled();
    expect(session.state.get()).toEqual({ status: 'READY', saves: [waiting] });
    done.resolve();
    await press;
    await vi.waitFor(() => expect(reconciled()).toEqual([X]));
    await vi.waitFor(() =>
      expect(session.state.get()).toEqual({
        status: 'READY',
        saves: [at(X, { state: 'COMPLETE', committed: 3, final: true })],
      }),
    );
  });

  it('a new save, before the SDK names it: no reconcile of a save that appeared since it began', async () => {
    let listed = [at(Y)];
    const { reader, session, view, reconciled } = guarded(
      () => listed,
      async (id) => at(id as `0x${string}`),
    );
    reader.set(verified);
    await vi.waitFor(() => expect(view.reconcileSequence).toHaveBeenCalledTimes(1));
    view.reconcileSequence.mockClear();
    const named = deferred<(id: `0x${string}`) => void>();
    const done = deferred();
    const press = session.advance(undefined, (known) => {
      named.resolve(known);
      return done.promise;
    });
    const known = await named.promise;
    // Its record appears (written by the SDK before the first wallet request).
    listed = [at(Y), at(N)];
    await session.refresh();
    expect(reconciled()).toEqual([Y]);
    // Named: held by its id from here, and the others are reconciled as usual.
    known(N);
    await session.refresh();
    expect(reconciled()).toEqual([Y, Y]);
    done.resolve();
    await press;
    await vi.waitFor(() => expect(reconciled()).toContain(N));
  });

  it('a press that no check met asks for no extra check', async () => {
    const { reader, session, view } = guarded(
      () => [at(X)],
      async (id) => at(id as `0x${string}`),
    );
    reader.set(verified);
    await vi.waitFor(() => expect(view.reconcileSequence).toHaveBeenCalledTimes(1));
    const before = view.pendingSequences.mock.calls.length;
    await session.advance(X, async () => {});
    await new Promise((r) => setTimeout(r, 20));
    expect(view.pendingSequences.mock.calls.length).toBe(before);
  });
});

describe('isBusy: every press answer shape advance reads', () => {
  it("a save's progress, the SDK's DiscardResult and the client's DiscardAnswer; nothing else", () => {
    expect(isBusy({ state: 'IN_FLIGHT', reason: { code: 'BUSY' } })).toBe(true);
    expect(isBusy({ status: 'BUSY' })).toBe(true);
    expect(isBusy({ status: 'busy' })).toBe(true);
    for (const other of [
      undefined,
      null,
      'BUSY',
      { state: 'IN_FLIGHT' },
      { state: 'IN_FLIGHT', reason: { code: 'NONCE_IN_FLIGHT' } },
      { status: 'discarded' },
      { status: 'refused' },
      { status: 'DISCARDED', reason: { code: 'DISCARDED' } },
    ])
      expect(isBusy(other), JSON.stringify(other)).toBe(false);
  });
});
