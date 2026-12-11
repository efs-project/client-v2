import type { Efs, Lens, PrincipalId } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import en from '../../ui/messages/en.json' with { type: 'json' };
import { refusalMessage } from './folder-requests.ts';
import {
  appendRows,
  composerCheck,
  continueThread,
  defaultFilter,
  filterInEffect,
  rowKey,
  shownRows,
  startThread,
  type ThreadState,
  threadNotice,
} from './thread-model.ts';
import {
  NOT_IN_THIS_VERSION,
  productionThreadSource,
  type TextRow,
  type TextsAtOpts,
  type TextsCursor,
  type TextsPage,
  type ThreadSource,
} from './thread-source.ts';
import { commentBody } from './thread-view.ts';

const efs = {} as Efs;
const lens = { principals: [] } as unknown as Lens;
const words = ['humanode', 'talk', 'view'];
const A = `0x${'a'.repeat(64)}` as PrincipalId;
const B = `0x${'b'.repeat(64)}` as PrincipalId;
const C = `0x${'c'.repeat(64)}` as PrincipalId;
const rec = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as `0x${string}`;
const row = (n: number, author = A, text = `comment ${n}`): TextRow => ({
  id: rec(n),
  author,
  entry: BigInt(n),
  text,
});

/** The SDK's cap on the authors listed per text: past it the page is PARTIAL. */
const AUTHORS_MAX = 64;

/**
 * The fake source (tests only), in the SDK's final shape (sdk-v2 draft #45): one row per (text,
 * author who says yes), newest text first; `limit` counts TEXTS a page (default 20), and a page
 * holds every row of each text it lists (up to 64 authors a text, past that PARTIAL); COMPLETE only
 * for a first page that holds the whole thread.
 */
function fakeSource(
  rows: readonly TextRow[],
  o: { fail?: (cursor: TextsCursor | undefined) => TextsPage | undefined } = {},
): ThreadSource & { calls: TextsAtOpts[] } {
  const calls: TextsAtOpts[] = [];
  // The texts in order, each with its authors' rows (rows of one text share its id and entry).
  const texts: TextRow[][] = [];
  for (const r of rows) {
    const last = texts.at(-1);
    if (last?.[0]?.id === r.id) last.push(r);
    else texts.push([r]);
  }
  return {
    calls,
    available: true,
    TEXT_MAX_BYTES: 255,
    textBytes: (text) => new TextEncoder().encode(text).length,
    planTextTag: async () => {
      throw new Error('not in these tests');
    },
    textsAt: async (_efs, _topic, opts) => {
      calls.push(opts);
      const failed = o.fail?.(opts.cursor);
      if (failed) return failed;
      const from = (opts.cursor?.at as number | undefined) ?? 0;
      const limit = opts.limit ?? 20;
      const listed = texts.slice(from, from + limit);
      const more = from + limit < texts.length;
      const cut = listed.some((authors) => authors.length > AUTHORS_MAX);
      return {
        status: 'PRESENT',
        rows: listed.flatMap((authors) => authors.slice(0, AUTHORS_MAX)),
        ...(more ? { next: { v: 1, at: from + limit } } : {}),
        coverage: from === 0 && !more && !cut ? 'COMPLETE' : 'PARTIAL',
      };
    },
  };
}

const signal = () => new AbortController().signal;
const page = (s: ThreadState | undefined) => {
  if (s?.phase !== 'page') throw new Error(`not a page: ${JSON.stringify(s)}`);
  return s;
};

describe('the thread, page by page', () => {
  // Newest first, as the read returns them (the chain's admission order): 5 is the newest.
  const thread = [5, 4, 3, 2, 1].map((n) => row(n, n % 2 ? A : B));

  it('reads in pages: More while there is a next, then the rest, in the read order', async () => {
    const source = fakeSource(thread);
    const first = page(await startThread(source, efs, { words, lens, limit: 2 }, signal()));
    expect(first.rows.map((r) => r.entry)).toEqual([5n, 4n]);
    expect(first.next).toBeDefined();
    expect(threadNotice(first, first.rows.length)).toEqual({
      id: 'files.thread.partial',
      count: 2,
    });
    const second = page(
      await continueThread(source, efs, first, { words, lens, limit: 2 }, signal()),
    );
    expect(second.rows.map((r) => r.entry)).toEqual([5n, 4n, 3n, 2n]);
    const third = page(
      await continueThread(source, efs, second, { words, lens, limit: 2 }, signal()),
    );
    expect(third.rows.map((r) => r.entry)).toEqual([5n, 4n, 3n, 2n, 1n]);
    expect(third.next).toBeUndefined();
    // Every read is the Everyone view, in the Lens given, carrying the cursor it was handed.
    expect(source.calls.map((c) => [c.view, c.lens, c.limit, c.cursor?.at])).toEqual([
      ['everyone', lens, 2, undefined],
      ['everyone', lens, 2, 2],
      ['everyone', lens, 2, 4],
    ]);
  });

  it('a thread read to its end from a cursor is never said to be all of it', async () => {
    const source = fakeSource(thread);
    let s = page(await startThread(source, efs, { words, lens, limit: 3 }, signal()));
    s = page(await continueThread(source, efs, s, { words, lens, limit: 3 }, signal()));
    expect(s.coverage).toBe('PARTIAL');
    expect(threadNotice(s, 5)).toEqual({ id: 'files.thread.partialEnd', count: 5 });
  });

  it('a first page with a next is partial even if the read says COMPLETE', async () => {
    const source: ThreadSource = {
      ...fakeSource([]),
      textsAt: async () => ({
        status: 'PRESENT',
        rows: [row(1)],
        next: { v: 1 },
        coverage: 'COMPLETE',
      }),
    };
    const s = page(await startThread(source, efs, { words, lens }, signal()));
    expect(s.coverage).toBe('PARTIAL');
    expect(threadNotice(s, 1)?.id).toBe('files.thread.partial');
  });

  it('says "No comments yet" only for a COMPLETE read with no rows', async () => {
    const empty = page(await startThread(fakeSource([]), efs, { words, lens }, signal()));
    expect(threadNotice(empty, 0)).toEqual({ id: 'files.thread.empty' });
    // PARTIAL and empty (the index couldn't vouch): never "none".
    const partial: ThreadState = { ...empty, coverage: 'PARTIAL' };
    expect(threadNotice(partial, 0)).toEqual({ id: 'files.thread.partialEnd', count: 0 });
    // Every comment filtered out (verified only) is not an empty thread either.
    const filtered: ThreadState = { ...empty, rows: [row(1)] };
    expect(threadNotice(filtered, 0)).toEqual({ id: 'files.thread.all', count: 0 });
  });

  it('UNKNOWN says it could not be read (Try again), never "No comments"', async () => {
    const source = fakeSource([], {
      fail: () => ({ status: 'UNKNOWN', reason: { code: 'BEHIND', retry: 'transient' } }),
    });
    const s = await startThread(source, efs, { words, lens }, signal());
    expect(s).toEqual({ phase: 'unknown', reason: { code: 'BEHIND', retry: 'transient' } });
    expect(threadNotice(s as ThreadState, 0)).toEqual({ id: 'files.thread.unknown' });
    expect(en['files.thread.unknown']).toBe("Couldn't read the discussion right now.");
  });

  it('the production source, until the SDK is vendored: "not available in this version yet"', async () => {
    const s = await startThread(productionThreadSource, efs, { words, lens }, signal());
    expect(s).toMatchObject({ phase: 'unknown', reason: { code: NOT_IN_THIS_VERSION } });
    expect(threadNotice(s as ThreadState, 0)).toEqual({ id: 'files.thread.unavailable' });
    expect(en['files.thread.unavailable']).toBe("Comments aren't available in this version yet.");
    expect(productionThreadSource.available).toBe(false);
    const plan = await productionThreadSource.planTextTag(efs, {} as never, {
      topic: words,
      text: 'hi',
    });
    expect(plan).toMatchObject({ status: 'UNKNOWN', reason: { code: NOT_IN_THIS_VERSION } });
  });

  it('a failed More keeps the rows and says so; a stale cursor reads from the start', async () => {
    let failNext: TextsPage | undefined;
    const source = fakeSource(thread, { fail: (c) => (c ? failNext : undefined) });
    const first = page(await startThread(source, efs, { words, lens, limit: 2 }, signal()));
    failNext = { status: 'UNKNOWN', reason: { code: 'UNAVAILABLE', retry: 'transient' } };
    const failed = page(
      await continueThread(source, efs, first, { words, lens, limit: 2 }, signal()),
    );
    expect(failed.rows).toEqual(first.rows);
    expect(failed.more).toEqual({ status: 'failed', reason: failNext.reason });
    failNext = { status: 'UNKNOWN', reason: { code: 'BASIS_STALE', retry: 'after-replan' } };
    const again = page(
      await continueThread(source, efs, first, { words, lens, limit: 2 }, signal()),
    );
    expect(again.rows.map((r) => r.entry)).toEqual([5n, 4n]);
    expect(source.calls.at(-1)?.cursor).toBeUndefined();
  });

  it('an aborted read shows nothing', async () => {
    const c = new AbortController();
    c.abort();
    expect(await startThread(fakeSource(thread), efs, { words, lens }, c.signal)).toBeUndefined();
  });

  it('one text by two authors: two rows with the same id and entry, keyed apart, both shown', async () => {
    // The SDK's shape: one row per (text, author who says yes), the text's id and entry shared.
    const both = [row(7, A, 'Same words.'), row(7, B, 'Same words.')];
    expect(both[0]?.id).toBe(both[1]?.id);
    expect(both[0]?.entry).toBe(both[1]?.entry);
    const s = page(await startThread(fakeSource(both), efs, { words, lens }, signal()));
    expect(s.rows).toEqual(both);
    expect(new Set(s.rows.map(rowKey)).size).toBe(2);
    expect(shownRows(s.rows, 'everyone', () => false).rows).toEqual(both);
    expect(threadNotice(s, 2)).toEqual({ id: 'files.thread.all', count: 2 });
    // Verified only keeps the verified author's row, and counts the other as not shown.
    expect(shownRows(s.rows, 'verified', (r) => r.author === A)).toEqual({
      rows: [both[0]],
      hidden: 1,
    });
  });

  it('limit counts texts, not rows: a page can hold more rows than the limit', async () => {
    // Text 9 by three authors, text 8 by one, text 7 by one: limit 2 lists 9 and 8 (4 rows).
    const thread = [row(9, A), row(9, B), row(9, C), row(8, A), row(7, B)];
    const source = fakeSource(thread);
    const first = page(await startThread(source, efs, { words, lens, limit: 2 }, signal()));
    expect(first.rows).toEqual(thread.slice(0, 4));
    expect(threadNotice(first, 4)).toEqual({ id: 'files.thread.partial', count: 4 });
    const rest = page(
      await continueThread(source, efs, first, { words, lens, limit: 2 }, signal()),
    );
    expect(rest.rows).toEqual(thread);
    // Without a limit the SDK's default applies (the client sends none).
    await startThread(source, efs, { words, lens }, signal());
    expect(source.calls.at(-1)?.limit).toBeUndefined();
  });

  it('a text with more than 64 authors makes the page PARTIAL: the partial line', async () => {
    const authors = Array.from(
      { length: 65 },
      (_, i) => `0x${(i + 1).toString(16).padStart(64, '0')}` as PrincipalId,
    );
    const s = page(
      await startThread(
        fakeSource(authors.map((a) => row(5, a, 'Popular.'))),
        efs,
        { words, lens },
        signal(),
      ),
    );
    expect(s.rows).toHaveLength(64);
    expect(s.next).toBeUndefined();
    expect(s.coverage).toBe('PARTIAL');
    // Never "N comments" as if that were all of them.
    expect(threadNotice(s, 64)).toEqual({ id: 'files.thread.partialEnd', count: 64 });
  });

  it('a page that repeats a row already held does not list it twice', () => {
    const held = [row(9, A), row(9, B)];
    expect(appendRows(held, [row(9, B), row(8, A)])).toEqual([...held, row(8, A)]);
  });
});

describe('who the thread shows', () => {
  const rows = [row(3, A), row(2, B), row(1, A)];
  const verified = (r: TextRow) => r.author === A;

  it('VERIFIED_HUMANS: verified humans only by default; the switch shows everyone', () => {
    expect(defaultFilter('VERIFIED_HUMANS')).toBe('verified');
    const def = filterInEffect(true, undefined, 'VERIFIED_HUMANS');
    expect(shownRows(rows, def, verified)).toEqual({ rows: [rows[0], rows[2]], hidden: 1 });
    const everyone = filterInEffect(true, 'everyone', 'VERIFIED_HUMANS');
    expect(shownRows(rows, everyone, verified)).toEqual({ rows, hidden: 0 });
    // And back again.
    expect(filterInEffect(true, 'verified', 'VERIFIED_HUMANS')).toBe('verified');
  });

  it('a local chain (TEST gate, no marks): everyone, and nothing to switch', () => {
    expect(defaultFilter('TEST')).toBe('everyone');
    expect(filterInEffect(false, undefined, 'TEST')).toBe('everyone');
    // Even a choice made elsewhere can't filter without marks.
    expect(filterInEffect(false, 'verified', 'VERIFIED_HUMANS')).toBe('everyone');
  });
});

describe('the comment box', () => {
  const source = fakeSource([]);

  it('counts UTF-8 bytes with the source rule, as "N of 255 bytes"', () => {
    expect(composerCheck('hello', source)).toEqual({ bytes: 5, max: 255 });
    // é is 2 bytes, 🙂 is 4.
    expect(composerCheck('é🙂', source)).toEqual({ bytes: 6, max: 255 });
    expect(en['files.thread.counter']).toContain('{$bytes :number} of {$max :number} bytes');
    expect(en['files.thread.counter']).toContain("a line break isn't allowed");
  });

  it('refuses nothing typed and anything over the limit before the review', () => {
    expect(composerCheck('', source).problem).toBe('empty');
    expect(composerCheck('x'.repeat(255), source).problem).toBeUndefined();
    expect(composerCheck('x'.repeat(256), source)).toEqual({
      bytes: 256,
      max: 255,
      problem: 'tooLong',
    });
    // 128 two-byte letters: 128 characters, 256 bytes.
    expect(composerCheck('é'.repeat(128), source).problem).toBe('tooLong');
  });
});

describe('a comment as shown', () => {
  const t = (id: string) => id;

  it('is plain text: "<b>" is a text value, never part of the markup', () => {
    const result = commentBody({ text: '<b>bold</b> & <img src=x onerror=alert(1)>' }, t as never);
    expect(result.strings.join('')).not.toContain('<b>');
    expect(result.strings.join('')).toContain('translate="no"');
    expect(result.values).toEqual(['<b>bold</b> & <img src=x onerror=alert(1)>']);
  });

  it('an unreadable comment says so, never dropped', () => {
    const result = commentBody({ unreadable: true }, t as never);
    expect(result.values).toEqual(['files.thread.unreadable']);
  });
});

describe('a comment refused before review', () => {
  it('ALREADY_TAGGED (any yes already given to this text here) and TOPIC_ABSENT say so', () => {
    expect(en[refusalMessage('ALREADY_TAGGED') as keyof typeof en]).toBe(
      "You've already posted this here.",
    );
    expect(refusalMessage('TOPIC_ABSENT')).toBe('files.thread.refused.topicAbsent');
    for (const code of ['TEXT_EMPTY', 'TEXT_TOO_LONG', 'TEXT_NOT_ALLOWED'])
      expect(refusalMessage(code)).not.toBe('files.refused.unknown');
  });
});
