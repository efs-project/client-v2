// The one change a site makes to the built page's security policy: with an HTML game player
// configured (efs.config.json delivery.playerOrigin), the meta policy's `frame-src blob:` becomes
// `frame-src <that origin> blob:`, so the page may frame the player from there and no other origin
// (blob: stays, for the Preview's PDF frame: docs/design/untrusted-previews.md).
// site:bake writes the changed index.html into its folder; serve:network serves it from memory.
// Every other byte of the build is unchanged (docs/design/game-player.md).

import { PLAYER_SELF, readConfig } from '../../apps/web/src/platform/settings/model.ts';

/** The directive the build ships (apps/web/vite.config.ts CSP): a verified PDF's blob: URL only. */
export const FRAME_BASE = 'frame-src blob:';

/**
 * `html` with its meta policy's `frame-src blob:` naming `origin` too, in front of blob: (`'self'` for "self"). Throws unless the page
 * has exactly one meta policy holding that directive exactly once, and `origin` is a bare origin.
 */
export function withPlayerFrameSrc(html: string, origin: string): string {
  const source = origin === PLAYER_SELF ? "'self'" : origin;
  if (origin !== PLAYER_SELF && (!URL.canParse(origin) || new URL(origin).origin !== origin))
    throw new Error(`player origin ${origin} is not a bare origin (scheme://host[:port])`);
  const metas = [...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/g)];
  if (metas.length !== 1) throw new Error('index.html has no single meta security policy');
  const policy = metas[0]?.[1] ?? '';
  const directives = policy.split(';').map((d) => d.trim());
  if (directives.filter((d) => d === FRAME_BASE).length !== 1)
    throw new Error(`index.html's policy has no single ${FRAME_BASE} to name the player in`);
  if (directives.filter((d) => d.startsWith('frame-src')).length !== 1)
    throw new Error("index.html's policy has more than one frame-src");
  const next = policy.replace(FRAME_BASE, () => `frame-src ${source} blob:`);
  return html.replace(policy, () => next);
}

/**
 * The site's index.html to serve or bake beside `files` (efs.config.json and the deployment): the
 * build's own when the config names no player origin (nothing added), else the build's with the
 * player's origin in frame-src.
 */
export function playerOverlay(
  indexHtml: string,
  files: ReadonlyMap<string, string>,
): ReadonlyMap<string, string> {
  const text = files.get('efs.config.json');
  if (text === undefined) return files;
  const read = readConfig(JSON.parse(text));
  const origin = read.status === 'OK' ? read.config.delivery?.playerOrigin : undefined;
  if (origin === undefined) return files;
  return new Map([...files, ['index.html', withPlayerFrameSrc(indexHtml, origin)]]);
}
