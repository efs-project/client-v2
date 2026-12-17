// The local demo's video player: `--video-frame youtube-nocookie` (or `--video-frame=…`). Given,
// the generated efs.config.json names it (delivery.videoFrame), and a watch link in the Preview
// plays in that player's frame after a click; not given, it offers only its external link
// (docs/design/video-links.md). The dev server has no meta policy (vite.config.ts adds it only to
// the build), so the config alone decides here; a bake also names the origin in frame-src.
import {
  isVideoFrame,
  VIDEO_FRAMES,
  type VideoFrame,
} from '../../apps/web/src/platform/settings/model.ts';

export const VIDEO_FRAME_FLAG = '--video-frame';

/** The video player named on the command line, checked; undefined when none is. */
export function videoFrameFrom(argv: readonly string[]): VideoFrame | undefined {
  let given: string | undefined;
  argv.forEach((a, i) => {
    if (a === VIDEO_FRAME_FLAG) given = argv[i + 1] ?? '';
    else if (a.startsWith(`${VIDEO_FRAME_FLAG}=`)) given = a.slice(VIDEO_FRAME_FLAG.length + 1);
  });
  if (given === undefined) return undefined;
  if (!isVideoFrame(given))
    throw new Error(
      `${VIDEO_FRAME_FLAG} takes one of: ${Object.keys(VIDEO_FRAMES).join(', ')} (got "${given}")`,
    );
  return given;
}
