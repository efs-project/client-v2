// Reads what a folder's look poll chose and makes it a stylesheet's text: the winner's theme file
// (by the revision the poll counted), checked whole (theme-file.ts: its types, then the contrast
// floor in both sets), then the EFS images it names (paths from the poll's folder, in the poll's
// Lens). Every read is the SDK's, VERIFIED bytes only; anything else is the plain view with a quiet
// reason, never an error. An image that can't be used (unreadable, not an image this client
// allows, or one that moves under reduced motion) is left out of the backdrop and counted.

import type { Efs, Lens } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { dataUrl, sniffMedia } from './media.ts';
import {
  floorMiss,
  parseThemeFile,
  THEME_FILE_MAX_BYTES,
  type ThemeFile,
  themeCss,
  themeImages,
} from './theme-file.ts';
import {
  imageMoves,
  type PlainWhy,
  THEME_IMAGE_MAX_BYTES,
  THEME_IMAGE_TYPES,
  THEME_MAX_IMAGES,
} from './view-model.ts';
import { withFold } from './word-fold.ts';

/** Which pair missed the floor, for the reason a reader sees. */
export interface FloorMissed {
  readonly scheme: 'light' | 'dark';
  readonly fg: string;
  readonly bg: string;
  /** The ratio it has, to one decimal (rounded down: never shown as passing). */
  readonly ratio: string;
  readonly need: string;
}

/** A theme's verified bytes: its file, and each image it names that was read (by its path). */
export interface ThemeBytes {
  readonly theme: Uint8Array;
  readonly images: ReadonlyMap<string, Uint8Array>;
}

export type ThemeLoad =
  | {
      readonly phase: 'themed';
      readonly css: string;
      readonly dropped: number;
      /** What it was made from (a fresh read's), for "last seen" (last-seen.ts). */
      readonly bytes?: ThemeBytes;
    }
  | {
      readonly phase: 'plain';
      readonly why: PlainWhy;
      /** theme-invalid: the first thing wrong, as a key path. */
      readonly at?: string;
      /** theme-contrast: the pair under the floor. */
      readonly floor?: FloorMissed;
    };

export interface ThemeLoadInput {
  readonly efs: Efs;
  /** The winning choice's target: its theme file's revision. */
  readonly target: string;
  /** The folder that holds the poll: image paths are read from here. */
  readonly folder: ParentRef;
  readonly lens: Lens | undefined;
  readonly signal: AbortSignal;
  readonly reducedMotion: boolean;
  /** The area's id for this theme (client-made, theme-file.ts themeCss). */
  readonly id: string;
}

const plain = (
  why: PlainWhy,
  more: Omit<Extract<ThemeLoad, { phase: 'plain' }>, 'phase' | 'why'> = {},
): ThemeLoad => ({
  phase: 'plain',
  why,
  ...more,
});

/**
 * Where a relative path is read from. In a folder or a home, its names are entries, from there. At
 * a shared path every folder is a path (James's model): the names above the last are sub-paths
 * (each folded by the SDK's fold), and the last is the entry's name at that sub-path. Undefined
 * when a sub-path name isn't a word the fold accepts.
 */
export async function from(
  folder: ParentRef,
  names: readonly string[],
): Promise<{ readonly from: ParentRef; readonly names: readonly string[] } | undefined> {
  if (folder.kind !== 'path' || names.length < 2) return { from: folder, names };
  const [{ foldWord }, { checkWord }] = await Promise.all([
    import('@efs/sdk'),
    import('@efs/sdk/tags'),
  ]);
  // Folded as a link's words are, then the chain's grammar: a name it refuses is no sub-path. A
  // non-ASCII name needs the fold's data first (loaded on demand); one that can't be loaded is no
  // sub-path either (the image is then left out).
  const subPath = await withFold(() => {
    const words = [...folder.words];
    for (const name of names.slice(0, -1)) {
      const folded = foldWord(name);
      if (!folded.ok || !checkWord(folded.word).ok) return undefined;
      words.push(folded.word);
    }
    return words;
  });
  if (!subPath.ok || !subPath.value) return undefined;
  return { from: { kind: 'path', words: subPath.value }, names: names.slice(-1) };
}

export async function loadTheme(i: ThemeLoadInput): Promise<ThemeLoad> {
  const files = await import('@efs/sdk/files');
  const { efs, signal } = i;
  const at = i.lens ? { lens: i.lens } : {};

  // The theme file, by the revision the poll counted.
  const open = await files.openFile(
    efs,
    { kind: 'revision', recordId: i.target as never },
    { signal },
  );
  if (open.status !== 'PRESENT') return plain('theme-unreadable');
  if (open.file.size > BigInt(THEME_FILE_MAX_BYTES)) return plain('theme-too-large');
  const read = await files.readBytes(efs, open.file, {
    signal,
    maxBytes: BigInt(THEME_FILE_MAX_BYTES),
  });
  if (read.grade !== 'VERIFIED' || !read.bytes) return plain('theme-unreadable');
  // Parsed and floored before any image is read: a theme that fails reads nothing more.
  const checked = checkTheme(read.bytes);
  if (checked.phase !== 'checked') return checked;

  // Images: verified bytes from the poll's folder.
  const bytes = new Map<string, Uint8Array>();
  const named = themeImages(checked.theme).slice(0, THEME_MAX_IMAGES);
  await Promise.all(
    named.map(async (names) => {
      const img = await readImage(i, files, names, at).catch((error: unknown) => {
        if (signal.aborted) throw error;
        console.error(error);
        return undefined;
      });
      if (img) bytes.set(names.join('/'), img);
    }),
  );
  const made = themeFromBytes({
    theme: read.bytes,
    images: bytes,
    id: i.id,
    reducedMotion: i.reducedMotion,
  });
  return made.phase === 'themed' ? { ...made, bytes: { theme: read.bytes, images: bytes } } : made;
}

/** The theme file's bytes, parsed and held to the contrast floor in both sets; else plain and why. */
function checkTheme(
  bytes: Uint8Array,
): { readonly phase: 'checked'; readonly theme: ThemeFile } | ThemeLoad {
  if (bytes.length > THEME_FILE_MAX_BYTES) return plain('theme-too-large');
  const parsed = parseThemeFile(bytes);
  if (parsed.status === 'UNKNOWN_SCHEMA') return plain('theme-unknown');
  if (parsed.status === 'INVALID') return plain('theme-invalid', { at: parsed.at });
  const theme = parsed.theme;
  // The floor, from the theme's own tokens, both sets.
  const miss = floorMiss(theme);
  if (miss)
    return plain('theme-contrast', {
      floor: {
        scheme: miss.scheme,
        fg: miss.pair.fg,
        bg: miss.pair.bg,
        ratio: (Math.floor(miss.ratio * 10) / 10).toFixed(1),
        need: String(miss.pair.need),
      },
    });
  return { phase: 'checked', theme };
}

/**
 * A theme's stylesheet from its verified bytes: the one path a fresh read and a remembered one
 * (last-seen.ts) both take. The file is parsed and floored again; each image it names is used only
 * if its bytes are an image type this client allows (sniffed from the bytes, never a name) within
 * the size limit, and, under reduced motion, still. Images it doesn't name are ignored.
 */
export function themeFromBytes(o: {
  readonly theme: Uint8Array;
  readonly images: ReadonlyMap<string, Uint8Array>;
  readonly id: string;
  readonly reducedMotion: boolean;
}): ThemeLoad {
  const checked = checkTheme(o.theme);
  if (checked.phase !== 'checked') return checked;
  const urls = new Map<string, string>();
  // Left out because the reader asked for reduced motion: honoured, not a refusal to warn about.
  const stilled = new Set<string>();
  for (const names of themeImages(checked.theme).slice(0, THEME_MAX_IMAGES)) {
    const path = names.join('/');
    const bytes = o.images.get(path);
    if (!bytes || bytes.length > THEME_IMAGE_MAX_BYTES) continue;
    // The type is the verified bytes' own, never the file's name (media.ts sniffMedia).
    const media = sniffMedia(bytes);
    if (!media || !THEME_IMAGE_TYPES.has(media.mime)) continue;
    // Reduced motion: an image that animates by itself is left out.
    if (o.reducedMotion && imageMoves(media.mime, bytes)) stilled.add(path);
    else urls.set(path, dataUrl(media.mime, bytes));
  }
  const { css, dropped } = themeCss(checked.theme, o.id, urls, stilled);
  return { phase: 'themed', css, dropped };
}

/** An image the theme names, as verified bytes from the poll's folder (undefined: not usable). */
async function readImage(
  i: ThemeLoadInput,
  files: typeof import('@efs/sdk/files'),
  names: readonly string[],
  at: { readonly lens?: Lens },
): Promise<Uint8Array | undefined> {
  const imgAt = await from(i.folder, names);
  if (!imgAt) return undefined;
  const img = await files.readPath(i.efs, imgAt.names, {
    ...at,
    from: imgAt.from,
    signal: i.signal,
    maxBytes: BigInt(THEME_IMAGE_MAX_BYTES),
  });
  if (img.status !== 'VERIFIED' || img.bytes.length > THEME_IMAGE_MAX_BYTES) return undefined;
  return img.bytes;
}
