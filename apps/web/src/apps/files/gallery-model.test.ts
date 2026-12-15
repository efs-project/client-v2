import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { type Efs, fromJson } from '@efs/sdk';
import type { ByteRangeResult, FolderRow, OpenResult } from '@efs/sdk/files';
import { describe, expect, it, vi } from 'vitest';
import { typeOf } from './data-types.ts';
import {
  cardPicture,
  createLimiter,
  createTileReads,
  galleryTile,
  imagePixels,
  readTile,
  rowPicture,
  TILE_DEFAULT_MAX_BYTES,
  TILE_DEFAULT_MAX_PIXELS,
  TILE_DEFAULT_READS_AT_ONCE,
  TILE_SVG_DEFAULT_MAX_BYTES,
  type TilePolicy,
  type TileRequest,
  tileCap,
  tileRequest,
} from './gallery-model.ts';
import { MEDIA_MAX_BYTES, SVG_MAX_BYTES } from './media.ts';
import { NO_FLAGS, OFF, type PageFlags, rowRef, SHOW_NONE, sortOut } from './out-of-the-way.ts';
import type { PreviewReads } from './preview-model.ts';

// The SDK's recorded results: exactly what it returned against a live fixture chain.
const FIXTURES = `${dirname(createRequire(import.meta.url).resolve('@efs/sdk/package.json'))}/fixtures/`;
function fixture<T>(name: string): T {
  const { result } = JSON.parse(readFileSync(`${FIXTURES}${name}.json`, 'utf8')) as {
    result: unknown;
  };
  return fromJson<T>(JSON.stringify(result));
}

const efs = {} as Efs;
const ALICE = `0x${'aa'.repeat(20)}`;
const BOB = `0x${'bb'.repeat(20)}`;
const subject = `0x${'11'.repeat(32)}`;
const record = `0x${'33'.repeat(32)}`;
const file = { kind: 'file', subject } as const;
const utf8 = (s: string) => new TextEncoder().encode(s);
/** A 2 × 3 PNG header (IHDR), enough for the signature and the pixel count. */
const png = (w: number, h: number) => {
  const b = new Uint8Array(33);
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 0);
  b.set(utf8('IHDR'), 12);
  new DataView(b.buffer).setUint32(16, w);
  new DataView(b.buffer).setUint32(20, h);
  return b;
};
const PNG = png(2, 3);
/** A GIF89a with a `w`×`h` screen and one image descriptor per frame [left, top, width, height]. */
const gif = (w: number, h: number, frames: readonly (readonly number[])[]) => {
  const out = [...utf8('GIF89a'), w & 255, w >> 8, h & 255, h >> 8, 0, 0, 0];
  for (const f of frames) {
    out.push(0x2c);
    for (const v of f) out.push(v & 255, (v >> 8) & 255);
    out.push(0, 2, 0); // no local table; LZW code size; no data blocks
  }
  out.push(0x3b);
  return new Uint8Array(out);
};
/** A JPEG: SOI, then `before`, then a 9×7 baseline SOF0 segment. */
const jpeg = (before: readonly number[]) =>
  new Uint8Array([0xff, 0xd8, ...before, 0xff, 0xc0, 0, 11, 8, 0, 7, 0, 9, 3, 0, 0, 0, 0, 0]);
/** An extended WebP: a `w`×`h` VP8X canvas with one ANMF chunk per frame [x, y, width, height]. */
const webp = (w: number, h: number, frames: readonly (readonly number[])[]) => {
  const u24 = (v: number) => [v & 255, (v >> 8) & 255, (v >> 16) & 255];
  const out = [...utf8('RIFF'), 0, 0, 0, 0, ...utf8('WEBP')];
  out.push(...utf8('VP8X'), 10, 0, 0, 0, 0x02, 0, 0, 0, ...u24(w - 1), ...u24(h - 1));
  for (const [x = 0, y = 0, fw = 1, fh = 1] of frames) {
    out.push(...utf8('ANMF'), 16, 0, 0, 0, ...u24(x / 2), ...u24(y / 2), ...u24(fw - 1));
    out.push(...u24(fh - 1), 0, 0, 0, 0);
  }
  return new Uint8Array(out);
};
const SVG = utf8('<svg xmlns="http://www.w3.org/2000/svg"></svg>');
const MAX = TILE_DEFAULT_MAX_BYTES;
const LIMITS = {
  maxBytes: MAX,
  maxSvgBytes: TILE_SVG_DEFAULT_MAX_BYTES,
  maxPixels: TILE_DEFAULT_MAX_PIXELS,
};
const never: TilePolicy = { on: true, ...LIMITS, gated: () => false };
const ask: TileRequest = { revision: record, file: subject, ...LIMITS };

/** An open of `ask`'s revision (the recorded open's shape), with its file fields as given. */
function opened(f: Record<string, unknown> = {}): OpenResult {
  const open = fixture<OpenResult>('open-inline');
  if (open.status !== 'PRESENT') throw new Error('fixture');
  const base = {
    ...open.file,
    file: subject,
    revision: record,
    revisionPublisher: ALICE,
    layout: 'chunk',
    size: BigInt(PNG.length),
  } as Record<string, unknown>;
  delete base.mediaType;
  delete base.inline;
  return { ...open, file: { ...base, ...f } } as unknown as OpenResult;
}

/** The recorded VERIFIED read, carrying `bytes`. */
function verified(bytes: Uint8Array): ByteRangeResult {
  return { ...fixture<ByteRangeResult>('bytes-inline-verified'), bytes } as ByteRangeResult;
}

function reads(open: OpenResult, bytes?: ByteRangeResult | Error) {
  return {
    openFile: vi.fn(async () => open),
    readBytes: vi.fn(async () => {
      if (!bytes) throw new Error('readBytes must not be called');
      if (bytes instanceof Error) throw bytes;
      return bytes;
    }),
  } satisfies PreviewReads;
}

const row = (name: string, more: Record<string, unknown> = {}) =>
  ({
    kind: 'file',
    name,
    author: ALICE,
    target: file,
    head: { record, revision: 1n },
    ...more,
  }) as unknown as FolderRow;
const folder = (name: string) =>
  ({
    kind: 'folder',
    name,
    author: ALICE,
    target: { kind: 'folder', directory: `0x${'22'.repeat(32)}` },
  }) as unknown as FolderRow;
const signal = () => new AbortController().signal;

describe('galleryTile: which entries get a picture', () => {
  it('an image file (by its name) is its own picture; its file is the row target', () => {
    for (const name of ['a.png', 'b.JPG', 'c.jpeg', 'd.gif', 'e.webp', 'f.avif', 'starfield.svg']) {
      const r = row(name);
      expect(galleryTile({ row: r, type: typeOf(r) })).toEqual({ kind: 'image', file, name });
    }
  });

  it('any other entry is its type icon: text, audio, a folder', () => {
    for (const r of [row('notes.txt'), row('song.mp3'), row('README.md'), folder('pics')]) {
      const tile = galleryTile({ row: r, type: typeOf(r) });
      expect(tile).toEqual({ kind: 'icon', icon: typeOf(r).icon });
    }
  });
});

describe("tileRequest: a tile reads the listed entry's own version, if the policy allows", () => {
  const of = (r: FolderRow, policy = never) =>
    tileRequest(galleryTile({ row: r, type: typeOf(r) }), r, policy);

  it("the row's selected HEAD revision, of the row's own file, with its listed size", () => {
    expect(of(row('a.png', { size: 300n }))).toEqual({
      revision: record,
      file: subject,
      size: 300n,
      ...LIMITS,
    });
  });

  it('listing pictures off: no request (icons, nothing fetched); a raised setting lets a larger one in', () => {
    expect(of(row('a.png'), { ...never, on: false })).toBeUndefined();
    const big = row('a.png', { size: BigInt(MAX + 1) });
    expect(of(big)).toBeUndefined();
    expect(of(big, { ...never, maxBytes: MAX * 2 })?.maxBytes).toBe(MAX * 2);
  });

  it('a new revision of the same file is a new request (no stale tile)', () => {
    const next = `0x${'34'.repeat(32)}`;
    const a = of(row('a.png'));
    const b = of(row('a.png', { head: { record: next, revision: 2n } }));
    expect(b?.revision).toBe(next);
    expect(b?.revision).not.toBe(a?.revision);
  });

  it('nothing (the icon) without a HEAD, for an icon, behind the media gate, or listed over the ceiling', () => {
    expect(of(row('a.png', { head: undefined }))).toBeUndefined();
    expect(of(row('notes.txt'))).toBeUndefined();
    expect(of(row('a.png'), { ...never, gated: (k) => k === subject })).toBeUndefined();
    expect(of(row('a.png'), { ...never, gated: (k) => k === record })).toBeUndefined();
    expect(of(row('a.png', { size: BigInt(TILE_DEFAULT_MAX_BYTES + 1) }))).toBeUndefined();
    const other = {
      kind: 'image',
      file: { kind: 'file', subject: `0x${'44'.repeat(32)}` },
      name: 'a.png',
    } as const;
    expect(tileRequest(other, row('a.png'), never)).toBeUndefined();
  });

  it("nothing from outside the reader's view: a row or a HEAD from the everyone tier keeps its icon", () => {
    expect(of(row('a.png', { fromEveryone: true }))).toBeUndefined();
    expect(
      of(row('a.png', { head: { record, revision: 1n, fromEveryone: true } })),
    ).toBeUndefined();
    expect(of(row('a.png'))).toBeDefined();
  });
});

describe('readTile: the exact revision, checked before bytes, ledger only, by the Preview rule', () => {
  it('a verified PNG from a blob: URL; the revision asked for, no Lens, no other locations', async () => {
    const r = reads(opened(), verified(PNG));
    expect(await readTile(r, efs, ask, signal())).toEqual({
      url: 'blob',
      media: { kind: 'image', mime: 'image/png' },
      bytes: PNG,
      publisher: ALICE,
    });
    expect(r.openFile).toHaveBeenCalledWith(
      efs,
      { kind: 'revision', recordId: record, file: subject },
      expect.not.objectContaining({ lens: expect.anything() }),
    );
    expect(r.readBytes).toHaveBeenCalledWith(
      efs,
      expect.anything(),
      expect.objectContaining({
        maxBytes: BigInt(TILE_DEFAULT_MAX_BYTES),
        otherLocations: false,
      }),
    );
    expect((r.readBytes.mock.calls[0] as unknown[] | undefined)?.[2]).not.toHaveProperty(
      'allowOrigins',
    );
  });

  it('inline content is shown from the open itself (no byte read)', async () => {
    const r = reads(opened({ layout: 'inline', inline: PNG }));
    expect((await readTile(r, efs, ask, signal()))?.url).toBe('blob');
    expect(r.readBytes).not.toHaveBeenCalled();
  });

  it('SVG only ever from a data: URL', async () => {
    const r = reads(opened({ size: BigInt(SVG.length) }), verified(SVG));
    const source = await readTile(r, efs, ask, signal());
    expect(source?.url).toBe('data');
    expect(source?.media.mime).toBe('image/svg+xml');
  });

  it('another file, another revision or (for a card) another publisher: nothing, no bytes read', async () => {
    for (const f of [{ file: `0x${'99'.repeat(32)}` }, { revision: `0x${'98'.repeat(32)}` }]) {
      const r = reads(opened(f), verified(PNG));
      expect(await readTile(r, efs, ask, signal())).toBeUndefined();
      expect(r.readBytes).not.toHaveBeenCalled();
    }
    const r = reads(opened({ revisionPublisher: BOB }), verified(PNG));
    expect(await readTile(r, efs, { ...ask, publisher: ALICE }, signal())).toBeUndefined();
    expect(r.readBytes).not.toHaveBeenCalled();
  });

  it("ipfs, ar and bzz content loads through the reader's own gateways (the SDK's policy)", async () => {
    for (const scheme of ['ipfs', 'ar', 'bzz']) {
      const locations = [{ scheme, uri: `${scheme}://x` }];
      const r = reads(opened({ layout: 'external', locations }), verified(PNG));
      expect((await readTile(r, efs, ask, signal()))?.url).toBe('blob');
      const opts = r.readBytes.mock.calls[0] as unknown[] | undefined;
      expect(opts?.[2]).toMatchObject({ otherLocations: false, maxBytes: BigInt(MAX) });
      expect(opts?.[2]).not.toHaveProperty('allowOrigins');
    }
  });

  it("a disallowed source (a publisher's own http(s) location, or none named) makes no fetch at all", async () => {
    for (const locations of [
      [{ scheme: 'https', uri: 'https://example.com/a.png' }],
      [{ scheme: 'http', uri: 'http://example.com/a.png' }],
      [
        { scheme: 'ipfs', uri: 'ipfs://x' },
        { scheme: 'https', uri: 'https://example.com/a.png' },
      ],
      [],
    ]) {
      for (const layout of ['external', 'remote']) {
        const r = reads(opened({ layout, locations }), verified(PNG));
        expect(await readTile(r, efs, ask, signal())).toBeUndefined();
        expect(r.readBytes).not.toHaveBeenCalled();
      }
    }
  });

  it('an image over the ceiling keeps its icon and reads no bytes; a size unlike the listed one too', async () => {
    const big = reads(opened({ size: BigInt(TILE_DEFAULT_MAX_BYTES + 1) }), verified(PNG));
    expect(await readTile(big, efs, ask, signal())).toBeUndefined();
    expect(big.readBytes).not.toHaveBeenCalled();
    const other = reads(opened(), verified(PNG));
    expect(await readTile(other, efs, { ...ask, size: 999n }, signal())).toBeUndefined();
    expect(other.readBytes).not.toHaveBeenCalled();
  });

  it('nothing for text, a disagreeing declared type, a failed or unverified read, not present', async () => {
    const text = utf8('hello world!');
    expect(
      await readTile(
        reads(opened({ size: BigInt(text.length) }), verified(text)),
        efs,
        ask,
        signal(),
      ),
    ).toBeUndefined();
    expect(
      await readTile(reads(opened({ mediaType: 'text/plain' }), verified(PNG)), efs, ask, signal()),
    ).toBeUndefined();
    expect(await readTile(reads(opened(), new Error('down')), efs, ask, signal())).toBeUndefined();
    const unverified = { ...verified(PNG), grade: 'UNKNOWN' } as unknown as ByteRangeResult;
    expect(await readTile(reads(opened(), unverified), efs, ask, signal())).toBeUndefined();
    expect(await readTile(reads(fixture('open-absent')), efs, ask, signal())).toBeUndefined();
    expect(await readTile(reads(fixture('open-unknown')), efs, ask, signal())).toBeUndefined();
  });

  it('decoded work is bounded: too many pixels, or a size the header does not say, keeps the icon', async () => {
    const huge = png(8192, 8192);
    expect(imagePixels(huge, 'image/png')).toBeGreaterThan(TILE_DEFAULT_MAX_PIXELS);
    const r = reads(opened({ size: BigInt(huge.length) }), verified(huge));
    expect(await readTile(r, efs, ask, signal())).toBeUndefined();
    // The budget is the reader's: raised, the same picture is drawn.
    const raised = reads(opened({ size: BigInt(huge.length) }), verified(huge));
    expect((await readTile(raised, efs, { ...ask, maxPixels: 100_000_000 }, signal()))?.url).toBe(
      'blob',
    );
    expect(imagePixels(PNG, 'image/png')).toBe(6);
    expect(imagePixels(gif(4, 5, [[0, 0, 4, 5]]), 'image/gif')).toBe(20);
    expect(imagePixels(new Uint8Array(40), 'image/avif')).toBeUndefined();
    expect(imagePixels(jpeg([]), 'image/jpeg')).toBe(63);
  });

  it('GIF: a frame larger than its screen, or no trailer, keeps the icon', () => {
    expect(
      imagePixels(
        gif(4, 5, [
          [0, 0, 4, 5],
          [2, 0, 4, 5],
        ]),
        'image/gif',
      ),
    ).toBeUndefined();
    expect(imagePixels(gif(4, 5, [[0, 0, 4000, 5000]]), 'image/gif')).toBeUndefined();
    expect(imagePixels(gif(4, 5, [[0, 0, 4, 5]]).subarray(0, 20), 'image/gif')).toBeUndefined();
    expect(imagePixels(gif(4, 5, []), 'image/gif')).toBeUndefined();
  });

  it('JPEG: fill bytes before SOF are skipped as a decoder does; a bogus short segment or a scan first keeps the icon', () => {
    expect(imagePixels(jpeg([0xff, 0xff, 0xff]), 'image/jpeg')).toBe(63);
    // RST0 (standalone, no length) before the frame.
    expect(imagePixels(jpeg([0xff, 0xd0]), 'image/jpeg')).toBe(63);
    expect(imagePixels(jpeg([0xff, 0xe0, 0x00, 0x01]), 'image/jpeg')).toBeUndefined();
    expect(imagePixels(jpeg([0xff, 0xe0, 0x7f, 0xff]), 'image/jpeg')).toBeUndefined();
    expect(imagePixels(jpeg([0xff, 0xda, 0x00, 0x02]), 'image/jpeg')).toBeUndefined();
  });

  it('WebP: an animation frame past the canvas, or a still bitstream unlike it, keeps the icon', () => {
    expect(imagePixels(webp(10, 10, [[0, 0, 10, 10]]), 'image/webp')).toBe(100);
    expect(imagePixels(webp(10, 10, [[4, 0, 10, 10]]), 'image/webp')).toBeUndefined();
    expect(imagePixels(webp(10, 10, [[0, 0, 4000, 4000]]), 'image/webp')).toBeUndefined();
    expect(imagePixels(webp(10, 10, []), 'image/webp')).toBeUndefined();
  });

  it("a header that lies about its size keeps the icon: the decoder's size must match it", async () => {
    const lie = async () => ({ width: 4096, height: 4096 });
    const r = reads(opened(), verified(PNG));
    expect(await readTile(r, efs, ask, signal(), lie)).toBeUndefined();
    const truth = async () => ({ width: 2, height: 3 });
    const ok = reads(opened(), verified(PNG));
    expect((await readTile(ok, efs, ask, signal(), truth))?.url).toBe('blob');
    const fails = async () => undefined;
    expect(
      await readTile(reads(opened(), verified(PNG)), efs, ask, signal(), fails),
    ).toBeUndefined();
  });

  it('an SVG over the SVG tile ceiling keeps its icon and reads no bytes; raised, never past the Preview', async () => {
    const big = TILE_SVG_DEFAULT_MAX_BYTES + 1;
    const declared = reads(
      opened({ mediaType: 'image/svg+xml', size: BigInt(big) }),
      verified(SVG),
    );
    expect(await readTile(declared, efs, ask, signal())).toBeUndefined();
    expect(declared.readBytes).not.toHaveBeenCalled();
    // An undeclared SVG is read by the image ceiling, then refused on its own bytes.
    const markup = utf8(`<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(big)}</svg>`);
    const undeclared = reads(opened({ size: BigInt(markup.length) }), verified(markup));
    expect(await readTile(undeclared, efs, ask, signal())).toBeUndefined();
    // A listed .svg row over its ceiling isn't even asked for.
    expect(
      tileRequest(
        galleryTile({ row: row('a.svg'), type: typeOf(row('a.svg')) }),
        row('a.svg', { size: BigInt(big) }),
        never,
      ),
    ).toBeUndefined();
    // Raised past the Preview's SVG_MAX_BYTES: still capped there.
    const past = reads(
      opened({ mediaType: 'image/svg+xml', size: BigInt(SVG_MAX_BYTES + 1) }),
      verified(SVG),
    );
    expect(
      await readTile(past, efs, { ...ask, maxSvgBytes: SVG_MAX_BYTES * 4 }, signal()),
    ).toBeUndefined();
    expect(past.readBytes).not.toHaveBeenCalled();
  });

  it('an image over the Preview cap (MEDIA_MAX_BYTES.image) keeps its icon even with the setting raised', async () => {
    const over = BigInt(MEDIA_MAX_BYTES.image + 1);
    const raised = { ...ask, maxBytes: MEDIA_MAX_BYTES.image * 4 };
    const r = reads(opened({ mediaType: 'image/png', size: over }), verified(PNG));
    expect(await readTile(r, efs, raised, signal())).toBeUndefined();
    expect(r.readBytes).not.toHaveBeenCalled();
    expect(tileCap(raised, false)).toBe(MEDIA_MAX_BYTES.image);
    expect(tileCap(raised, true)).toBe(TILE_SVG_DEFAULT_MAX_BYTES);
    // Within it, the read asks for no more than the cap.
    const ok = reads(opened(), verified(PNG));
    await readTile(ok, efs, raised, signal());
    const opts = ok.readBytes.mock.calls[0] as unknown[] | undefined;
    expect(opts?.[2]).toMatchObject({ maxBytes: BigInt(MEDIA_MAX_BYTES.image) });
  });

  it('images only: a revision declaring audio or video is never fetched, whatever its size', async () => {
    for (const mediaType of ['audio/mpeg', 'video/mp4']) {
      const r = reads(opened({ mediaType }), verified(PNG));
      expect(await readTile(r, efs, ask, signal())).toBeUndefined();
      expect(r.readBytes).not.toHaveBeenCalled();
    }
  });

  it('nothing once the tile went away', async () => {
    const run = new AbortController();
    run.abort();
    expect(await readTile(reads(opened(), verified(PNG)), efs, ask, run.signal)).toBeUndefined();
  });
});

describe('cardPicture: the demo convention (x.md shows x.<image>), same author only', () => {
  const card = row('botkiller.md', { target: { kind: 'file', subject: `0x${'55'.repeat(32)}` } });
  const art = row('botkiller.svg', { size: 300n });

  it('a row the hidden or system filter leaves out asks for no tile of its own; its card still shows it', () => {
    // The listing's order: the filter first (out-of-the-way.ts sortOut), then tiles for what is
    // drawn; a card's context is the whole read (its picture may be a system item behind it).
    const hiddenArt: PageFlags = {
      read: 'complete',
      flagsOf: (ref) =>
        ref.id === subject
          ? { hidden: { state: 'on', by: ALICE as never }, system: OFF }
          : NO_FLAGS,
    };
    const drawn = (show: { hidden: boolean; system: boolean }) => {
      const shown = sortOut([card, art], rowRef, show, hiddenArt).shown.map((p) => p.row);
      return shown.map((r) => ({
        name: r.name,
        picture: rowPicture(
          r,
          { rows: [card, art], cards: true, thumbnail: galleryTile({ row: r, type: typeOf(r) }) },
          never,
        ),
      }));
    };
    const hidden = drawn(SHOW_NONE);
    expect(hidden.map((d) => d.name)).toEqual(['botkiller.md']);
    expect(hidden[0]?.picture?.image).toBe(art);
    // Revealed (the Show menu): drawn, dimmed by its row, and its picture asked for again.
    const shown = drawn({ hidden: true, system: false });
    expect(shown.map((d) => d.name)).toEqual(['botkiller.md', 'botkiller.svg']);
    expect(shown.every((d) => d.picture !== undefined)).toBe(true);
  });

  it('the exact stem, one image, same named author: the image revision, published by that author', () => {
    expect(cardPicture(card, [card, art, row('README.md')], never)).toEqual({
      revision: record,
      file: subject,
      size: 300n,
      ...LIMITS,
      publisher: ALICE,
    });
    // The seam (rowPicture): where cards apply, the card shows its image; elsewhere its icon.
    const ctx = (cards: boolean, r: FolderRow) => ({
      rows: [card, art],
      cards,
      thumbnail: galleryTile({ row: r, type: typeOf(r) }),
    });
    expect(rowPicture(card, ctx(true, card), never)?.image).toBe(art);
    expect(rowPicture(card, ctx(false, card), never)).toBeUndefined();
    expect(rowPicture(art, ctx(true, art), never)).toEqual({
      request: { revision: record, file: subject, size: 300n, ...LIMITS },
    });
  });

  it('a sibling by a different author, or from everyone, shows the icon', () => {
    expect(cardPicture(card, [card, row('botkiller.svg', { author: BOB })], never)).toBeUndefined();
    expect(
      cardPicture(card, [card, row('botkiller.svg', { fromEveryone: true })], never),
    ).toBeUndefined();
    const everyoneHead = row('botkiller.svg', {
      head: { record, revision: 1n, fromEveryone: true },
    });
    expect(cardPicture(card, [card, everyoneHead], never)).toBeUndefined();
    const otherHead = row('botkiller.svg', { head: { record, revision: 1n, author: BOB } });
    expect(cardPicture(card, [card, otherHead], never)).toBeUndefined();
    expect(
      cardPicture({ ...card, fromEveryone: true } as FolderRow, [card, art], never),
    ).toBeUndefined();
  });

  it('ambiguous (two images), an extension hunt, another stem, gated or oversized: none', () => {
    expect(cardPicture(card, [card, art, row('botkiller.png')], never)).toBeUndefined();
    expect(cardPicture(card, [card, row('botkiller.old.svg')], never)).toBeUndefined();
    expect(cardPicture(card, [card, row('botkillers.svg')], never)).toBeUndefined();
    expect(cardPicture(card, [card, row('botkiller.txt')], never)).toBeUndefined();
    expect(cardPicture(card, [card, art], { ...never, gated: () => true })).toBeUndefined();
    expect(cardPicture(card, [card, art], { ...never, on: false })).toBeUndefined();
    const big = row('botkiller.svg', { size: BigInt(TILE_DEFAULT_MAX_BYTES + 1) });
    expect(cardPicture(card, [card, big], never)).toBeUndefined();
    expect(cardPicture(row('notes.txt'), [art], never)).toBeUndefined();
  });
});

describe('createTileReads: one read per revision, shared; stops when no tile waits', () => {
  it('two tiles of the same revision share one read; a new revision reads again', async () => {
    const r = reads(opened(), verified(PNG));
    const tiles = createTileReads(async () => r, createLimiter(4));
    const [a, b] = await Promise.all([
      tiles.read(efs, ask, signal()),
      tiles.read(efs, ask, signal()),
    ]);
    expect(a?.bytes).toBe(PNG);
    expect(b).toBe(a);
    expect(await tiles.read(efs, ask, signal())).toBe(a);
    expect(r.openFile).toHaveBeenCalledTimes(1);
    await tiles.read(efs, { ...ask, revision: `0x${'34'.repeat(32)}` }, signal());
    expect(r.openFile).toHaveBeenCalledTimes(2);
    // Another reader or deployment (a new Efs) starts empty.
    await tiles.read({} as Efs, ask, signal());
    expect(r.openFile).toHaveBeenCalledTimes(3);
  });

  it('a miss is one attempt per visit: never retried in the visit, tried again in the next; a picture is kept', async () => {
    const failed = { ...verified(PNG), grade: 'FAILED' } as unknown as ByteRangeResult;
    const r = reads(opened(), failed);
    const tiles = createTileReads(async () => r, createLimiter(2));
    expect(await tiles.read(efs, ask, signal())).toBeUndefined();
    expect(await tiles.read(efs, ask, signal())).toBeUndefined();
    expect(r.readBytes).toHaveBeenCalledTimes(1);
    tiles.newVisit();
    expect(await tiles.read(efs, ask, signal())).toBeUndefined();
    expect(r.readBytes).toHaveBeenCalledTimes(2);
    const ok = reads(opened(), verified(PNG));
    const kept = createTileReads(async () => ok, createLimiter(2));
    const first = await kept.read(efs, ask, signal());
    kept.newVisit();
    expect(await kept.read(efs, ask, signal())).toBe(first);
    expect(ok.readBytes).toHaveBeenCalledTimes(1);
  });

  it("an image's own tile and a card showing it share one read; the card's publisher is checked", async () => {
    const r = reads(opened(), verified(PNG));
    const tiles = createTileReads(async () => r, createLimiter(4));
    const [own, card, wrong] = await Promise.all([
      tiles.read(efs, ask, signal()),
      tiles.read(efs, { ...ask, publisher: ALICE }, signal()),
      tiles.read(efs, { ...ask, publisher: BOB }, signal()),
    ]);
    expect(own?.bytes).toBe(PNG);
    expect(card).toBe(own);
    expect(wrong).toBeUndefined();
    expect(await tiles.read(efs, { ...ask, publisher: BOB }, signal())).toBeUndefined();
    expect(r.openFile).toHaveBeenCalledTimes(1);
  });

  it('a tile gone before its turn: nothing read, and the next tile reads afresh', async () => {
    const r = reads(opened(), verified(PNG));
    let release: () => void = () => {};
    const gate = new Promise<void>((done) => {
      release = done;
    });
    const tiles = createTileReads(async () => {
      await gate;
      return r;
    }, createLimiter(1));
    const gone = new AbortController();
    const first = tiles.read(efs, ask, gone.signal);
    gone.abort();
    expect(await first).toBeUndefined();
    release();
    expect((await tiles.read(efs, ask, signal()))?.bytes).toBe(PNG);
    expect(r.openFile).toHaveBeenCalledTimes(1);
  });
});

describe('createLimiter: at most the setting (TILE_DEFAULT_READS_AT_ONCE) reads at a time', () => {
  it('runs in order, never more than the limit, and an aborted wait never starts', async () => {
    expect(TILE_DEFAULT_READS_AT_ONCE).toBe(2);
    const limiter = createLimiter(2);
    const releases: (() => void)[] = [];
    const started: number[] = [];
    const job = (n: number) => () =>
      new Promise<number>((resolve) => {
        started.push(n);
        releases.push(() => resolve(n));
      });
    const signal = new AbortController().signal;
    const dropped = new AbortController();
    const a = limiter.run(signal, job(1));
    const b = limiter.run(signal, job(2));
    const c = limiter.run(dropped.signal, job(3));
    const d = limiter.run(signal, job(4));
    expect(started).toEqual([1, 2]);
    expect(limiter.active).toBe(2);
    expect(limiter.waiting).toBe(2);
    dropped.abort();
    expect(await c).toBeUndefined();
    releases.shift()?.();
    expect(await a).toBe(1);
    await Promise.resolve();
    expect(started).toEqual([1, 2, 4]);
    releases.shift()?.();
    releases.shift()?.();
    expect([await b, await d]).toEqual([2, 4]);
    expect(limiter.active).toBe(0);
  });

  it('the limit is read at each start (a setting change takes effect on wake); under 1 counts as 1', async () => {
    let limit = 1;
    const limiter = createLimiter(() => limit);
    const releases: (() => void)[] = [];
    const job = () => new Promise<void>((resolve) => releases.push(resolve));
    const s = new AbortController().signal;
    void limiter.run(s, job);
    void limiter.run(s, job);
    void limiter.run(s, job);
    expect(limiter.active).toBe(1);
    limit = 3;
    limiter.wake();
    expect(limiter.active).toBe(3);
    const zero = createLimiter(0);
    void zero.run(s, job);
    void zero.run(s, job);
    expect(zero.active).toBe(1);
  });

  it('held (a vote being planned, reviewed or sent): nothing new starts; started work runs on; wake resumes', async () => {
    let held = false;
    const limiter = createLimiter(2, () => held);
    const releases: (() => void)[] = [];
    const started: number[] = [];
    const job = (n: number) => () =>
      new Promise<number>((resolve) => {
        started.push(n);
        releases.push(() => resolve(n));
      });
    const s = new AbortController().signal;
    const a = limiter.run(s, job(1));
    held = true;
    const b = limiter.run(s, job(2));
    const c = limiter.run(s, job(3));
    expect(started).toEqual([1]);
    releases.shift()?.();
    expect(await a).toBe(1);
    await Promise.resolve();
    // A finished read frees its slot, but nothing new starts while held.
    expect(started).toEqual([1]);
    expect(limiter.waiting).toBe(2);
    held = false;
    limiter.wake();
    expect(started).toEqual([1, 2, 3]);
    releases.shift()?.();
    releases.shift()?.();
    expect([await b, await c]).toEqual([2, 3]);
  });
});

describe('a refused or hung tile read: the icon, one attempt per visit, no loop', () => {
  it('a 429 (the SDK says UNKNOWN, or throws): the icon; asked again in the visit, no new read', async () => {
    for (const refuse of [
      async () => ({ status: 'UNKNOWN' }) as unknown as OpenResult,
      async (): Promise<OpenResult> => {
        throw Object.assign(new Error('HTTP 429 Too Many Requests'), { status: 429 });
      },
    ]) {
      const r = { openFile: vi.fn(refuse), readBytes: vi.fn() } satisfies PreviewReads;
      const tiles = createTileReads(async () => r, createLimiter(2));
      expect(await tiles.read(efs, ask, signal())).toBeUndefined();
      // Redraws, View switches, the other tile of the same revision: the same miss, no read.
      for (let i = 0; i < 5; i++) expect(await tiles.read(efs, ask, signal())).toBeUndefined();
      expect(r.openFile).toHaveBeenCalledTimes(1);
      expect(r.readBytes).not.toHaveBeenCalled();
    }
  });

  it('a read that hangs 10 s holds one slot only: other tiles read meanwhile; it ends as the icon, once', async () => {
    vi.useFakeTimers();
    try {
      const hung = `0x${'44'.repeat(32)}`;
      const ok = opened();
      const r = {
        // The hung revision answers only when the SDK's own RPC timeout (10 s) ends it.
        openFile: vi.fn(
          (_e: Efs, ref: { recordId: string }) =>
            new Promise<OpenResult>((resolve, reject) => {
              if (ref.recordId === hung) setTimeout(() => reject(new Error('timed out')), 10_000);
              else resolve(ok);
            }),
        ),
        readBytes: vi.fn(async () => verified(PNG)),
      } as unknown as PreviewReads & { openFile: ReturnType<typeof vi.fn> };
      const tiles = createTileReads(async () => r, createLimiter(2));
      let hungDone = false;
      const slow = tiles.read(efs, { ...ask, revision: hung }, signal()).then((v) => {
        hungDone = true;
        return v;
      });
      // The other slot keeps serving: a tile asked after the hung one still gets its picture.
      expect((await tiles.read(efs, ask, signal()))?.bytes).toBe(PNG);
      expect(hungDone).toBe(false);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await slow).toBeUndefined();
      expect(await tiles.read(efs, { ...ask, revision: hung }, signal())).toBeUndefined();
      expect(r.openFile.mock.calls.filter((c) => c[1].recordId === hung)).toHaveLength(1);
      // No timer is left to try it again.
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a hung read whose tiles all went away (the person left the folder) is stopped and frees its slot', async () => {
    let seen: AbortSignal | undefined;
    const r = {
      openFile: vi.fn(
        (_e: Efs, _ref: unknown, o: { signal: AbortSignal }) =>
          new Promise<OpenResult>((_resolve, reject) => {
            seen = o.signal;
            o.signal.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      ),
      readBytes: vi.fn(),
    } as unknown as PreviewReads;
    const limiter = createLimiter(1);
    const tiles = createTileReads(async () => r, limiter);
    const gone = new AbortController();
    const waiting = tiles.read(efs, ask, gone.signal);
    await vi.waitFor(() => expect(seen).toBeDefined());
    gone.abort();
    expect(await waiting).toBeUndefined();
    expect(seen?.aborted).toBe(true);
    await vi.waitFor(() => expect(limiter.active).toBe(0));
  });
});
