// The humanode-gallery pack's third-party images (third-party/, its NOTICE, SOURCES.md): which
// downloaded file each one comes from, and what was done to it. Local demo only. The downloads
// are data: this script reads them with macOS's `sips` and libjpeg-turbo's djpeg and cjpeg
// (Homebrew's jpeg-turbo), scale and convert only (no crop, recolour or effect), and never runs
// them.
//
//   node tools/seed/gallery-media.ts <raw download folder>
//
// JPEG for photos and painted art (and an SVG that only wraps a picture), at the largest size
// that fits the seed's 16 KiB file cap at quality 60 or better (480 px on the long side first);
// PNG for a mark too large as SVG; an SVG that passes the seed's SVG check is copied byte for
// byte, as is a file already small enough in an accepted format. Prints a TSV: out, source,
// bytes in, bytes out, what was done.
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

/** The pack's folder. */
const PACK = join(import.meta.dirname, 'content', 'humanode-gallery', 'third-party');
/** The seed's per-file cap (content.ts MAX_TEXT). */
const CAP = 16 * 1024;

type How =
  | { readonly as: 'copy' }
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
  { out: 'gallery/humanodecon-v.jpg', src: 'blog/Humanodecon1.jpeg', how: { as: 'jpeg' } },
  { out: 'gallery/humanode-logo.svg', src: 'humanode/logo.svg', how: { as: 'copy' } },
  {
    out: 'gallery/humanode-protocol.svg',
    src: 'humanode/images-humanode-protocol.svg',
    how: { as: 'copy' },
  },
  { out: 'gallery/humanode-cvm.svg', src: 'humanode/images-cvm.svg', how: { as: 'copy' } },
  { out: 'gallery/humanode-oauth.svg', src: 'humanode/images-oauth2.svg', how: { as: 'copy' } },
  {
    out: 'gallery/humanode-agentlink.jpg',
    src: 'humanode/images-agentlink.svg',
    how: { as: 'jpeg' },
  },
  { out: 'gallery/vortex-dao.jpg', src: 'blog/vortex.png', how: { as: 'jpeg' } },
  { out: 'gallery/vortex-update.jpg', src: 'blog/vortex-ui-ux-update.jpeg', how: { as: 'jpeg' } },
  { out: 'gallery/vortex-dev-log-21.jpg', src: 'blog/vortex-dev-log-21.png', how: { as: 'jpeg' } },
  {
    out: 'gallery/post-quantum-roadmap.jpg',
    src: 'blog/post-quantum-plan.jpg',
    how: { as: 'jpeg' },
  },
  {
    out: 'gallery/safe-is-live.jpg',
    src: 'blog/safe-is-live-on-humanode.jpg',
    how: { as: 'jpeg' },
  },
  { out: 'gallery/world-vs-humanode.jpg', src: 'blog/worldvshumans.png', how: { as: 'jpeg' } },
  { out: 'gallery/botbasher-refresh.jpg', src: 'blog/BBUp.png', how: { as: 'jpeg' } },
  {
    out: 'gallery/who-authorized-this.jpg',
    src: 'blog/Whoauthorizedthis.png',
    how: { as: 'jpeg' },
  },
  { out: 'gallery/botkiller-banner.jpg', src: 'botkiller/botk-banner.jpg', how: { as: 'jpeg' } },
  // /humanode/gallery/: Catacomb Crawlers' game art (own seed steps, grouped last).
  { out: 'catacomb/catacomb-atreida.jpg', src: 'catacomb/atreida.webp', how: { as: 'jpeg' } },
  { out: 'catacomb/catacomb-emethyr.jpg', src: 'catacomb/emethyr.webp', how: { as: 'jpeg' } },
  { out: 'catacomb/catacomb-saerei.jpg', src: 'catacomb/saerei-v2.webp', how: { as: 'jpeg' } },
  { out: 'catacomb/catacomb-crypt.jpg', src: 'catacomb/01-t.webp', how: { as: 'jpeg' } },
  { out: 'catacomb/catacomb-gameplay.jpg', src: 'catacomb/play-3-t.webp', how: { as: 'jpeg' } },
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
      } else if (how.as === 'png') {
        sips(['-s', 'format', 'png', '-Z', String(how.long), from, '--out', to]);
        did = `rendered to PNG, ${how.long} px on the long side`;
      } else did = jpeg(from, to, tmp, how.long);
      const bytes = readFileSync(to).length;
      if (bytes > CAP) throw new Error(`${out}: ${bytes} bytes, over the ${CAP} cap`);
      console.log([out, src, statSync(from).size, bytes, did].join('\t'));
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
