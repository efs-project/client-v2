// Saves that outlive a page: on a verified session the tab settles interrupted saves silently,
// with no wallet, and lists what is still open ("Partially saved (2 of 5) — Continue") or still
// confirming ("Saved · confirming"). Only Continue (a writer, after Connect) can prompt.
//
// Readers who never saved pay nothing: the small journal module answers "is anything open?"
// without creating storage, and the SDK's write code loads only when the answer is yes. Reads
// never need the journal: where this browser refuses it, there is simply nothing to show (saving
// says it's off when someone tries).
//
// After the wallet answers, the save belongs here: the editor hands its progress over (`track`)
// and this session carries it to "Saved", across reloads, in one place. A save that turns final
// in this tab stays listed as "Saved" until the person dismisses it; one only seen as final
// (settled in another tab, or before this tab watched it) simply drops off.

import type { Efs, Hex } from '@efs/sdk';
import type { DiscardAdvisory, SequenceProgress } from '@efs/sdk/actions';
import type { OwnerScope } from '../platform/scope.ts';
import { effect } from '../state/effect.ts';
import { type ReadonlySignal, state } from '../state/signals.ts';
import { advisoryOf } from './advisory.ts';
import type { DriveSaves } from './drives.ts';
import { type ReaderState, verifiedEfs } from './reader-state.ts';
import { type ContentPart, type SaveContent, saveContent } from './save-content.ts';
import { isFault } from './save-outcome.ts';

export type SavesState =
  /** No verified session yet, or nothing to show. */
  | { readonly status: 'IDLE' }
  | { readonly status: 'CHECKING' }
  /** Saves for this deployment, newest first: open, confirming, or just saved in this tab. */
  | { readonly status: 'READY'; readonly saves: readonly SequenceProgress[] }
  | { readonly status: 'LOAD_FAILED' };

/** The edit a save was made from, kept in this tab's memory only (never stored). */
export interface Draft {
  /**
   * The route to come back to (`#<head>/<link>`, always with the chain head): the file's, which is also its key among
   * unsaved edits (shell/drafts.ts); for a new file, the folder it was being created in.
   */
  readonly route: string;
  /** The file's canonical link, to recognize it when it's open again (a new file: its `key`). */
  readonly link: string;
  readonly text: string;
  /** Its key among unsaved edits, when that isn't `route` (a new file's). */
  readonly key?: string;
  /** A new file: where it was to be created. "Review changes" opens it in the editor again. */
  readonly create?: import('./drafts.ts').NewFileDraft['create'];
}

export interface SavesSession {
  readonly state: ReadonlySignal<SavesState>;
  /**
   * True once a check of the deployment in view has finished, whatever it found (the other
   * drives' count included): what `state` and `elsewhere` say is then the journal's answer, not
   * "not read yet". False again while another deployment comes into view and is checked.
   */
  readonly checked: ReadonlySignal<boolean>;
  /**
   * Re-reads open saves (after an unconfirmed send, "Check again", or before a new send, so a
   * save from another tab counts). `settle: false` reads the journal only, with no chain reads.
   * Resolves with how the check went once it (or a later one) has finished, or 'timeout' after
   * `timeoutMs`: a hung IndexedDB never resolves anything as "read".
   */
  refresh(o?: { readonly settle?: boolean; readonly timeoutMs?: number }): Promise<CheckResult>;
  /** A save's latest progress, straight from the writer: shown now, settled from here on. */
  track(progress: SequenceProgress, draft?: Draft): void;
  /** Hides a finished ("Saved") save. */
  dismiss(sequenceId: Hex): void;
  /**
   * Saves whose RESPLIT ask the person answered "Not now" (sdk-v2 a03ba84), in this tab: shown
   * as waiting with Continue, no longer asking. A record of the person's answer, never the SDK's.
   */
  readonly later: ReadonlySignal<ReadonlySet<string>>;
  putOff(sequenceId: Hex): void;
  /** The edit a save was made from, while this tab still holds it. */
  draftOf(sequenceId: Hex): Draft | undefined;
  /** "Review changes": the draft to put back in the editor once its file is on screen. */
  readonly reopening: ReadonlySignal<Draft | undefined>;
  reopen(draft: Draft): void;
  /** Takes the pending reopen if it is for `link`. */
  takeReopen(link: string): Draft | undefined;
  /** Sends that threw before anything could be confirmed, until a check shows their save. */
  readonly unconfirmed: ReadonlySignal<readonly Unconfirmed[]>;
  markUnconfirmed(u: Unconfirmed): void;
  /**
   * Open saves on the site's other drives (networks), counted from this browser's journal at each
   * check, with no chain reads: the banner's "N open on <chain>". Drives with none are left out.
   */
  readonly elsewhere: ReadonlySignal<readonly DriveSaves[]>;
  /**
   * What each open save sends (save-content.ts), by lowercase sequence id, read from the journal
   * at each check: a save held back for an earlier one is the same save only when all of it is.
   */
  readonly contents: ReadonlySignal<ReadonlyMap<string, SaveContent>>;
  /**
   * A press was answered BUSY (another call owns the save): check again on the normal timer, never
   * at once, arming it when none is; a press advancing `sequenceId` then wakes no check at its end
   * (advance). Only a check: nothing is sent.
   */
  checkLater(sequenceId?: Hex): void;
  /**
   * When each open save was first recorded (ms since the epoch, this device's clock), by lowercase
   * sequence id, from the journal at each check: "Check wallet activity" says when to look.
   */
  readonly started: ReadonlySignal<ReadonlyMap<string, number>>;
  /**
   * The discarded-attempt advisory (client issue 188) each listed save last carried, by lowercase
   * sequence id: its row's line, and what that row's paying press hands back (reviewedAdvisory).
   * A progress that carries none (an onProgress snapshot, a BUSY answer) keeps the last one given:
   * a missing advisory never means NONE. An ADVISORY_CHANGED answer's reason carries the current
   * one (advisoryOf). Kept in this tab's memory only, never in browser storage.
   */
  readonly advisories: ReadonlySignal<ReadonlyMap<string, DiscardAdvisory>>;
  /** What a save about to be sent sends (its parts), in the same terms. */
  contentOf(parts: readonly ContentPart[]): Promise<SaveContent>;
  /**
   * Runs `work`, a press in this tab that moves one save on (Send, Continue, Stop, Review
   * changes' stop, dropping a save never sent). Until it ends, the background check reconciles
   * nothing of that save (it keeps its last known progress); and `work` starts only once a
   * reconcile of it that a check had already begun has settled, its journal write included: on
   * the current SDK a reconcile that reads before the press moves the save and writes after it can
   * make the record forget a sent part (client issue 181, sdk-v2 issues 81 and 82).
   *
   * `sequenceId` undefined: a new save, whose id isn't known until the SDK says it (`known`, from
   * its first progress). Until then the check leaves alone every save it hadn't seen when this one
   * began: a new save's record can only appear after its start. A check that left a save alone
   * meanwhile runs again when `work` ends, however it ends. Only a check: nothing is sent. When
   * `work` (or a check meanwhile) was answered BUSY (sdk-v2 issues 81, 82: another call owns the
   * save), that check waits for the normal timer instead, which is armed if none is: an owner
   * elsewhere is still at work, and checking again at once would only meet it again.
   */
  advance<T>(
    sequenceId: Hex | undefined,
    work: (known: (id: Hex) => void) => Promise<T>,
  ): Promise<T>;
}

/** Another drive whose open saves are counted (`elsewhere`): its id, and its SDK instance. */
export interface OtherDrive {
  readonly id: string;
  /** For journal reads only (ReaderSession.journalEfs): never pinned for this. */
  efs(signal: AbortSignal): Promise<Efs | undefined>;
}

/** How a check went: the journal (and chain) answered, the journal is off here, or not. */
export type CheckResult = 'read' | 'no-journal' | 'failed' | 'timeout';

/** A send that threw and may have gone out: saving that file pauses until a check finds it. */
export interface Unconfirmed {
  /** An edit: the edited file's SubjectId. */
  readonly file?: string;
  /**
   * A folder operation: every (folder, name) it touches. With neither `file` nor `places`, the
   * send holds every new save until a check finds it.
   */
  readonly places?: readonly { readonly folder: string; readonly name: string }[];
  /** The save's record, when the SDK said it exists. */
  readonly sequenceId?: Hex;
}

type JournalModule = typeof import('@efs/sdk/web/journal');
type ActionsModule = typeof import('@efs/sdk/actions');

export interface SavesSessionOptions {
  readonly loadJournal?: () => Promise<JournalModule>;
  readonly loadActions?: () => Promise<ActionsModule>;
  /** How often a "Saved · confirming" save is re-checked until final (ms). */
  readonly confirmEveryMs?: number;
  /** How often a sent save the network hasn't decided yet is re-checked (ms). */
  readonly settleEveryMs?: number;
  /**
   * Re-checks that find nothing changed before the wait between them doubles, up to
   * `slowestEveryMs`. Each re-check is chain reads (publicationAt at the latest and the finalized
   * block, per save); a chain whose finality stalls would otherwise be read every few seconds
   * for as long as the tab is open, a real RPC cost on a paid endpoint. It never stops checking:
   * the save is still settled by itself when the chain moves, only less often.
   */
  readonly backoffAfter?: number;
  /** The longest wait between re-checks once backed off (ms). */
  readonly slowestEveryMs?: number;
  /** False on a shared IPFS path gateway: the journal there can't be trusted, so it's never opened. */
  readonly enabled?: boolean;
  /** The site's drives other than the one in view, at the time of a check. */
  readonly otherDrives?: () => readonly OtherDrive[];
}

/**
 * What this tab knows about one deployment's saves beyond the journal: kept while another drive
 * is in view, so going back finds its "Saved" rows, its drafts and its paused sends as they were.
 */
interface DriveMemory {
  readonly watched: Set<Hex>;
  readonly finals: Map<Hex, SequenceProgress>;
  readonly tracked: Map<Hex, { readonly progress: SequenceProgress; readonly at: number }>;
  readonly drafts: Map<Hex, Draft>;
  readonly unconfirmed: readonly Unconfirmed[];
}

/**
 * A save the person must act on or wait for. COMPLETE + final is done; ABANDONED was their
 * choice. NOT_STARTED stays (shown as "not sent"), so an edit is never silently lost.
 */
export const needsAttention = (p: SequenceProgress): boolean =>
  !(p.state === 'COMPLETE' && p.final) && p.state !== 'ABANDONED';

/** Not yet saved: blocks starting another save for the same account (it could double-write). */
export const unsettled = (p: SequenceProgress): boolean =>
  p.state === 'IN_FLIGHT' || p.state === 'PARTIAL' || p.state === 'NOT_STARTED';

/** A press advancing a save (SavesSession.advance), as the saves session holds it. */
interface Advance {
  /** The saves it holds, lowercase. */
  readonly ids: Set<string>;
  /** A new save not named yet: the ids seen when it began (any other may be its record). */
  before?: ReadonlySet<string> | undefined;
  /** A check left one of its saves alone. */
  skipped: boolean;
  /** The press, or a check meanwhile, was answered BUSY for one of its saves. */
  busy: boolean;
}

/**
 * An SDK answer of BUSY (sdk-v2 issues 81, 82): another call owns the save; nothing was changed.
 * Every press's answer, in each shape: a save's progress (`reason.code`), and a Discard's, the
 * SDK's DiscardResult (`status: 'BUSY'`) or the client's DiscardAnswer (`status: 'busy'`). Read
 * by advance before the claim is released, so a BUSY Discard never wakes a check at once.
 */
export const isBusy = (x: unknown): boolean => {
  if (typeof x !== 'object' || x === null) return false;
  const answer = x as { reason?: { code?: unknown }; status?: unknown };
  return answer.reason?.code === 'BUSY' || answer.status === 'BUSY' || answer.status === 'busy';
};

/** Settled by the ledger alone, no wallet: a part in flight, or a save waiting to be final. */
const settlesByItself = (p: SequenceProgress): boolean =>
  p.state === 'IN_FLIGHT' || (p.state === 'COMPLETE' && !p.final);

export function createSavesSession(
  reader: ReadonlySignal<ReaderState>,
  scope: OwnerScope,
  {
    loadJournal = () => import('@efs/sdk/web/journal'),
    loadActions = () => import('@efs/sdk/actions'),
    confirmEveryMs = 12_000,
    settleEveryMs = 4_000,
    backoffAfter = 5,
    slowestEveryMs = 300_000,
    enabled = true,
    otherDrives = () => [],
  }: SavesSessionOptions = {},
): SavesSession {
  const current = state<SavesState>({ status: 'IDLE' });
  const checked = state(false);
  const reopening = state<Draft | undefined>(undefined);
  const later = state<ReadonlySet<string>>(new Set());
  let run: OwnerScope | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active: Efs | undefined;
  /** Saves this tab has shown, so their becoming final is shown as "Saved". */
  const watched = new Set<Hex>();
  /** Saves that became final while watched: listed as "Saved" until dismissed. */
  const finals = new Map<Hex, SequenceProgress>();
  const drafts = new Map<Hex, Draft>();
  /** Progress handed over by `track`, with the generation it arrived in. */
  const tracked = new Map<Hex, { readonly progress: SequenceProgress; readonly at: number }>();
  let generation = 0;
  /** Each deployment's memory while another drive is in view (by its SDK instance). */
  const memory = new WeakMap<Efs, DriveMemory>();
  const contents = state<ReadonlyMap<string, SaveContent>>(new Map());
  const advisories = state<ReadonlyMap<string, DiscardAdvisory>>(new Map());
  /** Content keys already worked out, by sequence id and parts hash (a re-split changes it). */
  const contentCache = new Map<string, SaveContent>();
  /**
   * What each journal record sends. A record this can't read (no parts, an SDK without
   * actionsHash) is simply not known: a held save then waits for its twin rather than calling
   * itself the same save.
   */
  const readContents = async (
    records: readonly unknown[],
    actions: Partial<ActionsModule>,
  ): Promise<ReadonlyMap<string, SaveContent>> => {
    const next = new Map<string, SaveContent>();
    const { actionsHash } = actions;
    if (typeof actionsHash !== 'function') return next;
    const seen = new Set<string>();
    for (const r of records as { sequenceId?: unknown; partsHash?: unknown; parts?: unknown }[]) {
      if (typeof r?.sequenceId !== 'string' || !Array.isArray(r.parts)) continue;
      const id = r.sequenceId.toLowerCase();
      const cacheKey = typeof r.partsHash === 'string' ? `${id}:${r.partsHash.toLowerCase()}` : '';
      const cached = cacheKey ? contentCache.get(cacheKey) : undefined;
      try {
        const key = cached ?? (await saveContent(r.parts as ContentPart[], actionsHash));
        next.set(id, key);
        if (cacheKey) {
          contentCache.set(cacheKey, key);
          seen.add(cacheKey);
        }
      } catch (error) {
        console.warn("couldn't read what a save sends", id, error);
      }
    }
    for (const k of [...contentCache.keys()]) if (!seen.has(k)) contentCache.delete(k);
    return next;
  };
  const setContents = (next: ReadonlyMap<string, SaveContent>): void => {
    const now = contents.get();
    const same = now.size === next.size && [...next].every(([id, k]) => now.get(id) === k);
    if (!same) contents.set(next);
  };
  const startedAt = state<ReadonlyMap<string, number>>(new Map());
  /** Each record's first recorded time (its history's first entry), when it has one. */
  const setStarted = (records: readonly unknown[]): void => {
    const next = new Map<string, number>();
    for (const r of records as { sequenceId?: unknown; history?: unknown }[]) {
      const at = Array.isArray(r?.history) ? (r.history[0] as { at?: unknown })?.at : undefined;
      if (typeof r?.sequenceId === 'string' && typeof at === 'number' && Number.isFinite(at))
        next.set(r.sequenceId.toLowerCase(), at);
    }
    const now = startedAt.get();
    if (now.size !== next.size || [...next].some(([id, at]) => now.get(id) !== at))
      startedAt.set(next);
  };
  const elsewhere = state<readonly DriveSaves[]>([]);
  const setElsewhere = (next: readonly DriveSaves[]): void => {
    const now = elsewhere.get();
    const same =
      now.length === next.length &&
      now.every((c, i) => c.drive === next[i]?.drive && c.open === next[i]?.open);
    if (!same) elsewhere.set(next);
  };
  /** The open saves, in display order. */
  let open: SequenceProgress[] = [];
  const unconfirmed = state<readonly Unconfirmed[]>([]);
  /** Checks started and finished, so `refresh()` can wait for the one it started. */
  let started = 0;
  let finished = 0;
  let lastResult: CheckResult = 'failed';
  let waiters: { readonly at: number; readonly resolve: (r: CheckResult) => void }[] = [];
  const settleWaiters = (): void => {
    const ready = waiters.filter((w) => w.at <= finished);
    waiters = waiters.filter((w) => w.at > finished);
    for (const w of ready) w.resolve(lastResult);
  };
  const finish = (id: number, result: CheckResult): void => {
    if (id < finished) return;
    finished = id;
    lastResult = result;
    settleWaiters();
  };
  scope.defer(() => {
    finished = started;
    lastResult = 'failed';
    settleWaiters();
  });
  /**
   * A successful check found these saves (listed, or settled since): their sends are known now,
   * and the banner holds them as usual. A send that left no record id (an older SDK's fault) is
   * settled by any successful listing: what it shows is all that can exist.
   */
  const found = (ids: ReadonlySet<Hex>): void => {
    const left = unconfirmed
      .get()
      .filter((u) => u.sequenceId !== undefined && !ids.has(u.sequenceId));
    if (left.length !== unconfirmed.get().length) unconfirmed.set(left);
  };

  /**
   * The saves this tab is advancing (`advance`), one entry per press: the ids it holds, and for a
   * new save not named yet the ids seen when it began (any other id is its record, or may be).
   * `skipped`: a check left one of its saves alone, so it gets a fresh check when it ends.
   */
  const advances = new Set<Advance>();
  /** Every save id this session has seen (journal records, listed, watched), lowercase. */
  const seenIds = new Set<string>();
  /** A check's reconcile of a save (by lowercase id), until it settles, its write included. */
  const reconciling = new Map<string, Promise<void>>();
  /** Whether a press is advancing this save (marking that press's advance as skipped). */
  const held = (sequenceId: Hex): boolean => {
    const id = sequenceId.toLowerCase();
    let any = false;
    for (const a of advances) {
      if (a.ids.has(id) || (a.before !== undefined && !a.before.has(id))) {
        a.skipped = true;
        any = true;
      }
    }
    return any;
  };

  const publish = (): void => {
    for (const p of open) watched.add(p.sequenceId);
    // The last advisory each open save carried; a progress with none keeps it (advisoryOf). Only
    // the saves open now, on this deployment: one that left the set (finished, stopped, or of
    // another drive) is forgotten, so its old advisory is never drawn or cleared from again.
    const had = advisories.get();
    const next = new Map<string, DiscardAdvisory>();
    for (const p of open) {
      const id = p.sequenceId.toLowerCase();
      const a = advisoryOf(p) ?? had.get(id);
      if (a !== undefined) next.set(id, a);
    }
    if (next.size !== had.size || [...next].some(([id, a]) => had.get(id) !== a))
      advisories.set(next);
    const done = [...finals.values()].filter(
      (f) => !open.some((o) => o.sequenceId === f.sequenceId),
    );
    const saves = [...open, ...done];
    current.set(saves.length > 0 ? { status: 'READY', saves } : { status: 'IDLE' });
  };

  const forget = (id: Hex): void => {
    watched.delete(id);
    tracked.delete(id);
    drafts.delete(id);
  };

  /** The open saves as last scheduled, and how many checks in a row found them unchanged. */
  let scheduledAs = '';
  let unchanged = 0;
  /** A call answered BUSY since the last check: the next one comes on the normal timer. */
  let busySince = false;
  const schedule = (efs: Efs): void => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    const busy = busySince;
    busySince = false;
    const base =
      open.some((p) => p.state === 'IN_FLIGHT') || busy
        ? settleEveryMs
        : open.some((p) => p.state === 'COMPLETE' && !p.final)
          ? confirmEveryMs
          : undefined;
    const seen = open
      .map((p) => `${p.sequenceId}:${p.state}:${p.final}:${p.committed}/${p.total}`)
      .join('|');
    if (seen !== scheduledAs) {
      scheduledAs = seen;
      unchanged = 0;
    } else unchanged++;
    if (base === undefined) return;
    // Nothing moving: wait longer each time (backoffAfter, above), never past slowestEveryMs.
    const every = Math.min(
      Math.max(base, slowestEveryMs),
      base * 2 ** Math.max(0, unchanged - backoffAfter),
    );
    timer = setTimeout(() => {
      timer = undefined;
      if (!scope.signal.aborted && active === efs) check(efs);
    }, every);
  };
  scope.defer(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
  /** After a BUSY answer: the normal timer, armed only when none is (never a check at once). */
  const armLater = (efs: Efs): void => {
    busySince = true;
    if (timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      if (!scope.signal.aborted && active === efs) check(efs);
    }, settleEveryMs);
  };

  /**
   * The open list after a check that started at generation `since`: what the listing found, except
   * that progress handed over since then is newer than the listing and wins (or is added).
   */
  const merge = (listing: readonly SequenceProgress[], since: number): SequenceProgress[] => {
    const newer = [...tracked.values()].filter((t) => t.at > since).map((t) => t.progress);
    const ids = new Set(newer.map((p) => p.sequenceId));
    return [...newer.filter(needsAttention), ...listing.filter((p) => !ids.has(p.sequenceId))];
  };

  /**
   * Clearing (client issue 188, the SDK note's section 7): beside this check's reconcile of the
   * open saves, each discarded attempt the shown advisories name whose record proves its ledger
   * nonce and deadline (`proves` set) and that may still collide is reconciled by plan id, wallet
   * free (reconcileAttempt, what writer.reconcile runs). From the finalized block only, the SDK
   * records the clear once, and the next listing's advisory no longer has it. An attempt whose
   * record proves nothing (`proves: null`) never clears, so it is never asked. Run alongside the
   * open saves' reconciles and awaited with them (the journal stays open); a read that fails or
   * answers BUSY is tried at the next check. Nothing is sent.
   */
  const clearDiscarded = async (
    actions: ActionsModule,
    efs: Efs,
    journal: import('@efs/sdk/actions').Journal,
    signal: AbortSignal,
  ): Promise<void> => {
    const ids = new Set<Hex>();
    for (const a of advisories.get().values())
      for (const at of a.attempts)
        if (at.proves !== null && at.collision.state === 'UNKNOWN') ids.add(at.planId);
    await Promise.all(
      [...ids].map((id) =>
        actions.reconcileAttempt(efs, journal, id, { signal }).catch((error: unknown) => {
          if (!signal.aborted) console.warn('discarded attempt not cleared yet', id, error);
        }),
      ),
    );
  };

  const check = (efs: Efs, settleSaves = true): void => {
    run?.dispose();
    const mine = scope.child();
    run = mine;
    const since = generation;
    const id = ++started;
    void (async () => {
      try {
        const { indexedDbJournal } = await loadJournal();
        const journal = indexedDbJournal();
        mine.defer(() => journal.close());
        const unresolved = [...watched].filter((id) => !finals.has(id));
        // Cheap and non-creating: most visitors have never saved anything.
        const all = await journal.openSequences();
        for (const r of all as { sequenceId?: unknown }[]) {
          if (typeof r?.sequenceId === 'string') seenIds.add(r.sequenceId.toLowerCase());
        }
        if (all.length === 0 && unresolved.length === 0) {
          if (mine.signal.aborted) return;
          setContents(new Map());
          open = merge([], since);
          publish();
          schedule(efs);
          found(new Set());
          finish(id, 'read');
          setElsewhere([]);
          checked.set(true);
          return;
        }
        if (mine.signal.aborted) return;
        if (current.get().status !== 'READY') current.set({ status: 'CHECKING' });
        const actions = await loadActions();
        const { openJournal } = actions;
        const view = openJournal(efs, { journal });
        // From the advisories the last listing gave; this listing shows what they cleared next time.
        const clearing = settleSaves
          ? clearDiscarded(actions, efs, journal, mine.signal)
          : Promise.resolve();
        const listed = await view.pendingSequences();
        for (const p of listed) seenIds.add(p.sequenceId.toLowerCase());
        // What each open save sends, from the same records: no chain reads.
        const read = await readContents(all, actions);
        setStarted(all);
        // Shown before this check: a save another call owns (BUSY) keeps it, as if left alone.
        const before = new Map(open.map((p) => [p.sequenceId.toLowerCase(), p]));
        /** Saves whose reconcile answered BUSY this check: they keep their last view. */
        const busy = new Set<string>();
        // Aborted with this run: a superseded session (new endpoints, another network) stops
        // reading the chain at once, rather than finishing against the old one. Abort stops its
        // reads, not a journal write already under way: so each reconcile stays in `reconciling`
        // until it settles, and a press on that save waits for it (`advance`). A save a press is
        // advancing is never reconciled here: its write could land after the press moved it.
        const reconcile = (id: Hex): Promise<SequenceProgress> => {
          const key = id.toLowerCase();
          const call = view.reconcileSequence(id, { signal: mine.signal }).then((p) => {
            // BUSY (sdk-v2 issues 81, 82): another call owns the save, normally a press here or
            // in another tab. Quiet: nothing new is shown, and it is checked on the next tick.
            if (isBusy(p)) {
              busy.add(key);
              busySince = true;
              for (const a of advances) if (a.ids.has(key)) a.busy = true;
            }
            return p;
          });
          const done = call.then(
            () => {},
            () => {},
          );
          reconciling.set(key, done);
          void done.then(() => {
            if (reconciling.get(key) === done) reconciling.delete(key);
          });
          return call;
        };
        // One save that can't be read right now, or that a press is advancing, keeps its last
        // known progress; it never hides the others.
        const settle = (p: SequenceProgress) =>
          settleSaves && settlesByItself(p) && !held(p.sequenceId)
            ? reconcile(p.sequenceId).then(
                (got) =>
                  busy.has(got.sequenceId.toLowerCase())
                    ? (before.get(got.sequenceId.toLowerCase()) ?? p)
                    : got,
                (error) => {
                  if (!mine.signal.aborted)
                    console.warn('save not settled yet', p.sequenceId, error);
                  return p;
                },
              )
            : Promise.resolve(p);
        const settled = await Promise.all(listed.map(settle));
        await clearing;
        // A watched save no longer listed finished (or was abandoned) since the last look.
        const unlisted = unresolved.filter(
          (id) => settleSaves && !listed.some((p) => p.sequenceId === id),
        );
        const left = unlisted.filter((id) => held(id));
        const gone = await Promise.all(
          unlisted
            .filter((id) => !left.includes(id))
            .map((id) =>
              reconcile(id).catch((error) => {
                if (!mine.signal.aborted) console.warn('save not found again', id, error);
                return undefined;
              }),
            ),
        );
        if (mine.signal.aborted) return;
        // A watched save another call owns keeps its last view too, like one left alone.
        const owned = unlisted.filter((id) => busy.has(id.toLowerCase()));
        for (const p of [...settled, ...gone]) {
          if (!p || needsAttention(p) || busy.has(p.sequenceId.toLowerCase())) continue;
          if (p.state === 'COMPLETE' && watched.has(p.sequenceId)) finals.set(p.sequenceId, p);
          else forget(p.sequenceId);
        }
        // Left alone while a press advances it: shown as it last was, until that press ends.
        const kept = open.filter(
          (p) => left.includes(p.sequenceId) || owned.includes(p.sequenceId),
        );
        open = merge([...settled.filter(needsAttention), ...kept], since);
        if (mine.signal.aborted) return;
        setContents(read);
        publish();
        schedule(efs);
        found(
          new Set([
            ...listed.map((p) => p.sequenceId),
            ...gone.flatMap((p) => (p ? [p.sequenceId] : [])),
          ]),
        );
        finish(id, 'read');
        // Open records outside this deployment's: counted per drive, from the journal alone.
        if (all.length <= listed.length) {
          setElsewhere([]);
          checked.set(true);
          return;
        }
        try {
          const counts = await Promise.all(
            otherDrives().map(async (d): Promise<DriveSaves> => {
              const other = await d.efs(mine.signal);
              if (!other || other === efs) return { drive: d.id, open: 0 };
              const pending = await openJournal(other, { journal }).pendingSequences();
              return { drive: d.id, open: pending.filter(needsAttention).length };
            }),
          );
          if (!mine.signal.aborted) setElsewhere(counts.filter((c) => c.open > 0));
        } catch (error) {
          // The drive in view's saves are shown already; the other drives' lines wait for the
          // next check.
          if (!mine.signal.aborted) console.warn("couldn't count other drives' saves", error);
        }
        if (!mine.signal.aborted) checked.set(true);
      } catch (error) {
        if (mine.signal.aborted) return;
        if (isFault(error, 'JOURNAL_UNAVAILABLE')) {
          console.info('save journal unavailable in this browser', error);
          // Nothing shown or handed over yet: reading doesn't need the journal, so no banner
          // (saving says it's off if someone tries). Otherwise keep what's shown, and keep
          // checking: a save already sent is still settled from the ledger next time.
          open = merge(open, since);
          publish();
          if (open.length > 0) schedule(efs);
          finish(id, 'no-journal');
          checked.set(true);
          return;
        }
        console.error(error);
        current.set({ status: 'LOAD_FAILED' });
        finish(id, 'failed');
        checked.set(true);
      }
    })();
  };

  effect(scope, () => {
    const efs = enabled ? verifiedEfs(reader.get()) : undefined;
    if (efs === active) return;
    const left = active;
    active = efs;
    queueMicrotask(() => {
      if (scope.signal.aborted) return;
      // Another deployment's saves are not this one's: what this tab knew of the one left is
      // kept with its SDK instance (the reader pool keeps that instance for a drive gone back to),
      // and the one shown now gets its own back, or nothing.
      if (left) {
        memory.set(left, {
          watched: new Set(watched),
          finals: new Map(finals),
          tracked: new Map(tracked),
          drafts: new Map(drafts),
          unconfirmed: unconfirmed.get(),
        });
      }
      const back = efs ? memory.get(efs) : undefined;
      watched.clear();
      finals.clear();
      tracked.clear();
      drafts.clear();
      for (const id of back?.watched ?? []) watched.add(id);
      for (const [id, p] of back?.finals ?? []) finals.set(id, p);
      for (const [id, t] of back?.tracked ?? []) tracked.set(id, t);
      for (const [id, d] of back?.drafts ?? []) drafts.set(id, d);
      unconfirmed.set(back?.unconfirmed ?? []);
      setElsewhere([]);
      setContents(new Map());
      advisories.set(new Map());
      open = [];
      checked.set(false);
      if (efs) check(efs);
      else {
        run?.dispose();
        if (timer !== undefined) clearTimeout(timer);
        current.set({ status: 'IDLE' });
        finished = started;
        lastResult = 'failed';
        settleWaiters();
      }
    });
  });

  return {
    state: current,
    checked,
    reopening,
    later,
    putOff(sequenceId) {
      const id = sequenceId.toLowerCase();
      if (!later.get().has(id)) later.set(new Set([...later.get(), id]));
    },
    refresh({ settle = true, timeoutMs = 15_000 } = {}) {
      if (!active) return Promise.resolve<CheckResult>('failed');
      check(active, settle);
      const at = started;
      return new Promise<CheckResult>((resolve) => {
        const timeout = setTimeout(() => resolve('timeout'), timeoutMs);
        waiters.push({
          at,
          resolve: (r) => {
            clearTimeout(timeout);
            resolve(r);
          },
        });
        settleWaiters();
      });
    },
    unconfirmed,
    elsewhere,
    contents,
    started: startedAt,
    advisories,
    checkLater(sequenceId) {
      const id = sequenceId?.toLowerCase();
      if (id) for (const a of advances) if (a.ids.has(id)) a.busy = true;
      if (active) armLater(active);
    },
    async contentOf(parts) {
      const { actionsHash } = await loadActions();
      return saveContent(parts, actionsHash);
    },
    markUnconfirmed(u) {
      unconfirmed.set([...unconfirmed.get(), u]);
      if (u.sequenceId) {
        watched.add(u.sequenceId);
        seenIds.add(u.sequenceId.toLowerCase());
      }
    },
    track(progress, draft) {
      const efs = active;
      if (!efs) return;
      const id = progress.sequenceId;
      tracked.set(id, { progress, at: ++generation });
      watched.add(id);
      seenIds.add(id.toLowerCase());
      if (draft) drafts.set(id, draft);
      open = open.filter((p) => p.sequenceId !== id);
      if (needsAttention(progress)) open = [progress, ...open];
      else if (progress.state === 'COMPLETE') finals.set(id, progress);
      else forget(id);
      publish();
      schedule(efs);
    },
    dismiss(sequenceId) {
      finals.delete(sequenceId);
      if (!open.some((p) => p.sequenceId === sequenceId)) forget(sequenceId);
      publish();
    },
    draftOf: (sequenceId) => drafts.get(sequenceId),
    async advance(sequenceId, work) {
      // Claimed before anything is awaited: from here no check starts a reconcile of this save.
      const claim: Advance = {
        ids: new Set(sequenceId ? [sequenceId.toLowerCase()] : []),
        skipped: false,
        busy: false,
      };
      if (!sequenceId) claim.before = new Set(seenIds);
      advances.add(claim);
      try {
        // A reconcile already begun can't be stopped before its write: wait for it to settle.
        // Bounded as the reconcile is (each chain read times out; no settle wait), except by a
        // journal held open, which holds this press's own journal access the same way.
        const id = sequenceId?.toLowerCase();
        while (id !== undefined && reconciling.has(id)) await reconciling.get(id);
        const result = await work((known) => {
          claim.ids.add(known.toLowerCase());
          seenIds.add(known.toLowerCase());
          claim.before = undefined;
        });
        if (isBusy(result)) claim.busy = true;
        return result;
      } finally {
        advances.delete(claim);
        const efs = active;
        if (claim.busy) {
          // Another call owns the save: the normal timer checks it again (armed if none is),
          // never at once, which would only meet that owner again.
          if (efs) armLater(efs);
        } else if (claim.skipped && efs) {
          // A check left this save alone meanwhile: check again now, whatever timer is armed (or
          // none, for a save shown as waiting for the person). Never a resume.
          setTimeout(() => {
            if (!scope.signal.aborted && active === efs) check(efs);
          }, 0);
        }
      }
    },
    reopen(draft) {
      reopening.set(draft);
    },
    takeReopen(link) {
      const draft = reopening.get();
      if (!draft || draft.link !== link) return undefined;
      reopening.set(undefined);
      return draft;
    },
  };
}
