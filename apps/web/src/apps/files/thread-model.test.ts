import type { Efs, Lens, PrincipalId } from '@efs/sdk';
import type {
  LookupCursor,
  LookupPage,
  TextRow,
  TextsOpts,
  TextsPage,
  TopicCursor,
} from '@efs/sdk/tags';
import { describe, expect, it } from 'vitest';
import { withEveryone } from '../../session/lens-everyone.ts';
import { nothing } from '../../ui/element.ts';
import en from '../../ui/messages/en.json' with { type: 'json' };
import { fromEveryoneMark, strangersMark } from './everyone-mark.ts';
import { refusalMessage } from './folder-requests.ts';
import { humanBadge, type MarkContext } from './human-mark-view.ts';
import { READ_ON_PAGES } from './read-again.ts';
import {
  addAuthors,
  composerCheck,
  continueThread,
  filterInEffect,
  listedRows,
  mergeRows,
  morePeopleRows,
  readMoreAuthors,
  rowKey,
  shownRows,
  startThread,
  type ThreadState,
  threadNotice,
  verifiedRow,
} from './thread-model.ts';
import { loadThreadSource, type ThreadSource } from './thread-source.ts';
import { commentAuthor, commentBody, morePeopleLine } from './thread-view.ts';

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

// The SDK's page shapes (@efs/sdk/tags TextsPage), with the parts these tests don't read filled in.
// The tests' Lens is the everyone token alone, so their pages are the everyone tier's unless a test
// says otherwise (fakeSource's lensTexts).
const PRESENT_BASE = {
  kind: 'efs.textsPage',
  tier: 'everyone',
  place: rec(0),
  other: 0,
  basis: {} as never,
  evidence: {} as never,
} as const;
const UNKNOWN_BASE = {
  kind: 'efs.textsPage',
  tier: 'everyone',
  place: rec(0),
  evidence: {} as never,
} as const;
/** A fake cursor: where the next page starts, in texts. */
const cur = (at = 0) => ({ v: 1, at }) as unknown as TopicCursor;
const atOf = (c: TopicCursor | undefined) => (c as unknown as { at?: number } | undefined)?.at;

/** The SDK's cap on the authors listed per text: past it the page is PARTIAL. */
const AUTHORS_MAX = 64;
/** A fake authors cursor: the text, and where its next authors start. */
const authorsCur = (id: string, at: number) =>
  ({ v: 1, query: id, next: at }) as unknown as LookupCursor;
const authorsAtOf = (c: LookupCursor | undefined) =>
  (c as unknown as { next?: number } | undefined)?.next ?? 0;
/** A principal by number (many authors of one text). */
const who = (n: number) => `0x${(0x1000 + n).toString(16).padStart(64, '0')}` as PrincipalId;

/**
 * The fake source (tests only), in the SDK's final shape (sdk-v2 draft #45): one row per (text,
 * author who says yes), newest text first; `limit` counts TEXTS a page (default 20), and a page
 * holds every row of each text it lists (up to 64 authors a text, past that PARTIAL); COMPLETE only
 * on the listing's last page, when no text's authors were cut. The first `lensTexts` texts are the
 * lens tier (pages of their own; its last page's `next` starts the everyone tier), the rest the
 * everyone tier.
 */
function fakeSource(
  rows: readonly TextRow[],
  o: {
    fail?: (cursor: TopicCursor | undefined) => TextsPage | undefined;
    failAuthors?: (cursor: LookupCursor | undefined) => LookupPage<PrincipalId> | undefined;
    lensTexts?: number;
  } = {},
): ThreadSource & { calls: TextsOpts[] } {
  const calls: TextsOpts[] = [];
  // The texts in order, each with its authors' rows (rows of one text share its id and entry).
  const texts: TextRow[][] = [];
  for (const r of rows) {
    const last = texts.at(-1);
    if (last?.[0]?.id === r.id) last.push(r);
    else texts.push([r]);
  }
  return {
    calls,
    TEXT_MAX_BYTES: 255,
    textBytes: (text) => new TextEncoder().encode(text).length,
    planTextTag: async () => {
      throw new Error('not in these tests');
    },
    textsAt: async (_efs, _topic, opts) => {
      calls.push(opts);
      const failed = o.fail?.(opts.cursor);
      if (failed) return failed;
      const from = atOf(opts.cursor) ?? 0;
      const limit = opts.limit ?? 20;
      const lensTexts = o.lensTexts ?? 0;
      const tier = from < lensTexts ? 'lens' : 'everyone';
      const end = tier === 'lens' ? Math.min(from + limit, lensTexts) : from + limit;
      const listed = texts.slice(from, end);
      const more = end < texts.length;
      const cut = listed.some((authors) => authors.length > AUTHORS_MAX);
      return {
        ...PRESENT_BASE,
        tier,
        status: 'PRESENT',
        // A text with more authors than were read: its rows say so (authors PARTIAL).
        rows: listed.flatMap((authors) =>
          authors.slice(0, AUTHORS_MAX).map((r) =>
            authors.length > AUTHORS_MAX
              ? {
                  ...r,
                  authors: 'PARTIAL' as const,
                  authorsNext: authorsCur(r.id, AUTHORS_MAX),
                }
              : r,
          ),
        ),
        finished: !more,
        ...(more ? { next: cur(end) } : {}),
        dedup: { state: 'COMPLETE', dropped: 0 },
        coverage: !more && !cut ? 'COMPLETE' : 'PARTIAL',
      };
    },
    // A text's authors from a cursor, `limit` a call (default 64), in the read's order.
    textAuthorsAt: async (_efs, _topic, id, opts) => {
      const failed = o.failAuthors?.(opts.cursor);
      if (failed) return failed;
      const all = texts.find((authors) => authors[0]?.id === id) ?? [];
      const from = authorsAtOf(opts.cursor);
      const to = from + (opts.limit ?? AUTHORS_MAX);
      const more = to < all.length;
      return {
        kind: 'efs.lookupPage',
        status: 'PRESENT',
        rows: all.slice(from, to).flatMap((r) => (r.author ? [r.author] : [])),
        finished: !more,
        ...(more ? { next: authorsCur(id, to) } : {}),
        skipped: { notOwnFold: 0 },
        basis: {} as never,
        evidence: {} as never,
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
    // Every read is in the Lens given with EVERYONE last (S2: no `view`), carrying the cursor it
    // was handed.
    const everyone = withEveryone(lens);
    expect(source.calls.map((c) => [c.lens, c.limit, atOf(c.cursor)])).toEqual([
      [everyone, 2, undefined],
      [everyone, 2, 2],
      [everyone, 2, 4],
    ]);
  });

  it('a thread read to its end says what its last page says (pack note item 4)', async () => {
    const source = fakeSource(thread);
    let s = page(await startThread(source, efs, { words, lens, limit: 3 }, signal()));
    s = page(await continueThread(source, efs, s, { words, lens, limit: 3 }, signal()));
    expect(s.next).toBeUndefined();
    expect(s.coverage).toBe('COMPLETE');
    expect(threadNotice(s, 5)).toEqual({ id: 'files.thread.all', count: 5 });
    // One call from the origin whose index couldn't vouch (PARTIAL, INDEX_PARTIAL): may not be all.
    const partial = fakeSource(thread);
    const last = partial.textsAt;
    partial.textsAt = async (...a) => {
      const p = await last(...a);
      return p.status === 'PRESENT' && !p.next ? { ...p, coverage: 'PARTIAL' } : p;
    };
    const q = page(await startThread(partial, efs, { words, lens }, signal()));
    expect(threadNotice(q, 5)).toEqual({ id: 'files.thread.partialEnd', count: 5 });
    // An empty thread under EVERYONE: the lens tier's end, then everyone's (read on from a
    // cursor; since sdk-v2 #61 the SDK calls a listing read whole across a cursor chain COMPLETE,
    // vouched in the sealed cursor): "No comments yet".
    const empty = fakeSource([], { lensTexts: 0 });
    empty.textsAt = async (_e, _t, o) => ({
      ...PRESENT_BASE,
      status: 'PRESENT',
      tier: o.cursor ? 'everyone' : 'lens',
      rows: [],
      finished: o.cursor !== undefined,
      ...(o.cursor ? {} : { next: cur(0) }),
      dedup: { state: 'COMPLETE', dropped: 0 },
      coverage: o.cursor ? 'COMPLETE' : 'PARTIAL',
    });
    const none = page(await startThread(empty, efs, { words, lens }, signal()));
    expect(threadNotice(none, 0)).toEqual({ id: 'files.thread.empty' });
  });

  it('a first page with a next is partial even if the read says COMPLETE', async () => {
    const source: ThreadSource = {
      ...fakeSource([]),
      textsAt: async () => ({
        ...PRESENT_BASE,
        status: 'PRESENT',
        rows: [row(1)],
        finished: false,
        next: cur(),
        dedup: { state: 'COMPLETE', dropped: 0 },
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
      fail: () => ({
        ...UNKNOWN_BASE,
        status: 'UNKNOWN',
        reason: { code: 'CHAIN_STALLED', retry: 'transient' },
      }),
    });
    const s = await startThread(source, efs, { words, lens }, signal());
    expect(s).toEqual({ phase: 'unknown', reason: { code: 'CHAIN_STALLED', retry: 'transient' } });
    expect(threadNotice(s as ThreadState, 0)).toEqual({ id: 'files.thread.unknown' });
    expect(en['files.thread.unknown']).toBe("Couldn't read the discussion right now.");
  });

  it('a failed More keeps the rows and says so; a stale cursor reads from the start', async () => {
    let failNext: TextsPage | undefined;
    const source = fakeSource(thread, { fail: (c) => (c ? failNext : undefined) });
    const first = page(await startThread(source, efs, { words, lens, limit: 2 }, signal()));
    failNext = {
      ...UNKNOWN_BASE,
      status: 'UNKNOWN',
      reason: { code: 'RPC_UNAVAILABLE', retry: 'transient' },
    };
    const failed = page(
      await continueThread(source, efs, first, { words, lens, limit: 2 }, signal()),
    );
    expect(failed.rows).toEqual(first.rows);
    expect(failed.more).toEqual({ status: 'failed', reason: failNext.reason });
    failNext = {
      ...UNKNOWN_BASE,
      status: 'UNKNOWN',
      reason: { code: 'BASIS_STALE', retry: 'after-replan' },
    };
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
    expect(s.rows.every((r) => r.authors === 'PARTIAL')).toBe(true);
    expect(s.next).toBeUndefined();
    expect(s.coverage).toBe('PARTIAL');
    // Never "N comments" as if that were all of them.
    expect(threadNotice(s, 64)).toEqual({ id: 'files.thread.partialEnd', count: 64 });
  });

  it('a page that repeats a row already held does not list it twice', () => {
    const held = [row(9, A), row(9, B)];
    expect(mergeRows(held, [row(9, B), row(8, A)])).toEqual([...held, row(8, A)]);
  });

  it('dedup BOUNDED (past its memory a text may come again): no row doubles on screen', async () => {
    const pages: TextsPage[] = [
      {
        ...PRESENT_BASE,
        status: 'PRESENT',
        rows: [row(9, A), row(9, B), row(8, A)],
        finished: false,
        next: cur(1),
        dedup: { state: 'COMPLETE', dropped: 0 },
        coverage: 'PARTIAL',
      },
      {
        // Text 9 again, with all its rows, past the cursor's memory.
        ...PRESENT_BASE,
        status: 'PRESENT',
        rows: [row(9, A), row(9, B), row(7, C)],
        finished: true,
        dedup: { state: 'BOUNDED', dropped: 0 },
        coverage: 'COMPLETE',
      },
    ];
    let call = 0;
    const source: ThreadSource = {
      ...fakeSource([]),
      textsAt: async () => pages[call++] as TextsPage,
    };
    const first = page(await startThread(source, efs, { words, lens }, signal()));
    const rest = page(await continueThread(source, efs, first, { words, lens }, signal()));
    expect(rest.rows).toEqual([row(9, A), row(9, B), row(8, A), row(7, C)]);
    expect(new Set(rest.rows.map(rowKey)).size).toBe(rest.rows.length);
    // Finished: no More. Its end was read on from a cursor, and the SDK says COMPLETE (sdk-v2 #61):
    // the end of the listing is the end of the thread.
    expect(rest.next).toBeUndefined();
    expect(threadNotice(rest, 4)?.id).toBe('files.thread.all');
  });

  it('a short or empty page is read on from at once; the listing ends only with no next', async () => {
    const short: TextsPage = {
      ...PRESENT_BASE,
      status: 'PRESENT',
      rows: [],
      finished: false,
      next: cur(1),
      dedup: { state: 'COMPLETE', dropped: 0 },
      coverage: 'PARTIAL',
    };
    const withRow: TextsPage = { ...short, rows: [row(3)], next: cur(3) };
    const pages = [short, { ...short, next: cur(2) }, withRow];
    let call = 0;
    const source: ThreadSource = {
      ...fakeSource([]),
      textsAt: async () => pages[Math.min(call++, pages.length - 1)] as TextsPage,
    };
    const s = page(await startThread(source, efs, { words, lens }, signal()));
    // Two empty pages read past without a stop; the third gave a row, and has a next: More.
    expect(call).toBe(3);
    expect(s.rows.map((r) => r.entry)).toEqual([3n]);
    expect(s.next).toBeDefined();
    expect(threadNotice(s, 1)).toEqual({ id: 'files.thread.partial', count: 1 });
    const { next: _n, ...last } = { ...short, finished: true };
    const ended = page(
      await startThread({ ...source, textsAt: async () => last }, efs, { words, lens }, signal()),
    );
    expect(ended.next).toBeUndefined();
  });

  it('a text posted by more people than were read says so once, under its last row shown', () => {
    const wide = [A, B, C].map((a) => ({
      ...row(4, a, 'Many say this.'),
      authors: 'PARTIAL' as const,
    }));
    const rows = [...wide, row(3, A)];
    expect([...morePeopleRows(rows)]).toEqual([rowKey(wide[2] as TextRow)]);
    // Filtered to fewer rows (verified only), the line moves to the last one still shown.
    expect([...morePeopleRows(rows.slice(0, 2))]).toEqual([rowKey(wide[1] as TextRow)]);
    expect(morePeopleRows([row(3, A)]).size).toBe(0);
    const t = ((id: string) => id) as never;
    expect(morePeopleLine(t).values).toEqual(['files.thread.morePeople']);
    expect(en['files.thread.morePeople']).toBe('Posted by more people than shown here.');
  });
  it('a row with no author found: "Author unknown", keyed (id, unknown), hidden under verified only', async () => {
    const lost: TextRow = { ...row(6, A, 'Who said this?'), author: undefined, authors: 'PARTIAL' };
    const rows = [row(6, A, 'Who said this?'), lost];
    const s = page(
      await startThread(
        {
          ...fakeSource([]),
          textsAt: async () => ({
            ...PRESENT_BASE,
            status: 'PRESENT',
            rows,
            finished: true,
            dedup: { state: 'COMPLETE', dropped: 0 },
            coverage: 'COMPLETE',
          }),
        },
        efs,
        { words, lens },
        signal(),
      ),
    );
    // Any row with authors PARTIAL leaves the count unconfirmed: the partial line.
    expect(s.coverage).toBe('PARTIAL');
    expect(threadNotice(s, 2)).toEqual({ id: 'files.thread.partialEnd', count: 2 });
    expect(rowKey(lost)).toBe(`${rec(6)}|?`);
    expect(new Set(s.rows.map(rowKey)).size).toBe(2);
    // Never verified, even where every author is.
    const everyAuthor = (r: TextRow) => verifiedRow(r, () => true);
    expect(everyAuthor(lost)).toBe(false);
    expect(shownRows(s.rows, 'verified', everyAuthor)).toEqual({ rows: [rows[0]], hidden: 1 });
    expect(shownRows(s.rows, 'everyone', everyAuthor).rows).toEqual(rows);
    // Shown as "Author unknown", never as an empty name.
    const t = ((id: string) => id) as never;
    expect(commentAuthor(lost, (p) => p, t).values).toEqual(['files.thread.authorUnknown']);
    // The name is shown by the names rule (ui/visible-text.ts): one run of text here.
    expect(commentAuthor(rows[0] as TextRow, (p) => `name of ${p}`, t).values).toEqual([
      [`name of ${A}`],
    ]);
    expect(en['files.thread.authorUnknown']).toBe('Author unknown');
  });
});

describe('who the thread shows', () => {
  const VERIFIED = `0x${'5'.repeat(40)}`;
  const OTHER = `0x${'6'.repeat(40)}`;
  const rows = [row(3, A), row(2, B), row(1, A)];
  const verified = (r: TextRow) => r.author === A;

  it('VERIFIED_HUMANS: everyone by default; the switch ("Verified humans only") lists theirs only', () => {
    const def = filterInEffect(true, undefined);
    expect(def).toBe('everyone');
    expect(shownRows(rows, def, verified)).toEqual({ rows, hidden: 0 });
    const only = filterInEffect(true, 'verified');
    expect(shownRows(rows, only, verified)).toEqual({ rows: [rows[0], rows[2]], hidden: 1 });
    // And back again.
    expect(filterInEffect(true, 'everyone')).toBe('everyone');
    expect(en['files.thread.verifiedOnly']).toBe('Verified humans only');
  });

  it('a local chain (TEST gate, no marks): everyone, and nothing to switch', () => {
    expect(filterInEffect(false, undefined)).toBe('everyone');
    // Even a choice made elsewhere can't filter without marks.
    expect(filterInEffect(false, 'verified')).toBe('everyone');
  });

  it('a verified author gets a small visible "Verified" mark; anyone else, nothing', () => {
    const marks = { [VERIFIED]: 'verified', [OTHER]: 'not-verified' } as Record<string, string>;
    const ctx = {
      marks: { of: (_s: unknown, account: string) => ({ get: () => marks[account] }) },
      source: { network: 'Humanode' },
      scope: new AbortController().signal,
      t: (id: string) => id,
    } as unknown as MarkContext;
    const badge = humanBadge(ctx, VERIFIED);
    expect(badge).not.toBe(nothing);
    expect((badge as { values: unknown[] }).values).toContain('files.human.verified');
    expect(en['files.human.verified']).toBe('Verified');
    expect(humanBadge(ctx, OTHER)).toBe(nothing);
    // Not checked yet, or no source at all (a local chain): nothing.
    expect(humanBadge(ctx, `0x${'9'.repeat(40)}`)).toBe(nothing);
    expect(humanBadge(undefined, VERIFIED)).toBe(nothing);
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

  // At the edge with a multi-byte last character, on the SDK's own rule (textBytes, TEXT_MAX_BYTES)
  // as well as the fake's: € is 3 bytes in UTF-8.
  it('255 bytes whose last character is 3 bytes: accepted', async () => {
    const text = `${'a'.repeat(252)}€`;
    expect(text.length).toBe(253);
    for (const rule of [source, await loadThreadSource()]) {
      expect(composerCheck(text, rule)).toEqual({ bytes: 255, max: 255 });
    }
  });

  it('one byte more (256, the 3-byte character crossing the limit): refused before signing', async () => {
    const text = `${'a'.repeat(253)}€`;
    for (const rule of [source, await loadThreadSource()]) {
      // tooLong: the box says so and Review stays disabled, so nothing is planned or signed.
      expect(composerCheck(text, rule)).toEqual({ bytes: 256, max: 255, problem: 'tooLong' });
    }
  });
});

describe('a comment as shown', () => {
  const t = (id: string) => id;

  it('is plain text: "<b>" is a text value, never part of the markup', () => {
    const result = commentBody({ text: '<b>bold</b> & <img src=x onerror=alert(1)>' }, t as never);
    expect(result.strings.join('')).not.toContain('<b>');
    expect(result.strings.join('')).toContain('translate="no"');
    // Shown by the free-text rule (ui/visible-text.ts): one run of text, as written.
    expect(result.values).toEqual([['<b>bold</b> & <img src=x onerror=alert(1)>']]);
  });

  it('an unreadable comment says so, never dropped', () => {
    const result = commentBody(
      { text: undefined, unreadable: { code: 'DIGEST_MISMATCH' } },
      t as never,
    );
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

describe('"Show more": a text\'s further authors (textAuthorsAt)', () => {
  // Text 2 by 134 people (64 read with the page, then 64, then 6); text 1 by A alone, below it.
  const wide = Array.from({ length: 134 }, (_, i) => row(2, who(i), 'Many say this.'));
  const thread = [...wide, row(1, A)];
  const last = (rows: readonly TextRow[], id: string) =>
    rows.findLast((r) => r.id === id) as TextRow;

  it("reads on from the row's authorsNext, adds rows keyed (id, author), and keeps the button while there is more", async () => {
    const source = fakeSource(thread);
    const s = page(await startThread(source, efs, { words, lens }, signal()));
    expect(s.rows).toHaveLength(65);
    const first = last(s.rows, rec(2));
    expect(first.authorsNext).toBeDefined();
    expect([...morePeopleRows(s.rows)]).toEqual([rowKey(first)]);

    const more = await readMoreAuthors(source, efs, words, first, signal());
    if (more?.status !== 'ok') throw new Error(`not read: ${JSON.stringify(more)}`);
    expect(more.authors).toHaveLength(64);
    const rows = addAuthors(s.rows, rec(2), more);
    expect(rows).toHaveLength(129);
    // In place: the text's new rows right after its last, text 1 still last.
    expect(rows.at(-1)).toEqual(row(1, A));
    expect(rows.slice(0, 128).map((r) => r.author)).toEqual(
      wide.slice(0, 128).map((r) => r.author),
    );
    expect(new Set(rows.map(rowKey)).size).toBe(129);
    // A further authorsNext: still PARTIAL, the line and its button once, under the new last row.
    const second = last(rows, rec(2));
    expect(second.authors).toBe('PARTIAL');
    expect(authorsAtOf(second.authorsNext)).toBe(128);
    expect([...morePeopleRows(rows)]).toEqual([rowKey(second)]);

    const rest = await readMoreAuthors(source, efs, words, second, signal());
    if (rest?.status !== 'ok') throw new Error('not read');
    expect(rest.next).toBeUndefined();
    const all = addAuthors(rows, rec(2), rest);
    expect(all).toHaveLength(135);
    // Every author read: no PARTIAL, no line, no button.
    expect(all.some((r) => r.authors === 'PARTIAL' || r.authorsNext)).toBe(false);
    expect(morePeopleRows(all).size).toBe(0);
    expect(source.calls).toHaveLength(1);
  });

  it('never adds an author already shown; a row with no author found gives way to the authors read', () => {
    const lost: TextRow = {
      ...row(4, A, 'Said by many.'),
      author: undefined,
      authors: 'PARTIAL',
      authorsNext: authorsCur(rec(4), 64),
    };
    const rows = [row(5, B), lost, row(3, C)];
    const out = addAuthors(rows, rec(4), { status: 'ok', authors: [A, B] });
    expect(out.map(rowKey)).toEqual([
      rowKey(row(5, B)),
      rowKey(row(4, A)),
      rowKey(row(4, B)),
      rowKey(row(3, C)),
    ]);
    expect(out[1]).toEqual(row(4, A, 'Said by many.'));
    // An author already listed for the text is not listed twice.
    const again = addAuthors(out, rec(4), { status: 'ok', authors: [B] });
    expect(again).toEqual(out);
    // Nobody found even now: "Author unknown" stays.
    expect(addAuthors(rows, rec(4), { status: 'ok', authors: [] })[1]?.author).toBeUndefined();
  });

  it('a failed read keeps the rows and says so, with Try again', async () => {
    const reason = { code: 'RPC_UNAVAILABLE' } as const;
    const source = fakeSource(thread, {
      failAuthors: () => ({
        kind: 'efs.lookupPage',
        status: 'UNKNOWN',
        reason: reason as never,
        evidence: {} as never,
      }),
    });
    const s = page(await startThread(source, efs, { words, lens }, signal()));
    const more = await readMoreAuthors(source, efs, words, last(s.rows, rec(2)), signal());
    expect(more).toEqual({ status: 'failed', reason });
    const t = ((id: string) => id) as never;
    const failed = morePeopleLine(t, { more: more as never, onShow: () => {} });
    const text = JSON.stringify(failed.values, (_k, v) => (typeof v === 'function' ? 'fn' : v));
    expect(text).toContain('files.thread.moreAgain');
    expect(text).toContain('files.thread.morePeopleFailed');
    expect(en['files.thread.morePeopleFailed']).toBe("Couldn't read more people right now.");
  });

  it('offers "Show more" only with somewhere to read on from; aborted, nothing', async () => {
    const t = ((id: string) => id) as never;
    const idle = morePeopleLine(t, { more: undefined, onShow: () => {} });
    expect(idle.values).toContain('files.thread.morePeopleShow');
    expect(en['files.thread.morePeopleShow']).toBe('Show more');
    const source = fakeSource(thread);
    expect(await readMoreAuthors(source, efs, words, row(1, A), signal())).toBeUndefined();
    const gone = new AbortController();
    gone.abort();
    const s = page(await startThread(source, efs, { words, lens }, signal()));
    expect(
      await readMoreAuthors(source, efs, words, last(s.rows, rec(2)), gone.signal),
    ).toBeUndefined();
  });
});

describe('one ordered thread: the lens tier, then everyone (pack note item 2)', () => {
  const D = `0x${'d'.repeat(64)}` as PrincipalId;
  const mine = { principals: [A] } as unknown as Lens;
  const stranger = (n: number, author: PrincipalId): TextRow => ({
    ...row(n, author),
    fromEveryone: true,
  });
  // Lens tier: A's texts 8 and 5. Everyone tier: 9 by C, 8 by B (a stranger's yes to A's text 8),
  // 8 by D, 6 by C, then 4 by B.
  const lensRows = [row(8, A), row(5, A)];
  const everyoneRows = [
    stranger(9, C),
    stranger(8, B),
    stranger(8, D),
    stranger(6, C),
    stranger(4, B),
  ];
  // The fake groups texts by adjacent id: 9, 8 (B and D), then 6 and 4.

  it('reads the lens tier to its end first, then merges by entry, newest first', async () => {
    const source = fakeSource([...lensRows, ...everyoneRows], { lensTexts: 2 });
    const q = { words, lens: mine, limit: 1 };
    const first = page(await startThread(source, efs, q, signal()));
    // Lens pages (8, then 5), then everyone's first page (9): one press.
    expect(source.calls.map((c) => atOf(c.cursor))).toEqual([undefined, 1, 2]);
    const lenses = source.calls.map((c) => c.lens as Lens);
    expect(lenses.every((l) => l.principals.at(-1) === 'everyone')).toBe(true);
    expect(lenses[0]?.principals).toEqual([A, 'everyone']);
    // Everyone's frontier is 9: A's 8 and 5 wait below it (a stranger's newer text may come).
    expect(first.frontier).toBe(9n);
    expect(listedRows(first).map((r) => r.entry)).toEqual([9n]);
    expect(first.rows.map((r) => r.entry)).toEqual([9n, 8n, 5n]);
    const second = page(await continueThread(source, efs, first, q, signal()));
    // B's and D's yes to text 8 fold into A's row, behind the mark.
    expect(listedRows(second).map((r) => [r.entry, r.author, r.strangers])).toEqual([
      [9n, C, undefined],
      [8n, A, [B, D]],
    ]);
    let s = second;
    while (s.next) s = page(await continueThread(source, efs, s, q, signal()));
    expect(s.frontier).toBeUndefined();
    expect(listedRows(s).map((r) => [r.entry, r.author, r.fromEveryone ?? false])).toEqual([
      [9n, C, true],
      [8n, A, false],
      [6n, C, true],
      [5n, A, false],
      [4n, B, true],
    ]);
    expect(s.coverage).toBe('COMPLETE');
  });

  it('fold-in: a stranger is folded once, into the first lens row of the text; others stay rows', () => {
    const held = mergeRows([], [row(8, A), row(8, C), row(5, A)]);
    const merged = mergeRows(held, [stranger(8, B), stranger(8, B), stranger(7, D)]);
    expect(merged.map((r) => [r.entry, r.author, r.strangers])).toEqual([
      [8n, A, [B]],
      [8n, C, undefined],
      [7n, D, undefined],
      [5n, A, undefined],
    ]);
    // A stranger's row with no author found (authors PARTIAL) is never folded: it stays a row.
    const lost: TextRow = { ...stranger(8, B), author: undefined, authors: 'PARTIAL' };
    expect(mergeRows(held, [lost]).filter((r) => r.entry === 8n)).toHaveLength(3);
    // Strangers' rows of a text no lens row shows: one row each, never folded together.
    expect(mergeRows([], [stranger(6, B), stranger(6, D)])).toHaveLength(2);
  });

  it('an everyone page that ran out of its budget (UNFINISHED) is read on from, not a failure', async () => {
    let call = 0;
    const source = fakeSource([stranger(3, B)], {
      fail: (c) =>
        c === undefined && call++ === 0
          ? {
              ...UNKNOWN_BASE,
              status: 'UNKNOWN',
              reason: { code: 'UNFINISHED', retry: 'transient', next: cur(0) },
            }
          : undefined,
    });
    const s = page(await startThread(source, efs, { words, lens }, signal()));
    expect(s.rows.map((r) => r.entry)).toEqual([3n]);
    expect(source.calls.map((c) => atOf(c.cursor))).toEqual([undefined, 0]);
  });

  it('a refused cursor (CURSOR_REFUSED) or a stale basis reads again from the start', async () => {
    for (const code of ['CURSOR_REFUSED', 'BASIS_STALE'] as const) {
      let refuse = false;
      const source = fakeSource(
        [5, 4, 3].map((n) => stranger(n, B)),
        {
          fail: (c) =>
            refuse && c
              ? { ...UNKNOWN_BASE, status: 'UNKNOWN', reason: { code, retry: 'never' } }
              : undefined,
        },
      );
      const first = page(await startThread(source, efs, { words, lens, limit: 1 }, signal()));
      const second = page(
        await continueThread(source, efs, first, { words, lens, limit: 1 }, signal()),
      );
      refuse = true;
      const again = page(
        await continueThread(source, efs, second, { words, lens, limit: 1 }, signal()),
      );
      expect(again.rows.map((r) => r.entry)).toEqual([5n]);
      expect(source.calls.at(-1)?.cursor).toBeUndefined();
    }
  });
});

describe('reading on is paged, never endless (security review 2026-12-11)', () => {
  const empty = (next: TopicCursor): TextsPage => ({
    ...PRESENT_BASE,
    status: 'PRESENT',
    rows: [],
    finished: false,
    next,
    dedup: { state: 'COMPLETE', dropped: 0 },
    coverage: 'PARTIAL',
  });

  it('an endless run of empty pages stops at READ_ON_PAGES, with Keep looking and `next` kept', async () => {
    expect(READ_ON_PAGES).toBe(16);
    const source = fakeSource([], { fail: (c) => empty(cur((atOf(c) ?? 0) + 1)) });
    const first = page(await startThread(source, efs, { words, lens }, signal()));
    expect(source.calls).toHaveLength(READ_ON_PAGES);
    expect(first.unchecked).toBe(true);
    expect(atOf(first.next)).toBe(READ_ON_PAGES);
    expect(first.rows).toEqual([]);
    expect(threadNotice(first, 0)).toEqual({ id: 'files.thread.partial', count: 0 });
    // Keep looking reads the next budget on from where it stopped.
    const again = page(await continueThread(source, efs, first, { words, lens }, signal()));
    expect(source.calls).toHaveLength(2 * READ_ON_PAGES);
    expect(atOf(source.calls[READ_ON_PAGES]?.cursor)).toBe(READ_ON_PAGES);
    expect(again.unchecked).toBe(true);
  });

  it('a page that hands back the cursor it was read from fails, once read', async () => {
    const source = fakeSource([], { fail: (c) => empty(c ?? cur(0)) });
    const s = await startThread(source, efs, { words, lens }, signal());
    expect(s).toMatchObject({ phase: 'unknown', reason: { code: 'CLIENT_ERROR' } });
    expect(source.calls).toHaveLength(2);
    // The same for an UNFINISHED page whose `next` is its own cursor.
    const unfinished = fakeSource([], {
      fail: (c) => ({
        ...UNKNOWN_BASE,
        status: 'UNKNOWN',
        reason: { code: 'UNFINISHED', retry: 'transient', next: c ?? cur(0) } as never,
      }),
    });
    const u = await startThread(unfinished, efs, { words, lens }, signal());
    expect(u).toMatchObject({ phase: 'unknown', reason: { code: 'CLIENT_ERROR' } });
    expect(unfinished.calls).toHaveLength(2);
  });

  it('a source that refuses twice in a row stops after one restart, with Try again', async () => {
    let refuse = false;
    const source = fakeSource(
      [5, 4, 3].map((n) => row(n)),
      {
        fail: () =>
          refuse
            ? {
                ...UNKNOWN_BASE,
                status: 'UNKNOWN',
                reason: { code: 'BASIS_STALE', retry: 'never' },
              }
            : undefined,
      },
    );
    const first = page(await startThread(source, efs, { words, lens, limit: 1 }, signal()));
    refuse = true;
    const before = source.calls.length;
    const s = await continueThread(source, efs, first, { words, lens, limit: 1 }, signal());
    // The cursor read refused, the one restart from the start refused too: unknown, no third read.
    expect(source.calls.length - before).toBe(2);
    expect(source.calls.at(-1)?.cursor).toBeUndefined();
    expect(s).toMatchObject({ phase: 'unknown', reason: { code: 'BASIS_STALE' } });
    expect(threadNotice(s as ThreadState, 0)).toEqual({ id: 'files.thread.unknown' });
  });
});

describe('the "from everyone" mark (PM ruling)', () => {
  const t = ((id: string, v?: { count?: number }) => (v ? `${id}:${v.count}` : id)) as never;
  it('is one quiet wording, and strangers sit behind it, named when opened', () => {
    expect(en['files.mark.fromEveryone']).toBe('from everyone');
    expect(fromEveryoneMark(t).values).toEqual(['files.mark.fromEveryone']);
    expect(strangersMark(undefined, (p) => p, t)).toBe(nothing);
    expect(strangersMark([], (p) => p, t)).toBe(nothing);
    const shown = strangersMark([B, C], (p) => `name ${p.slice(2, 4)}`, t) as {
      values: unknown[];
    };
    expect(shown.values[0]).toBe('files.mark.alsoFromEveryone:2');
    expect(en['files.mark.alsoFromEveryone']).toContain('{{and {$count} more from everyone}}');
  });
});
