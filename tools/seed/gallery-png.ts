// The humanode-gallery pack's PNGs (tools/seed/content/humanode-gallery/png/): small abstract
// raster images made here, so the local demo's gallery holds raster files beside its SVGs. Nothing
// is drawn from any other image. Deterministic on any Node: an indexed-colour PNG whose image data
// is a zlib stream of stored (uncompressed) deflate blocks, with its own CRC-32 and Adler-32, so
// no compressor version can change a byte.
//
//   node tools/seed/gallery-png.ts          checks the committed files match (exit 1 if not)
//   node tools/seed/gallery-png.ts --write  writes them
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

/** Where the pack keeps them. */
export const PNG_DIR = join(import.meta.dirname, 'content', 'humanode-gallery', 'png');

const SIZE = 32;
type Rgb = readonly [number, number, number];
const hex = (h: string): Rgb => [
  Number.parseInt(h.slice(1, 3), 16),
  Number.parseInt(h.slice(3, 5), 16),
  Number.parseInt(h.slice(5, 7), 16),
];

/** Each image: a palette and the palette index at each pixel. */
interface Picture {
  readonly palette: readonly Rgb[];
  readonly pixel: (x: number, y: number) => number;
}

export const PICTURES: Readonly<Record<string, Picture>> = {
  // A two-tone checkerboard, 4-pixel squares: teal and cream.
  'checks.png': {
    palette: [hex('#0e8f7e'), hex('#fff1b8')],
    pixel: (x, y) => ((x >> 2) + (y >> 2)) & 1,
  },
  // Rings out from the centre, cycling through four warm colours.
  'rings.png': {
    palette: [hex('#c2281d'), hex('#f2a65a'), hex('#ffc857'), hex('#1a1533')],
    pixel: (x, y) => Math.floor(Math.hypot(x - 15.5, y - 15.5) / 3) % 4,
  },
  // Diagonal bands, violet to green.
  'bands.png': {
    palette: [hex('#6a35c2'), hex('#9a6cf7'), hex('#7cffb2'), hex('#3f8a45'), hex('#06060a')],
    pixel: (x, y) => Math.floor((x + y) / 7) % 5,
  },
};

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
  let a = 1;
  let b = 0;
  for (const x of bytes) {
    a = (a + x) % 65521;
    b = (b + a) % 65521;
  }
  return ((b << 16) | a) >>> 0;
}

const u32 = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];

function chunk(type: string, data: Uint8Array): number[] {
  const body = new Uint8Array([...type].map((c) => c.charCodeAt(0)).concat([...data]));
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}

/** A zlib stream of stored deflate blocks (each at most 65535 bytes). */
function zlibStored(raw: Uint8Array): Uint8Array {
  const out = [0x78, 0x01];
  for (let at = 0; at < raw.length || at === 0; at += 65535) {
    const part = raw.subarray(at, at + 65535);
    const last = at + 65535 >= raw.length ? 1 : 0;
    out.push(
      last,
      part.length & 255,
      part.length >> 8,
      ~part.length & 255,
      (~part.length >> 8) & 255,
    );
    out.push(...part);
    if (raw.length === 0) break;
  }
  out.push(...u32(adler32(raw)));
  return new Uint8Array(out);
}

/** The PNG for a picture: 32×32, 8-bit indexed colour, no ancillary chunks. */
export function encodePicture(p: Picture): Uint8Array {
  const raw = new Uint8Array(SIZE * (SIZE + 1));
  for (let y = 0; y < SIZE; y++) {
    raw[y * (SIZE + 1)] = 0; // filter: none
    for (let x = 0; x < SIZE; x++) raw[y * (SIZE + 1) + 1 + x] = p.pixel(x, y);
  }
  const ihdr = new Uint8Array([...u32(SIZE), ...u32(SIZE), 8, 3, 0, 0, 0]);
  const plte = new Uint8Array(p.palette.flat());
  return new Uint8Array([
    0x89,
    0x50,
    0x4e,
    0x47,
    0x0d,
    0x0a,
    0x1a,
    0x0a,
    ...chunk('IHDR', ihdr),
    ...chunk('PLTE', plte),
    ...chunk('IDAT', zlibStored(raw)),
    ...chunk('IEND', new Uint8Array()),
  ]);
}

if (import.meta.main) {
  const write = process.argv.includes('--write');
  let stale = 0;
  for (const [name, picture] of Object.entries(PICTURES)) {
    const path = join(PNG_DIR, name);
    const bytes = encodePicture(picture);
    if (write) writeFileSync(path, bytes);
    else {
      let have: Uint8Array | undefined;
      try {
        have = readFileSync(path);
      } catch {}
      if (!have || Buffer.compare(have, bytes) !== 0) {
        console.error(`${name}: out of date (node tools/seed/gallery-png.ts --write)`);
        stale++;
      }
    }
    console.log(`${name}: ${bytes.length} bytes`);
  }
  if (stale > 0) process.exit(1);
}
