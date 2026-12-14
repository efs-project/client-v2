import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { SeedStop } from '../seed/engine.ts';
import { errorText, seedKeepingUp } from './keep-up.ts';

describe('a seed that fails never takes the local demo down', () => {
  it("hands back the seed's answer when it works, saying nothing", async () => {
    const say = vi.fn();
    expect(await seedKeepingUp('The games', async () => 7, say)).toBe(7);
    expect(say).not.toHaveBeenCalled();
  });

  it('says what was left out and why, and goes on (undefined, never a throw)', async () => {
    const said: string[] = [];
    const out = await seedKeepingUp(
      'The starter games',
      async () => {
        throw new SeedStop(
          'the IPFS gateways (https://a.example) do not serve exactly these bytes',
        );
      },
      (l) => said.push(l),
    );
    expect(out).toBeUndefined();
    expect(said).toEqual([
      'The starter games was left out: the IPFS gateways (https://a.example) do not serve exactly these bytes',
    ]);
  });

  it('a thrown non-Error is said as it is', () => {
    expect(errorText('plain')).toBe('plain');
  });

  it('the launcher leaves a failed seed out instead of stopping the chain and the app', () => {
    // dev.ts starts real processes, so its catch blocks are read: none of them calls shutdown.
    const src = readFileSync(new URL('./dev.ts', import.meta.url), 'utf8');
    for (const what of ['The Humanode library', 'The arcade rehearsal', 'The demo', 'The games'])
      expect(src).toContain(`leaveOut('${what}', error);`);
    const catches = [...src.matchAll(/catch \(error\) \{([^}]*)\}/g)].map((m) => m[1] ?? '');
    expect(catches.filter((c) => c.includes('leaveOut('))).toHaveLength(4);
    for (const c of catches) expect(c).not.toContain('shutdown()');
  });
});
