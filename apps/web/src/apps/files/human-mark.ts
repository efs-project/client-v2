// The verified-human mark beside a person's name (its view: human-mark-view.ts): Humanode's Biomapper says the account is one
// unique human (the SDK's isUniqueHuman), read on a poll's count chain, in the poll's generation,
// through the poll's own count reader (poll.ts): never a second way to a chain.
//
// - Shown only where the poll's gate is VERIFIED_HUMANS. That label is the SDK's (openPoll, R1:
//   only for the pinned counter, gate and BiomapperLog on a node that is not anvil or Hardhat), and
//   it is the same check that names the poll's gate in the page (gateCopy). isUniqueHuman itself
//   refuses no node, so a local or dev chain would answer UNIQUE for anyone its stand-in log
//   names: without that label there is no source, and no mark, ever.
// - Only "verified" is ever shown. NOT_UNIQUE, a failed or UNKNOWN read and an aborted one all
//   show nothing, and nothing ever says "not verified": absence says nothing.
// - Cached per count chain, generation and address (humanMarkKey): never shared across chains.
//   Only UNIQUE is kept for good. NOT_UNIQUE is treated like a failed read (PM 2026-12-10): the
//   account may verify in another tab meanwhile, and "Check again" then lets it vote, so its mark
//   must be able to come without a reload. Neither is tried again for the scope that saw it (no
//   read per render); both are tried again for a new one (the next poll read or re-read).
// - Lazy: a read starts only when a name is rendered with its mark. The names rendered in one turn
//   are read together, each address once (the SDK checks one account a call: they go out at once).
// - Each read belongs to the scopes waiting for it: it is aborted once all of them are.

import type { Address, Efs } from '@efs/sdk';
import type { CountReader, OpenedPoll, UniqueHumanResult } from '@efs/sdk/integrations/biomapper';
import { type ReadonlySignal, type Signal, state } from '../../state/signals.ts';
import type { BiomapperModule } from './poll-model.ts';

export type HumanMark = 'verified';

/** Where marks are read: a VERIFIED_HUMANS poll's count chain and generation. */
export interface HumanSource {
  readonly efs: Efs;
  /** The chain the poll is counted on (the files chain itself, or a count network). */
  readonly chainId: number;
  /** The poll's generation (its scope), as its gate label says. */
  readonly generation: bigint;
  /** The poll's count reader, when it is counted on another chain than the files chain. */
  readonly reader?: CountReader;
  /** The count chain as the page names it (countNetworkName): said in the mark's title. */
  readonly network: string;
}

/**
 * The source for marks beside a poll's people: only for a VERIFIED_HUMANS gate, so never on a
 * local chain or behind a TEST, custom or unknown gate.
 */
export function humanSourceOf(
  efs: Efs,
  poll: Pick<OpenedPoll, 'gate' | 'countChain'>,
  reader: CountReader | undefined,
  network: string,
): HumanSource | undefined {
  const gate = poll.gate;
  if (gate.label !== 'VERIFIED_HUMANS') return undefined;
  return {
    efs,
    chainId: poll.countChain.chainId,
    generation: gate.generation,
    network,
    ...(reader ? { reader } : {}),
  };
}

/** The cache key: the count chain, the generation and the address (lowercase). */
export const humanMarkKey = (s: Pick<HumanSource, 'chainId' | 'generation'>, account: string) =>
  `${s.chainId}:${s.generation}:${account.toLowerCase()}`;

/** One account's check: the SDK's status. May throw (a misuse): that is no mark. */
export type HumanCheck = (
  source: HumanSource,
  account: Address,
  signal: AbortSignal,
) => Promise<UniqueHumanResult['status']>;

/** The SDK's isUniqueHuman, on the source's count reader when it has one. */
export function sdkHumanCheck(mod: Pick<BiomapperModule, 'isUniqueHuman'>): HumanCheck {
  return async (s, account, signal) =>
    (
      await mod.isUniqueHuman(s.efs, account, s.generation, {
        signal,
        ...(s.reader ? { count: s.reader } : {}),
      })
    ).status;
}

/** A 20-byte address: the only thing Biomapper can have biomapped. */
export const isAccount = (value: string | undefined): value is Address =>
  value !== undefined && /^0x[0-9a-fA-F]{40}$/.test(value);

const ABSENT: ReadonlySignal<HumanMark | undefined> = { get: () => undefined };

interface Entry {
  readonly key: string;
  readonly source: HumanSource;
  readonly account: Address;
  readonly value: Signal.State<HumanMark | undefined>;
  phase: 'queued' | 'reading' | 'done';
  controller?: AbortController;
  /** The scopes waiting for it: the read is aborted once every one of them is. */
  readonly waiting: Set<AbortSignal>;
}

export class HumanMarks {
  readonly #check: HumanCheck;
  readonly #schedule: (flush: () => void) => void;
  readonly #entries = new Map<string, Entry>();
  /** Keys whose read failed while a scope waited: not read again for that scope. */
  readonly #failed = new WeakMap<AbortSignal, Set<string>>();
  #queue: Entry[] = [];
  #scheduled = false;

  /** `schedule`: when the turn's names are read (default: a microtask, after this render). */
  constructor(
    check: HumanCheck,
    schedule: (flush: () => void) => void = (flush) => queueMicrotask(flush),
  ) {
    this.#check = check;
    this.#schedule = schedule;
  }

  /**
   * The mark for `account` read at `source`, for as long as `scope` lasts: undefined until it is
   * read, and for good when it can't be. Not an address (a contract's principal): undefined.
   */
  of(
    source: HumanSource,
    account: string,
    scope: AbortSignal,
  ): ReadonlySignal<HumanMark | undefined> {
    if (!isAccount(account)) return ABSENT;
    const key = humanMarkKey(source, account);
    const entry = this.#entries.get(key);
    if (entry?.phase === 'done') return entry.value;
    if (scope.aborted || this.#failed.get(scope)?.has(key)) return entry?.value ?? ABSENT;
    const e =
      entry ??
      ({
        key,
        source,
        account: account.toLowerCase() as Address,
        value: state<HumanMark | undefined>(undefined),
        phase: 'queued',
        waiting: new Set(),
      } satisfies Entry);
    if (!entry) {
      this.#entries.set(key, e);
      this.#queue.push(e);
      if (!this.#scheduled) {
        this.#scheduled = true;
        this.#schedule(() => this.#flush());
      }
    }
    if (!e.waiting.has(scope)) {
      e.waiting.add(scope);
      scope.addEventListener('abort', () => this.#leave(e, scope), { once: true });
    }
    return e.value;
  }

  /** Every name of the turn, read at once. */
  #flush(): void {
    this.#scheduled = false;
    const batch = this.#queue;
    this.#queue = [];
    for (const e of batch)
      if (e.phase === 'queued' && this.#entries.get(e.key) === e) this.#read(e);
  }

  #read(e: Entry): void {
    const controller = new AbortController();
    e.controller = controller;
    e.phase = 'reading';
    const settle = (status: UniqueHumanResult['status'] | undefined) => {
      if (controller.signal.aborted || this.#entries.get(e.key) !== e) return;
      if (status === 'UNIQUE') {
        e.phase = 'done';
        e.waiting.clear();
        e.value.set('verified');
        return;
      }
      // NOT_UNIQUE, UNKNOWN or a throw: no mark, and no read again for the scopes that saw it; a
      // new scope reads again (NOT_UNIQUE can become UNIQUE: the account verifies meanwhile).
      this.#entries.delete(e.key);
      for (const scope of e.waiting) {
        const keys = this.#failed.get(scope) ?? new Set<string>();
        keys.add(e.key);
        this.#failed.set(scope, keys);
      }
      e.waiting.clear();
    };
    this.#check(e.source, e.account, controller.signal).then(settle, () => settle(undefined));
  }

  /** A scope ended: once nobody waits for a read still to come, it is aborted and forgotten. */
  #leave(e: Entry, scope: AbortSignal): void {
    if (!e.waiting.delete(scope) || e.phase === 'done' || e.waiting.size > 0) return;
    e.controller?.abort();
    if (this.#entries.get(e.key) === e) this.#entries.delete(e.key);
  }
}
