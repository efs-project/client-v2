import { describe, expect, it } from 'vitest';
import { CSP } from '../../apps/web/vite.config.ts';
import {
  FRAME_BASE,
  frameOverlay,
  siteFrameSrc,
  withFrameSrc,
  withPlayerFrameSrc,
} from './player-frame.ts';

const page = (policy: string) =>
  `<!doctype html><head><meta charset="utf-8" />\n    <meta http-equiv="Content-Security-Policy" content="${policy}" /></head>`;

describe('the game player in the page policy', () => {
  it("the build's policy frames only its own sealed pages ('self') and blob: (a verified PDF), and says so once", () => {
    const directives = CSP.split(';').map((d) => d.trim());
    expect(FRAME_BASE).toBe("frame-src 'self' blob:");
    expect(directives.filter((d) => d.startsWith('frame-src'))).toEqual([FRAME_BASE]);
    // The PDF frame needs no other directive loosened.
    expect(directives).toContain("object-src 'none'");
    expect(directives.filter((d) => /^(child-src|object-src|default-src)/.test(d))).toEqual([
      "default-src 'self'",
      "object-src 'none'",
    ]);
  });

  it("names the player origin in place of 'self', and changes nothing else", () => {
    const before = page(CSP);
    const after = withPlayerFrameSrc(before, 'http://localhost:41873');
    expect(after).toBe(page(CSP.replace(FRAME_BASE, 'frame-src http://localhost:41873 blob:')));
    expect(after).not.toContain("frame-src 'self'");
    expect(after.length - before.length).toBe('http://localhost:41873'.length - "'self'".length);
  });

  it('leaves the page unchanged for the player origin "self": the build already names \'self\'', () => {
    const before = page(CSP);
    expect(withPlayerFrameSrc(before, 'self')).toBe(before);
    expect(before).toContain("frame-src 'self' blob:;");
  });
  it('refuses a page it cannot change exactly, and an origin with a path', () => {
    expect(() => withPlayerFrameSrc('<html></html>', 'https://play.example')).toThrow(
      /single meta/,
    );
    expect(() => withPlayerFrameSrc(page("default-src 'self'"), 'https://play.example')).toThrow(
      /frame-src 'self' blob:/,
    );
    expect(() =>
      withPlayerFrameSrc(page(`${FRAME_BASE}; frame-src 'self'`), 'https://play.example'),
    ).toThrow(/more than one/);
    expect(() => withPlayerFrameSrc(page(CSP), 'https://play.example/x/')).toThrow(/bare origin/);
  });

  it('opts in to the video player by adding exactly its origin, with or without a player origin', () => {
    const YT = 'https://www.youtube-nocookie.com';
    expect(siteFrameSrc({})).toBe(FRAME_BASE);
    expect(siteFrameSrc({ player: 'self' })).toBe(FRAME_BASE);
    expect(siteFrameSrc({ video: 'youtube-nocookie' })).toBe(`frame-src 'self' blob: ${YT}`);
    expect(siteFrameSrc({ player: 'self', video: 'youtube-nocookie' })).toBe(
      `frame-src 'self' blob: ${YT}`,
    );
    expect(siteFrameSrc({ player: 'https://play.example', video: 'youtube-nocookie' })).toBe(
      `frame-src https://play.example blob: ${YT}`,
    );
    const before = page(CSP);
    const after = withFrameSrc(before, { video: 'youtube-nocookie' });
    expect(after).toBe(page(CSP.replace(FRAME_BASE, `${FRAME_BASE} ${YT}`)));
    expect(after.length - before.length).toBe(YT.length + 1);
    // Nothing else in the policy moves: every other directive is as the build has it.
    const others = (html: string) =>
      (/content="([^"]*)"/.exec(html)?.[1] ?? '')
        .split(';')
        .map((d) => d.trim())
        .filter((d) => !d.startsWith('frame-src'));
    expect(others(after)).toEqual(others(before));
    // The sealed pages keep their source: a page already opted in can't be rewritten again.
    expect(() => withFrameSrc(after, { player: 'https://play.example' })).toThrow(
      /frame-src 'self' blob:/,
    );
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
    expect(frameOverlay(page(CSP), without)).toBe(without);
    const withPlayer = frameOverlay(page(CSP), config({ playerOrigin: 'https://play.example' }));
    expect(withPlayer.get('index.html')).toContain('frame-src https://play.example blob:;');
    const withVideo = frameOverlay(page(CSP), config({ videoFrame: 'youtube-nocookie' }));
    expect(withVideo.get('index.html')).toContain(
      "frame-src 'self' blob: https://www.youtube-nocookie.com;",
    );
    const both = frameOverlay(
      page(CSP),
      config({ playerOrigin: 'https://play.example', videoFrame: 'youtube-nocookie' }),
    );
    expect(both.get('index.html')).toContain(
      'frame-src https://play.example blob: https://www.youtube-nocookie.com;',
    );
    // An unknown player name is the client's issue: nothing is opted in.
    expect(
      frameOverlay(page(CSP), config({ videoFrame: 'vimeo' })).get('index.html'),
    ).toBeUndefined();
  });
});
