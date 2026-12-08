// A folder's view settings (efs-view/1) and the rules for the theme they name: pure, no DOM.
//
// - A folder's poll (`view.poll.json`) chooses between settings files; the SDK decides the winner.
// - A settings file is JSON: {"schema":"efs-view/1","theme":"themes/night.css"}. `theme` is a path
//   from the folder that holds the poll, in the poll's Lens (a revision doesn't say which folder it
//   sits in, so the poll's folder is where its settings files are read from). `panes` is reserved.
// - A theme's url() is resolved from the stylesheet's own folder (the web's rule), never above the
//   poll's folder, and only to an image the theme code turns into a data: URL (theme.ts).
// - Anything unknown or malformed is the plain view plus a quiet note, never a crash.

/** The poll that chooses a folder's view: the folder's own entry by this exact name. */
export const VIEW_POLL = 'view.poll.json';
export const VIEW_SCHEMA = 'efs-view/1';

/** A theme's CSS file: the same cap as one part of a save. */
export const THEME_MAX_BYTES = 16 * 1024;
/** A settings file is a few dozen bytes; anything much larger isn't one. */
export const VIEW_SETTINGS_MAX_BYTES = 4 * 1024;
/** One image a theme uses (svg, png or webp), as verified bytes. */
export const THEME_IMAGE_MAX_BYTES = 64 * 1024;
/** The most images one theme may use. */
export const THEME_MAX_IMAGES = 8;
/** The most names in a theme or image path. */
const MAX_PATH_NAMES = 8;

/** Why a folder is shown plain although its poll chose a view (said quietly, never an error). */
export type PlainWhy =
  | 'settings-unreadable'
  | 'settings-unknown'
  | 'settings-invalid'
  | 'no-theme'
  | 'theme-unreadable'
  | 'theme-too-large'
  | 'theme-not-text';

export type ViewSettings =
  | { readonly status: 'OK'; readonly theme?: readonly string[] }
  /** Not efs-view/1 (another version, or not a settings file). */
  | { readonly status: 'UNKNOWN_SCHEMA' }
  | { readonly status: 'INVALID' };

/**
 * A path's names, relative and plain: no leading "/", no empty name, no "." or ".." (a settings
 * file's `theme` may not climb out of the poll's folder), at most MAX_PATH_NAMES names.
 */
export function pathNames(path: string): readonly string[] | undefined {
  if (path.length === 0 || path.length > 1024 || path.startsWith('/')) return undefined;
  const names = path.split('/');
  if (names.length > MAX_PATH_NAMES) return undefined;
  if (names.some((n) => n === '' || n === '.' || n === '..')) return undefined;
  return names;
}

/** A settings file's value, as JSON.parse gave it. */
export function readViewSettings(value: unknown): ViewSettings {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { status: 'INVALID' };
  const v = value as Record<string, unknown>;
  if (v.schema !== VIEW_SCHEMA) return { status: 'UNKNOWN_SCHEMA' };
  if (v.theme === undefined) return { status: 'OK' };
  if (typeof v.theme !== 'string') return { status: 'INVALID' };
  const theme = pathNames(v.theme);
  return theme ? { status: 'OK', theme } : { status: 'INVALID' };
}

/** A settings file's bytes: UTF-8 JSON, else INVALID. */
export function parseViewSettings(bytes: Uint8Array): ViewSettings {
  if (bytes.length > VIEW_SETTINGS_MAX_BYTES) return { status: 'INVALID' };
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^﻿/, '');
    return readViewSettings(JSON.parse(text));
  } catch {
    return { status: 'INVALID' };
  }
}

/**
 * Where a theme's url() points, from the stylesheet's folder (`base`, names from the poll's
 * folder): the names from the poll's folder, or undefined when it isn't a plain EFS path. Refused:
 * any scheme (http:, data:, blob:, javascript:…) and any ":" at all, "//host", an absolute
 * "/path", a fragment or query, a backslash, an empty name, or a ".." above the poll's folder.
 */
export function themeUrlPath(base: readonly string[], raw: string): readonly string[] | undefined {
  const url = raw.trim();
  if (url.length === 0 || url.length > 1024) return undefined;
  if (url.includes(':')) return undefined;
  if (url.startsWith('/') || /[?#\\\s"'()]/.test(url)) return undefined;
  const out = [...base];
  for (const name of url.split('/')) {
    if (name === '') return undefined;
    if (name === '.') continue;
    if (name === '..') {
      if (out.length === 0) return undefined;
      out.pop();
      continue;
    }
    out.push(name);
  }
  return out.length > 0 && out.length <= MAX_PATH_NAMES ? out : undefined;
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
