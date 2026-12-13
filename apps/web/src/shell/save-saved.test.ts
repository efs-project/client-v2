// A plain "Saved" goes by itself and says what was saved when its effect names one entry
// (James, 2026-12-13: "the Saved toasts never go away and don't actually show any useful
// information").
import type { SequenceProgress } from '@efs/sdk/actions';
import { describe, expect, it } from 'vitest';
import en from '../ui/messages/en.json' with { type: 'json' };
import { goesByItself, type SaveOutcome, savedName } from './save-outcome.ts';

const F = `0x${'1'.repeat(64)}` as const;
const G = `0x${'2'.repeat(64)}` as const;
type Effect = SequenceProgress['effect'];
const entry = (name: string) => ({ folder: F, name, target: G });

describe('savedName: the one name a save is about, from its effect alone', () => {
  it('names a new file or folder, a single moved entry by its new name, a single removed one', () => {
    expect(
      savedName({ kind: 'files.create', folder: F, name: 'hello.txt', file: G, revision: G }),
    ).toBe('hello.txt');
    expect(savedName({ kind: 'files.createFolder', folder: F, name: 'docs', directory: G })).toBe(
      'docs',
    );
    expect(
      savedName({
        kind: 'files.move',
        moves: [{ folder: F, name: 'a.txt', toFolder: F, toName: 'b.txt', target: G }],
      } as unknown as Effect),
    ).toBe('b.txt');
    expect(
      savedName({ kind: 'files.remove', entries: [entry('old.txt')] } as unknown as Effect),
    ).toBe('old.txt');
  });

  it('is plain Saved for an edit (no name in its effect), several entries, a tag, or no effect', () => {
    expect(savedName({ kind: 'files.edit', file: F, revision: G })).toBeUndefined();
    expect(
      savedName({ kind: 'files.remove', entries: [entry('a'), entry('b')] } as unknown as Effect),
    ).toBeUndefined();
    expect(
      savedName({ kind: 'tags.tag', topic: F, targets: [G] } as unknown as Effect),
    ).toBeUndefined();
    expect(savedName(undefined)).toBeUndefined();
    expect(
      savedName({ kind: 'files.create', folder: F, name: '' } as unknown as Effect),
    ).toBeUndefined();
  });

  it('has its words in the catalog, the name as an argument', () => {
    expect(en['save.savedName']).toBe('Saved {$name}');
  });
});

describe('goesByItself: only a plain Saved, with nothing more to say or do', () => {
  const saved = { kind: 'saved' } as SaveOutcome;
  it('a plain Saved goes', () => {
    expect(goesByItself(saved, { notices: 0, asked: false })).toBe(true);
  });
  it('a Saved with a notice or a question stays', () => {
    expect(goesByItself(saved, { notices: 1, asked: false })).toBe(false);
    expect(goesByItself(saved, { notices: 0, asked: true })).toBe(false);
  });
  it('confirming, needs you and failures stay', () => {
    for (const kind of [
      'confirming',
      'checking',
      'partial',
      'stale',
      'reverted',
      'funds',
      'abandoned',
    ])
      expect(goesByItself({ kind } as SaveOutcome, { notices: 0, asked: false }), kind).toBe(false);
  });
});
