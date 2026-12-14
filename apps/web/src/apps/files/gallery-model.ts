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
 * Tile pictures read at once, across the whole pane. Each read is an openFile (and, past one
 * record, the content's records) on the person's own RPC; a folder of a few hundred images
 * scrolled quickly would otherwise start them all together and crowd out the reads the rest of
 * the page is waiting for. Raising it only changes how fast tiles fill in, never which ones do.
 */
export const GALLERY_READS_AT_ONCE = 2;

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
      return b.length >= 10 ? u16le(b, 6) * u16le(b, 8) : undefined;
    case 'image/webp': {
      const chunk = tag(b, 12);
      if (chunk === 'VP8X' && b.length >= 30) return (u24le(b, 24) + 1) * (u24le(b, 27) + 1);
      if (chunk === 'VP8L' && b.length >= 25) {
        const bits = (u16le(b, 21) | ((b[23] ?? 0) << 16) | ((b[24] ?? 0) << 24)) >>> 0;
        return ((bits & 0x3fff) + 1) * (((bits >>> 14) & 0x3fff) + 1);
      }
      if (chunk === 'VP8 ' && b.length >= 30) {
        return (u16le(b, 26) & 0x3fff) * (u16le(b, 28) & 0x3fff);
      }
      return undefined;
    }
    case 'image/jpeg': {
      let at = 2;
      while (at + 9 < b.length) {
        if (b[at] !== 0xff) return undefined;
        const marker = b[at + 1] ?? 0;
        // A start of frame (baseline, progressive, …; not DHT, JPG or DAC): height, then width.
        if (
          marker >= 0xc0 &&
          marker <= 0xcf &&
          marker !== 0xc4 &&
          marker !== 0xc8 &&
          marker !== 0xcc
        ) {
          return u16be(b, at + 5) * u16be(b, at + 7);
        }
        at += 2 + u16be(b, at + 2);
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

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
    return { url: 'blob', media, bytes, publisher };
  } catch {
    return undefined;
  }
}

/** Runs async work at most `limit` at a time, in the order asked. */
export interface Limiter {
  /**
   * Runs `work` once a slot is free. If `signal` aborts while it waits, `work` never starts and
   * this resolves to undefined.
   */
  run<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T | undefined>;
  /** Started and not finished (for tests). */
  readonly active: number;
  /** Waiting for a slot (for tests). */
  readonly waiting: number;
}

export function createLimiter(limit: number): Limiter {
  if (!Number.isInteger(limit) || limit < 1) throw new Error('createLimiter: limit must be ≥ 1');
  let active = 0;
  const queue: (() => void)[] = [];
  const next = () => {
    while (active < limit && queue.length > 0) queue.shift()?.();
  };
  return {
    get active() {
      return active;
    },
    get waiting() {
      return queue.length;
    },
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
}

interface Shared {
  readonly controller: AbortController;
  result: Promise<TilePicture | undefined>;
  waiters: number;
  settled: boolean;
}

/**
 * Shared, deduplicated tile reads, in this tab's memory only (nothing stored): per Efs instance
 * (a new reader or deployment starts empty), by revision: an image's own tile and a card showing
 * it share one read, the card's publisher checked on the shared result. A revision's bytes never
 * change, so a result is kept for the listing's life, a miss included: no automatic retry.
 */
export function createTileReads(load: () => Promise<PreviewReads>, limiter: Limiter): TileReads {
  const byEfs = new WeakMap<Efs, Map<string, Shared>>();
  return {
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
      if (!shared) {
        const controller = new AbortController();
        const entry: Shared = {
          controller,
          waiters: 0,
          settled: false,
          result: Promise.resolve(undefined),
        };
        entry.result = limiter
          .run(controller.signal, async () => readTile(await load(), efs, own, controller.signal))
          .catch(() => undefined)
          .then((v) => {
            entry.settled = true;
            return controller.signal.aborted ? undefined : v;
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
