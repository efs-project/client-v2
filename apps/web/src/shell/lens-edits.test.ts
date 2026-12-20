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
import { createLensEditor } from './lens-editor-state.ts';
import { createLensEdits, type LensEdits, type LensScope } from './lens-edits.ts';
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
  /** The scope of the network in view. */
  scope(): LensScope | undefined;
  /** This site's view on the network in view, as the session gives it (siteLens). */
  site(): readonly string[] | undefined;
  /** How many times the edits asked OsState for an update. */
  updates(): number;
}

function tab(store: SettingsStore, settings: UserSettings, site: Site, cap = 4): Tab {
  let updates = 0;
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
  const scopeNow = () => {
    const d = inView();
    return d ? { network: d.id, deployment: d.deployment } : undefined;
  };
  const edits = createLensEdits({
    update: (change) => {
      updates += 1;
      return os.updateSettingsOrRefuse(change);
    },
    settings: () => os.settings.get(),
    scope: scopeNow,
    deploymentOf: (id) =>
      CONFIG.status === 'OK'
        ? CONFIG.config.networks.find((n) => n.id === id)?.deployment
        : undefined,
    inherited: () => site[inView()?.id ?? ''],
    cap: () => cap,
  });
  return {
    updates: () => updates,
    os,
    edits,
    own,
    active: (id = inView()?.id ?? '') => own(id) ?? site[id],
    go: (head) => os.route.set({ kind: 'realm', head, link: '' }),
    scope: scopeNow,
    site: () => site[inView()?.id ?? ''],
  };
}

/**
 * The view editor over `t` (lens-editor-state.ts), as lens-control.ts builds it. `during` runs
 * after the store has answered a Save and before the editor handles the answer.
 */
function editorOn(t: Tab, during?: () => Promise<void> | void, cap = 4) {
  return createLensEditor({
    base: () => t.edits.base(),
    list: () => t.active(),
    scope: () => t.scope(),
    site: () => t.site(),
    cap: () => cap,
    save: async (base, next) => {
      const result = await t.edits.save(base, next);
      await during?.();
      return result;
    },
  });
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
  it('1. two quick adds, the second pressed before the first is saved: both are kept', async () => {
    const { t } = oneTab();
    const [a, b] = await Promise.all([t.edits.add(P5), t.edits.add(P6)]);
    expect([a.status, b.status]).toEqual(['SAVED', 'SAVED']);
    expect(t.own()).toEqual([P0, P5, P6]);
    expect(t.active()).toEqual([P0, P5, P6]);
  });

  it('2. editor opens, a quick add is saved, then the editor saves: refused, the add kept', async () => {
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

  it('2b. the same, with the add and the Save both still queued', async () => {
    const { t } = oneTab();
    const base = t.edits.base();
    if (!base) throw new Error('no base');
    const [, saved] = await Promise.all([t.edits.add(P5), t.edits.save(base, [P0, P6])]);
    expect(saved.status).toBe('STALE');
    expect(t.own()).toEqual([P0, P5]);
  });

  it('3. another tab reorders while the editor is open: its Save is refused', async () => {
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

  it('3b. another tab reorders before an Undo: the Undo is refused, never a guessed place', async () => {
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

  it('4. a network switch before Undo: the Undo is of the network it was made on', async () => {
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

  it("5. first customization, Undo, then this site's view changes: the new site view is read", async () => {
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
  it('two removes that together would empty the list: the second is refused, unwritten', async () => {
    const { t } = oneTab(withLens([P0, P5]));
    const [a, b] = await Promise.all([t.edits.remove(P0), t.edits.remove(P5)]);
    expect([a.status, b.status]).toEqual(['SAVED', 'LAST']);
    expect(t.own()).toEqual([P5]);
  });

  it('two adds past the cap: the one that would overfill is refused, unwritten', async () => {
    const { t } = oneTab(withLens([P0, P1, P2]));
    const [a, b] = await Promise.all([t.edits.add(P5), t.edits.add(P6)]);
    expect([a.status, b.status]).toEqual(['SAVED', 'FULL']);
    expect(t.own()).toEqual([P0, P1, P2, P5]);
  });

  it('an add already made by an earlier press: no write, and no Undo offered', async () => {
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

  it('an Undo after a later change on the same network is refused', async () => {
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

  it('Reset over a base that moved is refused too', async () => {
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

describe("the editor is bound to the scope it opened on (Issue 228, Codex's review of 82f1fbf8)", () => {
  it("Codex's repro 1: opened on A (inherited), moved to B, Save of B's site view plus an edit: refused, A unchanged", async () => {
    const { t } = oneTab(DEFAULT_SETTINGS, { testnet: [P0], othernet: [P7] });
    const base = t.edits.base();
    if (!base) throw new Error('no base');
    t.go('other');
    const saved = await t.edits.save(base, [...(t.site() ?? []), P5]);
    expect(saved.status).toBe('MOVED');
    expect(t.own('testnet'), 'nothing written into A').toBeUndefined();
    expect(t.own('othernet')).toBeUndefined();
  });

  it("Codex's repro 2: B's own list removed, moved to A, the old B draft saved: refused as moved, no made-up empty view", async () => {
    const { t } = oneTab(withLens([P1, P2], 'othernet'), { testnet: [P0], othernet: [P7] });
    t.go('other');
    const base = t.edits.base();
    const now = t.edits.base();
    if (!base || !now) throw new Error('no base');
    expect((await t.edits.save(now, undefined)).status).toBe('SAVED');
    t.go('test');
    const saved = await t.edits.save(base, [P2, P1]);
    expect(saved.status).toBe('MOVED');
    expect(JSON.stringify(saved)).not.toContain('"ids":[]');
    expect(t.own('othernet')).toBeUndefined();
  });

  it("a refusal where this site's view isn't known says so: no made-up empty list", async () => {
    const site: Record<string, readonly string[]> = { testnet: [P0] };
    const { t } = oneTab(withLens([P1, P2]), site);
    const base = t.edits.base();
    if (!base) throw new Error('no base');
    await t.os.updateSettings((s) => withMyLens(s, 'testnet', undefined));
    delete site.testnet;
    const saved = await t.edits.save(base, [P2, P1]);
    expect(saved).toEqual({
      status: 'STALE',
      current: { scope: base.scope, own: false, ids: undefined },
    });
  });

  it("opened where this site's view isn't known: unknown, not empty", () => {
    const { t } = oneTab(DEFAULT_SETTINGS, {});
    expect(t.edits.base()).toEqual({
      scope: { network: 'testnet', deployment: 'deployments/testnet.json' },
      own: false,
      ids: undefined,
    });
    const editor = editorOn(t);
    editor.open();
    expect(editor.unavailable.get()).toBe(true);
    expect(editor.draft.get()).toBeUndefined();
  });

  it('a Save says what it committed: the normalized list, or inheritance', async () => {
    const { t } = oneTab(withLens([P1]));
    const base = t.edits.base();
    if (!base) throw new Error('no base');
    expect(await t.edits.save(base, [P2.toUpperCase().replace('0X', '0x'), P1])).toEqual({
      status: 'SAVED',
      committed: { scope: base.scope, own: true, ids: [P2, P1] },
    });
    const again = t.edits.base();
    if (!again) throw new Error('no base');
    expect(await t.edits.save(again, undefined)).toEqual({
      status: 'SAVED',
      committed: { scope: base.scope, own: false, ids: [P0] },
    });
  });

  it("moved: the editor's Save, Reset and stale choices wait; the draft is kept", async () => {
    const { t } = oneTab(withLens([P1, P2]), { testnet: [P0], othernet: [P7] });
    const editor = editorOn(t);
    editor.open();
    editor.setList([P2, P1]);
    t.go('other');
    expect(editor.moved()).toBe(true);
    expect(editor.changed()).toBe(false);
    expect(editor.canReset()).toBe(false);
    expect(editor.reset()).toBe(false);
    const revision = t.os.settings.get().revision;
    expect(await editor.save()).toBe('MOVED');
    expect(t.os.settings.get().revision, 'nothing written').toBe(revision);
    expect(editor.draft.get()?.list).toEqual([P2, P1]);
    // Back on the network it was opened on: it saves.
    t.go('test');
    expect(editor.moved()).toBe(false);
    expect(await editor.save()).toBe('CLOSE');
    expect(t.own('testnet')).toEqual([P2, P1]);
  });

  it('moved after a refusal: Start again and Keep wait too', async () => {
    const { t } = oneTab(withLens([P1, P2]), { testnet: [P0], othernet: [P7] });
    const editor = editorOn(t);
    editor.open();
    editor.setList([P2, P1]);
    await t.edits.add(P5);
    expect(await editor.save()).toBe('STALE');
    t.go('other');
    expect(editor.reload()).toBe(false);
    expect(editor.keep()).toBe(false);
    expect(editor.draft.get()?.list).toEqual([P2, P1]);
  });

  it("refused where this site's view isn't known: Start again can't make one up", async () => {
    const site: Record<string, readonly string[]> = { testnet: [P0] };
    const { t } = oneTab(withLens([P1, P2]), site);
    const editor = editorOn(t);
    editor.open();
    editor.setList([P2, P1]);
    await t.os.updateSettings((s) => withMyLens(s, 'testnet', undefined));
    delete site.testnet;
    expect(await editor.save()).toBe('STALE');
    expect(editor.reload()).toBe(false);
    expect(editor.draft.get()?.list).toEqual([P2, P1]);
  });
});

describe('a finished Save belongs to one opening and its own result (Issue 228)', () => {
  it('a Save that succeeds after Cancel and a reopen leaves the new opening alone', async () => {
    const { t } = oneTab(withLens([P1, P2]));
    let reopen = () => {};
    const editor = editorOn(t, () => reopen());
    reopen = () => editor.open();
    editor.open();
    editor.setList([P2, P1]);
    const outcome = await editor.save();
    expect(outcome).toBe('IGNORED');
    expect(t.own()).toEqual([P2, P1]);
    expect(editor.draft.get()?.list, 'the new opening, as stored').toEqual([P2, P1]);
  });

  it('an edit during a Save, and another same-network change before it is handled: the draft takes only what this Save wrote', async () => {
    const { t } = oneTab(withLens([P1, P2]));
    const editor = editorOn(t, async () => {
      await t.edits.add(P6);
    });
    editor.open();
    editor.setList([P2, P1]);
    const saving = editor.save();
    // An edit while the Save is stored (the rows stay live).
    editor.setList([P2]);
    expect(await saving).toBe('STAY');
    expect(t.own()).toEqual([P2, P1, P6]);
    expect(editor.draft.get()?.base).toMatchObject({ own: true, ids: [P2, P1] });
    // The later add isn't in the draft's base: its Save is refused, never written over it.
    expect(await editor.save()).toBe('STALE');
    expect(t.own()).toEqual([P2, P1, P6]);
  });

  it('an edit during a Save, and a network switch before it is handled: the draft is kept, adopting nothing', async () => {
    const { t } = oneTab(withLens([P1, P2]), { testnet: [P0], othernet: [P7] });
    const editor = editorOn(t, () => t.go('other'));
    editor.open();
    const base = editor.draft.get()?.base;
    editor.setList([P2, P1]);
    const saving = editor.save();
    editor.setList([P2]);
    expect(await saving).toBe('STAY');
    expect(t.own('testnet')).toEqual([P2, P1]);
    expect(editor.draft.get()?.base).toBe(base);
    expect(editor.draft.get()?.list).toEqual([P2]);
  });

  it('a Save with no edit during it closes the editor', async () => {
    const { t } = oneTab(withLens([P1, P2]));
    const editor = editorOn(t);
    editor.open();
    editor.setList([P2, P1]);
    expect(await editor.save()).toBe('CLOSE');
  });
});

describe("the editor's Save runs only for a draft its Save button would save (Issue 228, Codex 7896366927)", () => {
  it('an emptied list: nothing asked of the store, the own list and the draft kept', async () => {
    const { t } = oneTab(withLens([P1]));
    const editor = editorOn(t);
    editor.open();
    editor.setList([]);
    expect(editor.changed()).toBe(false);
    const before = t.updates();
    expect(await editor.save()).toBe('IGNORED');
    expect(t.updates() - before, 'no update asked').toBe(0);
    expect(t.own()).toEqual([P1]);
    expect(editor.draft.get()?.list).toEqual([]);
  });

  it('a list longer than the cap: nothing asked of the store, the draft kept', async () => {
    const store = memorySettingsStore(withLens([P1]));
    const t = tab(store, withLens([P1]), siteViews(), 1);
    const editor = editorOn(t, undefined, 1);
    editor.open();
    editor.setList([P1, P2]);
    expect(editor.changed()).toBe(false);
    const before = t.updates();
    expect(await editor.save()).toBe('IGNORED');
    expect(t.updates() - before, 'no update asked').toBe(0);
    expect(t.own()).toEqual([P1]);
    expect(editor.draft.get()?.list).toEqual([P1, P2]);
  });

  it("Reset from an own list still saves: back to this site's view, inherited", async () => {
    const { t } = oneTab(withLens([P1, P2]));
    const editor = editorOn(t);
    editor.open();
    expect(editor.reset()).toBe(true);
    expect(editor.changed()).toBe(true);
    expect(await editor.save()).toBe('CLOSE');
    expect(t.own()).toBeUndefined();
    expect(t.edits.base()).toMatchObject({ own: false, ids: [P0] });
  });
});
