import type { ThingTagsPage } from '@efs/sdk/tags';
import { describe, expect, it } from 'vitest';
import { fromThingTags } from './file-tags.ts';

const page = (
  o: { rows?: number; from?: number; finished?: boolean; denied?: number } = {},
): ThingTagsPage =>
  ({
    kind: 'efs.thingTagsPage',
    status: 'PRESENT',
    tier: 'lens',
    thing: '0x01',
    rows: Array.from({ length: o.rows ?? 0 }, (_, i) => ({
      topic: `0x${String(i + (o.from ?? 0)).padStart(64, '0')}`,
      decider: { kind: 'public' },
    })),
    finished: o.finished ?? false,
    scan: o.finished ? 'EXHAUSTED' : 'LIMIT',
    ...(o.finished ? {} : { next: { v: 1, query: '0x', next: '0x', seen: [], bounded: false } }),
    dedup: { state: 'COMPLETE', dropped: 0 },
    counts: { deniedByLens: o.denied ?? 0 },
  }) as unknown as ThingTagsPage;

describe("a file's tags (lensTagsOf): the page laws", () => {
  it('appends pages; only `finished` ends the list; places left out by the Lens are summed', () => {
    const first = fromThingTags(page({ rows: 2, denied: 1 }));
    expect(first).toMatchObject({ phase: 'page', finished: false, denied: 1 });
    if (first.phase !== 'page') throw new Error('page');
    expect(first.next).toBeDefined();
    const all = fromThingTags(page({ rows: 1, from: 2, finished: true, denied: 2 }), first);
    expect(all).toMatchObject({ phase: 'page', finished: true, denied: 3 });
    if (all.phase !== 'page') throw new Error('page');
    expect(all.rows).toHaveLength(3);
    expect(all.next).toBeUndefined();
  });

  it('UNKNOWN is never "no tags": a first page says why; a later one keeps the rows', () => {
    const reason = { code: 'RPC_UNAVAILABLE', retry: 'transient' };
    const failed = {
      kind: 'efs.thingTagsPage',
      status: 'UNKNOWN',
      reason,
    } as unknown as ThingTagsPage;
    expect(fromThingTags(failed)).toEqual({ phase: 'unknown', reason });
    const first = fromThingTags(page({ rows: 1 }));
    if (first.phase !== 'page') throw new Error('page');
    expect(fromThingTags(failed, first)).toMatchObject({ phase: 'page', more: 'failed' });
  });
});

describe("a file's tags under the everyone token (pack note items 2 and 4)", () => {
  it('rows are a set: a tag a later page or tier gives again is not listed twice', () => {
    const first = fromThingTags(page({ rows: 2 }));
    if (first.phase !== 'page') throw new Error('page');
    const again = fromThingTags(page({ rows: 3, finished: true }), first);
    if (again.phase !== 'page') throw new Error('page');
    expect(again.rows.map((r) => r.topic)).toEqual(
      [0, 1, 2].map((i) => `0x${String(i).padStart(64, '0')}`),
    );
  });

  it('an everyone page that ran out of its budget (UNFINISHED) reads on from its next', () => {
    const next = { v: 1, at: 'on' };
    const unfinished = {
      kind: 'efs.thingTagsPage',
      status: 'UNKNOWN',
      tier: 'everyone',
      reason: { code: 'UNFINISHED', retry: 'transient', next },
    } as unknown as ThingTagsPage;
    expect(fromThingTags(unfinished)).toEqual({
      phase: 'page',
      rows: [],
      finished: false,
      next,
      denied: 0,
      more: 'idle',
    });
    const first = fromThingTags(page({ rows: 1 }));
    if (first.phase !== 'page') throw new Error('page');
    expect(fromThingTags(unfinished, first)).toMatchObject({
      rows: first.rows,
      next,
      more: 'idle',
    });
  });
});
