// Settings → Data → "Hidden warnings" (client issue 188): the discarded-attempt warnings the person
// hid (advisory-hide.ts), for the connected account on the network in view, each with "Turn back
// on". Read from the SDK's advisory alone (writer.discardAdvisory: one local journal read, no
// prompt, no chain read), only while Settings is open, and only for the connected account: never
// another account's records, and never a guess when no wallet is connected.

import type { DiscardAdvisory, EfsWriter } from '@efs/sdk/actions';
import type { WriterAvailability } from './writer-state.ts';

export type HiddenView =
  /** A shared IPFS path gateway: no journal, so nothing to list (the section isn't drawn). */
  | { readonly kind: 'off' }
  /** No wallet connected: connecting shows this account's hidden warnings. */
  | { readonly kind: 'no-wallet' }
  /** The wallet is on another network: the journal is read for this one only. */
  | { readonly kind: 'wrong-chain' }
  /** No verified session, or the journal couldn't be read. */
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly account: string; readonly advisory: DiscardAdvisory };

/** What the section says before any read; undefined when the account can be read (READY). */
export function hiddenBefore(a: WriterAvailability): HiddenView | undefined {
  switch (a.status) {
    case 'SHARED_GATEWAY':
      return { kind: 'off' };
    case 'NO_WALLET':
      return { kind: 'no-wallet' };
    case 'WRONG_CHAIN':
      return { kind: 'wrong-chain' };
    case 'NO_SESSION':
      return { kind: 'unavailable' };
    case 'READY':
      return undefined;
  }
}

/** What one read is for: the connected account on one network. A change means a new read. */
export function hiddenKey(a: WriterAvailability, network: string | undefined): string | undefined {
  return a.status === 'READY' ? `${a.account.toLowerCase()}@${network ?? ''}` : undefined;
}

/** The read: the writer's advisory for its account, or unavailable (no writer, UNREAD). */
export async function readHidden(
  writer: Pick<EfsWriter, 'discardAdvisory'> | undefined,
  account: string,
): Promise<HiddenView> {
  if (writer === undefined) return { kind: 'unavailable' };
  const advisory = await writer.discardAdvisory().catch(() => undefined);
  if (advisory === undefined || advisory.risk === 'UNREAD') return { kind: 'unavailable' };
  return { kind: 'ready', account, advisory };
}
