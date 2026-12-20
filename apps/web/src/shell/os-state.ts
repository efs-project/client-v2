// Session state for one tab: created by boot, passed explicitly, disposed with its scope.
// There is deliberately no module-level instance (no Kernel singleton).

import type { OsRoute } from '../boot/route.ts';
import { type Appearance, applyAppearance, mirrorAppearance } from '../platform/appearance.ts';
import type { OwnerScope } from '../platform/scope.ts';
import type { ConfigRead, SettingsIssue, UserSettings } from '../platform/settings/model.ts';
import type { SaveResult, SettingsStore } from '../platform/settings/store.ts';
import { effect } from '../state/effect.ts';
import { computed, type Signal, state } from '../state/signals.ts';
import { type NetworkState, networkState } from './network-state.ts';

export interface SettingsInfo {
  /** False when the browser refused storage: changes last only for this tab. */
  readonly persistent: boolean;
  /** True when stored settings come from a newer client version; this one won't overwrite them. */
  readonly readOnly: boolean;
  /** True on a shared IPFS path gateway: other sites share this origin, so nothing is stored. */
  readonly sharedGateway?: boolean;
  readonly issues: readonly SettingsIssue[];
}

export interface OsState {
  readonly settings: Signal.State<UserSettings>;
  readonly settingsInfo: Signal.State<SettingsInfo>;
  readonly config: Signal.State<ConfigRead>;
  readonly route: Signal.State<OsRoute>;
  readonly prefersDark: Signal.State<boolean>;
  readonly network: Signal.Computed<NetworkState>;
  readonly appearance: Signal.Computed<Appearance>;
  /**
   * Apply a change with compare-and-set. The tab's own calls run one at a time, each `change`
   * given the settings the call before it left, so two quick saves never conflict with each
   * other. On CONFLICT (another tab saved) the latest settings are loaded instead.
   */
  updateSettings(change: (current: UserSettings) => UserSettings): Promise<SaveResult>;
  /**
   * updateSettings for a change that may be refused when it runs: `change` returning undefined
   * writes nothing (no new revision; an unchanged record returned would still be written as one)
   * and resolves NOT_WRITTEN. The lens edits' path (lens-edits.ts, Issue 228).
   */
  updateSettingsOrRefuse(
    change: (current: UserSettings) => UserSettings | undefined,
  ): Promise<SaveResult | { readonly status: 'NOT_WRITTEN' }>;
}

export interface OsStateInput {
  readonly store: SettingsStore;
  readonly settings: UserSettings;
  readonly settingsInfo: SettingsInfo;
  readonly config: ConfigRead;
  readonly route: OsRoute;
  readonly prefersDark: boolean;
  readonly root: HTMLElement;
}

export function createOsState(input: OsStateInput, scope: OwnerScope): OsState {
  const settings = state(input.settings);
  const settingsInfo = state(input.settingsInfo);
  const config = state(input.config);
  const route = state(input.route);
  const prefersDark = state(input.prefersDark);
  const network = computed(() => {
    const now = route.get();
    return networkState(config.get(), settings.get(), now);
  });
  const appearance = computed<Appearance>(() => {
    const { mode, theme, animatedBackground } = settings.get().appearance;
    return { mode, theme, animatedBackground };
  });

  // The appearance classes on <html> always follow the settings and the system preference.
  effect(scope, () => {
    applyAppearance(input.root, appearance.get(), prefersDark.get());
  });

  const reload = async () => {
    const snapshot = await input.store.load();
    if (snapshot.read.status === 'INVALID') return;
    settings.set(snapshot.read.settings);
    settingsInfo.set({
      persistent: snapshot.persistent,
      readOnly: snapshot.read.status === 'NEWER',
      issues: snapshot.read.status === 'OK' ? snapshot.read.issues : [],
      // Fixed for the tab: a reload never makes a shared gateway origin safe to store on.
      ...(input.settingsInfo.sharedGateway ? { sharedGateway: true } : {}),
    });
  };

  // The tab's saves and reloads, in order: each starts when the one before it settles (failed or
  // not), so a change always builds on what the last save or reload left in `settings`.
  let queue: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task);
    queue = run.catch(() => undefined);
    return run;
  };

  input.store.onExternalChange(() => void enqueue(reload).catch(() => undefined), scope.signal);

  const save = (
    change: (current: UserSettings) => UserSettings | undefined,
  ): Promise<SaveResult | { readonly status: 'NOT_WRITTEN' }> =>
    enqueue(async () => {
      if (settingsInfo.get().readOnly) return { status: 'READ_ONLY' } as const;
      const next = change(settings.get());
      if (next === undefined) return { status: 'NOT_WRITTEN' } as const;
      const result = await input.store.save(next);
      if (result.status === 'SAVED') {
        settings.set(result.settings);
        // Not on a shared gateway origin: other sites there share localStorage.
        if (!settingsInfo.get().sharedGateway) mirrorAppearance(result.settings.appearance);
      } else if (result.status === 'CONFLICT') {
        await reload();
      }
      return result;
    });

  return {
    settings,
    settingsInfo,
    config,
    route,
    prefersDark,
    network,
    appearance,
    updateSettings(change) {
      return save(change) as Promise<SaveResult>;
    },
    updateSettingsOrRefuse: save,
  };
}
