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
  /** The block every code was read at. */
  readonly block: bigint;
  readonly rows: readonly PinCheckRow[];
}

/** Reads the three contracts' code at one block of the count chain and compares each with its pin. */
export async function checkCountPins(rpc: Rpc, pins: CountPins): Promise<PinCheck> {
  const { keccak256 } = await import('viem');
  const block = BigInt((await rpc('eth_blockNumber')) as string);
  const at = `0x${block.toString(16)}`;
  const rows: PinCheckRow[] = [];
  for (const name of ['counter', 'gate', 'log'] as const) {
    const pin = pins[name];
    const code = (await rpc('eth_getCode', [pin.address, at])) as string;
    const found = !code || code === '0x' ? undefined : keccak256(code as `0x${string}`);
    rows.push({
      name,
      address: pin.address,
      expected: pin.codehash,
      found,
      ok: found?.toLowerCase() === pin.codehash,
    });
  }
  return { ok: rows.every((r) => r.ok), block, rows };
}

/** The check, one line a contract, for the seed's output and its --plan. */
export function describePinCheck(pins: CountPins, check: PinCheck): string[] {
  return [
    `Count chain: ${pins.chain} (${pins.chainId}), read at block ${check.block}`,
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
    }
  | { readonly ok: false; readonly why: string };

/**
 * Biomapper's current generation on the count chain, through the SDK's own read there
 * (currentGeneration with a count reader, at one block of that chain), and the poll scope it gives.
 * The SDK decides; this only words the answer.
 */
export async function readCountGeneration(
  efs: unknown,
  reader: { readonly chainId: number },
): Promise<CountGeneration> {
  const bio = await import('@efs/sdk/integrations/biomapper');
  const g = await bio.currentGeneration(efs as never, { count: reader as never });
  if (g.status === 'PRESENT' && g.chainId === reader.chainId)
    return {
      ok: true,
      generation: g.generation,
      block: g.basis.blockNumber,
      scope: bio.scopeOfGeneration(g.generation),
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
