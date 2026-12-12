// One count read for all of a place's polls (slice 2 D): the Governance rows (poll-row.ts) ask it,
// and it is the place's service ('poll-counts', data-types.ts PlaceServices), so it is made once
// per place listed and thrown away with it.
//
// - Every row asked for in one render is read in one batch: all the polls are opened together
//   (the files chain, and each poll's gate label on its count chain), then all their counts are
//   read together, in one tick, so a count chain sees the batch at once (PM 2026-12-12: "start all
//   polls' count reads together"). A row shows its question as soon as its poll is opened, and its
//   counts when they arrive.
// - A read is keyed by the poll, the voter, the count RPC lists in effect and the Lens (as the
//   panel keys its own, poll.ts updated()): another account or Lens reads again.
// - Back on the page (the tab shown again, the window focused), and when a poll's panel says a
//   vote was counted (POLL_COUNTED_EVENT), the polls are read again; what is shown stays until the
//   new read lands (no flash).

import type { Efs, Lens } from '@efs/sdk';
import type { FileRef } from '@efs/sdk/files';
import type { CountReader, OpenedPoll, PollResult } from '@efs/sdk/integrations/biomapper';
import type { OwnerScope } from '../../platform/scope.ts';
import type { EffectiveCountNetwork } from '../../platform/settings/model.ts';
import { type ReadonlySignal, type Signal, state } from '../../state/signals.ts';
import {
  type BiomapperModule,
  elsewhereOf,
  loadBiomapper,
  type PollView,
  readerConfigs,
  viewOfOpen,
} from './poll-model.ts';

/**
 * Sent (bubbling to `document`) by a poll's panel once a vote it sent has been read back (detail:
 * the poll file's subject): the place's rows and the settings service's hidden reader (entry.ts)
 * read it again. The one name for a counted vote.
 */
export const POLL_COUNTED_EVENT = 'efs-poll-counted';

/** What a row shows of its poll, as far as it has been read. */
export type RowRead =
  | { readonly phase: 'reading' }
  /** Opened: the question, the choices and the gate's label; the counts are on their way. */
  | { readonly phase: 'opened'; readonly poll: OpenedPoll }
  /** Counted (the result may be UNKNOWN: the counts couldn't be read). */
  | { readonly phase: 'counted'; readonly poll: OpenedPoll; readonly result: PollResult }
  /** Opened, but its count read threw: said so in the row (the panel has Try again). */
  | { readonly phase: 'uncounted'; readonly poll: OpenedPoll }
  /** Not a poll to count here: invalid, counted where this site doesn't read, or unreadable now. */
  | {
      readonly phase: 'failed';
      readonly view: Extract<PollView, { phase: 'invalid' | 'other-chain' | 'unavailable' }>;
    };

/** What a row asks to have read. */
export interface RowAsk {
  readonly efs: Efs;
  readonly file: FileRef;
  readonly lens: Lens | undefined;
  /** Whose vote to read (SavingHost.readingAccount), lowercase; none: no vote is read. */
  readonly voter: string | undefined;
  readonly networks: readonly EffectiveCountNetwork[];
}

interface Tracked {
  readonly ask: RowAsk;
  readonly read: Signal.State<RowRead>;
}

/** The key a row's read is shared under. */
export function rowKey(ask: RowAsk): string {
  const lens = ask.lens?.principals.join(',') ?? '';
  return `${ask.file.subject}|${ask.voter ?? ''}|${readerConfigs(ask.networks).key}|${lens}`;
}

export class PollCounts {
  readonly #signal: AbortSignal;
  readonly #reads = new Map<string, Tracked>();
  #queue: Tracked[] = [];
  #mod: BiomapperModule | undefined;
  #readers: readonly CountReader[] = [];
  #readersKey: string | undefined;
  /** Moves when a read is added: what a question asked before its read was made sees it. */
  readonly #added = state(0);

  constructor(scope: OwnerScope) {
    this.#signal = scope.signal;
    const again = () => {
      if (document.visibilityState === 'visible') this.#again();
    };
    window.addEventListener('focus', again, { signal: this.#signal });
    document.addEventListener('visibilitychange', again, { signal: this.#signal });
    document.addEventListener(
      POLL_COUNTED_EVENT,
      (event) => this.#again((event as CustomEvent<string>).detail),
      { signal: this.#signal },
    );
  }

  /** The row's read: started with the others asked for in the same task, shared by key. */
  read(ask: RowAsk): ReadonlySignal<RowRead> {
    const key = rowKey(ask);
    const known = this.#reads.get(key);
    if (known) return known.read;
    const tracked: Tracked = { ask, read: state<RowRead>({ phase: 'reading' }) };
    this.#reads.set(key, tracked);
    this.#enqueue(tracked);
    // Asked from a render: told after it, never during it.
    queueMicrotask(() => this.#added.set(this.#added.get() + 1));
    return tracked.read;
  }

  /**
   * The poll's question, from the read its row made (the Selected item's heading and the row show
   * the same words from one read); undefined until a row has opened it.
   */
  /** What a poll's panel opened (a question; null: it can't be opened), for a poll with no row. */
  readonly #noted = state<ReadonlyMap<string, string | null>>(new Map());

  note(subject: string, question: string | null): void {
    const now = this.#noted.get();
    if (now.has(subject) && now.get(subject) === question) return;
    this.#noted.set(new Map(now).set(subject, question));
  }

  /** Whether every read of the poll failed (no question will come). */
  failed(subject: string): boolean {
    this.#added.get();
    if (this.#noted.get().get(subject) === null) return true;
    let any = false;
    for (const tracked of this.#reads.values()) {
      if (tracked.ask.file.subject !== subject) continue;
      if (tracked.read.get().phase !== 'failed') return false;
      any = true;
    }
    return any;
  }

  questionOf(subject: string): string | undefined {
    this.#added.get();
    for (const tracked of this.#reads.values()) {
      if (tracked.ask.file.subject !== subject) continue;
      const read = tracked.read.get();
      if (read.phase === 'opened' || read.phase === 'counted' || read.phase === 'uncounted')
        return read.poll.poll.question;
    }
    return this.#noted.get().get(subject) ?? undefined;
  }

  #enqueue(tracked: Tracked): void {
    if (this.#signal.aborted || this.#queue.includes(tracked)) return;
    this.#queue.push(tracked);
    if (this.#queue.length === 1) queueMicrotask(() => void this.#flush());
  }

  /**
   * Reads again every poll shown (or the one `subject` names); what is shown stays meanwhile. A
   * poll its panel shows is left to the panel: it reads it (on a return, after a vote) and offers
   * the result here (`offer`), so each is one read of it, not two.
   */
  #again(subject?: string): void {
    for (const tracked of this.#reads.values()) {
      const poll = tracked.ask.file.subject;
      if ((subject === undefined || poll === subject) && !this.#held.has(poll))
        this.#enqueue(tracked);
    }
  }

  /** Polls a panel shows and reads itself (the Selected item), by subject: how many panels. */
  readonly #held = new Map<string, number>();

  /** A panel shows `subject` and reads it itself; the returned function ends that. */
  hold(subject: string): () => void {
    this.#held.set(subject, (this.#held.get(subject) ?? 0) + 1);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      const n = (this.#held.get(subject) ?? 1) - 1;
      if (n > 0) this.#held.set(subject, n);
      else this.#held.delete(subject);
    };
  }

  /** What a panel read of a poll: the rows showing it take it, with no read of their own. */
  offer(subject: string, poll: OpenedPoll, result: PollResult): void {
    for (const tracked of this.#reads.values())
      if (tracked.ask.file.subject === subject)
        tracked.read.set({ phase: 'counted', poll, result });
  }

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

  async #flush(): Promise<void> {
    const batch = this.#queue;
    this.#queue = [];
    if (batch.length === 0 || this.#signal.aborted) return;
    const signal = this.#signal;
    this.#mod ??= await loadBiomapper();
    const mod = this.#mod;
    // Every poll opened together.
    const opened = await Promise.all(
      batch.map(async (tracked) => {
        const { ask } = tracked;
        const readers = this.#readersFor(mod, ask.networks);
        try {
          const open = await mod.openPoll(ask.efs, ask.file, {
            signal,
            ...(ask.lens ? { lens: ask.lens } : {}),
            ...(readers.length > 0 ? { counts: readers } : {}),
          });
          const other = viewOfOpen(open, ask.networks);
          if (other || open.status !== 'PRESENT') {
            const view = other ?? { phase: 'unavailable' as const, status: open.status };
            if (view.phase !== 'none' && view.phase !== 'reading')
              tracked.read.set({ phase: 'failed', view });
            return undefined;
          }
          const now = tracked.read.get();
          // A re-read keeps the counts shown until its own arrive.
          if (now.phase !== 'counted') tracked.read.set({ phase: 'opened', poll: open.poll });
          const elsewhere = elsewhereOf(open.poll.countChain, readers, ask.networks);
          // Counted at the block its label was read at: one block of the count chain per poll, and no
          // second "latest" read for it.
          const basis = open.countBasis ?? open.basis;
          return { tracked, poll: open.poll, count: elsewhere?.reader, basis };
        } catch (error) {
          if (signal.aborted) return undefined;
          console.error(error);
          if (tracked.read.get().phase !== 'counted')
            tracked.read.set({
              phase: 'failed',
              view: { phase: 'unavailable', status: 'UNKNOWN' },
            });
          return undefined;
        }
      }),
    );
    if (signal.aborted) return;
    // Then every count read together, in one tick.
    await Promise.all(
      opened.map(async (o) => {
        if (!o) return;
        const { ask } = o.tracked;
        try {
          const result = await mod.pollResult(ask.efs, o.poll, {
            signal,
            ...(ask.voter ? { voter: ask.voter as never } : {}),
            ...(o.count ? { count: o.count } : {}),
            basis: o.basis,
          });
          o.tracked.read.set({ phase: 'counted', poll: o.poll, result });
        } catch (error) {
          if (signal.aborted) return;
          console.error(error);
          if (o.tracked.read.get().phase !== 'counted')
            o.tracked.read.set({ phase: 'uncounted', poll: o.poll });
        }
      }),
    );
  }
}
