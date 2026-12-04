import type { FolderRow } from '@efs/sdk/files';
import { describe, expect, it } from 'vitest';
import { nameCollator, sortRows } from './sort.ts';

const row = (name: string, kind: string, admission: number, size?: number): FolderRow =>
  ({
    name,
    kind,
    admission: BigInt(admission),
    size: size === undefined ? undefined : BigInt(size),
  }) as unknown as FolderRow;

const ROWS = [
  row('file 10.txt', 'file', 3, 40),
  row('docs', 'folder', 1),
  row('File 2.txt', 'file', 5, 900),
  row('a', 'file', 2, 40),
  row('A', 'file', 4, 40),
];
const names = (rows: readonly FolderRow[]) => rows.map((r) => r.name);
const en = nameCollator('en');

describe('sortRows: the rows already read, in another order', () => {
  it("as listed is the SDK's own order, untouched", () => {
    expect(sortRows(ROWS, 'listed', en)).toBe(ROWS);
  });

  it('by name: numbers by value, case aside, and a stable order for names that collate alike', () => {
    expect(names(sortRows(ROWS, 'name', en))).toEqual([
      'A',
      'a',
      'docs',
      'File 2.txt',
      'file 10.txt',
    ]);
    expect(names(sortRows(ROWS, 'nameDesc', en))).toEqual([
      'file 10.txt',
      'File 2.txt',
      'docs',
      'a',
      'A',
    ]);
  });

  it('recently changed first, by ledger order', () => {
    expect(names(sortRows(ROWS, 'recent', en))).toEqual([
      'File 2.txt',
      'A',
      'file 10.txt',
      'a',
      'docs',
    ]);
  });

  it('folders first, then files, then anything else, each by name', () => {
    const rows = [...ROWS, row('odd', 'other', 9)];
    expect(names(sortRows(rows, 'kind', en))).toEqual([
      'docs',
      'A',
      'a',
      'File 2.txt',
      'file 10.txt',
      'odd',
    ]);
  });

  it('largest first; a row with no size after every sized one', () => {
    expect(names(sortRows(ROWS, 'size', en))).toEqual([
      'File 2.txt',
      'A',
      'a',
      'file 10.txt',
      'docs',
    ]);
  });

  it("never reorders the SDK's array", () => {
    const before = names(ROWS);
    sortRows(ROWS, 'name', en);
    expect(names(ROWS)).toEqual(before);
  });

  it('a pseudo-locale still collates', () => {
    expect(names(sortRows(ROWS, 'name', nameCollator('ar-XB')))).toHaveLength(5);
  });
});
