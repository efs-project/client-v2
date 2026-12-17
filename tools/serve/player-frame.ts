// The one change a site makes to the built page's security policy: its frame-src, for what the
// site's efs.config.json opts in to framing, and nothing else.
// - An HTML game player on another origin (delivery.playerOrigin): the meta policy's
//   `frame-src 'self' blob:` names that origin in place of 'self', so the page may frame the
//   build's sealed pages (the player, and the PDF page: apps/files/pdf-model.ts) from there and from
//   no other origin, its own included. With "self" the build's directive already says so.
// - A video player (delivery.videoFrame, docs/design/video-links.md): the directive gains exactly
//   that player's one origin (VIDEO_FRAMES), at its end. The sealed pages' source is unchanged.
// blob: stays, for the Preview's PDF in the browser's own viewer (docs/design/untrusted-previews.md).
// site:bake writes the changed index.html into its folder; serve:network serves it from memory.
// Every other byte of the build is unchanged (docs/design/game-player.md).

import {
  PLAYER_SELF,
  readConfig,
  VIDEO_FRAMES,
  type VideoFrame,
} from '../../apps/web/src/platform/settings/model.ts';

/**
 * The directive the build ships (apps/web/vite.config.ts CSP): the sealed pages at the page's own
 * address ('self': pdf.html, and player.html where "self" is configured), always sandboxed with an
 * opaque origin; and a verified PDF's blob: URL. Never a video player: that is a site's opt-in.
 */
export const FRAME_BASE = "frame-src 'self' blob:";

/** What a site's page may frame besides the build's own: a player origin, a video player. */
export interface SiteFrames {
  /** delivery.playerOrigin: an origin, or "self" (the build's own directive). */
  readonly player?: string | undefined;
  /** delivery.videoFrame. */
  readonly video?: VideoFrame | undefined;
}

/** The frame-src a site's page has: the build's, with the player's origin and the video player. */
export function siteFrameSrc(frames: SiteFrames): string {
  const { player, video } = frames;
  if (player !== undefined && player !== PLAYER_SELF) {
    if (!URL.canParse(player) || new URL(player).origin !== player)
      throw new Error(`player origin ${player} is not a bare origin (scheme://host[:port])`);
  }
  const sealed = player === undefined || player === PLAYER_SELF ? "'self'" : player;
  return `frame-src ${sealed} blob:${video ? ` ${VIDEO_FRAMES[video]}` : ''}`;
}

/**
 * `html` with its meta policy's `frame-src 'self' blob:` replaced by the site's (siteFrameSrc;
 * unchanged when it opts in to nothing beyond the build). Throws unless the page has exactly one
 * meta policy holding that directive exactly once, and its only frame-src.
 */
export function withFrameSrc(html: string, frames: SiteFrames): string {
  const next = siteFrameSrc(frames);
  const metas = [...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/g)];
  if (metas.length !== 1) throw new Error('index.html has no single meta security policy');
  const policy = metas[0]?.[1] ?? '';
  const directives = policy.split(';').map((d) => d.trim());
  if (directives.filter((d) => d === FRAME_BASE).length !== 1)
    throw new Error(`index.html's policy has no single ${FRAME_BASE} to name the player in`);
  if (directives.filter((d) => d.startsWith('frame-src')).length !== 1)
    throw new Error("index.html's policy has more than one frame-src");
  if (next === FRAME_BASE) return html;
  return html.replace(policy, () => policy.replace(FRAME_BASE, () => next));
}

/** `html` with the game player's origin named in frame-src in place of 'self' (withFrameSrc). */
export function withPlayerFrameSrc(html: string, origin: string): string {
  return withFrameSrc(html, { player: origin });
}

/**
 * The site's index.html to serve or bake beside `files` (efs.config.json and the deployment): the
 * build's own when the config opts in to no other frame (nothing added), else the build's with its
 * frame-src as siteFrameSrc says.
 */
export function frameOverlay(
  indexHtml: string,
  files: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const text = files.get('efs.config.json');
  if (text === undefined) return files;
  const read = readConfig(JSON.parse(text));
  const delivery = read.status === 'OK' ? read.config.delivery : undefined;
  const player = delivery?.playerOrigin;
  const video = delivery?.videoFrame;
  if (player === undefined && video === undefined) return files;
  return new Map([...files, ['index.html', withFrameSrc(indexHtml, { player, video })]]);
}
