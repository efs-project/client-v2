// claim-db.ts against a small hand-made IndexedDB: only the event ORDER the claims rely on (a
// request's success, then the transaction's complete or abort). That two tabs' transactions really
// serialize is proven in the browsers themselves (tests/e2e/locks-storage.spec.ts).

import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CLAIM_DB,
  OPEN_TIMEOUT_MS,
  openClaimDb,
  READ_TIMEOUT_MS,
  readAllClaims,
  writeIf,
} from './claim-db.ts';

interface FakeTx {
  oncomplete: (() => void) | null;
  onerror: (() => void) | null;
  onabort: (() => void) | null;
  abort(): void;
  objectStore(): unknown;
  durability: string;
}

/** A database over `items`; each transaction completes after its last request, unless aborted. */
function fakeDb(items: Map<string, unknown>) {
  const made: FakeTx[] = [];
  const db = {
    transaction(_store: string, _mode: string, opts?: { durability?: string }) {
      let pending = 0;
      let aborted = false;
      const tx: FakeTx = {
        oncomplete: null,
        onerror: null,
        onabort: null,
        durability: opts?.durability ?? 'default',
        abort() {
          aborted = true;
        },
        objectStore: () => store,
      };
      made.push(tx);
      const finish = () => {
        if (pending > 0) return;
        if (aborted) tx.onabort?.();
        else tx.oncomplete?.();
      };
      const request = <T>(run: () => T) => {
        pending++;
        const req: { result?: T; onsuccess: (() => void) | null } = { onsuccess: null };
        queueMicrotask(() => {
          if (aborted) {
            pending--;
            finish();
            return;
          }
          req.result = run();
          req.onsuccess?.();
          pending--;
          queueMicrotask(finish);
        });
        return req;
      };
      const store = {
        get: (k: string) => request(() => items.get(k)),
        put: (v: unknown, k: string) =>
          request(() => {
            items.set(k, v);
          }),
        delete: (k: string) =>
          request(() => {
            items.delete(k);
          }),
        getAllKeys: () => request(() => [...items.keys()]),
        getAll: () => request(() => [...items.values()]),
      };
      return tx;
    },
  };
  return { db: db as unknown as IDBDatabase, made };
}

describe('writeIf: an answer only on the transaction', () => {
  it('written and completed: done, with strict durability when asked', async () => {
    const items = new Map<string, unknown>();
    const { db, made } = fakeDb(items);
    expect(
      await writeIf(db, 'k', (c) => (c === undefined ? { next: 'v' } : undefined), {
        durability: 'strict',
      }),
    ).toBe('done');
    expect(items.get('k')).toBe('v');
    expect(made[0]?.durability).toBe('strict');
  });
  it('the condition fails: refused, nothing written', async () => {
    const items = new Map<string, unknown>([['k', 'theirs']]);
    const { db } = fakeDb(items);
    expect(await writeIf(db, 'k', (c) => (c === undefined ? { next: 'mine' } : undefined))).toBe(
      'refused',
    );
    expect(items.get('k')).toBe('theirs');
  });
  it("aborted after the write's request succeeded: failed, never done (no `taken`)", async () => {
    const items = new Map<string, unknown>();
    const { db } = fakeDb(items);
    let succeeded = false;
    const r = await writeIf(db, 'k', (c) => (c === undefined ? { next: 'v' } : undefined), {
      onWritten: (tx) => {
        succeeded = true;
        tx.abort();
      },
    });
    expect(succeeded).toBe(true);
    expect(r).toBe('failed');
  });
  it('the transaction cannot be made (the store gone, a closed database): failed', async () => {
    const db = {
      transaction() {
        throw new DOMException('closing', 'InvalidStateError');
      },
    } as unknown as IDBDatabase;
    expect(await writeIf(db, 'k', () => ({ next: 'v' }))).toBe('failed');
    expect(await readAllClaims(db)).toBeUndefined();
  });
  it('reads every record; a record stored as something else is its JSON (unreadable later)', async () => {
    const { db } = fakeDb(
      new Map<string, unknown>([
        ['a', '{"v":1}'],
        ['b', 5],
      ]),
    );
    expect(await readAllClaims(db)).toEqual(
      new Map([
        ['a', '{"v":1}'],
        ['b', '5'],
      ]),
    );
  });
});

/** An IDBFactory whose open answers as `answer` says. */
function fakeFactory(answer: 'success' | 'blocked' | 'error' | 'never' | 'throws') {
  const closed: string[] = [];
  const result = {
    objectStoreNames: { contains: () => true },
    onversionchange: null as (() => void) | null,
    close: () => closed.push('closed'),
  };
  const factory = {
    open(name: string, version: number) {
      if (answer === 'throws') throw new DOMException('no', 'SecurityError');
      expect([name, version]).toEqual([CLAIM_DB, 1]);
      const req = {
        result,
        onupgradeneeded: null,
        onblocked: null as (() => void) | null,
        onerror: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
      };
      queueMicrotask(() => {
        if (answer === 'success') req.onsuccess?.();
        else if (answer === 'blocked') req.onblocked?.();
        else if (answer === 'error') req.onerror?.();
      });
      return req;
    },
  };
  return { factory: factory as unknown as IDBFactory, result, closed };
}

describe('openClaimDb: no store, no send', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it('no IndexedDB at all: missing', async () => {
    expect(await openClaimDb(undefined)).toBe('missing');
  });
  it('blocked, an error, or a refusal to open: blocked or failed', async () => {
    expect(await openClaimDb(fakeFactory('blocked').factory)).toBe('blocked');
    expect(await openClaimDb(fakeFactory('error').factory)).toBe('failed');
    expect(await openClaimDb(fakeFactory('throws').factory)).toBe('failed');
  });
  it('no answer within the stated time: timeout (fails closed)', async () => {
    vi.useFakeTimers();
    const got = openClaimDb(fakeFactory('never').factory);
    await vi.advanceTimersByTimeAsync(OPEN_TIMEOUT_MS);
    expect(await got).toBe('timeout');
  });
  it('opened: the database, closed when another page asks for a new version', async () => {
    const { factory, result, closed } = fakeFactory('success');
    let told = 0;
    const db = await openClaimDb(factory, { onClosed: () => told++ });
    expect(db).toBe(result);
    result.onversionchange?.();
    expect(closed).toEqual(['closed']);
    expect(told).toBe(1);
    // The browser closing the connection itself (its close event) is told too.
    (result as { onclose?: () => void }).onclose?.();
    expect(told).toBe(2);
  });
  it('a read whose transaction never ends: timeout, at the stated time, and it is aborted (issue 138)', async () => {
    vi.useFakeTimers();
    let aborted = 0;
    const db = {
      transaction() {
        // Its requests are made and never answered: no complete, error or abort, ever.
        return {
          oncomplete: null,
          onerror: null,
          onabort: null,
          abort: () => aborted++,
          objectStore: () => ({ getAllKeys: () => ({}), getAll: () => ({}) }),
        };
      },
    } as unknown as IDBDatabase;
    let got: unknown = 'pending';
    void readAllClaims(db).then((r) => {
      got = r;
    });
    await vi.advanceTimersByTimeAsync(READ_TIMEOUT_MS - 1);
    expect(got).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(got).toBe('timeout');
    expect(aborted).toBe(1);
  });
  it('a transaction that cannot be made is told (the handle is dead): failed', async () => {
    const db = {
      transaction() {
        throw new DOMException('closed', 'InvalidStateError');
      },
    } as unknown as IDBDatabase;
    let dead = 0;
    const onNoTransaction = () => dead++;
    expect(await writeIf(db, 'k', () => ({ next: 'v' }), { onNoTransaction })).toBe('failed');
    expect(await readAllClaims(db, { onNoTransaction })).toBeUndefined();
    expect(dead).toBe(2);
  });
});
