// The Preview pane's logic, kept free of Lit and of the SDK's runtime (types only) so it runs
// against the SDK's recorded fixtures in unit tests. The pane renders the states this emits.
//
// Two rules this file exists to keep:
// - Only bytes graded VERIFIED are ever shown as a file's contents.
// - "Proven absent" and "couldn't tell" are different states; neither is ever shown as empty.

import type { Efs, Lens } from '@efs/sdk';
import type {
  ByteRangeResult,
  BytesOpts,
  FileRef,
  OpenedFile,
  OpenResult,
  ReadOpts,
  RevisionRef,
} from '@efs/sdk/files';
import {
  agrees,
  MEDIA_MAX_BYTES,
  type MediaKind,
  SVG_MAX_BYTES,
  SVG_MIME,
  sniffMedia,
} from './media.ts';

export type PreviewTarget = FileRef | RevisionRef;

/**
 * The media gate's key for what a link opens: a file by its subject, a version by its record id
 * (lowercase). A thing opened from a tag's public tier is gated by the same id its row named
 * (`row.thing`), whichever link it opens by, so a public-tier version is gated like a file.
 */
export function gateKey(target: PreviewTarget): string {
  return (target.kind === 'file' ? target.subject : target.recordId).toLowerCase();
}

/** Largest file the pane reads by itself. Bigger files wait for an explicit "Load". */
export const PREVIEW_MAX_BYTES = 1024n * 1024n;

/**
 * Largest picture the pane reads by itself (10 MiB, James 2026-12-14: "The preview should load
 * and display files normally"; a 1.4 MB photo stopping at "Load it" is not that). The same
 * default as a tile's (gallery-model TILE_DEFAULT_MAX_BYTES) and the same Settings value
 * (content.listingPictureMaxMB) when the host gives one, never past the Preview's own cap for the
 * type (MEDIA_MAX_BYTES.image, SVG_MAX_BYTES) nor under PREVIEW_MAX_BYTES. Only a revision that
 * declares an image type; every other type keeps PREVIEW_MAX_BYTES and the "Load it" step.
 */
export const PREVIEW_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

/**
 * What the pane reads by itself for a file of `mediaType` (PREVIEW_IMAGE_MAX_BYTES). A file that
 * declares application/pdf reads by the same default and the same setting as a picture (the
 * owner, 2026-12-15: "v2 needs to display PDFs ASAP"), with no cap of its own: see PDF_MIME.
 */
export function autoReadLimit(mediaType: string | undefined, imageMaxBytes?: number): bigint {
  const type = essence(mediaType ?? '');
  const pdf = type === PDF_MIME;
  if (!pdf && !type.startsWith('image/')) return PREVIEW_MAX_BYTES;
  const setting = imageMaxBytes ?? PREVIEW_IMAGE_MAX_BYTES;
  const cap = pdf ? setting : type === SVG_MIME ? SVG_MAX_BYTES : MEDIA_MAX_BYTES.image;
  const limit = BigInt(Math.min(setting, cap));
  return limit > PREVIEW_MAX_BYTES ? limit : PREVIEW_MAX_BYTES;
}

/**
 * A PDF's media type. A verified PDF is shown in the browser's own viewer, from a blob: URL of a
 * Blob of this type built by the app (docs/design/untrusted-previews.md). There is no PDF size cap
 * past the read itself, on purpose: by the time a PDF can be shown its verified bytes are already
 * in the tab (read by themselves up to autoReadLimit, or after "Load it"), and showing them costs
 * one more copy (the Blob) handed to the browser's viewer. A cap there would only refuse bytes
 * already held, so the read's own limits are the only ones.
 */
export const PDF_MIME = 'application/pdf';

/** A PDF by its signature: "%PDF-" at the very start (ISO 32000-2, 7.5.2). */
export function isPdf(b: Uint8Array): boolean {
  return (
    b.length >= 5 &&
    b[0] === 0x25 &&
    b[1] === 0x50 &&
    b[2] === 0x44 &&
    b[3] === 0x46 &&
    b[4] === 0x2d
  );
}

/** The essence of a declared media type ("Application/PDF; x=y" → "application/pdf"). */
function essence(declared: string): string {
  return declared.split(';')[0]?.trim().toLowerCase() ?? '';
}
/** Text beyond this many characters is cut from the on-screen preview (never from a save). */
export const PREVIEW_MAX_CHARS = 200_000;

export type Content =
  | { readonly kind: 'text'; readonly text: string; readonly truncated: boolean }
  /** An image, audio or video the bytes' own signature names (see media.ts). */
  | { readonly kind: 'media'; readonly media: MediaKind }
  /** A PDF, by its own signature: shown in the browser's own PDF viewer (untrusted-previews.md). */
  | { readonly kind: 'pdf' }
  /**
   * The bytes are media (or a PDF), but the file declares a different kind of type (its
   * descriptor's media type, a hint only). Neither is trusted, so nothing is shown; the person can
   * save a copy.
   */
  | {
      readonly kind: 'mismatch';
      readonly declared: string;
      readonly media: MediaKind | { readonly kind: 'pdf'; readonly mime: typeof PDF_MIME };
    }
  | { readonly kind: 'binary' };

/**
 * What the Preview shows for verified text (preview.ts #textView), settled in this order: a watch
 * link's card (watch-link.ts), an HTML file's player (game-model.ts: the game, or why it doesn't
 * run), a markdown file formatted (isMarkdown), else the text as written. The card and the player
 * are made from the whole verified bytes, never from the text shown; "Show source" adds the text
 * under them, and shows a markdown file as written.
 */
export type TextView =
  | { readonly kind: 'video' | 'game' | 'markdown'; readonly source: boolean }
  | { readonly kind: 'plain' };

export function textViewOf(o: {
  readonly video: boolean;
  readonly game: boolean;
  readonly markdown: boolean;
  readonly source: boolean;
}): TextView {
  if (o.video) return { kind: 'video', source: o.source };
  if (o.game) return { kind: 'game', source: o.source };
  if (o.markdown) return { kind: 'markdown', source: o.source };
  return { kind: 'plain' };
}

/**
 * Whether the Preview says "Only the beginning is shown" (files.preview.truncated) under `view`:
 * only when the text was cut (PREVIEW_MAX_CHARS) and the view shows that text, as written or
 * formatted. A card or a player alone shows the whole file, so never under it.
 */
export function truncatedNote(
  content: Extract<Content, { kind: 'text' }>,
  view: TextView,
): boolean {
  return content.truncated && (view.kind === 'plain' || view.kind === 'markdown' || view.source);
}

type Present = Extract<OpenResult, { status: 'PRESENT' }>;

export type PreviewState =
  | { readonly phase: 'opening' }
  /** The file couldn't be opened as PRESENT: ABSENT_PROVEN, MASKED, CONFLICT, UNKNOWN, INVALID. */
  | { readonly phase: 'not-present'; readonly open: Exclude<OpenResult, Present> }
  /** Opened; larger than the automatic preview limit, so nothing is fetched until asked. */
  | { readonly phase: 'too-large'; readonly open: Present; readonly limit: bigint }
  /**
   * Opened from a tag's public tier (the media gate): nobody the person trusts vouched for it, so
   * nothing is fetched until they ask ("Show preview").
   */
  | { readonly phase: 'gated'; readonly open: Present }
  | { readonly phase: 'reading'; readonly open: Present }
  /** Read finished. `content` is present only when the bytes are VERIFIED. */
  | {
      readonly phase: 'read';
      readonly open: Present;
      readonly bytes: ByteRangeResult;
      readonly content?: Content;
    };

/**
 * Whether verified text is shown formatted as the EFS Markdown subset (markdown.ts): its declared
 * media type says markdown, or the name it was listed under ends in .md or .markdown. Either is a
 * hint, and a safe one: the formatted view escapes every value and the source is one press away.
 */
export function isMarkdown(declared: string | undefined, name: string | undefined): boolean {
  const type = declared?.split(';')[0]?.trim().toLowerCase();
  if (type === 'text/markdown' || type === 'text/x-markdown') return true;
  return name !== undefined && /\.(md|markdown)$/i.test(name);
}

/** The two SDK functions the pane needs, injected so tests can replay recorded results. */
export interface PreviewReads {
  openFile(efs: Efs, target: PreviewTarget, o?: ReadOpts): Promise<OpenResult>;
  readBytes(efs: Efs, file: OpenedFile, o?: BytesOpts): Promise<ByteRangeResult>;
}

/**
 * Text if the bytes are valid UTF-8 without NUL; otherwise binary. Never guesses an encoding.
 * `declared` is the file's declared media type (`OpenedFile.mediaType`), a hint: it can stop a
 * preview when it disagrees with the bytes, but it never makes bytes count as something they
 * aren't, so text stays text whatever it declares.
 */
export function classifyContent(bytes: Uint8Array, declared?: string): Content {
  // Media first: SVG is text too, and is shown only as an image.
  const media = sniffMedia(bytes);
  if (media) {
    return declared !== undefined && !agrees(declared, media)
      ? { kind: 'mismatch', declared, media }
      : { kind: 'media', media };
  }
  // A PDF only by its signature, and only when it declares nothing or application/pdf: anything
  // else declared (text/html, application/octet-stream, …) is a mismatch, never framed.
  if (isPdf(bytes)) {
    return declared && essence(declared) !== PDF_MIME
      ? { kind: 'mismatch', declared, media: { kind: 'pdf', mime: PDF_MIME } }
      : { kind: 'pdf' };
  }
  if (bytes.includes(0)) return { kind: 'binary' };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes);
  } catch {
    return { kind: 'binary' };
  }
  return text.length > PREVIEW_MAX_CHARS
    ? { kind: 'text', text: text.slice(0, PREVIEW_MAX_CHARS), truncated: true }
    : { kind: 'text', text, truncated: false };
}

/**
 * How a finished read's media may be shown, or nothing: VERIFIED bytes the signature names as
 * media, within its kind's size cap. `data` for SVG (a data: URL only, never blob:, see media.ts),
 * `blob` for every other kind. The one rule the Preview and the Gallery's tiles both show by.
 */
export type MediaSource = {
  readonly url: 'data' | 'blob';
  readonly media: MediaKind;
  readonly bytes: Uint8Array;
};

export function mediaSource(s: PreviewState): MediaSource | undefined {
  if (s.phase !== 'read' || s.content?.kind !== 'media' || !s.bytes.bytes) return undefined;
  if (s.bytes.grade !== 'VERIFIED') return undefined;
  const { media } = s.content;
  const bytes = s.bytes.bytes;
  if (media.mime === SVG_MIME) {
    return bytes.length > SVG_MAX_BYTES ? undefined : { url: 'data', media, bytes };
  }
  return bytes.length > MEDIA_MAX_BYTES[media.kind] ? undefined : { url: 'blob', media, bytes };
}

/**
 * The verified bytes of a finished read that may be shown as a PDF, or nothing: VERIFIED bytes
 * whose own signature says PDF, with no other type declared (classifyContent). The Preview frames
 * them only as a Blob typed PDF_MIME that it builds itself.
 */
export function pdfSource(s: PreviewState): Uint8Array | undefined {
  if (s.phase !== 'read' || s.content?.kind !== 'pdf' || !s.bytes.bytes) return undefined;
  if (s.bytes.grade !== 'VERIFIED' || !isPdf(s.bytes.bytes)) return undefined;
  return s.bytes.bytes;
}

export interface PreviewOptions {
  /** Read past PREVIEW_MAX_BYTES (the person asked to load it). */
  readonly force?: boolean;
  /** Behind the media gate: open it, then fetch nothing until the person asks. */
  readonly gated?: boolean;
  /** The Lens to resolve the file's head under (a shared link's); the default otherwise. */
  readonly lens?: Lens;
  /**
   * Publisher origins the person allowed for this read only ("Load from example.com"). Each must
   * come from a previous result's `blockedOrigins`. Never remembered.
   */
  readonly allowOrigins?: readonly string[];
  /**
   * The file already opened under the same Lens (by the object-kind resolver's openFile): used in
   * place of a second openFile for the same read.
   */
  readonly opened?: OpenResult;
  /**
   * The reader's picture setting, in bytes (autoReadLimit; PDFs too); unset,
   * PREVIEW_IMAGE_MAX_BYTES.
   */
  readonly imageMaxBytes?: number;
}

/**
 * Opens `target` and reads its bytes, reporting each step through `emit`. Stops quietly when
 * `signal` aborts (the target or the session changed).
 */
export async function runPreview(
  reads: PreviewReads,
  efs: Efs,
  target: PreviewTarget,
  signal: AbortSignal,
  emit: (state: PreviewState) => void,
  { force = false, gated = false, lens, allowOrigins, opened, imageMaxBytes }: PreviewOptions = {},
): Promise<void> {
  emit({ phase: 'opening' });
  const open = opened ?? (await reads.openFile(efs, target, lens ? { signal, lens } : { signal }));
  if (signal.aborted) return;
  if (open.status !== 'PRESENT') {
    emit({ phase: 'not-present', open });
    return;
  }
  if (gated) {
    emit({ phase: 'gated', open });
    return;
  }
  const limit = autoReadLimit(open.file.mediaType, imageMaxBytes);
  if (!force && open.file.size > limit) {
    emit({ phase: 'too-large', open, limit });
    return;
  }
  emit({ phase: 'reading', open });
  const bytes = await reads.readBytes(efs, open.file, {
    signal,
    ...(force ? {} : { maxBytes: limit }),
    ...(allowOrigins && allowOrigins.length > 0 ? { allowOrigins } : {}),
  });
  if (signal.aborted) return;
  emit(
    bytes.grade === 'VERIFIED' && bytes.bytes
      ? { phase: 'read', open, bytes, content: classifyContent(bytes.bytes, open.file.mediaType) }
      : { phase: 'read', open, bytes },
  );
}

/** Whether an element is still in its document: all focusDropped needs of one. */
interface Placed {
  readonly isConnected: boolean;
}

/**
 * Whether a render dropped the reader's keyboard (issue 177): what had focus in the pane when the
 * render began (`before`) left the document with it, and focus now (`now`, the document's active
 * element) is nowhere, the page's body, or something gone too. False when nothing in the pane had
 * focus, when it is still there, or when focus is on anything else that is still on the page.
 */
export function focusDropped(
  before: Placed | undefined,
  now: Placed | null,
  body: unknown,
): boolean {
  if (before === undefined || before.isConnected) return false;
  return now === null || now === body || !now.isConnected;
}
