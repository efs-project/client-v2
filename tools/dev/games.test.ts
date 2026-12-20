import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSeed } from '../seed/content.ts';
import { seedSourcedPack, sourcedSkippedLine } from './arcade.ts';
import { gamesPlan, gamesText } from './games.ts';
import {
  HUMANODE_CONTENT,
  HUMANODE_NAMES,
  STARTER_SHELF,
  STARTER_SHELF_PDFS,
  STARTER_SHELF_PUBLIC,
  shelfPack,
} from './humanode.ts';

describe('--games beside --starter-games: one /games/, never a second by case (client lead 2026-12-14)', () => {
  it('without the starter pack: Snake and the probe at the shared path /games/, lower-case', () => {
    expect(gamesPlan(false)).toEqual({
      folder: 'games',
      files: ['snake.html', 'sandbox-probe.html'],
    });
  });
  it('with it: no second Snake; the probe alone, at the shared path /dev/', () => {
    expect(gamesPlan(true)).toEqual({ folder: 'dev', files: ['sandbox-probe.html'] });
  });
  it('says where the probe is, and names no Snake it did not seed', () => {
    const text = gamesText({ folder: 'f', probe: 'p', besidePack: true });
    expect(text).toContain('at /dev/');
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

describe('the shelf’s PDF add-on, skipped: one line naming it and the launcher’s own options', () => {
  const dir = resolve(HUMANODE_CONTENT, '..', STARTER_SHELF_PDFS);
  const names = 'the-praxeology-of-privacy.pdf, 21-lessons.pdf, farewell-to-westphalia.pdf';
  // Never a chain call: a skip sends nothing and reads nothing (no chain is given).
  const noChain = undefined as never;
  const run = async (gateways: string[], sources?: () => Uint8Array) => {
    const lines: string[] = [];
    const out = await seedSourcedPack(noChain, dir, HUMANODE_NAMES, {
      gateways,
      say: (l) => lines.push(l),
      ...(sources ? { sources } : {}),
    });
    return { out, lines };
  };

  it('no --source-repo: names the add-on, its files and --source-repo, not seed:network', async () => {
    const { out, lines } = await run(['http://127.0.0.1:8080']);
    expect(out).toBeUndefined();
    expect(lines).toEqual([
      `3 files from efs-project/content skipped (the starter-shelf-pdfs pack): ${names}. Start the launcher with --source-repo efs-project/content=DIR to seed them.`,
    ]);
    expect(lines[0]).not.toContain('seed:network');
  });

  it('no gateway: names --ipfs-gateway too, and reads no repo even when one is given', async () => {
    let reads = 0;
    const none = await run([]);
    expect(none.lines).toEqual([
      `3 files from efs-project/content skipped (the starter-shelf-pdfs pack): ${names}. Start the launcher with --ipfs-gateway <origin> and --source-repo efs-project/content=DIR to seed them.`,
    ]);
    const withRepo = await run([], () => {
      reads++;
      return new Uint8Array();
    });
    expect(withRepo.out).toBeUndefined();
    expect(withRepo.lines).toEqual([
      `3 files from efs-project/content skipped (the starter-shelf-pdfs pack): ${names}. Start the launcher with --ipfs-gateway <origin> to seed them.`,
    ]);
    expect(reads).toBe(0);
  });

  it('with a checkout that lacks a file: the add-on fails as a whole before any chain call', async () => {
    await expect(
      run(['http://127.0.0.1:8080'], () => {
        throw new Error('not in this checkout');
      }),
    ).rejects.toThrow(/not in this checkout/);
  });

  it('the line itself: every repo named once, in the order first seen', () => {
    expect(
      sourcedSkippedLine(
        'p',
        [
          { name: 'a', source: { repo: 'x/one' } },
          { name: 'b', source: { repo: 'x/two' } },
          { name: 'c', source: { repo: 'x/one' } },
        ],
        { repo: true, gateway: false },
      ),
    ).toBe(
      '3 files from x/one, x/two skipped (the p pack): a, b, c. Start the launcher with --source-repo x/one=DIR and --source-repo x/two=DIR to seed them.',
    );
  });
});
