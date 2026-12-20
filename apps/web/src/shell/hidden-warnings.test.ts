// Settings → Data → "Hidden warnings" (client issue 188): what it says before any read, what one
// read is for, and the read itself (the connected account only, never a guess).
import type { DiscardAdvisory } from '@efs/sdk/actions';
import { describe, expect, it } from 'vitest';
import { hiddenBefore, hiddenKey, readHidden } from './hidden-warnings.ts';

const ME = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const advisory = (risk: DiscardAdvisory['risk']): DiscardAdvisory => ({
  kind: 'efs.discardAdvisory',
  lock: 'efs:31337:0x01:0x02:0x03',
  risk,
  active: [],
  id: `0x${'0'.repeat(64)}`,
  attempts: [],
});

describe('hidden warnings in Settings', () => {
  it('says why there is nothing to list before any read: no wallet, another network, no session; off on a shared gateway', () => {
    expect(hiddenBefore({ status: 'NO_WALLET' })).toEqual({ kind: 'no-wallet' });
    expect(hiddenBefore({ status: 'WRONG_CHAIN', wanted: 1, actual: 2 })).toEqual({
      kind: 'wrong-chain',
    });
    expect(hiddenBefore({ status: 'NO_SESSION' })).toEqual({ kind: 'unavailable' });
    expect(hiddenBefore({ status: 'SHARED_GATEWAY' })).toEqual({ kind: 'off' });
    expect(hiddenBefore({ status: 'READY', account: ME })).toBeUndefined();
  });

  it('one read per connected account and network: the same account in another case is no change', () => {
    const ready = { status: 'READY', account: ME } as const;
    expect(hiddenKey(ready, 'local')).toBe(
      hiddenKey({ ...ready, account: ME.toLowerCase() }, 'local'),
    );
    expect(hiddenKey(ready, 'local')).not.toBe(hiddenKey(ready, 'sepolia'));
    expect(hiddenKey({ status: 'NO_WALLET' }, 'local')).toBeUndefined();
  });

  it("reads the writer's advisory for its account; no writer or an unreadable journal is unavailable", async () => {
    const a = advisory('NONE');
    expect(await readHidden({ discardAdvisory: async () => a }, ME)).toEqual({
      kind: 'ready',
      account: ME,
      advisory: a,
    });
    expect(await readHidden(undefined, ME)).toEqual({ kind: 'unavailable' });
    expect(await readHidden({ discardAdvisory: async () => advisory('UNREAD') }, ME)).toEqual({
      kind: 'unavailable',
    });
    expect(
      await readHidden(
        {
          discardAdvisory: async () => {
            throw new Error('x');
          },
        },
        ME,
      ),
    ).toEqual({ kind: 'unavailable' });
  });
});
