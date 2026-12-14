// The "last seen" store (last-seen.ts): one IndexedDB database on this origin, beside the vote
// claims' (claim-db.ts) and opened the same way, its handle dropped when the browser closes it or
// another page deletes the database (Settings' "Forget what this browser remembers").
//
// Created only by the first write: a read of a database that isn't there yet aborts its creation
// (the upgrade from version 0), so a guest who has seen nothing worth remembering leaves nothing
// behind. Never opened on a shared gateway (the service doesn't start there).

import {
  LAST_SEEN_DB,
  LAST_SEEN_ORDER,
  LAST_SEEN_PLACES_MAX,
  LAST_SEEN_STORE,
  type LastSeenRecord,
} from './last-seen.ts';

const DB_VERSION = 1;

/**
 * Opens the store. `create` false (a read): a database that doesn't exist yet stays absent
 * (undefined), never made empty. `onClosed` is told when the browser or another page closes the
 * handle, so it is opened again rather than reused dead. Undefined too when it can't be opened:
 * the place loads cold, as without the store.
 */
export function openLastSeenDb(
  factory: IDBFactory | undefined,
  o: { readonly create: boolean; readonly onClosed?: () => void },
): Promise<IDBDatabase | undefined> {
  if (!factory) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    let open: IDBOpenDBRequest;
    try {
      open = factory.open(LAST_SEEN_DB, DB_VERSION);
    } catch {
      resolve(undefined);
      return;
    }
    open.onupgradeneeded = (event) => {
      if (!o.create && event.oldVersion === 0) {
        // Nothing remembered yet: don't make the database for a read.
        open.transaction?.abort();
        return;
      }
      const db = open.result;
      if (!db.objectStoreNames.contains(LAST_SEEN_STORE)) {
        const store = db.createObjectStore(LAST_SEEN_STORE);
        store.createIndex(LAST_SEEN_ORDER, LAST_SEEN_ORDER);
      }
    };
    open.onblocked = () => resolve(undefined);
    open.onerror = () => resolve(undefined);
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => {
        db.close();
        o.onClosed?.();
      };
      db.onclose = () => o.onClosed?.();
      resolve(db);
    };
  });
}

/** The value stored at `key`, as stored (checked by the caller: last-seen.ts parseRecord). */
export function readLastSeen(db: IDBDatabase, key: string): Promise<unknown> {
  return new Promise((resolve) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(LAST_SEEN_STORE, 'readonly');
    } catch {
      resolve(undefined);
      return;
    }
    const get = tx.objectStore(LAST_SEEN_STORE).get(key);
    tx.oncomplete = () => resolve(get.result);
    tx.onerror = () => resolve(undefined);
    tx.onabort = () => resolve(undefined);
  });
}

/**
 * In ONE readwrite transaction: reads `key`, writes what `change(what was read)` returns (undefined:
 * nothing; null: deletes it), then drops the oldest records past LAST_SEEN_PLACES_MAX. True once the
 * transaction completed.
 */
export function writeLastSeen(
  db: IDBDatabase,
  key: string,
  change: (current: unknown) => LastSeenRecord | null | undefined,
  max = LAST_SEEN_PLACES_MAX,
): Promise<boolean> {
  return new Promise((resolve) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(LAST_SEEN_STORE, 'readwrite');
    } catch {
      resolve(false);
      return;
    }
    const store = tx.objectStore(LAST_SEEN_STORE);
    const get = store.get(key);
    get.onsuccess = () => {
      const next = change(get.result);
      if (next === undefined) return;
      const write = next === null ? store.delete(key) : store.put(next, key);
      write.onsuccess = () => {
        const count = store.count();
        count.onsuccess = () => {
          let over = count.result - max;
          if (over <= 0) return;
          // Oldest first (by seenAt), never the one just written.
          const cursor = store.index(LAST_SEEN_ORDER).openCursor();
          cursor.onsuccess = () => {
            const c = cursor.result;
            if (!c || over <= 0) return;
            if (c.primaryKey !== key) {
              c.delete();
              over -= 1;
            }
            c.continue();
          };
        };
      };
    };
    tx.oncomplete = () => resolve(true);
    tx.onerror = () => resolve(false);
    tx.onabort = () => resolve(false);
  });
}
