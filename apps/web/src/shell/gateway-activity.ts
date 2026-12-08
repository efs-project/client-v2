// Which gateway requests the reader has made and how each ended, for the Preview's live line
// ("Fetching from Filebase…", "Trying Pinata…") and its plain-words failure ("Pinata doesn't
// serve web pages on its free gateway"). It stands in for an SDK progress event (each gateway
// attempt as it starts and ends; docs/design/reads.md, follow-ups) and goes once the SDK has one.
// It sees only what any fetch wrapper sees: a request's origin, that it started, and its HTTP
// status or that it failed. Never a path (a file's id stays out of memory here) and never the
// SDK's own detail text.

import type { FetchLike } from '@efs/sdk';
import { type ReadonlySignal, state } from '../state/signals.ts';

/** How a gateway request ended. `undefined` while it is still waiting for an answer. */
export type GatewayEnd =
  | { readonly status: number }
  /** fetch() threw: no connection, a refused redirect, or the read was stopped. */
  | { readonly failed: 'network' | 'stopped' };

export interface GatewayRequest {
  /** Increasing: a read's own requests are the ones at or after its `mark()`. */
  readonly seq: number;
  readonly origin: string;
  readonly end?: GatewayEnd;
}

export interface GatewayActivity {
  readonly requests: ReadonlySignal<readonly GatewayRequest[]>;
  /** The `seq` the next request will get: a read takes this as it starts. */
  mark(): number;
  /** `fetchImpl`, recording every request to one of `origins` (the gateways in effect). */
  watch(fetchImpl: FetchLike, origins: ReadonlySet<string>): FetchLike;
}

const originOf = (url: string): string | undefined => {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

/** Enough for the reads one Preview and one Overview have in flight. */
const KEEP = 64;

export function createGatewayActivity(): GatewayActivity {
  const requests = state<readonly GatewayRequest[]>([]);
  let next = 0;
  const settle = (seq: number, end: GatewayEnd) =>
    requests.set(requests.get().map((r) => (r.seq === seq ? { ...r, end } : r)));
  return {
    requests,
    mark: () => next,
    watch: (fetchImpl, origins) => async (input, init) => {
      const origin = originOf(input);
      if (origin === undefined || !origins.has(origin)) return fetchImpl(input, init);
      const seq = next++;
      requests.set([...requests.get(), { seq, origin }].slice(-KEEP));
      try {
        const response = await fetchImpl(input, init);
        settle(seq, { status: response.status });
        return response;
      } catch (error) {
        const stopped = (init.signal as AbortSignal | undefined)?.aborted === true;
        settle(seq, { failed: stopped ? 'stopped' : 'network' });
        throw error;
      }
    },
  };
}
