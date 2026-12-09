// A second local chain a poll is counted on (James 2026-12-08: the HumanodeCon library on one
// chain, its votes counted on Humanode mainnet), as the SDK's own two-chain test runs it: a plain
// anvil with the count chain's id. The poll contracts go there through the CREATE2 factory anvil
// installs by default (seedPack). Local only: `pnpm demo:humanode:two-chains` and the live e2e.
//
// It stops when `stop()` is called, and by itself after `ttlSeconds` if the process that started
// it is killed outright (perl's alarm, as the fixture's watchdog).

import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { rpcTo } from './demo.ts';

export interface LocalCountChainRun {
  readonly rpcUrl: string;
  readonly chainId: number;
  readonly stop: () => void;
}

/** Humanode mainnet's chain id: the SDK names it "Humanode". */
export const HUMANODE_MAINNET = 5234;

const freePort = () =>
  new Promise<number>((done, fail) => {
    const s = createServer();
    s.once('error', fail);
    s.listen(0, '127.0.0.1', () => {
      const a = s.address();
      s.close(() => done(typeof a === 'object' && a ? a.port : 0));
    });
  });

/**
 * Starts the second chain on a free port. `accounts` are unlocked and funded there whatever the
 * mnemonic (anvil_impersonateAccount, anvil_setBalance), so the same people can vote.
 */
export async function startLocalCountChain(
  o: {
    readonly chainId?: number;
    readonly accounts?: readonly string[];
    readonly ttlSeconds?: number;
  } = {},
): Promise<LocalCountChainRun> {
  const chainId = o.chainId ?? HUMANODE_MAINNET;
  const port = await freePort();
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
