import type { RevisionRef } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import { parseRoute } from '../boot/route.ts';
import { createDraftStore, draftKey } from './drafts.ts';

const base: RevisionRef = { kind: 'revision', recordId: `0x${'0e'.repeat(32)}` as never };

describe('createDraftStore', () => {
  it('keeps one draft per file and counts the files with one', () => {
    const drafts = createDraftStore();
    expect(drafts.count.get()).toBe(0);
    drafts.keep('#/r/testnet/a', { text: 'one', base });
    drafts.keep('#/r/testnet/a', { text: 'two', base });
    drafts.keep('#/r/testnet/b', { text: 'other', base });
    expect(drafts.get('#/r/testnet/a')?.text).toBe('two');
    expect(drafts.count.get()).toBe(2);
    drafts.drop('#/r/testnet/a');
    drafts.drop('#/r/testnet/a');
    expect(drafts.get('#/r/testnet/a')).toBeUndefined();
    expect(drafts.count.get()).toBe(1);
  });
});

describe('draftKey', () => {
  it("is the file's route with its chain head, whichever network is the reader's default", () => {
    for (const isDefault of [true, false]) {
      const key = draftKey({ head: 'sep', isDefault }, '~efs/o/0x01');
      expect(key).toBe('#sep/~efs/o/0x01');
      // The banner navigates there: it opens the same file on the same chain.
      expect(parseRoute(new URL(`https://efs.example/${key}`))).toEqual({
        kind: 'realm',
        head: 'sep',
        link: '~efs/o/0x01',
      });
    }
  });
});
