// The "last seen" database's name and Settings' "Forget what this browser remembers" (the store
// itself is the File Browser's: apps/files/last-seen-db.ts). Here, not there, so the settings
// panel (startup code) can forget it without loading the app.

/** The database the File Browser remembers places in (apps/files/last-seen.ts). */
export const LAST_SEEN_DB = 'efs-last-seen';

/**
 * Deletes the database. Open handles close on its versionchange (last-seen-db.ts), so the delete
 * goes through; true once it has, false when it couldn't (no IndexedDB, or an error).
 */
export function forgetLastSeen(factory: IDBFactory | undefined): Promise<boolean> {
  if (!factory) return Promise.resolve(false);
  return new Promise((resolve) => {
    let del: IDBOpenDBRequest;
    try {
      del = factory.deleteDatabase(LAST_SEEN_DB);
    } catch {
      resolve(false);
      return;
    }
    del.onsuccess = () => resolve(true);
    del.onerror = () => resolve(false);
  });
}
