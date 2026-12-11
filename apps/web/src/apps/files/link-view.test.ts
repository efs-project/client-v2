import { describe, expect, it } from 'vitest';
import { type Opening, openingView } from './link-view.ts';

const base: Opening = {
  composing: false,
  link: 'target',
  kind: 'folder',
  atStart: false,
  parts: 'plain',
};

describe('openingView: a link opens on what it names; the start folder on its poll or README', () => {
  it('a folder, an address or a tag opens on Files; a file on Preview; pending says nothing', () => {
    expect(openingView(base)).toBe('files');
    expect(openingView({ ...base, link: 'home', kind: 'pending' })).toBe('files');
    expect(openingView({ ...base, link: 'topic', kind: 'pending' })).toBe('files');
    expect(openingView({ ...base, kind: 'file' })).toBe('preview');
    expect(openingView({ ...base, kind: 'pending' })).toBeUndefined();
    // Any other folder opens on Files, whatever it has a pane for.
    expect(openingView({ ...base, parts: 'poll' })).toBe('files');
    expect(openingView({ ...base, parts: 'readme' })).toBe('files');
  });

  it('the start link: its poll first, else its README, else its Overview', () => {
    const start = { ...base, atStart: true };
    expect(openingView({ ...start, parts: 'poll' })).toBe('governance');
    expect(openingView({ ...start, parts: 'readme' })).toBe('wiki');
    expect(openingView({ ...start, parts: 'plain' })).toBe('overview');
    expect(openingView({ ...start, link: 'home', kind: 'pending', parts: 'plain' })).toBe(
      'overview',
    );
    // Not until the listing has said what the folder holds.
    expect(openingView({ ...start, parts: 'pending' })).toBeUndefined();
    // A file as the start link still opens on its Preview, and writing a new file wins.
    expect(openingView({ ...start, kind: 'file', parts: 'pending' })).toBe('preview');
    expect(openingView({ ...start, composing: true, parts: 'poll' })).toBe('preview');
  });
});
