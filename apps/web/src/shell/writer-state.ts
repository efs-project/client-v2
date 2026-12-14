// The tab's writer: the SDK's write lifecycle for the connected account, created only when the
// person saves. It needs a verified reader session (reads and writes share one pinned SDK
// instance), a connected wallet, and the wallet on the network in view. The journal is the SDK's
// IndexedDB one, which creates storage only at the first real submission.

import type { Address } from '@efs/sdk';
import type { EfsWriter } from '@efs/sdk/actions';
import type { Eip1193Provider } from '../platform/wallet/discovery.ts';
import { computed, type ReadonlySignal, state } from '../state/signals.ts';
import type { NetworkState } from './network-state.ts';
import { type ReaderState, verifiedEfs } from './reader-state.ts';
import { guardWriter } from './save-guard.ts';
import type { WalletState } from './wallet-state.ts';

export type WriterAvailability =
  /** Served from a shared IPFS path gateway: saving is off (docs/design/offline-brief.md §2). */
  | { readonly status: 'SHARED_GATEWAY' }
  /** No verified reader session: nothing can be saved. */
  | { readonly status: 'NO_SESSION' }
  | { readonly status: 'NO_WALLET' }
  | { readonly status: 'WRONG_CHAIN'; readonly wanted: number; readonly actual: number }
  | { readonly status: 'READY'; readonly account: string };

/** The connected wallet, for one plain call the person reviewed (a vote): see SavingHost. */
export interface CallWallet {
  readonly provider: Eip1193Provider;
  readonly account: string;
}

export interface WriterSession {
  /** Whether a save can go now, and if not, why. About saving only, never about who is reading. */
  readonly availability: ReadonlySignal<WriterAvailability>;
  /**
   * Who is reading: the connected account, whatever network the wallet is on (PM 2026-12-11: only
   * a save needs the wallet on the files network). Undefined with no wallet connected, and on a
   * shared IPFS path gateway (never a wallet there). Every read that puts "you" first, and every
   * "yours", keys on this, so a wallet switching networks (to vote on a poll counted elsewhere)
   * never changes who the app reads as.
   */
  readonly readingAccount: ReadonlySignal<string | undefined>;
  /**
   * Whether the SDK's journal coordinates saves across this site's tabs (its `crossContext`: Web
   * Locks): undefined until the journal module has loaded, never on a shared gateway. False means
   * no save is sent here (save-guard.ts); reading and earlier saves stay available.
   */
  readonly crossContext: ReadonlySignal<boolean | undefined>;
  /**
   * The writer for the connected account, created on first use; undefined unless READY. Its sends
   * (send, run, runSequence, resume) are refused unless its own journal's `crossContext` is true.
   */
  writer(): Promise<EfsWriter | undefined>;
  /** The connected wallet and account; undefined unless READY. */
  callWallet(): CallWallet | undefined;
}

type ActionsModule = typeof import('@efs/sdk/actions');
type JournalModule = typeof import('@efs/sdk/web/journal');

export interface WriterSessionOptions {
  readonly loadActions?: () => Promise<ActionsModule>;
  readonly loadJournal?: () => Promise<JournalModule>;
  /** True on a shared IPFS path gateway: never a writer. */
  readonly sharedGateway?: boolean;
}

export function createWriterSession(
  reader: ReadonlySignal<ReaderState>,
  wallet: ReadonlySignal<WalletState>,
  network: ReadonlySignal<NetworkState>,
  {
    loadActions = () => import('@efs/sdk/actions'),
    loadJournal = () => import('@efs/sdk/web/journal'),
    sharedGateway = false,
  }: WriterSessionOptions = {},
): WriterSession {
  const availability = computed<WriterAvailability>(() => {
    if (sharedGateway) return { status: 'SHARED_GATEWAY' };
    if (!verifiedEfs(reader.get())) return { status: 'NO_SESSION' };
    const w = wallet.get();
    if (w.status !== 'CONNECTED') return { status: 'NO_WALLET' };
    const n = network.get();
    const wanted = 'network' in n ? n.network.definition.chainId : undefined;
    if (wanted !== undefined && wanted !== w.chainId) {
      return { status: 'WRONG_CHAIN', wanted, actual: w.chainId };
    }
    return { status: 'READY', account: w.account };
  });

  // A string: a network switch with the same account is no change, so nothing reads again. Equal
  // ignoring case is no change either (a wallet may report the address checksummed one time and
  // lowercase the next): the signal keeps the form it first had and notifies no one. Kept, not
  // lowercased, so nothing that shows it changes how it looks; the writer signs with w.account.
  const readingAccount = computed<string | undefined>(
    () => {
      if (sharedGateway) return undefined;
      const w = wallet.get();
      return w.status === 'CONNECTED' ? w.account : undefined;
    },
    { equals: (a, b) => a?.toLowerCase() === b?.toLowerCase() },
  );

  // Read from the SDK's journal itself, as soon as its module loads (creating one writes nothing),
  // so a review can say so before the press; every writer's own journal says it again.
  const crossContext = state<boolean | undefined>(undefined);
  if (!sharedGateway) {
    loadJournal()
      .then(({ indexedDbJournal }) => {
        const probe = indexedDbJournal();
        if (crossContext.get() === undefined) crossContext.set(probe.crossContext === true);
        probe.close();
      })
      .catch((error: unknown) => console.error(error));
  }

  let cached:
    | { efs: object; provider: object; account: string; writer: Promise<EfsWriter> }
    | undefined;

  return {
    availability,
    readingAccount,
    crossContext,
    callWallet() {
      const w = wallet.get();
      if (w.status !== 'CONNECTED' || availability.get().status !== 'READY') return undefined;
      return { provider: w.option.provider, account: w.account };
    },
    async writer() {
      const efs = verifiedEfs(reader.get());
      const w = wallet.get();
      if (!efs || w.status !== 'CONNECTED' || availability.get().status !== 'READY')
        return undefined;
      // One writer per (SDK instance, wallet provider, account): any change makes a new one.
      if (
        cached &&
        cached.efs === efs &&
        cached.provider === w.option.provider &&
        cached.account === w.account
      ) {
        return cached.writer;
      }
      const writer = (async () => {
        const [{ createWriter }, { indexedDbJournal }] = await Promise.all([
          loadActions(),
          loadJournal(),
        ]);
        const journal = indexedDbJournal();
        const shared = journal.crossContext === true;
        crossContext.set(shared);
        // The account named explicitly: the writer signs as exactly the account shown and cached
        // on, never whatever the wallet lists first later. Its sends go only where its own journal
        // coordinates them across tabs (save-guard.ts): the one gate every caller passes.
        return guardWriter(
          await createWriter(efs, {
            authorizer: {
              kind: 'eip1193',
              profile: 'direct',
              provider: w.option.provider,
              account: w.account as Address,
            },
            journal,
          }),
          () => shared,
        );
      })();
      cached = { efs, provider: w.option.provider, account: w.account, writer };
      try {
        return await writer;
      } catch (error) {
        cached = undefined;
        throw error;
      }
    },
  };
}
