// The "last seen" database's name and Settings' "Forget what this browser remembers" (the store
// itself is the File Browser's: apps/files/last-seen-db.ts). Here, not there, so the settings
// panel (startup code) can forget it without loading the app.

/** The database the File Browser remembers places in (apps/files/last-seen.ts). */
export const LAST_SEEN_DB = 'efs-last-seen';

/**
 * How long a delete may wait on another tab's open handle (one that ignores versionchange: an
 * older release) before the person is told it didn't go through. The request itself stays queued
 * and finishes when that tab lets go.
 */
const FORGET_BLOCKED_MS = 5_000;

let forgets = 0;

/**
 * How many times this tab has asked to forget: a write queued before a forget compares it and
 * never writes after it (last-seen-service.ts), so nothing remembered comes back.
 */
export const forgetCount = (): number => forgets;

/**
 * Deletes the database. Open handles close on its versionchange (last-seen-db.ts), so the delete
 * goes through; true once it has, false when it couldn't (no IndexedDB, an error, or still blocked
 * by another tab after FORGET_BLOCKED_MS).
 */
export function forgetLastSeen(factory: IDBFactory | undefined): Promise<boolean> {
  forgets += 1;
  if (!factory) return Promise.resolve(false);
  return new Promise((resolve) => {
    let del: IDBOpenDBRequest;
    try {
      del = factory.deleteDatabase(LAST_SEEN_DB);
    } catch {
      resolve(false);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    del.onsuccess = () => {
      clearTimeout(timer);
      resolve(true);
    };
    del.onerror = () => {
      clearTimeout(timer);
      resolve(false);
    };
    del.onblocked = () => {
      timer ??= setTimeout(() => resolve(false), FORGET_BLOCKED_MS);
    };
  });
}
