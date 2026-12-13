import { describe, expect, it } from 'vitest';
import { placementNotes } from './placement-review.ts';

const level = (...words: string[]) => ({ words, id: `0x${'00'.repeat(32)}` });
const mark = (...words: string[]) => ({
  parent: level(...words.slice(0, -1)),
  child: level(...words),
  before: null,
  after: 1,
  first: true,
});

describe('placementNotes: what a save review says about automatic folder marks', () => {
  it('nothing for a review with none (or a kind without the fields)', () => {
    expect(placementNotes({ marks: [], hiddenAbove: [], unguarded: [] })).toEqual([]);
    expect(placementNotes({ kind: 'efs.editReview' })).toEqual([]);
    expect(placementNotes(undefined)).toEqual([]);
  });

  it('marks written: counted, each by the folder it shows, top down', () => {
    const notes = placementNotes({
      marks: [mark('a'), mark('a', 'b')],
      hiddenAbove: [],
      unguarded: [],
    });
    expect(notes).toEqual([{ id: 'review.marks', count: 2, paths: ['/a', ', ', '/a/b'] }]);
  });

  it('a level left hidden and a level relied on without the guard: each its own line, after the marks', () => {
    // A faked plan: no plan the client makes today has these on a guarded chain (unguarded is
    // empty under the read-set guard) or without a "not this" of the writer's (hiddenAbove).
    const notes = placementNotes({
      marks: [mark('a', 'b')],
      hiddenAbove: [level('a')],
      unguarded: [level('x'), level('x', 'y')],
    });
    expect(notes.map((n) => n.id)).toEqual([
      'review.marks',
      'review.hiddenAbove',
      'review.unguarded',
    ]);
    expect(notes[1]).toEqual({ id: 'review.hiddenAbove', count: 1, paths: ['/a'] });
    expect(notes[2]).toEqual({ id: 'review.unguarded', count: 2, paths: ['/x', ', ', '/x/y'] });
  });

  it('the root is "/"; a hidden code point in a word stays a pill, never applied', () => {
    const notes = placementNotes({
      marks: [],
      hiddenAbove: [level()],
      unguarded: [level('a\u202Eb')],
    });
    expect(notes[0]?.paths).toEqual(['/']);
    expect(notes[1]?.paths).toEqual(['/a', { hidden: 0x202e }, 'b']);
  });
});
