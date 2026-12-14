// `pnpm site:bake`: the built client as a self-contained static folder for one network, with its
// efs.config.json and deployment document baked in (the files serve:network serves from memory).
// Anyone can host the folder on any static host, under any path, with nothing else running: it
// reads the network with no wallet, and contacts that network's RPC endpoints and, when a file
// stored on IPFS, Arweave or Swarm is opened, the client's default public gateways (listed by name
// in Settings, where a reader can change or remove them). Its shipped bytes
// are the reproducible build's, unchanged; only the two data files are added, and, when a game
// player origin is given, index.html's frame-src names it.
//
//   pnpm build
//   pnpm site:bake --network humanode-testnet5 --deployment path/to/efs-deployment.json --out DIR
//   (any serve:network option: --rpc, --label, --chain-id, --currency, --id, --core, --count-network, …)
//   --stable-origin https://efs.example     the bare origin this copy is meant to run from
//   --isolated-copy https://write.example/  a writable copy a read-only one points to for saving
//   --player-origin http://localhost:8080   another name for this site, the HTML game player's;
//   --player-origin self                    or the site's own origin, where the host refuses
//                                           framing from any other name (the public gateway)
//   (each writes efs.config.json's `delivery` only when given, checked by the client's reader;
//   with --player-origin, index.html's meta policy names that origin in frame-src, its one
//   change to the build's bytes: player-frame.ts)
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
import { playerOverlay } from './player-frame.ts';

/** Every file under `dir`, with its size. */
function walk(dir: string): { path: string; size: number }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    return e.isDirectory() ? walk(p) : [{ path: p, size: statSync(p).size }];
  });
}

/** Bakes `files` over a copy of `dist` into `out`, which must not exist or be empty. */
export function bake(dist: string, out: string, files: ReadonlyMap<string, string>) {
  if (!existsSync(join(dist, 'index.html')))
    throw new Error(`${dist} has no index.html: run pnpm build first`);
  if (existsSync(out) && readdirSync(out).length > 0)
    throw new Error(`${out} is not empty: give a new folder (nothing was written)`);
  const targets = [...files].map(([path, text]) => {
    const target = resolve(out, path);
    if (relative(resolve(out), target).startsWith('..'))
      throw new Error(`refusing to write ${path} outside ${out} (nothing was written)`);
    return [target, text] as const;
  });
  cpSync(dist, out, { recursive: true });
  for (const [target, text] of targets) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  const all = walk(out);
  return { files: all.length, bytes: all.reduce((n, f) => n + f.size, 0) };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      ...SITE_ARGS,
      dist: { type: 'string', default: 'apps/web/dist' },
      out: { type: 'string' },
    },
  });
  if (!values.out) throw new Error('--out DIR is required (a new or empty folder)');
  const { files, label, chainId } = siteFilesFromArgs(values);
  const index = join(values.dist, 'index.html');
  const size = bake(
    values.dist,
    values.out,
    existsSync(index) ? playerOverlay(readFileSync(index, 'utf8'), files) : files,
  );
  console.log(
    JSON.stringify({
      event: 'baked',
      out: resolve(values.out),
      network: label,
      chainId,
      files: size.files,
      bytes: size.bytes,
    }),
  );
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
