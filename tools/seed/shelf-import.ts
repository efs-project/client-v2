// The starter shelf importer: turns the EFS content catalog (efs-project/content, a checkout or an
// extracted archive at a pinned commit) into seed packs, committed beside the others:
//
//   tools/seed/content/starter-shelf/  the shared root's front page and the /cypherpunk/,
//                                      /history/ and /media/ shelves (the launcher seeds it)
//   tools/seed/content/starter-shelf-public/  its public cut: the root and /cypherpunk/ only
//   tools/seed/content/starter-games/  the /games/ shelf: single-file HTML games (not seeded by
//                                      default: --starter-games)
//   tools/seed/content/starter-shelf-pdfs/  an add-on to either shelf pack: three PDFs on
//                                      /cypherpunk/, carried by source (local chains only)
//   tools/seed/content/starter-games-sourced/  an add-on to starter-games: Lunatic Fringe on
//                                      /games/, carried by source (local chains only)
//
//   node tools/seed/shelf-import.ts --from <content folder> --commit <40-hex sha> \
//     --source-repo efs-project/content=<a git checkout of it>
//
// The add-ons' files are not copied into them (SOURCED, SOURCED_GAMES): each step names the blob in
// efs-project/content at one commit (content.ts `source`), and the importer reads that blob and its
// manifest row from the checkout given with --source-repo, at that commit (source.ts gitSources:
// never HEAD, never a fetch), for the step's length, sha256 and root.
//
// Every file is a file from the catalog (or, for the root's README.md, a page written for the
// pack: files/README.md, kept as it is). Only entries the catalog marks deployable go in: an
// entry's own redistributionStatus where it has one, else its dataset's catalog status. Every
// text, picture and page is external (IPFS): its record holds the address, length and sha256, and
// the seed proves the CID is these bytes by its IPFS recipe (content.ts IPFS_RECIPE, ipfsCidOf: one
// raw block up to 1 MiB, a UnixFS tree above), whatever the file's size. A file the pack can't
// carry (its type) is left out and listed in SOURCES.md.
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
import {
  externalTextProblem,
  IPFS_RECIPE,
  ipfsCidOf,
  type SourceReader,
  type SourceRef,
  sourcedBytesProblem,
  sourceText,
} from './content.ts';
import { gitSources, sourceRepos } from './source.ts';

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
  readonly edition?: string;
  readonly licenseUrl?: string;
  readonly modificationStatus?: string;
  readonly contentType?: string;
  readonly license?: string;
  readonly author?: string;
  /** A work with more than one author: named in SOURCES.md, joined by commas. */
  readonly authors?: readonly string[];
  readonly source?: string;
  readonly redistributionStatus?: string;
  /** What the catalog changed from upstream, for a file it marks "adapted". */
  readonly changes?: string;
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
/**
 * The name every front page in these packs is published under, the root's and each shelf's
 * (James 2026-12-14: wiki.md everywhere, not README.md; the Wiki tab takes wiki.md first). The
 * file in the pack keeps its README.md path, and its step id stays.
 */
export const FRONT_PAGE = 'wiki.md';
/**
 * Sample pictures at the shared root, beside its front page (PM 2026-12-14: the root page names
 * them): a catalog file, byte for byte, on IPFS. The root's other samples are files on the
 * shelves, linked at the root (the `rootLinks` option: the same file, a second name).
 */
const ROOT_SAMPLES: readonly { readonly dataset: string; readonly path: string }[] = [
  { dataset: 'media', path: 'pale-blue-dot.png' },
];
/**
 * Catalog files carried by source, not by copy (content.ts `source`), in their own add-on pack
 * (SHELF_PDFS_PACK), never in starter-shelf or its public cut: their bytes stay in the content
 * repo, at this commit, and each step points at them; none is ever written into this repo. The
 * Content Lead confirmed these three at this commit for local seeding only (2026-12-20): two came
 * from a third-party library site, and their bytes must be compared with the authors' own
 * downloads before they go anywhere public. Each one's title, author, edition and licence come
 * from its row in its dataset's manifest.json at this commit.
 */
export const SOURCED: SourcedSpec = {
  pack: 'starter-shelf-pdfs',
  repo: 'efs-project/content',
  commit: '00c8c822c05cdd01b0a8a55bfb142c4e43f92a6c',
  dataset: 'datasets/cypherpunk-canon',
  paths: [
    'datasets/cypherpunk-canon/the-praxeology-of-privacy.pdf',
    'datasets/cypherpunk-canon/farewell-to-westphalia.pdf',
    'datasets/cypherpunk-canon/21-lessons.pdf',
  ],
  anchor: '/cypherpunk',
  pathStep: { id: 'cp-shelf', words: ['cypherpunk'] },
  prefix: 'cp-',
  types: new Set(['application/pdf']),
  what: 'The PDFs',
  leftOut: (path) => [
    `\`${path.replace(/\.pdf$/, '.md')}\`: the about-card of ${path.split('/').at(-1)}: the pack carries the file alone`,
  ],
};
/**
 * The games carried by source (SOURCED's rule), in their own add-on pack (GAMES_SOURCED_PACK),
 * never in starter-games: Lunatic Fringe, 1,418,653 bytes, a build of the upstream game (its
 * manifest row says "adapted" and what changed; the AGPL notice is in the file). James, 2026-12-20:
 * "Ensure Lunatic Fringe is in v2 as well", after Codex's flag on its sprites, sounds and fonts
 * (the content repo's datasets/web-games/SOURCES.md) was put to him. Local chains only, as the PDFs:
 * a public pin or chain is the PM's own question to James.
 */
export const SOURCED_GAMES: SourcedSpec = {
  pack: 'starter-games-sourced',
  repo: 'efs-project/content',
  commit: '00c8c822c05cdd01b0a8a55bfb142c4e43f92a6c',
  dataset: 'datasets/web-games',
  paths: ['datasets/web-games/lunatic-fringe.html'],
  anchor: '/games',
  pathStep: { id: 'g-shelf', words: ['games'] },
  prefix: 'g-',
  types: new Set(['text/html']),
  what: 'The game',
  adapted: { inFile: 'GNU Affero General Public License' },
  leftOut: () => [],
  notes: [
    "The AGPL covers the game's code. Where its sprites, sounds and fonts come from, and what is",
    'and is not recorded about them, is in the content repo at the same commit:',
    'datasets/web-games/SOURCES.md.',
  ],
};
/**
 * One add-on pack of files carried by source: its blobs (repo, commit, paths in one dataset), the
 * shared path they go on (the base pack's own path step: the same id, curator and words, so on a
 * chain with the base it sends nothing) and the step ids' prefix (the base pack's).
 */
export interface SourcedSpec {
  readonly pack: string;
  readonly repo: string;
  readonly commit: string;
  readonly dataset: string;
  readonly paths: readonly string[];
  /** The dataset manifest's anchorPath. */
  readonly anchor: string;
  readonly pathStep: { readonly id: string; readonly words: readonly string[] };
  readonly prefix: string;
  /** The types a file may be. */
  readonly types: ReadonlySet<string>;
  /** SOURCES.md's word for what the pack carries ("The PDFs"). */
  readonly what: string;
  /**
   * A file its manifest marks "adapted" may be carried, its `changes` in SOURCES.md, when it holds
   * `inFile` (the notice its licence needs). Without this, only unmodified files.
   */
  readonly adapted?: { readonly inFile: string };
  /** SOURCES.md's "Left out" lines for a file: its catalog neighbours the pack does not carry. */
  readonly leftOut: (path: string) => readonly string[];
  /** Lines for SOURCES.md after the table: what its licence column alone does not say. */
  readonly notes?: readonly string[];
}
/**
 * A sourced file's licence as SOURCES.md names it: the catalog's id, by its link (the manifest
 * row's licenseUrl, else `url`).
 */
const SOURCED_LICENCES: Record<string, { readonly label: string; readonly url?: string }> = {
  'CC-BY-SA-4.0': { label: 'CC BY-SA 4.0' },
  'LicenseRef-Public-Domain-Dedication': { label: 'public-domain dedication' },
  'AGPL-3.0-or-later': {
    label: 'GNU AGPL 3.0 or later',
    url: 'https://www.gnu.org/licenses/agpl-3.0.html',
  },
};

/** A small SVG goes on the ledger as a file step: external SVG is not in content.ts on main. */
const LEDGER_SVG_MAX = 16 * 1024;

/**
 * Catalog files the packs leave out on purpose, with the reason (SOURCES.md lists them).
 * collection.md lists works that are not on the shelf.
 */
const EXCLUDED: Record<string, string> = {
  'datasets/cypherpunk-canon/collection.md':
    'lists works that are not on this shelf (client lead, 2026-12-14): left out until a v2 list of only what is present',
  'datasets/web-games/lunatic-fringe.html':
    'carried by source in the starter-games-sourced add-on (SOURCED_GAMES): never copied into this repository',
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

/**
 * Games whose catalog file lost its MIT notice in the author's build (minified): the importer puts
 * the upstream LICENSE back in, verbatim, as one HTML comment (withNotice). The LICENSE files are
 * kept in the pack (licences/<file>), each as read from its repository: the URL and that file's git
 * blob are in SOURCES.md. The catalog should carry the notice itself; until it does, this step
 * survives a regenerate. Pong keeps its own notice in its file (nothing added).
 */
const NOTICES: Record<
  string,
  { readonly file: string; readonly url: string; readonly blob: string }
> = {
  'datasets/web-games/tiny-yurts.html': {
    file: 'tiny-yurts.LICENSE',
    url: 'https://raw.githubusercontent.com/burntcustard/tiny-yurts/HEAD/LICENSE',
    blob: 'db5c1d69101ac51b124ace4994da999b07ee5c5d',
  },
  'datasets/web-games/infernal-throne.html': {
    file: 'infernal-throne.LICENSE',
    url: 'https://raw.githubusercontent.com/arikwex/infernal-sigil/HEAD/LICENSE',
    blob: '0f9c75256868fca34fba9ba086801ca15e3531ae',
  },
  'datasets/web-games/dante.html': {
    file: 'dante.LICENSE',
    url: 'https://raw.githubusercontent.com/SalvatorePreviti/js13k-2022/HEAD/LICENSE',
    blob: '1761a8701143989f2fbdee40b8c9c15abcd3047e',
  },
};

/**
 * An HTML file with `licence` as one comment where it can't change how the page is parsed: right
 * after the doctype when there is one (a comment before it would put the page in quirks mode), else
 * at the very start (a page with no doctype is in quirks mode already). A byte-order mark stays
 * first. Nothing else changes.
 */
export function withNotice(html: Uint8Array, licence: string): Uint8Array<ArrayBuffer> {
  const body = licence.replace(/\s+$/, '');
  if (body.includes('--')) throw new Error('a licence notice may not hold "--" (an HTML comment)');
  const comment = new TextEncoder().encode(`<!--\n${body}\n-->`);
  // Spliced into the bytes as they are (never decoded and encoded again).
  const bom = html[0] === 0xef && html[1] === 0xbb && html[2] === 0xbf ? 3 : 0;
  const head = new TextDecoder('latin1').decode(html.subarray(bom, bom + 256));
  const doctype = /^<!doctype[^>]*>/i.exec(head);
  const at = bom + (doctype ? doctype[0].length : 0);
  const out = new Uint8Array(html.length + comment.length);
  out.set(html.subarray(0, at), 0);
  out.set(comment, at);
  out.set(html.subarray(at), at + comment.length);
  return out;
}

/** An entry's author as SOURCES.md names it: `author`, else its `authors` joined, else none. */
const authorOf = (f: Entry): string => f.author ?? f.authors?.join(', ') ?? '';

const sha = (b: Uint8Array) => createHash('sha256').update(b).digest();
const hex = (b: Uint8Array) => sha(b).toString('hex');
const cidOf = (b: Uint8Array) => ipfsCidOf(b);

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
/** One row of the add-on's SOURCES.md: a file carried by source (SOURCED). */
interface SourcedRow {
  readonly path: string;
  readonly title: string;
  readonly author: string;
  readonly edition: string;
  /** The manifest's `changes` for an adapted file; undefined for an unmodified one. */
  readonly change?: string;
  readonly licence: string;
  readonly source: string;
  readonly bytes: number;
  readonly sha256: string;
  readonly cid: string;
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
    /**
     * Keep this pack's own files/README.md as the root's front page, never another pack's, and
     * say why. For a pack already published: its root page is the record of what a public chain
     * holds, so an import must never regenerate it (a rerun would stop on a page that differs).
     * Later changes to that page are edit packs of their own. Not with `rootFrom`.
     */
    readonly keepPublishedRoot?: string;
    /** Shelf files linked at the root too, under these names (by their step ids). */
    readonly rootLinks?: readonly { readonly name: string; readonly step: string }[];
  } = {},
): { rows: Row[]; left: Left[] } {
  const catalog = JSON.parse(readFileSync(join(content, 'catalog.json'), 'utf8')) as Catalog;
  const rows: Row[] = [];
  const left: Left[] = [];
  const steps: Record<string, unknown>[] = [];
  const files = join(out, 'files');
  if (opts.keepPublishedRoot !== undefined && opts.rootFrom !== undefined)
    throw new Error('shelf-import: keepPublishedRoot and rootFrom both name the root page');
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
      name: FRONT_PAGE,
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
      change: `written for the v2 pack; published as ${FRONT_PAGE}`,
    });
    // The root's sample pictures (ROOT_SAMPLES): catalog files shown at the root too, verbatim.
    for (const sample of ROOT_SAMPLES) {
      const ds = catalog.datasets.find((d) => d.id === sample.dataset);
      if (!ds) throw new Error(`catalog: no dataset ${sample.dataset}`);
      const base = join(content, ds.path);
      const m = JSON.parse(readFileSync(join(base, 'manifest.json'), 'utf8')) as Manifest;
      const f = m.files.find((x) => x.path === sample.path);
      const from = `${ds.path}/${sample.path}`;
      const type = f?.contentType ?? m.defaults?.contentType ?? '';
      if (!f || (f.redistributionStatus ?? ds.status) !== 'deployable' || !PICTURE_TYPES.has(type))
        throw new Error(`${from}: a root sample must be a deployable PNG or JPEG in the catalog`);
      const bytes = new Uint8Array(readFileSync(join(base, f.path)));
      const name = f.name ?? f.path;
      const id = `root-${name.toLowerCase()}`.replace(/[^a-z0-9-]/g, '-');
      const rel = `files/${name}`;
      write(rel, bytes);
      steps.push({
        id,
        by: 'a',
        do: 'external',
        in: 'root',
        name,
        mediaType: type,
        file: rel,
        locator: `ipfs://${cidOf(bytes)}`,
      });
      rows.push({
        repoPath: rel,
        step: id,
        bytes: bytes.length,
        sha256: hex(bytes),
        cid: cidOf(bytes),
        from,
        sourceSha256: hex(bytes),
        license: f.license ?? m.defaults?.license ?? 'NOASSERTION',
        author: authorOf(f),
        source: f.source ?? '',
        change: 'verbatim',
      });
    }
  }

  const marks: Record<string, unknown>[] = [];
  const links: string[] = [];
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
      // A shelf's front page is published as wiki.md (FRONT_PAGE); its file in the pack keeps the
      // catalog's name, and its step id too.
      const published = name === 'README.md' ? FRONT_PAGE : name;
      // The whole name, its extension too: a picture and its about-card share a stem.
      const id = `${shelf.prefix}${name.toLowerCase()}`.replace(/[^a-z0-9-]/g, '-');
      if (id.length > 64) throw new Error(`${from}: step id ${id} is over 64 characters`);
      const rel = `files/${shelf.words[0]}/${name}`;
      let bytes = raw;
      let change = 'verbatim';
      // An override (overrides/<path>/<name>, kept in the pack) replaces a catalog page whose text
      // is wrong for this pack: written for the v2 pack, adapted from the catalog's page.
      const override = join(opts.overrides ?? out, 'overrides', shelf.words[0], name);
      const formatted = join(opts.overrides ?? out, 'formatted', shelf.words[0], name);
      if (existsSync(override)) {
        bytes = new Uint8Array(readFileSync(override));
        const problem = externalTextProblem(bytes);
        if (problem) throw new Error(`${override}: ${problem}`);
        if (rewriteLinks(new TextDecoder().decode(bytes), override).unlinked.length)
          throw new Error(`${override}: an override holds only https links`);
        change = `written for the v2 pack, adapted from the catalog's ${name} at ${commit}`;
      } else if (existsSync(formatted)) {
        // A catalog text formatted for reading (PM 2026-12-14): the author's words unchanged,
        // only its Markdown, kept in the pack (formatted/<path>/<name>). Its catalog hash stays
        // the source hash; the PATCHES for it are moot.
        bytes = new Uint8Array(readFileSync(formatted));
        const problem = externalTextProblem(bytes);
        if (problem) throw new Error(`${formatted}: ${problem}`);
        if (rewriteLinks(new TextDecoder().decode(bytes), formatted).unlinked.length)
          throw new Error(`${formatted}: a formatted text holds only https links`);
        change = 'formatted for reading; words unchanged';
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
        // exact-text check is left out, never edited. The one addition: an MIT notice its build
        // dropped, from its upstream LICENSE (NOTICES).
        const problem = externalTextProblem(raw, 'allow');
        if (problem) {
          leave(f, from, `${problem}: games are published unedited`);
          continue;
        }
        const notice = NOTICES[from];
        if (notice) {
          const licence = readFileSync(
            join(opts.overrides ?? out, 'licences', notice.file),
            'utf8',
          );
          bytes = withNotice(raw, licence);
          const added = externalTextProblem(bytes, 'allow');
          if (added) throw new Error(`${from}: with its notice, ${added}`);
          change = `MIT notice added: licences/${notice.file}, read from ${notice.url} (git blob ${notice.blob})`;
        }
      }
      const license = f.license ?? m.defaults?.license ?? 'NOASSERTION';
      if (type === 'image/svg+xml' && bytes.length <= LEDGER_SVG_MAX) {
        write(rel, bytes);
        steps.push({
          id,
          by: 'a',
          do: 'file',
          in: pathStep,
          name: published,
          text: rel,
          mediaType: type,
        });
      } else if (TEXT_TYPES.has(type) || PICTURE_TYPES.has(type)) {
        write(rel, bytes);
        steps.push({
          id,
          by: 'a',
          do: 'external',
          in: pathStep,
          name: published,
          mediaType: type,
          file: rel,
          locator: `ipfs://${cidOf(bytes)}`,
        });
      } else {
        leave(
          f,
          from,
          `${type || 'no type'} of ${raw.length} bytes: the pack carries Markdown, HTML, PNG, JPEG and small SVG only`,
        );
        continue;
      }
      rows.push({
        repoPath: rel,
        step: id,
        bytes: bytes.length,
        sha256: hex(bytes),
        ...(steps.at(-1)?.do === 'external' ? { cid: cidOf(bytes) } : {}),
        from,
        sourceSha256: hex(raw),
        license,
        author: existsSync(override) ? 'EFS contributors' : authorOf(f),
        source: f.source ?? '',
        change: published === name ? change : `${change}; published as ${published}`,
      });
    }
    marks.push({ id: `${shelf.prefix}mark`, by: 'a', do: 'mark', words: [...shelf.words] });
  }
  // A shelf file shown at the root too (James 2026-12-14, the root page's samples): a link to
  // the shelf's file, the same file (one subject) under a second name, by the same editor. The
  // target is a step of this pack: a seed's link cannot name another pack's file.
  for (const link of opts.rootLinks ?? []) {
    const of = steps.find((s) => s.id === link.step);
    if (of?.do !== 'external') throw new Error(`root link ${link.name}: no step ${link.step}`);
    if (!steps.some((s) => s.id === 'root')) steps.push({ id: 'root', by: 'a', do: 'root' });
    const id = `root-${link.name.toLowerCase()}`.replace(/[^a-z0-9-]/g, '-');
    steps.push({ id, by: 'a', do: 'link', in: 'root', name: link.name, target: link.step });
    links.push(
      `- \`${link.name}\` at the root: a link to ${String(of.file)} (step \`${link.step}\`), the same file.`,
    );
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
  const notes = [
    ...(NOTES[packName] ?? []),
    ...(links.length
      ? [...(NOTES[packName] ? [''] : []), 'Links (no bytes of their own):', ...links]
      : []),
  ];
  writeFileSync(join(out, 'SOURCES.md'), sources(commit, rows, left, notes));
  writeFileSync(join(out, 'NOTICE'), notice(out, commit));
  return { rows, left };
}

/**
 * A sourced add-on pack (SOURCED, SOURCED_GAMES) in `out`: the base pack's own path step (the
 * same id, curator and words: on a chain that has the base it sends nothing), then a sourced step
 * for each of the spec's files, in its manifest's order. No front page and no mark: those are the
 * base pack's. A later mark or link on one of its files goes here too, so the base never names a
 * step it may not have. Its SOURCES.md and NOTICE are its own; it holds no files/ folder.
 */
function buildSourcedPack(
  out: string,
  read: SourceReader,
  about: string,
  spec: SourcedSpec,
): SourcedRow[] {
  const manifestPath = `${spec.dataset}/manifest.json`;
  const json = (path: string) =>
    JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(
        read({ repo: spec.repo, commit: spec.commit, path }),
      ),
    ) as unknown;
  const m = json(manifestPath) as Manifest;
  if (m.anchorPath !== spec.anchor)
    throw new Error(`${manifestPath} at ${spec.commit}: anchorPath ${m.anchorPath}`);
  // A row with no redistributionStatus of its own takes its dataset's catalog status (buildPack's rule).
  let catalogStatus: string | undefined;
  const statusOf = (row: Entry): string | undefined => {
    if (row.redistributionStatus) return row.redistributionStatus;
    if (catalogStatus === undefined) {
      const c = json('catalog.json') as Catalog;
      catalogStatus = c.datasets.find((d) => d.path === spec.dataset)?.status ?? '';
    }
    return catalogStatus;
  };
  const wanted = new Set<string>(spec.paths);
  const steps: Record<string, unknown>[] = [
    { id: spec.pathStep.id, by: 'a', do: 'path', words: [...spec.pathStep.words] },
  ];
  const rows: SourcedRow[] = [];
  for (const f of m.files) {
    const from = `${spec.dataset}/${f.path}`;
    if (!wanted.delete(from)) continue;
    // The manifest's defaults fill a row's type and licence, as buildPack reads them.
    const type = f.contentType ?? m.defaults?.contentType;
    const license = f.license ?? m.defaults?.license;
    const row: Entry = {
      ...f,
      ...(type !== undefined ? { contentType: type } : {}),
      ...(license !== undefined ? { license } : {}),
    };
    rows.push(sourcedStep(from, row, statusOf(f), read, steps, spec));
  }
  if (wanted.size)
    throw new Error(
      `${spec.pack}: not in ${manifestPath} at ${spec.commit}: ${[...wanted].join(', ')}`,
    );
  rmSync(join(out, 'files'), { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  const seed = {
    schema: 'efs-seed/1',
    about,
    curators: { a: { name: 'Editor A' }, b: { name: 'Editor B' } },
    steps,
  };
  writeFileSync(join(out, 'seed.json'), `${JSON.stringify(seed, null, 2)}\n`);
  writeFileSync(join(out, 'SOURCES.md'), sourcedSources(rows, spec));
  writeFileSync(
    join(out, 'NOTICE'),
    [
      `Third-party files in the ${spec.pack} seed pack`,
      '',
      'Cleared for local chains only: not for public IPFS and not for any public chain.',
      '',
      `None of its files is in this repository: the seed reads each one from ${spec.repo},`,
      'as the blob at the commit SOURCES.md gives. They belong to their authors and owners and are',
      "not covered by this repository's licence: each one's licence, author and source are in",
      'SOURCES.md. EFS stores copies and does not relicense them.',
      '',
    ].join('\n'),
  );
  return rows;
}

/**
 * The step for a sourced file (pushed onto `steps`) and its SOURCES.md row: the blob read from
 * the spec's repo at its commit, `row` from the manifest there. Only a deployable file (`status`:
 * its row's, else its dataset's) of one of the spec's types, with a licence in SOURCED_LICENCES
 * and its link, unmodified (or adapted, where the spec allows it, saying what changed and holding
 * its notice); anything else stops the import. The step is held to its bytes by content.ts's own
 * check (sourcedBytesProblem).
 */
function sourcedStep(
  from: string,
  row: Entry,
  status: string | undefined,
  read: SourceReader,
  steps: Record<string, unknown>[],
  spec: SourcedSpec,
): SourcedRow {
  const type = row.contentType ?? '';
  const name = row.name ?? row.path;
  if (!spec.types.has(type)) throw new Error(`${from}: a sourced file of type ${type || 'none'}`);
  if (status !== 'deployable') throw new Error(`${from}: a sourced file must be deployable`);
  const adapted = row.modificationStatus === 'adapted';
  if (row.modificationStatus !== 'unmodified' && !(adapted && spec.adapted))
    throw new Error(
      `${from}: a sourced file must be unmodified in the manifest${spec.adapted ? ' or adapted' : ''}`,
    );
  const change = adapted ? row.changes?.trim() : undefined;
  if (adapted && !change)
    throw new Error(`${from}: adapted, and the manifest does not say what changed`);
  const licence = SOURCED_LICENCES[row.license ?? ''];
  const licenceUrl = row.licenseUrl ?? licence?.url;
  if (!licence || !licenceUrl?.startsWith('https://'))
    throw new Error(`${from}: licence ${row.license ?? 'none'} with no https link is not handled`);
  if (!row.title || !authorOf(row)) throw new Error(`${from}: no title or author in the manifest`);
  if (name !== from.split('/').at(-1)) throw new Error(`${from}: published as ${name}`);
  const source: SourceRef = { repo: spec.repo, commit: spec.commit, path: from };
  const bytes = read(source);
  const notice = adapted ? spec.adapted?.inFile : undefined;
  if (notice && !Buffer.from(bytes).includes(notice))
    throw new Error(`${from}: adapted, and the file does not hold its notice (${notice})`);
  const step = {
    id: `${spec.prefix}${name.toLowerCase()}`.replace(/[^a-z0-9-]/g, '-'),
    by: 'a',
    do: 'external',
    in: spec.pathStep.id,
    name,
    mediaType: type,
    source,
    length: bytes.length,
    sha256: `0x${hex(bytes)}`,
    locator: `ipfs://${cidOf(bytes)}`,
  };
  const bad = sourcedBytesProblem(step, bytes);
  if (bad) throw new Error(`${from}: ${bad}`);
  steps.push(step);
  return {
    path: from,
    title: row.title,
    author: authorOf(row),
    edition: row.edition ?? '',
    ...(change ? { change } : {}),
    licence: `[${licence.label}](${licenceUrl})`,
    source: sourceText(source),
    bytes: bytes.length,
    sha256: hex(bytes),
    cid: cidOf(bytes),
  };
}

/** An add-on's SOURCES.md: one row per file, keyed by its source path. */
function sourcedSources(rows: readonly SourcedRow[], spec: SourcedSpec): string {
  const changed = rows.filter((r) => r.change !== undefined);
  const left = rows.flatMap((r) => spec.leftOut(r.path));
  return [
    '# Sources (generated by tools/seed/shelf-import.ts; do not edit)',
    '',
    `${spec.what} this pack puts on ${spec.anchor}/, carried by source from the EFS content catalog`,
    `(${spec.repo}) at commit \`${spec.commit}\`.`,
    'None is in this repository: the seed reads each as the blob at its source',
    '(repo@commit:path) and holds it to its bytes, sha256 and CID before anything is sent',
    `(\`--source-repo ${spec.repo}=DIR\`). Each is the catalog file, ${changed.length ? 'byte for byte (how the catalog built it from upstream is under Changes)' : 'unmodified'}. \`CID\` is by`,
    `the seed's IPFS recipe ${IPFS_RECIPE.id}. Each belongs to its author; EFS stores copies and`,
    'does not relicense them.',
    '',
    '| source path | title | author | edition | licence | source | bytes | sha256 | CID |',
    '|---|---|---|---|---|---|---:|---|---|',
    ...rows.map(
      (r) =>
        `| ${cell(r.path)} | ${cell(r.title)} | ${cell(r.author)} | ${cell(r.edition)} | ${cell(r.licence)} | ${cell(r.source)} | ${r.bytes} | \`${r.sha256}\` | \`${r.cid}\` |`,
    ),
    '',
    ...(spec.notes?.length ? [...spec.notes, ''] : []),
    ...(changed.length
      ? ['## Changes', '', ...changed.map((r) => `- ${r.path}: ${r.change}`), '']
      : []),
    ...(left.length ? ['## Left out', '', ...left.map((l) => `- ${l}`), ''] : []),
  ].join('\n');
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
    'files/games/README.md (written for the v2 pack) says a game plays in the page: it opens in the',
    "Preview and runs there in a sealed frame. That is true once the client's HTML document player is on main; without it",
    'a seeded game shows as a file. The launcher seeds this pack only with --starter-games.',
    '',
    'Publishing it is staged: first starter-games-stage-1 (the /games/ path, its front page,',
    'tiny-yurts.html, the root link to it and the mark), then this whole pack. On the second run the',
    'engine finds those already published by the same editor with the same bytes and sends nothing',
    'for them (the chain is the record, engine.ts); only the other 14 games are sent.',
  ],
  'starter-shelf-public': [
    "The public cut of the starter shelf: the shared root's front page and /cypherpunk/, the",
    'files pinned on public IPFS (pin list 6), byte for byte and step for step the ones in',
    'starter-shelf, from the same catalog commit and the same overrides. /history/ and /media/ stay',
    'in starter-shelf only (the local demo). A run of starter-shelf after this one sends nothing for',
    'these files.',
  ],
  'starter-games-stage-1': [
    'Stage 1 of publishing the games: the /games/ path, its front page, tiny-yurts.html, the root',
    'link to it and the mark, from the same catalog commit and the same README override as',
    'starter-games (its stage 2). Each step is the one in starter-games, so stage 2 sends nothing',
    'for them.',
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
    `\`sha256\` and \`CID\` are the bytes this pack publishes (CID by the seed's IPFS recipe ${IPFS_RECIPE.id}: CIDv1, raw leaves, ${IPFS_RECIPE.chunkSize}-byte chunks, balanced, ${IPFS_RECIPE.maxLinks} links per node; a file of one chunk is one raw block).`,
    ...(rows.some((r) => r.change.startsWith('MIT notice added'))
      ? [
          '"MIT notice added" means the catalog file, which holds no notice, with its upstream',
          'LICENSE (kept in licences/, as read from the URL given) as one HTML comment after the',
          'doctype, or at the start where there is none (NOTICES in the importer). Nothing else in',
          'such a file changed.',
        ]
      : []),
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
/** The add-on: starter-shelf's three PDFs, carried by source (SOURCED), on /cypherpunk/. */
export const SHELF_PDFS_PACK = SOURCED.pack;
export const GAMES_PACK = 'starter-games';
/** The add-on to starter-games: Lunatic Fringe, carried by source (SOURCED_GAMES), on /games/. */
export const GAMES_SOURCED_PACK = SOURCED_GAMES.pack;
/** Stage 1 of publishing the games: its front page and tiny-yurts.html (stage 2 is GAMES_PACK). */
export const GAMES_STAGE_1_PACK = 'starter-games-stage-1';
/** The root page's samples that are shelf files (James 2026-12-14): linked at the root too. */
const ROOT_MANIFESTO = [
  { name: 'cypherpunks-manifesto.md', step: 'cp-cypherpunks-manifesto-full-md' },
] as const;
const ROOT_YURTS = [{ name: 'tiny-yurts.html', step: 'g-tiny-yurts-html' }] as const;

function main(): void {
  const { values } = parseArgs({
    options: {
      from: { type: 'string' },
      commit: { type: 'string' },
      'source-repo': { type: 'string', multiple: true },
    },
  });
  if (!values.from || !/^[0-9a-f]{40}$/.test(values.commit ?? ''))
    throw new Error(
      'usage: node tools/seed/shelf-import.ts --from <content folder> --commit <sha> --source-repo efs-project/content=<checkout>',
    );
  const repos = sourceRepos(values['source-repo'] ?? []);
  for (const spec of [SOURCED, SOURCED_GAMES])
    if (!repos.has(spec.repo))
      throw new Error(
        `--source-repo ${spec.repo}=<checkout>: the ${spec.pack} pack carries files by source from it`,
      );
  const read = gitSources(repos);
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
    `The starter shelf, generated from the EFS content catalog at ${commit} by tools/seed/shelf-import.ts (do not edit by hand). Editor A puts the shared root's front page (files/README.md, written for this pack, published as wiki.md) at / and the catalog's deployable /cypherpunk/, /history/ and /media/ files at those shared paths, all on IPFS, and marks the three paths; each shelf's front page is published as wiki.md, and the root links cypherpunks-manifesto.md (the cypherpunk shelf's file) and shows pale-blue-dot.png. SOURCES.md gives each file's licence, author, source and change. The launcher seeds it after the other packs; with no IPFS gateway given it puts Markdown of up to 16 KiB on the ledger instead (local chains only) and says what it skipped.`,
    true,
    { rootLinks: ROOT_MANIFESTO },
  );
  const publicCut = buildPack(
    content,
    commit,
    join(packs, SHELF_PUBLIC_PACK),
    [{ dataset: 'cypherpunk-canon', words: ['cypherpunk'], prefix: 'cp-' }],
    `The public cut of the starter shelf, generated from the EFS content catalog at ${commit} by tools/seed/shelf-import.ts (do not edit by hand). Editor A puts the shared root's front page (published as wiki.md) and the catalog's deployable /cypherpunk/ files (its front page published as wiki.md) at those shared paths, all on IPFS, and marks /cypherpunk/; at the root it shows pale-blue-dot.png and links cypherpunks-manifesto.md (the shelf's file): the files pinned on public IPFS, each byte for byte and step for step the one in starter-shelf, except the root's front page. That page is the one Humanode Testnet 5 holds, kept by the import as published (keepPublishedRoot): its later versions are edit packs of their own (root-community-links). /history/ and /media/ are starter-shelf's only (the local demo).`,
    true,
    {
      overrides: join(packs, SHELF_PACK),
      keepPublishedRoot:
        "Humanode Testnet 5 holds this page at the shared root (Editor A's wiki.md): it is the record of that chain, so an import never regenerates it; its later versions are edit packs (root-community-links, PM 2026-12-17)",
      rootLinks: ROOT_MANIFESTO,
    },
  );
  const games = buildPack(
    content,
    commit,
    join(packs, GAMES_PACK),
    [{ dataset: 'web-games', words: ['games'], prefix: 'g-' }],
    `The starter games, generated from the EFS content catalog at ${commit} by tools/seed/shelf-import.ts (do not edit by hand). Editor A puts the catalog's single-file HTML games and their front page (README.md, published as wiki.md) at /games/ on IPFS, links tiny-yurts.html at the shared root, and marks /games/. Each game is one self-contained HTML file that loads nothing from the network. Not seeded by default (the launcher's --starter-games). SOURCES.md gives each file's licence; the MIT games keep their notices in the file.`,
    false,
    { rootLinks: ROOT_YURTS },
  );
  const stage1 = buildPack(
    content,
    commit,
    join(packs, GAMES_STAGE_1_PACK),
    [{ dataset: 'web-games', words: ['games'], prefix: 'g-' }],
    `Stage 1 of publishing the starter games, generated from the EFS content catalog at ${commit} by tools/seed/shelf-import.ts (do not edit by hand). Editor A puts the games front page (README.md, published as wiki.md) and tiny-yurts.html at /games/ on IPFS, links tiny-yurts.html at the shared root, and marks /games/. Stage 2 is the starter-games pack: run after this one, it sends nothing for these steps and publishes the other 14 games.`,
    false,
    {
      pick: new Set(['README.md', 'tiny-yurts.html']),
      overrides: join(packs, GAMES_PACK),
      rootLinks: ROOT_YURTS,
    },
  );
  const pdfs = buildSourcedPack(
    join(packs, SHELF_PDFS_PACK),
    read,
    `An add-on to the starter shelf (starter-shelf or its public cut starter-shelf-public), generated from the EFS content catalog by tools/seed/shelf-import.ts (do not edit by hand): the catalog's three PDFs on /cypherpunk/, by Editor A, carried by source for local chains only. Each step names its blob in efs-project/content at ${SOURCED.commit}, which the seed reads from the checkout given with --source-repo and proves before its first send; none is in this repository. Its /cypherpunk/ path step is the shelf packs' own, so on a chain that has the shelf it sends nothing; it adds no front page and no mark. Seeded after the base pack (the launcher: --source-repo with --ipfs-gateway). SOURCES.md gives each file's title, author, edition, licence and source.`,
    SOURCED,
  );
  console.log(`${SHELF_PDFS_PACK}: ${pdfs.length} files by source`);
  const sourcedGames = buildSourcedPack(
    join(packs, GAMES_SOURCED_PACK),
    read,
    `An add-on to the starter games (starter-games), generated from the EFS content catalog by tools/seed/shelf-import.ts (do not edit by hand): Lunatic Fringe on /games/, by Editor A, carried by source for local chains only. Its step names the blob in efs-project/content at ${SOURCED_GAMES.commit}, which the seed reads from the checkout given with --source-repo and proves before its first send; it is not in this repository. Its /games/ path step is starter-games' own, so on a chain that has the games it sends nothing; it adds no front page and no mark. Seeded after starter-games (the launcher: --starter-games with --source-repo and --ipfs-gateway). SOURCES.md gives its authors, licence, source and how the catalog built it from upstream.`,
    SOURCED_GAMES,
  );
  console.log(`${GAMES_SOURCED_PACK}: ${sourcedGames.length} files by source`);
  for (const [name, r] of [
    [SHELF_PACK, shelf],
    [SHELF_PUBLIC_PACK, publicCut],
    [GAMES_PACK, games],
    [GAMES_STAGE_1_PACK, stage1],
  ] as const)
    console.log(`${name}: ${r.rows.length} files, ${r.left.length} left out`);
}

if (import.meta.main) main();
