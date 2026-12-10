// contracts-v2's GatedPoll and its gates (integrations/poll at 00b8cd5, poll-artifacts.json here,
// byte for byte), as a seed needs them: where they are, whether their code is there, and, on a
// local chain only, putting them there through Arachnid's CREATE2 factory at the addresses the SDK
// lists. Off loopback nothing is deployed: the poll contracts on a real network are James's run
// (contracts-v2 HUMANODE-TESTNET5-RUNBOOK.md, section 8), and a seed only checks they are there.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { PollGate } from '../content.ts';
import type { Rpc } from '../engine.ts';

interface Artifact {
  readonly address?: string;
  readonly creation: string;
  /** The deployed code, where it takes no constructor argument (GatedPoll, TestGate). */
  readonly runtime?: string;
  readonly runtimeCodeHash?: string;
  readonly selectors: Readonly<Record<string, string>>;
  readonly byChain?: Readonly<
    Record<string, { readonly address: string; readonly runtimeCodeHash: string }>
  >;
}
interface Artifacts {
  readonly factory: { readonly address: string; readonly salt: string };
  readonly contracts: {
    readonly GatedPoll: Artifact;
    readonly TestGate: Artifact;
    readonly BiomapperGate: Artifact;
  };
}

export const POLL_ARTIFACTS: Artifacts = JSON.parse(
  readFileSync(resolve(import.meta.dirname, 'poll-artifacts.json'), 'utf8'),
);

/** An EIP-1193 provider: what the SDK's sendVote and a deploy are sent through. */
export interface Eip1193Like {
  request(args: { method: string; params?: unknown }): Promise<unknown>;
}

export interface PollContracts {
  readonly counter: string;
  readonly gate: string;
}

const lower = (a: string) => a.toLowerCase();
const word = (hex: string) => hex.replace(/^0x/, '').toLowerCase().padStart(64, '0');

/** The counter and the gate a poll step counts through on `chainId`. */
export function pollContracts(gate: PollGate, chainId: number): PollContracts {
  const c = POLL_ARTIFACTS.contracts;
  const counter = lower(c.GatedPoll.address as string);
  if (gate === 'test') return { counter, gate: lower(c.TestGate.address as string) };
  const g = c.BiomapperGate.byChain?.[String(chainId)];
  if (!g) throw new Error(`no BiomapperGate is listed for chain ${chainId}`);
  return { counter, gate: lower(g.address) };
}

async function mined(rpc: Rpc, hash: unknown): Promise<{ status: string; gasUsed: string }> {
  for (let i = 0; i < 600; i++) {
    const r = (await rpc('eth_getTransactionReceipt', [hash])) as {
      status: string;
      gasUsed: string;
    } | null;
    if (r) return r;
    await new Promise((res) => setTimeout(res, 200));
  }
  throw new Error(`no receipt for ${String(hash)}`);
}

/** Sends one call through `wallet` and waits for it; throws unless it succeeded. */
export async function sendAndWait(
  rpc: Rpc,
  wallet: Eip1193Like,
  from: string,
  to: string,
  data: string,
): Promise<{ hash: string; gasUsed: bigint }> {
  const hash = (await wallet.request({
    method: 'eth_sendTransaction',
    params: [{ from, to, data }],
  })) as string;
  const r = await mined(rpc, hash);
  if (r.status !== '0x1') throw new Error(`transaction ${hash} reverted`);
  return { hash, gasUsed: BigInt(r.gasUsed) };
}

const codeHashAt = async (rpc: Rpc, address: string): Promise<string | undefined> => {
  const code = (await rpc('eth_getCode', [address, 'latest'])) as string;
  if (!code || code === '0x') return undefined;
  const { keccak256 } = await import('viem');
  return keccak256(code as `0x${string}`);
};

/**
 * Makes sure the counter and a TEST gate are on the chain with the listed code. `deploy` (local
 * chains only) puts what is missing there through the CREATE2 factory; otherwise a missing
 * contract stops the seed. A BiomapperGate is never deployed here.
 */
export async function ensurePollContracts(
  rpc: Rpc,
  gate: PollGate,
  chainId: number,
  deploy: { readonly wallet: Eip1193Like; readonly from: string } | undefined,
  log: (line: string) => void,
): Promise<PollContracts> {
  const where = pollContracts(gate, chainId);
  const c = POLL_ARTIFACTS.contracts;
  const wanted: [string, string, Artifact | undefined][] = [
    ['GatedPoll', where.counter, c.GatedPoll],
    gate === 'test'
      ? ['TestGate', where.gate, c.TestGate]
      : ['BiomapperGate', where.gate, undefined],
  ];
  for (const [name, address, art] of wanted) {
    const expected =
      art?.runtimeCodeHash ?? c.BiomapperGate.byChain?.[String(chainId)]?.runtimeCodeHash;
    let have = await codeHashAt(rpc, address);
    if (have === undefined && art && deploy) {
      const factory = POLL_ARTIFACTS.factory;
      if ((await codeHashAt(rpc, factory.address)) === undefined)
        throw new Error(`no CREATE2 factory at ${factory.address} on this chain`);
      log(`  deploying ${name} at ${address} (local chain)`);
      await sendAndWait(
        rpc,
        deploy.wallet,
        deploy.from,
        factory.address,
        factory.salt + art.creation.replace(/^0x/, ''),
      );
      have = await codeHashAt(rpc, address);
    }
    if (have === undefined)
      throw new Error(
        `${name} is not deployed at ${address} on this chain. Nothing was sent. On a real network that is the poll deploy (contracts-v2 HUMANODE-TESTNET5-RUNBOOK.md, section 8).`,
      );
    if (expected && have.toLowerCase() !== expected.toLowerCase())
      throw new Error(`${name} at ${address} has other code (${have}). Nothing was sent.`);
  }
  return where;
}

/**
 * Lets `account` vote in `scope` through the TestGate (anyone may), unless it already may. Returns
 * the transaction it sent (with its gas limit, so a plan can price it), or undefined if none.
 */
export async function allowInTestGate(
  rpc: Rpc,
  wallet: Eip1193Like,
  from: string,
  scope: string,
  account: string,
): Promise<{ hash: string; gasLimit: string } | undefined> {
  const t = POLL_ARTIFACTS.contracts.TestGate;
  const gate = t.address as string;
  const allowed = (await rpc('eth_call', [
    { to: gate, data: t.selectors['allowed(bytes32,address)'] + word(scope) + word(account) },
    'latest',
  ])) as string;
  if (BigInt(allowed) !== 0n) return undefined;
  const { hash } = await sendAndWait(
    rpc,
    wallet,
    from,
    gate,
    t.selectors['allow(bytes32,address)'] + word(scope) + word(account),
  );
  const tx = (await rpc('eth_getTransactionByHash', [hash])) as { gas?: string } | null;
  if (!tx?.gas) throw new Error(`transaction ${hash} mined but the node does not return it`);
  return { hash, gasLimit: BigInt(tx.gas).toString() };
}
