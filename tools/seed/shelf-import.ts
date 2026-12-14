// The starter shelf importer: turns the EFS content catalog (efs-project/content, a checkout or an
// extracted archive at a pinned commit) into seed packs, committed beside the others:
//
//   tools/seed/content/starter-shelf/  the shared root's front page and the /cypherpunk/,
//                                      /history/ and /media/ shelves (the launcher seeds it)
//   tools/seed/content/starter-shelf-public/  its public cut: the root and /cypherpunk/ only
//   tools/seed/content/starter-games/  the /games/ shelf: single-file HTML games (not seeded by
//                                      default: --starter-games)
//
//   node tools/seed/shelf-import.ts --from <content folder> --commit <40-hex sha>
//
// Every file is a file from the catalog (or, for the root's README.md, a page written for the
// pack: files/README.md, kept as it is). Only entries the catalog marks deployable go in: an
// entry's own redistributionStatus where it has one, else its dataset's catalog status. Every
// text, picture and page is external (IPFS): its record holds the address, length and sha256, and
// the seed proves the CID is these bytes (content.ts). A file that cannot be one raw block (over
// MAX_EXTERNAL) is left out and listed in SOURCES.md.
//
// Links. A page's links must work wherever its pinned bytes are read: on a local chain and on a
// public one alike. So only https links stay links. An EFS object link names a subject on one
// deployment, made by one writer with a random salt, so no fixed bytes can hold one that is right
// on both; links into the v1 app (app.efs.eth.*), http links and in-page (#) links become their
// text. Anything else stops the import (rewriteLinks).
//
// Nothing here touches a network or a chain: it reads files and writes files.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { externalTextProblem, MAX_EXTERNAL, rawCidOf } from './content.ts';

/** The v1 app's hosts: a link into them names a v1 place, not one on this deployment. */
const V1_APP = /^https:\/\/app\.efs\.eth\.(limo|link)(\/|$)/i;

export interface Rewritten {
  readonly text: string;
  /** The links that became their text, in order. */
  readonly unlinked: readonly string[];
}

/** The shelf a page is in: a v1 link to one of its files names that file instead. */
export interface Here {
  /** The shelf's path word (`history`): v1 linked it as /explorer/<word>/<name>. */
  readonly word: string;
  /** The names of the files the pack puts on this shelf. */
  readonly names: ReadonlySet<string>;
}

/**
 * A v1 app link's text, made true in the v2 pack: where it pointed at a file this shelf holds,
 * the label names the file ("Read the post (ethereum-now-going-public.md in this folder)"); a link
 * to the shelf itself names its README.md. Anything else is the label alone.
 */
function v1Label(label: string, url: string, here: Here | undefined): string {
  if (!here) return label;
  const path = new URL(url).pathname.replace(/\/+$/, '');
  const prefix = `/explorer/${here.word}`;
  const name =
    path === prefix
      ? 'README.md'
      : path.startsWith(`${prefix}/`)
        ? path.slice(prefix.length + 1)
        : '';
  return name && here.names.has(name) ? `${label} (${name} in this folder)` : label;
}

/**
 * A Markdown page's links, made right for any deployment: https links stay (images too: the
 * client shows an image's alt text and loads nothing); a v1 app link, an http link or an in-page
 * (#) link becomes its text. A link of any other form, a reference definition, or a v1 app
 * address outside a link throws: the importer never guesses.
 */
export function rewriteLinks(source: string, where: string, here?: Here): Rewritten {
  const unlinked: string[] = [];
  if (/^ {0,3}\[[^\]]+\]:\s/m.test(source))
    throw new Error(`${where}: a reference link definition (not handled)`);
  let text = source.replace(
    /(!?)\[([^\]\n]*)\]\(([^)\s]+)(\s+"[^"\n]*")?\)/g,
    (whole, bang: string, label: string, url: string) => {
      if (/^https:\/\//i.test(url) && !V1_APP.test(url)) return whole;
      if (bang) throw new Error(`${where}: an image that is not an https address: ${url}`);
      if (V1_APP.test(url)) {
        unlinked.push(url);
        return v1Label(label, url, here);
      }
      if (/^http:\/\//i.test(url) || url.startsWith('#')) {
        unlinked.push(url);
        return label;
      }
      throw new Error(
        `${where}: a link that is neither https nor one the importer unlinks: ${url}`,
      );
    },
  );
  text = text.replace(/<(https?:\/\/[^>\s]+)>/g, (whole, url: string) => {
    if (/^https:\/\//i.test(url) && !V1_APP.test(url)) return whole;
    unlinked.push(url);
    return url;
  });
  if (/app\.efs\.eth\.(limo|link)/i.test(text.replace(/\]\(https:[^)]*\)/g, '')))
    throw new Error(`${where}: a v1 app address outside a link (not handled)`);
  return { text, unlinked };
}

interface Entry {
  readonly path: string;
  readonly name?: string;
  readonly title?: string;
  readonly contentType?: string;
  readonly license?: string;
  readonly author?: string;
  readonly source?: string;
  readonly redistributionStatus?: string;
  /** The entry's about-card (another entry's path): it goes only where the entry goes. */
  readonly aboutCard?: string;
}
interface Manifest {
  readonly anchorPath: string;
  readonly defaults?: { readonly contentType?: string; readonly license?: string };
  readonly files: readonly Entry[];
}
interface Catalog {
  readonly datasets: readonly { id: string; path: string; status?: string }[];
}

/** A shelf: a catalog dataset, the shared path it goes at, and its step-id prefix. */
interface Shelf {
  readonly dataset: string;
  readonly words: readonly [string];
  readonly prefix: string;
}

const TEXT_TYPES = new Set(['text/markdown', 'text/html']);
const PICTURE_TYPES = new Set(['image/png', 'image/jpeg']);
/** A small SVG goes on the ledger as a file step: external SVG is not in content.ts on main. */
const LEDGER_SVG_MAX = 16 * 1024;

/**
 * Catalog files the packs leave out on purpose, with the reason (SOURCES.md lists them).
 * collection.md lists works that are not on the shelf.
 */
const EXCLUDED: Record<string, string> = {
  'datasets/cypherpunk-canon/collection.md':
    'lists works that are not on this shelf (client lead, 2026-12-14): left out until a v2 list of only what is present',
};

/**
 * Sentences that are not true in the v2 pack, corrected in place: each `old` must occur exactly
 * once in the page after its links are rewritten, or the import stops. A page that needs more than
 * a sentence gets an override instead.
 */
const LINKS_AS_PUBLISHED = [
  'Links are as originally published; some no longer work.',
  'Its https links are as originally published, and some no longer work; its other links are shown as plain text.',
] as const;

const PATCHES: Record<string, readonly (readonly [string, string])[]> = {
  // Posts whose http or v1 links the importer made text: their header no longer says all links
  // are as published.
  'datasets/history/critical-update-re-dao-vulnerability.md': [LINKS_AS_PUBLISHED],
  'datasets/history/ethereum-launches.md': [LINKS_AS_PUBLISHED],
  'datasets/history/ethereum-now-going-public.md': [LINKS_AS_PUBLISHED],
  'datasets/history/mainnet-merge-announcement.md': [LINKS_AS_PUBLISHED],
  // The client shows an image's alt text and loads nothing.
  'datasets/history/devcon-0-recap.md': [
    [
      'Photos in this copy load from blog.ethereum.org.',
      "This app shows each photo's caption in its place; the photos are on blog.ethereum.org.",
    ],
  ],
  // The files are on IPFS with their records on whichever chain the pack is seeded on.
  'datasets/media/README.md': [
    ['A small set of images stored on EFS,', 'A small set of images published on EFS,'],
    ['The logo of the network these files are stored on,', 'The logo of the Ethereum network,'],
  ],
  'datasets/history/timeline.md': [
    [
      'Each entry links to the\noriginal document stored on EFS where there is one.',
      "Where an entry's\ndocument is in this folder, the entry names its file; the other names refer to documents not\nstored here.",
    ],
  ],
};

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest();
const hex = (b: Uint8Array) => sha(b).toString('hex');
const cidOf = (b: Uint8Array) => rawCidOf(sha(b));

/** One row of SOURCES.md, one line of the pin list. */
interface Row {
  readonly repoPath: string;
  readonly step: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly cid?: string;
  readonly from: string;
  readonly sourceSha256?: string;
  readonly license: string;
  readonly author: string;
  readonly source: string;
  readonly change: string;
}
interface Left {
  readonly from: string;
  readonly why: string;
}

/** Builds one pack in `out` from `shelves`; returns its rows and what it left out. */
function buildPack(
  content: string,
  commit: string,
  out: string,
  shelves: readonly Shelf[],
  about: string,
  withRoot: boolean,
  opts: {
    /** Only these catalog files (by name); the rest are not this pack's (a staged pack). */
    readonly pick?: ReadonlySet<string>;
    /** Where the pack's overrides live (another pack's, for a staged pack); default its own. */
    readonly overrides?: string;
    /** The pack whose files/README.md is the root's front page (a cut of it); default its own. */
    readonly rootFrom?: string;
  } = {},
): { rows: Row[]; left: Left[]; games: { label: string; target: string }[] } {
  const catalog = JSON.parse(readFileSync(join(content, 'catalog.json'), 'utf8')) as Catalog;
  const rows: Row[] = [];
  const left: Left[] = [];
  const steps: Record<string, unknown>[] = [];
  const files = join(out, 'files');
  const keep = withRoot
    ? readFileSync(join(opts.rootFrom ?? out, 'files', 'README.md'))
    : undefined;
  rmSync(files, { recursive: true, force: true });
  const write = (rel: string, bytes: Uint8Array) => {
    const at = join(out, rel);
    mkdirSync(dirname(at), { recursive: true });
    writeFileSync(at, bytes);
  };

  if (withRoot && keep) {
    const problem = externalTextProblem(keep);
    if (problem) throw new Error(`files/README.md: ${problem}`);
    write('files/README.md', keep);
    steps.push({ id: 'root', by: 'a', do: 'root' });
    steps.push({
      id: 'root-readme',
      by: 'a',
      do: 'external',
      in: 'root',
      name: 'README.md',
      mediaType: 'text/markdown',
      file: 'files/README.md',
      locator: `ipfs://${cidOf(keep)}`,
    });
    rows.push({
      repoPath: 'files/README.md',
      step: 'root-readme',
      bytes: keep.length,
      sha256: hex(keep),
      cid: cidOf(keep),
      from: '(written for the v2 pack)',
      license: "the repository's licence (MIT)",
      author: 'EFS contributors',
      source: '',
      change: 'written for the v2 pack',
    });
  }

  const marks: Record<string, unknown>[] = [];
  /** The pack's HTML games, as poll choices: each one's step, labelled with its catalog title. */
  const games: { label: string; target: string }[] = [];
  for (const shelf of shelves) {
    const ds = catalog.datasets.find((d) => d.id === shelf.dataset);
    if (!ds) throw new Error(`catalog: no dataset ${shelf.dataset}`);
    const base = join(content, ds.path);
    const m = JSON.parse(readFileSync(join(base, 'manifest.json'), 'utf8')) as Manifest;
    if (m.anchorPath !== `/${shelf.words[0]}`)
      throw new Error(`${ds.id}: anchorPath ${m.anchorPath}, expected /${shelf.words[0]}`);
    const pathStep = `${shelf.prefix}shelf`;
    steps.push({ id: pathStep, by: 'a', do: 'path', words: [...shelf.words] });
    // An about-card describes its entry: a card whose entry is left out is left out with it.
    const cardOf = new Map(
      m.files.flatMap((f) => (f.aboutCard ? [[f.aboutCard, f.path] as const] : [])),
    );
    // The files this shelf will hold, so a v1 link to one of them can name it (v1Label).
    const carried = (f: Entry) => {
      const type = f.contentType ?? m.defaults?.contentType ?? '';
      return (
        (f.redistributionStatus ?? ds.status) === 'deployable' &&
        !EXCLUDED[`${ds.path}/${f.path}`] &&
        (TEXT_TYPES.has(type) || PICTURE_TYPES.has(type) || type === 'image/svg+xml')
      );
    };
    const here: Here = {
      word: shelf.words[0],
      names: new Set(m.files.filter(carried).map((f) => f.name ?? f.path)),
    };
    const leftOut = new Set<string>();
    const leave = (f: Entry, from: string, why: string) => {
      leftOut.add(f.path);
      left.push({ from, why });
    };
    for (const f of m.files) {
      if (opts.pick && !opts.pick.has(f.name ?? f.path)) continue;
      const from = `${ds.path}/${f.path}`;
      const status = f.redistributionStatus ?? ds.status;
      if (status !== 'deployable') {
        leave(f, from, `not deployable (${status ?? 'no status'})`);
        continue;
      }
      const excluded = EXCLUDED[from];
      if (excluded) {
        leave(f, from, excluded);
        continue;
      }
      const subject = cardOf.get(f.path);
      if (
        subject !== undefined &&
        (leftOut.has(subject) || !m.files.some((g) => g.path === subject))
      ) {
        leave(f, from, `the about-card of ${subject}, which is left out`);
        continue;
      }
      const type = f.contentType ?? m.defaults?.contentType ?? '';
      const raw = new Uint8Array(readFileSync(join(base, f.path)));
      const name = f.name ?? f.path;
      // The whole name, its extension too: a picture and its about-card share a stem.
      const id = `${shelf.prefix}${name.toLowerCase()}`.replace(/[^a-z0-9-]/g, '-');
      if (id.length > 64) throw new Error(`${from}: step id ${id} is over 64 characters`);
      const rel = `files/${shelf.words[0]}/${name}`;
      let bytes = raw;
      let change = 'verbatim';
      // An override (overrides/<path>/<name>, kept in the pack) replaces a catalog page whose text
      // is wrong for this pack: written for the v2 pack, adapted from the catalog's page.
      const override = join(opts.overrides ?? out, 'overrides', shelf.words[0], name);
      if (existsSync(override)) {
        bytes = new Uint8Array(readFileSync(override));
        const problem = externalTextProblem(bytes);
        if (problem) throw new Error(`${override}: ${problem}`);
        if (rewriteLinks(new TextDecoder().decode(bytes), override).unlinked.length)
          throw new Error(`${override}: an override holds only https links`);
        change = `written for the v2 pack, adapted from the catalog's ${name} at ${commit}`;
      } else if (type === 'text/markdown') {
        const problem = externalTextProblem(raw);
        if (problem) throw new Error(`${from}: ${problem}`);
        const r = rewriteLinks(new TextDecoder().decode(raw), from, here);
        let text = r.text;
        const patches = PATCHES[from] ?? [];
        for (const [old, now] of patches) {
          if (text.split(old).length !== 2)
            throw new Error(`${from}: the patch text is not there once: ${old}`);
          text = text.replace(old, () => now);
        }
        bytes = new TextEncoder().encode(text);
        const changes = [
          ...(r.unlinked.length
            ? [`${r.unlinked.length} link${r.unlinked.length === 1 ? '' : 's'} made text`]
            : []),
          ...(patches.length
            ? [`${patches.length} sentence${patches.length === 1 ? '' : 's'} corrected for v2`]
            : []),
        ];
        if (changes.length) change = changes.join('; ');
      } else if (type === 'text/html') {
        // A game is published byte for byte (its notices stay as they are): one that fails the
        // exact-text check is left out, never edited.
        const problem = externalTextProblem(raw, 'allow');
        if (problem) {
          leave(f, from, `${problem}: games are published unedited`);
          continue;
        }
      }
      const license = f.license ?? m.defaults?.license ?? 'NOASSERTION';
      if (type === 'image/svg+xml' && bytes.length <= LEDGER_SVG_MAX) {
        write(rel, bytes);
        steps.push({ id, by: 'a', do: 'file', in: pathStep, name, text: rel, mediaType: type });
      } else if (TEXT_TYPES.has(type) || PICTURE_TYPES.has(type)) {
        if (bytes.length > MAX_EXTERNAL) {
          leave(f, from, `${bytes.length} bytes: over one raw IPFS block (${MAX_EXTERNAL})`);
          continue;
        }
        write(rel, bytes);
        steps.push({
          id,
          by: 'a',
          do: 'external',
          in: pathStep,
          name,
          mediaType: type,
          file: rel,
          locator: `ipfs://${cidOf(bytes)}`,
        });
      } else {
        leave(
          f,
          from,
          `${type || 'no type'} of ${raw.length} bytes: the pack carries Markdown, HTML, PNG, JPEG and small SVG only (and one IPFS block holds at most ${MAX_EXTERNAL})`,
        );
        continue;
      }
      if (type === 'text/html' && steps.at(-1)?.id === id)
        games.push({ label: f.title ?? name, target: id });
      rows.push({
        repoPath: rel,
        step: id,
        bytes: bytes.length,
        sha256: hex(bytes),
        ...(steps.at(-1)?.do === 'external' ? { cid: cidOf(bytes) } : {}),
        from,
        sourceSha256: hex(raw),
        license,
        author: existsSync(override) ? 'EFS contributors' : (f.author ?? ''),
        source: f.source ?? '',
        change,
      });
    }
    marks.push({ id: `${shelf.prefix}mark`, by: 'a', do: 'mark', words: [...shelf.words] });
  }
  steps.push(...marks);

  const seed = {
    schema: 'efs-seed/1',
    about,
    curators: { a: { name: 'Editor A' }, b: { name: 'Editor B' } },
    steps,
  };
  writeFileSync(join(out, 'seed.json'), `${JSON.stringify(seed, null, 2)}\n`);
  const packName = out.split(/[\\/]/).at(-1) ?? '';
  writeFileSync(join(out, 'SOURCES.md'), sources(commit, rows, left, NOTES[packName] ?? []));
  writeFileSync(join(out, 'NOTICE'), notice(out, commit));
  return { rows, left, games };
}

/**
 * A pack that extends `base` with one poll in its shelf (`in`): no files of its own, so nothing
 * here can change a pinned byte. Its steps after the base's are only this poll.
 */
function pollPack(out: string, base: string, about: string, poll: Record<string, unknown>): void {
  mkdirSync(out, { recursive: true });
  const seed = { schema: 'efs-seed/1', about, extends: base, steps: [poll] };
  writeFileSync(join(out, 'seed.json'), `${JSON.stringify(seed, null, 2)}\n`);
}

/**
 * The pack's NOTICE: whose its files are. Not one of the pinned files, so changing its clearance
 * line moves no CID. The line changes only on the EFS owner's yes (CLEARANCE).
 */
export const CLEARANCE =
  'Cleared by the EFS owner on 2026-12-14 for pinning on public IPFS. Not cleared for publication on a public chain.';

function notice(out: string, commit: string): string {
  const pack = out.split(/[\\/]/).at(-1);
  return [
    `Third-party files in the ${pack} seed pack`,
    '',
    CLEARANCE,
    '',
    `The files under files/ come from the EFS content catalog (efs-project/content) at commit`,
    `${commit}, except those SOURCES.md marks "written for the v2 pack". They belong to their`,
    "authors and owners and are not covered by this repository's licence: each one's licence as",
    'the catalog records it, its author and where it came from are in SOURCES.md. EFS stores',
    'copies and does not relicense them. The files written for the v2 pack are under the',
    "repository's licence (MIT).",
    '',
  ].join('\n');
}

const cell = (s: string) => s.replace(/\|/g, '\\|').replace(/\n/g, ' ');

/** Per-pack notes for SOURCES.md: what a page says that is not true yet, and when it will be. */
const NOTES: Record<string, readonly string[]> = {
  'starter-games': [
    'files/games/README.md (written for the v2 pack) says a game opens in the Preview and runs there',
    "in a sealed frame. That is true once the client's HTML document player is on main; without it",
    'a seeded game shows as a file. The launcher seeds this pack only with --starter-games.',
    '',
    'Publishing it is staged: first starter-games-stage-1 (the /games/ path, README.md, snake.html',
    'and the mark), then this whole pack. On the second run the engine finds README.md and',
    'snake.html already published by the same editor with the same bytes and sends nothing for them',
    '(the chain is the record, engine.ts); only the other 14 games are sent.',
  ],
  'starter-shelf-public': [
    "The public cut of the starter shelf: the shared root's README.md and /cypherpunk/, the 11",
    'files pinned on public IPFS (pin list 3), byte for byte and step for step the ones in',
    'starter-shelf, from the same catalog commit and the same overrides. /history/ and /media/ stay',
    'in starter-shelf only (the local demo). A run of starter-shelf after this one sends nothing for',
    'these files.',
  ],
  'starter-games-stage-1': [
    'Stage 1 of publishing the games: the /games/ path, README.md, snake.html and the mark, from the',
    'same catalog commit and the same README override as starter-games (its stage 2). Each file is',
    'byte for byte the one in starter-games, so stage 2 sends nothing for them.',
  ],
};

function sources(
  commit: string,
  rows: readonly Row[],
  left: readonly Left[],
  notes: readonly string[] = [],
): string {
  const lines = [
    '# Sources (generated by tools/seed/shelf-import.ts; do not edit)',
    '',
    `Imported from the EFS content catalog (efs-project/content) at commit \`${commit}\`.`,
    'Each text belongs to its author. EFS stores copies and does not relicense them. A licence',
    "below is the catalog's: NOASSERTION means the source states none; such a text is here by",
    "the EFS owner's decision of 2026-10-27, recorded in the catalog. A file whose change is",
    '"N links made text" is the catalog file with those links (v1 app, http or in-page links)',
    'replaced by their text; where a v1 link pointed at a file on the same shelf, its text names',
    'that file ("(genesis-block.md in this folder)"). "N sentences corrected for v2" means those',
    'sentences (PATCHES in the importer) were changed to say what is true in the v2 pack. Nothing',
    "else in such a file changed. `source sha256` is the catalog file's;",
    '`sha256` and `CID` are the bytes this pack publishes (CIDv1, raw leaves, one block).',
    '',
    '| file | licence | author | source | change | bytes | sha256 | CID | source sha256 |',
    '|---|---|---|---|---|---:|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${cell(r.repoPath)} | ${cell(r.license)} | ${cell(r.author)} | ${cell(r.source)} | ${cell(r.change)} | ${r.bytes} | \`${r.sha256}\` | ${r.cid ? `\`${r.cid}\`` : 'on the ledger'} | ${r.sourceSha256 ? `\`${r.sourceSha256}\`` : ''} |`,
    ),
    '',
    ...(notes.length ? ['## Notes', '', ...notes, ''] : []),
    '## Left out',
    '',
    ...(left.length ? left.map((l) => `- \`${l.from}\`: ${l.why}`) : ['Nothing.']),
    '',
  ];
  return lines.join('\n');
}

export const SHELF_PACK = 'starter-shelf';
/** The public cut of the shelf: the root and /cypherpunk/ only (the 11 pinned files). */
export const SHELF_PUBLIC_PACK = 'starter-shelf-public';
export const GAMES_PACK = 'starter-games';
/** Stage 1 of publishing the games: README.md and snake.html (stage 2 is GAMES_PACK). */
export const GAMES_STAGE_1_PACK = 'starter-games-stage-1';
/** /games/'s featured poll, local: a TEST gate, no votes (the launcher's --starter-games). */
export const GAMES_POLL_PACK = 'starter-games-poll';
/** /games/'s featured poll on the public chain: counted on 5234, as the library's polls. */
export const GAMES_POLL_LIVE_PACK = 'starter-games-poll-live';
export const GAMES_POLL_QUESTION = 'Which game goes first?';

function main(): void {
  const { values } = parseArgs({
    options: { from: { type: 'string' }, commit: { type: 'string' } },
  });
  if (!values.from || !/^[0-9a-f]{40}$/.test(values.commit ?? ''))
    throw new Error(
      'usage: node tools/seed/shelf-import.ts --from <content folder> --commit <sha>',
    );
  const content = resolve(values.from);
  const packs = resolve(import.meta.dirname, 'content');
  const commit = values.commit as string;
  const shelf = buildPack(
    content,
    commit,
    join(packs, SHELF_PACK),
    [
      { dataset: 'cypherpunk-canon', words: ['cypherpunk'], prefix: 'cp-' },
      { dataset: 'history', words: ['history'], prefix: 'h-' },
      { dataset: 'media', words: ['media'], prefix: 'm-' },
    ],
    `The starter shelf, generated from the EFS content catalog at ${commit} by tools/seed/shelf-import.ts (do not edit by hand). Editor A puts the shared root's README.md (written for this pack) at / and the catalog's deployable /cypherpunk/, /history/ and /media/ files at those shared paths, all on IPFS, and marks the three paths. SOURCES.md gives each file's licence, author, source and change. The launcher seeds it after the other packs; with no IPFS gateway given it puts Markdown of up to 16 KiB on the ledger instead (local chains only) and says what it skipped.`,
    true,
  );
  const publicCut = buildPack(
    content,
    commit,
    join(packs, SHELF_PUBLIC_PACK),
    [{ dataset: 'cypherpunk-canon', words: ['cypherpunk'], prefix: 'cp-' }],
    `The public cut of the starter shelf, generated from the EFS content catalog at ${commit} by tools/seed/shelf-import.ts (do not edit by hand). Editor A puts the shared root's README.md and the catalog's deployable /cypherpunk/ files at those shared paths, all on IPFS, and marks /cypherpunk/: the 11 files pinned on public IPFS, each byte for byte and step for step the one in starter-shelf. /history/ and /media/ are starter-shelf's only (the local demo).`,
    true,
    { overrides: join(packs, SHELF_PACK), rootFrom: join(packs, SHELF_PACK) },
  );
  const games = buildPack(
    content,
    commit,
    join(packs, GAMES_PACK),
    [{ dataset: 'web-games', words: ['games'], prefix: 'g-' }],
    `The starter games, generated from the EFS content catalog at ${commit} by tools/seed/shelf-import.ts (do not edit by hand). Editor A puts the catalog's single-file HTML games and their README.md at /games/ on IPFS and marks it. Each game is one self-contained HTML file that loads nothing from the network. Not seeded by default (the launcher's --starter-games). SOURCES.md gives each file's licence; the MIT games keep their notices in the file.`,
    false,
  );
  const stage1 = buildPack(
    content,
    commit,
    join(packs, GAMES_STAGE_1_PACK),
    [{ dataset: 'web-games', words: ['games'], prefix: 'g-' }],
    `Stage 1 of publishing the starter games, generated from the EFS content catalog at ${commit} by tools/seed/shelf-import.ts (do not edit by hand). Editor A puts the games README.md and snake.html at /games/ on IPFS and marks it. Stage 2 is the starter-games pack: run after this one, it sends nothing for these two files and publishes the other 14 games.`,
    false,
    { pick: new Set(['README.md', 'snake.html']), overrides: join(packs, GAMES_PACK) },
  );
  const poll = {
    id: 'g-featured-poll',
    by: 'a',
    do: 'poll',
    in: 'g-shelf',
    name: 'featured.poll.json',
    question: GAMES_POLL_QUESTION,
    choices: games.games,
  };
  pollPack(
    join(packs, GAMES_POLL_PACK),
    GAMES_PACK,
    `/games/'s featured poll, local (generated by tools/seed/shelf-import.ts; do not edit by hand): the starter games (../${GAMES_PACK}, every step) plus featured.poll.json at /games/, "${GAMES_POLL_QUESTION}", every game a choice by its catalog title, on a TEST gate (anyone may vote), with no votes: the folder's order is unchanged until someone votes, then the winner is listed first. Needs no count RPC. The launcher seeds it with --starter-games.`,
    { ...poll, gate: 'test' },
  );
  pollPack(
    join(packs, GAMES_POLL_LIVE_PACK),
    GAMES_PACK,
    `/games/'s featured poll on the public chain (generated by tools/seed/shelf-import.ts; do not edit by hand): the starter games (../${GAMES_PACK}, every step: run after its stage 2, it sends nothing for them) plus featured.poll.json at /games/, "${GAMES_POLL_QUESTION}", every game a choice, counted on Humanode mainnet (5234) through the Biomapper gate with the SDK's pinned counter, as the library's polls: one vote per verified human. No votes. Every run needs --count-rpc (5234, read-only).`,
    { ...poll, gate: 'biomapper', countedOn: 5234 },
  );
  for (const [name, r] of [
    [SHELF_PACK, shelf],
    [SHELF_PUBLIC_PACK, publicCut],
    [GAMES_PACK, games],
    [GAMES_STAGE_1_PACK, stage1],
  ] as const)
    console.log(`${name}: ${r.rows.length} files, ${r.left.length} left out`);
}

if (import.meta.main) main();
