// Is a Web Lock plus localStorage a sound mutex between two tabs, in each engine? The vote claim
// (apps/files/vote-claim.ts) takes its entry with a read-check-write of localStorage inside one
// exclusive Web Lock. That is only safe if a write made under the lock in one tab is visible to
// the next holder's read in another tab. This pins the property with no app code and no chain:
// two pages of one context on one origin race many rounds, and each part counts what it must.
//
//   Part 1, localStorage under one Web Lock: a shared counter, read and written back +1 by both
//   pages (lost updates: a read older than the last write made under the lock), and a take per
//   round (both pages try to take key i, "put if absent": double takes). First, that the lock is
//   one lock across the pages: while one holds it, the other's ifAvailable request gets null.
//   Part 2, the same as one IndexedDB readwrite transaction each (no Web Lock): lost updates and
//   double takes.
//
// EFS_PROBE_ROUNDS sets the rounds (default 2000). The numbers are printed, then asserted: Part 2
// must show none; Part 1 is asserted only to share the lock, and its stale reads and double takes
// are reported, since they are what this probe measures per engine.

import { expect, type Page, test } from '@playwright/test';

const ROUNDS = Number(process.env.EFS_PROBE_ROUNDS ?? 2000);
const PROBE = 'locks-probe.html';

async function probePage(page: Page): Promise<void> {
  await page.route(`**/${PROBE}`, (route) =>
    route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>probe</title>' }),
  );
  await page.goto(`./${PROBE}`);
}

interface LockRun {
  readonly spans: readonly (readonly [number, number])[];
  readonly wrote: readonly number[];
  readonly taken: readonly number[];
}

/** In the page: `n` counter rounds, then `n` take rounds, each inside the one Web Lock. */
const lockedRounds = (n: number): Promise<LockRun> =>
  (async () => {
    const now = () => performance.timeOrigin + performance.now();
    const spans: [number, number][] = [];
    const wrote: number[] = [];
    const taken: number[] = [];
    for (let i = 0; i < n; i++) {
      await navigator.locks.request('efs-probe', { mode: 'exclusive' }, () => {
        const enter = now();
        const v = Number(localStorage.getItem('efs-probe-counter') ?? '0');
        localStorage.setItem('efs-probe-counter', String(v + 1));
        wrote.push(v + 1);
        spans.push([enter, now()]);
      });
    }
    for (let i = 0; i < n; i++) {
      await navigator.locks.request('efs-probe', { mode: 'exclusive' }, () => {
        const key = `efs-probe-take-${i}`;
        if (localStorage.getItem(key) === null) {
          localStorage.setItem(key, 'x');
          if (localStorage.getItem(key) === 'x') taken.push(i);
        }
      });
    }
    return { spans, wrote, taken };
  })();

interface IdbRun {
  readonly wrote: readonly number[];
  readonly taken: readonly number[];
}

/** In the page: the same rounds, each one IndexedDB readwrite transaction (no Web Lock). */
const idbRounds = (n: number): Promise<IdbRun> =>
  (async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('efs-probe', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('s');
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const tx = <T>(fn: (s: IDBObjectStore, done: (v: T) => void) => void) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction('s', 'readwrite');
        let out: T;
        fn(t.objectStore('s'), (v) => {
          out = v;
        });
        t.oncomplete = () => resolve(out);
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      });
    const wrote: number[] = [];
    const taken: number[] = [];
    for (let i = 0; i < n; i++) {
      wrote.push(
        await tx<number>((s, done) => {
          const get = s.get('counter');
          get.onsuccess = () => {
            const v = Number(get.result ?? 0) + 1;
            s.put(v, 'counter');
            done(v);
          };
        }),
      );
    }
    for (let i = 0; i < n; i++) {
      const got = await tx<boolean>((s, done) => {
        const get = s.get(`take-${i}`);
        get.onsuccess = () => {
          if (get.result === undefined) {
            s.put('x', `take-${i}`);
            done(true);
          } else done(false);
        };
      });
      if (got) taken.push(i);
    }
    db.close();
    return { wrote, taken };
  })();

/** Values written more than once: each extra one is a read that missed the last write. */
const repeats = (a: readonly number[], b: readonly number[]) =>
  a.length + b.length - new Set([...a, ...b]).size;
const both = (a: readonly number[], b: readonly number[]) => {
  const s = new Set(a);
  return b.filter((i) => s.has(i)).length;
};

test('two tabs: a Web Lock is shared between them; localStorage under it, and IndexedDB transactions, counted', async ({
  page,
  browserName,
}) => {
  test.setTimeout(600_000);
  const other = await page.context().newPage();
  await probePage(page);
  await probePage(other);
  await page.evaluate(() => localStorage.clear());

  // The lock is one lock across the two pages: while page A holds it, page B can't have it
  // (ifAvailable answers null), ten times over. (Stamps from two processes can't show this: their
  // clocks differ by more than a critical section lasts.)
  let sharedRefusals = 0;
  for (let i = 0; i < 10; i++) {
    await page.evaluate(
      () =>
        new Promise<void>((held) => {
          void navigator.locks.request('efs-probe', { mode: 'exclusive' }, () => {
            held();
            return new Promise((r) => setTimeout(r, 300));
          });
        }),
    );
    const refused = await other.evaluate(() =>
      navigator.locks.request('efs-probe', { ifAvailable: true }, (lock) => lock === null),
    );
    if (refused) sharedRefusals++;
    await other.evaluate(() => navigator.locks.request('efs-probe', () => true));
  }

  // Part 1: localStorage inside one Web Lock.
  const [a, b] = await Promise.all([
    page.evaluate(lockedRounds, ROUNDS),
    other.evaluate(lockedRounds, ROUNDS),
  ]);
  const spans = [
    ...a.spans.map(([s, e]) => ({ s, e, tab: 'a' })),
    ...b.spans.map(([s, e]) => ({ s, e, tab: 'b' })),
  ].sort((x, y) => x.s - y.s);
  // Stamp overlaps between the pages, and the largest: clock skew between the two processes, not
  // the lock (the ifAvailable check above is the proof that the lock is shared).
  let overlaps = 0;
  let overlapMaxMs = 0;
  for (let i = 1; i < spans.length; i++) {
    const prev = spans[i - 1] as (typeof spans)[number];
    const cur = spans[i] as (typeof spans)[number];
    if (cur.tab !== prev.tab && cur.s < prev.e) {
      overlaps++;
      overlapMaxMs = Math.max(overlapMaxMs, prev.e - cur.s);
    }
  }
  const lost = repeats(a.wrote, b.wrote);
  const final = Number(await page.evaluate(() => localStorage.getItem('efs-probe-counter')));
  const doubleLs = both(a.taken, b.taken);

  // Part 2: IndexedDB, one readwrite transaction per round.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const del = indexedDB.deleteDatabase('efs-probe');
        del.onsuccess = () => resolve();
        del.onerror = () => resolve();
        del.onblocked = () => resolve();
      }),
  );
  const [c, d] = await Promise.all([
    page.evaluate(idbRounds, ROUNDS),
    other.evaluate(idbRounds, ROUNDS),
  ]);
  const lostIdb = repeats(c.wrote, d.wrote);
  const doubleIdb = both(c.taken, d.taken);
  const missingIdb = ROUNDS - new Set([...c.taken, ...d.taken]).size;

  const numbers = {
    engine: browserName,
    rounds: ROUNDS,
    lock: {
      sharedRefusals: `${sharedRefusals}/10`,
      sections: spans.length,
      stampOverlaps: overlaps,
      stampOverlapMaxMs: Number(overlapMaxMs.toFixed(3)),
      staleReads: lost,
      counter: { expected: 2 * ROUNDS, final },
      doubleTakes: doubleLs,
    },
    indexedDB: { staleReads: lostIdb, doubleTakes: doubleIdb, untaken: missingIdb },
  };
  console.log(`PROBE ${JSON.stringify(numbers)}`);
  test.info().annotations.push({ type: 'probe', description: JSON.stringify(numbers) });
  await other.close();

  expect(sharedRefusals, 'the Web Lock is shared between the two pages').toBe(10);
  expect(lostIdb, 'IndexedDB readwrite: no stale read').toBe(0);
  expect(doubleIdb, 'IndexedDB readwrite: no double take').toBe(0);
  expect(missingIdb, 'IndexedDB readwrite: every key taken once').toBe(0);
});
