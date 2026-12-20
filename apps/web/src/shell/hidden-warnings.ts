// Settings → Data → "Hidden warnings" (client issue 188): the discarded-attempt warnings the person
// hid (advisory-hide.ts), for the connected account on the network in view, each with "Turn back
// on". Read from the SDK's advisory alone (writer.discardAdvisory: one local journal read, no
// prompt, no chain read), only while Settings is open, and only for the connected account: never
// another account's records, and never a guess when no wallet is connected.
//
// Quiet (Codex): the section is drawn only when there is something to show. A guest, the wrong
// network, a shared gateway and a known zero draw nothing. A connected account whose journal can't
// be read draws the short unavailable words, never "none". Once one is turned back on, the section
// stays drawn (at zero, if it was the last) for the rest of that opening.

import type { Hex } from '@efs/sdk';
import type { DiscardAdvisory, EfsWriter } from '@efs/sdk/actions';
import type { MessageId } from '../ui/i18n.ts';
import { type HideDone, hiddenWarnings } from './advisory-hide.ts';
import type { WriterAvailability } from './writer-state.ts';

export type HiddenView =
  /** Nothing to read here (no wallet, the wrong network, a shared gateway): nothing is drawn. */
  | { readonly kind: 'none' }
  /** A read is running: nothing is drawn yet (a known zero draws nothing either). */
  | { readonly kind: 'loading' }
  /** A connected account whose journal couldn't be read: said so, never "none". */
  | { readonly kind: 'unavailable' }
  | { readonly kind: 'ready'; readonly account: string; readonly advisory: DiscardAdvisory };

/**
 * What the section is before any read; undefined when the account can be read (READY).
 * `connected`: a wallet account is connected (the session's readingAccount). Without a verified
 * session the journal can't be read: unavailable when connected, nothing for a guest.
 */
export function hiddenBefore(a: WriterAvailability, connected: boolean): HiddenView | undefined {
  switch (a.status) {
    case 'SHARED_GATEWAY':
    case 'NO_WALLET':
    case 'WRONG_CHAIN':
      return { kind: 'none' };
    case 'NO_SESSION':
      return connected ? { kind: 'unavailable' } : { kind: 'none' };
    case 'READY':
      return undefined;
  }
}

/** What one read is for: the connected account on one network. A change means a new read. */
export function hiddenKey(a: WriterAvailability, network: string | undefined): string | undefined {
  return a.status === 'READY' ? `${a.account.toLowerCase()}@${network ?? ''}` : undefined;
}

/** An advisory read (undefined: it failed) as the section's view: UNREAD is unavailable. */
export function hiddenView(advisory: DiscardAdvisory | undefined, account: string): HiddenView {
  if (advisory === undefined || advisory.risk === 'UNREAD') return { kind: 'unavailable' };
  return { kind: 'ready', account, advisory };
}

/** The read: the writer's advisory for its account, or unavailable (no writer, UNREAD, a throw). */
export async function readHidden(
  writer: Pick<EfsWriter, 'discardAdvisory'> | undefined,
  account: string,
): Promise<HiddenView> {
  if (writer === undefined) return { kind: 'unavailable' };
  return hiddenView(await writer.discardAdvisory().catch(() => undefined), account);
}

/**
 * Whether the section is drawn: when the read can't be done for a connected account, when there
 * are hidden warnings, and, once one was turned back on in this opening (`kept`), at zero too.
 */
export function hiddenDrawn(view: HiddenView, kept: boolean): boolean {
  switch (view.kind) {
    case 'unavailable':
      return true;
    case 'ready':
      return kept || hiddenWarnings(view.advisory).length > 0;
    default:
      return false;
  }
}

/** What the section says after a press, about one attempt (`planId`) or the whole list (none). */
export interface RestoreSaid {
  readonly planId?: Hex;
  readonly id: MessageId;
}

/**
 * After "Turn back on": its answer, and the list read after it. Busy or refused: said, and the list
 * stays. Done: the follow-up read is the list, through hiddenView; one that fails or is UNREAD is
 * unavailable, and said as a failed refresh, never as a refused restore.
 */
export function afterRestore(
  done: HideDone,
  planId: Hex,
  account: string,
): { readonly view?: HiddenView; readonly said?: RestoreSaid } {
  if (done.said !== undefined) return { said: { planId, id: done.said } };
  const view = hiddenView(done.advisory, account);
  return view.kind === 'unavailable'
    ? { view, said: { id: 'settings.data.hidden.relistFailed' } }
    : { view };
}

/**
 * How a "Turn back on" ends, as of the list on screen now (`current`: the account and network it
 * was pressed for). Same list: the view read after it, its words, and focus moved on when it was
 * done. Another account or network meanwhile (Codex): none of those, since they'd be about a list
 * no longer shown (the unscoped "can't be read again" above all), and the new list's own read
 * stands. Either way a done restore lists the saves again (`refresh`): the warning is back on.
 */
export function restoreEnd(
  after: { readonly view?: HiddenView; readonly said?: RestoreSaid },
  current: boolean,
): {
  readonly view?: HiddenView;
  readonly said?: RestoreSaid;
  readonly focus: boolean;
  readonly refresh: boolean;
} {
  const refresh = after.view !== undefined;
  if (!current) return { focus: false, refresh };
  return {
    ...(after.view !== undefined ? { view: after.view } : {}),
    ...(after.said !== undefined ? { said: after.said } : {}),
    focus: refresh,
    refresh,
  };
}
