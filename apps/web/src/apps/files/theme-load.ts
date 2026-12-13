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

export type ThemeLoad =
  | { readonly phase: 'themed'; readonly css: string; readonly dropped: number }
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
  const parsed = parseThemeFile(read.bytes);
  if (parsed.status === 'UNKNOWN_SCHEMA') return plain('theme-unknown');
  if (parsed.status === 'INVALID') return plain('theme-invalid', { at: parsed.at });
  const theme = parsed.theme;

  // The floor, from the theme's own tokens, both sets, before anything else is read.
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

  // Images: verified svg, png or webp from the poll's folder, as data: URLs.
  const images = new Map<string, string>();
  // Left out because the reader asked for reduced motion: honoured, not a refusal to warn about.
  const stilled = new Set<string>();
  const named = themeImages(theme).slice(0, THEME_MAX_IMAGES);
  await Promise.all(
    named.map(async (names) => {
      const url = await readImage(i, files, names, at).catch((error: unknown) => {
        if (signal.aborted) throw error;
        console.error(error);
        return undefined;
      });
      if (url === STILLED) stilled.add(names.join('/'));
      else if (url) images.set(names.join('/'), url);
    }),
  );
  const { css, dropped } = themeCss(theme, i.id, images, stilled);
  return { phase: 'themed', css, dropped };
}

/** readImage's answer for an image that animates by itself, under reduced motion. */
const STILLED = Symbol('stilled');

async function readImage(
  i: ThemeLoadInput,
  files: typeof import('@efs/sdk/files'),
  names: readonly string[],
  at: { readonly lens?: Lens },
): Promise<string | typeof STILLED | undefined> {
  const imgAt = await from(i.folder, names);
  if (!imgAt) return undefined;
  const img = await files.readPath(i.efs, imgAt.names, {
    ...at,
    from: imgAt.from,
    signal: i.signal,
    maxBytes: BigInt(THEME_IMAGE_MAX_BYTES),
  });
  if (img.status !== 'VERIFIED' || img.bytes.length > THEME_IMAGE_MAX_BYTES) return undefined;
  // The type is the verified bytes' own, never the file's name (media.ts sniffMedia).
  const media = sniffMedia(img.bytes);
  if (!media || !THEME_IMAGE_TYPES.has(media.mime)) return undefined;
  // Reduced motion: an image that animates by itself is left out.
  if (i.reducedMotion && imageMoves(media.mime, img.bytes)) return STILLED;
  return dataUrl(media.mime, img.bytes);
}
