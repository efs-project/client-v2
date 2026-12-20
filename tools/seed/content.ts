// A seed's content: a folder holding seed.json and the text files it names (tools/seed/content/*).
// Swapping what gets seeded means swapping this folder, never code. Everything is checked here,
// before a chain is touched: a bad file fails with the step and field that are wrong.
//
// seed.json (efs-seed/1):
//   curators  { "a": { "name": … }, "b": { "name": … } }: who writes. Names are display names only
//             (1 to 40 characters on one line); the keys behind them are given to the tool, never here.
//   steps     in order; each has an `id` (unique), `by` (a curator) and `do`:
//     folder  { name }                         a folder in the curator's own home
//     path    { words: [word…] }               a shared path (`/humanode/themes/`): nobody owns it,
//               nothing is sent for it; files, links and polls `in` it are named there, and the
//               first one registers its words. Words are already folded (the SDK's foldWord) and
//               taken by the chain's grammar (checkWord)
//     root    {}                               the shared root (`/`), the SDK's { kind: "root" }:
//               the fixed, ownerless parent of top-level names. Nothing is sent for it; files,
//               links, polls and external steps `in` it are named at the top level. Not an empty
//               path and not a curator's home
//     file    { in: <folder, path or root step>, name, text } a Markdown file in that folder
//     link    { in: <folder step>, name, target: <file or external step> }   a file (any curator's), linked in
//     tag     { topic: [segments], targets: [<file step>…] }
//     edit    { file: <file or external step>, text }   a new revision of the curator's own file;
//               the new revision is inline text on the ledger, even when it revises an external
//               file (one whose first revision is on IPFS: the root's published wiki.md)
//     adopt   { revision: <file or edit step> } use that revision as the curator's version
//     poll    { in: <folder step>, name, question, choices: [{ label, target: <file, edit or external step> }…],
//               gate: "test" | "biomapper", countedOn?: <chain id> }   a one-person-one-vote poll
//               file (efs-poll/1, the SDK's Biomapper integration) counted by contracts-v2's
//               GatedPoll; its bytes are made when it is planned (the counter, the gate and the
//               scope are read from the chain then). `countedOn` (a chain id, never an address)
//               says which chain must count it: the seed refuses to run, before any step is sent,
//               unless its count chain is exactly that one (--count-rpc, or the files chain)
//     vote    { poll: <poll step>, choice: <index> }   the curator's vote, one plain call (not journaled:
//               a re-run reads the vote first and sends nothing when it is already this one)
//     mark    { words: [word…] }               the curator shows the path folder /words/ in its parent
//               (the SDK's planNewFolder: a folder mark, pinned, and the marks up the tree the plan
//               walks). A mark the curator already has writes nothing: the planner answers UNCHANGED
//               and the step is done. Its own small pack (library-marks), run after the library
//     external { in: <folder, path or root step>, name, mediaType, file, locator: "ipfs://<cid>" }
//               a file whose bytes are on IPFS, not on the chain: the record holds the
//               address, the bytes' sha256 and length (the SDK's external content). `file` is the
//               local copy of those bytes: its sha256 and length come from it, and the pack is
//               refused unless the CID is the one this seed's IPFS recipe gives those bytes
//               (IPFS_RECIPE, ipfsCidOf: one raw block up to 1 MiB, a UnixFS tree above),
//               checked here with no IPFS node and no network. The engine reads the address back
//               through a gateway and compares size and sha256 again before it publishes
//               (always: there is no way to skip it). Only PNG, JPEG, WebP and PDF (each with its
//               signature) and Markdown and HTML (exact UTF-8, no placeholder:
//               externalTextProblem), of any size: one larger than a reader reads by default
//               (READER_DEFAULT_MAX_BYTES) is taken with a warning (Seed.warnings).
//               Instead of `file`, a step may name `source`, never both:
//     external { in, name, mediaType, source: { repo, commit, path }, length, sha256, locator }
//               the bytes are one blob in a git repo at one commit: `repo` an owner/name (lower
//               case: efs-project/content), `commit` a full 40-hex commit sha (never a branch, tag
//               or HEAD), `path` repo-relative (no leading /, no `.` or `..` segment, no empty
//               segment, no backslash). `length` (bytes) and `sha256` (0x and 64 lower-case hex)
//               are declared in the step, and the locator's shape is checked against them (a file
//               of one chunk: exactly rawCidOf of that sha256). The digest binds the source and
//               these declared values whether or not the bytes are on hand: it is a commitment to
//               the instructions, not proof they were checked. Two separate ways in:
//               - loadSeed / parseSeed (a Seed, the only thing the engine runs): reads each blob
//                 from the operator's local checkout of the repo (SourceReader; source.ts
//                 gitSources, `--source-repo name=DIR`), at that commit, and refuses the pack
//                 unless the blob's length, sha256, media checks (as for `file`) and IPFS root
//                 (ipfsCidOf) are the step's. A pack never says where a repo is, and nothing is
//                 fetched.
//               - inspectSeed (a SeedInspection: no bytes, and not a Seed): checks the same
//                 declared grammar, reads no repo, and names the sourced steps it did not prove
//                 (`unverified`). The digest is the same as the verified load's.
//               The engine proves every sourced step again from the repos before its first send
//               (engine.ts runSeed, sourcedProblems), on every run and resume.
//     move    { file: <file step>, name, to?: <folder, path or root step> }
//               the curator's own entry for that file, renamed to `name` (and, with `to`, moved
//               to that folder): the SDK's planMoveEntries, one RELEASE of the old name and one
//               BIND of the new, in one publication. The file object is the same (its subject,
//               versions and the links to it keep); the old name no longer lists for this
//               curator. Only the curator's own file: planMoveEntries moves only the writer's
//               own entries (NOT_YOURS). A poll is not moved: its comment thread is named after
//               its file name (thread-source.ts commentThread), so a rename would leave its
//               comments behind. Nor an external step: a rerun proves a moved file at its later
//               name by planning it there, and an external step's plan always reads its address
//               back through a gateway (verify: true), which that proof would add. The engine stops, sending nothing, when the new name already
//               holds another file of this curator's, and a step already done on chain sends
//               nothing (the old name is not this curator's, the new one holds this file)
//   extends   optional: another content folder beside this one (its name only); its curators and
//             steps come first, its text files read from its own folder. That pack may extend
//             another in turn (a pack named twice in the chain is refused as a cycle).
// Text files are UTF-8 and inside the content folder. A file or edit step may name a `mediaType`
// (default text/markdown; also text/plain, image/svg+xml, application/json, text/css, and two
// binary types, image/png and image/jpeg). Only Markdown may say {{a}} or {{b}} for a curator's
// name; any other type is published byte for byte, an SVG with a script, an event handler or a
// reference outside itself is refused, and a PNG or JPEG must start with its format's signature.
// A binary step's `text` holds its bytes in base64 (contentBytes gives the bytes back).
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isAbsolute, join, normalize, sep } from 'node:path';
import { foldWord } from '@efs/sdk';
import { checkWord } from '@efs/sdk/tags';

export const SEED_SCHEMA = 'efs-seed/1';
export const CURATORS = ['a', 'b'] as const;
export type CuratorKey = (typeof CURATORS)[number];

/** A text file's largest size: what one inline revision holds comfortably (the planner splits above). */
const MAX_TEXT = 16 * 1024;

const MARKDOWN = 'text/markdown';
const HTML = 'text/html';
/** The media types a step may name: text a reader shows safely (an SVG only as an image). */
export const TEXT_TYPES: readonly string[] = [
  MARKDOWN,
  'text/plain',
  'image/svg+xml',
  'application/json',
  'text/css',
];
/** The binary media types a step may name (read as bytes, carried as base64 in the step). */
export const BINARY_TYPES: readonly string[] = ['image/png', 'image/jpeg'];
/** The bytes each binary type must start with (what the client's media sniffing reads). */
const SIGNATURES: Readonly<
  Record<string, { readonly bytes: readonly (number | undefined)[]; readonly name: string }>
> = {
  'image/png': { bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], name: 'PNG' },
  'image/jpeg': { bytes: [0xff, 0xd8, 0xff], name: 'JPEG' },
  // RIFF, any four bytes of length, WEBP.
  'image/webp': {
    bytes: [
      0x52,
      0x49,
      0x46,
      0x46,
      undefined,
      undefined,
      undefined,
      undefined,
      0x57,
      0x45,
      0x42,
      0x50,
    ],
    name: 'WebP',
  },
  // "%PDF-" at byte 0: exactly the client's isPdf (apps/web/src/apps/files/preview-model.ts), the
  // test classifyContent applies before it shows bytes as a PDF. external.test.ts fails if the two
  // drift.
  'application/pdf': { bytes: [0x25, 0x50, 0x44, 0x46, 0x2d], name: 'PDF' },
};

/**
 * The media types an external (IPFS) step may name: pictures and PDFs, checked by their signature,
 * and Markdown and HTML, checked as exact UTF-8 text (externalTextProblem).
 */
export const EXTERNAL_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/webp',
  MARKDOWN,
  HTML,
  'application/pdf',
];

/** The external types that are text: checked by externalTextProblem, not by a signature. */
const EXTERNAL_TEXT_TYPES: readonly string[] = [MARKDOWN, HTML];

/**
 * Why these bytes may not be an external file of this media type, or undefined: a text type must
 * be exact UTF-8 (externalTextProblem; HTML may keep a leading byte-order mark), any other must
 * start with its signature. The same checks for a `file` step and a `source` step.
 */
export function externalBytesProblem(mediaType: string, bytes: Uint8Array): string | undefined {
  if (EXTERNAL_TEXT_TYPES.includes(mediaType))
    return externalTextProblem(bytes, mediaType === HTML ? 'allow' : 'refuse');
  const sig = SIGNATURES[mediaType];
  if (!sig?.bytes.every((b, i) => b === undefined || bytes[i] === b))
    return `not a ${sig?.name} (no ${sig?.name} signature)`;
  return undefined;
}

/**
 * Why these bytes may not be an external text file, or undefined: they must be UTF-8 that decodes
 * and encodes back to exactly these bytes (nothing the decoder drops or replaces), so the text a
 * reader is shown is the file the CID names. A leading byte-order mark is refused, except for
 * HTML (`leadingMark`): a browser reads an HTML page's leading mark as its encoding and drops it,
 * and the catalog's games are pinned byte for byte, mark included (the EFS owner: no game is
 * cut). The decoder keeps the mark (ignoreBOM), so the round trip still covers it. A U+FEFF
 * anywhere else is an ordinary character that round-trips, and is left alone. A curator
 * placeholder ({{a}}, {{b}}) is refused too: an on-chain Markdown step renders it, but an external
 * file's bytes are fixed by its CID, so it would be published as written.
 */
export function externalTextProblem(
  bytes: Uint8Array,
  leadingMark: 'refuse' | 'allow' = 'refuse',
): string | undefined {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return 'not UTF-8 text';
  }
  if (text.charCodeAt(0) === 0xfeff && leadingMark === 'refuse')
    return 'text with a byte-order mark';
  const back = new TextEncoder().encode(text);
  if (back.length !== bytes.length || back.some((b, i) => b !== bytes[i]))
    return 'text that does not encode back to its bytes';
  if (/\{\{(a|b)\}\}/.test(text))
    return 'a curator placeholder ({{a}} or {{b}}) in external text: its bytes are fixed by its CID, so it is never rendered';
  return undefined;
}

/**
 * How this seed adds a file to IPFS: one versioned recipe, kept here and in the docs, never on a
 * chain. A bare file (no wrapping directory), CIDv1, sha2-256, raw leaves, fixed chunks of
 * 1,048,576 bytes, Kubo's balanced layout with at most 174 links per node, no mode, no mtime, no
 * inlined blocks. A file of one chunk is one raw block (rawCidOf); a larger one is a tree of
 * dag-pb UnixFS nodes over its raw chunks (ipfsCidOf). Both are computed here from the bytes, with
 * no IPFS node and no network.
 *
 * Other ways to add a file are not wrong (IPIP-0499's unixfs-v1-2025 profile uses 1024 links per
 * node), and they name the same bytes with other CIDs. This seed refuses them only because it
 * re-pins its files deterministically: one recipe, one CID per file. That is this seed's rule, not
 * an EFS one. A change to any parameter is a new recipe, with a new id.
 */
export const IPFS_RECIPE = {
  id: 'efs-seed-unixfs/1',
  cidVersion: 1,
  hash: 'sha2-256',
  rawLeaves: true,
  chunkSize: 1024 * 1024,
  layout: 'balanced',
  maxLinks: 174,
  wrapWithDirectory: false,
  mode: false,
  mtime: false,
  inline: false,
} as const;

/**
 * IPFS_RECIPE as `ipfs add` flags (Kubo 0.43.1), for whoever adds or pins a pack's files. Each
 * parameter is a flag, never left to the node's Import config: Import.UnixFSFileMaxLinks,
 * Import.UnixFSDAGLayout (trickle) and Import.HashFunction each change the CID when set, and these
 * flags override them (checked with `ipfs add --only-hash`, 2026-12-20). Kubo's defaults for the
 * rest (no wrapping directory, no inlining, no mode or mtime) are the recipe's. One setting has no
 * flag: Import.UnixFSPBNodeFieldOrder "data-first" changes the CID too. So the root the node
 * returns must be the step's locator (ipfsCidOf of the bytes), or the file is not pinned for the
 * seed.
 */
export const IPFS_ADD_FLAGS: readonly string[] = [
  `--cid-version=${IPFS_RECIPE.cidVersion}`,
  '--raw-leaves',
  `--chunker=size-${IPFS_RECIPE.chunkSize}`,
  `--max-file-links=${IPFS_RECIPE.maxLinks}`,
  '--trickle=false',
  `--hash=${IPFS_RECIPE.hash}`,
];

/**
 * The most a reader reads of one file by default: the EFS SDK's whole-file read cap (`maxBytes`,
 * default 50 MiB, sdk-v2 packages/sdk/src/files/bytes.ts), which the client does not change (its
 * gateways set no maxBytes, apps/web/src/session/reader.ts). Not a limit on what the seed takes: a
 * larger external file is taken as given, with a warning (Seed.warnings).
 */
export const READER_DEFAULT_MAX_BYTES = 50 * 1024 * 1024;

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

/** RFC 4648 base32, lower case, no padding (multibase "b"). */
function base32(bytes: Uint8Array): string {
  let out = '';
  let bits = 0;
  let value = 0;
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

const RAW = 0x55;
const DAG_PB = 0x70;

/** RFC 4648 base32 decoded, or undefined unless `text` is its canonical lower-case unpadded form. */
function base32Canonical(text: string): Uint8Array | undefined {
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const ch of text) {
    const v = BASE32.indexOf(ch);
    if (v < 0) return undefined;
    value = ((value << 5) | v) & 0xffff;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  const bytes = new Uint8Array(out);
  // Re-encoded, it must be the same text: no stray padding bits, no extra character.
  return base32(bytes) === text ? bytes : undefined;
}

/** A CIDv1's bytes: version 1, the codec, multihash sha2-256 (0x12) of 32 bytes (0x20), the digest. */
const cidBytes = (codec: number, sha256: Uint8Array): Uint8Array =>
  new Uint8Array([0x01, codec, 0x12, 0x20, ...sha256]);

/**
 * The CID of bytes stored as one raw IPFS block: CIDv1 (0x01), codec raw (0x55), multihash
 * sha2-256 (0x12) of 32 bytes (0x20), then the digest, in base32 ("b…", so "bafkrei…").
 */
export function rawCidOf(sha256: Uint8Array): string {
  return `b${base32(cidBytes(RAW, sha256))}`;
}

/** A protobuf varint (unsigned, up to 2^53). */
function varint(n: number): number[] {
  const out: number[] = [];
  let v = n;
  while (v >= 0x80) {
    out.push((v % 0x80) | 0x80);
    v = Math.floor(v / 0x80);
  }
  out.push(v);
  return out;
}

/** One chunk of a file: its sha256 and length. */
export interface IpfsLeaf {
  readonly sha256: Uint8Array;
  readonly size: number;
}

/** A node of the tree: its CID's bytes, the file bytes under it, and its whole DAG's size (Tsize). */
interface TreeNode {
  readonly cid: Uint8Array;
  readonly fileSize: number;
  readonly dagSize: number;
}

/**
 * A UnixFS file node over `children`, as Kubo encodes it: a dag-pb PBNode with its Links first
 * (each the child's CID, an empty Name, and the child's Tsize), then its Data, a UnixFS message of
 * Type File (2), the filesize, and each child's file size (blocksizes, one field each). No Data
 * bytes (the leaves hold them), no mode, no mtime.
 */
function fileNode(children: readonly TreeNode[]): TreeNode {
  const fileSize = children.reduce((n, c) => n + c.fileSize, 0);
  const unixfs = [
    0x08,
    0x02,
    0x18,
    ...varint(fileSize),
    ...children.flatMap((c) => [0x20, ...varint(c.fileSize)]),
  ];
  const links = children.flatMap((c) => {
    const link = [0x0a, ...varint(c.cid.length), ...c.cid, 0x12, 0x00, 0x18, ...varint(c.dagSize)];
    return [0x12, ...varint(link.length), ...link];
  });
  const block = new Uint8Array([...links, 0x0a, ...varint(unixfs.length), ...unixfs]);
  return {
    cid: cidBytes(DAG_PB, createHash('sha256').update(block).digest()),
    fileSize,
    dagSize: block.length + children.reduce((n, c) => n + c.dagSize, 0),
  };
}

/**
 * The root CID of a file from its chunks, in order, by Kubo's balanced layout with at most
 * `maxLinks` links per node (boxo's importer/balanced): one chunk is its raw block; otherwise the
 * root grows a level at a time, each new root holding the last one first and then as many full
 * subtrees of the same depth as the chunks fill.
 */
export function unixfsRootOf(
  leaves: readonly IpfsLeaf[],
  maxLinks: number = IPFS_RECIPE.maxLinks,
): string {
  if (!Number.isSafeInteger(maxLinks) || maxLinks < 2)
    throw new Error(`maxLinks must be a whole number of at least 2, not ${maxLinks}`);
  if (leaves.length === 0) throw new Error('a file has at least one chunk (an empty one)');
  let at = 0;
  const leaf = (): TreeNode => {
    const l = leaves[at++] as IpfsLeaf;
    return { cid: cidBytes(RAW, l.sha256), fileSize: l.size, dagSize: l.size };
  };
  const fill = (children: TreeNode[], depth: number): TreeNode => {
    while (children.length < maxLinks && at < leaves.length)
      children.push(depth === 1 ? leaf() : fill([], depth - 1));
    return fileNode(children);
  };
  let root = leaf();
  for (let depth = 1; at < leaves.length; depth++) root = fill([root], depth);
  return `b${base32(root.cid)}`;
}

/**
 * The CID Kubo gives `bytes` added by IPFS_RECIPE (IPFS_ADD_FLAGS), computed here: the bytes cut
 * into chunks of `chunkSize` (an empty file is one empty chunk), then unixfsRootOf. A file of one
 * chunk is its raw CID (rawCidOf of its sha256). `chunkSize` and `maxLinks` are the recipe's
 * unless given (tests use small ones).
 */
export function ipfsCidOf(
  bytes: Uint8Array,
  o: { readonly chunkSize?: number; readonly maxLinks?: number } = {},
): string {
  const chunk = o.chunkSize ?? IPFS_RECIPE.chunkSize;
  if (!Number.isSafeInteger(chunk) || chunk < 1)
    throw new Error(`chunkSize must be a whole number of at least 1, not ${chunk}`);
  const leaves: IpfsLeaf[] = [];
  for (let at = 0; at < bytes.length || leaves.length === 0; at += chunk) {
    const piece = bytes.subarray(at, Math.min(at + chunk, bytes.length));
    leaves.push({ sha256: createHash('sha256').update(piece).digest(), size: piece.length });
  }
  return unixfsRootOf(leaves, o.maxLinks);
}

/**
 * Why `locator` can't be the address of `bytes`, or undefined: it must be ipfs:// and the CID
 * IPFS_RECIPE gives exactly these bytes (ipfsCidOf): a raw CID (bafkrei…) for a file of one chunk,
 * the UnixFS root (bafybei…) for a larger one. This ties the pack's CID to its local bytes,
 * offline, so the seed and whoever pins name each file one way. A reader relies on something
 * else: the record's whole-file size and sha256, checked against the bytes it is served. That
 * proves the completed bytes, and no more: not that a gateway holds them (the engine reads each
 * one back before it publishes), not the DAG a node walks, not a partial range, and not that the
 * file is safe to run.
 */
export function externalProblem(locator: string, bytes: Uint8Array): string | undefined {
  const m = /^ipfs:\/\/([^/?#]+)$/.exec(locator);
  if (!m) return 'expected ipfs://<cid>, with nothing after the CID';
  const cid = m[1] as string;
  const want = ipfsCidOf(bytes);
  if (cid === want) return undefined;
  const { id, chunkSize, maxLinks } = IPFS_RECIPE;
  if (cid.startsWith('Qm'))
    return `a CIDv0 (Qm…): this seed takes only the CIDv1 its recipe (${id}) gives these bytes, ${want}`;
  if (!/^baf(kre|ybe)i[a-z2-7]+$/.test(cid))
    return 'not a CIDv1 of a raw block (bafkrei…) or a UnixFS file (bafybei…), in lower-case base32';
  if (bytes.length <= chunkSize)
    return cid.startsWith('bafybei')
      ? `a dag-pb CID for a file of one chunk (${bytes.length} bytes, at most ${chunkSize}): by this seed's recipe (${id}) it is one raw block, ${want}`
      : `the CID is not these bytes (their raw CID is ${want})`;
  if (cid.startsWith('bafkrei'))
    return `a raw single-block CID for ${bytes.length} bytes, more than one ${chunkSize}-byte chunk: by this seed's recipe (${id}) their CID is the UnixFS root ${want}`;
  return `the CID is not these bytes as this seed adds them (${id}: CIDv1, raw leaves, ${chunkSize}-byte chunks, balanced, ${maxLinks} links per node), whose root is ${want}. The same bytes added another way (another chunk size or width, trickle, a wrapping directory) have another CID, and this seed re-pins by its one recipe`;
}

/**
 * Why `locator` can't be the address of a file of `length` bytes with this `sha256` (0x…), or
 * undefined: what can be checked with no bytes. A file of one chunk is one raw block, so its CID
 * is exactly rawCidOf(sha256); a larger one's is a UnixFS root (bafybei…), whose value only the
 * bytes give (externalProblem, in a verified load).
 */
export function declaredLocatorProblem(
  locator: string,
  length: number,
  sha256: string,
): string | undefined {
  const m = /^ipfs:\/\/([^/?#]+)$/.exec(locator);
  if (!m) return 'expected ipfs://<cid>, with nothing after the CID';
  const cid = m[1] as string;
  const { id, chunkSize } = IPFS_RECIPE;
  if (cid.startsWith('Qm'))
    return `a CIDv0 (Qm…): this seed takes only the CIDv1 its recipe (${id}) gives the bytes`;
  if (!/^baf(kre|ybe)i[a-z2-7]+$/.test(cid))
    return 'not a CIDv1 of a raw block (bafkrei…) or a UnixFS file (bafybei…), in lower-case base32';
  if (length <= chunkSize) {
    const want = rawCidOf(Buffer.from(sha256.slice(2), 'hex'));
    return cid === want
      ? undefined
      : `a file of one chunk (${length} bytes, at most ${chunkSize}) is one raw block by this seed's recipe (${id}): its CID is ${want}, from the declared sha256`;
  }
  if (!cid.startsWith('bafybei'))
    return `a raw single-block CID for ${length} bytes, more than one ${chunkSize}-byte chunk: by this seed's recipe (${id}) the CID is a UnixFS root (bafybei…)`;
  // The one form a root can take (Codex, 2026-12-20): canonical base32 of a CIDv1, dag-pb (0x70),
  // sha2-256 (0x12) of 32 bytes (0x20): 36 bytes, 59 characters with the "b". Which root it is
  // only the bytes say (externalProblem), so it stays unverified until they are read; the proof
  // before any send recomputes it.
  const bytes = base32Canonical(cid.slice(1));
  if (
    cid.length !== 59 ||
    !bytes ||
    bytes.length !== 36 ||
    bytes[0] !== 0x01 ||
    bytes[1] !== DAG_PB ||
    bytes[2] !== 0x12 ||
    bytes[3] !== 0x20
  )
    return `not a UnixFS root this seed's recipe (${id}) can give: a root is a CIDv1, dag-pb, sha2-256 of 32 bytes, in canonical lower-case base32 (59 characters, bafybei…)`;
  return undefined;
}

/** Where a `source` step's bytes are: one blob in a git repo at one commit (never HEAD). */
export interface SourceRef {
  /** owner/name, lower case (efs-project/content): the operator maps it to a local checkout. */
  readonly repo: string;
  /** A full 40-hex commit sha, lower case. */
  readonly commit: string;
  /** Repo-relative, `/`-separated, with no `.`, `..` or empty segment and no backslash. */
  readonly path: string;
}

/**
 * Reads a source's exact bytes, the blob at that commit and path, or throws saying why it can't
 * (source.ts gitSources). Never a fetch: the operator names where each repo is checked out.
 */
export type SourceReader = (source: SourceRef) => Uint8Array;

/** A source as one line: repo@commit:path. */
export const sourceText = (s: SourceRef): string => `${s.repo}@${s.commit}:${s.path}`;

/** Why `path` is not a safe repo-relative path, or undefined. */
export function sourcePathProblem(path: string): string | undefined {
  if (path.length === 0) return 'an empty path';
  if (path.includes('\\')) return 'a path with a backslash (use / between folders)';
  if (/\p{Cc}/u.test(path)) return 'a path with a control character';
  // A lone surrogate has no UTF-8 form: it could only be matched by a name git doesn't hold.
  if (!path.isWellFormed()) return 'a path with an unpaired surrogate (not Unicode text)';
  if (path.startsWith('/')) return 'an absolute path (it is relative to the repo)';
  for (const part of path.split('/')) {
    if (part === '') return 'a path with an empty segment (// or a trailing /)';
    if (part === '.' || part === '..') return `a path with a "${part}" segment`;
  }
  return undefined;
}

/** A step's `source`, checked and in one order (repo, commit, path), or throws. */
function sourceRef(raw: unknown, where: string): SourceRef {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw))
    return fail(where, 'expected { repo, commit, path }');
  const r = raw as Record<string, unknown>;
  const extra = Object.keys(r).filter((k) => !['repo', 'commit', 'path'].includes(k));
  if (extra.length) fail(where, `takes only repo, commit and path, not ${extra.join(', ')}`);
  const { repo, commit, path } = r;
  if (
    typeof repo !== 'string' ||
    !/^[a-z0-9][a-z0-9._-]{0,99}\/[a-z0-9][a-z0-9._-]{0,99}$/.test(repo)
  )
    fail(`${where}.repo`, 'an owner/name in lower case (efs-project/content)');
  if (typeof commit !== 'string' || !/^[0-9a-f]{40}$/.test(commit))
    fail(
      `${where}.commit`,
      'a full commit sha, 40 lower-case hex digits: never a branch, a tag, HEAD or a short sha',
    );
  if (typeof path !== 'string') return fail(`${where}.path`, 'expected a repo-relative path');
  const bad = sourcePathProblem(path);
  if (bad) fail(`${where}.path`, bad);
  return { repo: repo as string, commit: commit as string, path };
}

type ExternalStepOf = Extract<Step, { do: 'external' }>;
/** An external step whose bytes are one blob in a git repo at one commit. */
export type SourcedStep = ExternalStepOf & { readonly source: SourceRef };

const isSourced = (s: Step): s is SourcedStep => s.do === 'external' && s.source !== undefined;

/**
 * Why `bytes` are not exactly what a sourced step declares, or undefined: its length, its sha256,
 * its media type's checks (externalBytesProblem) and its IPFS root by this seed's recipe
 * (externalProblem).
 */
export function sourcedBytesProblem(
  step: Pick<ExternalStepOf, 'mediaType' | 'locator' | 'sha256' | 'length'>,
  bytes: Uint8Array,
): string | undefined {
  if (bytes.length !== step.length)
    return `the blob is ${bytes.length} bytes, and the step declares ${step.length}`;
  const sha = `0x${createHash('sha256').update(bytes).digest('hex')}`;
  if (sha !== step.sha256)
    return `the blob's sha256 is ${sha}, and the step declares ${step.sha256}`;
  return externalBytesProblem(step.mediaType, bytes) ?? externalProblem(step.locator, bytes);
}

/**
 * Every sourced step that `read` does not prove, each with why: read from its repo at its commit
 * and checked by sourcedBytesProblem. All of them, never only the first. With no reader, every
 * sourced step is unproven. The engine runs this before its first send (runSeed).
 */
export function sourcedProblems(
  steps: readonly Step[],
  read: SourceReader | undefined,
): readonly string[] {
  const problems: string[] = [];
  for (const step of steps.filter(isSourced)) {
    const at = `${step.id} (${sourceText(step.source)})`;
    if (!read) {
      problems.push(`${at}: no local checkout of ${step.source.repo} was given (--source-repo)`);
      continue;
    }
    let bytes: Uint8Array;
    try {
      bytes = read(step.source);
    } catch (e) {
      problems.push(`${at}: ${e instanceof Error ? e.message : String(e)}`);
      continue;
    }
    const bad = sourcedBytesProblem(step, bytes);
    if (bad) problems.push(`${at}: ${bad}`);
  }
  return problems;
}

/**
 * The warning for an external file larger than a reader reads by default (`readerMaxBytes`,
 * READER_DEFAULT_MAX_BYTES unless a test gives a smaller one), or undefined. The seed still takes
 * it. Printed before anything is sent, so it says only what is true then.
 */
export function externalSizeWarning(
  where: string,
  length: number,
  readerMaxBytes: number = READER_DEFAULT_MAX_BYTES,
): string | undefined {
  if (length <= readerMaxBytes) return undefined;
  const MiB = 1024 * 1024;
  const inMiB = readerMaxBytes % MiB === 0 ? ` (${readerMaxBytes / MiB} MiB)` : '';
  return `${where}: ${length} bytes, over the ${readerMaxBytes} bytes${inMiB} a reader reads of one file by default (the EFS SDK's maxBytes for a whole-file read; the client keeps it): a reader is told the file is too large to open unless that limit is raised. The seed takes the file as given.`;
}

/** The bytes a file or edit step publishes: UTF-8 text, or a binary type's base64 decoded. */
export function contentBytes(step: {
  readonly text: string;
  readonly mediaType: string;
}): Uint8Array {
  return BINARY_TYPES.includes(step.mediaType)
    ? new Uint8Array(Buffer.from(step.text, 'base64'))
    : new TextEncoder().encode(step.text);
}

/**
 * Why an SVG may not be seeded, or undefined: no script, no event handler, no foreignObject, and
 * no reference outside the file (href or url() to anything but #id). The client shows an SVG
 * only as an image, where none of these run; this keeps the published bytes clean as well.
 */
export function svgProblem(svg: string): string | undefined {
  if (/<script\b/i.test(svg)) return 'an SVG with a script';
  if (/<foreignObject\b/i.test(svg)) return 'an SVG with foreignObject';
  if (/\son[a-z]+\s*=/i.test(svg)) return 'an SVG with an event handler';
  if (/\bhref\s*=\s*["'](?!#)/i.test(svg)) return 'an SVG that links outside itself';
  if (/url\(\s*["']?(?!#)/i.test(svg)) return 'an SVG that loads something outside itself';
  if (/@import\b/i.test(svg)) return 'an SVG that imports a stylesheet';
  return undefined;
}

export type Step =
  | {
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'folder';
      readonly name: string;
      /** The curator's own earlier folder it goes in; absent, the curator's home. */
      readonly in?: string;
    }
  | {
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'path';
      readonly words: readonly string[];
    }
  | {
      readonly id: string;
      readonly by: CuratorKey;
      /** The shared root (`/`): the SDK's { kind: "root" }. */
      readonly do: 'root';
    }
  | {
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'file';
      readonly in: string;
      readonly name: string;
      readonly text: string;
      readonly mediaType: string;
    }
  | {
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'link';
      readonly in: string;
      readonly name: string;
      readonly target: string;
    }
  | {
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'tag';
      readonly topic: readonly string[];
      readonly targets: readonly string[];
    }
  | {
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'edit';
      readonly file: string;
      readonly text: string;
      readonly mediaType: string;
    }
  | {
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'adopt';
      readonly revision: string;
    }
  | {
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'poll';
      readonly in: string;
      readonly name: string;
      readonly question: string;
      readonly choices: readonly { readonly label: string; readonly target: string }[];
      readonly gate: PollGate;
      /** The chain that must count this poll (PM 2026-12-09): the run refuses any other. */
      readonly countedOn?: number;
    }
  | {
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'vote';
      readonly poll: string;
      readonly choice: number;
    }
  | {
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'mark';
      readonly words: readonly string[];
    }
  | {
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'move';
      /** The file step whose entry moves: the curator's own. */
      readonly file: string;
      /** The new name. */
      readonly name: string;
      /** The folder, path or root step it moves to; absent, it stays where it is (a rename). */
      readonly to?: string;
    }
  | ({
      readonly id: string;
      readonly by: CuratorKey;
      readonly do: 'external';
      readonly in: string;
      readonly name: string;
      readonly mediaType: string;
      readonly locator: string;
      /** The bytes' sha256 (0x…) and length: from the local copy, or declared with a source. */
      readonly sha256: string;
      readonly length: number;
    } & (
      | {
          /** The local copy, as seed.json names it (the bytes are in Seed.external). */
          readonly file: string;
          readonly source?: never;
        }
      | {
          /** The blob in a git repo at one commit (proven by a verified load, never by inspect). */
          readonly source: SourceRef;
          readonly file?: never;
        }
    ));

/**
 * Which gate a poll step counts through: "test" is contracts-v2's TestGate (anyone can let anyone
 * vote; readers label it TEST), for rehearsals; "biomapper" is the BiomapperGate over Humanode's
 * BiomapperLog on the chain, in its current generation.
 */
export type PollGate = 'test' | 'biomapper';

/**
 * Only loadSeed and parseSeed make a Seed: every external step's bytes were read and checked
 * (a sourced one from its repo at its commit). Not exported, so nothing else can make one, and a
 * SeedInspection (inspectSeed) is never a Seed.
 */
const PROVEN: unique symbol = Symbol('seed: every external step proven');

/** A checked seed: names as given, every text read and rendered, every external step's bytes proven. */
export interface Seed {
  readonly [PROVEN]: true;
  readonly names: Readonly<Record<CuratorKey, string>>;
  readonly steps: readonly Step[];
  /** sha256 of the rendered steps: a gas reference is valid only for the content it was measured on. */
  readonly digest: string;
  /** Each external step's bytes, by step id (bound to the digest through the step's sha256). */
  readonly external: ReadonlyMap<string, Uint8Array>;
  /** What the seed takes but a reader may not open (externalSizeWarning); not in the digest. */
  readonly warnings: readonly string[];
}

/**
 * A pack read with no repo (inspectSeed): the same steps and digest as its verified load, and the
 * sourced steps nobody proved. It holds no external bytes and is not a Seed, so the engine, a
 * rehearsal's gas reference and a receipt can't take it.
 */
export interface SeedInspection {
  readonly names: Readonly<Record<CuratorKey, string>>;
  readonly steps: readonly Step[];
  readonly digest: string;
  /** The sourced external steps whose bytes were not read: their length, sha256 and root are declared only. */
  readonly unverified: readonly string[];
  readonly warnings: readonly string[];
}

/**
 * A display name: 1 to 40 characters on one line, no control or format characters (no bidi
 * overrides). Throws with `where` in the message.
 */
export function curatorName(raw: unknown, where: string): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (name.length === 0 || name.length > 40 || /[\p{Cc}\p{Cf}]/u.test(name))
    throw new Error(`${where} is a name of 1 to 40 characters on one line`);
  return name;
}

const fail = (where: string, what: string): never => {
  throw new Error(`seed: ${where}: ${what}`);
};

const str = (v: unknown, where: string): string =>
  typeof v === 'string' && v.length > 0 ? v : fail(where, 'expected a non-empty string');

const readDoc = (dir: string): Record<string, unknown> => {
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(join(dir, 'seed.json'), 'utf8'));
  } catch (e) {
    return fail(join(dir, 'seed.json'), e instanceof Error ? e.message : 'unreadable');
  }
  if (typeof doc !== 'object' || doc === null || Array.isArray(doc))
    return fail(join(dir, 'seed.json'), 'not a JSON object');
  return doc as Record<string, unknown>;
};

/** The content folder a pack extends (beside it), or undefined. Checked again by loadSeed. */
export function baseFolderOf(dir: string): string | undefined {
  const base = readDoc(dir).extends;
  return typeof base === 'string' ? join(dir, '..', base) : undefined;
}

/** Where a step's text files are read from: the content folder of the pack that names the step. */
const ORIGIN = Symbol('origin');

/**
 * Runs a fold, saying plainly when a non-ASCII word met a fold not loaded yet (the SDK's MISUSE
 * FOLD_NOT_LOADED): the caller awaits loadWordFold() (@efs/sdk) before loading a seed.
 */
function foldLoaded<T>(fold: () => T, where: string): T {
  try {
    return fold();
  } catch (e) {
    const code = (e as { details?: { code?: unknown } }).details?.code;
    if (code === 'FOLD_NOT_LOADED')
      return fail(
        where,
        'a word with a non-ASCII character: await loadWordFold() (@efs/sdk) before loading the seed',
      );
    throw e;
  }
}

/** What reads a pack's text files: the file as named, for the step that names it. */
type ReadFile = (file: string, step?: Record<PropertyKey, unknown>, binary?: boolean) => string;

/**
 * Reads a content folder. Its words are folded as it is read: await loadWordFold() (@efs/sdk)
 * first, for a word with a non-ASCII character. `names` overrides the curators' names (the local
 * demo's flags). `sources` reads a sourced external step's blob (source.ts gitSources): a pack with
 * one is refused without it.
 */
export function loadSeed(
  dir: string,
  names?: Partial<Record<CuratorKey, string>>,
  { sources }: { readonly sources?: SourceReader } = {},
): Seed {
  const { doc, read } = packOf(dir);
  return parseSeed(doc, read, names, sources ? { sources } : {});
}

/**
 * Reads a content folder as loadSeed does, without reading any repo: the declared grammar only
 * for a sourced step, which is named in `unverified`. Never a Seed (SeedInspection).
 */
export function inspectSeed(
  dir: string,
  names?: Partial<Record<CuratorKey, string>>,
): SeedInspection {
  const { doc, read } = packOf(dir);
  return inspectSeedDoc(doc, read, names);
}

/**
 * Reads a content folder as loadSeed does, with every sourced external step left out: for the
 * local launcher (tools/dev/arcade.ts seedPack), which reads no other repo. The whole pack is
 * checked first as inspectSeed checks it (a sourced step's declared grammar too); then the rest is
 * loaded and proven as loadSeed loads it. `seed` is that rest, so its digest is not the pack's;
 * `leftOut` is the sourced steps, as declared. A step that names a left-out step (a link to it) is
 * refused as naming no earlier step: nothing is dropped quietly.
 */
export function loadSeedLeavingOutSourced(
  dir: string,
  names?: Partial<Record<CuratorKey, string>>,
): { readonly seed: Seed; readonly leftOut: readonly SourcedStep[] } {
  const { doc, read } = packOf(dir);
  const whole = inspectSeedDoc(doc, read, names);
  const leftOut = whole.steps.filter(isSourced);
  if (leftOut.length === 0) return { seed: parseSeed(doc, read, names), leftOut };
  const gone = new Set(leftOut.map((s) => s.id));
  const d = doc as Record<string, unknown>;
  const steps = (d.steps as unknown[]).filter(
    (s) => !(typeof s === 'object' && s !== null && gone.has((s as { id?: unknown }).id as string)),
  );
  return { seed: parseSeed({ ...d, steps }, read, names), leftOut };
}

/** A content folder's seed.json, with the packs it extends merged in, and how to read its files. */
function packOf(dir: string): { readonly doc: unknown; readonly read: ReadFile } {
  const doc = readDoc(dir);
  if (doc.extends === undefined)
    return { doc, read: (file, _step, binary) => readText(dir, file, binary) };
  // The packs this one stands on, nearest first: each `extends` a content folder beside it, and
  // that one may extend another (the library wiki pack extends the cleanup, which extends the
  // library). No depth limit is needed: a folder named twice is a cycle, and is refused.
  const chain: { readonly dir: string; readonly doc: Record<string, unknown> }[] = [{ dir, doc }];
  for (let at = chain[0]; at?.doc.extends !== undefined; at = chain[chain.length - 1]) {
    const base = at.doc.extends;
    if (typeof base !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(base))
      return fail('extends', 'the name of a content folder beside this one');
    const baseDir = join(at.dir, '..', base);
    if (chain.some((c) => normalize(c.dir) === normalize(baseDir)))
      return fail('extends', `${base} is already in this pack's chain: a cycle`);
    const parent = readDoc(baseDir);
    if (parent.schema !== doc.schema) return fail('extends', `${base} has another schema`);
    chain.push({ dir: baseDir, doc: parent });
  }
  if (chain.some((c) => !Array.isArray(c.doc.steps))) return fail('steps', 'expected a list');
  const tagged = (c: (typeof chain)[number]) =>
    (c.doc.steps as unknown[]).map((s) =>
      typeof s === 'object' && s !== null ? Object.assign({}, s, { [ORIGIN]: c.dir }) : s,
    );
  const merged = {
    schema: doc.schema,
    curators: chain.find((c) => c.doc.curators !== undefined)?.doc.curators,
    // The farthest base's steps first, then each pack's own, this one's last.
    steps: [...chain].reverse().flatMap(tagged),
  };
  return {
    doc: merged,
    read: (file, step, binary) =>
      readText(typeof step?.[ORIGIN] === 'string' ? step[ORIGIN] : dir, file, binary),
  };
}

/**
 * A text file named by seed.json: a relative path that stays inside the content folder. A binary
 * file (`binary`) comes back as base64.
 */
function readText(dir: string, file: string, binary = false): string {
  const path = normalize(file);
  if (isAbsolute(path) || path === '..' || path.startsWith(`..${sep}`))
    fail(file, 'a text file must be a path inside the content folder');
  let bytes: Buffer;
  try {
    bytes = readFileSync(join(dir, path));
  } catch {
    return fail(file, 'not found in the content folder');
  }
  if (binary) return bytes.toString('base64');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  return text;
}

/**
 * Checks a parsed seed.json; `read` returns a text file's contents (for the step that names it),
 * or a binary file's bytes in base64 when `binary` is set. `readerMaxBytes` is the size over which
 * an external file is taken with a warning (externalSizeWarning): READER_DEFAULT_MAX_BYTES, and
 * smaller only in a test, so a few-byte file shows the warning. `sources` reads a sourced external
 * step's blob, which must be exactly what the step declares; a pack with a sourced step is refused
 * without it.
 */
export function parseSeed(
  doc: unknown,
  read: ReadFile,
  override: Partial<Record<CuratorKey, string>> = {},
  {
    readerMaxBytes = READER_DEFAULT_MAX_BYTES,
    sources = noSources,
  }: { readonly readerMaxBytes?: number; readonly sources?: SourceReader } = {},
): Seed {
  const { unverified: _none, ...seed } = parsePack(doc, read, override, readerMaxBytes, {
    prove: sources,
  });
  return { [PROVEN]: true, ...seed };
}

/**
 * parseSeed's checks without reading any repo: a sourced step's declared grammar only, named in
 * `unverified`. No external bytes, and never a Seed.
 */
export function inspectSeedDoc(
  doc: unknown,
  read: ReadFile,
  override: Partial<Record<CuratorKey, string>> = {},
  { readerMaxBytes = READER_DEFAULT_MAX_BYTES }: { readonly readerMaxBytes?: number } = {},
): SeedInspection {
  const { external: _bytes, ...inspection } = parsePack(doc, read, override, readerMaxBytes, {
    declared: true,
  });
  return inspection;
}

/** A verified load given no reader: a sourced step is refused, saying what is missing. */
const noSources: SourceReader = (source) => {
  throw new Error(
    `no local checkout of ${source.repo} was given (--source-repo ${source.repo}=DIR): a sourced step is read from it, at its commit, and the seed never fetches`,
  );
};

/** The one parse behind parseSeed (`prove`: every sourced blob read) and inspectSeedDoc (`declared`). */
function parsePack(
  doc: unknown,
  read: ReadFile,
  override: Partial<Record<CuratorKey, string>>,
  readerMaxBytes: number,
  mode: { readonly prove: SourceReader } | { readonly declared: true },
): Omit<Seed, typeof PROVEN> & { readonly unverified: readonly string[] } {
  if (typeof doc !== 'object' || doc === null) return fail('seed.json', 'not a JSON object');
  const d = doc as Record<string, unknown>;
  if (d.schema !== SEED_SCHEMA) fail('seed.json', `schema must be "${SEED_SCHEMA}"`);
  const curators = (d.curators ?? {}) as Record<string, { name?: unknown }>;
  for (const key of Object.keys(curators))
    if (!(CURATORS as readonly string[]).includes(key))
      fail(`curators.${key}`, 'the curators are "a" and "b"');
  const names = Object.fromEntries(
    CURATORS.map((k) => [k, curatorName(override[k] ?? curators[k]?.name, `curators.${k}.name`)]),
  ) as Record<CuratorKey, string>;
  if (names.a === names.b) fail('curators', 'the two curators need different names');
  if (!Array.isArray(d.steps) || d.steps.length === 0) return fail('steps', 'expected a list');

  /** A text file's content: Markdown gets the names; any other type goes byte for byte. */
  const render = (
    file: string,
    where: string,
    mediaType: string,
    step: Record<PropertyKey, unknown>,
  ): string => {
    if (BINARY_TYPES.includes(mediaType)) {
      const raw = read(file, step, true);
      const bytes = contentBytes({ text: raw, mediaType });
      if (bytes.length > MAX_TEXT) fail(`${where} (${file})`, `over ${MAX_TEXT} bytes`);
      const sig = SIGNATURES[mediaType];
      if (!sig || !sig.bytes.every((b, i) => bytes[i] === b))
        fail(`${where} (${file})`, `not a ${sig?.name} (no ${sig?.name} signature)`);
      return raw;
    }
    const raw = read(file, step);
    const text =
      mediaType === MARKDOWN
        ? raw.replace(/\{\{(\w+)\}\}/g, (_, k: string) =>
            k === 'a' || k === 'b'
              ? names[k]
              : fail(`${where} (${file})`, `unknown placeholder {{${k}}}`),
          )
        : raw;
    if (new TextEncoder().encode(text).length > MAX_TEXT)
      fail(`${where} (${file})`, `over ${MAX_TEXT} bytes`);
    if (mediaType === 'image/svg+xml') {
      const bad = svgProblem(text);
      if (bad) fail(`${where} (${file})`, bad);
    }
    return text;
  };
  const typeOf = (raw: unknown, where: string): string => {
    if (raw === undefined) return MARKDOWN;
    if (typeof raw !== 'string' || !(TEXT_TYPES.includes(raw) || BINARY_TYPES.includes(raw)))
      fail(`${where}.mediaType`, `one of ${[...TEXT_TYPES, ...BINARY_TYPES].join(', ')}`);
    return raw as string;
  };
  const withText = (s: Record<string, unknown>, where: string) => {
    const mediaType = typeOf(s.mediaType, where);
    return { text: render(str(s.text, `${where}.text`), where, mediaType, s), mediaType };
  };

  const kinds = new Map<string, Step['do']>();
  const need = (ref: unknown, where: string, allowed: readonly Step['do'][]): string => {
    const id = str(ref, where);
    const kind = kinds.get(id);
    if (!kind) fail(where, `"${id}" is not an earlier step`);
    if (!allowed.includes(kind as Step['do']))
      fail(where, `"${id}" is a ${kind} step; expected ${allowed.join(' or ')}`);
    return id;
  };
  const owner = new Map<string, CuratorKey>();
  /** Each poll step's number of choices. */
  const polls = new Map<string, number>();
  const external = new Map<string, Uint8Array>();
  const warnings: string[] = [];
  /** The sourced steps an inspection did not read (always empty in a verified load). */
  const unverified: string[] = [];
  /** Where each file step's entry is now: its folder step and name (a move changes it). */
  const place = new Map<string, { in: string; name: string }>();

  /**
   * An external step with a `source`: its declared length, sha256 and locator checked as far as
   * they can be with no bytes, then, in a verified load, the blob read at its commit and held to
   * them (sourcedBytesProblem). The step is built from the declared values only, so its digest is
   * the same whether the bytes were read or not.
   */
  const sourcedStep = (
    s: Record<string, unknown>,
    id: string,
    by: CuratorKey,
    where: string,
    mediaType: string,
  ): Step => {
    // Every cheap declared thing first (the caller checked mediaType): a malformed step never
    // costs a read of its blob, which may be tens of MB.
    const folder = need(s.in, `${where}.in`, ['folder', 'path', 'root']);
    const name = str(s.name, `${where}.name`);
    const source = sourceRef(s.source, `${where}.source`);
    const at = `${where} (${sourceText(source)})`;
    const sha256 =
      typeof s.sha256 === 'string' && /^0x[0-9a-f]{64}$/.test(s.sha256)
        ? s.sha256
        : fail(`${where}.sha256`, "the bytes' SHA-256: 0x and 64 lower-case hex digits");
    const length =
      typeof s.length === 'number' && Number.isSafeInteger(s.length) && s.length >= 0
        ? s.length
        : fail(`${where}.length`, 'the number of bytes, a whole number');
    const locator = str(s.locator, `${where}.locator`);
    const shape = declaredLocatorProblem(locator, length, sha256);
    if (shape) fail(at, shape);
    // Read last, once everything above holds.
    if ('declared' in mode) unverified.push(id);
    else {
      let bytes: Uint8Array;
      try {
        bytes = mode.prove(source);
      } catch (e) {
        // A refused read is always before any send: the seed loads its pack first.
        return fail(at, `${e instanceof Error ? e.message : String(e)}. Nothing was sent.`);
      }
      const bad = sourcedBytesProblem({ mediaType, locator, sha256, length }, bytes);
      if (bad) fail(at, bad);
      external.set(id, bytes);
    }
    const large = externalSizeWarning(at, length, readerMaxBytes);
    if (large) warnings.push(large);
    return {
      id,
      by,
      do: 'external',
      in: folder,
      name,
      mediaType,
      source,
      locator,
      sha256,
      length,
    };
  };

  const steps = d.steps.map((raw: unknown, i: number): Step => {
    const s = (raw ?? {}) as Record<string, unknown>;
    const at = `steps[${i}]`;
    const id = str(s.id, `${at}.id`);
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(id))
      fail(`${at}.id`, 'lower-case letters, digits and hyphens, up to 64');
    if (kinds.has(id)) fail(`${at}.id`, `"${id}" is used twice`);
    const by = s.by;
    if (by !== 'a' && by !== 'b') return fail(`${at}.by`, 'expected "a" or "b"');
    const where = `step ${id}`;
    let step: Step;
    switch (s.do) {
      case 'folder':
        step = {
          id,
          by,
          do: 'folder',
          name: str(s.name, `${where}.name`),
          ...(s.in === undefined ? {} : { in: need(s.in, `${where}.in`, ['folder']) }),
        };
        if (step.in !== undefined && owner.get(step.in) !== by)
          fail(`${where}.in`, "a folder goes in its own curator's folder");
        break;
      case 'path':
      case 'mark': {
        // Words as the SDK folds them, and as the chain's grammar takes them: a seed never writes
        // a word the client would fold or the chain would refuse. A word with a non-ASCII
        // character folds only once the fold is loaded (loadSeed's callers await loadWordFold).
        if (
          !Array.isArray(s.words) ||
          s.words.length === 0 ||
          !s.words.every((w) => {
            if (typeof w !== 'string') return false;
            const folded = foldLoaded(() => foldWord(w), `${where}.words`);
            return folded.ok && folded.word === w && checkWord(w).ok;
          })
        )
          fail(`${where}.words`, 'expected a list of folded words the chain accepts');
        step = { id, by, do: s.do, words: s.words as string[] };
        break;
      }
      case 'root':
        // The shared root, explicitly: never spelled as an empty path, a name or a home.
        for (const k of ['words', 'name', 'in'] as const)
          if (s[k] !== undefined) fail(`${where}.${k}`, 'the root step takes no words, name or in');
        step = { id, by, do: 'root' };
        break;
      case 'file':
        step = {
          id,
          by,
          do: 'file',
          in: need(s.in, `${where}.in`, ['folder', 'path', 'root']),
          name: str(s.name, `${where}.name`),
          ...withText(s, where),
        };
        break;
      case 'link':
        step = {
          id,
          by,
          do: 'link',
          in: need(s.in, `${where}.in`, ['folder', 'path', 'root']),
          name: str(s.name, `${where}.name`),
          // A file kept on IPFS is a file too (PM 2026-12-14): the engine's output for an
          // external step is a file, so the link names it like any other.
          target: need(s.target, `${where}.target`, ['file', 'external']),
        };
        break;
      case 'tag': {
        if (!Array.isArray(s.topic) || s.topic.length === 0)
          fail(`${where}.topic`, 'expected a list of segments');
        if (!Array.isArray(s.targets) || s.targets.length === 0)
          fail(`${where}.targets`, 'expected a list of file steps');
        step = {
          id,
          by,
          do: 'tag',
          topic: (s.topic as unknown[]).map((t, j) => str(t, `${where}.topic[${j}]`)),
          targets: (s.targets as unknown[]).map((t, j) =>
            need(t, `${where}.targets[${j}]`, ['file']),
          ),
        };
        break;
      }
      case 'edit': {
        const file = need(s.file, `${where}.file`, ['file', 'external']);
        if (owner.get(file) !== by) fail(`${where}.file`, `"${file}" is another curator's file`);
        step = { id, by, do: 'edit', file, ...withText(s, where) };
        break;
      }
      case 'adopt':
        step = {
          id,
          by,
          do: 'adopt',
          revision: need(s.revision, `${where}.revision`, ['file', 'edit']),
        };
        break;
      case 'poll': {
        if (!Array.isArray(s.choices) || s.choices.length < 2 || s.choices.length > 256)
          fail(`${where}.choices`, 'expected a list of 2 to 256 choices');
        const choices = (s.choices as unknown[]).map((c, j) => {
          const x = (c ?? {}) as Record<string, unknown>;
          return {
            label: str(x.label, `${where}.choices[${j}].label`),
            target: need(x.target, `${where}.choices[${j}].target`, ['file', 'edit', 'external']),
          };
        });
        if (s.gate !== 'test' && s.gate !== 'biomapper')
          fail(`${where}.gate`, 'expected "test" or "biomapper"');
        if (
          s.countedOn !== undefined &&
          !(Number.isSafeInteger(s.countedOn) && (s.countedOn as number) > 0)
        )
          fail(`${where}.countedOn`, 'expected a chain id (a positive whole number)');
        step = {
          id,
          by,
          do: 'poll',
          in: need(s.in, `${where}.in`, ['folder', 'path', 'root']),
          name: str(s.name, `${where}.name`),
          question: str(s.question, `${where}.question`),
          choices,
          gate: s.gate as PollGate,
          ...(s.countedOn === undefined ? {} : { countedOn: s.countedOn as number }),
        };
        polls.set(id, choices.length);
        break;
      }
      case 'vote': {
        const poll = need(s.poll, `${where}.poll`, ['poll']);
        const n = polls.get(poll) ?? 0;
        if (
          typeof s.choice !== 'number' ||
          !Number.isInteger(s.choice) ||
          s.choice < 0 ||
          s.choice >= n
        )
          fail(`${where}.choice`, `a choice's index, 0 to ${n - 1}`);
        step = { id, by, do: 'vote', poll, choice: s.choice as number };
        break;
      }
      case 'external': {
        const mediaType = s.mediaType;
        if (typeof mediaType !== 'string' || !EXTERNAL_TYPES.includes(mediaType))
          return fail(`${where}.mediaType`, `one of ${EXTERNAL_TYPES.join(', ')}`);
        if ((s.file === undefined) === (s.source === undefined))
          fail(
            where,
            'an external step names exactly one of `file` (a copy in the content folder) or `source` (a blob in a git repo at one commit)',
          );
        if (s.source !== undefined) {
          step = sourcedStep(s, id, by, where, mediaType);
          break;
        }
        if (s.sha256 !== undefined || s.length !== undefined)
          fail(
            where,
            'sha256 and length are declared only with `source`: with `file` they come from the file',
          );
        const file = str(s.file, `${where}.file`);
        const bytes = new Uint8Array(Buffer.from(read(file, s, true), 'base64'));
        const media = externalBytesProblem(mediaType, bytes);
        if (media) fail(`${where} (${file})`, media);
        const locator = str(s.locator, `${where}.locator`);
        const bad = externalProblem(locator, bytes);
        if (bad) fail(`${where} (${file})`, bad);
        const large = externalSizeWarning(`${where} (${file})`, bytes.length, readerMaxBytes);
        if (large) warnings.push(large);
        external.set(id, bytes);
        step = {
          id,
          by,
          do: 'external',
          in: need(s.in, `${where}.in`, ['folder', 'path', 'root']),
          name: str(s.name, `${where}.name`),
          mediaType,
          file,
          locator,
          sha256: `0x${createHash('sha256').update(bytes).digest('hex')}`,
          length: bytes.length,
        };
        break;
      }
      case 'move': {
        const file = need(s.file, `${where}.file`, ['file']);
        if (owner.get(file) !== by)
          fail(
            `${where}.file`,
            `"${file}" is another curator's file: a curator moves only its own`,
          );
        const name = str(s.name, `${where}.name`);
        const to =
          s.to === undefined ? undefined : need(s.to, `${where}.to`, ['folder', 'path', 'root']);
        const from = place.get(file) as { in: string; name: string };
        const next = { in: to ?? from.in, name };
        if (next.in === from.in && next.name === from.name)
          fail(
            `${where}`,
            `"${file}" is already ${name} there: a move needs a new name or a new folder`,
          );
        // The pack itself must not put two of this curator's files at one name.
        for (const [other, at] of place)
          if (other !== file && owner.get(other) === by && at.in === next.in && at.name === name)
            fail(
              `${where}.name`,
              `step "${other}" already puts this curator's file at ${name} there`,
            );
        place.set(file, next);
        step = { id, by, do: 'move', file, name, ...(to === undefined ? {} : { to }) };
        break;
      }
      default:
        return fail(
          `${where}.do`,
          'expected folder, path, root, file, link, tag, edit, adopt, poll, vote, mark, external or move',
        );
    }
    if (step.do === 'file') place.set(id, { in: step.in, name: step.name });
    kinds.set(id, step.do);
    owner.set(id, by);
    return step;
  });

  // A folder is read in its owner's place Lens, where only the owner's (and the default Lens's)
  // versions are chosen. So a link to the other curator's file shows as a file there only if the
  // folder's owner adopts that file (its first version or an edit of it); otherwise the row is
  // "Other" (no HEAD under the Lens) and can't be opened.
  const fileOf = (id: string) => {
    const s = steps.find((x) => x.id === id);
    return s?.do === 'edit' ? s.file : id;
  };
  steps.forEach((step) => {
    if (step.do !== 'link') return;
    // A shared path has no owner: its Lens is the reader's view, not the folder's creator.
    if (kinds.get(step.in) === 'path') return;
    const folderOwner = owner.get(step.in);
    if (!folderOwner || owner.get(step.target) === folderOwner) return;
    const adopted = steps.some(
      (a) => a.do === 'adopt' && a.by === folderOwner && fileOf(a.revision) === step.target,
    );
    if (!adopted)
      fail(
        `step ${step.id}.target`,
        `"${step.target}" is the other curator's file: add an adopt step by curator ${folderOwner} for it (or an edit of it), or the link shows as "Other" in the folder`,
      );
  });

  // The digest hashes the steps as built: a file step's sha256 and length from its local copy, a
  // sourced step's as declared, with its source. Reading the bytes adds nothing to it.
  const digest = createHash('sha256').update(JSON.stringify({ names, steps })).digest('hex');
  return { names, steps, digest, external, warnings, unverified };
}

/** The file step a step's revision belongs to (a file step itself, or the file an edit revises). */
export function fileOfStep(steps: readonly Step[], id: string): string {
  const step = steps.find((s) => s.id === id);
  if (!step) throw new Error(`seed: no step ${id}`);
  if (step.do === 'file') return step.id;
  if (step.do === 'edit') return step.file;
  throw new Error(`seed: step ${id} is not a file or an edit`);
}
