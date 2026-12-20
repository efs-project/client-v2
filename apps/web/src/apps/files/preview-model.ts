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

/**
 * Largest file a pane reads by itself unless it names its own line (PreviewOptions.autoMaxBytes):
 * what the Wiki's front pages and READMEs read in the background. Bigger files wait for an
 * explicit "Load it". Also the floor under pictures and PDFs (autoReadLimit), and the default
 * line that decides whether an unasked read goes looking in other locations (runPreview).
 */
export const PREVIEW_MAX_BYTES = 1024n * 1024n;

/**
 * The line the Selected item reads by itself up to: 200 MB (200,000,000 bytes, written as the
 * stores write it). Why this figure: it is our analogy to the two app stores' mobile-data line as
 * checked on 2026-12-20 (Apple asks before a download over 200 MB on cellular, with nothing to ask
 * on Wi-Fi; Google Play shows a notice above 200 MB on mobile data). Neither store says anything
 * about files in a browser: the line is ours. A connection the browser doesn't report gets this one
 * line too (it is not taken to be Wi-Fi or anything else); Save-Data keeps SAVE_DATA_MAX_BYTES. It
 * is never passed to the reader as maxBytes: the reader's own capacity (readCapacity) bounds every
 * read, asked or not, and today sits below this line.
 */
export const SELECTED_MAX_BYTES = 200_000_000n;

/** The Selected item's line when the browser says the person asked to save data: the old 1 MiB. */
export const SAVE_DATA_MAX_BYTES = PREVIEW_MAX_BYTES;

/**
 * The part of `navigator` savesData reads (the Network Information API's `connection`, not in
 * TypeScript's DOM types, so `navigator` itself is passed as an object).
 */
export interface ConnectionHint {
  readonly connection?: { readonly saveData?: unknown } | undefined;
}

/**
 * Whether the browser says the person asked to use less data: `navigator.connection.saveData`
 * exactly true. No `connection` (Safari, Firefox) or anything else is false; nothing else about
 * the connection (its type, effectiveType, downlink) is read or guessed.
 */
export function savesData(nav: object | undefined): boolean {
  return (nav as ConnectionHint | undefined)?.connection?.saveData === true;
}

/** The Selected item's line for this browser: SAVE_DATA_MAX_BYTES under Save-Data, else 200 MB. */
export function selectedLine(nav: object | undefined): bigint {
  return savesData(nav) ? SAVE_DATA_MAX_BYTES : SELECTED_MAX_BYTES;
}

/**
 * The reader's own capacity: the most bytes its whole-file read takes, asked or not. The SDK's
 * (GatewayConfig.maxBytes, the client sets none), else its documented default, 50 MiB. A file
 * past it is said as too large for this app, never offered as "Load it" (nothing could load it).
 */
export const READER_DEFAULT_MAX_BYTES = 50n * 1024n * 1024n;

export function readCapacity(efs: Pick<Efs, 'gateways'> | undefined): bigint {
  return efs?.gateways?.maxBytes ?? READER_DEFAULT_MAX_BYTES;
}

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
 * What the pane reads by itself for a file of `mediaType`: `line` (the pane's own, default
 * PREVIEW_MAX_BYTES), or for a picture PREVIEW_IMAGE_MAX_BYTES. A file that
 * declares application/pdf reads by the same default and the same setting as a picture (the
 * owner, 2026-12-15: "v2 needs to display PDFs ASAP"), with no cap of its own: see PDF_MIME.
 */
export function autoReadLimit(
  mediaType: string | undefined,
  imageMaxBytes?: number,
  line: bigint = PREVIEW_MAX_BYTES,
): bigint {
  const type = essence(mediaType ?? '');
  const pdf = type === PDF_MIME;
  // Every other kind reads by the pane's line. Pictures and PDFs keep their own rule whatever the
  // line: the reader's setting within the type's cap, never under PREVIEW_MAX_BYTES.
  if (!pdf && !type.startsWith('image/')) return line;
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
  /**
   * Opened; larger than the automatic preview limit, so nothing is fetched until asked. With
   * `beyondReader`, larger than the reader's capacity (`limit` is then that): nothing can load it,
   * so it is said as too large, never offered as "Load it".
   */
  | {
      readonly phase: 'too-large';
      readonly open: Present;
      readonly limit: bigint;
      readonly beyondReader?: true;
    }
  /**
   * Opened from a tag's public tier (the media gate): nobody the person trusts vouched for it, so
   * nothing is fetched until they ask ("Show preview").
   */
  | { readonly phase: 'gated'; readonly open: Present }
  | { readonly phase: 'reading'; readonly open: Present }
  /**
   * Read finished. `content` is present only when the bytes are VERIFIED. `ownOnly`: an unasked
   * read of a file larger than the pane would have read by itself before the Selected item's line,
   * for its type (autoReadLimit with the default line), which read the file's own locations only
   * (runPreview), so a failure can offer the other locations as one press.
   */
  | {
      readonly phase: 'read';
      readonly open: Present;
      readonly bytes: ByteRangeResult;
      readonly content?: Content;
      readonly ownOnly?: true;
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
  /** Read past the line (the person asked to load it): other locations may be read. */
  readonly force?: boolean;
  /**
   * The person pressed for this read (Try again), within the line: other locations may be read,
   * as on a forced read.
   */
  readonly asked?: boolean;
  /**
   * The line this pane reads by itself up to, for every kind but pictures and PDFs (autoReadLimit).
   * Unset, PREVIEW_MAX_BYTES: only the Selected item opts in (selectedLine).
   */
  readonly autoMaxBytes?: bigint;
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
  {
    force = false,
    asked = false,
    gated = false,
    lens,
    allowOrigins,
    opened,
    imageMaxBytes,
    autoMaxBytes,
  }: PreviewOptions = {},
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
  // Past the reader's capacity nothing can load it, asked or not: said so, with no button.
  const capacity = readCapacity(efs);
  if (open.file.size > capacity) {
    emit({ phase: 'too-large', open, limit: capacity, beyondReader: true });
    return;
  }
  const limit = autoReadLimit(open.file.mediaType, imageMaxBytes, autoMaxBytes);
  if (!force && open.file.size > limit) {
    emit({ phase: 'too-large', open, limit });
    return;
  }
  emit({ phase: 'reading', open });
  // No maxBytes: the line decides only whether to ask; the reader's own capacity (checked above,
  // the SDK's default) bounds the read itself, so a file read by itself is one "Load it" reads too.
  //
  // An unasked read of a file larger than this pane would have read by itself before the 200 MB
  // line, for its type (autoReadLimit with the default line: 1 MiB, or a picture's or PDF's own
  // limit), doesn't go looking in other locations: the file's own locations only
  // (otherLocations: false turns off the digest-list pass, nothing more). Within that old limit
  // nothing is passed, exactly as before the line, in every pane. This is
  // an interim measure until the SDK has a per-read transfer budget (sdk-v2 issue 99), and it is
  // not a byte bound: the reader may still try several of the file's own locations, each through
  // several gateways, and a full mismatching answer still costs its download. The client moves to
  // that budget when it exists. "Load it", Try again and "Look in other locations" (the failed
  // read's `ownOnly`) turn other locations back on, under the same policy and gates as before.
  const pressed = force || asked;
  const where: { readonly otherLocations?: boolean } = pressed
    ? { otherLocations: true }
    : open.file.size > autoReadLimit(open.file.mediaType, imageMaxBytes)
      ? { otherLocations: false }
      : {};
  const bytes = await reads.readBytes(efs, open.file, {
    signal,
    ...where,
    ...(allowOrigins && allowOrigins.length > 0 ? { allowOrigins } : {}),
  });
  if (signal.aborted) return;
  const ownOnly = where.otherLocations === false ? ({ ownOnly: true } as const) : {};
  emit(
    bytes.grade === 'VERIFIED' && bytes.bytes
      ? {
          phase: 'read',
          open,
          bytes,
          content: classifyContent(bytes.bytes, open.file.mediaType),
          ...ownOnly,
        }
      : { phase: 'read', open, bytes, ...ownOnly },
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
