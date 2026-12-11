import type { FolderRow } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import { pollStem, pollsAt } from './polls.ts';
import { VIEW_POLL } from './view-model.ts';

const row = (name: string, kind: 'file' | 'folder' = 'file') =>
  ({
    name,
    kind,
    author: `0xa${name.length}`,
    target: kind === 'file' ? { kind: 'file', subject: `0x${name}` } : { kind: 'folder' },
  }) as unknown as FolderRow;

const names = (rows: readonly FolderRow[]) => pollsAt(rows).map((p) => p.name);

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

  it('finds every file named <something>.poll.json, and nothing else', () => {
    expect(
      names([
        row('README.md'),
        row('lunch.poll.json'),
        row('poll.json'),
        row('.poll.json'),
        row('lunch.poll.json.txt'),
        row('Lunch.POLL.JSON'),
        row('folder.poll.json', 'folder'),
      ]),
    ).toEqual(['lunch.poll.json']);
    expect(pollsAt([row('README.md')])).toEqual([]);
    expect(pollsAt([row(VIEW_POLL, 'folder')])).toEqual([]);
  });

  it('puts the view poll first, then the plain polls by name; only the view poll decides', () => {
    const polls = pollsAt([
      row('zebra.poll.json'),
      row('README.md'),
      row('apple.poll.json'),
      row(VIEW_POLL),
      row('Mango.poll.json'),
    ]);
    expect(polls.map((p) => p.name)).toEqual([
      VIEW_POLL,
      'Mango.poll.json',
      'apple.poll.json',
      'zebra.poll.json',
    ]);
    expect(polls.map((p) => p.decides)).toEqual(['look', undefined, undefined, undefined]);
  });

  it('a plain poll is called by its name without .poll.json', () => {
    expect(pollStem('lunch.poll.json')).toBe('lunch');
    expect(pollStem('README.md')).toBe('README.md');
  });
});
