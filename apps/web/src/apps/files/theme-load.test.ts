import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { from, themeFromBytes } from './theme-load.ts';

// The one path a fresh theme and a remembered one ("last seen", last-seen.ts) both take: the same
// parser, floor and image checks, so a remembered theme can never be anything a fresh read refuses.
describe('themeFromBytes: a theme from its verified bytes', () => {
  const pack = (name: string) =>
    new Uint8Array(
      readFileSync(new URL(`../../../../../tests/e2e/theme-pack/${name}`, import.meta.url)),
    );
  const bold = pack('bold.theme.json');
  const grid = pack('grid.svg');
  const make = (theme: Uint8Array, images: [string, Uint8Array][] = []) =>
    themeFromBytes({ theme, images: new Map(images), id: 't9', reducedMotion: false });

  it('makes the area sheet, its image from the bytes, the image it lacks left out (in each set)', () => {
    const t = make(bold, [['themes/grid.svg', grid]]);
    expect(t.phase).toBe('themed');
    if (t.phase !== 'themed') return;
    expect(t.css).toContain('[data-efs-theme="t9"]');
    expect(t.css).toContain('data:image/svg+xml');
    // The missing image is left out in both sets (light and dark).
    expect(t.dropped).toBe(2);
  });
  it('uses an image only if its bytes are an allowed image (never by its name)', () => {
    const t = make(bold, [['themes/grid.svg', new TextEncoder().encode('body{color:red}')]]);
    expect(t.phase === 'themed' && t.css.includes('data:')).toBe(false);
    expect(t.phase === 'themed' && t.dropped).toBe(4);
  });
  it('ignores images the theme does not name', () => {
    const t = make(bold, [['elsewhere/x.svg', grid]]);
    expect(t.phase === 'themed' && t.dropped).toBe(4);
  });
  it('refuses what a fresh read refuses: not a theme, an unknown schema, under the floor', () => {
    expect(make(new TextEncoder().encode('.x{}'))).toMatchObject({
      phase: 'plain',
      why: 'theme-invalid',
    });
    const text = new TextDecoder().decode(bold);
    expect(
      make(new TextEncoder().encode(text.replace('efs-theme/1', 'efs-theme/9'))),
    ).toMatchObject({ phase: 'plain', why: 'theme-unknown' });
    const dim = text.replaceAll(
      '"--wa-color-text-normal": "#ffffff"',
      '"--wa-color-text-normal": "#0b1520"',
    );
    expect(make(new TextEncoder().encode(dim))).toMatchObject({
      phase: 'plain',
      why: 'theme-contrast',
    });
  });
});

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
