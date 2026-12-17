import { describe, expect, it } from 'vitest';
import { type Opening, openingView } from './link-view.ts';

const base: Opening = {
  composing: false,
  link: 'target',
  kind: 'folder',
  atStart: false,
  parts: 'plain',
};

describe('openingView: a link opens on what it names; the start folder on its Wiki', () => {
  it('a folder, an address or a tag opens on Data; a file on the Selected item; pending says nothing', () => {
    expect(openingView(base)).toBe('files');
    expect(openingView({ ...base, link: 'home', kind: 'pending' })).toBe('files');
    expect(openingView({ ...base, link: 'topic', kind: 'pending' })).toBe('files');
    expect(openingView({ ...base, kind: 'file' })).toBe('preview');
    expect(openingView({ ...base, kind: 'pending' })).toBeUndefined();
    // Any other folder opens on Data, a Wiki or not.
    expect(openingView({ ...base, parts: 'readme' })).toBe('files');
  });

  it('the start link: its Wiki (a README, or a front page its poll chose), else Data', () => {
    const start = { ...base, atStart: true };
    expect(openingView({ ...start, parts: 'readme' })).toBe('wiki');
    expect(openingView({ ...start, parts: 'plain' })).toBe('files');
    expect(openingView({ ...start, link: 'home', kind: 'pending', parts: 'plain' })).toBe('files');
    // Not until the listing has said what the folder holds.
    expect(openingView({ ...start, parts: 'pending' })).toBeUndefined();
    // A file as the start link still opens on its Preview, and writing a new file wins.
    expect(openingView({ ...start, kind: 'file', parts: 'pending' })).toBe('preview');
    expect(openingView({ ...start, composing: true, parts: 'readme' })).toBe('preview');
  });

  it('the start link with a Data View in the address (`;governance`) opens on Data (issue 146)', () => {
    const start = { ...base, atStart: true, inData: true };
    expect(openingView({ ...start, parts: 'readme' })).toBe('files');
    // Before the listing has said what the folder holds, too.
    expect(openingView({ ...start, parts: 'pending' })).toBe('files');
    expect(openingView({ ...start, link: 'home', kind: 'pending', parts: 'readme' })).toBe('files');
    // A file's link keeps its View and still opens on its Preview; writing a new file wins.
    expect(openingView({ ...start, kind: 'file' })).toBe('preview');
    expect(openingView({ ...start, composing: true, parts: 'readme' })).toBe('preview');
  });
});
