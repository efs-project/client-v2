import type { SubfoldersPage } from '@efs/sdk/tags';
import { describe, expect, it } from 'vitest';
import { fromSubfoldersPage } from './subfolders.ts';

const P = `0x${'11'.repeat(32)}`;
const row = (word: string, group: 'marked' | 'hidden' | 'unmarked' = 'marked') =>
  ({ group, word, place: `0x${'22'.repeat(32)}` }) as never;
const page = (rows: unknown[], finished: boolean, next?: unknown): SubfoldersPage =>
  ({
    kind: 'efs.subfoldersPage',
    status: 'PRESENT',
    parent: P,
    rows,
    finished,
    ...(next ? { next } : {}),
  }) as never;

describe('fromSubfoldersPage: the marked folders of a place', () => {
  it('keeps marked rows with a word, and the cursor while the listing has not ended', () => {
    const s = fromSubfoldersPage(page([row('a'), row('b', 'unmarked'), row('')], false, { v: 1 }));
    expect(s).toEqual({ phase: 'page', rows: [row('a')], next: { v: 1 } });
    const more = fromSubfoldersPage(page([row('c')], true), s as never);
    expect(more).toEqual({ phase: 'page', rows: [row('a'), row('c')] });
  });

  it('an unread page is unknown, never "no folders"; a later page failing keeps what was shown', () => {
    const unknown = {
      kind: 'efs.subfoldersPage',
      status: 'UNKNOWN',
      parent: P,
      reason: { code: 'UNKNOWN' },
    } as never;
    expect(fromSubfoldersPage(unknown)).toEqual({ phase: 'unknown' });
    const before = { phase: 'page' as const, rows: [row('a')], next: { v: 1 } as never };
    expect(fromSubfoldersPage(unknown, before)).toEqual({ ...before, more: 'failed' });
  });
});
