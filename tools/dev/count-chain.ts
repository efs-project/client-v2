// A second local chain a poll is counted on (James 2026-12-08: the HumanodeCon library on one
// chain, its votes counted on Humanode mainnet), rehearsed as the SDK's own two-chain test does it:
// a plain anvil. The poll contracts go there through the CREATE2 factory (seedPack). Local only:
// `pnpm demo:humanode:two-chains` and the live e2e.
//
// Its chain id is never a real network's (PM 2026-12-09): a browser app reaches real wallets, and a
// wallet asked to switch to a real id (5234) goes to that real network, where the vote would be
// sent for real coin. So the id is in the dev range checked against chainlist (identity.ts
// CHAIN_IDS), never one the SDK lists. A local chain dressed as a real network is for tools and
// node tests only.
//
// It stops when `stop()` is called, and by itself after `ttlSeconds` if the process that started
// it is killed outright (perl's alarm, as the fixture's watchdog).

import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { biomapperChain } from '@efs/sdk/integrations/biomapper';
import { rpcTo } from './demo.ts';
import { CHAIN_IDS } from './identity.ts';

export interface LocalCountChainRun {
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly stop: () => void;
}

/**
 * The count chain's id beside a dev chain's: the next id in the checked dev range (wrapping), so
 * never the files chain's and never a real network's.
 */
export function localCountChainId(filesChainId: number): number {
  const at = filesChainId - CHAIN_IDS.first;
  if (at < 0 || at >= CHAIN_IDS.count)
    throw new Error(`chain ${filesChainId} is not a dev chain id (${describeRange()})`);
  return CHAIN_IDS.first + ((at + 1) % CHAIN_IDS.count);
}

const describeRange = () => `${CHAIN_IDS.first} to ${CHAIN_IDS.first + CHAIN_IDS.count - 1}`;

/**
 * Refuses an id a browser wallet could take to a real network: one the SDK lists (Humanode mainnet
 * 5234, Testnet 5 14853), or any outside the dev range checked against chainlist.
 */
export function assertLocalOnlyChainId(chainId: number): void {
  if (biomapperChain(chainId))
    throw new Error(
      `chain ${chainId} is a real network (${biomapperChain(chainId)?.name}): a local count chain never carries a real network's id`,
    );
  if (chainId < CHAIN_IDS.first || chainId >= CHAIN_IDS.first + CHAIN_IDS.count)
    throw new Error(
      `chain ${chainId} is outside the dev range ${describeRange()}: a local count chain uses an id no real network has`,
    );
}

/** Whether `port` (0: any) can be bound on loopback now; the port bound, or undefined. */
const tryPort = (port: number) =>
  new Promise<number | undefined>((done) => {
    const s = createServer();
    s.once('error', () => done(undefined));
    s.listen(port, '127.0.0.1', () => {
      const a = s.address();
      s.close(() => done(typeof a === 'object' && a ? a.port : undefined));
    });
  });

/** "LO-HI" as two ports, or undefined when unset; a bad range throws. */
export function parsePortRange(range: string | undefined): [number, number] | undefined {
  if (!range) return undefined;
  const [lo, hi] = range.split('-').map(Number);
  if (
    !Number.isInteger(lo) ||
    !Number.isInteger(hi) ||
    (lo as number) < 1024 ||
    (lo as number) > (hi as number) ||
    (hi as number) > 65_535
  )
    throw new Error(`EFS_COUNT_CHAIN_PORTS must be LO-HI, ports from 1024 to 65535 (got ${range})`);
  return [lo as number, hi as number];
}

/**
 * A free loopback port: the first free one in `EFS_COUNT_CHAIN_PORTS` ("LO-HI"), for a machine
 * where others' chains hold ports the OS might hand out; unset, any port the OS picks.
 */
export async function countChainPort(): Promise<number> {
  const range = parsePortRange(process.env.EFS_COUNT_CHAIN_PORTS);
  if (!range) {
    const port = await tryPort(0);
    if (port === undefined) throw new Error('no free loopback port for the count chain');
    return port;
  }
  for (let port = range[0]; port <= range[1]; port++)
    if ((await tryPort(port)) === port) return port;
  throw new Error(`no free port in EFS_COUNT_CHAIN_PORTS ${range[0]}-${range[1]}`);
}

/**
 * Starts the second chain on a free port (countChainPort). `accounts` are unlocked and funded
 * there whatever the mnemonic (anvil_impersonateAccount, anvil_setBalance), so the same people can
 * vote.
 */
export async function startLocalCountChain(o: {
  readonly chainId: number;
  readonly accounts?: readonly string[];
  readonly ttlSeconds?: number;
}): Promise<LocalCountChainRun> {
  const chainId = o.chainId;
  assertLocalOnlyChainId(chainId);
  const port = await countChainPort();
  const anvil = process.env.ANVIL_PATH ?? 'anvil';
  const child = spawn(
    'perl',
    ['-e', `alarm ${o.ttlSeconds ?? 900}; exec @ARGV`, anvil, '--port', String(port)].concat([
      '--chain-id',
      String(chainId),
      '--host',
      '127.0.0.1',
      '--silent',
    ]),
    { stdio: 'ignore' },
  );
  const stop = () => {
    child.kill('SIGTERM');
  };
  const rpcUrl = `http://127.0.0.1:${port}`;
  const rpc = rpcTo(rpcUrl);
  for (let i = 0; ; i++) {
    try {
      if (Number(await rpc('eth_chainId')) === chainId) break;
    } catch {
      // not listening yet
    }
    if (i > 200) {
      stop();
      throw new Error('the count chain (a second anvil) did not start');
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  for (const a of o.accounts ?? []) {
    await rpc('anvil_impersonateAccount', [a]);
    await rpc('anvil_setBalance', [a, '0x56bc75e2d63100000']);
  }
  return { rpcUrl, chainId, stop };
}
