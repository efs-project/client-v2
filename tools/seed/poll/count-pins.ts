// The contracts a Biomapper poll counted on another chain counts through, and the check that they
// are there (PM 2026-12-09). The counter, the gate and the BiomapperLog the gate asks all come from
// the SDK's pins for that chain (KNOWN_COUNTERS, and the VERIFIED_HUMANS entry of KNOWN_GATES with
// its `log`), never from a content pack. Before a poll file is written, each must hold code whose
// hash is its pin's; if one doesn't, the seed stops and nothing is sent. Read-only: this never sends
// anything to the count chain.
import type { Rpc } from '../engine.ts';

/** One pinned contract: where it is and the hash its runtime code must have. */
export interface Pin {
  readonly address: string;
  readonly codehash: string;
}

/** The three contracts a poll counted on `chainId` counts through. */
export interface CountPins {
  readonly chainId: number;
  /** The SDK's names for the chain and the gate, for messages. */
  readonly chain: string;
  readonly counter: Pin;
  readonly gate: Pin;
  readonly log: Pin;
}

/**
 * The SDK's pins for `chainId`: its counter and its VERIFIED_HUMANS gate with the log that gate
 * asks. Undefined where the SDK vouches for no Biomapper poll on that chain.
 */
export async function countPins(chainId: number): Promise<CountPins | undefined> {
  const bio = await import('@efs/sdk/integrations/biomapper');
  const counter = bio.KNOWN_COUNTERS.find((c) => c.chainId === chainId);
  const gate = bio.KNOWN_GATES.find(
    (g) => g.chainId === chainId && g.label === 'VERIFIED_HUMANS' && g.address && g.log,
  );
  if (!counter || !gate?.address || !gate.log) return undefined;
  const lower = (p: { address: string; codehash: string }): Pin => ({
    address: p.address.toLowerCase(),
    codehash: p.codehash.toLowerCase(),
  });
  return {
    chainId,
    chain: bio.biomapperChain(chainId)?.name ?? `chain ${chainId}`,
    counter: lower(counter),
    gate: lower({ address: gate.address, codehash: gate.codehash }),
    log: lower(gate.log),
  };
}

/** What one pinned contract was found to hold. */
export interface PinCheckRow {
  readonly name: 'counter' | 'gate' | 'log';
  readonly address: string;
  readonly expected: string;
  /** The hash of its code as read, or undefined when it holds no code. */
  readonly found: string | undefined;
  readonly ok: boolean;
}

export interface PinCheck {
  readonly ok: boolean;
  /** The block every code was read at: the count chain's finalized block. */
  readonly block: bigint;
  /** That block itself, for the generation read to be at the same one. */
  readonly at: FinalBlock;
  readonly rows: readonly PinCheckRow[];
}

/** A finalized block of the count chain: what the pins and the generation are read at (FIX 6). */
export interface FinalBlock {
  readonly number: bigint;
  readonly hash: string;
  readonly timestamp: bigint;
}

/**
 * The count chain's finalized block (PM 2026-12-11, FIX 6): a poll's scope comes from the generation
 * read there, so a reorg on the count chain can't change the generation a poll file records.
 */
export async function finalizedBlock(rpc: Rpc): Promise<FinalBlock> {
  const b = (await rpc('eth_getBlockByNumber', ['finalized', false])) as {
    number?: string;
    hash?: string;
    timestamp?: string;
  } | null;
  if (!b?.number || !b.hash || !b.timestamp)
    throw new Error('the node answered no "finalized" block');
  return { number: BigInt(b.number), hash: b.hash, timestamp: BigInt(b.timestamp) };
}

/**
 * Reads the three contracts' code at one block of the count chain, its finalized block (`at`, or read
 * here), and compares each with its pin. The code is read by the block's hash (EIP-1898), so a node
 * that moved on still answers that block.
 */
export async function checkCountPins(
  rpc: Rpc,
  pins: CountPins,
  final?: FinalBlock,
): Promise<PinCheck> {
  const { keccak256 } = await import('viem');
  const at = final ?? (await finalizedBlock(rpc));
  const rows: PinCheckRow[] = [];
  for (const name of ['counter', 'gate', 'log'] as const) {
    const pin = pins[name];
    const code = (await rpc('eth_getCode', [
      pin.address,
      { blockHash: at.hash, requireCanonical: true },
    ])) as string;
    const found = !code || code === '0x' ? undefined : keccak256(code as `0x${string}`);
    rows.push({
      name,
      address: pin.address,
      expected: pin.codehash,
      found,
      ok: found?.toLowerCase() === pin.codehash,
    });
  }
  return { ok: rows.every((r) => r.ok), block: at.number, at, rows };
}

/** The check, one line a contract, for the seed's output and its --plan. */
export function describePinCheck(pins: CountPins, check: PinCheck): string[] {
  return [
    `Count chain: ${pins.chain} (${pins.chainId}), read at its finalized block ${check.block}`,
    ...check.rows.map(
      (r) =>
        `  ${r.ok ? 'ok     ' : 'REFUSED'} ${r.name.padEnd(7)} ${r.address}  ${
          r.found === undefined
            ? 'no code here'
            : r.ok
              ? `code hash ${r.found}`
              : `code hash ${r.found}, pinned ${r.expected}`
        }`,
    ),
  ];
}

/** What a seed reads of Biomapper's current generation on a count chain: it, or why not. */
export type CountGeneration =
  | {
      readonly ok: true;
      readonly generation: bigint;
      readonly block: bigint;
      readonly scope: string;
      /** The BiomapperLog the SDK read it from (lower case). */
      readonly log: string;
    }
  | { readonly ok: false; readonly why: string };

/**
 * Biomapper's current generation on the count chain, through the SDK's own read there
 * (currentGeneration with a count reader), at that chain's finalized block `at` (FIX 6: the pins'
 * block, so the two agree), and the poll scope it gives. The SDK decides; this only words the answer.
 */
export async function readCountGeneration(
  efs: unknown,
  reader: { readonly chainId: number },
  at: FinalBlock,
): Promise<CountGeneration> {
  const bio = await import('@efs/sdk/integrations/biomapper');
  const basis = {
    chainId: reader.chainId,
    blockNumber: at.number,
    blockHash: at.hash,
    timestamp: at.timestamp,
    executionSet: '0x',
    endpoint: 'count-rpc',
  };
  const g = await bio.currentGeneration(efs as never, {
    count: reader as never,
    basis: basis as never,
  });
  if (g.status === 'PRESENT' && g.chainId === reader.chainId)
    return {
      ok: true,
      generation: g.generation,
      block: g.basis.blockNumber,
      scope: bio.scopeOfGeneration(g.generation),
      log: g.log.toLowerCase(),
    };
  return {
    ok: false,
    why:
      g.status === 'ABSENT_PROVEN'
        ? `its log ${g.log} has no generation yet, so nobody could vote`
        : g.status === 'UNKNOWN'
          ? `it couldn't be read (${g.reason.code}${g.reason.detail ? `: ${g.reason.detail}` : ''})`
          : `it was read on chain ${g.chainId}, not ${reader.chainId}`,
  };
}

// The checks a poll step counted on a read-only chain goes through, in order. The engine stops on
// the first refusal; the seed's --plan prints the same ones (one function for both, PM 2026-12-09).

/** A poll step as these checks need it. */
export interface CountedPollStep {
  readonly id: string;
  readonly do: string;
  readonly gate?: string;
  readonly countedOn?: number;
}

/**
 * Each poll step that names the chain it must be counted on, against the run's count chain: the
 * one --count-rpc names, or, without it, the files chain. Checked before any step is sent.
 */
export function countedOnRefusal(
  steps: readonly CountedPollStep[],
  filesChainId: number,
  countChainId: number | undefined,
): string | undefined {
  const runs = countChainId ?? filesChainId;
  for (const s of steps) {
    if (s.do !== 'poll' || s.countedOn === undefined || s.countedOn === runs) continue;
    return countChainId === undefined
      ? `poll step ${s.id} must be counted on chain ${s.countedOn}, but no --count-rpc was given, so it would be counted on the files chain (${filesChainId}). Pass --count-rpc with chain ${s.countedOn}'s RPC (read-only) on every run, the first included`
      : `poll step ${s.id} must be counted on chain ${s.countedOn}, but --count-rpc is chain ${countChainId}`;
  }
  return undefined;
}

/**
 * A count RPC that is the files chain itself: always refused. Leaving it out counts there, unless a
 * poll step names another count chain, which then needs that chain's RPC (PM 2026-12-10).
 */
export function filesChainCountRefusal(
  steps: readonly CountedPollStep[],
  filesChainId: number,
): string {
  const named = steps.find(
    (s) => s.do === 'poll' && s.countedOn !== undefined && s.countedOn !== filesChainId,
  );
  return named
    ? `--count-rpc is chain ${filesChainId}, the files chain itself, but poll step ${named.id} is counted on chain ${named.countedOn}: --count-rpc must be chain ${named.countedOn}'s RPC (read-only)`
    : `--count-rpc is chain ${filesChainId}, the files chain itself: leave it out to count there`;
}

/** The step itself, on a read-only count chain: a Biomapper gate, and the SDK's pins for that chain. */
export function countedPollRefusal(
  step: CountedPollStep,
  chainId: number,
  pins: CountPins | undefined,
): string | undefined {
  if (step.gate !== 'biomapper')
    return `step ${step.id}: chain ${chainId} is read-only here, so only a Biomapper poll is counted there (its contracts are already deployed; a ${String(step.gate).toUpperCase()} gate would need a send)`;
  if (!pins)
    return `step ${step.id}: the SDK pins no Biomapper counter and gate on chain ${chainId}`;
  if (pins.chainId !== chainId)
    return `step ${step.id}: the pins given are for chain ${pins.chainId}, not the count chain ${chainId}`;
  return undefined;
}

/** The three contracts hold their pinned code, or which do not. */
export function pinCheckRefusal(
  step: CountedPollStep,
  pins: CountPins,
  check: PinCheck,
): string | undefined {
  if (check.ok) return undefined;
  return `step ${step.id}: the contracts on ${pins.chain} are not the pinned ones (${check.rows
    .filter((r) => !r.ok)
    .map((r) => (r.found === undefined ? `no ${r.name} code` : `other ${r.name} code`))
    .join(', ')})`;
}

/** The generation was read, from the pinned gate's own log. */
export function generationRefusal(
  step: CountedPollStep,
  pins: CountPins,
  g: CountGeneration,
): string | undefined {
  if (!g.ok) return `step ${step.id}: Biomapper's generation on chain ${pins.chainId}: ${g.why}`;
  if (g.log !== pins.log.address)
    return `step ${step.id}: Biomapper's generation was read from the log ${g.log}, not the pinned gate's log ${pins.log.address}`;
  return undefined;
}
