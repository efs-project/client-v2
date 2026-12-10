import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { keccak256 } from 'viem';
import { describe, expect, it } from 'vitest';
import { SEED_OPTIONS } from '../seed.ts';
import { type CountPins, checkCountPins, countPins, describePinCheck } from './count-pins.ts';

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
    expect(names.filter((n) => /pin|counter|gate|log|codehash/i.test(n))).toEqual([]);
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
      if (method === 'eth_blockNumber') return '0x10';
      return code[params[0] as string] ?? '0x';
    };
    const check = await checkCountPins(rpc, pins);
    expect(check.ok).toBe(false);
    expect(calls.slice(1).every((c) => c[2] === '0x10')).toBe(true);
    expect(check.rows.map((r) => [r.name, r.found === undefined, r.ok])).toEqual([
      ['counter', true, false],
      ['gate', false, false],
      ['log', true, false],
    ]);
    const text = describePinCheck(pins, check).join('\n');
    expect(text).toContain('read at block 16');
    expect(text).toMatch(/REFUSED counter 0xa2e2.*no code here/);
    expect(text).toMatch(/REFUSED gate\s+0xb16a.*pinned 0x33e4/);
  });
});
