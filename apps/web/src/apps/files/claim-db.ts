// The vote claims' one authority: an IndexedDB database on this origin (docs/design/writes.md,
// "A vote in flight"). Every change is ONE readwrite transaction that reads the key and writes only
// if a condition on what it read holds, and its answer is given only on the transaction's
// `complete` event (never on a request's success: an abort after that is `failed`). IndexedDB
// serializes readwrite transactions on the same store across this origin's tabs; a localStorage
// read under a Web Lock does not see another tab's write in time in Firefox or WebKit
// (tests/e2e/locks-storage.spec.ts measures both).

export const CLAIM_DB = 'efs-vote-claims';
export const CLAIM_STORE = 'claims';
const DB_VERSION = 1;

/**
 * How long an open may take before it counts as failed (no send, said plainly). A limit is allowed
 * here because it fails closed: a database another tab blocks, or a browser that never answers,
 * would otherwise leave the person waiting with no word. Nothing is sent when it fires; an open
 * that succeeds later is closed, and the page opens again by itself (vote-claim.ts, issue 138).
 */
export const OPEN_TIMEOUT_MS = 5000;

/**
 * How long reading every claim may take before it counts as failed (`timeout`), for the same
 * reason: it fails closed. A transaction that never completes, errs or aborts would otherwise
 * leave the copy `loading` for good (issue 138). The page reads the store again by itself
 * (vote-claim.ts), and voting stays locked until a read completes.
 */
export const READ_TIMEOUT_MS = 5000;

/** Why the claims' database can't be used: none here, refused or erred, blocked, or no answer. */
export type Unavailable = 'missing' | 'failed' | 'blocked' | 'timeout';

/**
 * Opens the claims' database (one database, one store, version 1). It closes itself when another
 * page asks for a new version; `onClosed` is told then, and when the browser closes the connection
 * itself (its `close` event: WebKit is known to drop IndexedDB connections), so the handle is
 * opened again rather than reused dead. `factory` undefined: the browser has none.
 */
export function openClaimDb(
  factory: IDBFactory | undefined,
  o: { readonly onClosed?: () => void; readonly timeoutMs?: number } = {},
): Promise<IDBDatabase | Unavailable> {
  if (!factory) return Promise.resolve('missing');
  return new Promise((resolve) => {
    let settled = false;
    const done = (v: IDBDatabase | Unavailable) => {
      if (settled) {
        if (typeof v !== 'string') v.close();
        return;
      }
      settled = true;
      clearTimeout(timer);
      resolve(v);
    };
    const timer = setTimeout(() => done('timeout'), o.timeoutMs ?? OPEN_TIMEOUT_MS);
    let open: IDBOpenDBRequest;
    try {
      open = factory.open(CLAIM_DB, DB_VERSION);
    } catch {
      done('failed');
      return;
    }
    open.onupgradeneeded = () => {
      if (!open.result.objectStoreNames.contains(CLAIM_STORE))
        open.result.createObjectStore(CLAIM_STORE);
    };
    open.onblocked = () => done('blocked');
    open.onerror = () => done('failed');
    open.onsuccess = () => {
      const db = open.result;
      db.onversionchange = () => {
        db.close();
        o.onClosed?.();
      };
      db.onclose = () => o.onClosed?.();
      done(db);
    };
  });
}

/** A conditional write's answer: written, not written (the condition failed), or aborted. */
export type WriteResult = 'done' | 'refused' | 'failed';

/**
 * Every stored entry, as stored (one readonly transaction); undefined if it fails, `timeout` (and
 * the transaction aborted) if it hasn't completed within `timeoutMs` (READ_TIMEOUT_MS).
 * `onNoTransaction` is told when the transaction can't even be made (a closed or dead handle).
 */
export function readAllClaims(
  db: IDBDatabase,
  o: { readonly onNoTransaction?: () => void; readonly timeoutMs?: number } = {},
): Promise<Map<string, string> | 'timeout' | undefined> {
  return new Promise((resolve) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(CLAIM_STORE, 'readonly');
    } catch {
      o.onNoTransaction?.();
      resolve(undefined);
      return;
    }
    const timer = setTimeout(() => {
      resolve('timeout');
      try {
        tx.abort();
      } catch {
        // Already finished or dead: nothing to stop.
      }
    }, o.timeoutMs ?? READ_TIMEOUT_MS);
    const done = (v: Map<string, string> | undefined) => {
      clearTimeout(timer);
      resolve(v);
    };
    const store = tx.objectStore(CLAIM_STORE);
    const keys = store.getAllKeys();
    const values = store.getAll();
    tx.oncomplete = () => {
      const out = new Map<string, string>();
      (keys.result as IDBValidKey[]).forEach((k, i) => {
        const v = (values.result as unknown[])[i];
        if (typeof k === 'string') out.set(k, typeof v === 'string' ? v : JSON.stringify(v));
      });
      done(out);
    };
    tx.onerror = () => done(undefined);
    tx.onabort = () => done(undefined);
  });
}

/** What a conditional write does with what it read: `{ next }` writes it (undefined: deletes), undefined refuses. */
export type Change = (
  current: string | undefined,
) => { readonly next: string | undefined } | undefined;

/**
 * In ONE readwrite transaction: reads `key`, and writes there only what `change(what was read)`
 * says (`{ next }`; undefined refuses). `done` once the transaction has completed with the write,
 * `refused` once it has completed without it, `failed` on abort or error (even after the write's
 * request succeeded). `durability: 'strict'` for a take or mark: a claim reported taken must outlast a
 * crash before the wallet answers. `onWritten` lets a test act on the transaction after the
 * write's request succeeded (an abort there must give `failed`). `onNoTransaction` is told when the
 * transaction can't even be made (a closed or dead handle): `failed`, and the handle is not reused.
 */
export function writeIf(
  db: IDBDatabase,
  key: string,
  change: Change,
  o: {
    readonly durability?: 'strict' | 'default';
    readonly onWritten?: (tx: IDBTransaction) => void;
    readonly onNoTransaction?: () => void;
  } = {},
): Promise<WriteResult> {
  return new Promise((resolve) => {
    let tx: IDBTransaction;
    try {
      tx = db.transaction(CLAIM_STORE, 'readwrite', { durability: o.durability ?? 'default' });
    } catch {
      o.onNoTransaction?.();
      resolve('failed');
      return;
    }
    let wrote = false;
    const store = tx.objectStore(CLAIM_STORE);
    const get = store.get(key);
    get.onsuccess = () => {
      const raw = get.result;
      const current =
        raw === undefined ? undefined : typeof raw === 'string' ? raw : JSON.stringify(raw);
      const decided = change(current);
      if (decided === undefined) return;
      const { next } = decided;
      const write = next === undefined ? store.delete(key) : store.put(next, key);
      write.onsuccess = () => {
        wrote = true;
        o.onWritten?.(tx);
      };
    };
    tx.oncomplete = () => resolve(wrote ? 'done' : 'refused');
    tx.onerror = () => resolve('failed');
    tx.onabort = () => resolve('failed');
  });
}
