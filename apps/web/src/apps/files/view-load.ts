// Reads what a folder's poll chose and makes it a theme: the winner's settings file (by its
// revision), then the theme it names (a path from the poll's folder, in the poll's Lens), then the
// images the theme uses (from the stylesheet's folder). Every read is the SDK's, VERIFIED bytes
// only; anything else is the plain view with a quiet reason, never an error. Under reduced motion
// an image that animates (SVG animation, APNG, animated WebP) is left out.

import type { Efs, Lens } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import { dataUrl, sniffMedia } from './media.ts';
import { buildTheme, type Theme } from './theme.ts';
import {
  imageMoves,
  type PlainWhy,
  parseViewSettings,
  THEME_IMAGE_MAX_BYTES,
  THEME_IMAGE_TYPES,
  THEME_MAX_BYTES,
  VIEW_SETTINGS_MAX_BYTES,
} from './view-model.ts';
import { withFold } from './word-fold.ts';

export type ViewLoad =
  | { readonly phase: 'themed'; readonly theme: Theme }
  | { readonly phase: 'plain'; readonly why: PlainWhy };

export interface ViewLoadInput {
  readonly efs: Efs;
  /** The winning choice's target: its settings file's revision. */
  readonly target: string;
  /** The folder that holds the poll: paths are read from here. */
  readonly folder: ParentRef;
  readonly lens: Lens | undefined;
  readonly signal: AbortSignal;
  readonly reducedMotion: boolean;
}

const plain = (why: PlainWhy): ViewLoad => ({ phase: 'plain', why });

/**
 * Where a relative path in a view is read from. In a folder or a home, its names are entries, from
 * there. At a shared path every folder is a path (James's model): the names above the last are
 * sub-paths (each folded by the SDK's fold), and the last is the entry's name at that sub-path.
 * Undefined when a sub-path name isn't a word the fold accepts.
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
  // sub-path either (the theme is then unreadable, said as such).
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

export async function loadView(i: ViewLoadInput): Promise<ViewLoad> {
  const files = await import('@efs/sdk/files');
  const { efs, signal } = i;
  const at = i.lens ? { lens: i.lens } : {};

  // The settings file, by the revision the poll counted.
  const open = await files.openFile(
    efs,
    { kind: 'revision', recordId: i.target as never },
    {
      signal,
    },
  );
  if (open.status !== 'PRESENT') return plain('settings-unreadable');
  if (open.file.size > BigInt(VIEW_SETTINGS_MAX_BYTES)) return plain('settings-invalid');
  const read = await files.readBytes(efs, open.file, {
    signal,
    maxBytes: BigInt(VIEW_SETTINGS_MAX_BYTES),
  });
  if (read.grade !== 'VERIFIED' || !read.bytes) return plain('settings-unreadable');
  const settings = parseViewSettings(read.bytes);
  if (settings.status === 'UNKNOWN_SCHEMA') return plain('settings-unknown');
  if (settings.status === 'INVALID') return plain('settings-invalid');
  if (!settings.theme) return plain('no-theme');

  // The theme, from the poll's folder.
  const themeAt = await from(i.folder, settings.theme);
  if (!themeAt) return plain('theme-unreadable');
  const css = await files.readPath(efs, themeAt.names, {
    ...at,
    from: themeAt.from,
    signal,
    maxBytes: BigInt(THEME_MAX_BYTES),
  });
  if (css.status !== 'VERIFIED') {
    const big = 'file' in css && css.file.size > BigInt(THEME_MAX_BYTES);
    return plain(big ? 'theme-too-large' : 'theme-unreadable');
  }
  if (css.bytes.length > THEME_MAX_BYTES) return plain('theme-too-large');
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(css.bytes).replace(/^﻿/, '');
  } catch {
    return plain('theme-not-text');
  }

  // Images: verified svg, png or webp from the poll's folder, as data: URLs.
  const resolveImage = async (names: readonly string[]): Promise<string | undefined> => {
    const imgAt = await from(i.folder, names);
    if (!imgAt) return undefined;
    const img = await files.readPath(efs, imgAt.names, {
      ...at,
      from: imgAt.from,
      signal,
      maxBytes: BigInt(THEME_IMAGE_MAX_BYTES),
    });
    if (img.status !== 'VERIFIED' || img.bytes.length > THEME_IMAGE_MAX_BYTES) return undefined;
    const media = sniffMedia(img.bytes);
    if (!media || !THEME_IMAGE_TYPES.has(media.mime)) return undefined;
    // Reduced motion: an image that animates by itself is left out, like @keyframes.
    if (i.reducedMotion && imageMoves(media.mime, img.bytes)) return undefined;
    return dataUrl(media.mime, img.bytes);
  };
  const theme = await buildTheme(text, {
    base: settings.theme.slice(0, -1),
    resolveImage,
    reducedMotion: i.reducedMotion,
  });
  return { phase: 'themed', theme };
}
