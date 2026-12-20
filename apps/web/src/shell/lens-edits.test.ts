// Issue 228's forced orders, through the real OsState queue (createOsState over an in-memory store):
// in each, no stale action changes whose files are read, that is the stored list and the view
// read from it (the person's own list, else this site's).

import { describe, expect, it } from 'vitest';
import { createScope } from '../platform/scope.ts';
import {
  type ConfigRead,
  DEFAULT_SETTINGS,
  type UserSettings,
  withMyLens,
} from '../platform/settings/model.ts';
import { memorySettingsStore, type SettingsStore } from '../platform/settings/store.ts';
import { createLensEdits, type LensEdits } from './lens-edits.ts';
import { ownList } from './lens-state.ts';
import { createOsState, type OsState } from './os-state.ts';

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

const P = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const [P0, P1, P2, P3, P5, P6, P7] = [0, 1, 2, 3, 5, 6, 7].map((n) => P(n + 0x100)) as [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

const network = (id: string, chainId: number, shortName: string) => ({
  id,
  label: id,
  shortName,
  chainId,
  core: '0xbfe0d63fe8bee7e225ed521756f9aa15f68e03c5',
  deployment: `deployments/${id}.json`,
  release: `deployments/${id}-release.json`,
  rpcs: [{ url: 'https://rpc.example.net/', enabled: true }],
  ipfsGateways: [],
  arweaveGateways: [],
  swarmGateways: [],
});

const CONFIG: ConfigRead = {
  status: 'OK',
  issues: [],
  config: {
    schema: 'efs-config/1',
    networks: [network('testnet', 11155111, 'test'), network('othernet', 31337, 'other')],
  },
};

/**
 * A store shared by tabs: a save in one tells the others a turn later, as the BroadcastChannel
 * does (store.ts), and each save waits a turn, as IndexedDB's does.
 */
function sharedStore(initial?: UserSettings) {
  const inner = memorySettingsStore(initial);
  const listeners = new Set<() => void>();
  const handle = (): SettingsStore => {
    let mine: (() => void) | undefined;
    return {
      persistent: false,
      load: () => inner.load(),
      async save(next) {
        await tick();
        const result = await inner.save(next);
        if (result.status === 'SAVED') for (const l of listeners) if (l !== mine) setTimeout(l, 0);
        return result;
      },
      onExternalChange(listener, signal) {
        mine = listener;
        listeners.add(listener);
        signal.addEventListener('abort', () => listeners.delete(listener), { once: true });
      },
    };
  };
  return { handle, read: async () => (await inner.load()).read };
}

/** This site's view per network: what the session gives as siteLens (changeable, for check 5). */
type Site = Record<string, readonly string[]>;

interface Tab {
  readonly os: OsState;
  readonly edits: LensEdits;
  /** The view read on `id`: the person's own list, else this site's. */
  active(id?: string): readonly string[] | undefined;
  /** The person's own list on `id` as this tab last read it (undefined: this site's view). */
  own(id?: string): readonly string[] | undefined;
  go(head: 'test' | 'other'): void;
}

function tab(store: SettingsStore, settings: UserSettings, site: Site): Tab {
  const scope = createScope();
  const classes = new Set<string>();
  const root = {
    classList: {
      add: (...n: string[]) => {
        for (const x of n) classes.add(x);
      },
      remove: (n: string) => classes.delete(n),
      [Symbol.iterator]: () => classes[Symbol.iterator](),
    },
    style: { colorScheme: '' },
  };
  const os = createOsState(
    {
      store,
      settings,
      settingsInfo: { persistent: false, readOnly: false, issues: [] },
      config: CONFIG,
      route: { kind: 'realm', head: undefined, link: '' },
      prefersDark: true,
      root: root as unknown as HTMLElement,
    },
    scope,
  );
  const inView = () => {
    const now = os.network.get();
    return 'network' in now ? now.network.definition : undefined;
  };
  const own = (id = inView()?.id ?? '') => ownList(os.settings.get().network.overrides[id]?.lens);
  const edits = createLensEdits({
    update: (change) => os.updateSettings(change),
    settings: () => os.settings.get(),
    scope: () => {
      const d = inView();
      return d ? { network: d.id, deployment: d.deployment } : undefined;
    },
    deploymentOf: (id) =>
      CONFIG.status === 'OK'
        ? CONFIG.config.networks.find((n) => n.id === id)?.deployment
        : undefined,
    inherited: () => site[inView()?.id ?? ''],
    cap: () => 4,
  });
  return {
    os,
    edits,
    own,
    active: (id = inView()?.id ?? '') => own(id) ?? site[id],
    go: (head) => os.route.set({ kind: 'realm', head, link: '' }),
  };
}

const withLens = (list: readonly string[] | undefined, id = 'testnet') =>
  withMyLens(DEFAULT_SETTINGS, id, list);

/** One tab on its own store, starting from `settings`. */
function oneTab(settings: UserSettings = DEFAULT_SETTINGS, site: Site = siteViews()) {
  const store = memorySettingsStore(settings);
  return { t: tab(store, settings, site), site };
}

function siteViews(): Site {
  return { testnet: [P0], othernet: [P0] };
}

describe('the five forced orders (Issue 228)', () => {
  it.fails('1. two quick adds, the second pressed before the first is saved: both are kept', async () => {
    const { t } = oneTab();
    const [a, b] = await Promise.all([t.edits.add(P5), t.edits.add(P6)]);
    expect([a.status, b.status]).toEqual(['SAVED', 'SAVED']);
    expect(t.own()).toEqual([P0, P5, P6]);
    expect(t.active()).toEqual([P0, P5, P6]);
  });

  it.fails('2. editor opens, a quick add is saved, then the editor saves: refused, the add kept', async () => {
    const { t } = oneTab();
    const base = t.edits.base();
    if (!base) throw new Error('no base');
    expect(base).toMatchObject({ own: false, ids: [P0] });
    await t.edits.add(P5);
    const revision = t.os.settings.get().revision;
    const saved = await t.edits.save(base, [P0, P6]);
    expect(saved).toEqual({
      status: 'STALE',
      current: { scope: base.scope, own: true, ids: [P0, P5] },
    });
    expect(t.own()).toEqual([P0, P5]);
    expect(t.os.settings.get().revision, 'nothing written').toBe(revision);
    // A second Save over the same base is refused again: it never takes the new base silently.
    expect((await t.edits.save(base, [P0, P6])).status).toBe('STALE');
    expect(t.own()).toEqual([P0, P5]);
  });

  it.fails('2b. the same, with the add and the Save both still queued', async () => {
    const { t } = oneTab();
    const base = t.edits.base();
    if (!base) throw new Error('no base');
    const [, saved] = await Promise.all([t.edits.add(P5), t.edits.save(base, [P0, P6])]);
    expect(saved.status).toBe('STALE');
    expect(t.own()).toEqual([P0, P5]);
  });

  it.fails('3. another tab reorders while the editor is open: its Save is refused', async () => {
    const start = withLens([P1, P2, P3]);
    const shared = sharedStore(start);
    const a = tab(shared.handle(), start, siteViews());
    const b = tab(shared.handle(), start, siteViews());
    const base = a.edits.base();
    const otherBase = b.edits.base();
    if (!base || !otherBase) throw new Error('no base');
    expect((await b.edits.save(otherBase, [P2, P1, P3])).status).toBe('SAVED');
    await tick();
    await tick();
    expect(a.own(), 'tab a has read the other tab').toEqual([P2, P1, P3]);
    expect((await a.edits.save(base, [P1, P2])).status).toBe('STALE');
    const stored = await shared.read();
    expect(stored.status === 'OK' && stored.settings.network.overrides.testnet?.lens).toEqual([
      P2,
      P1,
      P3,
    ]);
  });

  it.fails('3b. another tab reorders before an Undo: the Undo is refused, never a guessed place', async () => {
    const start = withLens([P1, P2, P3]);
    const shared = sharedStore(start);
    const a = tab(shared.handle(), start, siteViews());
    const b = tab(shared.handle(), start, siteViews());
    const removed = await a.edits.remove(P2);
    if (removed.status !== 'SAVED' || !removed.undo) throw new Error('not removed');
    await tick();
    await tick();
    const otherBase = b.edits.base();
    if (!otherBase) throw new Error('no base');
    expect(otherBase.ids).toEqual([P1, P3]);
    expect((await b.edits.save(otherBase, [P3, P1])).status).toBe('SAVED');
    await tick();
    await tick();
    expect(await a.edits.undo(removed.undo)).toBe('STALE');
    expect(a.own()).toEqual([P3, P1]);
  });

  it('3c. another tab saved and this tab has not read it yet: the store refuses, nothing written', async () => {
    const start = withLens([P1, P2, P3]);
    const inner = memorySettingsStore(start);
    const a = tab(inner, start, siteViews());
    const b = tab(inner, start, siteViews());
    const base = a.edits.base();
    const otherBase = b.edits.base();
    if (!base || !otherBase) throw new Error('no base');
    await b.edits.save(otherBase, [P2, P1, P3]);
    // No broadcast here: tab a still holds the old revision, so its write conflicts.
    expect((await a.edits.save(base, [P1, P2])).status).not.toBe('SAVED');
    const stored = (await inner.load()).read;
    expect(stored.status === 'OK' && stored.settings.network.overrides.testnet?.lens).toEqual([
      P2,
      P1,
      P3,
    ]);
  });

  it.fails('4. a network switch before Undo: the Undo is of the network it was made on', async () => {
    const { t } = oneTab();
    const added = await t.edits.add(P5);
    if (added.status !== 'SAVED' || !added.undo) throw new Error('not added');
    t.go('other');
    expect(t.own('othernet')).toBeUndefined();
    expect(await t.edits.undo(added.undo)).toBe('UNDONE');
    // The network in view: unchanged, still this site's view.
    expect(t.own('othernet')).toBeUndefined();
    expect(t.active('othernet')).toEqual([P0]);
    // The network it was made on: back to this site's view.
    expect(t.own('testnet')).toBeUndefined();
  });

  it.fails("5. first customization, Undo, then this site's view changes: the new site view is read", async () => {
    const { t, site } = oneTab();
    const added = await t.edits.add(P5);
    if (added.status !== 'SAVED' || !added.undo) throw new Error('not added');
    expect(t.own()).toEqual([P0, P5]);
    expect(await t.edits.undo(added.undo)).toBe('UNDONE');
    // Inheritance again, not a copy of the site's view as it was.
    expect(t.os.settings.get().network.overrides.testnet?.lens).toBeUndefined();
    site.testnet = [P0, P7];
    expect(t.active()).toEqual([P0, P7]);
  });
});

describe('quick changes are checked against the list as stored (Issue 228)', () => {
  it.fails('two removes that together would empty the list: the second is refused, unwritten', async () => {
    const { t } = oneTab(withLens([P0, P5]));
    const [a, b] = await Promise.all([t.edits.remove(P0), t.edits.remove(P5)]);
    expect([a.status, b.status]).toEqual(['SAVED', 'LAST']);
    expect(t.own()).toEqual([P5]);
  });

  it.fails('two adds past the cap: the one that would overfill is refused, unwritten', async () => {
    const { t } = oneTab(withLens([P0, P1, P2]));
    const [a, b] = await Promise.all([t.edits.add(P5), t.edits.add(P6)]);
    expect([a.status, b.status]).toEqual(['SAVED', 'FULL']);
    expect(t.own()).toEqual([P0, P1, P2, P5]);
  });

  it.fails('an add already made by an earlier press: no write, and no Undo offered', async () => {
    const { t } = oneTab();
    const [a, b] = await Promise.all([t.edits.add(P5), t.edits.add(P5)]);
    expect(a.status === 'SAVED' && a.undo !== undefined).toBe(true);
    expect(b).toEqual({ status: 'SAVED' });
    expect(t.os.settings.get().revision, 'one write').toBe(1);
  });

  it('a refused change writes nothing: no new revision', async () => {
    const { t } = oneTab(withLens([P0, P5]));
    const revision = t.os.settings.get().revision;
    expect(await t.edits.add(P5)).toEqual({ status: 'SAVED' });
    expect(t.os.settings.get().revision).toBe(revision);
  });

  it.fails('an Undo after a later change on the same network is refused', async () => {
    const { t } = oneTab();
    const added = await t.edits.add(P5);
    if (added.status !== 'SAVED' || !added.undo) throw new Error('not added');
    await t.edits.add(P6);
    expect(await t.edits.undo(added.undo)).toBe('STALE');
    expect(t.own()).toEqual([P0, P5, P6]);
  });

  it('an Undo of a remove puts the list back exactly as it was', async () => {
    const { t } = oneTab(withLens([P1, P2, P3]));
    const removed = await t.edits.remove(P2);
    if (removed.status !== 'SAVED' || !removed.undo) throw new Error('not removed');
    expect(await t.edits.undo(removed.undo)).toBe('UNDONE');
    expect(t.own()).toEqual([P1, P2, P3]);
  });
});

describe("the editor's Save (Issue 228)", () => {
  it('an unrelated settings change in this tab leaves its Save free to write', async () => {
    const { t } = oneTab(withLens([P1, P2]));
    const base = t.edits.base();
    if (!base) throw new Error('no base');
    await t.os.updateSettings((s) => ({ ...s, appearance: { ...s.appearance, mode: 'light' } }));
    expect((await t.edits.save(base, [P2, P1])).status).toBe('SAVED');
    expect(t.own()).toEqual([P2, P1]);
  });

  it.fails('Reset over a base that moved is refused too', async () => {
    const { t } = oneTab(withLens([P1, P2]));
    const base = t.edits.base();
    if (!base) throw new Error('no base');
    await t.edits.add(P5);
    expect((await t.edits.save(base, undefined)).status).toBe('STALE');
    expect(t.own()).toEqual([P1, P2, P5]);
  });

  it("Reset over an unmoved base: back to this site's view, inherited", async () => {
    const { t } = oneTab(withLens([P1, P2]));
    const base = t.edits.base();
    if (!base) throw new Error('no base');
    expect((await t.edits.save(base, undefined)).status).toBe('SAVED');
    expect(t.os.settings.get().network.overrides.testnet?.lens).toBeUndefined();
  });

  it("the base is the stored list or this site's view, nothing else", () => {
    const { t } = oneTab(withLens([P1, P2]));
    expect(t.edits.base()).toEqual({
      scope: { network: 'testnet', deployment: 'deployments/testnet.json' },
      own: true,
      ids: [P1, P2],
    });
    t.go('other');
    expect(t.edits.base()).toEqual({
      scope: { network: 'othernet', deployment: 'deployments/othernet.json' },
      own: false,
      ids: [P0],
    });
  });
});
