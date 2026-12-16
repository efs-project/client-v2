// The HTML game player's rules, free of Lit and the DOM so they run in unit tests
// (docs/design/game-player.md). The Preview renders what these decide.
//
// The rules this file keeps:
// - Only VERIFIED bytes that are an HTML document, within GAME_MAX_BYTES, ever become a game.
// - A game runs only in the player page framed from the configured player origin, which is never
//   this page's own: game code never runs in a document at the app's address.
// - The app takes only the player's messages (ready, looped), only from the frame it made.
// - "self" (delivery.playerOrigin) frames it from the page's own origin, sandboxed, by name only.

import { PLAYER_SELF } from '../../platform/settings/model.ts';

/**
 * The most bytes a game may have. Why this much: the Preview already reads up to 1 MiB by itself
 * (PREVIEW_MAX_BYTES; a larger file waits for "Load it" and then plays), the largest catalog game
 * is 199,630 bytes, and starting one costs the document about three times over (the verified bytes,
 * the decoded text, and the copy handed to the player and parsed there) all at once. Raisable: a
 * larger game needs only this number changed.
 */
export const GAME_MAX_BYTES = 4 * 1024 * 1024;

/**
 * The sandbox of both frames: the player's (from the app) and the game's (from the player, which
 * cannot loosen it). Scripts, and pointer lock for mouse-look games (Dante). Never same-origin,
 * top navigation, popups, forms, modals or downloads.
 */
export const PLAYER_SANDBOX = 'allow-scripts allow-pointer-lock';

/** The player page, beside index.html in the build (apps/web/public/player.html). */
export const PLAYER_FILE = 'player.html';

/** Where the player is framed from, or why it can't be. */
export type PlayerPlace =
  | { readonly status: 'ready'; readonly origin: string; readonly url: string }
  /** No `delivery.playerOrigin` in efs.config.json. */
  | { readonly status: 'none' }
  /** The configured origin is this page's own: a game would run at the app's address. */
  | { readonly status: 'own-origin' }
  /** This page's own policy (its meta CSP) doesn't name the origin in frame-src. */
  | { readonly status: 'not-allowed'; readonly origin: string };

/**
 * Where the player is: the configured origin with this page's own path (the same build, served
 * under another name), never this page's origin. `policy` is the page's meta CSP, when it has one:
 * a policy that doesn't name the origin in frame-src would block the frame, so that is said
 * instead of a blank frame.
 */
export function playerPlace(
  configured: string | undefined,
  page: { readonly origin: string; readonly baseUri: string; readonly policy?: string | undefined },
): PlayerPlace {
  return framedPlace(configured, page, PLAYER_FILE);
}

/**
 * Where one of the build's sealed pages (`file`, beside index.html: the player, or the PDF page)
 * is framed from: the configured origin with this page's own path, or for "self" this page's own
 * address. The rules are playerPlace's; only the file differs.
 */
export function framedPlace(
  configured: string | undefined,
  page: { readonly origin: string; readonly baseUri: string; readonly policy?: string | undefined },
  file: string,
): PlayerPlace {
  if (configured === undefined) return { status: 'none' };
  // "self" is chosen by name; an origin that is the page's own is a mistake, refused.
  const self = configured === PLAYER_SELF;
  if (!self && configured === page.origin) return { status: 'own-origin' };
  const source = self ? "'self'" : configured;
  if (page.policy !== undefined) {
    const frameSrc = page.policy
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .find(([name]) => name === 'frame-src');
    if (!frameSrc?.slice(1).includes(source)) return { status: 'not-allowed', origin: configured };
  }
  const url = new URL(file, page.baseUri);
  // Self: by the page's own path, under whatever name or gateway path the site was opened on.
  return self
    ? { status: 'ready', origin: page.origin, url: url.href }
    : { status: 'ready', origin: configured, url: `${configured}${url.pathname}` };
}

/** What verified bytes are as a game. */
export type GameRead =
  | { readonly status: 'game'; readonly html: string }
  /** Not an HTML document (or declared as something else): shown as text, never run. */
  | { readonly status: 'not-html' }
  | { readonly status: 'too-large'; readonly size: number };

/**
 * Whether `text` is an HTML document: after any whitespace and comments, a doctype for html or an
 * <html> tag. A fragment, text that merely contains markup, or XML/SVG is not.
 */
export function isHtmlDocument(text: string): boolean {
  let rest = text.replace(/^\uFEFF/, '');
  for (;;) {
    rest = rest.trimStart();
    if (!rest.startsWith('<!--')) break;
    const end = rest.indexOf('-->', 4);
    if (end < 0) return false;
    rest = rest.slice(end + 3);
  }
  return /^<!doctype\s+html(\s|>)/i.test(rest) || /^<html(\s|>|\/)/i.test(rest);
}

/**
 * The game in a file's bytes. Only VERIFIED bytes come here (the caller passes nothing else). The
 * file's declared type, a hint, can stop a game (anything but text/html) but never make one: the
 * bytes themselves must be an HTML document, in UTF-8.
 */
export function gameOf(bytes: Uint8Array, declared?: string): GameRead {
  const type = declared?.split(';')[0]?.trim().toLowerCase();
  if (type !== undefined && type !== '' && type !== 'text/html') return { status: 'not-html' };
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return { status: 'not-html' };
  }
  if (!isHtmlDocument(text)) return { status: 'not-html' };
  if (bytes.length > GAME_MAX_BYTES) return { status: 'too-large', size: bytes.length };
  return { status: 'game', html: text };
}

const playerSays = (data: unknown, type: string): boolean =>
  typeof data === 'object' && data !== null && (data as { type?: unknown }).type === type;

/** The player is ready for its file. */
export function isPlayerReady(data: unknown): boolean {
  return playerSays(data, 'efs-player-ready');
}

/** The player stopped a file that kept reloading itself (more than 3 times in 10 s). */
export function isPlayerLooped(data: unknown): boolean {
  return playerSays(data, 'efs-player-looped');
}

/** The one message the app sends the player: the game, and the name its frame is given. */
export function gameMessage(
  html: string,
  title: string,
): { type: 'efs-game'; html: string; title: string } {
  return { type: 'efs-game', html, title };
}

/**
 * Whether a game starts by itself when its Preview opens (James, 2026-12-14: "Should just run when
 * you open Preview"). Not when the system asks for reduced motion: no catalog game honours that
 * setting itself, so it waits for Play. A Stop (the person's, or before a dialog) holds until Play.
 */
export function startsByItself(reduceMotion: boolean, stopped: boolean): boolean {
  return !reduceMotion && !stopped;
}

/** What the person (or a dialog, for them) chose for a file: run it, or keep it stopped. */
export interface GameChoice {
  readonly key: string;
  readonly run: boolean;
  /** Stopped because a dialog or drawer opened: it stays stopped until Play, even read again. */
  readonly byDialog?: boolean;
}

/**
 * Whether file `key` runs now. A choice for it decides; with none it starts by itself, but never
 * while a dialog or drawer is open (PM, 2026-12-14: nothing starts behind a review, whatever
 * re-read lands under it).
 */
export function gameRuns(entry: {
  readonly key: string;
  readonly choice: GameChoice | undefined;
  readonly reduceMotion: boolean;
  readonly dialogOpen: boolean;
}): boolean {
  if (entry.choice?.key === entry.key) return entry.choice.run;
  return !entry.dialogOpen && startsByItself(entry.reduceMotion, false);
}

/**
 * The choice kept when the Preview reads a file again (the same file after a connect or an account
 * change, or another file): a stop a dialog made holds until Play; any other choice goes, and the
 * file starts by its own rule again. Kept by key, so another file is never held by it.
 */
export function choiceAfterReread(choice: GameChoice | undefined): GameChoice | undefined {
  return choice?.byDialog && !choice.run ? choice : undefined;
}

/**
 * Whether a file's author is outside the reader's view (their own list, else the site's): the
 * Preview then says so, with the one caution that stays on the page. Unknown (no view yet, no
 * author) says nothing, never a guess; the reader's own file is theirs.
 */
export function authorOutsideView(
  author: string | undefined,
  view: readonly string[] | undefined,
  me: string | undefined,
): boolean {
  if (author === undefined || view === undefined) return false;
  const who = author.toLowerCase();
  return who !== me?.toLowerCase() && !view.some((p) => p.toLowerCase() === who);
}

/**
 * Whether focus that entered a file's frame stays there. The person's own ways in keep it: Tab, a
 * click or tap into the frame (the pointer is over it), or their own press of Play, once. Anything
 * else is the file's script taking it, and it goes back (the file never takes the keyboard by
 * itself; the automatic start on open takes no focus).
 */
export function focusStays(entry: {
  readonly tabbed: boolean;
  readonly hovered: boolean;
  readonly played: boolean;
}): boolean {
  return entry.tabbed || entry.hovered || entry.played;
}

/**
 * The one focus a person's Play click hands its frame: allowed for that frame once, taken by the
 * first focus that enters it, and cancelled if the person moves on (a click elsewhere, Tab) first.
 */
export class PlayFocus<T> {
  #for: T | undefined;
  allow(frame: T): void {
    this.#for = frame;
  }
  cancel(): void {
    this.#for = undefined;
  }
  /** Whether `frame` is the one allowed now. */
  allows(frame: T): boolean {
    return this.#for !== undefined && this.#for === frame;
  }
  /** True once for the allowed frame, then never again until the next allow. */
  take(frame: T): boolean {
    if (!this.allows(frame)) return false;
    this.#for = undefined;
    return true;
  }
}
