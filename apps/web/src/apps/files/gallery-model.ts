// Tile pictures, free of Lit and of the SDK's runtime (types only), so they are tested against
// recorded results. Wherever the listing draws its rows as tiles (the Files View's icons layout,
// the Media View's grid), an image entry's tile shows its picture, any other its type icon.
//
// A tile is not a click. Opening a file in the Preview is the person asking for it; a tile reads
// by itself, so it reads less, and only what it can check:
// - Which bytes: the listed entry's own version. The tile carries the HEAD revision the listing's
//   Lens selected for that row (row.head.record) and opens that revision, never the file's
//   mutable HEAD again; the open must name the row's own file and the revision asked for. A save
//   landing after the listing, or another author's head, can never put other bytes in the tile.
// - Whether: the reader's settings (listing pictures on, and the most a tile fetches by itself)
//   and media policy (the Preview's media gate), then the listed size, all before a read is
//   queued; then the opened size and where the bytes are before any byte is read. A tile reads
//   ledger content over the person's own RPC, and ipfs, ar and bzz content through the reader's
//   own listed gateways for that carrier (the Preview's lists and order: James, 2026-12-14); never
//   a publisher's own http(s) location, and no fallback to the digest list's other locations,
//   which could name one. The SDK verifies length and sha256 against the record. No retry.
// - What shows: the Preview's own rule (classifyContent: the bytes' signature says image and
//   agrees with the declared type), images only, SVG only from a data: URL in an <img>, and only
//   within a bound on decoded pixels; anything uncertain is skipped.
// Any miss leaves the icon, with the name and the row's link as they were.
//
// The demo's project cards (cardPicture) are a reading convention for the sample content only:
// see docs/design/file-operations.md, "Tile pictures".

import type { Efs } from '@efs/sdk';
import type { FolderRow, OpenedFile } from '@efs/sdk/files';
import { CARRIER_SCHEME, CARRIERS } from '../../platform/settings/carriers.ts';
import type { DataEntry, Thumbnail, ThumbnailContext } from './data-types.ts';
import { MEDIA_MAX_BYTES, SVG_MAX_BYTES, SVG_MIME } from './media.ts';
import { classifyContent, type MediaSource, type PreviewReads } from './preview-model.ts';

/**
 * The default for tile pictures read at once, across the whole pane (content.listingPictureReadsAtOnce
 * in Settings; any whole number from 1). Each read is an openFile (and, past one record, the
 * content's records) on the person's own RPC, which a public endpoint rate-limits and shares with
 * everything else the page reads (a vote's review among them); a folder of a few hundred images
 * scrolled quickly would otherwise start them all together and crowd out the reads the rest of the
 * page is waiting for. Raising it only changes how fast tiles fill in, never which ones do.
 */
export const TILE_DEFAULT_READS_AT_ONCE = 2;

/**
 * The default for the most one tile fetches by itself, in source bytes (10 MiB, James
 * 2026-12-14): thumbnails should be small and never a video, but until stored thumbnails exist a
 * tile shows the picture itself, and photos run to several MB. A larger image keeps its icon and
 * opens in the Preview as before. A default, not a limit: the reader raises it in Settings
 * (content.listingPictureMaxMB). Audio and video are never fetched by a tile, whatever their size.
 */
export const TILE_DEFAULT_MAX_BYTES = 10 * 1024 * 1024;

/**
 * The default for the most an SVG tile fetches by itself (64 KiB): an SVG's cost is in its
 * markup, not its pixels, and nothing bounds it at decode, so it gets its own, smaller ceiling.
 * The demo's largest SVG is 5.3 KiB (starfield.svg); 64 KiB leaves ample room for hand-made art
 * while keeping a folder of generated SVGs cheap. Raisable in Settings
 * (content.listingSvgMaxKB), never past the Preview's own SVG_MAX_BYTES.
 */
export const TILE_SVG_DEFAULT_MAX_BYTES = 64 * 1024;

/**
 * The default pixel budget for one tile (24 megapixels, at most 96 MiB of RGBA once decoded): a
 * 10 MB JPEG can decode to hundreds of megapixels (a decompression bomb), while phone photos are
 * 12 to 24 megapixels. The size comes from the image's own header before anything is decoded; a
 * picture whose header names more, or doesn't say (AVIF), keeps its icon. Raisable in Settings
 * (content.listingPictureMaxMegapixels).
 */
export const TILE_DEFAULT_MAX_PIXELS = 24_000_000;

/** Content layouts held on the ledger itself: read over the person's RPC, no gateway. */
const LEDGER_LAYOUTS: ReadonlySet<OpenedFile['layout']> = new Set(['inline', 'chunk', 'span']);

/**
 * Where else a tile may fetch from: a carrier's content through the reader's own gateways (ipfs,
 * ar, bzz), contract storage over the reader's RPC (web3) and inline data. Not http(s): a
 * publisher's own host would see the reader, and a tile is not the person asking.
 */
const TILE_SCHEMES: ReadonlySet<string> = new Set([
  ...CARRIERS.map((c) => CARRIER_SCHEME[c]),
  'web3',
  'data',
]);

/** Whether a tile may fetch an opened revision's bytes by itself (see TILE_SCHEMES). */
export function tileMayFetch(f: OpenedFile): boolean {
  if (LEDGER_LAYOUTS.has(f.layout)) return true;
  return f.locations.length > 0 && f.locations.every((l) => TILE_SCHEMES.has(l.scheme));
}

/** What a tile with a picture reads: one exact revision of one file. */
export interface TileRequest {
  /** The revision the listing selected (row.head.record). */
  readonly revision: string;
  /** The file that revision must belong to (the row's own target). */
  readonly file: string;
  /** The size the listing gave, where it gave one. */
  readonly size?: bigint;
  /** A demo card's picture only: who must have published the image revision. */
  readonly publisher?: string;
  /** The most this tile fetches by itself (the reader's setting). */
  readonly maxBytes: number;
  /** The most an SVG tile fetches by itself (the reader's setting). */
  readonly maxSvgBytes: number;
  /** The most pixels its header may name (the reader's setting). */
  readonly maxPixels: number;
}

/** A tile's picture, with who published the revision it came from (a card's check). */
export type TilePicture = MediaSource & { readonly publisher: string };

/** The reader's settings and media policy, as a tile asks them. */
export interface TilePolicy {
  /** Listing pictures on (Settings; off: icons, nothing fetched for them). */
  readonly on: boolean;
  /** The most one tile fetches by itself, in bytes (Settings; TILE_DEFAULT_MAX_BYTES). */
  readonly maxBytes: number;
  /** The most one SVG tile fetches by itself, in bytes (Settings; TILE_SVG_DEFAULT_MAX_BYTES). */
  readonly maxSvgBytes: number;
  /** The most pixels a tile decodes (Settings; TILE_DEFAULT_MAX_PIXELS). */
  readonly maxPixels: number;
  /** Is this file or version behind the media gate? */
  gated(key: string): boolean;
}

const lower = (s: string) => s.toLowerCase();
const same = (a: string | undefined, b: string | undefined) =>
  a !== undefined && b !== undefined && lower(a) === lower(b);

/** A request's identity: one revision of one file (and, for a card, the publisher it needs). */
export const tileKey = (r: TileRequest): string =>
  `${lower(r.revision)}|${lower(r.file)}|${r.maxBytes}|${r.maxSvgBytes}|${r.maxPixels}|${r.publisher ? lower(r.publisher) : ''}`;

/**
 * The bytes a tile may fetch for a picture: the reader's setting, never past what the Preview
 * itself would show for that type (MEDIA_MAX_BYTES.image, SVG_MAX_BYTES). A tile never reads more
 * than the Preview would draw.
 */
export const tileCap = (r: Pick<TileRequest, 'maxBytes' | 'maxSvgBytes'>, svg: boolean): number =>
  svg ? Math.min(r.maxSvgBytes, SVG_MAX_BYTES) : Math.min(r.maxBytes, MEDIA_MAX_BYTES.image);

const declaresSvg = (mediaType: string | undefined) =>
  mediaType?.split(';')[0]?.trim().toLowerCase() === SVG_MIME;

/** What a tile shows before (or instead of) a picture: the type's thumbnail rule, same as a row's. */
export function galleryTile(entry: DataEntry, ctx: ThumbnailContext = {}): Thumbnail {
  return entry.type.thumbnail(entry, ctx);
}

/** A listed file row's own request: its selected HEAD, if the policy and listed size allow. */
function rowRequest(row: FolderRow, policy: TilePolicy): TileRequest | undefined {
  if (row.kind !== 'file' || row.target?.kind !== 'file' || !row.head) return undefined;
  // Only from the reader's own view: a row or a version from the everyone tier (an author outside
  // the reader's Lens) keeps its icon; it still opens in the Preview, where the person asks for it.
  if (row.fromEveryone || row.head.fromEveryone) return undefined;
  const file = row.target.subject;
  const revision = row.head.record;
  if (!policy.on || policy.gated(lower(file)) || policy.gated(lower(revision))) return undefined;
  const svg = /\.svg$/i.test(row.name);
  if (row.size !== undefined && row.size > BigInt(tileCap(policy, svg))) return undefined;
  return {
    revision,
    file,
    maxBytes: policy.maxBytes,
    maxSvgBytes: policy.maxSvgBytes,
    maxPixels: policy.maxPixels,
    ...(row.size !== undefined ? { size: row.size } : {}),
  };
}

/**
 * What a tile reads for its own entry: the row's selected HEAD revision, of the row's own file.
 * Nothing (the icon stays) for a row with no HEAD, a thumbnail that names some other file than
 * the row's, a file behind the media gate, or a listed size over the ceiling.
 */
export function tileRequest(
  tile: Thumbnail,
  row: FolderRow,
  policy: TilePolicy,
): TileRequest | undefined {
  if (tile.kind !== 'image' || row.target?.kind !== 'file') return undefined;
  if (!same(tile.file.subject, row.target.subject)) return undefined;
  return rowRequest(row, policy);
}

const IMAGE_NAME = /\.(png|jpe?g|gif|webp|avif|svg)$/i;
const CARD_NAME = /^(.+)\.md$/;

/** A row an author explicitly placed and whose version that same author chose. */
function ownPlacement(row: FolderRow): boolean {
  if (row.fromEveryone || row.head?.fromEveryone) return false;
  // The listing may omit the HEAD's author (it then is the placement's); never inferred beyond.
  return row.head?.author === undefined || same(row.head.author, row.author);
}

/**
 * The demo's project-card picture: a Markdown card `x.md` shows the image `x.<ext>` beside it in
 * the same listing (the same folder, read at the same basis), when exactly one such image exists
 * (two images with the card's stem: ambiguous, so none), both rows were placed by the same named
 * author with that author's own version (no `everyone` row or HEAD, no different HEAD author),
 * and, once opened, the image revision was published by that author (`publisher`). Never hides
 * the image's own row or changes what either file is. A reading convention for the sample
 * content, not a rule of Files: the lasting form is a `thumbnail` property on the card's file.
 */
export function cardPicture(
  card: FolderRow,
  rows: readonly FolderRow[],
  policy: TilePolicy,
): TileRequest | undefined {
  const stem = CARD_NAME.exec(card.name)?.[1];
  if (stem === undefined || card.kind !== 'file' || card.target?.kind !== 'file') return undefined;
  const images = rows.filter(
    (r) =>
      r.name.startsWith(`${stem}.`) &&
      IMAGE_NAME.test(r.name) &&
      !r.name.slice(stem.length + 1).includes('.'),
  );
  if (images.length !== 1) return undefined;
  const image = images[0] as FolderRow;
  if (!ownPlacement(card) || !ownPlacement(image) || !same(card.author, image.author)) {
    return undefined;
  }
  const request = rowRequest(image, policy);
  return request ? { ...request, publisher: card.author } : undefined;
}

/** The bytes that stand for a row in its tile, and (for a card) the other row they belong to. */
export interface RowPicture {
  readonly request: TileRequest;
  /** Set when the picture is another row's file (a demo card's image): its link opens that file. */
  readonly image?: FolderRow;
}

/** Where a row's tile is drawn: the listing's own rows, and whether demo cards apply there. */
export interface PictureContext {
  /** The rows of the same listing, read at the same basis. */
  readonly rows: readonly FolderRow[];
  /** The Files View at a folder, as icons: the demo's card convention applies. */
  readonly cards: boolean;
  /** The row's own thumbnail rule (galleryTile). */
  readonly thumbnail: Thumbnail;
}

/**
 * What bytes stand for this row in a tile: the one place that decides it. Today, in order: a demo
 * card's sibling image (cardPicture, where cards apply), else the row's own selected revision when
 * it is an image (tileRequest). Next, ahead of both: the row's `thumbnail` property's exact image
 * revision (a small stored rendition, so a folder view never pulls every full file), falling back
 * to these. No property is read yet.
 */
export function rowPicture(
  row: FolderRow,
  ctx: PictureContext,
  policy: TilePolicy,
): RowPicture | undefined {
  if (ctx.cards) {
    const request = cardPicture(row, ctx.rows, policy);
    const image =
      request &&
      ctx.rows.find((r) => r.target?.kind === 'file' && same(r.target.subject, request.file));
    if (request && image) return { request, image };
  }
  const own = tileRequest(ctx.thumbnail, row, policy);
  return own ? { request: own } : undefined;
}

const u32be = (b: Uint8Array, at: number) =>
  ((b[at] ?? 0) * 2 ** 24 +
    ((b[at + 1] ?? 0) << 16) +
    ((b[at + 2] ?? 0) << 8) +
    (b[at + 3] ?? 0)) >>>
  0;
const u16be = (b: Uint8Array, at: number) => ((b[at] ?? 0) << 8) | (b[at + 1] ?? 0);
const u16le = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u24le = (b: Uint8Array, at: number) => u16le(b, at) | ((b[at + 2] ?? 0) << 16);
const u32le = (b: Uint8Array, at: number) => (u24le(b, at) | ((b[at + 3] ?? 0) << 24)) >>> 0;
const tag = (b: Uint8Array, at: number) => String.fromCharCode(...b.subarray(at, at + 4));

/**
 * A raster image's width × height from its own header (PNG, GIF, JPEG, WebP), or undefined where
 * the header doesn't say plainly (then the tile skips it as uncertain).
 */
export function imagePixels(b: Uint8Array, mime: string): number | undefined {
  switch (mime) {
    case 'image/png':
      return b.length >= 24 && tag(b, 12) === 'IHDR' ? u32be(b, 16) * u32be(b, 20) : undefined;
    case 'image/gif':
      return gifPixels(b);
    case 'image/webp':
      return webpPixels(b);
    case 'image/jpeg':
      return jpegPixels(b);
    default:
      return undefined;
  }
}

/** GIF colour table bytes for a packed field (global or local), or 0 when there is none. */
const gifTable = (packed: number) => (packed & 0x80 ? 3 * 2 ** ((packed & 7) + 1) : 0);

/**
 * A GIF's logical screen, walked to its trailer: every image descriptor must lie inside the screen
 * (a frame past it decodes larger than the header says), and the walk must reach the trailer.
 */
function gifPixels(b: Uint8Array): number | undefined {
  if (b.length < 13) return undefined;
  const width = u16le(b, 6);
  const height = u16le(b, 8);
  let at = 13 + gifTable(b[10] ?? 0);
  const skipBlocks = () => {
    for (;;) {
      if (at >= b.length) return false;
      const len = b[at] ?? 0;
      at += 1 + len;
      if (len === 0) return true;
    }
  };
  let frames = 0;
  while (at < b.length) {
    const kind = b[at];
    if (kind === 0x3b) return frames > 0 ? width * height : undefined;
    if (kind === 0x21) {
      at += 2;
      if (!skipBlocks()) return undefined;
    } else if (kind === 0x2c) {
      if (at + 10 > b.length) return undefined;
      const right = u16le(b, at + 1) + u16le(b, at + 5);
      const bottom = u16le(b, at + 3) + u16le(b, at + 7);
      if (right > width || bottom > height) return undefined;
      at += 10 + gifTable(b[at + 9] ?? 0) + 1; // the descriptor, a local table, LZW code size
      if (!skipBlocks()) return undefined;
      frames++;
    } else {
      return undefined;
    }
  }
  return undefined;
}

/** A VP8 or VP8L bitstream's width and height at `p` (its chunk payload), or undefined. */
function vp8Size(b: Uint8Array, chunk: string, p: number): [number, number] | undefined {
  if (chunk === 'VP8 ' && p + 10 <= b.length) {
    return [u16le(b, p + 6) & 0x3fff, u16le(b, p + 8) & 0x3fff];
  }
  if (chunk === 'VP8L' && p + 5 <= b.length && b[p] === 0x2f) {
    const bits = (u16le(b, p + 1) | ((b[p + 3] ?? 0) << 16) | ((b[p + 4] ?? 0) << 24)) >>> 0;
    return [(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1];
  }
  return undefined;
}

/**
 * A WebP's size: a simple file's bitstream, or an extended file's canvas once every chunk is
 * walked: a still bitstream must match the canvas, and every animation frame (ANMF) lie inside it.
 */
function webpPixels(b: Uint8Array): number | undefined {
  if (b.length < 20 || tag(b, 0) !== 'RIFF' || tag(b, 8) !== 'WEBP') return undefined;
  const first = tag(b, 12);
  if (first !== 'VP8X') {
    const size = vp8Size(b, first, 20);
    return size ? size[0] * size[1] : undefined;
  }
  if (b.length < 30) return undefined;
  const width = u24le(b, 24) + 1;
  const height = u24le(b, 27) + 1;
  let at = 12;
  let images = 0;
  while (at + 8 <= b.length) {
    const chunk = tag(b, at);
    const size = u32le(b, at + 4);
    const p = at + 8;
    if (p + size > b.length) return undefined;
    if (chunk === 'VP8 ' || chunk === 'VP8L') {
      const dims = vp8Size(b, chunk, p);
      if (!dims || dims[0] !== width || dims[1] !== height) return undefined;
      images++;
    } else if (chunk === 'ANMF') {
      if (size < 16) return undefined;
      const x = u24le(b, p) * 2;
      const y = u24le(b, p + 3) * 2;
      const w = u24le(b, p + 6) + 1;
      const h = u24le(b, p + 9) + 1;
      if (x + w > width || y + h > height) return undefined;
      images++;
    }
    at = p + size + (size & 1);
  }
  return images > 0 ? width * height : undefined;
}

/** A start-of-frame marker (baseline, progressive, …; not DHT 0xC4, JPG 0xC8 or DAC 0xCC). */
const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

/**
 * A JPEG's frame size, its markers walked as a decoder does: fill bytes skipped, standalone
 * markers (TEM, RSTn) without a length, every segment's length at least 2 and inside the buffer.
 * Anything else unexpected (a scan, end or second start before the frame) says nothing.
 */
function jpegPixels(b: Uint8Array): number | undefined {
  if (b[0] !== 0xff || b[1] !== 0xd8) return undefined;
  let at = 2;
  while (at < b.length) {
    if (b[at] !== 0xff) return undefined;
    while (b[at] === 0xff) at++;
    if (at >= b.length) return undefined;
    const marker = b[at] ?? 0;
    at++;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (marker === 0x00 || marker === 0xd8 || marker === 0xd9 || marker === 0xda) return undefined;
    if (at + 2 > b.length) return undefined;
    const length = u16be(b, at);
    if (length < 2 || at + length > b.length) return undefined;
    if (isSof(marker)) return length >= 8 ? u16be(b, at + 3) * u16be(b, at + 5) : undefined;
    at += length;
  }
  return undefined;
}

/** What a decoder made of an image: its width and height, or undefined when it could not. */
export type DecodeSize = (
  bytes: Uint8Array,
  mime: string,
) => Promise<{ readonly width: number; readonly height: number } | undefined>;

/**
 * The browser's own decode, off the DOM (createImageBitmap), released at once. Run only after the
 * header passed the pixel budget, so its memory is bounded by it; a size unlike the header's
 * means the header lied (the icon stays). Costs one extra decode per drawn tile.
 */
export const browserDecodeSize: DecodeSize = async (bytes, mime) => {
  if (typeof createImageBitmap !== 'function') return undefined;
  const bitmap = await createImageBitmap(new Blob([bytes as BlobPart], { type: mime }));
  try {
    return { width: bitmap.width, height: bitmap.height };
  } finally {
    bitmap.close();
  }
};

/**
 * Reads one tile's picture: opens the exact revision asked for and checks it before any byte is
 * read, then shows it only by the Preview's image rule. Resolves to nothing (the icon stays) on
 * any miss, and when `signal` aborts.
 */
export async function readTile(
  reads: PreviewReads,
  efs: Efs,
  request: TileRequest,
  signal: AbortSignal,
  decode?: DecodeSize,
): Promise<TilePicture | undefined> {
  if (signal.aborted) return undefined;
  try {
    const open = await reads.openFile(
      efs,
      { kind: 'revision', recordId: request.revision as never, file: request.file as never },
      { signal },
    );
    if (signal.aborted || open.status !== 'PRESENT') return undefined;
    const f = open.file;
    if (!same(f.file, request.file) || !same(f.revision, request.revision)) return undefined;
    if (request.publisher !== undefined && !same(f.revisionPublisher, request.publisher)) {
      return undefined;
    }
    // The type's own cap before any byte: a declared SVG by the SVG ceiling, anything else by the
    // image one (an undeclared SVG is checked again on its bytes below).
    const cap = tileCap(request, declaresSvg(f.mediaType));
    if (f.size > BigInt(cap) || !tileMayFetch(f)) return undefined;
    if (request.size !== undefined && request.size !== f.size) return undefined;
    // Images only: a revision that declares audio or video is never fetched by a tile.
    const declared = f.mediaType?.split('/')[0]?.trim().toLowerCase();
    if (declared === 'audio' || declared === 'video') return undefined;
    let bytes = f.layout === 'inline' ? f.inline : undefined;
    if (!bytes) {
      const read = await reads.readBytes(efs, f, {
        signal,
        maxBytes: BigInt(cap),
        otherLocations: false,
      });
      if (signal.aborted || read.grade !== 'VERIFIED') return undefined;
      bytes = read.bytes;
    }
    if (!bytes || BigInt(bytes.length) !== f.size) return undefined;
    const content = classifyContent(bytes, f.mediaType);
    if (content.kind !== 'media' || content.media.kind !== 'image') return undefined;
    const { media } = content;
    const publisher = f.revisionPublisher;
    const svg = media.mime === SVG_MIME;
    if (bytes.length > tileCap(request, svg)) return undefined;
    if (svg) return { url: 'data', media, bytes, publisher };
    const pixels = imagePixels(bytes, media.mime);
    if (pixels === undefined || pixels === 0 || pixels > request.maxPixels) return undefined;
    if (decode) {
      // The decoder's word against the header's: any other size keeps the icon.
      const size = await decode(bytes, media.mime);
      if (signal.aborted || !size || size.width * size.height !== pixels) return undefined;
    }
    return { url: 'blob', media, bytes, publisher };
  } catch {
    return undefined;
  }
}

/** Runs async work at most `limit` at a time, in the order asked, and none while held. */
export interface Limiter {
  /**
   * Runs `work` once a slot is free and the limiter isn't held. If `signal` aborts while it waits,
   * `work` never starts and this resolves to undefined.
   */
  run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T | undefined>;
  /** The limit or the hold changed: start what may start now. */
  wake(): void;
  /** Started and not finished (for tests). */
  readonly active: number;
  /** Waiting for a slot (for tests). */
  readonly waiting: number;
}

/**
 * `limit` is read at each start (a setting may change it; anything under 1 counts as 1). While
 * `held()` is true nothing new starts: work already started runs on, the rest waits for `wake()`.
 */
export function createLimiter(
  limit: number | (() => number),
  held: () => boolean = () => false,
): Limiter {
  const max = () => {
    const n = Math.floor(typeof limit === 'number' ? limit : limit());
    return Number.isFinite(n) && n >= 1 ? n : 1;
  };
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    while (!held() && active < max() && queue.length > 0) queue.shift()?.();
  };
  return {
    get active() {
      return active;
    },
    get waiting() {
      return queue.length;
    },
    wake: next,
    run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T | undefined> {
      return new Promise<T | undefined>((resolve, reject) => {
        const start = () => {
          signal.removeEventListener('abort', drop);
          if (signal.aborted) {
            resolve(undefined);
            return;
          }
          active++;
          work()
            .then(resolve, reject)
            .finally(() => {
              active--;
              next();
            });
        };
        const drop = () => {
          const at = queue.indexOf(start);
          if (at >= 0) queue.splice(at, 1);
          resolve(undefined);
        };
        if (signal.aborted) {
          resolve(undefined);
          return;
        }
        signal.addEventListener('abort', drop, { once: true });
        queue.push(start);
        next();
      });
    },
  };
}

/** Tile reads shared by every tile of one listing (the Files View's icons and the Media View). */
export interface TileReads {
  /**
   * The picture for `request` under `efs` (one deployment and reader): a read already made or in
   * flight for the same revision is shared, never repeated. Resolves to undefined when `signal`
   * aborts; the read itself stops once no tile waits for it.
   */
  read(efs: Efs, request: TileRequest, signal: AbortSignal): Promise<TilePicture | undefined>;
  /**
   * A new visit (the listing moved to another folder): a picture that could not be had is tried
   * again when next asked for. Within one visit a miss is never retried, so a dead or slow gateway
   * costs one attempt per picture, not one per redraw or View switch.
   */
  newVisit(): void;
}

interface Shared {
  readonly controller: AbortController;
  result: Promise<TilePicture | undefined>;
  waiters: number;
  settled: boolean;
  /** Settled with no picture (the icon stays). */
  miss: boolean;
  /** The visit it was asked for in. */
  readonly visit: number;
}

/**
 * Shared, deduplicated tile reads, in this tab's memory only (nothing stored): per Efs instance
 * (a new reader or deployment starts empty), by revision: an image's own tile and a card showing
 * it share one read, the card's publisher checked on the shared result. A revision's bytes never
 * change, so a result is kept for the listing's life, a miss included: no automatic retry.
 */
export function createTileReads(
  load: () => Promise<PreviewReads>,
  limiter: Limiter,
  decode?: DecodeSize,
): TileReads {
  const byEfs = new WeakMap<Efs, Map<string, Shared>>();
  let visit = 0;
  return {
    newVisit() {
      visit++;
    },
    read(efs, request, signal) {
      if (signal.aborted) return Promise.resolve(undefined);
      let map = byEfs.get(efs);
      if (!map) {
        map = new Map();
        byEfs.set(efs, map);
      }
      const reads = map;
      // The read itself: the revision and its file only (a card's publisher is checked below).
      const own: TileRequest = {
        revision: request.revision,
        file: request.file,
        maxBytes: request.maxBytes,
        maxSvgBytes: request.maxSvgBytes,
        maxPixels: request.maxPixels,
        ...(request.size !== undefined ? { size: request.size } : {}),
      };
      const key = tileKey(own);
      const wanted = (v: TilePicture | undefined) =>
        v && (request.publisher === undefined || same(v.publisher, request.publisher))
          ? v
          : undefined;
      let shared = reads.get(key);
      // A miss from an earlier visit is tried again; within this visit it stands.
      if (shared?.settled && shared.miss && shared.visit !== visit) shared = undefined;
      if (!shared) {
        const controller = new AbortController();
        const entry: Shared = {
          controller,
          waiters: 0,
          settled: false,
          miss: false,
          visit,
          result: Promise.resolve(undefined),
        };
        entry.result = limiter
          .run(controller.signal, async () =>
            readTile(await load(), efs, own, controller.signal, decode),
          )
          .catch(() => undefined)
          .then((v) => {
            entry.settled = true;
            const out = controller.signal.aborted ? undefined : v;
            entry.miss = out === undefined;
            return out;
          });
        shared = entry;
        reads.set(key, entry);
      }
      const s = shared;
      if (s.settled) return s.result.then(wanted);
      s.waiters++;
      return new Promise((resolve) => {
        const leave = () => {
          s.waiters--;
          if (!s.settled && s.waiters === 0) {
            s.controller.abort();
            if (reads.get(key) === s) reads.delete(key);
          }
          resolve(undefined);
        };
        signal.addEventListener('abort', leave, { once: true });
        void s.result.then((v) => {
          if (signal.aborted) return;
          signal.removeEventListener('abort', leave);
          s.waiters--;
          resolve(wanted(v));
        });
      });
    },
  };
}
