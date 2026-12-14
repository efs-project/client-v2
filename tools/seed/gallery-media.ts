// The humanode-gallery pack's third-party images (third-party/, its NOTICE, SOURCES.md): which
// downloaded file each one comes from, and what was done to it. Local demo only. The downloads
// are data: this script reads them with macOS's `sips` and libjpeg-turbo's djpeg and cjpeg
// (Homebrew's jpeg-turbo), scale and convert only (no crop, recolour or effect), and never runs
// them.
//
//   node tools/seed/gallery-media.ts <raw download folder>
//
// Small (tiles/, gallery/, thumbnails/): JPEG at the largest size that fits 16 KiB at quality 60
// or better; PNG for a mark too large as SVG; an SVG that passes the seed's SVG check is copied
// byte for byte, as is a file already small enough in an accepted format. Every picture the pack
// publishes is on IPFS (an external step); thumbnails/ is not published yet.
// Full size (originals/): the download byte for byte; a PNG over the
// seed's 1 MiB external cap re-encoded as JPEG at quality 90 with the same pixels; and the PNG an
// SVG only wraps, taken out of it byte for byte. Prints a TSV: out, source, bytes in, bytes out,
// what was done.
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { MAX_EXTERNAL } from './content.ts';

/** The pack's folder. */
const PACK = join(import.meta.dirname, 'content', 'humanode-gallery', 'third-party');
/** The seed's per-file cap (content.ts MAX_TEXT). */
const CAP = 16 * 1024;

type How =
  | { readonly as: 'copy' }
  /** A PNG as a JPEG at quality 90, the same pixels (cjpeg reads the PNG itself). */
  | { readonly as: 'jpeg90' }
  /** The one PNG an SVG wraps (a data: image it only places), byte for byte. */
  | { readonly as: 'embedded-png' }
  | { readonly as: 'jpeg'; readonly long?: number }
  | { readonly as: 'png'; readonly long: number }
  /** An SVG drawn in currentColor: the same file with that one colour fixed (it has no other). */
  | { readonly as: 'fill'; readonly color: string };

/** Each file: where it goes in the pack, the download it comes from (under the raw folder), how. */
export const MEDIA: readonly { readonly out: string; readonly src: string; readonly how: How }[] = [
  // Tiles beside the project cards at /humanode/ (each named after its card). Vortex keeps its
  // made-for-the-pack letter tile: its only picture is a wide titled banner (in the gallery).
  {
    out: 'tiles/biomapper.png',
    src: 'humanode/images-biomapper.svg',
    how: { as: 'png', long: 128 },
  },
  { out: 'tiles/botbasher.svg', src: 'humanode/images-botbasher.svg', how: { as: 'copy' } },
  {
    out: 'tiles/botkiller.jpg',
    src: 'ecosystem/botkiller.3e1e2a35.jpg',
    how: { as: 'jpeg', long: 240 },
  },
  { out: 'tiles/catacomb-crawlers.png', src: 'catacomb/apple-touch-icon.png', how: { as: 'copy' } },
  { out: 'tiles/safe-on-humanode.svg', src: 'safe/safe-icon.svg', how: { as: 'copy' } },
  {
    out: 'tiles/humanode-launcher.svg',
    src: 'ecosystem/launcher.svg',
    how: { as: 'fill', color: '#000000' },
  },
  // /humanode/gallery/: Humanode's own.
  // /humanode/gallery/, on IPFS (external steps): HumanodeCon V first. The blog's pictures are
  // its 1600 px versions.
  { out: 'originals/humanodecon-v.jpeg', src: 'blog-w1600/Humanodecon1.jpeg', how: { as: 'copy' } },
  // /humanode/gallery/, on chain: Humanode's own SVGs, byte for byte.
  { out: 'gallery/humanode-logo.svg', src: 'humanode/logo.svg', how: { as: 'copy' } },
  {
    out: 'gallery/humanode-protocol.svg',
    src: 'humanode/images-humanode-protocol.svg',
    how: { as: 'copy' },
  },
  { out: 'gallery/humanode-cvm.svg', src: 'humanode/images-cvm.svg', how: { as: 'copy' } },
  { out: 'gallery/humanode-oauth.svg', src: 'humanode/images-oauth2.svg', how: { as: 'copy' } },
  // /humanode/gallery/, on IPFS.
  {
    out: 'originals/humanode-agentlink.png',
    src: 'humanode/images-agentlink.svg',
    how: { as: 'embedded-png' },
  },
  { out: 'originals/vortex-dao.jpg', src: 'blog-w1600/vortex.png', how: { as: 'jpeg90' } },
  {
    out: 'originals/vortex-update.jpeg',
    src: 'blog-w1600/photo_2026-10-05_23.15.21.jpeg',
    how: { as: 'copy' },
  },
  {
    out: 'originals/vortex-dev-log-21.png',
    src: 'blog-w1600/ce5b6119-8d7d-483b-9945-c03d83aff83a.png',
    how: { as: 'copy' },
  },
  {
    out: 'originals/post-quantum-roadmap.jpg',
    src: 'blog-w1600/photo_2026-12-03_19-07-33.jpg',
    how: { as: 'copy' },
  },
  {
    out: 'originals/safe-is-live.jpg',
    src: 'blog-w1600/photo_2026-11-24_16-15-16.jpg',
    how: { as: 'copy' },
  },
  { out: 'originals/botbasher-refresh.jpg', src: 'blog-w1600/BBUp.png', how: { as: 'jpeg90' } },
  {
    out: 'originals/who-authorized-this.png',
    src: 'blog-w1600/Whoauthorizedthis.png',
    how: { as: 'copy' },
  },
  { out: 'originals/botkiller-banner.jpg', src: 'botkiller/botk-banner.jpg', how: { as: 'copy' } },
  // /humanode/gallery/, on IPFS: Catacomb Crawlers' game art (own seed steps, grouped last).
  { out: 'originals/catacomb-atreida.webp', src: 'catacomb/atreida.webp', how: { as: 'copy' } },
  { out: 'originals/catacomb-emethyr.webp', src: 'catacomb/emethyr.webp', how: { as: 'copy' } },
  { out: 'originals/catacomb-saerei.webp', src: 'catacomb/saerei-v2.webp', how: { as: 'copy' } },
  { out: 'originals/catacomb-crypt.webp', src: 'catacomb/01-t.webp', how: { as: 'copy' } },
  { out: 'originals/catacomb-gameplay.webp', src: 'catacomb/play-3-t.webp', how: { as: 'copy' } },
  // The 15 originals' thumbnails-to-be, from the blog's 600 px pictures: not published yet (no
  // step names them; they will go on IPFS too).
  { out: 'thumbnails/humanodecon-v.jpg', src: 'blog/Humanodecon1.jpeg', how: { as: 'jpeg' } },
  {
    out: 'thumbnails/humanode-agentlink.jpg',
    src: 'humanode/images-agentlink.svg',
    how: { as: 'jpeg' },
  },
  { out: 'thumbnails/vortex-dao.jpg', src: 'blog/vortex.png', how: { as: 'jpeg' } },
  {
    out: 'thumbnails/vortex-update.jpg',
    src: 'blog/vortex-ui-ux-update.jpeg',
    how: { as: 'jpeg' },
  },
  {
    out: 'thumbnails/vortex-dev-log-21.jpg',
    src: 'blog/vortex-dev-log-21.png',
    how: { as: 'jpeg' },
  },
  {
    out: 'thumbnails/post-quantum-roadmap.jpg',
    src: 'blog/post-quantum-plan.jpg',
    how: { as: 'jpeg' },
  },
  {
    out: 'thumbnails/safe-is-live.jpg',
    src: 'blog/safe-is-live-on-humanode.jpg',
    how: { as: 'jpeg' },
  },
  { out: 'thumbnails/botbasher-refresh.jpg', src: 'blog/BBUp.png', how: { as: 'jpeg' } },
  {
    out: 'thumbnails/who-authorized-this.jpg',
    src: 'blog/Whoauthorizedthis.png',
    how: { as: 'jpeg' },
  },
  {
    out: 'thumbnails/botkiller-banner.jpg',
    src: 'botkiller/botk-banner.jpg',
    how: { as: 'jpeg' },
  },
  { out: 'thumbnails/catacomb-atreida.jpg', src: 'catacomb/atreida.webp', how: { as: 'jpeg' } },
  { out: 'thumbnails/catacomb-emethyr.jpg', src: 'catacomb/emethyr.webp', how: { as: 'jpeg' } },
  { out: 'thumbnails/catacomb-saerei.jpg', src: 'catacomb/saerei-v2.webp', how: { as: 'jpeg' } },
  { out: 'thumbnails/catacomb-crypt.jpg', src: 'catacomb/01-t.webp', how: { as: 'jpeg' } },
  { out: 'thumbnails/catacomb-gameplay.jpg', src: 'catacomb/play-3-t.webp', how: { as: 'jpeg' } },
];

const sips = (args: string[]) => execFileSync('/usr/bin/sips', args, { stdio: 'pipe' });

/** libjpeg-turbo's tools (Homebrew's jpeg-turbo): about half sips's bytes at the same look. */
const DJPEG = '/opt/homebrew/bin/djpeg';
const CJPEG = '/opt/homebrew/bin/cjpeg';

/**
 * The largest JPEG under the cap at quality 60 or better: 480 px on the long side first, then
 * smaller. sips scales (to a quality-100 JPEG), djpeg decodes that, cjpeg encodes the result.
 */
function jpeg(src: string, out: string, tmp: string, long?: number): string {
  const scaled = join(tmp, 'scaled.jpg');
  const pixels = join(tmp, 'scaled.ppm');
  const t = join(tmp, 'try.jpg');
  for (const px of long ? [long] : [480, 420, 360, 320, 280]) {
    sips([
      '-s',
      'format',
      'jpeg',
      '-s',
      'formatOptions',
      '100',
      '-Z',
      String(px),
      src,
      '--out',
      scaled,
    ]);
    execFileSync(DJPEG, ['-pnm', '-outfile', pixels, scaled]);
    for (let q = 80; q >= 60; q -= 5) {
      execFileSync(CJPEG, [
        '-quality',
        String(q),
        '-optimize',
        '-progressive',
        '-outfile',
        t,
        pixels,
      ]);
      if (statSync(t).size <= CAP) {
        copyFileSync(t, out);
        return `JPEG, scaled to ${px} px on the long side, quality ${q}`;
      }
    }
  }
  throw new Error(`${src}: no JPEG under ${CAP} bytes at quality 60`);
}

if (import.meta.main) {
  const raw = process.argv[2];
  if (!raw) throw new Error('usage: node tools/seed/gallery-media.ts <raw download folder>');
  const tmp = mkdtempSync(join(tmpdir(), 'gallery-media-'));
  try {
    for (const { out, src, how } of MEDIA) {
      const from = join(raw, src);
      const to = join(PACK, out);
      mkdirSync(dirname(to), { recursive: true });
      let did: string;
      if (how.as === 'copy') {
        copyFileSync(from, to);
        did = 'unchanged (copied byte for byte)';
      } else if (how.as === 'fill') {
        const svg = readFileSync(from, 'utf8');
        if (svg.split('currentColor').length !== 2) throw new Error(`${src}: not one currentColor`);
        writeFileSync(to, svg.replace('currentColor', how.color));
        did = `copied with its one fill="currentColor" set to ${how.color}`;
      } else if (how.as === 'jpeg90') {
        execFileSync(CJPEG, ['-quality', '90', '-optimize', '-outfile', to, from]);
        did = 'JPEG at quality 90, the same pixels (converted, not otherwise altered)';
      } else if (how.as === 'embedded-png') {
        const svg = readFileSync(from, 'utf8');
        const png = [...svg.matchAll(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g)];
        if (png.length !== 1) throw new Error(`${src}: not one embedded PNG`);
        writeFileSync(to, Buffer.from(png[0]?.[1] ?? '', 'base64'));
        did = 'the PNG the SVG wraps, taken out byte for byte (the SVG only places it on a canvas)';
      } else if (how.as === 'png') {
        sips(['-s', 'format', 'png', '-Z', String(how.long), from, '--out', to]);
        did = `rendered to PNG, ${how.long} px on the long side`;
      } else did = jpeg(from, to, tmp, how.long);
      const bytes = readFileSync(to).length;
      const cap = out.startsWith('originals/') ? MAX_EXTERNAL : CAP;
      if (bytes > cap) throw new Error(`${out}: ${bytes} bytes, over the ${cap} cap`);
      console.log([out, src, statSync(from).size, bytes, did].join('\t'));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
