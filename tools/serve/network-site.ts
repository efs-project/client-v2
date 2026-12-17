// Serves the built client for one public network, as an operator would host it: the build as
// plain files, with an efs.config.json and the network's deployment document served from memory
// (nothing is written into apps/web/dist). Reads go to the network's public RPC endpoints, from
// the browser; this tool sends nothing to any chain.
//
//   pnpm serve:sepolia --deployment path/to/efs-deployment.json
//   node tools/serve/network-site.ts --id <id> --chain-id <n> --label <name> --rpc <https url> \
//     [--currency "Name:SYMBOL"] [--testnet] [--finality-minutes N] --deployment path/to/efs-deployment.json
//     [--count-network humanode-mainnet | --count-id <id> --count-chain-id <n> --count-label <name> --count-rpc <url>…]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { biomapperChain } from '@efs/sdk/integrations/biomapper';
import { isLoopbackHost, readConfig } from '../../apps/web/src/platform/settings/model.ts';
import { assertLocalOnlyChainId } from '../dev/count-chain.ts';
import { frameOverlay } from './player-frame.ts';
import { serveStatic } from './static-serve.ts';

/** A known network's fields, as SiteOptions takes them. */
type Preset = Pick<SiteOptions, 'label' | 'chainId' | 'rpcs' | 'testnet'> &
  Partial<Pick<SiteOptions, 'shortName' | 'nativeCurrency' | 'finalityMinutes' | 'faucet'>>;

/** Known public networks: what an operator would put in efs.config.json for them. */
export const PRESETS = {
  sepolia: {
    label: 'Sepolia',
    chainId: 11155111,
    // ethereum-lists/chains' short name: links read #sep/<link> (planning Decisions.md, 2026-12-08).
    shortName: 'sep',
    // Order matters for writes. PublicNode (Geth) caps eth_estimateGas at 50,000,000 gas on most
    // backends (and some cap eth_call at 2^24), while a 16 KiB upload part needs about 59M and the
    // span tail about 78M: with it first, every upload over a few KiB fails at the estimate.
    // Tenderly's public gateway has no cap, so it goes first (SDK dev's read-only probe,
    // 2026-12-05). An endpoint the person adds in Settings (one with their own key) belongs ahead
    // of both; no key is ever committed here.
    rpcs: [
      { url: 'https://sepolia.gateway.tenderly.co/', label: 'Tenderly' },
      { url: 'https://ethereum-sepolia-rpc.publicnode.com/', label: 'PublicNode' },
    ],
    testnet: true,
    nativeCurrency: { name: 'Sepolia Ether', symbol: 'SepETH', decimals: 18 },
    // Two epochs of 32 twelve-second slots is 12.8 minutes; a save sent mid-epoch waits longer.
    finalityMinutes: 15,
  },
  // Humanode Testnet 5 "Israfel" (chainid.network entry 14853, read 2026-12-06): Humanode's own
  // public endpoint (CORS *), the chain list's currency name, so a wallet adding the chain shows no
  // mismatch, and its faucet, a Telegram bot. The faucet link is Humanode's own, never a list's (an
  // impostor faucet bot is a known phishing pattern), read 2026-12-06: Humanode's docs,
  // https://gitbook.humanode.io/docs/chains ("Testnet 5"), and the launch post,
  // https://blog.humanode.io/humanode-evm-testnet-israfel-public-testnet-is-now-live/ ("Testnet
  // Israfel Faucet"). No swap link: the bot pays an EVM address directly (the Humanode team,
  // 2026-12-14).
  // Its base fee is fixed at 715,000 gwei a gas (the
  // deployment document records it; the SDK signs with it). Blocks every ~6 s, finalized ~3 blocks
  // behind: under the 2-minute floor of finalityMinutes, so a save says only "confirming".
  'humanode-testnet5': {
    label: 'Humanode Testnet 5',
    chainId: 14853,
    rpcs: [{ url: 'https://explorer-rpc-http.testnet5.stages.humanode.io/', label: 'Humanode' }],
    testnet: true,
    nativeCurrency: { name: 'eHMND', symbol: 'eHMND', decimals: 18 },
    faucet: {
      url: 'https://t.me/HumanodeTestnet5FaucetBot',
      label: 'Humanode Testnet 5 faucet (Telegram)',
    },
  },
} as const satisfies Record<string, Preset>;

/** A network a folder's poll may be counted on, besides the files network (`countNetworks`). */
export interface CountNetworkOptions {
  readonly id: string;
  readonly label: string;
  readonly chainId: number;
  readonly rpcs: readonly { readonly url: string; readonly label?: string }[];
  readonly nativeCurrency?: {
    readonly name: string;
    readonly symbol: string;
    readonly decimals: 18;
  };
  readonly testnet?: boolean;
}

/**
 * Known count networks. Humanode mainnet (5234), where the real demo's poll is counted (James
 * 2026-12-08): its name is the SDK's (biomapperChain), its RPC Humanode's own public endpoint
 * (https://gitbook.humanode.io/docs/chains, "RPC URL (HTTP)", read 2026-12-10; CORS *, answers
 * chain 0x1472), its currency the chain list's (ethereum-lists eip155-5234: eHMND), so a wallet
 * asked to switch there shows no mismatch.
 */
export const COUNT_PRESETS = {
  'humanode-mainnet': {
    id: 'humanode-mainnet',
    label: biomapperChain(5234)?.name ?? 'Humanode',
    chainId: 5234,
    rpcs: [{ url: 'https://explorer-rpc-http.mainnet.stages.humanode.io/', label: 'Humanode' }],
    nativeCurrency: { name: 'eHMND', symbol: 'eHMND', decimals: 18 },
  },
} as const satisfies Record<string, CountNetworkOptions>;

export interface SiteOptions {
  readonly id: string;
  readonly label: string;
  readonly chainId: number;
  /** The chain's short name in links (`#sep/<link>`); absent, links use the chain number. */
  readonly shortName?: string;
  readonly rpcs: readonly { readonly url: string; readonly label?: string }[];
  readonly testnet: boolean;
  readonly finalityMinutes?: number;
  readonly faucet?: {
    readonly url: string;
    readonly label: string;
    readonly swap?: { readonly url: string; readonly label: string };
  };
  readonly nativeCurrency?: {
    readonly name: string;
    readonly symbol: string;
    readonly decimals: 18;
  };
  /** The deployment document's text, exactly as the deployer published it. */
  readonly deployment: string;
  /** The core address; the deployment document's ledger when not given. */
  readonly core?: string;
  /**
   * Where the site opens when its address has no fragment: a link on this network, as the seed
   * prints it (`#<head>/<link>`, the head being the short name, else the chain number; the leading
   * `#` may be left off), or `#/<link>` (this site's only network is its default): `#/humanode/`.
   */
  readonly home?: string;
  /**
   * The site's default lens list (PM 2026-12-09): addresses read first in the default Lens, for a
   * reader who never chose one (the demo's community stand-in). Checked again by the client.
   */
  readonly lensList?: readonly string[];
  /** This site's default OS maintainer: the reader's own choice comes first. */
  readonly osMaintainer?: string;
  /**
   * Where this site's polls may be counted besides its own chain (the real demo: Humanode mainnet,
   * 5234): read with no wallet, and where a wallet is asked to switch to vote.
   */
  readonly countNetwork?: CountNetworkOptions;
  /**
   * How this copy is delivered (`delivery` in efs.config.json, settings/model.ts readDelivery):
   * `stableOrigin`, the bare origin the app is meant to run from; `isolatedCopy`, a writable copy
   * on its own origin, which a read-only copy (a shared gateway) points to for saving;
   * `playerOrigin`, another name for this site that the HTML game player is framed from (the page's
   * frame-src then names it in place of 'self': player-frame.ts), or `self`: the page's own origin, chosen by name,
   * for a host that refuses framing from any other name (the public gateway); `videoFrame`, the
   * video player a watch link may be played in (`youtube-nocookie`; the page's frame-src then
   * gains exactly its origin: player-frame.ts, docs/design/video-links.md). Each is written only
   * when given; the client checks all four.
   */
  readonly delivery?: {
    readonly stableOrigin?: string;
    readonly isolatedCopy?: string;
    readonly playerOrigin?: string;
    readonly videoFrame?: string;
  };
}

/** The flag each field the bake writes from comes from, to name it beside the client's reason. */
const FLAGS: Readonly<Record<string, string>> = {
  home: '--home',
  'networks.0.lensList': '--lens-list',
  'networks.0.osMaintainer': '--os-maintainer',
  'countNetworks.0': '--count-network',
  'delivery.stableOrigin': '--stable-origin',
  'delivery.isolatedCopy': '--isolated-copy',
  'delivery.playerOrigin': '--player-origin',
  'delivery.videoFrame': '--video-frame',
};

/** One issue the client found: the flag (where there is one), the field and the client's reason. */
export function issueText(issue: {
  readonly at: readonly (string | number)[];
  readonly kind: string;
}) {
  const at = issue.at.join('.') || 'config';
  const flag = FLAGS[at];
  return `${flag ? `${flag}: ` : ''}${at} (${issue.kind})`;
}

/**
 * The files the site serves from memory, or the reason it can't: the deployment document must be
 * JSON for this very chain, with a core address. Checked here so a wrong file fails at start, not
 * as a "setup problem" in the header; the client still verifies everything itself (the pin).
 */
export function siteFiles(
  options: SiteOptions,
): { readonly files: ReadonlyMap<string, string> } | { readonly error: string } {
  let document: { chainId?: unknown; ledger?: unknown };
  try {
    document = JSON.parse(options.deployment);
  } catch {
    return { error: 'The deployment document is not JSON.' };
  }
  if (typeof document !== 'object' || document === null)
    return { error: 'The deployment document is not a JSON object.' };
  if (document.chainId !== options.chainId)
    return {
      error: `The deployment document is for chain ${String(document.chainId)}, not ${options.label} (${options.chainId}).`,
    };
  const core = options.core ?? document.ledger;
  if (typeof core !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(core))
    return { error: 'No core address: the document has no ledger; pass --core.' };
  if (options.rpcs.length === 0) return { error: 'No RPC endpoint: pass --rpc.' };
  const count = options.countNetwork;
  if (count) {
    if (count.chainId === options.chainId)
      return {
        error: `The count network is this site's own chain (${count.chainId}): a poll counted here is read with the files. Leave the count network out.`,
      };
    if (count.rpcs.length === 0)
      return { error: 'The count network has no RPC: pass --count-rpc.' };
    // A wallet is asked to switch to the count chain to vote: a chain on this machine must never
    // carry a real network's id (count-chain.ts, PM 2026-12-09), or the vote goes to the real one.
    if (count.rpcs.some((r) => URL.canParse(r.url) && isLoopbackHost(new URL(r.url).hostname)))
      try {
        assertLocalOnlyChainId(count.chainId);
      } catch (error) {
        return {
          error: `--count-rpc is on this machine: ${error instanceof Error ? error.message : String(error)}.`,
        };
      }
  }
  const home =
    options.home === undefined
      ? undefined
      : options.home.startsWith('#')
        ? options.home
        : `#${options.home}`;
  // The bake's one rule of its own: the client reads an empty list as none, so `--lens-list ""`
  // is refused here rather than baked as nothing. Every other rule is the client's (below).
  if (options.lensList !== undefined && options.lensList.length === 0)
    return { error: '--lens-list is empty: leave it out for no site lens list.' };
  const lensList = [...new Set(options.lensList?.map((a) => a.toLowerCase()))];
  const deploymentPath = `deployments/${options.id}.json`;
  // Only what was given: with neither flag the config has no delivery block at all.
  const given = options.delivery;
  const delivery =
    given &&
    (given.stableOrigin !== undefined ||
      given.isolatedCopy !== undefined ||
      given.playerOrigin !== undefined ||
      given.videoFrame !== undefined)
      ? {
          ...(given.stableOrigin !== undefined ? { stableOrigin: given.stableOrigin } : {}),
          ...(given.isolatedCopy !== undefined ? { isolatedCopy: given.isolatedCopy } : {}),
          ...(given.playerOrigin !== undefined ? { playerOrigin: given.playerOrigin } : {}),
          ...(given.videoFrame !== undefined ? { videoFrame: given.videoFrame } : {}),
        }
      : undefined;
  // The player must be another origin than the app's (the client refuses it too, at run time).
  if (delivery?.playerOrigin !== undefined && delivery.playerOrigin === delivery.stableOrigin)
    return {
      error:
        "--player-origin is the site's own origin (--stable-origin). Give another name for the site, or `self` where the host allows no framing from another name.",
    };
  const config = {
    schema: 'efs-config/1',
    defaultNetwork: options.id,
    networks: [
      {
        id: options.id,
        label: options.label,
        chainId: options.chainId,
        ...(options.shortName ? { shortName: options.shortName } : {}),
        core: core.toLowerCase(),
        deployment: deploymentPath,
        release: `deployments/${options.id}-release.json`,
        rpcs: options.rpcs,
        // No gateway lists: the client's default public gateways (carriers.ts), listed in Settings.
        ...(options.testnet ? { testnet: true } : {}),
        ...(options.nativeCurrency ? { nativeCurrency: options.nativeCurrency } : {}),
        ...(options.finalityMinutes ? { finalityMinutes: options.finalityMinutes } : {}),
        ...(options.testnet && options.faucet ? { faucet: options.faucet } : {}),
        ...(lensList.length > 0 ? { lensList } : {}),
        ...(options.osMaintainer !== undefined
          ? { osMaintainer: options.osMaintainer.toLowerCase() }
          : {}),
      },
    ],
    ...(count
      ? {
          countNetworks: [
            {
              id: count.id,
              label: count.label,
              chainId: count.chainId,
              rpcs: count.rpcs,
              ...(count.nativeCurrency ? { nativeCurrency: count.nativeCurrency } : {}),
              ...(count.testnet ? { testnet: true } : {}),
            },
          ],
        }
      : {}),
    ...(home ? { home } : {}),
    ...(delivery ? { delivery } : {}),
  };
  // The client's own reading of what is baked (its readHome, its lens list reader with the cap,
  // every field): the bake copies none of its rules, so the two can't drift. Anything the client
  // would refuse or drop is refused here, with the client's reason and the flag it came from.
  const read = readConfig(config);
  if (read.status !== 'OK' || read.issues.length > 0) {
    const issues = read.status === 'ABSENT' ? [] : read.issues;
    return { error: `The client would not take this config: ${issues.map(issueText).join(', ')}.` };
  }
  return {
    files: new Map([
      ['efs.config.json', `${JSON.stringify(config, null, 2)}\n`],
      [deploymentPath, options.deployment],
    ]),
  };
}

/** "Name:SYMBOL" → an 18-decimal native currency. */
function parseCurrency(text: string): SiteOptions['nativeCurrency'] {
  const at = text.lastIndexOf(':');
  if (at <= 0 || at === text.length - 1) throw new Error('--currency is "Name:SYMBOL"');
  return { name: text.slice(0, at), symbol: text.slice(at + 1), decimals: 18 };
}

/** The command-line options both network commands share (serve:network and site:bake). */
export const SITE_ARGS = {
  network: { type: 'string' },
  deployment: { type: 'string' },
  core: { type: 'string' },
  id: { type: 'string' },
  label: { type: 'string' },
  'chain-id': { type: 'string' },
  rpc: { type: 'string', multiple: true },
  testnet: { type: 'boolean' },
  currency: { type: 'string' },
  'finality-minutes': { type: 'string' },
  home: { type: 'string' },
  'lens-list': { type: 'string' },
  'os-maintainer': { type: 'string' },
  'count-network': { type: 'string' },
  'count-id': { type: 'string' },
  'count-chain-id': { type: 'string' },
  'count-label': { type: 'string' },
  'count-rpc': { type: 'string', multiple: true },
  'count-currency': { type: 'string' },
  'stable-origin': { type: 'string' },
  'isolated-copy': { type: 'string' },
  'player-origin': { type: 'string' },
  'video-frame': { type: 'string' },
} as const;

type SiteArgs = {
  network?: string;
  deployment?: string;
  core?: string;
  id?: string;
  label?: string;
  'chain-id'?: string;
  rpc?: string[];
  testnet?: boolean;
  currency?: string;
  'finality-minutes'?: string;
  home?: string;
  'lens-list'?: string;
  'os-maintainer'?: string;
  'count-network'?: string;
  'count-id'?: string;
  'count-chain-id'?: string;
  'count-label'?: string;
  'count-rpc'?: string[];
  'count-currency'?: string;
  'stable-origin'?: string;
  'isolated-copy'?: string;
  'player-origin'?: string;
  'video-frame'?: string;
};

/**
 * The count network the options name: a preset (`--count-network humanode-mainnet`), each field
 * overridable, or every field given (`--count-id`, `--count-chain-id`, `--count-label`,
 * `--count-rpc`, more than once for several). Undefined when none is named; throws when half is.
 */
export function countNetworkFromArgs(values: SiteArgs): CountNetworkOptions | undefined {
  const named = values['count-network'];
  const explicit =
    values['count-id'] ??
    values['count-chain-id'] ??
    values['count-label'] ??
    values['count-rpc']?.[0] ??
    values['count-currency'];
  if (named === undefined && explicit === undefined) return undefined;
  const preset =
    named === undefined
      ? undefined
      : (COUNT_PRESETS as Readonly<Record<string, CountNetworkOptions>>)[named];
  if (named !== undefined && !preset)
    throw new Error(
      `Unknown --count-network ${named}; known: ${Object.keys(COUNT_PRESETS).join(', ')}`,
    );
  const id = values['count-id'] ?? preset?.id;
  const chainId = values['count-chain-id'] ? Number(values['count-chain-id']) : preset?.chainId;
  const label = values['count-label'] ?? preset?.label;
  const rpcs = values['count-rpc']?.length
    ? values['count-rpc'].map((url) => ({ url }))
    : (preset?.rpcs ?? []);
  if (!id || !chainId || !Number.isSafeInteger(chainId) || !label || rpcs.length === 0)
    throw new Error(
      'Give --count-network, or every one of --count-id, --count-chain-id, --count-label and --count-rpc',
    );
  const currency = values['count-currency']
    ? parseCurrency(values['count-currency'])
    : preset?.nativeCurrency;
  return { id, label, chainId, rpcs, ...(currency ? { nativeCurrency: currency } : {}) };
}

/** The files a site for these options serves (efs.config.json and the deployment), or throws why not. */
export function siteFilesFromArgs(values: SiteArgs): {
  readonly files: ReadonlyMap<string, string>;
  readonly label: string;
  readonly chainId: number;
} {
  if (!values.deployment) throw new Error('--deployment <efs-deployment.json> is required');
  const preset =
    values.network === undefined
      ? undefined
      : (PRESETS as Readonly<Record<string, Preset>>)[values.network];
  if (values.network !== undefined && !preset)
    throw new Error(
      `Unknown --network ${values.network}; known: ${Object.keys(PRESETS).join(', ')}`,
    );
  const chainId = values['chain-id'] ? Number(values['chain-id']) : preset?.chainId;
  const label = values.label ?? preset?.label;
  if (!chainId || !Number.isSafeInteger(chainId) || !label)
    throw new Error('Give --network, or --chain-id and --label');
  const currency = values.currency ? parseCurrency(values.currency) : preset?.nativeCurrency;
  const countNetwork = countNetworkFromArgs(values);
  const result = siteFiles({
    id: values.id ?? values.network ?? 'network',
    label,
    chainId,
    ...(preset?.shortName && preset.chainId === chainId ? { shortName: preset.shortName } : {}),
    rpcs: values.rpc?.length ? values.rpc.map((url) => ({ url })) : (preset?.rpcs ?? []),
    testnet: values.testnet ?? preset?.testnet ?? false,
    ...(values['finality-minutes'] || preset?.finalityMinutes
      ? { finalityMinutes: Number(values['finality-minutes'] ?? preset?.finalityMinutes) }
      : {}),
    ...(currency ? { nativeCurrency: currency } : {}),
    ...(preset?.faucet ? { faucet: preset.faucet } : {}),
    deployment: readFileSync(values.deployment, 'utf8'),
    ...(values.core ? { core: values.core } : {}),
    ...(values.home ? { home: values.home } : {}),
    ...(values['lens-list']
      ? { lensList: values['lens-list'].split(',').map((a) => a.trim()) }
      : values['lens-list'] === ''
        ? { lensList: [] }
        : {}),
    ...(values['os-maintainer'] ? { osMaintainer: values['os-maintainer'] } : {}),
    ...(countNetwork ? { countNetwork } : {}),
    ...(values['stable-origin'] !== undefined ||
    values['isolated-copy'] !== undefined ||
    values['player-origin'] !== undefined ||
    values['video-frame'] !== undefined
      ? {
          delivery: {
            ...(values['player-origin'] !== undefined
              ? { playerOrigin: values['player-origin'] }
              : {}),
            ...(values['video-frame'] !== undefined ? { videoFrame: values['video-frame'] } : {}),
            ...(values['stable-origin'] !== undefined
              ? { stableOrigin: values['stable-origin'] }
              : {}),
            ...(values['isolated-copy'] !== undefined
              ? { isolatedCopy: values['isolated-copy'] }
              : {}),
          },
        }
      : {}),
  });
  if ('error' in result) throw new Error(result.error);
  return { files: result.files, label, chainId };
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      ...SITE_ARGS,
      dir: { type: 'string', default: 'apps/web/dist' },
      prefix: { type: 'string', default: '/' },
      port: { type: 'string', default: '0' },
      host: { type: 'string', default: '127.0.0.1' },
    },
  });
  const { files, label, chainId } = siteFilesFromArgs(values);
  const { server, url } = await serveStatic({
    dir: values.dir,
    prefix: values.prefix,
    port: Number(values.port),
    host: values.host,
    // With a player on another origin, the build's index.html with that origin in frame-src.
    overlay: frameOverlay(readFileSync(join(values.dir, 'index.html'), 'utf8'), files),
  });
  console.log(JSON.stringify({ event: 'listening', url, network: label, chainId }));
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.on(signal, () => server.close(() => process.exit(0)));
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
