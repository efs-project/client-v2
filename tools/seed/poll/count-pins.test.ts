import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { keccak256 } from 'viem';
import { describe, expect, it } from 'vitest';
import { SEED_OPTIONS } from '../seed.ts';
import {
  type CountPins,
  checkCountPins,
  countedOnRefusal,
  countedPollRefusal,
  countPins,
  describePinCheck,
  filesChainCountRefusal,
  generationRefusal,
  pinCheckRefusal,
} from './count-pins.ts';

const HASH = `0x${'ab'.repeat(32)}`;

describe("a count chain's pins (PM 2026-12-09)", () => {
  it("are the SDK's for Humanode mainnet: GatedPoll, the BiomapperGate, and the log it asks", async () => {
    const pins = (await countPins(5234)) as CountPins;
    expect(pins.counter.address).toBe('0xa2e2791f822607072ee58ca8f4b1acb88dac9de8');
    expect(pins.gate.address).toBe('0xb16a3a4a25b9e120239648f54633b7dbdb452154');
    expect(pins.log).toEqual({
      address: '0x877bb6c2d22918563c4688e68b62c2f678cc0bfd',
      codehash: '0x705b7ef234767bd6917de9215955288b677c1ea7110e81e3d422d2b8f29589ad',
    });
  });

  it('are none where the SDK vouches for no Biomapper poll (Testnet 5 is TEST; a dev chain)', async () => {
    expect(await countPins(14853)).toBeUndefined();
    expect(await countPins(31337)).toBeUndefined();
  });

  it("the real BiomapperLog fixture (sdk-v2 06aaa7d) hashes to the SDK's pin", async () => {
    const text = readFileSync(
      resolve(import.meta.dirname, '../../../tests/e2e/fixtures/biomapperlog-5234.runtime.hex'),
      'utf8',
    ).trim();
    expect(keccak256(text as `0x${string}`)).toBe((await countPins(5234))?.log.codehash);
    expect((text.length - 2) / 2).toBe(2206);
  });

  it('can never be passed on the command line: no option names a pin, a counter, a gate or a log', () => {
    const names = Object.keys(SEED_OPTIONS);
    expect(names).toContain('count-rpc');
    // An IPFS gateway (--ipfs-gateway, where external steps are read back) is not a poll's gate.
    expect(names.filter((n) => /pin|counter|gate(?!way)|log|codehash/i.test(n))).toEqual([]);
  });

  it('reads all three at one block, and says which is missing or other', async () => {
    const pins = (await countPins(5234)) as CountPins;
    const code: Record<string, string> = {
      [pins.counter.address]: '0x',
      [pins.gate.address]: '0x6000',
    };
    const calls: unknown[][] = [];
    const rpc = async (method: string, params: readonly unknown[] = []) => {
      calls.push([method, ...params]);
      if (method === 'eth_getBlockByNumber')
        return params[0] === 'finalized' ? { number: '0x10', hash: HASH, timestamp: '0x1' } : null;
      return code[params[0] as string] ?? '0x';
    };
    const check = await checkCountPins(rpc, pins);
    expect(check.ok).toBe(false);
    // The finalized block, then each code by that block's hash (FIX 6).
    expect(calls[0]).toEqual(['eth_getBlockByNumber', 'finalized', false]);
    expect(
      calls
        .slice(1)
        .every(
          (c) =>
            JSON.stringify(c[2]) === JSON.stringify({ blockHash: HASH, requireCanonical: true }),
        ),
    ).toBe(true);
    expect(check.rows.map((r) => [r.name, r.found === undefined, r.ok])).toEqual([
      ['counter', true, false],
      ['gate', false, false],
      ['log', true, false],
    ]);
    const text = describePinCheck(pins, check).join('\n');
    expect(text).toContain('read at its finalized block 16');
    expect(text).toMatch(/REFUSED counter 0xa2e2.*no code here/);
    expect(text).toMatch(/REFUSED gate\s+0xb16a.*pinned 0x33e4/);
  });

  describe('a poll step that names its count chain (countedOn)', () => {
    const steps = [
      { id: 'place', do: 'folder' },
      { id: 'view-poll', do: 'poll', gate: 'biomapper', countedOn: 5234 },
    ];
    it('is refused with no count RPC: it would be counted on the files chain, and the flag is named', () => {
      expect(countedOnRefusal(steps, 14853, undefined)).toBe(
        "poll step view-poll must be counted on chain 5234, but no --count-rpc was given, so it would be counted on the files chain (14853). Pass --count-rpc with chain 5234's RPC (read-only) on every run, the first included",
      );
    });
    it('is refused with a count RPC that answers another chain id', () => {
      expect(countedOnRefusal(steps, 14853, 1)).toBe(
        'poll step view-poll must be counted on chain 5234, but --count-rpc is chain 1',
      );
    });
    it("names the count chain's RPC when --count-rpc is the files chain (leaving it out is refused too)", () => {
      expect(filesChainCountRefusal(steps, 14853)).toBe(
        "--count-rpc is chain 14853, the files chain itself, but poll step view-poll is counted on chain 5234: --count-rpc must be chain 5234's RPC (read-only)",
      );
      expect(filesChainCountRefusal([{ id: 'p', do: 'poll', gate: 'test' }], 14853)).toBe(
        '--count-rpc is chain 14853, the files chain itself: leave it out to count there',
      );
    });
    it('passes on exactly that chain, and names nothing for steps without countedOn', () => {
      expect(countedOnRefusal(steps, 14853, 5234)).toBeUndefined();
      expect(
        countedOnRefusal([{ id: 'p', do: 'poll', gate: 'test' }], 14853, undefined),
      ).toBeUndefined();
      // countedOn the files chain itself: no count RPC is right, one is wrong.
      const own = [{ id: 'p', do: 'poll', gate: 'test', countedOn: 31337 }];
      expect(countedOnRefusal(own, 31337, undefined)).toBeUndefined();
      expect(countedOnRefusal(own, 31337, 5234)).toMatch(/--count-rpc is chain 5234/);
    });
  });

  describe('the checks the engine and --plan share, in order', () => {
    const poll = { id: 'view-poll', do: 'poll', gate: 'biomapper' };
    it('refuse a TEST gate, no pins, and pins for another chain', async () => {
      const pins = (await countPins(5234)) as CountPins;
      expect(countedPollRefusal({ ...poll, gate: 'test' }, 5234, pins)).toMatch(
        /only a Biomapper poll is counted there .*a TEST gate would need a send/,
      );
      expect(countedPollRefusal(poll, 14853, undefined)).toMatch(/pins no Biomapper counter/);
      expect(countedPollRefusal(poll, 14853, pins)).toBe(
        'step view-poll: the pins given are for chain 5234, not the count chain 14853',
      );
      expect(countedPollRefusal(poll, 5234, pins)).toBeUndefined();
    });
    it('refuse other code, and a generation read from a log other than the pinned one', async () => {
      const pins = (await countPins(5234)) as CountPins;
      const rows = (['counter', 'gate', 'log'] as const).map((name) => ({
        name,
        address: pins[name].address,
        expected: pins[name].codehash,
        found: name === 'counter' ? undefined : pins[name].codehash,
        ok: name !== 'counter',
      }));
      const at = { number: 1n, hash: HASH, timestamp: 1n };
      expect(pinCheckRefusal(poll, pins, { ok: false, block: 1n, at, rows })).toMatch(
        /are not the pinned ones \(no counter code\)/,
      );
      const read = { ok: true as const, generation: 7n, block: 9n, scope: '0x07' };
      expect(generationRefusal(poll, pins, { ...read, log: pins.log.address })).toBeUndefined();
      expect(generationRefusal(poll, pins, { ...read, log: `0x${'1'.repeat(40)}` })).toBe(
        `step view-poll: Biomapper's generation was read from the log 0x${'1'.repeat(40)}, not the pinned gate's log ${pins.log.address}`,
      );
      expect(
        generationRefusal(poll, pins, { ok: false, why: 'its log has no generation yet' }),
      ).toMatch(/on chain 5234: its log has no generation yet/);
    });
  });
});
