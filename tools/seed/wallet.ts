// An EIP-1193 wallet over a local key, for the plain calls a seed makes outside the EFS write path
// (a vote, the TestGate's allow, a local deploy). The EFS saves themselves go through the SDK's
// writer with the same key (authorizer `local`). The key never leaves the account object.
import type { Rpc } from './engine.ts';
import type { Eip1193Like } from './poll/contracts.ts';

export interface LocalSigner {
  readonly address: string;
  signTransaction(tx: {
    type: 'eip1559';
    chainId: number;
    nonce: number;
    to: `0x${string}`;
    data: `0x${string}`;
    value: bigint;
    gas: bigint;
    maxFeePerGas: bigint;
    maxPriorityFeePerGas: bigint;
  }): Promise<`0x${string}`>;
}

const big = (v: unknown): bigint | undefined =>
  typeof v === 'string' || typeof v === 'bigint' || typeof v === 'number' ? BigInt(v) : undefined;

/**
 * Answers eth_accounts with the one account and signs eth_sendTransaction locally (EIP-1559, the
 * fees the call names or the node's); everything else goes to the node.
 */
export function localWallet(rpc: Rpc, signer: LocalSigner, chainId: number): Eip1193Like {
  const me = signer.address.toLowerCase();
  return {
    async request({ method, params }) {
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [signer.address];
      if (method === 'eth_chainId') return `0x${chainId.toString(16)}`;
      if (method !== 'eth_sendTransaction') return rpc(method, (params as unknown[]) ?? []);
      const tx = ((params as unknown[]) ?? [])[0] as Record<string, unknown>;
      if (String(tx.from ?? '').toLowerCase() !== me)
        throw Object.assign(new Error('not this wallet’s account'), { code: 4100 });
      const nonce = Number(await rpc('eth_getTransactionCount', [signer.address, 'pending']));
      const gas =
        big(tx.gas) ??
        (BigInt((await rpc('eth_estimateGas', [{ ...tx, from: signer.address }])) as string) * 6n) /
          5n;
      const block = (await rpc('eth_getBlockByNumber', ['latest', false])) as {
        baseFeePerGas?: string;
      };
      const base = BigInt(block.baseFeePerGas ?? '0x0');
      const maxPriorityFeePerGas = big(tx.maxPriorityFeePerGas) ?? 0n;
      const maxFeePerGas = big(tx.maxFeePerGas) ?? base * 2n + maxPriorityFeePerGas;
      const signed = await signer.signTransaction({
        type: 'eip1559',
        chainId,
        nonce,
        to: String(tx.to) as `0x${string}`,
        data: String(tx.data ?? '0x') as `0x${string}`,
        value: big(tx.value) ?? 0n,
        gas,
        maxFeePerGas,
        maxPriorityFeePerGas,
      });
      return rpc('eth_sendRawTransaction', [signed]);
    },
  };
}
