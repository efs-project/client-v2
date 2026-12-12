import { describe, expect, it } from 'vitest';
import { from } from './theme-load.ts';

describe('where a view reads a relative path from', () => {
  const folder = { kind: 'folder', directory: `0x${'ab'.repeat(32)}` } as const;
  it('reads names as entries from a folder or a home', async () => {
    expect(await from(folder, ['themes', 'x.css'])).toEqual({
      from: folder,
      names: ['themes', 'x.css'],
    });
  });
  it('at a shared path, reads the names above the last as sub-paths, folded', async () => {
    const at = { kind: 'path', words: ['humanode'] } as const;
    expect(await from(at, ['x.css'])).toEqual({ from: at, names: ['x.css'] });
    expect(await from(at, ['Themes', 'x.css'])).toEqual({
      from: { kind: 'path', words: ['humanode', 'themes'] },
      names: ['x.css'],
    });
    expect(at.words).toEqual(['humanode']);
  });
  it("refuses a sub-path name the chain's grammar refuses", async () => {
    expect(await from({ kind: 'path', words: ['humanode'] }, ['a/b', 'x.css'])).toBeUndefined();
    expect(await from({ kind: 'path', words: ['humanode'] }, ['-x', 'x.css'])).toBeUndefined();
  });
});
