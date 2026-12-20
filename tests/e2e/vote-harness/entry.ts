// The vote press test page's script (poll-press.spec.ts): the client's own poll element
// (apps/files/poll.ts), unchanged, on a stand-in host, with the SDK's Biomapper integration
// replaced by one poll in memory (sdk-biomapper-stub.ts). The claim store is the real one
// (IndexedDB, and its BroadcastChannel to the site's other tabs). Built for the test only; never
// shipped.

import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/button/button.js';
import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/callout/callout.js';
import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/details/details.js';
import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/dialog/dialog.js';
import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/spinner/spinner.js';
import { EfsFilesPoll } from '../../../apps/web/src/apps/files/poll.ts';
import { attemptId, browserClaims, claimKey } from '../../../apps/web/src/apps/files/vote-claim.ts';
import { state } from '../../../apps/web/src/state/signals.ts';
import { loadTranslator } from '../../../apps/web/src/ui/i18n.ts';
import * as stub from './sdk-biomapper-stub.ts';

export const ME = '0x70997970c51812dc3a010c7d01b50e0d17dc79c8';
export const OTHER = '0x90f79bf6eb2c4f870365e785982e1f101e93b906';

const availability = state<{ status: string }>({ status: 'READY' });
const readingAccount = state<string | undefined>(ME);
const wallet = state<{ account: string; chainId: number } | undefined>({
  account: ME,
  chainId: 31337,
});
let walletAsks = 0;
const provider = {
  request: async () => {
    throw new Error('the vote harness has no wallet');
  },
};

const NETWORK = {
  status: 'READY',
  network: {
    definition: {
      chainId: 31337,
      label: 'Local test',
      testnet: true,
      nativeCurrency: { symbol: 'ETH' },
    },
  },
};
const network = state<object>(NETWORK);

function makeHost(translator: Awaited<ReturnType<typeof loadTranslator>>) {
  return {
    translator,
    network,
    location: state({ kind: 'none' }),
    names: state({ of: () => ({ name: undefined }) }),
    openLink: () => undefined,
    saving: {
      availability,
      readingAccount,
      wallet,
      hosting: { shared: false },
      requestWallet: () => {
        walletAsks++;
      },
      callWallet: () => {
        const w = wallet.get();
        return w && availability.get().status === 'READY'
          ? { provider, account: w.account }
          : undefined;
      },
      walletOn: (chainId: number) => {
        const w = wallet.get();
        return w && w.chainId === chainId ? { provider, account: w.account } : undefined;
      },
    },
  };
}

/** The place's shared poll read, as poll-counts.ts offers it: held, told, offered; no rows here. */
const counts = {
  hold: () => () => undefined,
  note: () => undefined,
  offer: () => undefined,
};

const efs = {
  deployment: { chainId: 31337, realmId: `0x${'ee'.repeat(32)}`, ledger: `0x${'1e'.repeat(20)}` },
  lens: { displayOf: () => undefined },
};

let el: EfsFilesPoll | undefined;

async function mount(): Promise<void> {
  if (!customElements.get('efs-files-poll')) customElements.define('efs-files-poll', EfsFilesPoll);
  const translator = await loadTranslator('en');
  el = document.createElement('efs-files-poll') as EfsFilesPoll;
  el.host = makeHost(translator) as never;
  el.efs = efs as never;
  el.file = { subject: 'poll-a' } as never;
  el.name = 'theme.poll.json';
  el.counts = counts as never;
  el.lens = { principals: ['0x01'] } as never;
  document.getElementById('body')?.append(el);
}

function element(): EfsFilesPoll {
  if (!el) throw new Error('not mounted');
  return el;
}

/**
 * Presses `selector` (a Vote or Take-back button as drawn now) the moment the poll's next read
 * lands: inside the read's own settle, after the view is replaced and before the panel draws
 * again. That is the window between the draw and the handler. Then starts that read (a return).
 */
function pressOnNextRead(selector: string): void {
  const button = element().querySelector<HTMLElement>(selector);
  if (!button) throw new Error(`no ${selector}`);
  // The spec waits for the button to be enabled first; press() can't reach this window.
  document.addEventListener('efs-poll-read', () => button.click(), { once: true }); // press-raw: inside the read's settle
  element().readAgain();
}

/** The same, with no read: what the handler sees when the press lands right after `change`. */
function pressRightAfter(selector: string, change: () => void): void {
  const button = element().querySelector<HTMLElement>(selector);
  if (!button) throw new Error(`no ${selector}`);
  change();
  button.click(); // press-raw: right after the change, before the panel draws again
}

/** Another tab's claim on a vote here, taken through this site's real claim store. */
async function claimElsewhere(account = ME): Promise<string> {
  const store = browserClaims(window);
  const key = claimKey(31337, stub.COUNTER, stub.POLL_ID, account);
  return store.take(
    key,
    {
      v: 1,
      id: attemptId((b) => crypto.getRandomValues(b)),
      at: Date.now(),
      status: 'asked',
      choice: 0,
      floor: '11',
    },
    10n,
  );
}

const harness = {
  mount,
  world: stub.world,
  calls: stub.calls,
  hold: stub.hold,
  release: stub.release,
  holdOpen: stub.holdOpen,
  releaseOpen: stub.releaseOpen,
  /** Whether each plan was made from the poll shown when it was made (the last one opened). */
  plannedFrom: () => stub.seen.planned.map((p) => p === stub.seen.opened),
  walletAsks: () => walletAsks,
  setAccount(account: string | undefined) {
    readingAccount.set(account);
    wallet.set(account ? { account, chainId: 31337 } : undefined);
  },
  setAvailability(status: string) {
    availability.set({ status });
  },
  /** Another poll at the place (the person moved on). */
  openOther() {
    element().file = { subject: 'poll-b' } as never;
  },
  /** A read of the whole poll for a reason of the page's own (a Lens edit): not a return. */
  readFull() {
    element().lens = { principals: ['0x01', '0x02'] } as never;
  },
  dropCounts() {
    element().counts = undefined;
  },
  /**
   * The element handed an SDK for another deployment (another ledger; the same file, account and
   * count network), with no read of its own: what a parent passing a new session would do.
   */
  switchDeployment() {
    const now = element().efs as unknown as typeof efs;
    element().efs = {
      ...now,
      deployment: { ...now.deployment, ledger: `0x${'2e'.repeat(20)}` },
    } as never;
  },
  /** The element handed back the SDK it was mounted with (the first deployment). */
  restoreDeployment() {
    element().efs = efs as never;
  },
  /** The network in view with no definition to name (no label known). */
  unnamedNetwork() {
    network.set({ status: 'NONE' });
  },
  updateComplete: () => element().updateComplete.then(() => undefined),
  pressOnNextRead,
  pressRightAfter,
  claimElsewhere,
  readAgain: () => element().readAgain(),
};

declare global {
  interface Window {
    efsVote: typeof harness;
  }
}

window.efsVote = harness;
document.documentElement.dataset.harness = 'ready';
