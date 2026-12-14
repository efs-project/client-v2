import { describe, expect, it } from 'vitest';
import { CSP } from '../../apps/web/vite.config.ts';
import { FRAME_NONE, playerOverlay, withPlayerFrameSrc } from './player-frame.ts';

const page = (policy: string) =>
  `<!doctype html><head><meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" /></head>`;

describe('the game player in the page policy', () => {
  it("the build's policy frames nothing, and says so once", () => {
    const directives = CSP.split(';').map((d) => d.trim());
    expect(directives.filter((d) => d.startsWith('frame-src'))).toEqual([FRAME_NONE]);
  });

  it('names the player origin in place of frame-src none, and changes nothing else', () => {
    const before = page(CSP);
    const after = withPlayerFrameSrc(before, 'http://localhost:41873');
    expect(after).toBe(page(CSP.replace(FRAME_NONE, 'frame-src http://localhost:41873')));
    expect(after.length - before.length).toBe('http://localhost:41873'.length - "'none'".length);
  });

  it('names \'self\' for the player origin "self"', () => {
    const html = withPlayerFrameSrc(page(CSP), 'self');
    expect(html).toContain("frame-src 'self'");
    expect(html).not.toContain(FRAME_NONE);
  });
  it('refuses a page it cannot change exactly, and an origin with a path', () => {
    expect(() => withPlayerFrameSrc('<html></html>', 'https://play.example')).toThrow(
      /single meta/,
    );
    expect(() => withPlayerFrameSrc(page("default-src 'self'"), 'https://play.example')).toThrow(
      /frame-src 'none'/,
    );
    expect(() =>
      withPlayerFrameSrc(page(`${FRAME_NONE}; frame-src 'self'`), 'https://play.example'),
    ).toThrow(/more than one/);
    expect(() => withPlayerFrameSrc(page(CSP), 'https://play.example/x/')).toThrow(/bare origin/);
  });

  it('adds index.html only when the config names a player origin', () => {
    const config = (delivery?: unknown) =>
      new Map([
        [
          'efs.config.json',
          JSON.stringify({
            schema: 'efs-config/1',
            networks: [],
            ...(delivery ? { delivery } : {}),
          }),
        ],
      ]);
    const without = config();
    expect(playerOverlay(page(CSP), without)).toBe(without);
    const withPlayer = playerOverlay(page(CSP), config({ playerOrigin: 'https://play.example' }));
    expect(withPlayer.get('index.html')).toContain('frame-src https://play.example;');
  });
});
