// One-command local development: `pnpm dev` starts this worktree's own EFS chain (@efs/fixture
// on anvil) and the Vite dev server, serves an efs.config.json that points at that chain, and
// prints what to add to a wallet and a link to an editable file.
//
//   pnpm dev           start (foreground; Ctrl-C stops both)
//   pnpm demo          the same, with a small demo dataset seeded on the chain (demo.ts)
//   pnpm demo:arcade   the same, with the HumanodeCon rehearsal: two editors' collections (arcade.ts)
//   pnpm demo:humanode the same, with the Humanode library, its themes and its view poll (humanode.ts)
//   pnpm demo:humanode:two-chains  the same, with the poll counted on a second local chain (the
//                      HumanodeCon setup, rehearsed locally; its id is a dev one, never 5234's)
//   pnpm dev:status    this worktree's instance, if any
//   pnpm dev:stop      stop this worktree's instance
//   pnpm dev:reset     stop it and forget its state (the next start is a fresh chain anyway)
//
//   --ipfs-gateway <origin> (repeatable; or EFS_DEV_IPFS_GATEWAYS): an https origin, or http on
//   this computer (loopback), e.g. a local Kubo's http://127.0.0.1:8080. The dev network's IPFS
//   gateways in the generated config, replacing the client's defaults (nothing to add in
//   Settings), and where the Humanode gallery's IPFS pictures are read back before they are
//   seeded (the seed takes http here only by its local-chain opt-in, allowDevLoopbackHttp). None:
//   the config is as before, and those pictures are skipped, saying so (ipfs-gateways.ts).
//   dev:status shows the list.
//   --library-cleanup (with --humanode): the library cleanup's new versions of the cards and
//   guides, seeded over the library (tools/seed/content/humanode-library-cleanup/), then its two
//   front pages renamed README.md to wiki.md (tools/seed/content/humanode-library-wiki/).
//   --video-frame youtube-nocookie: watch links play in YouTube's privacy-enhanced player after a
//   click (delivery.videoFrame in the generated config; off unless given: video-frame.ts).
//   --public-front-pages (with --humanode): the front-page poll offers the public library's three
//   front pages instead of the rehearsal's two (tools/seed/content/humanode-library-public-front/).
//   --source-repo owner/name=DIR (repeatable; with --humanode): this computer's checkout of a repo
//   a pack's files are carried from by source, read as the blob at the step's commit, never
//   fetched (source-repos.ts). With efs-project/content and --ipfs-gateway, the starter shelf's
//   PDF add-on (tools/seed/content/starter-shelf-pdfs/) is seeded after the shelf, each file read
//   back through the gateway first (add each to the node first); without either, it is skipped,
//   saying so. With --starter-games too, the games' add-on (tools/seed/content/
//   starter-games-sourced/: Lunatic Fringe) is seeded after the games the same way.
//
// Ownership: everything is recorded in this worktree's `.efs-dev/state.json` (gitignored).
// status/stop/reset read only that file, and stop signals only the process it records, after
// checking that the process is this worktree's dev command. Nothing is ever killed by port.
// The chain is the fixture's, fresh at each start, named after this worktree (efs-dev-<6 hex>)
// with its sticky chain id. It stops itself after 24 h even if this process is killed outright
// (the fixture's watchdog); before then, the next start or dev:reset stops it by its lease.

import { mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { VideoFrame } from '../../apps/web/src/platform/settings/model.ts';
import {
  type ArcadeLinks,
  type ArcadeNames,
  arcadePersonas,
  DEFAULT_NAMES,
  editorName,
  seedArcade,
} from './arcade.ts';
import { localCountChainId, startLocalCountChain } from './count-chain.ts';
import { type DemoLinks, seedDemo } from './demo.ts';
import { type GameLinks, gamesText, seedGames } from './games.ts';
import {
  type HumanodeLinks,
  humanodeNetwork,
  humanodePersonas,
  LIBRARY_CLEANUP_FLAG,
  PUBLIC_FRONT_FLAG,
  STARTER_GAMES_FLAG,
  seedHumanode,
} from './humanode.ts';
import { devIdentity } from './identity.ts';
import { ipfsGatewayConfig, ipfsGatewaysFrom } from './ipfs-gateways.ts';
import { errorText } from './keep-up.ts';
import { isSameProcess, processFacts } from './ownership.ts';
import { type Persona, readyPersonas } from './personas.ts';
import { devSources } from './source-repos.ts';
import { startBlockTicker } from './ticker.ts';
import { videoFrameFrom } from './video-frame.ts';

/** Where the dev server serves the simulated flags module (never a file in the repository). */
const SIMULATED_FLAGS_MODULE = '/@efs-dev/simulated-flags.js';

/**
 * The module that hands the local demo's simulated flags to the app (out-of-the-way.ts
 * simulateFlags), by the app's own module URL so it is the instance the app uses. With no entries
 * it supplies nothing (the arcade and plain demos, and a page loaded before the seed finished).
 */
function simulatedFlagsModule(entries: readonly unknown[]): string {
  if (entries.length === 0) return '// No simulated hidden or system flags on this demo.\n';
  return [
    '// SIMULATED hidden and system flags for this local demo only (tools/dev/humanode.ts).',
    "import { fixtureFlags, simulateFlags } from '/src/apps/files/out-of-the-way.ts';",
    `simulateFlags(fixtureFlags(${JSON.stringify(entries)}));`,
    '',
  ].join('\n');
}

const ROOT = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '../..'));
const STATE_DIR = join(ROOT, '.efs-dev');
const STATE_FILE = join(STATE_DIR, 'state.json');
/** The fixture's lease registry and state for this worktree's chain. */
const FIXTURE_HOME = join(STATE_DIR, 'fixture');
const NETWORK_ID = 'dev';
/** The fixture's watchdog stops anvil after this, even if this process dies without cleanup. */
const CHAIN_TTL_SECONDS = 24 * 3600;

interface DevState {
  readonly schema: 'efs-dev-state/1';
  readonly pid: number;
  /** `ps -o lstart=` of `pid` when it started: a reused pid never matches it. */
  readonly startTime: string;
  readonly worktree: string;
  readonly uiUrl: string;
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly startedAt: string;
  /** The IPFS gateways the dev network lists (--ipfs-gateway); none: the client's defaults. */
  readonly ipfsGateways?: readonly string[];
}

const readState = (): DevState | undefined => {
  try {
    const state = JSON.parse(readFileSync(STATE_FILE, 'utf8')) as DevState;
    return state.schema === 'efs-dev-state/1' && state.worktree === ROOT ? state : undefined;
  } catch {
    return undefined;
  }
};

/**
 * Whether the recorded process is still this worktree's dev command: alive, started at the
 * recorded time (a reused pid isn't), and running the dev script. Checked before every signal.
 */
const isOurs = (state: DevState): boolean => isSameProcess(state, processFacts(state.pid));

const running = (): DevState | undefined => {
  const state = readState();
  return state && isOurs(state) ? state : undefined;
};

async function status(): Promise<void> {
  const state = readState();
  if (!state) {
    console.log('No dev instance for this worktree. Start one with: pnpm dev');
    return;
  }
  if (!isOurs(state)) {
    console.log(`Not running (stale state from ${state.startedAt}). pnpm dev:reset clears it.`);
    return;
  }
  let chain = 'not answering';
  try {
    const response = await fetch(state.rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_blockNumber', params: [] }),
    });
    const { result } = (await response.json()) as { result?: string };
    if (result) chain = `block ${Number.parseInt(result, 16)}`;
  } catch {
    // reported as not answering
  }
  console.log(`Running since ${state.startedAt} (pid ${state.pid})`);
  console.log(`  App:   ${state.uiUrl}`);
  console.log(`  Chain: ${state.rpcUrl} (chain id ${state.chainId}), ${chain}`);
  console.log(
    state.ipfsGateways?.length
      ? `  IPFS:  ${state.ipfsGateways.join(', ')} (the dev network's only IPFS gateways)`
      : "  IPFS:  the client's default gateways (no --ipfs-gateway given)",
  );
}

async function stop(): Promise<boolean> {
  const state = readState();
  if (!state || !isOurs(state)) {
    console.log('No dev instance is running for this worktree.');
    return true;
  }
  process.kill(state.pid, 'SIGTERM');
  for (let i = 0; i < 100; i++) {
    if (!isOurs(state)) {
      console.log('Stopped.');
      return true;
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  console.error(`pid ${state.pid} is still stopping; try pnpm dev:status in a moment.`);
  return false;
}

async function reset(): Promise<void> {
  if (!(await stop())) {
    process.exitCode = 1;
    return;
  }
  // A chain left by a run that was killed outright: only this worktree's, by its lease.
  const { stopFixtureChain } = await import('@efs/fixture');
  const left = await stopFixtureChain({ name: devIdentity(ROOT).tag, home: FIXTURE_HOME });
  if (left.wasLive) console.log('Stopped a chain a previous run left behind.');
  rmSync(STATE_DIR, { recursive: true, force: true });
  console.log('State cleared. The next pnpm dev starts a fresh chain.');
}

/** The files network's name in the Humanode demos (a local chain, never the real Testnet 5). */
const HUMANODE_FILES_LABEL = 'Humanode Testnet (Local)';

function devConfig(
  chainId: number,
  ledger: string,
  rpcUrl: string,
  devAccounts: readonly Persona[],
  countRpcUrl?: string,
  /** The files network's name (the drive's, the tree root's); else "Local dev chain N". */
  label = `Local dev chain ${chainId}`,
  /** --ipfs-gateway: the dev network's IPFS gateways, replacing the client's defaults. */
  ipfsGateways: readonly string[] = [],
  /**
   * The HTML player's origin (efs.config.json delivery.playerOrigin): "self", the page's own
   * origin, sandboxed, as the public site has it; or another name for this same server (the app on
   * 127.0.0.1, the player on localhost). docs/design/game-player.md.
   */
  playerOrigin?: string,
  /** --video-frame: the video player watch links play in (delivery.videoFrame); none when absent. */
  videoFrame?: VideoFrame,
): { readonly config: unknown; readonly label: string } {
  return {
    label,
    config: {
      schema: 'efs-config/1',
      defaultNetwork: NETWORK_ID,
      ...(playerOrigin || videoFrame
        ? {
            delivery: {
              ...(playerOrigin ? { playerOrigin } : {}),
              ...(videoFrame ? { videoFrame } : {}),
            },
          }
        : {}),
      // --count-chain: where the poll is counted, a second local chain standing in for Humanode
      // mainnet. Its id is a dev one (count-chain.ts), never 5234: a browser wallet asked to switch
      // to 5234 would go to the real Humanode. Its name comes from this label.
      ...(countRpcUrl
        ? {
            countNetworks: [
              {
                id: 'humanode-local',
                label: 'Humanode (Local)',
                chainId: localCountChainId(chainId),
                rpcs: [{ url: countRpcUrl, label: 'Second local anvil' }],
                nativeCurrency: { name: 'Humanode', symbol: 'HMND', decimals: 18 },
                // An anvil chain: its coin has no value, and a re-seed resets it.
                testnet: true,
              },
            ],
          }
        : {}),
      networks: [
        {
          id: NETWORK_ID,
          label,
          chainId,
          core: ledger.toLowerCase(),
          deployment: `deployments/${NETWORK_ID}.json`,
          release: `deployments/${NETWORK_ID}-release.json`,
          rpcs: [{ url: rpcUrl, label: 'Local anvil' }],
          // An anvil chain: a test network (the header says so; a public line names a reset, and
          // a vote's claim from before a re-seed is said as reset: poll.ts).
          testnet: true,
          // No gateway lists unless --ipfs-gateway names IPFS ones (only those, then): else the
          // client's default public gateways (carriers.ts), listed in Settings.
          ...ipfsGatewayConfig(ipfsGateways),
          // "EFS dev accounts" in the wallet picker: names and addresses; the chain signs.
          devAccounts,
        },
      ],
    },
  };
}

async function start(
  demo: 'none' | 'demo' | 'arcade' | 'humanode' = 'none',
  names: ArcadeNames = DEFAULT_NAMES,
  twoChains = false,
  /** --games: two HTML games in /games/ for the game player (games.ts); the probe alone beside --starter-games. */
  games = false,
): Promise<void> {
  // Checked before anything starts: a bad --ipfs-gateway starts nothing.
  const ipfsGateways = ipfsGatewaysFrom(process.argv.slice(2), process.env);
  const videoFrame = videoFrameFrom(process.argv.slice(2));
  // Checked before anything starts too: a bad --source-repo starts nothing.
  const sources = devSources(process.argv.slice(2));
  const already = running();
  if (already) {
    console.log(`Already running: ${already.uiUrl} (pnpm dev:status, pnpm dev:stop)`);
    return;
  }
  const id = devIdentity(ROOT, {
    uiPort: process.env.EFS_DEV_UI_PORT,
    rpcPort: process.env.EFS_DEV_RPC_PORT,
  });
  // Recorded so stop/reset can tell this process from a later one that reuses its pid.
  const startTime = processFacts(process.pid)?.startTime;
  if (!startTime) throw new Error("couldn't read this process's start time with ps");
  mkdirSync(STATE_DIR, { recursive: true });
  console.log(`Starting this worktree's chain on port ${id.rpcPort} (chain id ${id.chainId})…`);

  const [{ startFixtureChain, stopFixtureChain }, { link }, { createServer }] = await Promise.all([
    import('@efs/fixture'),
    import('@efs/sdk'),
    import('vite'),
  ]);
  const owned = { name: id.tag, home: FIXTURE_HOME };
  const options = {
    ...owned,
    chainId: id.chainId,
    port: id.rpcPort,
    ttlSeconds: CHAIN_TTL_SECONDS,
    ...(process.env.ANVIL_PATH ? { anvilPath: process.env.ANVIL_PATH } : {}),
  };
  let chain: Awaited<ReturnType<typeof startFixtureChain>>;
  try {
    chain = await startFixtureChain(options);
  } catch (error) {
    // A chain from a run that was killed outright still holds this worktree's lease: stop that
    // one (the fixture signals only the anvil its lease names) and start fresh.
    if (!/already leased/i.test(String(error))) throw error;
    console.log('Stopping the chain a previous run left behind…');
    await stopFixtureChain(owned);
    chain = await startFixtureChain(options);
  }

  // A block a second as well as one per transaction, so what waits on later blocks (a save
  // turning final, 64 blocks behind on anvil; a held save's deadline) moves on a quiet chain.
  const stopTicker = startBlockTicker(chain.rpcUrl);
  const ledger = String((chain.deployment as { ledger?: unknown }).ledger ?? '');
  // Every persona can send: anvil's unlocked ten, and the rest impersonated and funded.
  // Anvil #0 deployed the chain and wrote its sample files: the picker says so, whatever its name.
  const ready = (await readyPersonas(chain.rpcUrl, chain.accounts.unlocked)).map((p, i) =>
    i === 0 ? { ...p, deployer: true as const } : p,
  );
  // The arcade rehearsal shows its two editors only by the names given (never a real person's).
  // The Humanode library lists its cast (humanode.ts): nine of v1's personas, each with its role.
  const personas =
    demo === 'arcade'
      ? arcadePersonas(ready, names)
      : demo === 'humanode'
        ? humanodePersonas(ready)
        : ready;
  const countChain =
    twoChains && demo === 'humanode'
      ? await startLocalCountChain({
          chainId: localCountChainId(chain.chainId),
          accounts: personas.map((p) => p.address),
          ttlSeconds: CHAIN_TTL_SECONDS,
        }).catch(async (error: unknown) => {
          stopTicker();
          await chain.stop();
          throw error;
        })
      : undefined;
  const { config, label } = devConfig(
    chain.chainId,
    ledger,
    chain.rpcUrl,
    personas,
    countChain?.rpcUrl,
    // The Humanode demos stand in for Humanode Testnet 5: "Humanode Testnet (Local)", never the
    // count chain's "Humanode (Local)", so the two local chains are never confused.
    demo === 'humanode' ? HUMANODE_FILES_LABEL : undefined,
    ipfsGateways,
    // The player from the page's own origin, as the public site has it (the gateway refuses
    // framing from another name): docs/design/game-player.md.
    'self',
    videoFrame,
  );
  const files = new Map<string, string>([
    [SIMULATED_FLAGS_MODULE, simulatedFlagsModule([])],
    ['/efs.config.json', JSON.stringify(config, null, 2)],
    [`/deployments/${NETWORK_ID}.json`, JSON.stringify(chain.deployment, null, 2)],
  ]);
  const server = await createServer({
    configFile: join(ROOT, 'apps/web/vite.config.ts'),
    root: join(ROOT, 'apps/web'),
    server: { host: '127.0.0.1', port: id.uiPort, strictPort: true },
    // Serves this instance's config and deployment from memory, so nothing is written into the
    // repository and the committed efs.config.json (no networks) stays what the build ships.
    plugins: [
      {
        name: 'efs-dev-config',
        configureServer(vite) {
          vite.middlewares.use((req: IncomingMessage, res: ServerResponse, next: () => void) => {
            const at = req.url?.split('?')[0] ?? '';
            const body = files.get(at);
            if (body === undefined) return next();
            res.setHeader(
              'content-type',
              at.endsWith('.js') ? 'text/javascript' : 'application/json',
            );
            res.setHeader('cache-control', 'no-store');
            res.end(body);
          });
        },
        // The local demo's simulated hidden and system flags (out-of-the-way.ts): a module only
        // this dev server serves and injects, so a product build has no flag source at all.
        transformIndexHtml: () => [
          {
            tag: 'script',
            attrs: { type: 'module', src: SIMULATED_FLAGS_MODULE },
            injectTo: 'body',
          },
        ],
      },
    ],
  });
  try {
    await server.listen();
  } catch (error) {
    stopTicker();
    countChain?.stop();
    await chain.stop();
    throw error;
  }
  const uiUrl = `http://127.0.0.1:${id.uiPort}/`;
  const state: DevState = {
    schema: 'efs-dev-state/1',
    pid: process.pid,
    startTime,
    worktree: ROOT,
    uiUrl,
    rpcUrl: chain.rpcUrl,
    chainId: chain.chainId,
    startedAt: new Date().toISOString(),
    ...(ipfsGateways.length ? { ipfsGateways } : {}),
  };
  writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`);

  let stopping = false;
  const shutdown = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    console.log('\nStopping…');
    stopTicker();
    // The chains first: they're the part that would outlive this process.
    countChain?.stop();
    await chain.stop().catch((error: unknown) => console.error('the chain did not stop', error));
    await server.close().catch(() => undefined);
    if (readState()?.pid === process.pid) rmSync(STATE_FILE, { force: true });
    // A seed's failure never comes here: the chain and the app stay up (leaveOut).
    process.exit();
  };
  // Ctrl-C, dev:stop, and a closed terminal all stop the chain with the app. Vite installs its
  // own SIGTERM handler, which exits before the chain is stopped; this process owns shutdown.
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
    process.removeAllListeners(signal);
    process.on(signal, () => void shutdown());
  }

  // A seed that fails never stops the chain or the app (keep-up.ts): what it left out, and why,
  // is said now and again after the links.
  const leftOut: string[] = [];
  const leaveOut = (what: string, error: unknown) => {
    const line = `${what} was left out: ${errorText(error)}`;
    leftOut.push(line);
    console.error(`${line}\nThe chain and the app stay up with what was seeded.`);
  };
  let links: DemoLinks | undefined;
  let arcade: ArcadeLinks | undefined;
  let gameLinks: GameLinks | undefined;
  let humanode: HumanodeLinks | undefined;
  if (demo === 'humanode') {
    console.log(
      'Seeding the Humanode library: the poll contracts, both editors, the themes and the votes…',
    );
    try {
      humanode = await seedHumanode(
        chain,
        (l) => `${uiUrl}#${id.chainId}/${l}`,
        countChain,
        { gateways: ipfsGateways, say: (line) => console.log(line) },
        process.argv.includes(STARTER_GAMES_FLAG),
        process.argv.includes(LIBRARY_CLEANUP_FLAG),
        process.argv.includes(PUBLIC_FRONT_FLAG),
        sources,
      );
      files.set(SIMULATED_FLAGS_MODULE, simulatedFlagsModule(humanode.simulatedFlags));
      // The app opens on /humanode/ (efs.config.json home), read through the site's lens list
      // (both editors); the Deployer is this site's default OS maintainer.
      const site = config as {
        networks: Record<string, unknown>[];
        countNetworks?: Record<string, unknown>[];
      };
      // Start a poll's TEST gate: the seeded poll's own contracts and scope, on the network entry
      // of the chain it is counted on (the files chain's, or the count chain's), so a poll started
      // in the app is counted where the seeded one is.
      const seeded = humanode.devTestPoll;
      const testPoll = (chainId: unknown) =>
        seeded && seeded.chainId === chainId
          ? {
              devTestPoll: { counter: seeded.counter, gate: seeded.gate, scope: seeded.scope },
            }
          : {};
      files.set(
        '/efs.config.json',
        JSON.stringify(
          {
            ...site,
            home: `#/${new URL(humanode.projects).hash.replace(/^#[^/]*\//, '')}`,
            // The lens list and maintainer only on the files network (the dev chain): a count
            // network has no Lens.
            networks: site.networks.map((n) =>
              n.id === NETWORK_ID
                ? { ...n, ...humanodeNetwork(chain.accounts.unlocked), ...testPoll(n.chainId) }
                : n,
            ),
            ...(site.countNetworks
              ? { countNetworks: site.countNetworks.map((n) => ({ ...n, ...testPoll(n.chainId) })) }
              : {}),
          },
          null,
          2,
        ),
      );
    } catch (error) {
      leaveOut('The Humanode library', error);
    }
  }
  if (demo === 'arcade') {
    console.log('Seeding the arcade rehearsal: two editors, their collections, a correction…');
    try {
      arcade = await seedArcade(chain, (l) => `${uiUrl}#${id.chainId}/${l}`, names);
    } catch (error) {
      leaveOut('The arcade rehearsal', error);
    }
  }
  if (demo === 'demo') {
    console.log('Seeding the demo: folders, files, two addresses, tags and a label…');
    try {
      links = await seedDemo(chain, (l) => `${uiUrl}#${id.chainId}/${l}`);
    } catch (error) {
      leaveOut('The demo', error);
    }
  }

  if (games) {
    console.log(
      process.argv.includes(STARTER_GAMES_FLAG)
        ? "Seeding the sandbox probe at /dev/ (/games/ is the starter pack's)…"
        : 'Seeding two HTML games at /games/: Snake and the sandbox probe…',
    );
    try {
      gameLinks = await seedGames(
        chain,
        (l) => `${uiUrl}#${id.chainId}/${l}`,
        process.argv.includes(STARTER_GAMES_FLAG),
      );
    } catch (error) {
      leaveOut('The games', error);
    }
  }

  const readme = chain.seed.files.find((f) => f.name === 'readme.txt');
  const fileLink = readme
    ? `${uiUrl}#${id.chainId}/${link({ kind: 'object', subject: readme.subjectId })}`
    : undefined;
  const account = chain.accounts.fixture;
  console.log(`
EFS dev is running for this worktree.

  App:      ${uiUrl}
  Edit me:  ${fileLink ?? '(the fixture seeded no readme.txt)'}

Easiest: Connect, choose "EFS dev accounts" and pick any persona (${
    demo === 'humanode' ? 'Hal Finney, Wei Dai, James Carnley…' : 'Satoshi Nakamoto, Hal Finney…'
  }).
No keys or wallet needed; the local chain signs for them.

Or add this network to your wallet:
  Network:  ${label}
  RPC URL:  ${chain.rpcUrl}
  Chain ID: ${chain.chainId}
  Currency: ETH

Import this account (${
    demo === 'humanode'
      ? "Satoshi Nakamoto: it wrote the fixture's readme; the library's files are Hal Finney's and Wei Dai's"
      : 'it authored the seeded files, so your edits show in the default view'
  }):
  Address:     ${account.address}
  Private key: ${account.privateKey}   <- public test key, never use elsewhere

The chain mines a block a second as well as one per transaction, so a save turns final
("Saved") about a minute after it confirms.

The chain is fresh on every start. If your wallet then shows stale nonces or activity,
clear it for this network (MetaMask: Settings > Advanced > Clear activity tab data).

pnpm dev:status | pnpm dev:stop | pnpm dev:reset    Ctrl-C stops both.`);
  if (links) console.log(demoText(uiUrl, links));
  if (arcade) console.log(arcadeText(arcade, names));
  if (gameLinks) console.log(gamesText(gameLinks));
  if (humanode) console.log(humanodeText(humanode, uiUrl));
  if (leftOut.length)
    console.log(
      `\nLeft out of this run (the rest is seeded):\n${leftOut.map((l) => `  ${l}`).join('\n')}`,
    );
  if (humanode && countChain)
    console.log(`
Two chains: the poll is counted on a second local anvil standing in for Humanode mainnet
(chain id ${countChain.chainId}, a dev id, never 5234's; ${countChain.rpcUrl}), listed in Settings
under "Where polls are counted". The poll says "Counted on Humanode (Local)" and stays
marked Test (never "Verified unique humans"). Voting asks the dev wallet to switch to it first;
it stays there afterwards, and a save asks to switch back. Use the dev accounts here: a browser
wallet is asked to switch to this local id, and adds it only if you say so.`);
}

/** What the Humanode library seeded, and what to try. */
function humanodeText(links: HumanodeLinks, uiUrl: string): string {
  return `
The Humanode library is in (local chain only). Start here:

  ${links.projects}

That is the shared path /humanode/ (nobody owns it: the site's lens list, Hal Finney and
Wei Dai, decides whose entries show); the app opens there (${uiUrl}).
Other places:
  /humanode/getting-started/ (Wei Dai's guides):         ${links.start}
  /humanode/themes/ (the three themes):                  ${links.themes}
  Hal Finney's BotKiller card (versions in the Preview): ${links.botkiller}

What to try:
  1. The folder opens on its poll (the Governance pane): the Test badge and five votes,
     Cypherpunk 1, Humanode 2 (Hal Finney, Phil Zimmermann), Solarpunk 2 (Wei Dai, Adam Back):
     a tie, so Humanode (listed first) is shown. One more vote for Solarpunk makes Solarpunk
     win; one more for Cypherpunk makes a three-way tie, which Cypherpunk (first) wins. All
     three panes wear the theme (light or dark, as the reader's appearance), and so do the
     folders under /humanode/; the Wiki's line says the poll chose it, and Plain view there
     turns the theme off on this device. Below it, a plain poll (featured.poll.json:
     four votes, Vortex leads) that changes nothing. Each poll's Discussion has four seeded
     comments by the cast.
  2. Open botkiller.md: Earlier revisions has Hal Finney's first version (the correction is the
     latest).
  3. /humanode/getting-started/: Hal Finney's BotKiller, Biomapper and Vortex cards, linked in
     by Wei Dai, open as files. Back at /humanode/, Files ends with "Paths under this one"
     (raw: anyone can add one; the view doesn't filter it).
  4. Connect (EFS dev accounts) as anyone listed, and try: a new text file, an edit, an upload,
     a tag, "Use this version" on a card, and a vote. All nine can vote or change their vote
     through the TEST gate (let in at start). Satoshi Nakamoto, Joseph Lubin, Tim May and
     James Carnley have not voted on the theme yet; a different winner changes the look.
  The chain is fresh on every start: nothing you do here is kept, and nothing leaves this machine.`;
}

/** `--editor-a <name>` and `--editor-b <name>`: the arcade editors' names, fictional by default. */
function arcadeNames(): ArcadeNames {
  const flag = (name: string) => {
    const at = process.argv.indexOf(name);
    return at === -1 ? undefined : (process.argv[at + 1] ?? '');
  };
  return {
    a: editorName(flag('--editor-a'), '--editor-a') ?? DEFAULT_NAMES.a,
    b: editorName(flag('--editor-b'), '--editor-b') ?? DEFAULT_NAMES.b,
  };
}

/** What the arcade rehearsal seeded, and where to click. */
function arcadeText(links: ArcadeLinks, names: ArcadeNames): string {
  return `
Arcade rehearsal is in (local chain only). ${names.a} is ${links.editorA},
${names.b} is ${links.editorB}; connect either with EFS dev accounts (listed by those names).

  1. ${names.a}'s collection, "Humanode originals":
     ${links.folderA}
  2. ${names.b}'s collection, "Guest-friendly games" (lantern-run.md is ${names.a}'s card, linked):
     ${links.folderB}
  3. arcade/featured as ${names.a} features it:
     ${links.featuredA}
  4. arcade/featured as ${names.b} features it:
     ${links.featuredB}
  5. The corrected card (Earlier revisions has the first; the fingerprint is under the badge):
                                                   ${links.card}
  Kill the frontend: stop this app, serve the build anywhere else against the same chain
  (pnpm build, then pnpm preview:static), and open the same links there.`;
}

/** What the demo seeded, and where to click. */
function demoText(uiUrl: string, links: DemoLinks): string {
  return `
Demo data is in. Connect with EFS dev accounts and pick any persona: Satoshi Nakamoto wrote
most of it, Hal Finney (${links.hal}) has his own address, Wei Dai left a stray tag.

Try it:
  1. The root, with Guides/, Photos/ and Notes/:   ${uiUrl}
  2. A folder (its README in the Wiki pane):       ${links.folder}
  3. A tag, photos/sunsets ("Sunset photos"):      ${links.tag}
     Satoshi's and Hal's photos; switch to Unfiltered to see Wei Dai's stray tag on
     getting-started.txt, which Satoshi said "not this" to ("1 of 2 say it applies")
  4. A word's page, sunsets (two places use it):  ${links.word}
  5. Hal's address (Satoshi's welcome.txt is there): ${links.address}
     As Satoshi it says "yours"; as anyone else, "Satoshi Nakamoto · 0xf39F…2266's".
  An image, checked against the chain:            ${links.image}

The whole MVP tour, step by step with the persona for each (folders and files, a tag
from the Preview, a file at Hal's address, kind filters, whose curation applies):
README.md, "Try it".`;
}

const command = process.argv[2] ?? 'start';
const commands: Record<string, () => Promise<unknown>> = {
  start: () =>
    start(
      process.argv.includes('--arcade')
        ? 'arcade'
        : process.argv.includes('--humanode')
          ? 'humanode'
          : process.argv.includes('--demo')
            ? 'demo'
            : 'none',
      arcadeNames(),
      process.argv.includes('--count-chain'),
      process.argv.includes('--games'),
    ),
  status,
  stop,
  reset,
};
const run = commands[command];
if (!run) {
  console.error(`Unknown command ${command}. Use: start, status, stop, reset.`);
  process.exitCode = 2;
} else {
  run().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
