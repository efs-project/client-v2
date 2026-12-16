import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  authorOutsideView,
  choiceAfterReread,
  focusStays,
  GAME_MAX_BYTES,
  gameMessage,
  gameOf,
  gameRuns,
  isHtmlDocument,
  isPlayerReady,
  PLAYER_SANDBOX,
  PlayFocus,
  playerPlace,
  startsByItself,
} from './game-model.ts';

const bytes = (text: string) => new TextEncoder().encode(text);
const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(new URL(`../../../../../tests/e2e/fixtures/games/${name}`, import.meta.url)),
  );

describe('what counts as an HTML game', () => {
  it('a document: a doctype or an <html> tag after whitespace and comments', () => {
    expect(isHtmlDocument('<!DOCTYPE html><html></html>')).toBe(true);
    expect(isHtmlDocument('\uFEFF<!doctype html><title>x</title>')).toBe(true);
    expect(isHtmlDocument('  \n<!-- a --> <!--b--><HTML lang=en>')).toBe(true);
    expect(isHtmlDocument('<html>')).toBe(true);
    for (const text of [
      '',
      'hello <html>',
      '<div>x</div>',
      '<!doctype htmlx>',
      '<htmlx>',
      '<svg xmlns="http://www.w3.org/2000/svg"/>',
      '<?xml version="1.0"?><html/>',
      '<!-- never closed <html>',
      '# A README\n\n<html>',
    ]) {
      expect(isHtmlDocument(text), text).toBe(false);
    }
  });

  it('both catalog fixtures are games, decoded whole', () => {
    for (const name of ['snake.html', 'sandbox-probe.html']) {
      const read = gameOf(fixture(name), 'text/html');
      expect(read.status, name).toBe('game');
      if (read.status === 'game') expect(read.html.length).toBeGreaterThan(1000);
    }
  });

  it('a declared type other than text/html stops a game but never makes one', () => {
    const page = bytes('<!doctype html><p>hi</p>');
    expect(gameOf(page).status).toBe('game');
    expect(gameOf(page, 'text/html; charset=utf-8').status).toBe('game');
    expect(gameOf(page, 'TEXT/HTML').status).toBe('game');
    expect(gameOf(page, 'text/plain').status).toBe('not-html');
    expect(gameOf(page, 'image/svg+xml').status).toBe('not-html');
    expect(gameOf(bytes('just text'), 'text/html').status).toBe('not-html');
  });

  it('bytes that are not UTF-8 are not a game', () => {
    expect(gameOf(new Uint8Array([0x3c, 0x68, 0x74, 0x6d, 0x6c, 0x3e, 0xff, 0xfe])).status).toBe(
      'not-html',
    );
  });

  it('over the ceiling: said with its size, never run', () => {
    const big = new Uint8Array(GAME_MAX_BYTES + 1).fill(0x20);
    big.set(bytes('<!doctype html>'), 0);
    expect(gameOf(big)).toEqual({ status: 'too-large', size: GAME_MAX_BYTES + 1 });
    const edge = new Uint8Array(GAME_MAX_BYTES).fill(0x20);
    edge.set(bytes('<!doctype html>'), 0);
    expect(gameOf(edge).status).toBe('game');
  });
});

describe('where the player is', () => {
  const page = {
    origin: 'https://efs.example',
    baseUri: 'https://efs.example/ipfs/bafy/deep/index.html',
  };
  it('none configured, or the page’s own origin: refused', () => {
    expect(playerPlace(undefined, page)).toEqual({ status: 'none' });
    expect(playerPlace('https://efs.example', page)).toEqual({ status: 'own-origin' });
  });
  it('another origin, with this page’s own path to the player', () => {
    expect(playerPlace('https://play.efs.example', page)).toEqual({
      status: 'ready',
      origin: 'https://play.efs.example',
      url: 'https://play.efs.example/ipfs/bafy/deep/player.html',
    });
  });
  it('"self", by name only: the page’s own origin and path, if its policy frames \'self\'', () => {
    expect(playerPlace('self', page)).toEqual({
      status: 'ready',
      origin: 'https://efs.example',
      url: 'https://efs.example/ipfs/bafy/deep/player.html',
    });
    expect(playerPlace('self', { ...page, policy: "frame-src 'self'" }).status).toBe('ready');
    expect(playerPlace('self', { ...page, policy: "frame-src 'none'" }).status).toBe('not-allowed');
    // The build's policy (blob: only, for a PDF) frames no player; the bake's frames it, blob: kept.
    expect(playerPlace('self', { ...page, policy: 'frame-src blob:' }).status).toBe('not-allowed');
    expect(playerPlace('self', { ...page, policy: "frame-src 'self' blob:" }).status).toBe('ready');
    expect(
      playerPlace('https://play.efs.example', {
        ...page,
        policy: 'frame-src https://play.efs.example blob:',
      }).status,
    ).toBe('ready');
    expect(
      playerPlace('https://play.efs.example', { ...page, policy: 'frame-src blob:' }).status,
    ).toBe('not-allowed');
  });
  it('a page policy that does not name the origin in frame-src: refused, not a blank frame', () => {
    const policy = (frameSrc: string) =>
      `default-src 'self'; frame-src ${frameSrc}; object-src 'none'`;
    expect(playerPlace('https://play.efs.example', { ...page, policy: policy("'none'") })).toEqual({
      status: 'not-allowed',
      origin: 'https://play.efs.example',
    });
    expect(
      playerPlace('https://play.efs.example', { ...page, policy: "default-src 'self'" }).status,
    ).toBe('not-allowed');
    expect(
      playerPlace('https://play.efs.example', {
        ...page,
        policy: policy('https://play.efs.example'),
      }).status,
    ).toBe('ready');
  });
});

describe('the player messages and sandbox', () => {
  it('takes only a ready message, and sends the game and its frame name', () => {
    expect(isPlayerReady({ type: 'efs-player-ready' })).toBe(true);
    for (const data of [null, undefined, 'efs-player-ready', {}, { type: 'efs-game' }]) {
      expect(isPlayerReady(data)).toBe(false);
    }
    expect(gameMessage('<html>', 'Game')).toEqual({
      type: 'efs-game',
      html: '<html>',
      title: 'Game',
    });
  });
  it('grants scripts and pointer lock, nothing else', () => {
    expect(PLAYER_SANDBOX.split(' ').sort()).toEqual(['allow-pointer-lock', 'allow-scripts']);
  });
  it('starts by itself unless reduced motion is asked for, or it was stopped', () => {
    expect(startsByItself(false, false)).toBe(true);
    expect(startsByItself(true, false)).toBe(false);
    expect(startsByItself(false, true)).toBe(false);
  });
});

describe("an author outside the reader's view", () => {
  const view = ['0xaaa', '0xBBB'];
  it('says so only when the view is known and holds neither the author nor the reader', () => {
    expect(authorOutsideView('0xccc', view, undefined)).toBe(true);
    expect(authorOutsideView('0xbbb', view, undefined)).toBe(false);
    expect(authorOutsideView('0xCCC', view, '0xccc')).toBe(false);
    expect(authorOutsideView('0xccc', undefined, undefined)).toBe(false);
    expect(authorOutsideView(undefined, view, undefined)).toBe(false);
  });
});

describe("focus entering a file's frame", () => {
  it("stays for the person's Tab, pointer or Play; goes back otherwise", () => {
    const none = { tabbed: false, hovered: false, played: false };
    expect(focusStays(none)).toBe(false);
    expect(focusStays({ ...none, tabbed: true })).toBe(true);
    expect(focusStays({ ...none, hovered: true })).toBe(true);
    expect(focusStays({ ...none, played: true })).toBe(true);
  });
  it('a Play press hands its frame focus once, and only that frame', () => {
    const play = new PlayFocus<object>();
    const frame = {};
    const other = {};
    expect(play.take(frame)).toBe(false);
    play.allow(frame);
    expect(play.allows(other)).toBe(false);
    expect(play.take(other)).toBe(false);
    expect(play.take(frame)).toBe(true);
    // Once: a second focus (the file's own script) is not the person's.
    expect(play.take(frame)).toBe(false);
  });
  it('the person moving on first cancels it', () => {
    const play = new PlayFocus<object>();
    const frame = {};
    play.allow(frame);
    play.cancel();
    expect(play.allows(frame)).toBe(false);
    expect(play.take(frame)).toBe(false);
  });
});

describe('a file and the dialogs over it', () => {
  const at = { key: 'a', reduceMotion: false, dialogOpen: false, choice: undefined };
  it('starts by itself, but never while a dialog or drawer is open', () => {
    expect(gameRuns(at)).toBe(true);
    expect(gameRuns({ ...at, dialogOpen: true })).toBe(false);
    expect(gameRuns({ ...at, reduceMotion: true })).toBe(false);
  });
  it('stopped by a dialog, then read again: still stopped, dialog or not, until Play', () => {
    const stopped = { key: 'a', run: false, byDialog: true };
    const kept = choiceAfterReread(stopped);
    expect(kept).toEqual(stopped);
    expect(gameRuns({ ...at, choice: kept })).toBe(false);
    expect(gameRuns({ ...at, choice: kept, dialogOpen: true })).toBe(false);
    // Play: the person's choice replaces it.
    expect(gameRuns({ ...at, choice: { key: 'a', run: true } })).toBe(true);
  });
  it('another file is not held by it', () => {
    const kept = choiceAfterReread({ key: 'a', run: false, byDialog: true });
    expect(gameRuns({ ...at, key: 'b', choice: kept })).toBe(true);
  });
  it('any other choice goes on a re-read: the file starts by its own rule again', () => {
    expect(choiceAfterReread({ key: 'a', run: false })).toBeUndefined();
    expect(choiceAfterReread({ key: 'a', run: true })).toBeUndefined();
    expect(choiceAfterReread(undefined)).toBeUndefined();
  });
});
