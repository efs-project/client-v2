// Two tabs of one browser racing for one key: what the vote claim relies on, in each engine.
//
// The vote claim (apps/files/vote-claim.ts, claim-db.ts) is ONE IndexedDB readwrite transaction per
// take: read the key, write this attempt's value only if it is absent, and count it taken only on
// the transaction's `complete`. Part 2 races that shape between two pages and ASSERTS it: no
// double take, every key taken once, each key holding the winner's own value and never the
// loser's. Before it, a sentinel read proves the two pages share one store at all.
//
// Part 1 is the shape the claim used before (localStorage read-check-write inside one Web Lock).
// It is measured and PRINTED, never asserted: Firefox and WebKit show stale reads and double takes
// under the lock (docs/design/writes.md has the table), which is why the claim left it. No
// decision that can cause a send reads localStorage or sessionStorage across tabs.
//
// Part 3 is the save journal's pattern (a Web Lock around separate IndexedDB transactions); it
// asserts the lock is shared, since that pattern relies on it.
//
// The negative: two ISOLATED contexts (separate profiles, or private sessions opened apart) do not
// share the store, so the guard does not hold there; the last test shows both take the key.
//
// EFS_PROBE_ROUNDS sets the rounds (default 2000).

import { expect, type Page, test } from '@playwright/test';

const ROUNDS = Number(process.env.EFS_PROBE_ROUNDS ?? 2000);
const PROBE = 'locks-probe.html';

/**
 * How many of ten tries page B is refused the lock while page A holds it (ifAvailable answers
 * null): 10 means one lock across the pages. (Stamps from two processes can't show this: their
 * clocks differ by more than a critical section lasts.)
 */
async function sharedLock(page: Page, other: Page, name: string): Promise<number> {
  let refusals = 0;
  for (let i = 0; i < 10; i++) {
    await page.evaluate(
      (n) =>
        new Promise<void>((held) => {
          void navigator.locks.request(n, { mode: 'exclusive' }, () => {
            held();
            return new Promise((r) => setTimeout(r, 300));
          });
        }),
      name,
    );
    const refused = await other.evaluate(
      (n) => navigator.locks.request(n, { ifAvailable: true }, (lock) => lock === null),
      name,
    );
    if (refused) refusals++;
    await other.evaluate((n) => navigator.locks.request(n, () => true), name);
  }
  return refusals;
}

/** Deletes a probe database (from either page). */
const dropDb = (page: Page, name: string) =>
  page.evaluate(
    (n) =>
      new Promise<void>((resolve) => {
        const del = indexedDB.deleteDatabase(n);
        del.onsuccess = () => resolve();
        del.onerror = () => resolve();
        del.onblocked = () => resolve();
      }),
    name,
  );

/** In a page: puts `v` (or, null, reads) the sentinel; what was put or read. */
const sentinelIn = ([v]: readonly [string | null]): Promise<string | null> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open('efs-probe-sentinel', 1);
    open.onupgradeneeded = () => open.result.createObjectStore('s');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const t = db.transaction('s', v === null ? 'readonly' : 'readwrite');
      const req = v === null ? t.objectStore('s').get('k') : t.objectStore('s').put(v, 'k');
      t.oncomplete = () => {
        db.close();
        resolve(v === null ? ((req.result as string | undefined) ?? null) : v);
      };
      t.onerror = () => reject(t.error);
    };
  });

/** One page writes a sentinel into IndexedDB; what the other page reads back. */
async function sentinel(writer: Page, reader: Page, value: string): Promise<string | null> {
  await writer.evaluate(sentinelIn, [value] as const);
  return reader.evaluate(sentinelIn, [null] as const);
}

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
const lockedRounds = ([n, me]: readonly [number, string]): Promise<LockRun> =>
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
          localStorage.setItem(key, `${me}-${i}`);
          if (localStorage.getItem(key) === `${me}-${i}`) taken.push(i);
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
const idbRounds = ([n, me]: readonly [number, string]): Promise<IdbRun> =>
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
            s.put(`${me}-${i}`, `take-${i}`);
            done(true);
          } else done(false);
        };
      });
      if (got) taken.push(i);
    }
    db.close();
    return { wrote, taken };
  })();

/** In the page: every take key's stored value. */
const idbTakes = (): Promise<Record<string, string>> =>
  new Promise((resolve, reject) => {
    const open = indexedDB.open('efs-probe', 1);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result;
      const t = db.transaction('s', 'readonly');
      const keys = t.objectStore('s').getAllKeys();
      const values = t.objectStore('s').getAll();
      t.oncomplete = () => {
        const out: Record<string, string> = {};
        (keys.result as IDBValidKey[]).forEach((k, i) => {
          if (typeof k === 'string' && k.startsWith('take-'))
            out[k] = String((values.result as unknown[])[i]);
        });
        db.close();
        resolve(out);
      };
    };
  });

/** Values written more than once: each extra one is a read that missed the last write. */
const repeats = (a: readonly number[], b: readonly number[]) =>
  a.length + b.length - new Set([...a, ...b]).size;
const both = (a: readonly number[], b: readonly number[]) => {
  const s = new Set(a);
  return b.filter((i) => s.has(i)).length;
};

test('two tabs: one IndexedDB transaction per take never takes a key twice (asserted); localStorage under a Web Lock, printed', async ({
  page,
  browserName,
}) => {
  test.setTimeout(600_000);
  const other = await page.context().newPage();
  await probePage(page);
  await probePage(other);
  await page.evaluate(() => localStorage.clear());

  // The two pages share one store: what one writes, the other reads.
  await dropDb(page, 'efs-probe-sentinel');
  const mark = `sentinel-${Math.random().toString(36).slice(2)}`;
  expect(await sentinel(page, other, mark), 'the two pages share one IndexedDB store').toBe(mark);

  // Printed only: whether the Web Lock is one lock across the pages (Part 1's premise).
  const sharedRefusals = await sharedLock(page, other, 'efs-probe');

  // Part 1: localStorage inside one Web Lock (printed, not asserted).
  const [a, b] = await Promise.all([
    page.evaluate(lockedRounds, [ROUNDS, 'a'] as const),
    other.evaluate(lockedRounds, [ROUNDS, 'b'] as const),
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
  await dropDb(page, 'efs-probe');
  const [c, d] = await Promise.all([
    page.evaluate(idbRounds, [ROUNDS, 'a'] as const),
    other.evaluate(idbRounds, [ROUNDS, 'b'] as const),
  ]);
  const lostIdb = repeats(c.wrote, d.wrote);
  const doubleIdb = both(c.taken, d.taken);
  const missingIdb = ROUNDS - new Set([...c.taken, ...d.taken]).size;
  // Each key holds the value of the page that was told `taken`, never the other's.
  const stored = await other.evaluate(idbTakes);
  const cTaken = new Set(c.taken);
  let wrongWinner = 0;
  for (let i = 0; i < ROUNDS; i++) {
    const winner = cTaken.has(i) ? 'a' : 'b';
    if (stored[`take-${i}`] !== `${winner}-${i}`) wrongWinner++;
  }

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
    indexedDB: {
      staleReads: lostIdb,
      doubleTakes: doubleIdb,
      untaken: missingIdb,
      loserStored: wrongWinner,
    },
  };
  console.log(`PROBE ${JSON.stringify(numbers)}`);
  test.info().annotations.push({ type: 'probe', description: JSON.stringify(numbers) });
  await other.close();

  expect(lostIdb, 'IndexedDB readwrite: no stale read').toBe(0);
  expect(doubleIdb, 'IndexedDB readwrite: no double take').toBe(0);
  expect(missingIdb, 'IndexedDB readwrite: every key taken once').toBe(0);
  expect(wrongWinner, "IndexedDB readwrite: each key holds its winner's value").toBe(0);
});

// Part 3, the save journal's pattern (vendored SDK web/journal.js; actions/send.js:771-897): one
// exclusive Web Lock per account; inside it, each read is a NEW readonly IndexedDB transaction and
// each write a SEPARATE readwrite transaction with durability "strict", awaited to `complete`
// before the lock is released. The question: does the next holder, in the other tab, always see
// the last committed write? Three forms, both pages racing for the lock, EFS_PROBE_ROUNDS each:
//   3a counter: read (readonly, get by key), then put the value + 1 (readwrite): a stale read
//      repeats a value. Each stored value carries its writer, so cross-tab handoffs are counted.
//   3b put-if-absent: per round i, read key i (readonly), put it if absent (readwrite): the
//      journal's check-then-write shape. Both pages taking one i is a double take.
//   3c the journal's own shape: a store keyed by planId with a "lock" index; per round i, getAll
//      on the index (as `unresolved(lock)`), and only if no record holds nonce i, put a new
//      record with this page's planId (as nonceInFlight, then put SUBMISSION_POSSIBLE). Two
//      records for one nonce is a double take.
// The numbers are printed and annotated, then zero is asserted: every measured run was zero.

interface JournalRun {
  readonly wrote: readonly number[];
  readonly handoffs: number;
  readonly taken: readonly number[];
  readonly journaled: readonly number[];
}

/** In the page: the three forms, each round inside the one Web Lock. */
const journalRounds = ([n, me]: readonly [number, string]): Promise<JournalRun> =>
  (async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open('efs-probe-journal', 1);
      open.onupgradeneeded = () => {
        open.result.createObjectStore('kv');
        const attempts = open.result.createObjectStore('attempts', { keyPath: 'planId' });
        attempts.createIndex('lock', 'lock', { unique: false });
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
      open.onblocked = () => reject(new Error('blocked'));
    });
    const opts = { durability: 'strict' } as IDBTransactionOptions;
    const read = <T>(store: string, fn: (s: IDBObjectStore) => IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(store, 'readonly', opts);
        const req = fn(t.objectStore(store));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    const write = (store: string, fn: (s: IDBObjectStore) => void) =>
      new Promise<void>((resolve, reject) => {
        const t = db.transaction(store, 'readwrite', opts);
        fn(t.objectStore(store));
        t.oncomplete = () => resolve();
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      });
    const locked = (fn: () => Promise<void>) =>
      navigator.locks.request('efs-probe-journal', { mode: 'exclusive' }, fn);
    const wrote: number[] = [];
    let handoffs = 0;
    for (let i = 0; i < n; i++)
      await locked(async () => {
        const got = (await read('kv', (s) => s.get('counter'))) as
          | { v: number; by: string }
          | undefined;
        if (got && got.by !== me) handoffs++;
        const v = (got?.v ?? 0) + 1;
        await write('kv', (s) => s.put({ v, by: me }, 'counter'));
        wrote.push(v);
      });
    const taken: number[] = [];
    for (let i = 0; i < n; i++)
      await locked(async () => {
        const got = await read('kv', (s) => s.get(`take-${i}`));
        if (got !== undefined) return;
        await write('kv', (s) => s.put(me, `take-${i}`));
        taken.push(i);
      });
    const journaled: number[] = [];
    for (let i = 0; i < n; i++)
      await locked(async () => {
        const rows = (await read('attempts', (s) => s.index('lock').getAll('L'))) as {
          nonce: number;
        }[];
        if (rows.some((r) => r.nonce === i)) return;
        await write('attempts', (s) =>
          s.put({ planId: `${me}-${i}`, lock: 'L', nonce: i, stage: 'SUBMISSION_POSSIBLE' }),
        );
        journaled.push(i);
      });
    db.close();
    return { wrote, handoffs, taken, journaled };
  })();

test('two tabs: the save journal pattern (Web Lock, readonly read, separate strict readwrite put), counted', async ({
  page,
  browserName,
}) => {
  test.setTimeout(900_000);
  const other = await page.context().newPage();
  await probePage(page);
  await probePage(other);
  // This pattern relies on the Web Lock being one lock across the pages.
  expect(await sharedLock(page, other, 'efs-probe-journal'), 'the Web Lock is shared').toBe(10);
  await dropDb(page, 'efs-probe-journal');
  const [a, b] = await Promise.all([
    page.evaluate(journalRounds, [ROUNDS, 'a'] as const),
    other.evaluate(journalRounds, [ROUNDS, 'b'] as const),
  ]);
  const final = await page.evaluate(
    () =>
      new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('efs-probe-journal', 1);
        open.onsuccess = () => {
          const req = open.result.transaction('kv', 'readonly').objectStore('kv').get('counter');
          req.onsuccess = () => {
            resolve((req.result as { v: number } | undefined)?.v ?? 0);
            open.result.close();
          };
          req.onerror = () => reject(req.error);
        };
        open.onerror = () => reject(open.error);
      }),
  );
  const numbers = {
    engine: browserName,
    rounds: ROUNDS,
    counter: {
      sections: a.wrote.length + b.wrote.length,
      handoffs: a.handoffs + b.handoffs,
      staleReads: repeats(a.wrote, b.wrote),
      expected: 2 * ROUNDS,
      final,
    },
    putIfAbsent: {
      doubleTakes: both(a.taken, b.taken),
      untaken: ROUNDS - new Set([...a.taken, ...b.taken]).size,
    },
    journalShape: {
      doubleTakes: both(a.journaled, b.journaled),
      untaken: ROUNDS - new Set([...a.journaled, ...b.journaled]).size,
    },
  };
  console.log(`JOURNAL ${JSON.stringify(numbers)}`);
  test.info().annotations.push({ type: 'journal', description: JSON.stringify(numbers) });
  await other.close();

  // Asserted: zero in every measured run (2026-12-13, 2,000 rounds a page, three runs in each of
  // Chromium, Firefox and WebKit; EFS/shots/2026-12-13-journal-visibility).
  expect(numbers.counter.staleReads, 'journal pattern: no stale read').toBe(0);
  expect(numbers.counter.final, 'journal pattern: every increment kept').toBe(2 * ROUNDS);
  expect(numbers.putIfAbsent.doubleTakes, 'put-if-absent: no double take').toBe(0);
  expect(numbers.putIfAbsent.untaken, 'put-if-absent: every key taken').toBe(0);
  expect(numbers.journalShape.doubleTakes, 'journal shape: one record per nonce').toBe(0);
  expect(numbers.journalShape.untaken, 'journal shape: every nonce journaled').toBe(0);
});

// The stated limit (docs/design/writes.md): the guard covers this site's shared browser storage
// only. Two isolated contexts (as separate profiles, or private sessions opened apart) share no
// store: each takes the same key, so the guard does NOT hold between them. Asserted as such, so a
// change in that is noticed.
test('two isolated contexts: the guard does not hold (each takes the same key)', async ({
  browser,
}) => {
  const one = await browser.newContext();
  const two = await browser.newContext();
  try {
    const a = await one.newPage();
    const b = await two.newPage();
    await probePage(a);
    await probePage(b);
    const mark = `sentinel-${Math.random().toString(36).slice(2)}`;
    expect(await sentinel(a, b, mark), 'isolated contexts share no store').toBeNull();
    const takeOnce = (me: string) =>
      new Promise<boolean>((resolve, reject) => {
        const open = indexedDB.open('efs-probe-isolated', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('s');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const t = db.transaction('s', 'readwrite');
          let took = false;
          const get = t.objectStore('s').get('k');
          get.onsuccess = () => {
            if (get.result === undefined) {
              t.objectStore('s').put(me, 'k');
              took = true;
            }
          };
          t.oncomplete = () => {
            db.close();
            resolve(took);
          };
          t.onabort = () => reject(t.error);
        };
      });
    expect(await a.evaluate(takeOnce, 'a'), 'the first context takes the key').toBe(true);
    expect(await b.evaluate(takeOnce, 'b'), 'the second context takes it too: no guard').toBe(true);
  } finally {
    await one.close();
    await two.close();
  }
});
