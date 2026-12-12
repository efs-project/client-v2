// A folder's look (docs/design/themes.md): the poll that chooses it, the paths a theme names, the
// images it may use, and why a chosen theme is shown plain. Pure, no DOM.
//
// - A folder's look poll (`view.poll.json`) chooses between theme files (efs-theme/1,
//   theme-file.ts); the SDK decides the winner, and the winner's revision is the theme.
// - A theme names its images as paths from the folder that holds the poll, read in the poll's Lens
//   (a revision doesn't say which folder it sits in).
// - Anything unknown or malformed is the plain view plus a quiet note, never a crash.

/** The poll that chooses a folder's look: the folder's own entry by this exact name. */
export const VIEW_POLL = 'view.poll.json';

/**
 * One image a theme uses (svg, png or webp), as verified bytes. It becomes a data: URL in the
 * page's stylesheet, so its size is paid in memory and paint on every page of the area: a tile
 * or a few shapes fit easily. Raisable if a theme needs more; not a chain limit.
 */
export const THEME_IMAGE_MAX_BYTES = 64 * 1024;
/** The most images one theme may use (both sets together): each is one more read on entering. */
export const THEME_MAX_IMAGES = 8;
/** The most names in an image path. */
const MAX_PATH_NAMES = 8;

/** Why a folder is shown plain although its poll chose a theme (said quietly, never an error). */
export type PlainWhy =
  /** The theme file couldn't be read as VERIFIED bytes. */
  | 'theme-unreadable'
  /** Over THEME_FILE_MAX_BYTES. */
  | 'theme-too-large'
  /** Not efs-theme/1 (another version, or not a theme). */
  | 'theme-unknown'
  /** Not a valid theme: a key it doesn't know, a value of the wrong type, a colour missing. */
  | 'theme-invalid'
  /** Text or an indicator under the contrast floor in one of its sets. */
  | 'theme-contrast';

/**
 * A path's names, relative and plain: no leading "/", no empty name, no "." or ".." (a theme's
 * image may not climb out of the poll's folder), at most MAX_PATH_NAMES names.
 */
export function pathNames(path: string): readonly string[] | undefined {
  if (path.length === 0 || path.length > 1024 || path.startsWith('/')) return undefined;
  if (/[:?#\\]/.test(path)) return undefined;
  const names = path.split('/');
  if (names.length > MAX_PATH_NAMES) return undefined;
  if (names.some((n) => n === '' || n === '.' || n === '..')) return undefined;
  return names;
}

/** The image types a theme may use: by the bytes' own signature, never the file's name. */
export const THEME_IMAGE_TYPES: ReadonlySet<string> = new Set([
  'image/svg+xml',
  'image/png',
  'image/webp',
]);

/**
 * Whether verified image bytes move (refused under prefers-reduced-motion: reduce): an SVG with
 * SMIL (<animate…>, <set>) or CSS animation, a PNG with an acTL chunk (APNG), or a WebP with an
 * ANIM chunk or the VP8X animation flag. Errs towards "moves".
 */
export function imageMoves(mime: string, bytes: Uint8Array): boolean {
  const has = (sig: string): boolean => {
    const s = [...sig].map((c) => c.charCodeAt(0));
    outer: for (let i = 0; i + s.length <= bytes.length; i++) {
      for (let j = 0; j < s.length; j++) if (bytes[i + j] !== s[j]) continue outer;
      return true;
    }
    return false;
  };
  if (mime === 'image/svg+xml') {
    const text = new TextDecoder('utf-8').decode(bytes);
    return /<(animate|animateMotion|animateTransform|set)\b|@keyframes|animation|transition/i.test(
      text,
    );
  }
  if (mime === 'image/png') return has('acTL');
  if (mime === 'image/webp') {
    // RIFF....WEBPVP8X, then the flags byte: bit 1 is animation.
    const vp8x = bytes.length > 20 && has('VP8X') && ((bytes[20] ?? 0) & 0x02) !== 0;
    return vp8x || has('ANIM');
  }
  return true;
}
