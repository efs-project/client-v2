// "Last seen" for the File Browser (last-seen.ts): the record for the place the route names, read
// before the first paint (AppEntry.prepare) and shown until the fresh reads replace it; and the
// fresh reads' answers, written back as they land.
//
// Display only. Its only readers are the look (look.ts: the theme, through theme-load.ts's
// themeFromBytes) and the Wiki (the page last shown, labelled). Nothing that can cause or shape a
// send reads it (tools/checks/source-rules.test.ts, "last seen is display only").
//
// A record is shown only for exactly this context: the deployment, the route's link, the reader
// and the Lens. Whatever the fresh reads confirm later and the record disagrees with (the verified
// deployment, the place, its Lens) drops it, here and in the store.

import type { Efs } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { forgetCount } from '../../platform/last-seen-forget.ts';
import { createScope, type OwnerScope } from '../../platform/scope.ts';
import type { AppArea, AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, state } from '../../state/signals.ts';
import type { ListingState } from './folder-model.ts';
import { placeLens } from './folder-model.ts';
import {
  deploymentId,
  LAST_SEEN_DB,
  LAST_SEEN_WAIT_MS,
  type LastSeenBase,
  type LastSeenLook,
  type LastSeenPart,
  type LastSeenRecord,
  lookupKey,
  parseRecord,
  sameBase,
  withPart,
} from './last-seen.ts';
import { openLastSeenDb, readLastSeen, writeLastSeen } from './last-seen-db.ts';
import { areaId } from './look.ts';
import { parentKey } from './navigation.ts';

/** A remembered look, made into the area's sheet the same way a fresh one is (look.ts). */
export interface PrimedLook {
  /** The place it was seen at (the record's). */
  readonly place: string;
  readonly look: LastSeenLook;
  readonly area: AppArea;
  readonly dropped: number;
}

export interface LastSeen {
  /**
   * The record shown for the route now: undefined with none, while it is being read, or once a
   * fresh read has disowned it. Read only to SHOW something; never for a send.
   */
  readonly record: ReadonlySignal<LastSeenRecord | undefined>;
  /** `record.look` as the area's sheet (made by themeFromBytes), while it is the record's. */
  readonly primed: ReadonlySignal<PrimedLook | undefined>;
  /** Whether a record is shown for the route (the Wiki pane is there from the first paint). */
  readonly present: ReadonlySignal<boolean>;
  /** Reads the record for the route before the app's first paint, bounded by LAST_SEEN_WAIT_MS. */
  prepare(signal: AbortSignal): Promise<void>;
  /** Follows the route and the fresh reads (owned by the app's scope). */
  start(
    scope: OwnerScope,
    folderPage: ReadonlySignal<Extract<ListingState, { phase: 'page' }> | undefined>,
  ): void;
  /**
   * Where a read for `folder` that starts now is written back: the route's key as it was when that
   * folder's page arrived on screen, or undefined (not this folder's page, or no record kept here).
   * Taken when a read starts and handed to `remember`, never worked out when it finishes: the page
   * on screen trails the route, so a key read at the end may already be the next place's.
   */
  keyFor(folder: ParentRef): string | undefined;
  /**
   * A fresh read's answer for the place `folder`, written back for next time under `key` (from
   * `keyFor` when the read began) or not at all; and only while `folder` is the place on screen.
   */
  remember(efs: Efs, folder: ParentRef, part: LastSeenPart, key: string | undefined): void;
  /** A fresh read said something else about this piece: it is no longer shown. */
  disown(part: 'look' | 'wiki'): void;
}

export function createLastSeen(host: AppHost): LastSeen {
  const record = state<LastSeenRecord | undefined>(undefined);
  const primed = state<PrimedLook | undefined>(undefined);
  // Never on a shared gateway (other sites share its storage), and only with IndexedDB.
  const enabled = !host.saving.hosting.shared && typeof indexedDB !== 'undefined';
  let db: Promise<IDBDatabase | undefined> | undefined;
  let made = false;
  let loaded: string | undefined;
  let writes: Promise<unknown> = Promise.resolve();
  let themeFromBytes: typeof import('./theme-load.ts').themeFromBytes | undefined;
  let page: ReadonlySignal<Extract<ListingState, { phase: 'page' }> | undefined> | undefined;
  /** The place on screen and the route's key when its page arrived (keyFor). */
  let paged: { readonly place: string; readonly key: string | undefined } | undefined;
  /** Closed under us (another tab forgot it, say): counts with this tab's forgets. */
  let closes = 0;
  const generation = () => forgetCount() + closes;

  /** The handle: a read never creates the database; the first write does. */
  const open = async (create: boolean): Promise<IDBDatabase | undefined> => {
    if (db && (made || !create)) {
      const d = await db;
      if (d || !create) return d;
    }
    const opening = openLastSeenDb(indexedDB, {
      create,
      onClosed: () => {
        closes += 1;
        db = undefined;
        made = false;
        // Forgotten (Settings) or closed by the browser: nothing remembered is shown any more.
        record.set(undefined);
        primed.set(undefined);
      },
    });
    db = opening;
    const d = await opening;
    if (d) made = true;
    else db = undefined;
    return d;
  };

  /** Where the route's record is: undefined while the reader isn't known yet, or off a realm. */
  const keyNow = (): string | undefined => {
    if (!enabled || host.saving.restoring?.get()) return undefined;
    const where = host.location.get();
    const n = host.network.get();
    if (where.kind !== 'realm' || !('network' in n)) return undefined;
    return lookupKey({
      chainId: n.network.definition.chainId,
      core: n.network.definition.core,
      link: where.link,
      reader: host.saving.readingAccount.get(),
      lens: n.network.myLens ?? n.network.definition.lensList,
    });
  };

  const prime = (r: LastSeenRecord | undefined): void => {
    if (!r?.look || !themeFromBytes) {
      primed.set(undefined);
      return;
    }
    const look = r.look;
    const id = areaId();
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const theme = themeFromBytes({
      theme: look.theme,
      images: new Map(look.images.map((i) => [i.names, i.bytes])),
      id,
      reducedMotion: reduce,
    });
    // Checked again as a fresh theme is: one that no longer passes is forgotten, not shown.
    if (theme.phase !== 'themed') {
      primed.set(undefined);
      const { look: _failed, ...rest } = r;
      record.set(rest);
      if (loaded) void drop(loaded, 'look');
      return;
    }
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(theme.css);
    primed.set({ place: r.place, look, area: { id, sheet }, dropped: theme.dropped });
  };

  const load = async (key: string): Promise<void> => {
    const d = await open(false);
    if (!d || loaded !== key) return;
    const raw = await readLastSeen(d, key);
    if (loaded !== key) return;
    if (raw === undefined) {
      record.set(undefined);
      prime(undefined);
      return;
    }
    const r = parseRecord(raw);
    // Anything this client didn't write as it is: deleted, never half-used.
    if (!r) void writeLastSeen(d, key, () => null);
    if (r?.look) themeFromBytes ??= (await import('./theme-load.ts')).themeFromBytes;
    if (loaded !== key) return;
    record.set(r);
    prime(r);
  };

  /** Forgets one piece of the stored record (the record shown already left it out). */
  const drop = (key: string, part: 'look' | 'wiki' | 'all'): Promise<unknown> =>
    (writes = writes.then(async () => {
      const d = await open(false);
      if (!d) return;
      await writeLastSeen(d, key, (cur) => {
        if (part === 'all') return null;
        const r = parseRecord(cur);
        if (!r) return null;
        return withPart(r, r, { kind: 'drop', part }, Date.now());
      });
    }));

  const disownAll = () => {
    const key = loaded;
    if (record.get() === undefined) return;
    record.set(undefined);
    primed.set(undefined);
    if (key) void drop(key, 'all');
  };

  const follow = (key: string | undefined): Promise<void> => {
    if (key === loaded) return Promise.resolve();
    loaded = key;
    record.set(undefined);
    primed.set(undefined);
    return key ? load(key) : Promise.resolve();
  };

  return {
    record,
    primed,
    present: computed(() => record.get() !== undefined),

    async prepare(signal) {
      if (!enabled) return;
      const scope = createScope(signal);
      try {
        await Promise.race([
          new Promise<void>((resolve) => {
            // The reader must be known first (a remembered wallet reconnecting): a guest's record
            // is never shown to an account, nor the other way round.
            effect(scope, () => {
              const key = keyNow();
              if (host.saving.restoring?.get()) return;
              queueMicrotask(() => {
                scope.dispose();
                void follow(key).then(resolve, resolve);
              });
            });
          }),
          new Promise<void>((resolve) => setTimeout(resolve, LAST_SEEN_WAIT_MS)),
        ]);
      } finally {
        scope.dispose();
      }
    },

    start(scope, folderPage) {
      page = folderPage;
      if (!enabled) return;
      // The route's key, paired with the place when its page arrives (or once the reader is
      // known): never moved by a later route change while the same page is still on screen.
      effect(scope, () => {
        const s = folderPage.get();
        const place = s ? parentKey(s.folder) : undefined;
        const key = keyNow();
        if (!place) paged = undefined;
        else if (place !== paged?.place || paged.key === undefined) paged = { place, key };
      });
      // The route, the reader or the Lens moved: that context's record, or none.
      effect(scope, () => {
        const key = keyNow();
        if (host.saving.restoring?.get()) return;
        queueMicrotask(() => void follow(key));
      });
      // What the fresh reads confirm: the verified deployment, then the place, its Lens and the
      // reader. Anything else drops the record. An unverified deployment shows nothing remembered.
      effect(scope, () => {
        const r = record.get();
        if (!r) return;
        const reader = host.reader.get();
        if (reader.status === 'PINNED' && reader.pin.status !== 'VERIFIED') {
          queueMicrotask(() => {
            record.set(undefined);
            primed.set(undefined);
          });
          return;
        }
        const efs = verifiedEfs(reader);
        if (!efs) return;
        if (r.deployment !== deploymentId(efs.deployment)) {
          queueMicrotask(disownAll);
          return;
        }
        const s = folderPage.get();
        if (!s) return;
        if (!sameBase(r, baseOf(efs, s.folder))) queueMicrotask(disownAll);
      });
      scope.signal.addEventListener('abort', () => {
        void db?.then((d) => d?.close());
      });
    },

    keyFor(folder) {
      return paged?.place === parentKey(folder) ? paged.key : undefined;
    },

    remember(efs, folder, part, key) {
      if (!enabled || !key || verifiedEfs(host.reader.get()) !== efs) return;
      const s = page?.get();
      if (!s || parentKey(s.folder) !== parentKey(folder)) return;
      const base = baseOf(efs, folder);
      // Nothing queued before a forget writes after it (nor recreates the database).
      const at = generation();
      writes = writes.then(async () => {
        if (generation() !== at) return;
        // A drop never makes the database: with none, there is nothing to drop.
        const d = await open(part.kind !== 'drop');
        if (!d) return;
        if (generation() !== at) {
          // Forgotten while this opened: whatever this made is deleted again.
          d.close();
          indexedDB.deleteDatabase(LAST_SEEN_DB);
          return;
        }
        await writeLastSeen(d, key, (cur) =>
          generation() === at ? withPart(parseRecord(cur), base, part, Date.now()) : undefined,
        );
      });
    },

    disown(part) {
      const r = record.get();
      if (!r?.[part]) return;
      const { [part]: _gone, ...rest } = r;
      record.set(rest as LastSeenRecord);
      if (part === 'look') primed.set(undefined);
    },
  };

  function baseOf(efs: Efs, folder: ParentRef): LastSeenBase {
    const reader = host.saving.readingAccount.get();
    return {
      deployment: deploymentId(efs.deployment),
      lens: placeLens(efs, folder, reader).principals.map((p) => p.toLowerCase()),
      reader: (reader ?? '').toLowerCase(),
      place: parentKey(folder),
    };
  }
}

/**
 * Hands a fresh read's answer to `remember` on a microtask (out of the effect that found it), with
 * the key taken now, when the answer was found, never when the microtask runs (the Wiki's pages).
 */
export function rememberSoon(
  lastSeen: LastSeen | undefined,
  efs: Efs,
  folder: ParentRef,
  part: LastSeenPart,
): void {
  if (!lastSeen) return;
  const key = lastSeen.keyFor(folder);
  queueMicrotask(() => lastSeen.remember(efs, folder, part, key));
}
