import type { OpenedFile, RevisionHistory } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import { firstPage, historyBehind, historyEnd, morePage } from './history-model.ts';

const rev = (n: number) => ({ revision: `0x${n}` }) as unknown as OpenedFile;
const page = (revisions: OpenedFile[], coverage: unknown, next?: string) =>
  ({
    kind: 'efs.history',
    status: 'PRESENT',
    revisions,
    coverage,
    ...(next ? { next: { kind: 'revision', recordId: next } } : {}),
  }) as unknown as RevisionHistory;

describe('Earlier revisions (revisionHistory)', () => {
  it('leaves the shown revision out of the first page', () => {
    const s = firstPage(page([rev(3), rev(2), rev(1)], { state: 'COMPLETE' }));
    expect(s).toEqual({ phase: 'read', rows: [rev(2), rev(1)], coverage: { state: 'COMPLETE' } });
    if (s.phase === 'read') expect(historyEnd(s)).toBe('files.history.end');
  });

  it('a first revision has nothing before it', () => {
    const s = firstPage(page([rev(1)], { state: 'COMPLETE' }));
    if (s.phase !== 'read') throw new Error(s.phase);
    expect(s.rows).toEqual([]);
    expect(historyEnd(s)).toBe('files.history.first');
  });

  it('Load older appends the page from next, and keeps what was read when it fails', () => {
    const s = firstPage(page([rev(9), rev(8)], { state: 'PARTIAL', why: 'MORE_PAGES' }, '0x7'));
    if (s.phase !== 'read') throw new Error(s.phase);
    expect(s.next).toEqual({ kind: 'revision', recordId: '0x7' });
    expect(historyEnd(s)).toBeUndefined();
    const failed = morePage(s, { status: 'UNKNOWN' } as unknown as RevisionHistory);
    expect(failed).toEqual({ ...s, more: 'failed' });
    if (failed.phase !== 'read') throw new Error(failed.phase);
    const done = morePage(failed, page([rev(7), rev(6)], { state: 'COMPLETE' }));
    expect(done).toEqual({
      phase: 'read',
      rows: [rev(8), rev(7), rev(6)],
      coverage: { state: 'COMPLETE' },
    });
  });

  it("says when an older revision is one this app can't open", () => {
    const s = firstPage(
      page([rev(2), rev(1)], { state: 'PARTIAL', why: 'UNREADABLE', revision: '0x0', reason: {} }),
    );
    if (s.phase !== 'read') throw new Error(s.phase);
    expect(historyEnd(s)).toBe('files.history.unreadable');
  });

  it('any other answer is unknown, with its reason (BEHIND re-reads on catch-up)', () => {
    const s = firstPage({
      status: 'UNKNOWN',
      reason: { code: 'BEHIND' },
    } as unknown as RevisionHistory);
    expect(s).toEqual({ phase: 'unknown', reason: { code: 'BEHIND' } });
    expect(historyBehind(s)).toBe(true);
    expect(firstPage({ status: 'INVALID' } as unknown as RevisionHistory)).toEqual({
      phase: 'unknown',
    });
  });
});
