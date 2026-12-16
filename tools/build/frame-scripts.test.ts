import { expect, it } from 'vitest';
import { checkFrameScripts } from './frame-scripts.ts';

const LIB = 'assets/pdf.min-abc123.mjs';
const WORKER = 'assets/pdf.worker.min-def456.mjs';
const bytes: Record<string, Buffer> = {
  [LIB]: Buffer.from('export const lib = 1;'),
  [WORKER]: Buffer.from('export const worker = 2;'),
};
const source = (_pkg: string, file: string) =>
  file.endsWith('worker.min.mjs')
    ? Buffer.from('export const worker = 2;')
    : Buffer.from('export const lib = 1;');
const check = (files: string[], read = (f: string) => bytes[f] ?? Buffer.from('')) =>
  checkFrameScripts(files, read, source);

it("accounts for pdf.js's two files, byte for byte against the package", () => {
  expect(check(['index.html', LIB, WORKER, 'assets/x.js'])).toEqual([]);
});

it('fails an unknown .mjs, a missing or doubled file, changed bytes, or an eval path', () => {
  expect(check([LIB, WORKER, 'assets/other.mjs'])).toHaveLength(1);
  expect(check([LIB])).toHaveLength(1);
  expect(check([LIB, WORKER, 'assets/pdf.min-zzz.mjs'])).not.toEqual([]);
  expect(
    check([LIB, WORKER], (f) => (f === LIB ? Buffer.from('changed') : (bytes[f] as Buffer))),
  ).not.toEqual([]);
  const evil = (code: string) => (f: string) =>
    f === LIB ? Buffer.from(code) : (bytes[f] as Buffer);
  const sourceOf = (code: string) => (_p: string, file: string) =>
    file.endsWith('worker.min.mjs') ? (bytes[WORKER] as Buffer) : Buffer.from(code);
  for (const code of ['eval("1")', 'x = new Function ("a")']) {
    expect(checkFrameScripts([LIB, WORKER], evil(code), sourceOf(code))).not.toEqual([]);
  }
});
