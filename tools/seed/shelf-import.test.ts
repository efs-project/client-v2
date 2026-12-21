import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { inspectSeed, ipfsCidOf, loadSeed, rawCidOf } from './content.ts';
import {
  CLEARANCE,
  GAMES_PACK,
  GAMES_SOURCED_PACK,
  GAMES_STAGE_1_PACK,
  rewriteLinks,
  SHELF_PACK,
  SHELF_PDFS_PACK,
  SHELF_PUBLIC_PACK,
  SOURCED,
  SOURCED_GAMES,
  withNotice,
} from './shelf-import.ts';
import { gitSources, sourceRepos } from './source.ts';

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
        expect(row).toContain(`\`${ipfsCidOf(bytes)}\``);
        expect(row?.split('|')[2]?.trim(), `${s.file} licence`).not.toBe('');
      }
    });

    it("names every file's author, a catalog entry's `authors` joined when it has no `author`", () => {
      for (const row of sources.split('\n').filter((l) => l.startsWith('| files/')))
        expect(row.split('|')[3]?.trim(), row.split('|')[1]).not.toBe('');
      if (pack === SHELF_PACK)
        expect(
          sources.split('\n').find((l) => l.startsWith('| files/history/eip-3675.md |')),
        ).toContain('| Mikhail Kalinin, Danny Ryan, Vitalik Buterin |');
    });

    it('holds no link a deployment cannot follow: https only', () => {
      for (const s of seed.steps) {
        if (s.do !== 'external' || s.mediaType !== 'text/markdown') continue;
        const text = new TextDecoder().decode(seed.external.get(s.id));
        const file = s.file ?? s.source.path;
        expect(rewriteLinks(text, file).unlinked, file).toEqual([]);
      }
    });
  });

describe('the starter shelf (Codex, PM 2026-12-14)', () => {
  const seed = loadSeed(resolve(PACKS, SHELF_PACK));
  it('puts its front page (wiki.md) and the two samples at the shared root, and only there', () => {
    expect(seed.steps[0]).toMatchObject({ do: 'root' });
    const atRoot = seed.steps.filter((s) => 'in' in s && s.in === seed.steps[0]?.id);
    expect(atRoot.map((s) => [s.do, 'name' in s ? s.name : ''])).toEqual([
      ['external', 'wiki.md'],
      ['external', 'pale-blue-dot.png'],
      ['link', 'cypherpunks-manifesto.md'],
    ]);
    // The manifesto at the root is a link to the shelf's file (James 2026-12-14), not a copy.
    expect(atRoot.at(-1)).toMatchObject({ target: 'cp-cypherpunks-manifesto-full-md' });
  });
  it('publishes every front page as wiki.md (James 2026-12-14); its file keeps README.md', () => {
    for (const pack of [SHELF_PACK, SHELF_PUBLIC_PACK, GAMES_PACK, GAMES_STAGE_1_PACK]) {
      const steps = loadSeed(resolve(PACKS, pack)).steps;
      const named = (n: string) => steps.filter((s) => 'name' in s && s.name === n);
      expect(named('README.md'), pack).toEqual([]);
      for (const s of named('wiki.md'))
        expect(s.do === 'external' ? s.file : '', pack).toMatch(/(^|\/)README\.md$/);
      expect(named('wiki.md').length, pack).toBeGreaterThan(0);
    }
  });
  it("takes its root page from the import's input (the content repo's root/wiki.md): Join in last", () => {
    const page = new TextDecoder().decode(seed.external.get('root-readme'));
    expect(page).toMatch(
      /## Join in\n\n- \*\*Discord\*\*: .+\n- \*\*X\*\*: .+\n- \*\*GitHub\*\*: .+\n$/,
    );
    expect(page).toContain('(https://github.com/efs-project)');
  });
  it('leaves out /standards, /whitepapers, collection.md and every link-only record', () => {
    const names = seed.steps.map((s) => ('file' in s ? s.file : 'text' in s ? s.text : ''));
    expect(names.some((n) => /standards|whitepapers|collection\.md|-record\.md$/.test(n))).toBe(
      false,
    );
  });
});

describe('a re-import keeps the published pages: each override is the file it publishes (Issue 209)', () => {
  // The importer writes files/<shelf>/<name> from overrides/ or formatted/ (shelf-import.ts). A
  // published page edited by hand and not in its override comes back as the old text on the next
  // import, and its CID moves.
  const kept = (pack: string, from: string) => {
    const root = resolve(PACKS, pack, from);
    if (!existsSync(root)) return [];
    return readdirSync(root, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => relative(root, join(e.parentPath, e.name)));
  };
  it('in every pack that keeps them, byte for byte', () => {
    let n = 0;
    for (const pack of [SHELF_PACK, SHELF_PUBLIC_PACK, GAMES_PACK, GAMES_STAGE_1_PACK])
      for (const from of ['overrides', 'formatted'])
        for (const f of kept(pack, from)) {
          n++;
          expect(
            readFileSync(resolve(PACKS, pack, from, f)).equals(
              readFileSync(resolve(PACKS, pack, 'files', f)),
            ),
            `${pack}/${from}/${f}`,
          ).toBe(true);
        }
    expect(n).toBeGreaterThan(0);
  });
  it("and stage 1's games page is starter-games' override (it takes its overrides from there)", () => {
    expect(
      readFileSync(resolve(PACKS, GAMES_PACK, 'overrides/games/README.md')).equals(
        readFileSync(resolve(PACKS, GAMES_STAGE_1_PACK, 'files/games/README.md')),
      ),
    ).toBe(true);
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
  it("stage 1 is the path, the front page, tiny-yurts.html (linked at the root) and the mark, byte for byte stage 2's", () => {
    expect(stage1.steps.map((s) => s.id)).toEqual([
      'g-shelf',
      'g-readme-md',
      'g-tiny-yurts-html',
      'root',
      'root-tiny-yurts-html',
      'g-mark',
    ]);
    for (const s of stage1.steps) {
      const twin = full.steps.find((x) => x.id === s.id);
      expect(twin, s.id).toEqual(s);
      if (s.do === 'external') expect(full.external.get(s.id)).toEqual(stage1.external.get(s.id));
    }
  });
  it('stage 2 is all 15 games and the front page, every one on IPFS (and Tiny Yurts linked at the root)', () => {
    type External = Extract<(typeof full.steps)[number], { do: 'external' }>;
    const ext = full.steps.filter((s): s is External => s.do === 'external');
    expect(ext).toHaveLength(16);
    expect(ext.some((s) => s.in === 'root')).toBe(false);
    expect(full.steps.filter((s) => s.do === 'link')).toEqual([
      {
        id: 'root-tiny-yurts-html',
        by: 'a',
        do: 'link',
        in: 'root',
        name: 'tiny-yurts.html',
        target: 'g-tiny-yurts-html',
      },
    ]);
    // Snake stays on the shelf, not at the root and not in stage 1.
    expect(ext.find((s) => s.id === 'g-snake-html')).toMatchObject({ in: 'g-shelf' });
    expect(full.steps.filter((s) => s.do === 'file')).toEqual([]);
    expect(ext.filter((s) => s.mediaType === 'text/html')).toHaveLength(15);
  });
  it('the README is about the games (the UI explains EFS, PM 2026-12-14): true with one game or fifteen, https links only, no v1 paths', () => {
    const readme = new TextDecoder().decode(full.external.get('g-readme-md'));
    // PM 2026-12-15: a public chain may hold Tiny Yurts alone, so the page gives no count and
    // names only that game, with its author. The MIT games carry their own notice (below).
    expect(readme).toContain('Tiny Yurts');
    expect(readme).toContain('burntcustard');
    expect(readme).not.toMatch(/fifteen|snake|tetris|pong|dante/i);
    expect(new TextDecoder().decode(stage1.external.get('g-readme-md'))).toBe(readme);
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
    ['README.md', 'bafkreibv2jeycl72ewe2ndl6pd6fcxgtyhin5llkvlh3dm673u7te74kxy'],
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
    // The root page with Tiny Yurts and no counts (James 2026-12-14; PM 2026-12-15).
    'bafkreiak42alsrn5xabtsl6qjzroh4i7gnhm4ucgncn6a2qaymc22e2ydm',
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
  it('is the root and /cypherpunk/ only: exactly the 12 pinned files, and the root link', () => {
    const ext = cut.steps.filter((s) => s.do === 'external');
    expect(ext.map((s) => s.locator.replace('ipfs://', '')).sort()).toEqual([...PIN_LIST_3].sort());
    expect(cut.steps.filter((s) => s.do === 'link').map((s) => s.id)).toEqual([
      'root-cypherpunks-manifesto-md',
    ]);
    expect(cut.steps.filter((s) => s.do === 'file')).toEqual([]);
    expect(cut.steps.filter((s) => s.do === 'path').map((s) => s.words)).toEqual([['cypherpunk']]);
    expect(cut.steps.filter((s) => s.do === 'mark').map((s) => s.words)).toEqual([['cypherpunk']]);
  });
  it("is step for step and byte for byte starter-shelf's, so a full run after it sends nothing for them", () => {
    // Except the root's front page (PM 2026-12-17): the cut keeps the page Testnet 5 holds
    // (keepPublishedRoot), the full shelf carries the page with Join in. That step is the only one
    // that differs; a chain that got the cut gets the new page from root-community-links' edit.
    const differs = cut.steps.filter((s) => {
      const twin = full.steps.find((x) => x.id === s.id);
      return JSON.stringify(twin) !== JSON.stringify(s);
    });
    expect(differs.map((s) => s.id)).toEqual(['root-readme']);
    for (const s of cut.steps) {
      if (s.id === 'root-readme') continue;
      const twin = full.steps.find((x) => x.id === s.id);
      expect(twin, s.id).toEqual(s);
      // Byte for byte with Buffer.equals: toEqual on these typed arrays (627,231 bytes in all)
      // walked them element by element and took about 4.4 s of the test's 4.8 s.
      if (s.do === 'external')
        expect(
          Buffer.from(full.external.get(s.id) ?? []).equals(
            Buffer.from(cut.external.get(s.id) ?? []),
          ),
          s.id,
        ).toBe(true);
    }
  });
  it('carries a NOTICE like every generated pack', () => {
    expect(readFileSync(resolve(PACKS, SHELF_PUBLIC_PACK, 'NOTICE'), 'utf8')).toContain(CLEARANCE);
  });
});

describe('the public cut keeps the root page Testnet 5 holds (PM 2026-12-17)', () => {
  const seed = loadSeed(resolve(PACKS, SHELF_PUBLIC_PACK));
  it('carries the root page James approved, byte for byte (769 bytes: no counts of games or texts)', () => {
    const page = seed.external.get('root-readme') as Uint8Array;
    expect(page.length).toBe(769);
    expect(createHash('sha256').update(page).digest('hex')).toBe(
      '0ae680b945bdb803392fd04e62e3f11f334ece5046689be06a00c305ad13581b',
    );
    expect(seed.steps.find((s) => s.id === 'root-readme')).toMatchObject({
      locator: 'ipfs://bafkreiak42alsrn5xabtsl6qjzroh4i7gnhm4ucgncn6a2qaymc22e2ydm',
    });
    expect(new TextDecoder().decode(page)).toContain('tiny-yurts.html');
    expect(new TextDecoder().decode(page)).not.toContain('snake');
  });
});

describe('the PDF add-on (starter-shelf-pdfs): three files by source, beside the shelf', () => {
  const dir = resolve(PACKS, SHELF_PDFS_PACK);
  const raw = JSON.parse(readFileSync(join(dir, 'seed.json'), 'utf8')) as {
    steps: Record<string, unknown>[];
  };
  // Each file as the Content Lead confirmed it at SOURCED.commit (2026-12-20): bytes and root.
  const CONFIRMED: Record<string, [number, string]> = {
    'the-praxeology-of-privacy.pdf': [
      1815735,
      'bafybeiccur3apahvad42wb6a5cvvn3xhmzdbzvflq3j37xgkzke5bax6j4',
    ],
    'farewell-to-westphalia.pdf': [
      2276462,
      'bafybeiehacsnmlezyps364zqkwxjcmwismuow4xkjwuhdq2mi5pkkob7om',
    ],
    '21-lessons.pdf': [19286327, 'bafybeih7ily2ow2xtzahkju24ttucgqhhvmtrqq6rxg5z4ifwmbi72ahpm'],
  };

  it("holds the shelf's own /cypherpunk/ path step and the three sourced files: no front page, no mark", () => {
    const shelfPath = (pack: string) =>
      (
        JSON.parse(readFileSync(resolve(PACKS, pack, 'seed.json'), 'utf8')) as {
          steps: Record<string, unknown>[];
        }
      ).steps.find((s) => s.id === 'cp-shelf');
    const [first, ...files] = raw.steps;
    // The same id, curator and words as both shelf packs: on a chain with either, it sends nothing.
    expect(first).toEqual(shelfPath(SHELF_PACK));
    expect(first).toEqual(shelfPath(SHELF_PUBLIC_PACK));
    expect(files).toHaveLength(3);
    for (const f of files) {
      expect(Object.keys(f).sort()).toEqual(
        [
          'by',
          'do',
          'id',
          'in',
          'length',
          'locator',
          'mediaType',
          'name',
          'sha256',
          'source',
        ].sort(),
      );
      expect(f).toMatchObject({
        by: 'a',
        do: 'external',
        in: 'cp-shelf',
        mediaType: 'application/pdf',
      });
      const name = f.name as string;
      expect(f.source).toEqual({
        repo: SOURCED.repo,
        commit: SOURCED.commit,
        path: `${SOURCED.dataset}/${name}`,
      });
      const [length, cid] = CONFIRMED[name] ?? [];
      expect([f.length, f.locator], name).toEqual([length, `ipfs://${cid}`]);
    }
    expect(files.map((f) => f.name).sort()).toEqual(Object.keys(CONFIRMED).sort());
    const inspected = inspectSeed(dir);
    expect(inspected.unverified).toEqual(files.map((f) => f.id));
    expect(inspected.steps.map((s) => s.do)).toEqual(['path', 'external', 'external', 'external']);
  });

  it('is refused without a checkout of efs-project/content: never a partial proof', () => {
    expect(() => loadSeed(dir)).toThrow(/--source-repo efs-project\/content=DIR/);
  });

  it('carries its own credits: a SOURCES.md row and its NOTICE, local chains only', () => {
    const sources = readFileSync(join(dir, 'SOURCES.md'), 'utf8');
    for (const p of SOURCED.paths)
      expect(sources).toMatch(new RegExp(`^\\| ${p.replace(/[.]/g, '\\.')} \\|`, 'm'));
    expect(sources).toContain('Max Hillebrand');
    expect(sources).toContain('Jarrad Hope, Peter Ludlow');
    expect(readFileSync(join(dir, 'NOTICE'), 'utf8').split('\n')[2]).toBe(
      'Cleared for local chains only: not for public IPFS and not for any public chain.',
    );
    expect(existsSync(join(dir, 'files'))).toBe(false);
  });

  it('commits no PDF bytes, and neither shelf pack names a PDF', () => {
    const all = readdirSync(PACKS, { recursive: true, withFileTypes: true }).filter((e) =>
      e.isFile(),
    );
    expect(all.filter((e) => e.name.toLowerCase().endsWith('.pdf'))).toEqual([]);
    for (const e of all)
      expect(
        readFileSync(join(e.parentPath, e.name)).subarray(0, 5).toString('latin1'),
        e.name,
      ).not.toBe('%PDF-');
    for (const pack of [SHELF_PACK, SHELF_PUBLIC_PACK])
      for (const s of loadSeed(resolve(PACKS, pack)).steps) {
        expect(s.do === 'external' && s.mediaType === 'application/pdf', s.id).toBe(false);
        expect(s.do === 'external' && s.source !== undefined, s.id).toBe(false);
      }
  });

  it("leaves both shelf packs as they were: main's digests", () => {
    expect(inspectSeed(resolve(PACKS, SHELF_PACK)).digest).toBe(
      '5baf29f5ed952ed0fe0bd141ce4224f87e4a786371d2285ac7f4dcf5dc3e3bec',
    );
    expect(inspectSeed(resolve(PACKS, SHELF_PUBLIC_PACK)).digest).toBe(
      'b9ba8e57cb2ea3830cb502a5b0f57cfa4cc558bc163608295b55ea8af207a8ec',
    );
  });

  // Needs this computer's checkout of efs-project/content (EFS_CONTENT_CHECKOUT=DIR): CI has none.
  it.runIf(process.env.EFS_CONTENT_CHECKOUT)(
    'with a checkout: every file proven, and the digest is the declared one',
    () => {
      const sources = gitSources(
        sourceRepos([`${SOURCED.repo}=${process.env.EFS_CONTENT_CHECKOUT}`]),
      );
      const seed = loadSeed(dir, undefined, { sources });
      expect(seed.digest).toBe(inspectSeed(dir).digest);
      expect(seed.steps.filter((s) => s.do === 'external')).toHaveLength(3);
    },
  );
});

describe("the games' add-on (starter-games-sourced): Lunatic Fringe by source, beside the games", () => {
  const dir = resolve(PACKS, GAMES_SOURCED_PACK);
  const raw = JSON.parse(readFileSync(join(dir, 'seed.json'), 'utf8')) as {
    steps: Record<string, unknown>[];
  };
  const GAME = 'datasets/web-games/lunatic-fringe.html';
  const SHA = 'c5b821c035fee1ec632a521853f3c6b9dc38e9b19515ac98962fc3e6aeed21ea';

  it("holds starter-games' own /games/ path step and the one sourced game: no front page, no mark", () => {
    const [first, ...files] = raw.steps;
    const gamesPath = (pack: string) =>
      (
        JSON.parse(readFileSync(resolve(PACKS, pack, 'seed.json'), 'utf8')) as {
          steps: Record<string, unknown>[];
        }
      ).steps.find((s) => s.id === 'g-shelf');
    // The same id, curator and words as the games packs: on a chain with them, it sends nothing.
    expect(first).toEqual(gamesPath(GAMES_PACK));
    expect(first).toEqual(gamesPath(GAMES_STAGE_1_PACK));
    // As the Content Lead built it at content 00c8c822 (1,418,653 bytes), and its root as the PM
    // computed it with Kubo 0.43.1 from the same bytes (efs-seed-unixfs/1's add flags).
    expect(files).toEqual([
      {
        id: 'g-lunatic-fringe-html',
        by: 'a',
        do: 'external',
        in: 'g-shelf',
        name: 'lunatic-fringe.html',
        mediaType: 'text/html',
        source: { repo: SOURCED_GAMES.repo, commit: SOURCED_GAMES.commit, path: GAME },
        length: 1418653,
        sha256: `0x${SHA}`,
        locator: 'ipfs://bafybeiag5bcslk6cpfopylskwpfqv7wuunutcr4ptas2lqek47seqizbmi',
      },
    ]);
    const inspected = inspectSeed(dir);
    expect(inspected.unverified).toEqual(['g-lunatic-fringe-html']);
    expect(inspected.steps.map((s) => s.do)).toEqual(['path', 'external']);
  });

  it('is refused without a checkout of efs-project/content: never a partial proof', () => {
    expect(() => loadSeed(dir)).toThrow(/--source-repo efs-project\/content=DIR/);
  });

  it('carries its own credits: its authors, its licence for the code, where the art is described, local chains only', () => {
    const sources = readFileSync(join(dir, 'SOURCES.md'), 'utf8');
    expect(sources).toMatch(new RegExp(`^\\| ${GAME.replace(/[.]/g, '\\.')} \\|`, 'm'));
    expect(sources).toContain('James Carnley, Lucas Riutzel, schwal10');
    expect(sources).toContain(
      '[GNU AGPL 3.0 or later](https://www.gnu.org/licenses/agpl-3.0.html)',
    );
    expect(sources).toContain("The AGPL covers the game's code.");
    expect(sources).toContain('datasets/web-games/SOURCES.md');
    expect(sources).toMatch(
      /^## Changes\n\n- datasets\/web-games\/lunatic-fringe\.html: Version 4\.0 built/m,
    );
    expect(sources).not.toContain('## Left out');
    expect(readFileSync(join(dir, 'NOTICE'), 'utf8').split('\n')[2]).toBe(
      'Cleared for local chains only: not for any public chain.',
    );
    expect(existsSync(join(dir, 'files'))).toBe(false);
  });

  it('commits no copy of the game, and starter-games does not name it', () => {
    const all = readdirSync(PACKS, { recursive: true, withFileTypes: true }).filter((e) =>
      e.isFile(),
    );
    expect(all.filter((e) => e.name.toLowerCase().startsWith('lunatic'))).toEqual([]);
    for (const e of all)
      expect(
        createHash('sha256')
          .update(readFileSync(join(e.parentPath, e.name)))
          .digest('hex'),
        e.name,
      ).not.toBe(SHA);
    for (const pack of [GAMES_PACK, GAMES_STAGE_1_PACK])
      for (const s of loadSeed(resolve(PACKS, pack)).steps) {
        expect(s.do === 'external' && s.source !== undefined, s.id).toBe(false);
        expect('name' in s && s.name === 'lunatic-fringe.html', s.id).toBe(false);
      }
  });

  // Needs this computer's checkout of efs-project/content (EFS_CONTENT_CHECKOUT=DIR): CI has none.
  it.runIf(process.env.EFS_CONTENT_CHECKOUT)(
    'with a checkout: the game proven, and the digest is the declared one',
    () => {
      const sources = gitSources(
        sourceRepos([`${SOURCED_GAMES.repo}=${process.env.EFS_CONTENT_CHECKOUT}`]),
      );
      const seed = loadSeed(dir, undefined, { sources });
      expect(seed.digest).toBe(inspectSeed(dir).digest);
      expect(seed.steps.filter((s) => s.do === 'external')).toHaveLength(1);
    },
  );
});
