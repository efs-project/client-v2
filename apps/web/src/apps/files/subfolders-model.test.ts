import type { SubfolderMine, SubfolderRow, SubfoldersPage } from '@efs/sdk/tags';
import { checkWord } from '@efs/sdk/tags';
import { describe, expect, it } from 'vitest';
import {
  folderWord,
  fromSubfoldersPage,
  groupedRows,
  markActs,
  rowNote,
  UNPIN_AVAILABLE,
} from './subfolders-model.ts';

const ME = `0x${'0'.repeat(24)}${'ab'.repeat(20)}`;
const OTHER = `0x${'0'.repeat(24)}${'cd'.repeat(20)}`;
const mine = (state: SubfolderMine['state']): SubfolderMine => ({
  state,
  number: 0,
  revision: state === 'none' ? 0n : 1n,
});
const row = (word: string, group: SubfolderRow['group'], more: Partial<SubfolderRow> = {}) =>
  ({ group, word, place: `0x${'11'.repeat(32)}`, ...more }) as SubfolderRow;
const present = (
  rows: readonly SubfolderRow[],
  o: { finished?: boolean; next?: boolean; complete?: boolean } = {},
): SubfoldersPage =>
  ({
    kind: 'efs.subfoldersPage',
    status: 'PRESENT',
    parent: '0x',
    rows,
    finished: o.finished ?? true,
    ...(o.next
      ? { next: { v: 1, query: '0x', part: 1, shown: { count: '0', digest: '0x' } } }
      : {}),
    part: 1,
    coverage: o.complete === false ? { state: 'PARTIAL', why: 'RESUMED' } : { state: 'COMPLETE' },
    notListed: null,
    skipped: { notAChild: 0 },
  }) as unknown as SubfoldersPage;

describe('fromSubfoldersPage', () => {
  it('a page that did not answer is unknown, never "no folders"', () => {
    const page = {
      kind: 'efs.subfoldersPage',
      status: 'UNKNOWN',
      parent: '0x',
      reason: { code: 'NO_ENDPOINT' },
    } as unknown as SubfoldersPage;
    expect(fromSubfoldersPage(page, false)).toEqual({ phase: 'unknown', code: 'NO_ENDPOINT' });
  });

  it('a later page that fails keeps the rows and says the next page failed', () => {
    const first = fromSubfoldersPage(
      present([row('a', 'marked')], { finished: false, next: true }),
      false,
    );
    if (first.phase !== 'page') throw new Error('page');
    const failed = fromSubfoldersPage(
      {
        kind: 'efs.subfoldersPage',
        status: 'UNKNOWN',
        parent: '0x',
        reason: { code: 'X' },
      } as never,
      false,
      first,
    );
    expect(failed).toMatchObject({ phase: 'page', more: 'failed' });
    expect(failed.phase === 'page' && failed.rows.map((r) => r.word)).toEqual(['a']);
  });

  it('appends pages; a short page with more to read is partial and keeps its cursor', () => {
    const first = fromSubfoldersPage(
      present([row('a', 'marked')], { finished: false, next: true }),
      true,
    );
    expect(first).toMatchObject({ phase: 'page', all: true, finished: false, partial: true });
    expect(first.phase === 'page' && first.next).toBeTruthy();
    if (first.phase !== 'page') throw new Error('page');
    const done = fromSubfoldersPage(present([row('b', 'unmarked')]), true, first);
    expect(done).toMatchObject({ finished: true, partial: false });
    expect(done.phase === 'page' && done.next).toBeFalsy();
    expect(done.phase === 'page' && done.rows.map((r) => r.word)).toEqual(['a', 'b']);
  });

  it('a finished listing the index cannot vouch for is still partial', () => {
    expect(fromSubfoldersPage(present([], { complete: false }), false)).toMatchObject({
      finished: true,
      partial: true,
    });
  });

  it('NOT_LISTED (the root has no list of its children) is a finished page naming the groups', () => {
    const page = {
      kind: 'efs.subfoldersPage',
      status: 'NOT_LISTED',
      parent: '0x',
      groups: ['hidden', 'unmarked'],
      why: 'NO_CHILD_LIST_AT_ROOT',
    } as unknown as SubfoldersPage;
    expect(fromSubfoldersPage(page, true)).toMatchObject({
      phase: 'page',
      rows: [],
      finished: true,
      notListed: ['hidden', 'unmarked'],
    });
  });
});

describe('groupedRows', () => {
  it('splits by group and sorts each by word', () => {
    const g = groupedRows([
      row('zeta', 'marked'),
      row('junk', 'unmarked'),
      row('alpha', 'marked'),
      row('spam', 'hidden'),
    ]);
    expect(g.marked.map((r) => r.word)).toEqual(['alpha', 'zeta']);
    expect(g.hidden.map((r) => r.word)).toEqual(['spam']);
    expect(g.unmarked.map((r) => r.word)).toEqual(['junk']);
  });
});

describe('markActs', () => {
  it('offers nothing without the reader’s own head (no account), or for a head the SDK does not know', () => {
    const none = { pin: false, unpin: 'off', notThis: false, unhide: false };
    expect(markActs(row('a', 'marked'))).toEqual(none);
    expect(markActs(row('a', 'marked', { mine: mine('unknown') }))).toEqual(none);
    expect(markActs(row('a', 'marked', { mine: mine('other') }))).toEqual(none);
  });

  it('a folder the reader never marked, released, or shows only by a save: Pin and Not this', () => {
    for (const s of ['none', 'released', 'walk'] as const) {
      expect(markActs(row('a', 'unmarked', { mine: mine(s) }))).toEqual({
        pin: true,
        unpin: 'off',
        notThis: true,
        unhide: false,
      });
    }
  });

  it('the reader’s own pin: Unpin is held back until the cascade, and Not this', () => {
    expect(UNPIN_AVAILABLE).toBe(false);
    expect(markActs(row('a', 'marked', { mine: mine('pinned') }))).toEqual({
      pin: false,
      unpin: 'held',
      notThis: true,
      unhide: false,
    });
    expect(markActs(row('a', 'marked', { mine: mine('pinned') }), true).unpin).toBe('on');
  });

  it('the reader’s own "not this": Show again, or Pin', () => {
    expect(markActs(row('a', 'hidden', { mine: mine('notThis') }))).toEqual({
      pin: true,
      unpin: 'off',
      notThis: false,
      unhide: true,
    });
  });
});

describe('rowNote', () => {
  it('names the reader’s own pin and "not this", else the Lens author who decided', () => {
    expect(rowNote(row('a', 'marked', { author: ME as never, mine: mine('pinned') }), ME)).toEqual({
      kind: 'pinnedByYou',
    });
    expect(
      rowNote(
        row('a', 'marked', { author: OTHER as never, pinned: true, mine: mine('pinned') }),
        ME,
      ),
    ).toEqual({ kind: 'shownBy', author: OTHER, pinned: true });
    expect(rowNote(row('a', 'hidden', { author: ME as never, mine: mine('notThis') }), ME)).toEqual(
      { kind: 'hiddenByYou' },
    );
    expect(rowNote(row('a', 'hidden', { author: OTHER as never }), ME)).toEqual({
      kind: 'hiddenBy',
      author: OTHER,
    });
    expect(rowNote(row('a', 'unmarked'), ME)).toEqual({ kind: 'notInView' });
  });
});

describe('folderWord', () => {
  it('waits for the grammar, says nothing for an empty name', () => {
    expect(folderWord('', checkWord)).toEqual({ kind: 'empty' });
    expect(folderWord('docs', undefined)).toEqual({ kind: 'pending' });
  });

  it('folds as the SDK saves (capitals, a space) and says so', () => {
    expect(folderWord('docs', checkWord)).toEqual({ kind: 'ok', word: 'docs', folded: false });
    expect(folderWord('My Docs', checkWord)).toEqual({ kind: 'ok', word: 'my_docs', folded: true });
  });

  it('a word the chain refuses is named with its rule: a slash, punctuation, a trailing dot', () => {
    for (const typed of ['a/b', 'x#y', '..']) {
      expect(folderWord(typed, checkWord)).toMatchObject({ kind: 'bad', word: typed });
    }
  });
});
