// "Upload to Swarm" in the "store it elsewhere and link it" step (docs/design/swarm.md): the bytes
// go to a Bee the person names, are read back through their Swarm gateways and checked against
// the fingerprint made here, and only then is the EFS record offered. Pure, so each rule is tested.
//
// - No endpoint is filled in for the person. The Swarm Foundation's free gateway is a choice they
//   press, labelled as a trial: it decides how long the file stays (planning's 2026-12-01 note).
// - Retention is said only as the person's own Bee estimates it from their postage batch, and
//   otherwise as unknown.
// - An upload acknowledgement isn't storage: what was read back, and through which server, is.

import type { RetrievalCheck } from '@efs/sdk/files';
import type { SwarmStampResult } from '@efs/sdk/swarm';
import { isLoopbackHost } from '../../platform/settings/model.ts';

export { FOUNDATION_UPLOAD } from '../../platform/settings/carriers.ts';

/** A postage batch id as typed: none, one (64 hex), or not one. */
export function checkBatch(text: string): 'empty' | 'ok' | 'bad' {
  if (text === '') return 'empty';
  return /^(0x)?[0-9a-fA-F]{64}$/.test(text) ? 'ok' : 'bad';
}

/** The batch id as the SDK takes it (64 hex, no 0x). */
export const batchId = (text: string): string => text.replace(/^0x/i, '').toLowerCase();

/** How long an uploaded file is kept, as far as anyone here can say. */
export type Retention =
  /** The person's own Bee estimates this many whole days at today's price (a hint, not a promise). */
  | { readonly kind: 'estimate'; readonly days: number }
  /** Their Bee knows the batch but won't stamp with it now (used up, or not yet usable). */
  | { readonly kind: 'unusable' }
  /** Nobody here can say: no batch given, the Foundation's trial gateway, or the Bee didn't know. */
  | { readonly kind: 'unknown' };

/** Retention from the endpoint's answer about the batch (swarmStamp), if one was asked. */
export function retentionOf(stamp: SwarmStampResult | undefined): Retention {
  if (stamp?.status !== 'KNOWN') return { kind: 'unknown' };
  if (!stamp.usable) return { kind: 'unusable' };
  return { kind: 'estimate', days: Math.max(0, Math.floor(stamp.ttlSeconds / 86_400)) };
}

/**
 * Whether an endpoint is on this computer (a Bee node the person runs here): only such a node's
 * retention estimate is shown, since any other server could claim any lifetime.
 */
export function isLocalEndpoint(url: string): boolean {
  try {
    return isLoopbackHost(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** An http(s) URL's origin, or undefined. */
export function originOf(url: string): string | undefined {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.origin : undefined;
  } catch {
    return undefined;
  }
}

/** The origin that served the verified bytes, from a check's attempts (the last VERIFIED one). */
export function verifiedVia(check: RetrievalCheck): string | undefined {
  if (check.status !== 'VERIFIED') return undefined;
  const hit = [...check.attempts].reverse().find((a) => a.outcome === 'VERIFIED');
  return hit ? originOf(hit.location) : undefined;
}

/**
 * Whether the bytes were read back only from the server that took the upload: then the review says
 * "checked only through the same server" (a server can answer for what it was just given).
 */
export function sameServer(via: string | undefined, endpoint: string): boolean {
  const up = originOf(endpoint);
  if (via === undefined || up === undefined) return false;
  // Every name for this computer is the same machine (localhost, 127.0.0.1, *.localhost).
  return via === up || (isLocalEndpoint(via) && isLocalEndpoint(up));
}
