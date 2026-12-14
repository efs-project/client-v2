import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSeed } from '../seed/content.ts';
import { gamesPlan, gamesText } from './games.ts';
import { HUMANODE_CONTENT, STARTER_SHELF, STARTER_SHELF_PUBLIC, shelfPack } from './humanode.ts';

describe('--games beside --starter-games: one /games/, never a second by case (client lead 2026-12-14)', () => {
  it('without the starter pack: Snake and the probe at the shared path /games/, lower-case', () => {
    expect(gamesPlan(false)).toEqual({
      folder: 'games',
      files: ['snake.html', 'sandbox-probe.html'],
    });
  });
  it("with it: no second Snake and no folder; the probe alone, in anvil #0's home", () => {
    expect(gamesPlan(true)).toEqual({ folder: 'home', files: ['sandbox-probe.html'] });
  });
  it('says where the probe is, and names no Snake it did not seed', () => {
    const text = gamesText({ folder: 'f', probe: 'p', besidePack: true });
    expect(text).toContain("anvil #0's home folder");
    expect(text).not.toContain('Snake:');
    expect(text).not.toContain('/Games/');
    expect(gamesText({ folder: 'f', snake: 's', probe: 'p', besidePack: false })).toContain(
      'in /games/',
    );
  });
});

describe('which shelf pack the launcher seeds (client lead 2026-12-14)', () => {
  it('with a gateway, the public cut: what the public site will show; with none, the whole shelf', () => {
    expect(shelfPack(['https://a.example'])).toBe(STARTER_SHELF_PUBLIC);
    expect(shelfPack([])).toBe(STARTER_SHELF);
  });
  it('the public cut holds the root and /cypherpunk/ only', () => {
    const cut = loadSeed(resolve(HUMANODE_CONTENT, '..', STARTER_SHELF_PUBLIC));
    expect(cut.steps.filter((s) => s.do === 'path').map((s) => s.words)).toEqual([['cypherpunk']]);
  });
});
