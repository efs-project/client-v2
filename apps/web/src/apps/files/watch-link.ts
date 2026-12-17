// Watch links: a file that is one YouTube address (docs/design/video-links.md), free of Lit, the
// DOM and the SDK so it runs in unit tests. The Preview and "Add a video link" follow these rules.
//
// The rules this file keeps:
// - A file is a watch link only when it declares text/uri-list and its VERIFIED bytes are exactly
//   one canonical form of the address, in ASCII, ending CRLF, with no BOM. Anything else stays
//   text: a near miss is never "fixed" into a player.
// - The player's address is built here from the validated id, never taken from the file.
// - A pasted address is cleaned to the canonical form; what was dropped is said, never silent.

import { VIDEO_FRAMES, type VideoFrame } from '../../platform/settings/model.ts';

/** The media type a watch link is saved with (IANA text/uri-list; limited use). */
export const WATCH_LINK_TYPE = 'text/uri-list';

/** A YouTube video id: 11 characters of [A-Za-z0-9_-], case-sensitive. */
const ID = /^[A-Za-z0-9_-]{11}$/;

/** The one address a watch link is written as. */
export const canonicalWatchUrl = (id: string): string => `https://www.youtube.com/watch?v=${id}`;

/** A watch link's exact bytes: the canonical address in ASCII, then CRLF. */
export function watchLinkBytes(id: string): Uint8Array {
  if (!ID.test(id)) throw new Error('not a YouTube video id');
  return new TextEncoder().encode(`${canonicalWatchUrl(id)}\r\n`);
}

/** The forms a file may hold, exactly (no parameters besides v, no fragment, no trailing slash). */
const FILE_FORMS = [
  /^https:\/\/www\.youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/,
  /^https:\/\/youtube\.com\/watch\?v=([A-Za-z0-9_-]{11})$/,
  /^https:\/\/youtu\.be\/([A-Za-z0-9_-]{11})$/,
];

/** The essence of a declared media type ("Text/URI-List; x=y" → "text/uri-list"). */
const essence = (declared: string): string => declared.split(';')[0]?.trim().toLowerCase() ?? '';

/** A recognized watch link: the video's id and its canonical address. */
export interface WatchLink {
  readonly id: string;
  readonly url: string;
}

/**
 * The watch link in a file's VERIFIED bytes, or undefined: the file must declare text/uri-list,
 * and the bytes must be one of the exact forms in ASCII followed by CRLF and nothing else (no BOM,
 * no second line, no comment, no LF alone).
 */
export function watchLinkOf(
  bytes: Uint8Array,
  declared: string | undefined,
): WatchLink | undefined {
  if (declared === undefined || essence(declared) !== WATCH_LINK_TYPE) return undefined;
  // Longest form: 43 characters and CRLF.
  if (bytes.length < 4 || bytes.length > 64) return undefined;
  if (bytes[bytes.length - 2] !== 0x0d || bytes[bytes.length - 1] !== 0x0a) return undefined;
  let line = '';
  for (let i = 0; i < bytes.length - 2; i++) {
    const b = bytes[i] as number;
    // Printable ASCII only: no BOM, no control character, no second line.
    if (b < 0x21 || b > 0x7e) return undefined;
    line += String.fromCharCode(b);
  }
  for (const form of FILE_FORMS) {
    const id = form.exec(line)?.[1];
    if (id !== undefined) return { id, url: canonicalWatchUrl(id) };
  }
  return undefined;
}

/** What a pasted address had besides the video, dropped from the canonical form. */
export type Dropped = 'time' | 'playlist' | 'share' | 'other';

/** Why a pasted address can't be a watch link. */
export type Refusal =
  /** Nothing typed yet. */
  | 'empty'
  /** Not https://www.youtube.com/watch?v=…, https://youtube.com/watch?v=… or https://youtu.be/…. */
  | 'unsupported'
  /** No video id, or one that isn't 11 characters of A–Z, a–z, 0–9, _ and -. */
  | 'id'
  /** The same address names more than one video (v given twice). */
  | 'twoIds';

export type Pasted =
  | {
      readonly status: 'ok';
      readonly id: string;
      readonly url: string;
      /** What was dropped, in this order, each once. */
      readonly dropped: readonly Dropped[];
    }
  | { readonly status: 'refused'; readonly reason: Refusal };

const TIME = new Set(['t', 'start', 'time_continue']);
const PLAYLIST = new Set(['list', 'index', 'pp']);
const SHARE = new Set(['si', 'feature', 'ab_channel', 'app', 'embeds_referring_euri']);
const ORDER: readonly Dropped[] = ['time', 'playlist', 'share', 'other'];

/** A query's or fragment's parameter names and values, as written (nothing decoded). */
function params(text: string): { readonly key: string; readonly value: string }[] | undefined {
  if (text === '') return [];
  const out: { key: string; value: string }[] = [];
  for (const part of text.split('&')) {
    if (part === '') continue;
    const at = part.indexOf('=');
    const key = at < 0 ? part : part.slice(0, at);
    // A name is a plain word; anything encoded or odd is not an address we read.
    if (!/^[A-Za-z0-9_.-]+$/.test(key)) return undefined;
    out.push({ key, value: at < 0 ? '' : part.slice(at + 1) });
  }
  return out;
}

const kindOf = (key: string): Dropped =>
  TIME.has(key)
    ? 'time'
    : PLAYLIST.has(key)
      ? 'playlist'
      : SHARE.has(key) || key.startsWith('utm_')
        ? 'share'
        : 'other';

/**
 * A pasted address, read here and nowhere else (no request): one of the three forms, with an
 * 11-character id given once, cleaned to the canonical address. Exact hosts only, lowercase, no
 * credentials or port, no percent-encoding in the path or the id; an embed, a short, a channel or
 * any other address is refused. Its other parameters (a time, a playlist, share tracking) are
 * dropped and listed.
 */
export function readPasted(input: string): Pasted {
  const text = input.trim();
  if (text === '') return { status: 'refused', reason: 'empty' };
  const parts =
    /^https:\/\/(www\.youtube\.com|youtube\.com|youtu\.be)(\/[^?#]*)?(?:\?([^#]*))?(?:#(.*))?$/.exec(
      text,
    );
  if (!parts) return { status: 'refused', reason: 'unsupported' };
  const [, host, path = '', query = '', fragment = ''] = parts;
  const queryParams = params(query);
  const fragmentParams = params(fragment);
  if (!queryParams || !fragmentParams) return { status: 'refused', reason: 'unsupported' };
  let id: string | undefined;
  const rest: string[] = [];
  if (host === 'youtu.be') {
    const short = /^\/([^/]*)$/.exec(path)?.[1];
    if (short === undefined) return { status: 'refused', reason: 'unsupported' };
    if (!ID.test(short)) return { status: 'refused', reason: 'id' };
    if (queryParams.some((p) => p.key === 'v')) return { status: 'refused', reason: 'twoIds' };
    id = short;
  } else {
    if (path !== '/watch') return { status: 'refused', reason: 'unsupported' };
    const vs = queryParams.filter((p) => p.key === 'v');
    if (vs.length > 1) return { status: 'refused', reason: 'twoIds' };
    const v = vs[0]?.value;
    if (v === undefined || !ID.test(v)) return { status: 'refused', reason: 'id' };
    id = v;
  }
  for (const p of queryParams) if (p.key !== 'v') rest.push(p.key);
  for (const p of fragmentParams) rest.push(p.key);
  const kinds = new Set(rest.map(kindOf));
  return {
    status: 'ok',
    id,
    url: canonicalWatchUrl(id),
    dropped: ORDER.filter((k) => kinds.has(k)),
  };
}

/** The video player's frame: where it comes from and what it may do (measured 2026-12-17: docs/design/video-links.md). */
export const VIDEO_FRAME_SANDBOX = 'allow-scripts allow-same-origin';
/** The click that inserts the frame starts the video; fullscreen from the player's own button. */
export const VIDEO_FRAME_ALLOW = 'autoplay; fullscreen';
/**
 * The page's no-referrer would make YouTube refuse ("Error 153"): this frame alone sends the
 * page's origin (never its path or route).
 */
export const VIDEO_FRAME_REFERRER = 'strict-origin-when-cross-origin';

/** The player's address for a validated id: built here, never taken from a file. */
export function videoFrameSrc(frame: VideoFrame, id: string): string {
  if (!ID.test(id)) throw new Error('not a YouTube video id');
  return `${VIDEO_FRAMES[frame]}/embed/${id}?autoplay=1`;
}

/** Whether a watch link may be played here, or why not. */
export type VideoPlace =
  | { readonly status: 'ready'; readonly frame: VideoFrame }
  /** The site opted in to no video player (efs.config.json delivery.videoFrame). */
  | { readonly status: 'off' }
  /** Opted in, but this page's own policy (its meta CSP) doesn't name the player in frame-src. */
  | { readonly status: 'not-allowed'; readonly frame: VideoFrame };

/** Where a watch link plays: the configured player, if the page's own policy lets it be framed. */
export function videoPlace(
  configured: VideoFrame | undefined,
  policy: string | undefined,
): VideoPlace {
  if (configured === undefined) return { status: 'off' };
  if (policy !== undefined) {
    const frameSrc = policy
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .find(([name]) => name === 'frame-src');
    if (!frameSrc?.slice(1).includes(VIDEO_FRAMES[configured]))
      return { status: 'not-allowed', frame: configured };
  }
  return { status: 'ready', frame: configured };
}
