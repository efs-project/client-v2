import type { FolderRow } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import { pollsAt } from './polls.ts';
import { VIEW_POLL } from './view-model.ts';

const row = (name: string, kind: 'file' | 'folder' = 'file') =>
  ({
    name,
    kind,
    author: `0xa${name.length}`,
    target: kind === 'file' ? { kind: 'file', subject: `0x${name}` } : { kind: 'folder' },
  }) as unknown as FolderRow;

describe('pollsAt', () => {
  it('lists the view poll, which decides the folder’s look', () => {
    expect(pollsAt([row('README.md'), row(VIEW_POLL)])).toEqual([
      {
        name: VIEW_POLL,
        author: `0xa${VIEW_POLL.length}`,
        file: { kind: 'file', subject: `0x${VIEW_POLL}` },
        decides: 'look',
      },
    ]);
  });
  it('is empty with no poll file (a folder of that name is not one)', () => {
    expect(pollsAt([row('README.md')])).toEqual([]);
    expect(pollsAt([row(VIEW_POLL, 'folder')])).toEqual([]);
  });
});
