// Boot entry. Order: the classic probe has already checked the browser and painted the color
// scheme; here we read local settings and the operator's config, then mount the shell.
// Wallet-free. Writes nothing to storage unless the user saves a setting. Network: only this
// site's static files until an app reads through the selected RPC.

import '../ui/app.css';
import '../ui/cypher-look.css';
import { APPS } from '../apps/registry.ts';
import { accountNamesOf } from '../platform/account-names.ts';
import { followSystemScheme, readMirroredAppearance } from '../platform/appearance.ts';
import { hostingOf } from '../platform/hosting.ts';
import { negotiateLocale } from '../platform/locale.ts';
import { createScope } from '../platform/scope.ts';
import { loadOperatorConfig } from '../platform/settings/config.ts';
import {
  DEFAULT_SETTINGS,
  devAccountsOf,
  effectiveCountNetworks,
  localCountChains,
} from '../platform/settings/model.ts';
import { memorySettingsStore, openSettingsStore } from '../platform/settings/store.ts';
import { registerShellElements } from '../shell/define.ts';
import { chooseDevAccount, defaultCurators } from '../shell/dev-accounts-ui.ts';
import { createDraftStore } from '../shell/drafts.ts';
import { drivesOf } from '../shell/drives.ts';
import { createOsState } from '../shell/os-state.ts';
import { createReaderSession, verifiedEfs } from '../shell/reader-state.ts';
import { createSavesSession } from '../shell/saves-state.ts';
import type { EfsShell } from '../shell/shell.ts';
import {
  createWalletSession,
  type RememberedWallet,
  readRememberedWallet,
} from '../shell/wallet-state.ts';
import { createWriterSession } from '../shell/writer-state.ts';
import { computed } from '../state/signals.ts';
import { AVAILABLE_LOCALES, loadTranslator, PSEUDO_LOCALES, SOURCE_LOCALE } from '../ui/i18n.ts';
import { registerIconLibraries, watchIconSprite } from '../ui/wa/define.ts';
import { guardTooltips } from '../ui/wa/tooltip.ts';
import { parseRoute } from './route.ts';

/** sessionStorage key for this tab's dev persona (local test chain only). */
const DEV_PERSONA_KEY = 'efs-dev-persona';
/** The connection this device remembers, so a reload keeps it (shell/wallet-state.ts). */
const WALLET_KEY = 'efs-wallet';

const root = document.documentElement;

function showUnsupported(reason: string): void {
  root.setAttribute('data-efs-unsupported', reason);
  document.querySelector('efs-shell')?.remove();
  document.getElementById('efs-boot')?.remove();
  const fallback = document.getElementById('efs-unsupported');
  if (fallback) fallback.hidden = false;
  const browserMessage = document.querySelector<HTMLElement>('.efs-unsupported-browser');
  if (browserMessage) browserMessage.hidden = true;
  // Reload this document; a link that differs only by fragment would not reload.
  document.querySelector('.efs-reload')?.setAttribute('href', location.href.split('#')[0] ?? './');
}

async function boot(): Promise<void> {
  if (root.hasAttribute('data-efs-unsupported')) return;
  registerIconLibraries();
  registerShellElements();
  const scope = createScope();
  void watchIconSprite(root, scope.signal);
  // Every wa-tooltip shows only when asked for, so none can take an Escape meant for a dialog.
  guardTooltips(document, scope.signal);

  const locale = negotiateLocale(
    navigator.languages,
    AVAILABLE_LOCALES,
    PSEUDO_LOCALES,
    SOURCE_LOCALE,
  );
  // A shared IPFS path gateway shares this origin with unrelated sites: nothing is stored there
  // (settings last for the tab), and saving is off. Decided from the address alone, before any
  // storage is opened.
  const sharedGateway = hostingOf(location).shared;
  const [translator, store, config] = await Promise.all([
    loadTranslator(locale),
    sharedGateway ? Promise.resolve(memorySettingsStore()) : openSettingsStore(),
    loadOperatorConfig(document.baseURI, scope.signal),
  ]);
  const delivery = config.status === 'OK' ? config.config.delivery : undefined;
  const hosting = hostingOf(location, delivery?.isolatedCopy);
  // Install metadata only on the operator's stable origin: an install anywhere else would be
  // tied to the wrong origin for good (docs/design/offline-brief.md §7).
  if (!hosting.shared && delivery?.stableOrigin === location.origin) {
    const manifest = document.createElement('link');
    manifest.rel = 'manifest';
    manifest.href = 'manifest.webmanifest';
    document.head.append(manifest);
  }
  // An address with no fragment at all opens on the operator's home link, as if it had been
  // typed; the EFS logo links there too, and a typed `#/` still opens the root.
  const home = config.status === 'OK' ? config.config.home : undefined;
  if (home && location.hash === '') history.replaceState(history.state, '', home);
  const snapshot = await store.load().catch(() => undefined);
  const read = snapshot?.read;
  const settings =
    read && read.status !== 'INVALID'
      ? read.settings
      : {
          ...DEFAULT_SETTINGS,
          appearance: readMirroredAppearance() ?? DEFAULT_SETTINGS.appearance,
        };

  root.lang = translator.locale;
  root.dir = translator.dir;

  const os = createOsState(
    {
      store,
      settings,
      settingsInfo: {
        persistent: snapshot?.persistent ?? false,
        readOnly: read?.status === 'NEWER',
        issues: read?.status === 'OK' ? read.issues : read?.status === 'INVALID' ? read.issues : [],
        sharedGateway: hosting.shared,
      },
      config,
      route: parseRoute(new URL(location.href)),
      prefersDark: matchMedia('(prefers-color-scheme: dark)').matches,
      root,
    },
    scope,
  );
  followSystemScheme(scope, (dark) => os.prefersDark.set(dark));
  const onHashChange = () => {
    // In-page anchors (#something, no slash) never change which app or location is open.
    if (location.hash.length > 1 && !location.hash.includes('/')) return;
    os.route.set(parseRoute(new URL(location.href)));
  };
  addEventListener('hashchange', onHashChange);
  scope.defer(() => removeEventListener('hashchange', onHashChange));

  // A stylesheet or module that failed while boot was awaiting has already shown the fallback.
  if (root.hasAttribute('data-efs-unsupported')) {
    scope.dispose();
    return;
  }
  // Opens the SDK (a lazy chunk) only when a usable network is configured; each network visited
  // keeps its pinned session in a small pool, so going back to a drive is instant.
  const reader = createReaderSession(os.network, document.baseURI, scope, {
    publisherLocations: computed(() => os.settings.get().content.publisherLocations),
  });

  const shell = document.createElement('efs-shell') as EfsShell;
  shell.os = os;
  shell.reader = reader;
  // Touches no wallet until the person clicks Connect. On a local test chain whose config names
  // dev accounts, Connect also offers "EFS dev accounts" (loaded then, never at startup).
  const wallet = createWalletSession(scope, {
    devSetup: () => {
      const now = os.network.get();
      if (!('network' in now)) return undefined;
      const dev = devAccountsOf(now.network);
      if (!dev) return undefined;
      const chainId = now.network.definition.chainId;
      const config = os.config.get();
      const others =
        config.status === 'OK'
          ? localCountChains(effectiveCountNetworks(config.config, os.settings.get(), chainId))
          : [];
      return { ...dev, chainId, ...(others.length > 0 ? { otherChains: others } : {}) };
    },
    // The chooser is inert markup (startup): a lazy chunk of its own would split startup's shared
    // modules into a second chunk, and WebKit then can't recover a failed app chunk by reloading.
    chooseDevAccount: (accounts, current) => {
      const now = os.network.get();
      return chooseDevAccount(
        translator,
        accounts,
        current,
        defaultCurators(verifiedEfs(reader.state.get())),
        accountNamesOf('network' in now ? now.network : undefined),
      );
    },
    devCurators: () => defaultCurators(verifiedEfs(reader.state.get())),
    // The persona this tab chose (a local test chain only): per tab, kept across a reload, so
    // two tabs can act as two people. The one storage key outside settings and the save journal,
    // written only when the person picks a dev account; a blocked storage just asks again.
    devPersona: {
      get: () => {
        try {
          return sessionStorage.getItem(DEV_PERSONA_KEY) ?? undefined;
        } catch {
          return undefined;
        }
      },
      set: (address) => {
        try {
          sessionStorage.setItem(DEV_PERSONA_KEY, address);
        } catch {
          // Not kept: the next connect in this tab asks again.
        }
      },
    },
    // Which wallet the person connected (its rdns; for the dev accounts, the persona), kept on
    // this device so a reload keeps them connected: written only when they connect, removed by
    // Disconnect. Never on a shared gateway origin, whose storage other sites share. Nothing is
    // remembered for a visit that never connected, so its boot touches no wallet.
    ...(hosting.shared
      ? {}
      : {
          remembered: {
            get: () => {
              try {
                return readRememberedWallet(localStorage.getItem(WALLET_KEY));
              } catch {
                return undefined;
              }
            },
            set: (value: RememberedWallet) => {
              try {
                localStorage.setItem(WALLET_KEY, JSON.stringify(value));
              } catch {
                // Not kept: a reload asks the person to connect again.
              }
            },
            clear: () => {
              try {
                localStorage.removeItem(WALLET_KEY);
              } catch {
                // Nothing to forget.
              }
            },
          },
        }),
  });
  shell.wallet = wallet;
  // Write code loads only when the person saves, or (wallet-free) when this browser has a save
  // to settle from an earlier visit.
  shell.writer = createWriterSession(reader.state, wallet.state, os.network, {
    sharedGateway: hosting.shared,
  });
  // The other drives' open saves are counted from the journal too ("N open on <chain>"), each
  // through its own SDK instance, never pinned for it.
  shell.saves = createSavesSession(reader.state, scope, {
    enabled: !hosting.shared,
    otherDrives: () =>
      drivesOf(os.config.get(), os.settings.get(), os.network.get())
        .filter((d) => !d.drive.inView)
        .map((d) => ({ id: d.drive.id, efs: (signal) => reader.journalEfs(d.network, signal) })),
  });
  // Unsaved edits, in this tab's memory only.
  shell.drafts = createDraftStore();
  shell.hosting = hosting;
  shell.translator = translator;
  shell.apps = APPS;
  document.getElementById('efs-boot')?.replaceWith(shell);
  root.setAttribute('data-efs-booted', '');
  // Startup budget (tests/e2e/budgets.spec.ts): the shell is on screen.
  performance.mark('efs:booted');
}

boot().catch((error: unknown) => {
  showUnsupported('boot-failed');
  throw error;
});
