// `pnpm site:bake`: the built client as a self-contained static folder for one network, with its
// efs.config.json and deployment document baked in (the files serve:network serves from memory).
// Anyone can host the folder on any static host, under any path, with nothing else running: it
// reads the network with no wallet, and contacts that network's RPC endpoints and, when a file
// stored on IPFS, Arweave or Swarm is opened, the client's default public gateways (listed by name
// in Settings, where a reader can change or remove them). Its shipped bytes
// are the reproducible build's, unchanged, less the local dev wallet's lazy chunk (DEV_ONLY); only
// the two data files are added, and, when a game player origin other than "self" is given,
// index.html's frame-src names it in place of 'self' (the PDF page is framed from there too), and
// with a video player opted in (--video-frame) it gains that player's one origin.
//
//   pnpm build
//   pnpm site:bake --network humanode-testnet5 --deployment path/to/efs-deployment.json --out DIR
//   (any serve:network option: --rpc, --label, --chain-id, --currency, --id, --core, --count-network, …)
//   --stable-origin https://efs.example     the bare origin this copy is meant to run from
//   --isolated-copy https://write.example/  a writable copy a read-only one points to for saving
//   --player-origin http://localhost:8080   another name for this site, the HTML game player's;
//   --player-origin self                    or the site's own origin, where the host refuses
//                                           framing from any other name (the public gateway)
//   --video-frame youtube-nocookie          watch links play in YouTube's privacy-enhanced player
//                                           (off unless given: a watch link then offers only its
//                                           external link; docs/design/video-links.md)
//   (each writes efs.config.json's `delivery` only when given, checked by the client's reader;
//   with --player-origin <origin>, index.html's meta policy names that origin in frame-src in
//   place of 'self', and with --video-frame it gains exactly https://www.youtube-nocookie.com: its
//   one change to the build's bytes; with self and no video player it is unchanged:
//   player-frame.ts)
//   --sums FILE                             where the folder's checksums go (default DIR.SHA256SUMS,
//                                           beside the folder, never in it), with FILE.json, the
//                                           build and network it was baked from: site-sums.ts
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { SITE_ARGS, siteFilesFromArgs } from './network-site.ts';
import { frameOverlay } from './player-frame.ts';
import { checkSumsTarget, defaultSumsPath, writeSiteSums } from './site-sums.ts';

/**
 * Build files a public copy leaves out: the lazy chunk of the local dev chain's wallet
 * (platform/wallet/dev-accounts.ts). The app imports it only for a network whose config names
 * devAccounts and whose RPCs are all on this computer (devAccountsOf); a baked config never names
 * them, so nothing asks for it. Its entry stays in release.json, which is shipped unchanged.
 */
export const DEV_ONLY = /^assets\/dev-accounts-[^/]*\.js(\.map)?$/;

/** What a bake wrote: the folder's files, bytes and what it left out; the sums' paths when asked. */
export interface Baked {
  readonly files: number;
  readonly bytes: number;
  readonly dropped: readonly string[];
  readonly sums?: string;
  readonly identity?: string;
}

/** Every file under `dir`, with its size. */
function walk(dir: string): { path: string; size: number }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : [{ path: p, size: statSync(p).size }];
  });
}

/**
 * Bakes `files` over a copy of `dist` into `out`, which must not exist or be empty, then, when
 * `sums` is given, writes the final folder's SHA256SUMS there and its identity record beside it
 * (site-sums.ts; checked before anything is written).
 */
export function bake(
  dist: string,
  out: string,
  files: ReadonlyMap<string, string>,
  sums?: string,
): Baked {
  if (!existsSync(join(dist, 'index.html')))
    throw new Error(`${dist} has no index.html: run pnpm build first`);
  if (existsSync(out) && readdirSync(out).length > 0)
    throw new Error(`${out} is not empty: give a new folder (nothing was written)`);
  if (sums !== undefined) {
    if (!existsSync(join(dist, 'release.json')))
      throw new Error(`${dist} has no release.json to name the build by: run pnpm build first`);
    checkSumsTarget(out, sums);
  }
  const targets = [...files].map(([path, text]) => {
    const target = resolve(out, path);
    if (relative(resolve(out), target).startsWith('..'))
      throw new Error(`refusing to write ${path} outside ${out} (nothing was written)`);
    return [target, text] as const;
  });
  const dropped: string[] = [];
  cpSync(dist, out, {
    recursive: true,
    filter: (source) => {
      const path = relative(resolve(dist), resolve(source)).split('\\').join('/');
      if (!DEV_ONLY.test(path)) return true;
      dropped.push(path);
      return false;
    },
  });
  for (const [target, text] of targets) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  const all = walk(out);
  const size = { files: all.length, bytes: all.reduce((n, f) => n + f.size, 0), dropped };
  if (sums === undefined) return size;
  const written = writeSiteSums(out, sums);
  return { ...size, sums: written.sums, identity: written.identity };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      ...SITE_ARGS,
      dist: { type: 'string', default: 'apps/web/dist' },
      out: { type: 'string' },
      sums: { type: 'string' },
    },
  });
  if (!values.out) throw new Error('--out DIR is required (a new or empty folder)');
  const { files, label, chainId } = siteFilesFromArgs(values);
  const index = join(values.dist, 'index.html');
  const size = bake(
    values.dist,
    values.out,
    existsSync(index) ? frameOverlay(readFileSync(index, 'utf8'), files) : files,
    values.sums ?? defaultSumsPath(values.out),
  );
  console.log(
    JSON.stringify({
      event: 'baked',
      out: resolve(values.out),
      network: label,
      chainId,
      files: size.files,
      bytes: size.bytes,
      dropped: size.dropped,
      sums: size.sums,
      identity: size.identity,
    }),
  );
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
