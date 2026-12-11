// The efs.config.json `pnpm dev` serves, and the RPC URLs the browser is given in it: anvil's own,
// or with `--rpc-delay` the slow-chain proxies in front of them (rpc-delay.ts). Kept apart from
// dev.ts (which runs a command when loaded) so both are tested.

import { localCountChainId } from './count-chain.ts';
import type { Persona } from './personas.ts';
import {
  delaySequence,
  describeRpcDelay,
  type RpcDelayProxy,
  type RpcDelaySpec,
  startRpcDelayProxy,
} from './rpc-delay.ts';

export const NETWORK_ID = 'dev';

export function devConfig(
  chainId: number,
  ledger: string,
  rpcUrl: string,
  devAccounts: readonly Persona[],
  countRpcUrl?: string,
  /** The files network's name (the drive's, the tree root's); else "Local dev chain N". */
  label = `Local dev chain ${chainId}`,
): { readonly config: unknown; readonly label: string } {
  return {
    label,
    config: {
      schema: 'efs-config/1',
      defaultNetwork: NETWORK_ID,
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
          // No gateway lists: the client's default public gateways (carriers.ts), listed in Settings.
          // "EFS dev accounts" in the wallet picker: names and addresses; the chain signs.
          devAccounts,
        },
      ],
    },
  };
}

/** `--rpc-delay`, as given: the delay, its seed, and the files proxy's port (this worktree's). */
export interface DevRpcDelay {
  readonly spec: RpcDelaySpec;
  readonly seed: number;
  readonly port: number;
}

/** The RPC URLs the browser gets (efs.config.json, the wallet settings printed at start). */
export interface BrowserRpcs {
  readonly files: string;
  readonly count?: string;
  /** "200 ms ± 150 (seed 1234) on 9550, 61234"; absent without `--rpc-delay`. */
  readonly delayLine?: string;
  readonly proxies: readonly RpcDelayProxy[];
  readonly close: () => Promise<void>;
}

/**
 * Without a delay, anvil's own URLs, and nothing is started. With one, a proxy in front of each
 * chain (the files chain's on this worktree's port, the count chain's on a free one), all drawing
 * from one seeded sequence, and their URLs instead.
 */
export async function browserRpcs(
  targets: { readonly files: string; readonly count?: string | undefined },
  delay: DevRpcDelay | undefined,
): Promise<BrowserRpcs> {
  if (!delay) {
    return {
      files: targets.files,
      ...(targets.count ? { count: targets.count } : {}),
      proxies: [],
      close: async () => undefined,
    };
  }
  const draw = delaySequence(delay.spec, delay.seed);
  const files = await startRpcDelayProxy({ target: targets.files, delay: draw, port: delay.port });
  let count: RpcDelayProxy | undefined;
  try {
    count = targets.count
      ? await startRpcDelayProxy({ target: targets.count, delay: draw })
      : undefined;
  } catch (error) {
    await files.close();
    throw error;
  }
  const proxies = count ? [files, count] : [files];
  return {
    files: files.url,
    ...(count ? { count: count.url } : {}),
    delayLine: `${describeRpcDelay(delay.spec, delay.seed)} on ${proxies.map((p) => p.port).join(', ')}`,
    proxies,
    close: async () => {
      await Promise.all(proxies.map((p) => p.close()));
    },
  };
}
