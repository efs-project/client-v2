// look.ts with "last seen" (last-seen-service.ts): the fresh answer wins on screen and in the
// store; a read that outlives its place never lands there; a remembered look is never described
// as the current one; Plain view keeps it off from the first frame. The theme's reads are stubbed
// (theme-load.ts loadTheme); its checks are themeFromBytes's own tests (theme-load.test.ts).

import type { Efs } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createScope, type OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { state } from '../../state/signals.ts';
import type { ListingState } from './folder-model.ts';
import type { LastSeen, PrimedLook } from './last-seen-service.ts';
import { createLook, type LookState, unconfirmedLook } from './look.ts';
import { parentKey } from './navigation.ts';
import type { PlaceSetting, PlaceSettings } from './place-settings.ts';

type Loaded = { phase: string; [k: string]: unknown };
const loads: {
  signal: AbortSignal;
  target: string;
  resolve: (t: Loaded) => void;
}[] = [];
vi.mock('./theme-load.ts', () => ({
  loadTheme: (o: { signal: AbortSignal; target: string }) =>
    new Promise<Loaded>((resolve) => loads.push({ signal: o.signal, target: o.target, resolve })),
}));

class Sheet {
  css = '';
  replaceSync(css: string) {
    this.css = css;
  }
}

const folder = (n: string): ParentRef =>
  ({ kind: 'folder', directory: `0x${n.repeat(32)}` }) as ParentRef;
const A = folder('aa');
const B = folder('bb');
const page = (f: ParentRef) => ({ phase: 'page', folder: f, rows: [] }) as unknown as Page;
type Page = Extract<ListingState, { phase: 'page' }>;
const efs = {
  deployment: { chainId: 1, realmId: '0x01', ledger: '0x02' },
} as unknown as Efs;
const source = (f: ParentRef) => ({
  at: parentKey(f),
  folder: f,
  name: 'view.poll.json',
  author: '0xauthor',
  file: { kind: 'file', subject: '0xpoll' },
  lens: { principals: ['0xauthor'] },
});
const won = (f: ParentRef, target: string): PlaceSetting =>
  ({
    status: 'poll',
    source: source(f),
    outcome: { phase: 'won', winner: { target, label: target, question: 'q' } },
  }) as unknown as PlaceSetting;
const outcome = (f: ParentRef, phase: 'failed' | 'unvoted' | 'no-change'): PlaceSetting =>
  ({ status: 'poll', source: source(f), outcome: { phase, label: 'x', question: 'q' } }) as never;
const themed = () => ({
  phase: 'themed',
  css: '.x{}',
  dropped: 0,
  bytes: { theme: new Uint8Array([1]), images: new Map() },
});
const flush = async () => {
  for (let i = 0; i < 6; i += 1) await new Promise((r) => setTimeout(r, 0));
};

let scope: OwnerScope;
beforeEach(() => {
  loads.length = 0;
  scope = createScope();
  vi.stubGlobal('CSSStyleSheet', Sheet);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: () => undefined }));
});
afterEach(() => {
  scope.dispose();
  vi.unstubAllGlobals();
});

function setUp() {
  const folderPage = state<Page | undefined>(undefined);
  const settings = state<Record<string, PlaceSetting>>({});
  const plainViews = state(new Set<string>());
  const record = state<{ place: string } | undefined>(undefined);
  const primed = state<PrimedLook | undefined>(undefined);
  const remember = vi.fn();
  const disown = vi.fn();
  const host = {
    reader: state({ status: 'PINNED', pin: { status: 'VERIFIED' }, efs }),
    plainViews,
  } as unknown as AppHost;
  /** The route's key as the service pairs it with the page (keyFor); moved by the test. */
  const route = { key: 'key-A' as string | undefined };
  const keyFor = () => route.key;
  const lastSeen = { record, primed, remember, disown, keyFor } as unknown as LastSeen;
  const look = createLook({
    host,
    scope,
    settings: {
      settingFor: (place: string) => settings.get()[place] ?? { status: 'reading' },
    } as unknown as PlaceSettings,
    folderPage,
    lastSeen,
  });
  const prime = (f: ParentRef, target = 'T0') => {
    record.set({ place: parentKey(f) });
    primed.set({
      place: parentKey(f),
      look: { at: parentKey(f), label: 'Old', seenAt: 5, target } as never,
      area: { id: 't-old', sheet: new Sheet() as unknown as CSSStyleSheet },
      dropped: 0,
    });
  };
  return { look, folderPage, settings, plainViews, record, remember, disown, prime, route };
}
const drops = (remember: ReturnType<typeof vi.fn>) =>
  remember.mock.calls.filter(([, , part]) => part.kind === 'drop' && part.part === 'look');

describe('a theme read that outlives its place', () => {
  it('stops when the person leaves, never lands or is remembered at the next place', async () => {
    const t = setUp();
    t.settings.set({ [parentKey(A)]: won(A, 'TA') });
    t.folderPage.set(page(A));
    await flush();
    expect(loads).toHaveLength(1);
    // Moving on: the next place's page is being read.
    t.folderPage.set(undefined);
    await flush();
    expect(loads[0]?.signal.aborted).toBe(true);
    t.folderPage.set(page(B));
    await flush();
    loads[0]?.resolve(themed());
    await flush();
    expect(t.remember).not.toHaveBeenCalled();
    const l = t.look.state.get();
    expect(l.phase === 'themed' && l.place === parentKey(A)).toBe(false);
    // Back at A: read again (not taken as already read).
    t.folderPage.set(page(A));
    await flush();
    expect(loads).toHaveLength(2);
  });
});

describe('the key a read is remembered under', () => {
  it('is taken when the read starts: the route moving on before it lands changes nothing', async () => {
    const t = setUp();
    t.settings.set({ [parentKey(A)]: won(A, 'TA') });
    t.folderPage.set(page(A));
    await flush();
    // The route is already B's while the page on screen (and this read) is still A's.
    t.route.key = 'key-B';
    loads[0]?.resolve(themed());
    await flush();
    expect(t.remember).toHaveBeenCalledTimes(1);
    expect(t.remember.mock.calls[0]?.[3]).toBe('key-A');
  });
});

describe('the fresh answer wins in the store too', () => {
  it('a theme removed since (nothing chooses one): dropped', async () => {
    const t = setUp();
    t.prime(A);
    t.settings.set({ [parentKey(A)]: { status: 'none' } });
    t.folderPage.set(page(A));
    await flush();
    expect(t.disown).toHaveBeenCalledWith('look');
    expect(drops(t.remember)).toHaveLength(1);
    expect(t.look.area.get()).toBeUndefined();
  });
  it('no votes, or a tie that changes nothing: dropped', async () => {
    for (const phase of ['unvoted', 'no-change'] as const) {
      const t = setUp();
      t.prime(A);
      t.settings.set({ [parentKey(A)]: outcome(A, phase) });
      t.folderPage.set(page(A));
      await flush();
      expect(drops(t.remember), phase).toHaveLength(1);
    }
  });
  it('a new winner that fails the floor or the parser: dropped, never shown', async () => {
    for (const why of ['theme-contrast', 'theme-invalid']) {
      const t = setUp();
      t.prime(A, 'T0');
      t.settings.set({ [parentKey(A)]: won(A, 'T1') });
      t.folderPage.set(page(A));
      await flush();
      loads.at(-1)?.resolve({ phase: 'plain', why });
      await flush();
      expect(drops(t.remember), why).toHaveLength(1);
      expect(t.look.state.get().phase).toBe('plain');
    }
  });
  it('a fresh theme is remembered; a failed poll read keeps the last seen, labelled failed', async () => {
    const t = setUp();
    t.prime(A);
    t.settings.set({ [parentKey(A)]: outcome(A, 'failed') });
    t.folderPage.set(page(A));
    await flush();
    const l = t.look.state.get();
    expect(l.phase === 'themed' && l.lastSeen?.failed).toBe(true);
    expect(t.look.area.get()?.id).toBe('t-old');
    expect(t.remember).not.toHaveBeenCalled();
  });
});

describe('a look on screen is never vouched for unless this visit read it', () => {
  it('a new winner at the same place: the old theme stays, marked as being replaced', async () => {
    const t = setUp();
    t.settings.set({ [parentKey(A)]: won(A, 'T1') });
    t.folderPage.set(page(A));
    await flush();
    loads[0]?.resolve(themed());
    await flush();
    expect(t.look.state.get()).toMatchObject({ phase: 'themed', label: 'T1' });
    t.settings.set({ [parentKey(A)]: won(A, 'T2') });
    await flush();
    expect(t.look.state.get()).toMatchObject({ phase: 'themed', label: 'T1', holding: true });
    expect(unconfirmedLook(t.look.state.get(), false, 'poll')).toEqual({ state: 'reading' });
    loads[1]?.resolve(themed());
    await flush();
    expect(t.look.state.get()).toMatchObject({ phase: 'themed', label: 'T2' });
    expect(unconfirmedLook(t.look.state.get(), false, 'poll')).toBeUndefined();
  });
  it('what the vote line says for a look last seen', () => {
    const view = {
      phase: 'themed',
      place: 'p',
      at: 'p',
      label: 'L',
      area: { id: 't1' },
      dropped: 0,
      lastSeen: { seenAt: 9 },
    } as unknown as LookState;
    expect(unconfirmedLook(view, false, 'reading')).toEqual({ state: 'lastSeen', seenAt: 9 });
    expect(unconfirmedLook(view, false, 'unknown')).toEqual({ state: 'lastSeenFailed', seenAt: 9 });
    expect(
      unconfirmedLook(
        { ...view, lastSeen: { seenAt: 9, failed: true } } as LookState,
        false,
        'poll',
      ),
    ).toEqual({ state: 'lastSeenFailed', seenAt: 9 });
    expect(unconfirmedLook(view, true, 'poll')).toBeUndefined();
  });
});

describe('Plain view and the route, from the first frame', () => {
  it('a remembered look shows only for the route record, never in Plain view there', async () => {
    const t = setUp();
    t.prime(A);
    await flush();
    expect(t.look.area.get()?.id).toBe('t-old');
    t.plainViews.set(new Set([parentKey(A)]));
    await flush();
    expect(t.look.area.get()).toBeUndefined();
    t.plainViews.set(new Set());
    t.record.set({ place: parentKey(B) });
    await flush();
    expect(t.look.area.get()).toBeUndefined();
  });
});
