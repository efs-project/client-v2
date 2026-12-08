import type { FetchLike } from '@efs/sdk';
import { describe, expect, it } from 'vitest';
import { createGatewayActivity } from './gateway-activity.ts';

const GATEWAYS = new Set(['https://ipfs.filebase.io', 'https://gateway.pinata.cloud']);
const init = { method: 'GET', headers: {} };
const answer = (status: number) =>
  ({ ok: status < 400, status, headers: { get: () => null } }) as unknown as Awaited<
    ReturnType<FetchLike>
  >;

describe('gateway activity: what the Preview says while a gateway read runs and after', () => {
  it('records a gateway request by origin only, then its status; other requests pass by', async () => {
    const activity = createGatewayActivity();
    const seen: string[] = [];
    const fetchImpl = activity.watch(async (url) => {
      seen.push(url);
      return answer(url.includes('pinata') ? 403 : 200);
    }, GATEWAYS);
    const mark = activity.mark();
    await fetchImpl('https://rpc.example.net/', init);
    expect(activity.requests.get()).toEqual([]);
    await fetchImpl('https://gateway.pinata.cloud/ipfs/bafy/index.html', init);
    await fetchImpl('https://ipfs.filebase.io/ipfs/bafy/index.html', init);
    expect(activity.requests.get()).toEqual([
      { seq: mark, origin: 'https://gateway.pinata.cloud', end: { status: 403 } },
      { seq: mark + 1, origin: 'https://ipfs.filebase.io', end: { status: 200 } },
    ]);
    // Every request still reaches the real fetch, untouched.
    expect(seen).toHaveLength(3);
    expect(JSON.stringify(activity.requests.get())).not.toContain('bafy');
  });

  it('a request still waiting has no end; one that throws is "network", or "stopped" if aborted', async () => {
    const activity = createGatewayActivity();
    const never: FetchLike = () => new Promise(() => {});
    void activity.watch(never, GATEWAYS)('https://ipfs.filebase.io/ipfs/x', init);
    expect(activity.requests.get()).toEqual([{ seq: 0, origin: 'https://ipfs.filebase.io' }]);

    const refused = activity.watch(
      () => Promise.reject(new TypeError('Failed to fetch')),
      GATEWAYS,
    );
    await expect(refused('https://gateway.pinata.cloud/ipfs/x', init)).rejects.toThrow();
    const stop = new AbortController();
    stop.abort();
    await expect(
      refused('https://gateway.pinata.cloud/ipfs/y', { ...init, signal: stop.signal }),
    ).rejects.toThrow();
    expect(activity.requests.get().map((r) => r.end)).toEqual([
      undefined,
      { failed: 'network' },
      { failed: 'stopped' },
    ]);
  });
});
