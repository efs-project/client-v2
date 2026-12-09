// Getting the wallet onto the chain a poll is counted on, before a vote is sent there (poll.ts):
// as it is, or after asking it to switch (one prompt), and to add the chain first when it doesn't
// know it (one more). Kept apart from the element so each outcome is tested with a fake host.

import type { SavingHost } from '../../shell/apps.ts';
import type { CallWallet } from '../../shell/writer-state.ts';
import type { MessageId } from '../../ui/i18n.ts';
import type { Elsewhere } from './poll-model.ts';

/**
 * How long a wallet that accepted the switch has to say it is on the new chain (chainChanged).
 * It starts only after the wallet answered, so a person slow to approve is never cut off: this
 * waits for the event a wallet sends a moment after its answer. 10 s is far past any wallet seen
 * (MetaMask, Rabby, the dev wallet: under 1 s); past it, the vote is not sent and that is said.
 */
export const SWITCH_WAIT_MS = 10_000;
/** How often the wallet's chain is looked at while waiting: short beside a person, cheap (a signal read). */
export const SWITCH_STEP_MS = 100;

export type SwitchHost = Pick<SavingHost, 'walletOn' | 'switchWallet' | 'addWalletChain'>;

export type ToCountChain =
  | { readonly status: 'ON'; readonly wallet: CallWallet }
  /** The person moved on (another folder, the poll closed) while the wallet was asked: say nothing. */
  | { readonly status: 'GONE' }
  | {
      readonly status: 'SAID';
      readonly message: MessageId;
      readonly values: { readonly network: string };
    };

export interface ToCountChainOptions {
  /** Whether the poll this was asked for is still the one shown. */
  readonly still: () => boolean;
  /** Called once, just before the wallet is asked to switch. */
  readonly onSwitching?: () => void;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly waitMs?: number;
  readonly stepMs?: number;
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function walletOnCountChain(
  host: SwitchHost,
  elsewhere: Elsewhere,
  o: ToCountChainOptions,
): Promise<ToCountChain> {
  const now = host.walletOn(elsewhere.chainId);
  if (now) return { status: 'ON', wallet: now };
  const said = (message: MessageId): ToCountChain =>
    o.still()
      ? { status: 'SAID', message, values: { network: elsewhere.network } }
      : { status: 'GONE' };
  if (!o.still()) return { status: 'GONE' };
  o.onSwitching?.();
  let r = await host.switchWallet(elsewhere.chainId);
  let added = false;
  if (o.still() && r === 'UNKNOWN_CHAIN' && elsewhere.add) {
    added = true;
    r = await host.addWalletChain(elsewhere.add);
  }
  if (!o.still()) return { status: 'GONE' };
  switch (r) {
    case 'SWITCHED': {
      const sleep = o.sleep ?? pause;
      const wait = o.waitMs ?? SWITCH_WAIT_MS;
      const step = o.stepMs ?? SWITCH_STEP_MS;
      // A switch is told through chainChanged: wait a moment for it, never assume it.
      for (let waited = 0; ; waited += step) {
        if (!o.still()) return { status: 'GONE' };
        const on = host.walletOn(elsewhere.chainId);
        if (on) return { status: 'ON', wallet: on };
        if (waited >= wait) return said('files.poll.notSwitched');
        await sleep(step);
      }
    }
    case 'PENDING':
      return said('files.poll.switchPending');
    case 'UNKNOWN_CHAIN':
      return said('files.poll.unknownNetwork');
    default:
      return said(added ? 'files.poll.notAdded' : 'files.poll.notSwitched');
  }
}
