// `pnpm demo:arcade`: the HumanodeCon rehearsal dataset on this worktree's fresh dev chain
// (planning Brainstorms/2026-12-05-humanodecon-integration-ideas.md, "Kill the Frontend"). Local
// only. The content is data, tools/seed/content/arcade/ (seed.json and its Markdown cards), and
// the engine is tools/seed/engine.ts: exactly what `pnpm seed:network` seeds on a network, here
// sent by anvil's unlocked accounts as a wallet would send them. Nothing here builds an action
// or computes an id.
//
// Who: two editors on anvil's unlocked accounts #1 and #3, named only by the names given
// (`--editor-a`, `--editor-b`; default the content's "Editor A" and "Editor B"). In this mode the
// dev wallet lists those two accounts under those names, never their usual personas: content
// shown at the demo must not put a real person's name on words they didn't write (PM,
// 2026-12-06). A public run uses James's own accounts or plainly fictional names.
//
// What (seed.json says it in full): each editor's collection, one card linked into both (the same
// file, not a copy), each editor's arcade/featured, editor A's correction of the BotKiller card,
// and editor B choosing the corrected version ("Use this version").

import { basename, resolve } from 'node:path';

import { curatorName, inspectSeed, loadSeed, type SourceReader } from '../seed/content.ts';
import { anvilFinality, type CuratorSetup, readBackThrough, runSeed } from '../seed/engine.ts';
import { memoryProgress, type StepOut } from '../seed/progress.ts';
import { anvilWallet, rpcTo } from './demo.ts';
import {
  chooseExternals,
  IPFS_GATEWAY_FLAG,
  markdownOnLedgerWithoutGateway,
  runLeavingOutExternals,
  wholeShelves,
} from './ipfs-gateways.ts';
import type { Persona } from './personas.ts';
import { SOURCE_REPO_FLAG } from './source-repos.ts';

/** The editors' display names: fictional by default. */
export interface ArcadeNames {
  readonly a: string;
  readonly b: string;
}

export const DEFAULT_NAMES: ArcadeNames = { a: 'Editor A', b: 'Editor B' };

/** Which unlocked anvil accounts the editors use. */
const EDITOR_A = 1;
const EDITOR_B = 3;

/**
 * A display name given on the command line: 1–40 characters, one line, no control characters.
 * Undefined when absent; throws on anything else, before the chain starts.
 */
export function editorName(raw: string | undefined, flag: string): string | undefined {
  return raw === undefined ? undefined : curatorName(raw, flag);
}

/** The dev wallet's personas with the two editors renamed: the only names the app shows for them. */
export function arcadePersonas(
  personas: readonly Persona[],
  names: ArcadeNames,
): readonly Persona[] {
  return personas.map((p, i) =>
    i === EDITOR_A ? { ...p, name: names.a } : i === EDITOR_B ? { ...p, name: names.b } : p,
  );
}

interface Chain {
  readonly rpcUrl: string;
  readonly deployment: Record<string, unknown>;
  readonly accounts: { readonly unlocked: readonly string[] };
}

export interface ArcadeLinks {
  readonly folderA: string;
  readonly folderB: string;
  readonly featuredA: string;
  readonly featuredB: string;
  readonly card: string;
  readonly editorA: string;
  readonly editorB: string;
}

/** The rehearsal's content: the same folder `pnpm seed:network` seeds by default. */
export const ARCADE_CONTENT = resolve(import.meta.dirname, '..', 'seed', 'content', 'arcade');

/** Seeds the rehearsal on the local dev chain (tools/seed/engine.ts). Returns what to open. */
export async function seedArcade(
  chain: Chain,
  uiRoute: (link: string) => string,
  names: ArcadeNames = DEFAULT_NAMES,
): Promise<ArcadeLinks> {
  const [{ createEfs, link, loadWordFold, suggestLens }, { memoryJournal }] = await Promise.all([
    import('@efs/sdk'),
    import('@efs/sdk/actions'),
  ]);
  // A non-ASCII path word is folded as the seed is read (content.ts): the fold first.
  await loadWordFold();
  const seed = loadSeed(ARCADE_CONTENT, names);
  const rpc = rpcTo(chain.rpcUrl);
  const curator = (index: number): CuratorSetup => {
    const account = chain.accounts.unlocked[index]?.toLowerCase();
    if (!account) throw new Error(`no anvil account #${index}`);
    const wallet = anvilWallet(rpc, account);
    return {
      account,
      authorizer: {
        kind: 'eip1193',
        profile: 'direct',
        provider: wallet,
        account: account as never,
      },
      journal: memoryJournal(),
      sent: () => {},
      wallet,
    };
  };
  const { outputs, accounts } = await runSeed({
    rpcUrl: chain.rpcUrl,
    deployment: chain.deployment,
    seed,
    curators: { a: curator(EDITOR_A), b: curator(EDITOR_B) },
    progress: memoryProgress(),
    // A step is done only when final: on this anvil, the blocks for it are mined on the spot.
    finalityNudge: anvilFinality(rpc),
    finalityPollMs: 50,
  });
  const efs = createEfs({ rpcs: [chain.rpcUrl], deployment: chain.deployment as never });
  const route = (target: Parameters<typeof link>[0]) => uiRoute(link(target));
  const folder = (id: string) => {
    const o = outputs.get(id);
    if (o?.kind !== 'folder') throw new Error(`arcade: no folder ${id}`);
    // A shared path opens by its place link (its words and `/`); a folder record by its object link.
    if (o.ref.kind === 'root') return uiRoute('');
    if (o.ref.kind === 'path')
      return route({ kind: 'place', place: { kind: 'path', words: o.ref.words } });
    return route({ kind: 'object', subject: o.ref.directory as never });
  };
  const card = outputs.get('botkiller');
  if (card?.kind !== 'file') throw new Error('arcade: no botkiller card');
  const featured = (who: string) =>
    route({
      kind: 'place',
      place: { kind: 'path', words: ['arcade', 'featured'] },
      suggested: suggestLens(efs.lens.from([who as never])),
    });
  return {
    folderA: folder('originals'),
    folderB: folder('guests'),
    featuredA: featured(accounts.a),
    featuredB: featured(accounts.b),
    card: route({ kind: 'object', subject: card.subject as never }),
    editorA: accounts.a,
    editorB: accounts.b,
  };
}

/**
 * Arachnid's deterministic deployment proxy, as anvil installs it by default at
 * POLL_ARTIFACTS.factory.address. `@efs/fixture`'s anvil leaves it out, so a test pack with a poll
 * puts it back (local chains only) before the poll contracts are deployed through it.
 */
const CREATE2_FACTORY_CODE =
  '0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffe03601600081602082378035828234f58015156039578182fd5b8082525050506014600cf3';

/** A second local chain a pack's polls are counted on (engine.ts RunOptions.countChain). */
export interface LocalCountChain {
  readonly rpcUrl: string;
  readonly chainId: number;
}

/**
 * Seeds a small content pack (tools/seed/content.ts format) on a local test chain, as the two
 * editors, deploying the poll contracts if it has a poll. With `countChain`, its polls are counted
 * on that second local chain (their contracts and votes go there; anvil's same unlocked accounts).
 * Returns each step's object id: a folder's directory or a file's subject.
 *
 * A pack's external (IPFS) steps go only through `ipfs.gateways`, and only those the gateways serve
 * now (ipfs-gateways.ts chooseExternals): with none given, none is seeded and `ipfs.say` says so.
 * A step the engine still refuses (its read-back failed at the step) is left out, said, and the
 * rest go on.
 */
export async function seedPack(
  chain: Chain,
  dir: string,
  countChain?: LocalCountChain,
  /** The curators' names in the pack's text (`demo:humanode` passes its editors' persona names). */
  names: ArcadeNames = DEFAULT_NAMES,
  ipfs: { readonly gateways: readonly string[]; readonly say: (line: string) => void } = {
    gateways: [],
    say: (line) => console.log(line),
  },
  /**
   * With no gateway, put the pack's external Markdown of up to 16 KiB on the ledger instead
   * (markdownOnLedgerWithoutGateway): a launcher choice on these local chains only.
   */
  opts: {
    readonly markdownOnLedger?: boolean;
    /**
     * Each path the pack fills goes in whole or not at all (wholeShelves): the starter packs'
     * shelves. Off for the library and its gallery, which keep what the gateways serve.
     */
    readonly wholeShelves?: boolean;
  } = {},
): Promise<Record<string, string>> {
  const [{ POLL_ARTIFACTS }, { memoryJournal }, { loadWordFold, createEfs }, { checkRetrieval }] =
    await Promise.all([
      import('../seed/poll/contracts.ts'),
      import('@efs/sdk/actions'),
      import('@efs/sdk'),
      import('@efs/sdk/files'),
    ]);
  // A non-ASCII path word is folded as the seed is read (content.ts): the fold first.
  await loadWordFold();
  const rpc = rpcTo(chain.rpcUrl);
  const countRpc = countChain ? rpcTo(countChain.rpcUrl) : undefined;
  const factory = POLL_ARTIFACTS.factory.address;
  for (const on of countRpc ? [rpc, countRpc] : [rpc])
    if (((await on('eth_getCode', [factory, 'latest'])) as string) === '0x')
      await on('anvil_setCode', [factory, CREATE2_FACTORY_CODE]);
  // The editors vote and deploy on the count chain too: unlocked and funded there, whatever its
  // mnemonic.
  for (const index of countRpc ? [EDITOR_A, EDITOR_B] : []) {
    const a = chain.accounts.unlocked[index]?.toLowerCase();
    if (!a || !countRpc) continue;
    await countRpc('anvil_impersonateAccount', [a]);
    await countRpc('anvil_setBalance', [a, '0x56bc75e2d63100000']);
  }
  const curator = (index: number) => curatorOn(chain, rpc, index, memoryJournal());
  const original = loadSeed(dir, names);
  let loaded = original;
  if (opts.markdownOnLedger) {
    const moved = markdownOnLedgerWithoutGateway(loaded, ipfs.gateways);
    for (const line of moved.lines) ipfs.say(line);
    loaded = moved.seed;
  }
  const chosen = await chooseExternals(
    loaded,
    ipfs.gateways,
    readBackThrough(
      checkRetrieval as never,
      ipfs.gateways.length
        ? createEfs({
            rpcs: [chain.rpcUrl],
            deployment: chain.deployment as never,
            gateways: { ipfs: [...ipfs.gateways], allowSchemes: ['ipfs'] },
          })
        : undefined,
    ),
  );
  for (const line of chosen.lines) ipfs.say(line);
  // A shelf goes in whole or not at all: none of its files here, or any refused by a gateway.
  const whole = opts.wholeShelves
    ? wholeShelves(original, chosen.seed, chosen.refused)
    : { seed: chosen.seed, lines: [] };
  for (const line of whole.lines) ipfs.say(line);
  const seed = whole.seed;
  const progress = memoryProgress();
  const run = (s: typeof seed) =>
    runSeed({
      rpcUrl: chain.rpcUrl,
      deployment: chain.deployment,
      seed: s,
      // The launcher's gateways may be http on this computer (devGatewayOrigins): the engine takes
      // them by the same shared check only with this opt-in, on this local chain (localChain).
      ...(ipfs.gateways.length ? { ipfsGateways: ipfs.gateways, allowDevLoopbackHttp: true } : {}),
      curators: { a: curator(EDITOR_A), b: curator(EDITOR_B) },
      progress,
      localChain: true,
      // A step is done only when final: on these anvils, the blocks for it are mined on the spot.
      finalityNudge: anvilFinality(...(countRpc ? [rpc, countRpc] : [rpc])),
      finalityPollMs: 50,
      ...(countChain && countRpc
        ? {
            countChain: {
              ...countChain,
              wallets: {
                a: anvilWallet(countRpc, chain.accounts.unlocked[EDITOR_A]?.toLowerCase() ?? ''),
                b: anvilWallet(countRpc, chain.accounts.unlocked[EDITOR_B]?.toLowerCase() ?? ''),
              },
            },
          }
        : {}),
    });
  // At most two runs, never one per refused file (runLeavingOutExternals).
  const { outputs } = await runLeavingOutExternals(
    seed,
    run,
    (id) => progress.get(id)?.state === 'done',
    ipfs.say,
    opts.wholeShelves ?? false,
  );
  return idsOf(outputs);
}

/** An anvil account as a pack's curator: unlocked, sending directly (local chains only). */
function curatorOn(
  chain: Chain,
  rpc: ReturnType<typeof rpcTo>,
  index: number,
  journal: CuratorSetup['journal'],
): CuratorSetup {
  const account = chain.accounts.unlocked[index]?.toLowerCase();
  if (!account) throw new Error(`no anvil account #${index}`);
  const wallet = anvilWallet(rpc, account);
  return {
    account,
    authorizer: {
      kind: 'eip1193',
      profile: 'direct',
      provider: wallet,
      account: account as never,
    },
    journal,
    sent: () => {},
    wallet,
  };
}

/** Each step's object id: a folder's directory (or `/`, `/words/`) or a file's subject. */
function idsOf(outputs: ReadonlyMap<string, StepOut>): Record<string, string> {
  const ids: Record<string, string> = {};
  for (const [id, o] of outputs) {
    if (o.kind === 'folder')
      ids[id] =
        o.ref.kind === 'root'
          ? '/'
          : o.ref.kind === 'path'
            ? `/${o.ref.words.join('/')}/`
            : (o.ref.directory as string);
    else if (o.kind === 'file') ids[id] = o.subject as string;
  }
  return ids;
}

/** A sourced step as the skip line names it (content.ts `source`). */
type SourcedName = { readonly name: string; readonly source: { readonly repo: string } };

/**
 * The line for a sourced add-on pack the launcher leaves out, and what it needs: the files carried
 * by source are read from a local checkout of their repo (--source-repo) and read back through a
 * gateway before anything is sent (--ipfs-gateway). The launcher's own options: the seed's own
 * command (seed:network) takes https gateways only.
 */
export function sourcedSkippedLine(
  pack: string,
  files: readonly SourcedName[],
  missing: { readonly repo: boolean; readonly gateway: boolean },
): string {
  const repos = [...new Set(files.map((s) => s.source.repo))];
  const needs = [
    ...(missing.gateway ? [`${IPFS_GATEWAY_FLAG} <origin>`] : []),
    ...(missing.repo ? repos.map((r) => `${SOURCE_REPO_FLAG} ${r}=DIR`) : []),
  ].join(' and ');
  return `${files.length} files from ${repos.join(', ')} skipped (the ${pack} pack): ${files.map((s) => s.name).join(', ')}. Start the launcher with ${needs} to seed them.`;
}

/**
 * Seeds an add-on pack whose files are carried by source (content.ts `source`: starter-shelf-pdfs)
 * on a local test chain, as the two editors, after its base pack. Without `sources` or a gateway
 * it sends nothing and says so (sourcedSkippedLine), and the base is untouched.
 *
 * With both: the one reader (--source-repo, source.ts gitSources) proves the pack as it is loaded
 * and again at the run's start (engine.ts sourcedProblems), and the run reads every external
 * step back through the gateways before its first send (engine.ts checkExternals). A checkout
 * that lacks a blob, bytes that don't match their step, or a file no gateway serves exactly
 * throws, naming it: the pack fails as a whole, never a partial proof and never a retry without
 * a file (no runLeavingOutExternals here). Once sends have begun, a failure leaves what was sent.
 */
export async function seedSourcedPack(
  chain: Chain,
  dir: string,
  names: ArcadeNames,
  o: {
    readonly gateways: readonly string[];
    readonly say: (line: string) => void;
    readonly sources?: SourceReader;
  },
): Promise<Record<string, string> | undefined> {
  if (!o.sources || o.gateways.length === 0) {
    const files = inspectSeed(dir, names).steps.filter(
      (s): s is Extract<typeof s, { do: 'external' }> & SourcedName =>
        s.do === 'external' && s.source !== undefined,
    );
    o.say(
      sourcedSkippedLine(basename(dir), files, {
        repo: !o.sources,
        gateway: o.gateways.length === 0,
      }),
    );
    return undefined;
  }
  const [{ memoryJournal }, { loadWordFold }] = await Promise.all([
    import('@efs/sdk/actions'),
    import('@efs/sdk'),
  ]);
  await loadWordFold();
  const seed = loadSeed(dir, names, { sources: o.sources });
  const rpc = rpcTo(chain.rpcUrl);
  const { outputs } = await runSeed({
    rpcUrl: chain.rpcUrl,
    deployment: chain.deployment,
    seed,
    sources: o.sources,
    // The launcher's gateways may be http on this computer (devGatewayOrigins): the engine takes
    // them by the same shared check only with this opt-in, on this local chain (localChain).
    ipfsGateways: o.gateways,
    allowDevLoopbackHttp: true,
    curators: {
      a: curatorOn(chain, rpc, EDITOR_A, memoryJournal()),
      b: curatorOn(chain, rpc, EDITOR_B, memoryJournal()),
    },
    progress: memoryProgress(),
    localChain: true,
    finalityNudge: anvilFinality(rpc),
    finalityPollMs: 50,
  });
  return idsOf(outputs);
}
