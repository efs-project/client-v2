// last-seen-db.ts against a small hand-made IndexedDB (as claim-db.test.ts): a read never makes
// the database, the first write does; a write keeps only the newest LAST_SEEN_PLACES_MAX records,
// never dropping the one just written; Forget deletes the database. And the service over it
// (last-seen-service.ts): a read that outlives its place is never stored, and nothing queued
// before a Forget writes after it.

import type { Efs } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { forgetLastSeen, LAST_SEEN_DB } from '../../platform/last-seen-forget.ts';
import { createScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { state } from '../../state/signals.ts';
import type { ListingState } from './folder-model.ts';
import { LAST_SEEN_STORE, type LastSeenRecord } from './last-seen.ts';
import { openLastSeenDb, readLastSeen, writeLastSeen } from './last-seen-db.ts';
import { createLastSeen, type LastSeen, rememberSoon } from './last-seen-service.ts';

type Req = {
  result?: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
};

/** One database's items, and a factory over it that runs requests in order, then completes. */
function fakeFactory(o: { blocked?: boolean } = {}) {
  let exists = false;
  const items = new Map<string, { seenAt: number }>();
  const queue: (() => void)[] = [];
  const pump = () => {
    while (queue.length) queue.shift()?.();
  };
  const request = (run: () => unknown): Req => {
    const r: Req = { onsuccess: null, onerror: null };
    queue.push(() => {
      r.result = run();
      r.onsuccess?.();
    });
    return r;
  };
  const db = {
    objectStoreNames: { contains: () => exists },
    createObjectStore: () => ({ createIndex: () => undefined }),
    close: () => undefined,
    onversionchange: null as null | (() => void),
    onclose: null,
    transaction() {
      const tx = {
        oncomplete: null as null | (() => void),
        onerror: null,
        onabort: null,
        objectStore: () => store,
      };
      const store = {
        get: (k: string) => request(() => items.get(k)),
        put: (v: { seenAt: number }, k: string) => request(() => items.set(k, v)),
        delete: (k: string) => request(() => items.delete(k)),
        count: () => request(() => items.size),
        index: () => ({
          openCursor: () => {
            const keys = [...items.entries()]
              .sort((a, b) => a[1].seenAt - b[1].seenAt)
              .map(([k]) => k);
            let i = 0;
            const r: Req = { onsuccess: null, onerror: null };
            const step = () => {
              const k = keys[i];
              r.result =
                k === undefined
                  ? null
                  : {
                      primaryKey: k,
                      delete: () => items.delete(k),
                      continue: () => {
                        i += 1;
                        queue.push(step);
                      },
                    };
              r.onsuccess?.();
            };
            queue.push(step);
            return r;
          },
        }),
      };
      setTimeout(() => {
        pump();
        tx.oncomplete?.();
      });
      return tx;
    },
  };
  const factory = {
    open(name: string) {
      expect(name).toBe(LAST_SEEN_DB);
      const open = {
        result: db,
        transaction: { abort: () => (open.aborted = true) },
        aborted: false,
        onupgradeneeded: null as null | ((e: { oldVersion: number }) => void),
        onsuccess: null as null | (() => void),
        onerror: null as null | (() => void),
        onblocked: null,
      };
      setTimeout(() => {
        if (!exists) {
          open.onupgradeneeded?.({ oldVersion: 0 });
          if (open.aborted) return open.onerror?.();
          exists = true;
        }
        open.onsuccess?.();
      });
      return open;
    },
    deleteDatabase() {
      const del = {
        onsuccess: null as null | (() => void),
        onerror: null,
        onblocked: null as null | (() => void),
      };
      setTimeout(() => {
        // Another tab holds it open and never lets go.
        if (o.blocked) return del.onblocked?.();
        exists = false;
        items.clear();
        db.onversionchange?.();
        del.onsuccess?.();
      });
      return del;
    },
  };
  return { factory: factory as unknown as IDBFactory, items, exists: () => exists };
}

const record = (seenAt: number) => ({ v: 1, seenAt }) as unknown as LastSeenRecord;

describe('the last-seen store', () => {
  it('a read never makes the database; the first write does', async () => {
    const f = fakeFactory();
    expect(await openLastSeenDb(f.factory, { create: false })).toBeUndefined();
    expect(f.exists()).toBe(false);
    const db = await openLastSeenDb(f.factory, { create: true });
    expect(db).toBeDefined();
    expect(f.exists()).toBe(true);
    expect(LAST_SEEN_STORE).toBe('places');
  });

  it('writes, reads back, and deletes on null', async () => {
    const f = fakeFactory();
    const db = (await openLastSeenDb(f.factory, { create: true })) as IDBDatabase;
    expect(await writeLastSeen(db, 'k', () => record(5))).toBe(true);
    expect(await readLastSeen(db, 'k')).toEqual(record(5));
    await writeLastSeen(db, 'k', () => null);
    expect(f.items.has('k')).toBe(false);
  });

  it('keeps the newest places only, never the one just written', async () => {
    const f = fakeFactory();
    const db = (await openLastSeenDb(f.factory, { create: true })) as IDBDatabase;
    for (let i = 1; i <= 3; i += 1) await writeLastSeen(db, `k${i}`, () => record(i * 10), 3);
    // The newest write carries the OLDEST time (a clock moved back): still kept.
    await writeLastSeen(db, 'k4', () => record(1), 3);
    expect([...f.items.keys()].sort()).toEqual(['k2', 'k3', 'k4']);
  });

  it('Forget deletes the database, and an open handle is told', async () => {
    const f = fakeFactory();
    let closed = false;
    await openLastSeenDb(f.factory, { create: true, onClosed: () => (closed = true) });
    expect(await forgetLastSeen(f.factory)).toBe(true);
    expect(closed).toBe(true);
    expect(f.exists()).toBe(false);
    expect(await forgetLastSeen(undefined)).toBe(false);
  });

  it('a delete another tab blocks is reported, not waited on for ever', async () => {
    vi.useFakeTimers();
    try {
      const f = fakeFactory({ blocked: true });
      const forgot = forgetLastSeen(f.factory);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await forgot).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

type Page = Extract<ListingState, { phase: 'page' }>;
const folder = (n: string): ParentRef =>
  ({ kind: 'folder', directory: `0x${n.repeat(32)}` }) as ParentRef;
const page = (f: ParentRef) => ({ phase: 'page', folder: f, rows: [] }) as unknown as Page;
const flush = async () => {
  for (let i = 0; i < 12; i += 1) await new Promise((r) => setTimeout(r, 0));
};
const look = () => ({
  kind: 'look' as const,
  look: {
    poll: 'p',
    at: 'x',
    target: 't',
    label: 'L',
    theme: new Uint8Array([1]),
    images: [],
    seenAt: Date.now(),
  },
});

function service(f: ReturnType<typeof fakeFactory>, at: ParentRef | undefined) {
  vi.stubGlobal('indexedDB', f.factory);
  const efs = {
    deployment: { chainId: 1, realmId: '0x01', ledger: '0x02' },
    lens: { place: () => ({ principals: ['0xaa'] }), default: {} },
  } as unknown as Efs;
  const host = {
    saving: {
      hosting: { shared: false },
      restoring: state(false),
      readingAccount: state(undefined),
    },
    location: state({ kind: 'realm', link: 'a/' }),
    network: state({ network: { definition: { chainId: 1, core: '0x02', lensList: ['0xaa'] } } }),
    reader: state({ status: 'PINNED', pin: { status: 'VERIFIED' }, efs }),
  } as unknown as AppHost;
  const folderPage = state<Page | undefined>(at ? page(at) : undefined);
  const svc = createLastSeen(host);
  const scope = createScope();
  svc.start(scope, folderPage);
  return {
    svc,
    efs,
    folderPage,
    scope,
    location: host.location as unknown as { set(v: unknown): void },
  };
}

describe('the last-seen service', () => {
  afterEach(() => vi.unstubAllGlobals());
  const A = folder('aa');
  const B = folder('bb');

  it("never stores a read for a place that isn't the one on screen (the route's)", async () => {
    const f = fakeFactory();
    const { svc, efs, folderPage, scope } = service(f, undefined);
    // A's theme lands while B's page is still being read, then once B is shown.
    svc.remember(efs, A, look(), svc.keyFor(A));
    await flush();
    folderPage.set(page(B));
    svc.remember(efs, A, look(), svc.keyFor(A));
    await flush();
    expect(f.exists()).toBe(false);
    // B's own answer is stored, under B.
    svc.remember(efs, B, look(), svc.keyFor(B));
    await flush();
    expect([...f.items.values()]).toEqual([
      expect.objectContaining({ place: `0x${'bb'.repeat(32)}` }),
    ]);
    scope.dispose();
  });

  it('nothing queued before Forget writes after it, nor makes the database again', async () => {
    const f = fakeFactory();
    const { svc, efs, scope } = service(f, A);
    svc.remember(efs, A, look(), svc.keyFor(A));
    await flush();
    expect(f.items.size).toBe(1);
    svc.remember(
      efs,
      A,
      {
        kind: 'wiki',
        wiki: { kind: 'readme', target: 'w', text: 'hi', truncated: false, seenAt: Date.now() },
      },
      svc.keyFor(A),
    );
    const forgot = forgetLastSeen(f.factory);
    await flush();
    expect(await forgot).toBe(true);
    expect(f.exists()).toBe(false);
    expect(f.items.size).toBe(0);
    // A drop never makes the database.
    svc.remember(efs, A, { kind: 'drop', part: 'look' }, svc.keyFor(A));
    await flush();
    expect(f.exists()).toBe(false);
    scope.dispose();
  });

  it("writes a page's answer under the route's key from when that page arrived, never the next place's", async () => {
    const f = fakeFactory();
    const { svc, efs, scope, location } = service(f, A);
    await flush();
    const atA = svc.keyFor(A);
    // The route moves to B; the page on screen is still A's (it trails the route).
    location.set({ kind: 'realm', link: 'b/' });
    await flush();
    expect(svc.keyFor(A)).toBe(atA);
    svc.remember(efs, A, look(), svc.keyFor(A));
    await flush();
    expect([...f.items.keys()]).toEqual([atA]);
    expect(atA).toContain('"a/"');
    scope.dispose();
  });

  it("the Wiki's answer keeps the key from when it was found (rememberSoon)", async () => {
    const route = { key: 'key-A' };
    const remember = vi.fn();
    const lastSeen = { keyFor: () => route.key, remember } as unknown as LastSeen;
    const efs = {} as Efs;
    rememberSoon(lastSeen, efs, A, { kind: 'drop', part: 'wiki' });
    // The route moves on before the microtask runs.
    route.key = 'key-B';
    await flush();
    expect(remember).toHaveBeenCalledWith(efs, A, { kind: 'drop', part: 'wiki' }, 'key-A');
  });
});
