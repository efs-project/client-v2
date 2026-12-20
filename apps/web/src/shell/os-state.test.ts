import { describe, expect, it } from 'vitest';
import { createScope } from '../platform/scope.ts';
import {
  type ConfigRead,
  DEFAULT_SETTINGS,
  type UserSettings,
} from '../platform/settings/model.ts';
import { memorySettingsStore, type SettingsStore } from '../platform/settings/store.ts';
import { createOsState, type OsStateInput } from './os-state.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

/** Just enough of <html> for applyAppearance. */
function fakeRoot() {
  const classes = new Set<string>();
  return {
    classList: {
      add: (...names: string[]) => {
        for (const n of names) classes.add(n);
      },
      remove: (name: string) => classes.delete(name),
      [Symbol.iterator]: () => classes[Symbol.iterator](),
    },
    style: { colorScheme: '' },
    classes,
  };
}

const CONFIG: ConfigRead = {
  status: 'OK',
  issues: [],
  config: {
    schema: 'efs-config/1',
    networks: [
      {
        id: 'testnet',
        label: 'Testnet',
        chainId: 11155111,
        core: '0xbfe0d63fe8bee7e225ed521756f9aa15f68e03c5',
        deployment: 'deployments/testnet.json',
        release: 'deployments/testnet-release.json',
        rpcs: [{ url: 'https://rpc.example.net/', enabled: true }],
        ipfsGateways: [],
        arweaveGateways: [],
        swarmGateways: [],
      },
    ],
  },
};

function setup(
  store: SettingsStore,
  settings: UserSettings = DEFAULT_SETTINGS,
  readOnly = false,
  sharedGateway = false,
) {
  const root = fakeRoot();
  const scope = createScope();
  const input: OsStateInput = {
    store,
    settings,
    settingsInfo: {
      persistent: false,
      readOnly,
      issues: [],
      ...(sharedGateway ? { sharedGateway } : {}),
    },
    config: CONFIG,
    route: { kind: 'realm', head: undefined, link: '' },
    prefersDark: true,
    root: root as unknown as HTMLElement,
  };
  return { os: createOsState(input, scope), root, scope };
}

/**
 * Wraps a store so each save waits a turn like IndexedDB's does; with `hold` the first save stays
 * open until `release()`, and `failSave: n` makes the n-th save fail without writing.
 */
function heldStore(inner: SettingsStore, options: { hold?: boolean; failSave?: number } = {}) {
  let release = () => {};
  const gate = options.hold
    ? new Promise<void>((resolve) => {
        release = resolve;
      })
    : Promise.resolve();
  let saves = 0;
  const store: SettingsStore & { release(): void } = {
    persistent: inner.persistent,
    load: () => inner.load(),
    async save(next) {
      saves += 1;
      const n = saves;
      await (n === 1 ? gate : tick());
      if (n === options.failSave) return { status: 'FAILED' };
      return inner.save(next);
    },
    onExternalChange: (listener, signal) => inner.onExternalChange(listener, signal),
    release: () => release(),
  };
  return store;
}

describe('createOsState', () => {
  it('applies appearance classes now and whenever settings or the system preference change', async () => {
    const { os, root, scope } = setup(memorySettingsStore());
    expect(root.classes).toContain('wa-dark');
    expect(root.classes).toContain('efs-theme-cypher');
    os.prefersDark.set(false);
    await tick();
    expect(root.classes).toContain('wa-light');
    expect(root.classes).not.toContain('wa-dark');
    await os.updateSettings((s) => ({
      ...s,
      appearance: { mode: 'dark', theme: 'paper', animatedBackground: true },
    }));
    await tick();
    expect(root.classes).toContain('wa-dark');
    expect(root.classes).toContain('efs-theme-paper');
    expect(root.classes).not.toContain('efs-theme-cypher');
    scope.dispose();
  });

  it('saves with compare-and-set and advances the revision', async () => {
    const { os, scope } = setup(memorySettingsStore());
    const result = await os.updateSettings((s) => ({
      ...s,
      appearance: { ...s.appearance, mode: 'light' },
    }));
    expect(result.status).toBe('SAVED');
    expect(os.settings.get().revision).toBe(1);
    expect(os.settings.get().appearance.mode).toBe('light');
    scope.dispose();
  });

  it('a refused change writes nothing: no new revision, NOT_WRITTEN, and the queue goes on (Issue 228)', async () => {
    const store = heldStore(memorySettingsStore());
    const { os, scope } = setup(store);
    const seen: number[] = [];
    const first = os.updateSettings((s) => ({
      ...s,
      appearance: { ...s.appearance, mode: 'light' },
    }));
    const refused = os.updateSettingsOrRefuse((s) => {
      seen.push(s.revision);
      return undefined;
    });
    const after = os.updateSettingsOrRefuse((s) => {
      seen.push(s.revision);
      return { ...s, appearance: { ...s.appearance, mode: 'dark' } };
    });
    expect((await first).status).toBe('SAVED');
    expect(await refused).toEqual({ status: 'NOT_WRITTEN' });
    expect((await after).status).toBe('SAVED');
    // Each change saw the save before it; the refused one made no revision.
    expect(seen).toEqual([1, 1]);
    expect(os.settings.get().revision).toBe(2);
    expect((await store.load()).read).toMatchObject({ settings: { revision: 2 } });
    scope.dispose();
  });

  it('on a conflict, refuses the change and shows what is stored instead', async () => {
    const store = memorySettingsStore();
    const a = setup(store);
    const b = setup(store);
    await a.os.updateSettings((s) => ({
      ...s,
      appearance: { mode: 'light', theme: 'paper', animatedBackground: true },
    }));
    const result = await b.os.updateSettings((s) => ({
      ...s,
      appearance: { mode: 'dark', theme: 'cypher', animatedBackground: true },
    }));
    expect(result.status).toBe('CONFLICT');
    expect(b.os.settings.get().appearance).toEqual({
      mode: 'light',
      theme: 'paper',
      animatedBackground: true,
    });
    expect(b.os.settings.get().revision).toBe(1);
    a.scope.dispose();
    b.scope.dispose();
  });

  it('runs two overlapping changes in turn, so both are stored', async () => {
    const store = memorySettingsStore();
    const { os, scope } = setup(heldStore(store));
    const [mode, theme] = await Promise.all([
      os.updateSettings((s) => ({ ...s, appearance: { ...s.appearance, mode: 'light' } })),
      os.updateSettings((s) => ({ ...s, appearance: { ...s.appearance, theme: 'paper' } })),
    ]);
    expect(mode.status).toBe('SAVED');
    expect(theme.status).toBe('SAVED');
    expect((await store.load()).read).toMatchObject({
      status: 'OK',
      settings: { revision: 2, appearance: { mode: 'light', theme: 'paper' } },
    });
    expect(os.settings.get()).toMatchObject({ revision: 2, appearance: { mode: 'light' } });
    scope.dispose();
  });

  it('gives a change the settings the save before it left, not the tab copy at the call', async () => {
    const store = memorySettingsStore();
    const held = heldStore(store, { hold: true });
    const { os, scope } = setup(held);
    const seen: number[] = [];
    const first = os.updateSettings((s) => {
      seen.push(s.revision);
      return { ...s, appearance: { ...s.appearance, mode: 'light' } };
    });
    const second = os.updateSettings((s) => {
      seen.push(s.revision);
      return { ...s, appearance: { ...s.appearance, mode: 'dark' } };
    });
    await tick();
    // The first save is still open: the second change has not been built yet.
    expect(seen).toEqual([0]);
    held.release();
    expect((await first).status).toBe('SAVED');
    expect((await second).status).toBe('SAVED');
    expect(seen).toEqual([0, 1]);
    expect((await store.load()).read).toMatchObject({
      settings: { revision: 2, appearance: { mode: 'dark' } },
    });
    scope.dispose();
  });

  it('keeps going after a failed save: the next change builds on what is stored', async () => {
    const store = memorySettingsStore();
    const { os, scope } = setup(heldStore(store, { failSave: 2 }));
    const [a, b, c] = await Promise.all([
      os.updateSettings((s) => ({ ...s, appearance: { ...s.appearance, mode: 'light' } })),
      os.updateSettings((s) => ({ ...s, appearance: { ...s.appearance, theme: 'paper' } })),
      os.updateSettings((s) => ({
        ...s,
        appearance: { ...s.appearance, animatedBackground: false },
      })),
    ]);
    expect([a.status, b.status, c.status]).toEqual(['SAVED', 'FAILED', 'SAVED']);
    expect((await store.load()).read).toMatchObject({
      settings: {
        revision: 2,
        appearance: { mode: 'light', theme: 'cypher', animatedBackground: false },
      },
    });
    scope.dispose();
  });

  it('still refuses on a cross-tab conflict; the change queued behind starts from what is stored', async () => {
    const store = memorySettingsStore();
    const a = setup(store);
    const b = setup(store);
    await a.os.updateSettings((s) => ({ ...s, appearance: { ...s.appearance, theme: 'paper' } }));
    const [refused, next] = await Promise.all([
      b.os.updateSettings((s) => ({ ...s, appearance: { ...s.appearance, mode: 'light' } })),
      b.os.updateSettings((s) => ({
        ...s,
        appearance: { ...s.appearance, animatedBackground: false },
      })),
    ]);
    expect(refused.status).toBe('CONFLICT');
    expect(next.status).toBe('SAVED');
    expect((await store.load()).read).toMatchObject({
      settings: {
        revision: 2,
        appearance: { mode: 'system', theme: 'paper', animatedBackground: false },
      },
    });
    a.scope.dispose();
    b.scope.dispose();
  });

  it('keeps the shared-gateway flag through a reload, so a later save still stores nothing', async () => {
    const written: string[] = [];
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: { setItem: (key: string) => written.push(key) },
    });
    try {
      const store = memorySettingsStore();
      const other = setup(store);
      const shared = setup(store, DEFAULT_SETTINGS, false, true);
      await other.os.updateSettings((s) => ({
        ...s,
        appearance: { mode: 'light', theme: 'paper', animatedBackground: true },
      }));
      written.length = 0;
      // The shared tab's copy is behind, so this save conflicts and reloads.
      const refused = await shared.os.updateSettings((s) => ({
        ...s,
        appearance: { mode: 'dark', theme: 'cypher', animatedBackground: true },
      }));
      expect(refused.status).toBe('CONFLICT');
      expect(shared.os.settingsInfo.get().sharedGateway).toBe(true);
      const next = await shared.os.updateSettings((s) => ({
        ...s,
        appearance: { mode: 'dark', theme: 'cypher', animatedBackground: true },
      }));
      expect(next.status).toBe('SAVED');
      expect(written).toEqual([]);
      other.scope.dispose();
      shared.scope.dispose();
    } finally {
      if (saved) Object.defineProperty(globalThis, 'localStorage', saved);
      else delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  });

  it('never writes settings that a newer client version saved', async () => {
    const store = memorySettingsStore();
    const { os, scope } = setup(store, DEFAULT_SETTINGS, true);
    const result = await os.updateSettings((s) => ({
      ...s,
      appearance: { ...s.appearance, mode: 'light' },
    }));
    expect(result.status).toBe('READ_ONLY');
    expect((await store.load()).read).toMatchObject({ status: 'OK', settings: { revision: 0 } });
    scope.dispose();
  });

  it('derives the network the SDK will be handed from config and user overrides', async () => {
    const { os, scope } = setup(memorySettingsStore());
    expect(os.network.get()).toMatchObject({
      status: 'CONFIGURED',
      endpointLabel: 'https://rpc.example.net',
    });
    await os.updateSettings((s) => ({
      ...s,
      network: {
        ...s.network,
        overrides: {
          testnet: {
            rpcs: [
              {
                url: 'http://127.0.0.1:8545/',
                label: 'My node',
                enabled: true,
              },
            ],
          },
        },
      },
    }));
    expect(os.network.get()).toMatchObject({ status: 'CONFIGURED', endpointLabel: 'My node' });
    await os.updateSettings((s) => ({
      ...s,
      network: {
        ...s.network,
        overrides: {
          testnet: {
            rpcs: [
              {
                url: 'http://127.0.0.1:8545/',
                label: 'My node',
                enabled: false,
              },
            ],
          },
        },
      },
    }));
    expect(os.network.get().status).toBe('NO_ENDPOINTS');
    scope.dispose();
  });
});
