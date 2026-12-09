import { describe, expect, it } from 'vitest';
import { type Opening, openingView } from './link-view.ts';

const base: Opening = { composing: false, link: 'target', kind: 'folder', atStart: false };

describe('openingView: a link opens on what it names; the start folder on its Overview', () => {
  it('a folder, an address or a tag opens on Entries; a file on Preview; pending says nothing', () => {
    expect(openingView(base)).toBe('entries');
    expect(openingView({ ...base, link: 'home', kind: 'pending' })).toBe('entries');
    expect(openingView({ ...base, link: 'topic', kind: 'pending' })).toBe('entries');
    expect(openingView({ ...base, kind: 'file' })).toBe('preview');
    expect(openingView({ ...base, kind: 'pending' })).toBeUndefined();
  });

  it('the start link: a folder or an address opens on Overview, so its poll shows first', () => {
    expect(openingView({ ...base, atStart: true })).toBe('overview');
    expect(openingView({ ...base, link: 'home', kind: 'pending', atStart: true })).toBe('overview');
    // A file as the start link still opens on its Preview, and writing a new file wins.
    expect(openingView({ ...base, kind: 'file', atStart: true })).toBe('preview');
    expect(openingView({ ...base, composing: true, atStart: true })).toBe('preview');
  });
});
