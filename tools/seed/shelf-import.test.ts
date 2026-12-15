import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSeed, rawCidOf } from './content.ts';
import {
  CLEARANCE,
  GAMES_PACK,
  GAMES_STAGE_1_PACK,
  rewriteLinks,
  SHELF_PACK,
  SHELF_PUBLIC_PACK,
  withNotice,
} from './shelf-import.ts';

const PACKS = resolve(import.meta.dirname, 'content');

describe('the starter shelf importer: links right on any deployment', () => {
  it('keeps https links and images, and their titles', () => {
    const md =
      'See [EFF](https://www.eff.org/x "t") and ![alt](https://example.org/a.png) <https://example.org/>.';
    expect(rewriteLinks(md, 'x')).toEqual({ text: md, unlinked: [] });
  });

  it('makes v1 app, http and in-page links their text', () => {
    const r = rewriteLinks(
      '[timeline](https://app.efs.eth.limo/explorer/history/timeline.md), [old](http://example.org/), [EVM](#evm), [v1](https://app.efs.eth.link/x) <http://example.org/>',
      'x',
    );
    expect(r.text).toBe('timeline, old, EVM, v1 http://example.org/');
    expect(r.unlinked).toHaveLength(5);
  });

  it('stops on anything it does not handle: never a guess', () => {
    for (const bad of [
      '[a](relative/path.md)',
      '[a](/history/)',
      '[a](ipfs://bafkrei)',
      '[a]: https://example.org/',
      '![a](images/x.png)',
      'Read it at https://app.efs.eth.limo/explorer/history/',
    ])
      expect(() => rewriteLinks(bad, 'x'), bad).toThrow(/^x: /);
  });
});

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest();

for (const pack of [SHELF_PACK, SHELF_PUBLIC_PACK, GAMES_PACK, GAMES_STAGE_1_PACK])
  describe(`the generated ${pack} pack`, () => {
    const dir = resolve(PACKS, pack);
    const seed = loadSeed(dir);
    const sources = readFileSync(resolve(dir, 'SOURCES.md'), 'utf8');

    it('loads through every seed check, every file external but one small SVG', () => {
      for (const s of seed.steps) if (s.do === 'file') expect(s.mediaType).toBe('image/svg+xml');
      expect(seed.steps.filter((s) => s.do === 'external').length).toBeGreaterThan(
        pack === GAMES_STAGE_1_PACK ? 1 : 10,
      );
    });

    it('names every file in SOURCES.md with its licence, sha256 and CID', () => {
      for (const s of seed.steps) {
        if (s.do !== 'external') continue;
        const bytes = seed.external.get(s.id);
        if (!bytes) throw new Error(`${s.id}: no bytes`);
        const row = sources.split('\n').find((l) => l.startsWith(`| ${s.file} |`));
        expect(row, s.file).toBeDefined();
        expect(row).toContain(`\`${sha(bytes).toString('hex')}\``);
        expect(row).toContain(`\`${rawCidOf(sha(bytes))}\``);
        expect(row?.split('|')[2]?.trim(), `${s.file} licence`).not.toBe('');
      }
    });

    it('holds no link a deployment cannot follow: https only', () => {
      for (const s of seed.steps) {
        if (s.do !== 'external' || s.mediaType !== 'text/markdown') continue;
        const text = new TextDecoder().decode(seed.external.get(s.id));
        expect(rewriteLinks(text, s.file).unlinked, s.file).toEqual([]);
      }
    });
  });

describe('the starter shelf (Codex, PM 2026-12-14)', () => {
  const seed = loadSeed(resolve(PACKS, SHELF_PACK));
  it('puts its README and the two samples at the shared root, and only there', () => {
    expect(seed.steps[0]).toMatchObject({ do: 'root' });
    const atRoot = seed.steps.filter((s) => 'in' in s && s.in === seed.steps[0]?.id);
    expect(atRoot.map((s) => ('name' in s ? s.name : ''))).toEqual([
      'README.md',
      'pale-blue-dot.png',
      'cypherpunks-manifesto.md',
    ]);
  });
  it('leaves out /standards, /whitepapers, collection.md and every link-only record', () => {
    const names = seed.steps.map((s) => ('file' in s ? s.file : 'text' in s ? s.text : ''));
    expect(names.some((n) => /standards|whitepapers|collection\.md|-record\.md$/.test(n))).toBe(
      false,
    );
  });
});

describe('the cypherpunk README override (client lead 2026-12-14)', () => {
  const dir = resolve(PACKS, SHELF_PACK);
  const page = readFileSync(resolve(dir, 'files/cypherpunk/README.md'), 'utf8');
  it('is the override, published as it is, and SOURCES.md says so', () => {
    expect(page).toBe(readFileSync(resolve(dir, 'overrides/cypherpunk/README.md'), 'utf8'));
    expect(readFileSync(resolve(dir, 'SOURCES.md'), 'utf8')).toMatch(
      /\| files\/cypherpunk\/README\.md \|[^\n]*written for the v2 pack, adapted from the catalog's README\.md at [0-9a-f]{40}/,
    );
  });
  it('claims nothing the shelf lacks: no PDFs, no link records, no "on chain" storage', () => {
    expect(page).not.toMatch(/PDF|link records|stored on chain/);
  });
});

describe('a v1 link to a file on the same shelf names the file (client lead 2026-12-14)', () => {
  const here = { word: 'history', names: new Set(['genesis-block.md', 'README.md']) };
  it('names a file the shelf holds, its README for the shelf itself, and nothing else', () => {
    const r = rewriteLinks(
      '[The genesis block](https://app.efs.eth.limo/explorer/history/genesis-block.md) · [History](https://app.efs.eth.limo/explorer/history) · [EIP-1559](https://app.efs.eth.limo/explorer/standards/eip-1559.md) · [Gone](https://app.efs.eth.limo/explorer/history/gone.md)',
      'x',
      here,
    );
    expect(r.text).toBe(
      'The genesis block (genesis-block.md in this folder) · History (README.md in this folder) · EIP-1559 · Gone',
    );
    expect(r.unlinked).toHaveLength(4);
  });
});

describe('the local shelves say only what is true in v2 (client lead 2026-12-14)', () => {
  const dir = resolve(PACKS, SHELF_PACK);
  const page = (f: string) => readFileSync(resolve(dir, 'files', f), 'utf8');
  it('/history/README.md is the list override: no table, every document named by its file', () => {
    const readme = page('history/README.md');
    expect(readme).toBe(readFileSync(resolve(dir, 'overrides/history/README.md'), 'utf8'));
    expect(readme).not.toMatch(/^\|/m);
    for (const f of [
      'timeline.md',
      'ethereum-now-going-public.md',
      'genesis-block.md',
      'eip-3675.md',
      'last-proof-of-work-block.md',
    ])
      expect(readme).toContain(`(${f}`);
    expect(readme).not.toMatch(/Whitepapers|Standards/);
  });
  it('drops the claims a v2 copy cannot keep', () => {
    expect(page('history/timeline.md')).not.toMatch(
      /links to the\s+original document stored on EFS/,
    );
    expect(page('history/timeline.md')).toContain('(genesis-block.md in this folder)');
    expect(page('history/devcon-0-recap.md')).not.toContain('Photos in this copy load from');
    expect(page('media/README.md')).not.toMatch(/stored on EFS|these files are stored on/);
    for (const f of [
      'critical-update-re-dao-vulnerability.md',
      'ethereum-launches.md',
      'ethereum-now-going-public.md',
      'mainnet-merge-announcement.md',
    ])
      expect(page(`history/${f}`), f).not.toContain('Links are as originally published;');
  });
  it('says in the games SOURCES when the games README becomes true', () => {
    expect(readFileSync(resolve(PACKS, GAMES_PACK, 'SOURCES.md'), 'utf8')).toMatch(
      /true once the client's HTML document player is on main/,
    );
  });
});

describe('the games, published in two stages (client lead 2026-12-14)', () => {
  const full = loadSeed(resolve(PACKS, GAMES_PACK));
  const stage1 = loadSeed(resolve(PACKS, GAMES_STAGE_1_PACK));
  it("stage 1 is the path, README.md, snake.html (at the root too) and the mark, byte for byte stage 2's", () => {
    expect(stage1.steps.map((s) => s.id)).toEqual([
      'g-shelf',
      'g-readme-md',
      'g-snake-html',
      'root',
      'root-snake-html',
      'g-mark',
    ]);
    for (const s of stage1.steps) {
      const twin = full.steps.find((x) => x.id === s.id);
      expect(twin, s.id).toEqual(s);
      if (s.do === 'external') expect(full.external.get(s.id)).toEqual(stage1.external.get(s.id));
    }
  });
  it('stage 2 is all 15 games and the README, every one on IPFS (and Snake at the root too)', () => {
    type External = Extract<(typeof full.steps)[number], { do: 'external' }>;
    const all = full.steps.filter((s): s is External => s.do === 'external');
    const ext = all.filter((s) => s.in !== 'root');
    expect(ext).toHaveLength(16);
    expect(all.filter((s) => s.in === 'root').map((s) => [s.name, s.locator])).toEqual([
      ['snake.html', all.find((s) => s.id === 'g-snake-html')?.locator],
    ]);
    expect(full.steps.filter((s) => s.do === 'file')).toEqual([]);
    expect(ext.filter((s) => s.mediaType === 'text/html')).toHaveLength(15);
  });
  it('the README is about the games (the UI explains EFS, PM 2026-12-14): credits, https links only, no v1 paths', () => {
    const readme = new TextDecoder().decode(full.external.get('g-readme-md'));
    expect(readme).toContain('## Credits');
    expect(readme).not.toMatch(/IPFS|SHA-256|on the chain|Preview/);
    expect(readme).not.toMatch(/app\.efs|explorer|sandboxed|right here/);
    expect(rewriteLinks(readme, 'README').unlinked).toEqual([]);
  });
  it('every games pack carries a NOTICE: cleared for public IPFS, not for a public chain', () => {
    for (const pack of [GAMES_PACK, GAMES_STAGE_1_PACK])
      expect(readFileSync(resolve(PACKS, pack, 'NOTICE'), 'utf8')).toContain(CLEARANCE);
    expect(CLEARANCE).toBe(
      'Cleared by the EFS owner on 2026-12-14 for pinning on public IPFS. Not cleared for publication on a public chain.',
    );
  });
});

describe('the MIT games carry their notice (client lead 2026-12-14)', () => {
  const full = loadSeed(resolve(PACKS, GAMES_PACK));
  const bytes = (name: string) =>
    full.external.get(`g-${name.toLowerCase().replace(/\./g, '-')}`) as Uint8Array;
  // Pinned: the README and 12 games are the bytes already on IPFS; the three MIT games whose
  // build dropped the notice moved once, to these; the README moved with pin list 6 (PM 2026-12-14).
  const PINNED = [
    ['README.md', 'bafkreigqadjidqrbizedgcvcylucvx3gw3mejqf2g7fxt2amlrhdujb24y'],
    ['snake.html', 'bafkreiearitxfztizwp4lwbxgf2bprg2bqf4m6rqhnteyffcswos76txiy'],
    ['tetris.html', 'bafkreiha63z55dpred4g62rxazmkoa74se7rapttmbg2wek5rlxhga7kle'],
    ['breakout.html', 'bafkreihdrmrq5yhjpeicxssyobmhoen2xuvnhpedbapkudf656xzd6ubj4'],
    ['block-dude.html', 'bafkreieabx2hkdogmm73uq2rtkvuard6e25pvwacnt3qqeirtllk3a7mbu'],
    ['helicopter.html', 'bafkreiglo4pei5pjyj6zg7epzyitlljbmp4wj4e4utpoeejjzktbrrmzuy'],
    ['puzzle-bobble.html', 'bafkreibx2ggfua4zupuhrbj4ydkrp4vifockjio76mu6n4ujqxd6xiusky'],
    ['doodle-jump.html', 'bafkreifz5rdmbcs5y7k2xpgzltnx277iax4dkdqonm4o4ara77xy5qiwjy'],
    ['sokoban.html', 'bafkreicyb6hsdc4wyx5rcuab7n4bggqz7a63i5gtnb2glc6w6rylwn6txq'],
    ['missile-command.html', 'bafkreicvdeaoi2wsafm46tyvgbacm7cnmqijhgt7bx5t2de5m5palgsec4'],
    ['frogger.html', 'bafkreier26qj2wjc7x2mzfallzuzh27vkvg7eosol76yqrqcdkyejuyqt4'],
    ['bomberman.html', 'bafkreidlhyhx4b6sfh323dcxlcjwoztkkrxr4ryqoooitxi22zjzycitlm'],
    ['pong.html', 'bafkreiamnpme3zouvgbemjeccoyfaniypxzfzt746kfqrx3hat7mfaruh4'],
    ['tiny-yurts.html', 'bafkreicmpqgy3nooiuwihzunbry5wqr465vy3y6aq4gzrdhy6kl4h7wzxy'],
    ['infernal-throne.html', 'bafkreibnoa6ysq4w3c3xszk5gujnehghzh53o3froqw3c5dh45hsj4hu4q'],
    ['dante.html', 'bafkreih6r6o7ms2gpwheqx3zzgthiaqoqbfijm2lz4bbnn4lavlrjjdfzi'],
  ] as const;
  it('every file is the pinned content address (each moves only with a new pin list)', () => {
    for (const [name, cid] of PINNED) {
      const b = bytes(name);
      expect(rawCidOf(createHash('sha256').update(b).digest()), name).toBe(cid);
    }
  });
  it('all four MIT games hold their upstream LICENSE text, verbatim', () => {
    const licence = (f: string) =>
      readFileSync(resolve(PACKS, GAMES_PACK, 'licences', f), 'utf8').replace(/\s+$/, '');
    const pong = readFileSync(resolve(PACKS, GAMES_PACK, 'files/games/pong.html'), 'utf8');
    expect(pong).toMatch(/Copyright \(c\) [^\n]*Jake Gordon[\s\S]*Permission is hereby granted/);
    for (const [name, f] of [
      ['tiny-yurts.html', 'tiny-yurts.LICENSE'],
      ['infernal-throne.html', 'infernal-throne.LICENSE'],
      ['dante.html', 'dante.LICENSE'],
    ] as const) {
      const text = new TextDecoder().decode(bytes(name));
      expect(text, name).toContain(`<!--\n${licence(f)}\n-->`);
      expect(text, name).toMatch(/copyright[\s\S]*permission is hereby granted/i);
    }
  });
  it('puts the notice after the doctype (never before it: quirks mode), a BOM first', () => {
    const e = (s: string) => new TextEncoder().encode(s);
    const d = (b: Uint8Array) => new TextDecoder('utf-8', { ignoreBOM: true }).decode(b);
    expect(d(withNotice(e('<!DOCTYPE html><html>x'), 'L\n'))).toBe(
      '<!DOCTYPE html><!--\nL\n--><html>x',
    );
    expect(d(withNotice(e('\uFEFF<!doctype html><p>'), 'L'))).toBe(
      '\uFEFF<!doctype html><!--\nL\n--><p>',
    );
    expect(d(withNotice(e('<html><head>'), 'L'))).toBe('<!--\nL\n--><html><head>');
    expect(() => withNotice(e('<p>'), 'a -- b')).toThrow();
  });
});

describe('the public cut of the shelf (client lead 2026-12-14)', () => {
  const full = loadSeed(resolve(PACKS, SHELF_PACK));
  const cut = loadSeed(resolve(PACKS, SHELF_PUBLIC_PACK));
  // The files to pin on public IPFS: pin list 3's 11 as pin list 6 replaced them (PM 2026-12-14,
  // before a public chain had them: the two READMEs rewritten, the nine texts formatted for
  // reading), and the root's sample picture (the same bytes as /media/pale-blue-dot.png). Their
  // bytes change only with a new pin list.
  const PIN_LIST_3 = [
    'bafkreidi2dydpjci3qez5cj3rs7u2mb77jfufcmqhr3e643rahlk25kv3u',
    'bafkreidksw5chjfxf4xcm7qgioie4kq23jgqbpsif4j5ykfa7jfdqp47bu',
    'bafkreib7ly7m3b44oucxnkafkduthgx3g3mtqoqyktb54ogi2fu5ywxgci',
    'bafkreie3t5k2cxphquj3wxo6z4c3imhx7ft4houfb4ez2rq2v74umbig7u',
    'bafkreiayb2p3dfvagi5z2jeslrepneu3gmwn5ec25726lyy54js24qd3ja',
    'bafkreibyjib7iu57p5vr6de5lgxtjzhgc6ocrrced3lqkn46vnubmtny7y',
    'bafkreih4zigwijpfvatdf4ddoio62pyaznaxvswyczmoydin3bo6tyecwu',
    'bafkreigj22frxuzvb4muae6csfbqm7mwirxq4jxfx6v6fv3fl6emxaxc44',
    'bafkreidss53l6pw5d4k6s2mzwtylsgrqaexmbjwto4ytfpe3mbwhzu7xni',
    'bafkreibif5nre5tqu2wcheszyua5sgkqowrlbihvo5uga4mbea6le4tszi',
    'bafkreigmqfahsaraajnmnfzs4hcyar2ffugotm3tdlkp72pf7xjzz5j224',
    'bafkreihaogk7maqyitupclnykv3fh2gafxhzrsa5hjmdhprd45spvavuoa',
  ];
  it('is the root and /cypherpunk/ only: exactly the 12 pinned files (one at two names), nothing else', () => {
    const ext = cut.steps.filter((s) => s.do === 'external');
    // The manifesto at the root is its shelf file's address again (no pin of its own).
    expect([...new Set(ext.map((s) => s.locator.replace('ipfs://', '')))].sort()).toEqual(
      [...PIN_LIST_3].sort(),
    );
    expect(ext).toHaveLength(13);
    expect(cut.steps.filter((s) => s.do === 'file')).toEqual([]);
    expect(cut.steps.filter((s) => s.do === 'path').map((s) => s.words)).toEqual([['cypherpunk']]);
    expect(cut.steps.filter((s) => s.do === 'mark').map((s) => s.words)).toEqual([['cypherpunk']]);
  });
  it("is step for step and byte for byte starter-shelf's, but for the root front page's name", () => {
    for (const s of cut.steps) {
      const twin = full.steps.find((x) => x.id === s.id);
      // The public root's front page is wiki.md (PM 2026-12-14, read on Testnet 5): the Wiki tab
      // takes wiki.md before README.md, and an account later in the site's view list already has a
      // wiki.md there. Same bytes, same address, same publisher as starter-shelf's README.md.
      if (s.id === 'root-readme') {
        expect(s).toMatchObject({ name: 'wiki.md' });
        expect(twin).toEqual({ ...s, name: 'README.md' });
      } else expect(twin, s.id).toEqual(s);
      if (s.do === 'external')
        expect(full.external.get(s.id), s.id).toEqual(cut.external.get(s.id));
    }
  });
  it('carries a NOTICE like every generated pack', () => {
    expect(readFileSync(resolve(PACKS, SHELF_PUBLIC_PACK, 'NOTICE'), 'utf8')).toContain(CLEARANCE);
  });
});
