// Serves the built client for one public network, as an operator would host it: the build as
// plain files, with an efs.config.json and the network's deployment document served from memory
// (nothing is written into apps/web/dist). Reads go to the network's public RPC endpoints, from
// the browser; this tool sends nothing to any chain.
//
//   pnpm serve:sepolia --deployment path/to/efs-deployment.json
//   node tools/serve/network-site.ts --id <id> --chain-id <n> --label <name> --rpc <https url> \
//     [--currency "Name:SYMBOL"] [--testnet] [--finality-minutes N] --deployment path/to/efs-deployment.json
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { readConfig } from '../../apps/web/src/platform/settings/model.ts';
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
  // mismatch, and its faucet, a Telegram bot. The faucet and swap links are Humanode's own, never a
  // list's (an impostor faucet bot is a known phishing pattern), both read 2026-12-06:
  //   - the bot: Humanode's docs, https://gitbook.humanode.io/docs/chains ("Testnet 5"), and the
  //     launch post, https://blog.humanode.io/humanode-evm-testnet-israfel-public-testnet-is-now-live/
  //     ("Testnet Israfel Faucet");
  //   - the swap: the same post ("Swap between HMND and eHMND"); the faucet pays native HMND, which
  //     is swapped to eHMND for an EVM wallet.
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
      swap: {
        url: 'https://evm-playground.testnet5.stages.humanode.io/swap/native-to-evm',
        label: 'Humanode EVM playground: swap HMND to eHMND',
      },
    },
  },
} as const satisfies Record<string, Preset>;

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
}

/** The flag each field the bake writes from comes from, to name it beside the client's reason. */
const FLAGS: Readonly<Record<string, string>> = {
  home: '--home',
  'networks.0.lensList': '--lens-list',
  'networks.0.osMaintainer': '--os-maintainer',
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
    ...(home ? { home } : {}),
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
};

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
    overlay: files,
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
