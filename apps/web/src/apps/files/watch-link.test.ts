import { describe, expect, it } from 'vitest';
import en from '../../ui/messages/en.json' with { type: 'json' };
import {
  canonicalWatchUrl,
  readPasted,
  VIDEO_FRAME_ALLOW,
  VIDEO_FRAME_REFERRER,
  VIDEO_FRAME_SANDBOX,
  videoFrameSrc,
  videoPlace,
  WATCH_LINK_TYPE,
  watchLinkBytes,
  watchLinkOf,
} from './watch-link.ts';

const ID = 'mOTi8iu3bfs';
const ascii = (text: string) => new TextEncoder().encode(text);
const BUILD_POLICY = "default-src 'self'; frame-src 'self' blob:; object-src 'none'";
const OPTED_IN = "default-src 'self'; frame-src 'self' blob: https://www.youtube-nocookie.com";

describe('watchLinkOf: a file is a watch link only in its exact form', () => {
  it('reads each of the three forms, ASCII then CRLF, declared text/uri-list', () => {
    for (const line of [
      `https://www.youtube.com/watch?v=${ID}`,
      `https://youtube.com/watch?v=${ID}`,
      `https://youtu.be/${ID}`,
    ]) {
      expect(watchLinkOf(ascii(`${line}\r\n`), WATCH_LINK_TYPE), line).toEqual({
        id: ID,
        url: `https://www.youtube.com/watch?v=${ID}`,
      });
    }
    // The type's case and parameters don't matter; its essence does.
    expect(
      watchLinkOf(ascii(`https://youtu.be/${ID}\r\n`), 'Text/URI-List; charset=us-ascii')?.id,
    ).toBe(ID);
    // Ids are case-sensitive and may hold _ and -.
    expect(watchLinkOf(ascii('https://youtu.be/a-B_c9-_Z0x\r\n'), WATCH_LINK_TYPE)?.id).toBe(
      'a-B_c9-_Z0x',
    );
  });

  it('round-trips what "Add a video link" writes', () => {
    const bytes = watchLinkBytes(ID);
    expect([...bytes.slice(-2)]).toEqual([0x0d, 0x0a]);
    expect(new TextDecoder().decode(bytes)).toBe(`${canonicalWatchUrl(ID)}\r\n`);
    expect(watchLinkOf(bytes, WATCH_LINK_TYPE)?.id).toBe(ID);
    expect(() => watchLinkBytes('short')).toThrow();
  });

  it('stays text for any other type, even with the exact bytes', () => {
    const bytes = watchLinkBytes(ID);
    for (const type of [undefined, '', 'text/plain', 'text/uri-list-x', 'application/octet-stream'])
      expect(watchLinkOf(bytes, type), String(type)).toBeUndefined();
  });

  it('stays text for line endings other than one CRLF', () => {
    const url = canonicalWatchUrl(ID);
    for (const text of [
      url,
      `${url}\n`,
      `${url}\r`,
      `${url}\r\n\r\n`,
      `${url}\n\r\n`,
      `${url} \r\n`,
      ` ${url}\r\n`,
      `\t${url}\r\n`,
    ])
      expect(watchLinkOf(ascii(text), WATCH_LINK_TYPE), JSON.stringify(text)).toBeUndefined();
  });

  it('stays text with a BOM, a comment, a second line or trailing data', () => {
    const url = canonicalWatchUrl(ID);
    const bom = new Uint8Array([0xef, 0xbb, 0xbf, ...ascii(`${url}\r\n`)]);
    expect(watchLinkOf(bom, WATCH_LINK_TYPE)).toBeUndefined();
    for (const text of [
      `# a comment\r\n${url}\r\n`,
      `${url}\r\n# a comment\r\n`,
      `${url}\r\nhttps://youtu.be/${ID}\r\n`,
      `${url}\r\nx`,
      `${url}\r\n\0`,
    ])
      expect(watchLinkOf(ascii(text), WATCH_LINK_TYPE), JSON.stringify(text)).toBeUndefined();
    // Not ASCII: a look-alike character in the id.
    expect(watchLinkOf(ascii(`https://youtu.be/mOTi8iu3bfѕ\r\n`), WATCH_LINK_TYPE)).toBeUndefined();
  });

  it('stays text for every near miss: parameters, other hosts, ports, credentials, encodings, embeds', () => {
    for (const line of [
      `https://www.youtube.com/watch?v=${ID}&t=30`,
      `https://www.youtube.com/watch?t=30&v=${ID}`,
      `https://www.youtube.com/watch?v=${ID}&v=CWbOD9pfNOg`,
      `https://www.youtube.com/watch?v=${ID}#t=30`,
      `https://youtu.be/${ID}?si=abc`,
      `https://youtu.be/${ID}/`,
      `https://www.youtube.com/watch/?v=${ID}`,
      `https://www.youtube.com/embed/${ID}`,
      `https://www.youtube-nocookie.com/embed/${ID}`,
      `https://www.youtube.com/shorts/${ID}`,
      `https://m.youtube.com/watch?v=${ID}`,
      `https://music.youtube.com/watch?v=${ID}`,
      `https://WWW.YOUTUBE.COM/watch?v=${ID}`,
      `HTTPS://www.youtube.com/watch?v=${ID}`,
      `http://www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com:443/watch?v=${ID}`,
      `https://user@www.youtube.com/watch?v=${ID}`,
      `https://user:pw@youtu.be/${ID}`,
      `https://www.youtube.com.evil.example/watch?v=${ID}`,
      `https://evil.example/https://youtu.be/${ID}`,
      'https://www.youtube.com/watch?v=mOTi8iu3bf%73',
      'https://www.youtube.com/watch?%76=mOTi8iu3bfs',
      'https://youtu.be/%6DOTi8iu3bfs',
      'https://www.youtube.com/watch?v=mOTi8iu3bf',
      'https://www.youtube.com/watch?v=mOTi8iu3bfss',
      'https://www.youtube.com/watch?v=mOTi8iu3b.s',
      'https://www.youtube.com/watch?v=',
      'https://www.youtube.com/watch',
    ])
      expect(watchLinkOf(ascii(`${line}\r\n`), WATCH_LINK_TYPE), line).toBeUndefined();
  });

  it('stays text for empty, tiny or oversized bytes', () => {
    expect(watchLinkOf(new Uint8Array(), WATCH_LINK_TYPE)).toBeUndefined();
    expect(watchLinkOf(ascii('\r\n'), WATCH_LINK_TYPE)).toBeUndefined();
    expect(
      watchLinkOf(ascii(`${canonicalWatchUrl(ID)}${'x'.repeat(100)}\r\n`), WATCH_LINK_TYPE),
    ).toBeUndefined();
  });
});

describe('readPasted: a pasted address, cleaned to the canonical form', () => {
  it('takes the three forms, trimmed, and gives the canonical address', () => {
    for (const text of [
      `https://www.youtube.com/watch?v=${ID}`,
      `https://youtube.com/watch?v=${ID}`,
      `https://youtu.be/${ID}`,
      `  https://youtu.be/${ID}\n`,
    ])
      expect(readPasted(text), text).toEqual({
        status: 'ok',
        id: ID,
        url: `https://www.youtube.com/watch?v=${ID}`,
        dropped: [],
      });
  });

  it('drops a time, a playlist and share tracking, and says which', () => {
    expect(readPasted(`https://youtu.be/${ID}?t=95`)).toMatchObject({ dropped: ['time'] });
    expect(readPasted(`https://www.youtube.com/watch?v=${ID}&start=10`)).toMatchObject({
      dropped: ['time'],
    });
    expect(readPasted(`https://www.youtube.com/watch?v=${ID}#t=1m5s`)).toMatchObject({
      dropped: ['time'],
    });
    expect(readPasted(`https://www.youtube.com/watch?v=${ID}&list=PL123&index=2`)).toMatchObject({
      dropped: ['playlist'],
    });
    expect(readPasted(`https://youtu.be/${ID}?si=AbCdEf`)).toMatchObject({ dropped: ['share'] });
    expect(
      readPasted(`https://www.youtube.com/watch?v=${ID}&utm_source=x&feature=share`),
    ).toMatchObject({
      dropped: ['share'],
    });
    expect(readPasted(`https://www.youtube.com/watch?si=x&list=PL1&v=${ID}&t=3&foo=bar`)).toEqual({
      status: 'ok',
      id: ID,
      url: canonicalWatchUrl(ID),
      dropped: ['time', 'playlist', 'share', 'other'],
    });
  });

  it('refuses other addresses, with the reason', () => {
    expect(readPasted('')).toEqual({ status: 'refused', reason: 'empty' });
    expect(readPasted('   ')).toEqual({ status: 'refused', reason: 'empty' });
    for (const text of [
      'not a link',
      `youtu.be/${ID}`,
      `http://youtu.be/${ID}`,
      `https://www.youtube.com/embed/${ID}`,
      `https://www.youtube-nocookie.com/embed/${ID}`,
      `https://www.youtube.com/shorts/${ID}`,
      `https://www.youtube.com/live/${ID}`,
      'https://www.youtube.com/@ethereumfoundation',
      `https://m.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com:443/watch?v=${ID}`,
      `https://me@www.youtube.com/watch?v=${ID}`,
      `https://www.youtube.com.evil.example/watch?v=${ID}`,
      `https://youtu.be/${ID}/extra`,
      `https://www.youtube.com/watch?v=${ID}&%73i=x`,
    ])
      expect(readPasted(text), text).toEqual({ status: 'refused', reason: 'unsupported' });
    for (const text of [
      'https://www.youtube.com/watch?v=short',
      'https://www.youtube.com/watch?v=mOTi8iu3bf%73',
      'https://www.youtube.com/watch?list=PL1',
      'https://youtu.be/',
      'https://youtu.be/mOTi8iu3bfss',
    ])
      expect(readPasted(text), text).toEqual({ status: 'refused', reason: 'id' });
    expect(readPasted(`https://www.youtube.com/watch?v=${ID}&v=CWbOD9pfNOg`)).toEqual({
      status: 'refused',
      reason: 'twoIds',
    });
    expect(readPasted(`https://youtu.be/${ID}?v=CWbOD9pfNOg`)).toEqual({
      status: 'refused',
      reason: 'twoIds',
    });
  });

  it('the refusal names only forms it takes, written in full', () => {
    const forms = en['files.videoLink.unsupported'].match(/\S+…/g) ?? [];
    expect(forms).toEqual(['https://www.youtube.com/watch?v=…', 'https://youtu.be/…']);
    for (const form of forms)
      expect(readPasted(form.replace('…', ID)), form).toEqual({
        status: 'ok',
        id: ID,
        url: `https://www.youtube.com/watch?v=${ID}`,
        dropped: [],
      });
  });
});

describe('the player frame', () => {
  it('is built from the id alone, on the configured player origin', () => {
    expect(videoFrameSrc('youtube-nocookie', ID)).toBe(
      `https://www.youtube-nocookie.com/embed/${ID}?autoplay=1`,
    );
    expect(() => videoFrameSrc('youtube-nocookie', '../x?y=1#')).toThrow();
    expect(VIDEO_FRAME_SANDBOX).toBe('allow-scripts allow-same-origin');
    expect(VIDEO_FRAME_ALLOW).toBe('autoplay; fullscreen');
    expect(VIDEO_FRAME_REFERRER).toBe('strict-origin-when-cross-origin');
  });

  it('plays only where the site opted in and the page policy names the player', () => {
    expect(videoPlace(undefined, OPTED_IN)).toEqual({ status: 'off' });
    expect(videoPlace(undefined, undefined)).toEqual({ status: 'off' });
    expect(videoPlace('youtube-nocookie', OPTED_IN)).toEqual({
      status: 'ready',
      frame: 'youtube-nocookie',
    });
    // No meta policy (the dev server): the config decides.
    expect(videoPlace('youtube-nocookie', undefined).status).toBe('ready');
    expect(videoPlace('youtube-nocookie', BUILD_POLICY)).toEqual({
      status: 'not-allowed',
      frame: 'youtube-nocookie',
    });
    // A policy with no frame-src at all (default-src governs): not allowed.
    expect(videoPlace('youtube-nocookie', "default-src 'self'").status).toBe('not-allowed');
    // Only the exact origin counts.
    expect(
      videoPlace('youtube-nocookie', "frame-src 'self' https://www.youtube-nocookie.com.evil")
        .status,
    ).toBe('not-allowed');
  });
});
