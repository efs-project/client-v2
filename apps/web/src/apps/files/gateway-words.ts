// What the Preview says about the gateways a read went through: which one it is fetching from
// now, and, when no gateway gave the file, what each one did, in plain words (PM, 2026-12-08:
// "Pinata doesn't serve web pages on its free gateway", never "403"). From two structured
// sources only: the requests the reader saw go out and their HTTP status (shell/gateway-
// activity.ts), and the SDK's own outcome per location (`attempts`, by origin). The SDK's
// free-text `detail` is never read.

import type { LocationAttempt } from '@efs/sdk/files';
import { DEFAULT_GATEWAYS } from '../../platform/settings/carriers.ts';
import type { Endpoint } from '../../platform/settings/model.ts';
import type { GatewayRequest } from '../../shell/gateway-activity.ts';

/** Why a gateway didn't give the file, as the Preview words it (files.gateway.why.*). */
export type GatewayWhy =
  /** No answer before the time limit (the SDK moved on; the request may still finish). */
  | 'timeout'
  /** 429 or 503: too many requests, or overloaded. */
  | 'busy'
  /** 404 or 410. */
  | 'missing'
  /** 401 or 403. */
  | 'refused'
  /** 403 from a gateway known to refuse every HTML file (Pinata's free gateway), for a web page. */
  | 'refusesHtml'
  /** Any other error status. */
  | 'error'
  /** fetch() failed: no connection, DNS, TLS, or a redirect the browser refused. */
  | 'unreachable'
  /** Answered, but the bytes don't match the fingerprint: not used. */
  | 'mismatch'
  /** Its copy is larger than this app reads. */
  | 'tooLarge'
  /** Answered 2xx, then stopped before the whole file arrived. */
  | 'cutOff';

export interface GatewayTry {
  readonly origin: string;
  readonly why: GatewayWhy;
}

const originOf = (url: string): string | undefined => {
  try {
    return new URL(url).origin;
  } catch {
    return undefined;
  }
};

const REFUSES_HTML = new Set(
  Object.values(DEFAULT_GATEWAYS)
    .flat()
    .filter((g) => g.refusesHtml)
    .map((g) => new URL(g.url).origin),
);

/** Whether a media type is a web page (what Pinata's free gateway refuses). */
export const isHtml = (mediaType: string | undefined): boolean =>
  /^\s*(text\/html|application\/xhtml\+xml)\s*(;|$)/i.test(mediaType ?? '');

/** The request a read is waiting on now (its latest with no answer yet), if any. */
export function waitingOn(requests: readonly GatewayRequest[]): GatewayRequest | undefined {
  for (let i = requests.length - 1; i >= 0; i--)
    if (requests[i]?.end === undefined) return requests[i];
  return undefined;
}

/**
 * Each gateway this read tried and didn't get the file from, in the order first tried, once
 * each (by its last request). `requests` are the read's own (at or after its mark); `attempts`
 * the SDK's result. A gateway that delivered verified bytes isn't listed.
 */
export function gatewayTries(
  requests: readonly GatewayRequest[],
  attempts: readonly LocationAttempt[],
  mediaType: string | undefined,
): readonly GatewayTry[] {
  const outcome = new Map<string, LocationAttempt['outcome']>();
  for (const a of attempts) {
    const origin = originOf(a.location);
    if (origin) outcome.set(origin, a.outcome);
  }
  const last = new Map<string, GatewayRequest>();
  for (const r of requests) last.set(r.origin, r);
  const tries: GatewayTry[] = [];
  for (const [origin, r] of last) {
    const sdk = outcome.get(origin);
    if (sdk === 'VERIFIED') continue;
    const why = whyOf(r, sdk, REFUSES_HTML.has(origin) && isHtml(mediaType));
    if (why) tries.push({ origin, why });
  }
  return tries;
}

function whyOf(
  r: GatewayRequest,
  sdk: LocationAttempt['outcome'] | undefined,
  refusesThisHtml: boolean,
): GatewayWhy | undefined {
  if (sdk === 'MISMATCH') return 'mismatch';
  if (sdk === 'TOO_LARGE') return 'tooLarge';
  const end = r.end;
  if (end === undefined) return 'timeout';
  if ('failed' in end) return end.failed === 'network' ? 'unreachable' : undefined;
  const { status } = end;
  if (status === 404 || status === 410) return 'missing';
  if (status === 429 || status === 503) return 'busy';
  if (status === 401 || status === 403) return refusesThisHtml ? 'refusesHtml' : 'refused';
  if (status >= 400) return 'error';
  // 2xx (or a redirect the browser followed) that the SDK didn't accept: it stopped part-way.
  return 'cutOff';
}

/** A gateway's name for the Preview: its label in the person's list, else its host. */
export function gatewayName(origin: string, lists: readonly (readonly Endpoint[])[]): string {
  for (const list of lists) {
    const named = list.find((e) => e.label && originOf(e.url) === origin);
    if (named?.label) return named.label;
  }
  return new URL(origin).host;
}
