import { describe, expect, it } from 'vitest';
import { videoFrameFrom } from './video-frame.ts';

describe('--video-frame', () => {
  it('is off unless given, and takes only a player it knows by name', () => {
    expect(videoFrameFrom(['start'])).toBeUndefined();
    expect(videoFrameFrom(['start', '--video-frame', 'youtube-nocookie'])).toBe('youtube-nocookie');
    expect(videoFrameFrom(['start', '--video-frame=youtube-nocookie'])).toBe('youtube-nocookie');
    expect(() => videoFrameFrom(['start', '--video-frame'])).toThrow(/youtube-nocookie/);
    expect(() => videoFrameFrom(['start', '--video-frame', 'youtube'])).toThrow(/got "youtube"/);
    expect(() =>
      videoFrameFrom(['start', '--video-frame', 'https://www.youtube-nocookie.com']),
    ).toThrow();
  });
});
