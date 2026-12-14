// last-seen-db.ts against a small hand-made IndexedDB (as claim-db.test.ts): a read never makes
// the database, the first write does; a write keeps only the newest LAST_SEEN_PLACES_MAX records,
// never dropping the one just written; Forget deletes the database.

import { describe, expect, it } from 'vitest';
import { forgetLastSeen, LAST_SEEN_DB } from '../../platform/last-seen-forget.ts';
import { LAST_SEEN_STORE, type LastSeenRecord } from './last-seen.ts';
import { openLastSeenDb, readLastSeen, writeLastSeen } from './last-seen-db.ts';

type Req = {
  result?: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
};

/** One database's items, and a factory over it that runs requests in order, then completes. */
function fakeFactory() {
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
      const del = { onsuccess: null as null | (() => void), onerror: null };
      setTimeout(() => {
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
});
