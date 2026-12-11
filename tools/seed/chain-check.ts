// The checks a seed run makes on its node before it sends anything (FIX 4, PM 2026-12-11): is this the
// chain the deployment was made on, has the node seen the run's last recorded transaction, and what
// price a gas the funding check uses. A node that errors is read again over seconds, and an error is
// never taken for an answer. No message here tells the operator to use another state folder: the
// folder is the run's record, and one read from one node is never enough to give it up.

/** One JSON-RPC call. */
export type Rpc = (method: string, params?: readonly unknown[]) => Promise<unknown>;

/** A read's answer, or the error it met each time it was asked. */
export type Read<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: string };

/** Reads `read` up to `tries` times, `gapMs` apart, while it errors. */
export async function readTrying<T>(
  read: () => Promise<T>,
  tries: number,
  gapMs: number,
): Promise<Read<T>> {
  let error = '';
  for (let i = 0; i < tries; i++) {
    try {
      return { ok: true, value: await read() };
    } catch (e) {
      error = (e as Error).message;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, gapMs));
    }
  }
  return { ok: false, error };
}

const KEPT = "Nothing was sent, and the state folder is kept as it is (it is the run's record).";

/**
 * Before a run sends: the node is on the deployment's chain, and it has seen the last transaction the
 * state folder records.
 * - A reset chain (or another network) is confirmed ONLY by the deployment document's genesis: the
 *   block it names (`genesis.blockNumber`) answered with ANOTHER, non-null hash, the same one at two
 *   reads. No block there (twice) is "can't say" (a node still syncing); two reads that disagree are
 *   "answers inconsistently". Each stops by name, and neither ever says reset.
 * - An RPC error is read again (`tries` times, `gapMs` apart); one that persists stops with "couldn't
 *   read", never "reset".
 * - No receipt for the last recorded transaction on the right chain, asked `tries` times: the node is
 *   behind or answers wrongly (a balancer's lagging backend). The run stops, saying that.
 * Returns a stop message, or undefined to go on.
 */
export async function chainCheck(o: {
  readonly rpc: Rpc;
  readonly genesis: { readonly blockNumber?: number; readonly blockHash?: string } | undefined;
  readonly lastTx: string | undefined;
  readonly progressPath: string;
  readonly tries?: number;
  readonly gapMs?: number;
}): Promise<string | undefined> {
  const tries = o.tries ?? 4;
  const gap = o.gapMs ?? 1_500;
  const over = `${tries} tries over ${Math.round(((tries - 1) * gap) / 1000)} s`;
  const hashAt = async (n: number) => {
    const b = (await o.rpc('eth_getBlockByNumber', [`0x${n.toString(16)}`, false])) as {
      hash?: string;
    } | null;
    return b?.hash?.toLowerCase() ?? null;
  };
  const g = o.genesis;
  if (g?.blockHash !== undefined && g.blockNumber !== undefined) {
    const at = g.blockNumber;
    const want = g.blockHash.toLowerCase();
    const one = await readTrying(() => hashAt(at), tries, gap);
    if (!one.ok)
      return `Couldn't read block ${at} from --rpc (${over}: ${one.error}). ${KEPT} Run again when the node answers.`;
    if (one.value !== want) {
      // Anything but the genesis hash is read again before anything is concluded: one answer from
      // one backend proves nothing.
      await new Promise((r) => setTimeout(r, gap));
      const two = await readTrying(() => hashAt(at), tries, gap);
      if (!two.ok)
        return `Couldn't read block ${at} from --rpc (${over}: ${two.error}). ${KEPT} Run again when the node answers.`;
      // The two reads disagree (a hash then another, or a hash and none): the node answers
      // inconsistently. That is not a reset, whatever either answer was.
      if (two.value !== one.value)
        return `This node answered block ${at} as ${one.value ?? 'no block'}, then as ${two.value ?? 'no block'}: it answers inconsistently (a balancer's backends that disagree, or a node catching up). ${KEPT} Run again, or with another RPC of this network.`;
      // No block at that height, twice: the node can't say (still syncing). Never a reset.
      if (two.value === null)
        return `This node has no block ${at} yet (read twice): it may still be syncing. ${KEPT} Run again when the node is synced, or with another RPC of this network.`;
      // The same other hash, twice: the only answer that is a reset (or another network).
      if (two.value !== want)
        return `This node's block ${at} is ${two.value} (read twice), but the deployment document's genesis is block ${at} with hash ${g.blockHash}: this node is not on the chain the deployment was made on (a reset chain, or another network). ${KEPT} Check --rpc and --deployment.`;
    }
  }
  if (!o.lastTx) return undefined;
  const tx = o.lastTx;
  let error: string | undefined;
  for (let i = 0; i < tries; i++) {
    try {
      if (await o.rpc('eth_getTransactionReceipt', [tx])) return undefined;
      error = undefined;
    } catch (e) {
      error = (e as Error).message;
    }
    if (i < tries - 1) await new Promise((r) => setTimeout(r, gap));
  }
  if (error !== undefined)
    return `Couldn't read the receipt of ${tx}, the last transaction ${o.progressPath} records (${over}: ${error}). ${KEPT} Run again when the node answers.`;
  return `${o.progressPath} records transaction ${tx}, and this node answers no receipt for it (${over}), though it is the deployment's chain (its genesis block matches). The node is behind, or answers wrongly. ${KEPT} Run again in a minute, or with another RPC of this network.`;
}

/**
 * The price a gas the funding check uses: the highest of the node's eth_gasPrice, the latest block's
 * base fee and the deployment document's fixed base fee, so a need is never understated. Humanode's
 * fee is not constant (10,000 gwei at block 8.4M, 715,000 gwei on 2026-12-11), so it is read on every
 * run, and the line says which one it is.
 */
export function pickPrice(o: {
  readonly gasPrice: bigint;
  readonly baseFee: bigint;
  readonly fixed: bigint;
}): { readonly price: bigint; readonly line: string } {
  const gwei = (v: bigint) =>
    `${(Number(v) / 1e9).toLocaleString('en-US', { maximumFractionDigits: 9 })} gwei`;
  const node = o.gasPrice > o.baseFee ? o.gasPrice : o.baseFee;
  const nodeWhat = o.gasPrice >= o.baseFee ? "the node's gas price" : "the latest block's base fee";
  if (o.fixed === 0n)
    return {
      price: node,
      line: `${gwei(node)} a gas: ${nodeWhat} (the deployment document has no fixed fee)`,
    };
  if (node > o.fixed)
    return {
      price: node,
      line: `${gwei(node)} a gas: ${nodeWhat}, above the deployment document's fixed fee of ${gwei(o.fixed)}`,
    };
  return {
    price: o.fixed,
    line: `${gwei(o.fixed)} a gas: the deployment document's fixed fee${node < o.fixed ? `, above ${nodeWhat} of ${gwei(node)}` : `, the same as ${nodeWhat}`}`,
  };
}
