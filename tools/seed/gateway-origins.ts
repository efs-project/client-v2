// The one IPFS gateway origin check, shared by the seed (engine.ts) and the local dev launcher
// (tools/dev/ipfs-gateways.ts). Pure: no I/O, no throw. It only narrows and normalizes what it is
// given (each gateway to its URL's origin, duplicates dropped, order kept): it never adds or
// substitutes a destination.
//
// Two rules, chosen by the caller:
// - https only (loopbackHttp: false), the seed's: https://host, no path, credentials, query or
//   fragment (PM 2026-12-20). seed.ts --ipfs-gateway and every run not on a local chain use it.
// - http on this computer too (loopbackHttp: true), for the local dev instance only: the client's
//   own Settings rule, settings/model.ts checkEndpoint(raw, 'gateway') (https anywhere, http on
//   localhost, 127.0.0.1 or *.localhost, never [::1], no user name or password), then an origin
//   only. The launcher uses it, and the engine only with RunOptions.allowDevLoopbackHttp on a
//   local chain.
import { checkEndpoint, type EndpointCheck } from '../../apps/web/src/platform/settings/model.ts';

/** The origins taken, or why the first gateway that isn't one was refused (no trailing advice). */
export type GatewayOriginsResult =
  | { readonly status: 'OK'; readonly origins: readonly string[] }
  | { readonly status: 'REFUSED'; readonly problem: string };

/** What a dev IPFS gateway may be, in the refusals of the loopback rule. */
export const DEV_GATEWAY_WANTED = 'an https origin, or http on this computer (loopback)';
const LOOPBACK = 'localhost, 127.0.0.1 or a name ending in .localhost';

type Rule = Extract<EndpointCheck, { status: 'INVALID' }>['rule'];

/** Why the client refused `g`, in the launcher's words. Never repeats a user name or password. */
function loopbackRefusal(g: string, rule: Rule): string {
  const u = URL.canParse(g.trim()) ? new URL(g.trim()) : undefined;
  const shown = u ? `${u.protocol}//${u.host}` : g;
  switch (rule) {
    case 'length':
      return `the IPFS gateway is empty or too long: give ${DEV_GATEWAY_WANTED}.`;
    case 'url':
      return `the IPFS gateway "${g}" is not a URL: give ${DEV_GATEWAY_WANTED}.`;
    case 'credentials':
      return `the IPFS gateway "${shown}" carries a user name or password: give ${DEV_GATEWAY_WANTED}, with none.`;
    case 'scheme':
      return `the IPFS gateway "${shown}" must be ${DEV_GATEWAY_WANTED}.`;
    case 'insecure-remote':
      return u?.hostname.startsWith('[')
        ? `the IPFS gateway "${shown}" is an IPv6 address, which the page's CSP can't name: use http://127.0.0.1${u.port ? `:${u.port}` : ''} for this computer.`
        : `the IPFS gateway "${shown}" is http on another computer: http is taken only on this computer (${LOOPBACK}); elsewhere, give an https origin.`;
  }
}

/** One gateway as an origin by the seed's https-only rule, or why not. */
function httpsOrigin(g: string): { origin: string } | { problem: string } {
  let u: URL;
  try {
    u = new URL(g);
  } catch {
    return { problem: `the IPFS gateway "${g}" is not a URL.` };
  }
  if (
    u.protocol !== 'https:' ||
    u.username ||
    u.password ||
    (u.pathname !== '/' && u.pathname !== '') ||
    u.search ||
    u.hash ||
    /[?#]/.test(g)
  )
    return {
      problem: `the IPFS gateway "${u.origin}" must be an https origin only (https://host, no path: the SDK adds /ipfs/<cid>).`,
    };
  return { origin: u.origin };
}

/** One gateway as an origin by the client's rule (http on loopback too), or why not. */
function loopbackOrigin(g: string): { origin: string } | { problem: string } {
  const check = checkEndpoint(g, 'gateway');
  if (check.status === 'INVALID') return { problem: loopbackRefusal(g, check.rule) };
  const u = new URL(check.url);
  if ((u.pathname !== '/' && u.pathname !== '') || u.search || u.hash || /[?#]/.test(g))
    return {
      problem: `the IPFS gateway "${u.origin}" must be an origin only (no path: the SDK adds /ipfs/<cid>).`,
    };
  return { origin: u.origin };
}

/**
 * Each given IPFS gateway as an origin, in order and without duplicates, or the first refusal.
 * `loopbackHttp` picks the rule (above); nothing else is read.
 */
export function checkGatewayOrigins(
  given: readonly string[],
  opts: { readonly loopbackHttp: boolean },
): GatewayOriginsResult {
  const one = opts.loopbackHttp ? loopbackOrigin : httpsOrigin;
  const origins: string[] = [];
  for (const g of given) {
    const r = one(g);
    if ('problem' in r) return { status: 'REFUSED', problem: r.problem };
    if (!origins.includes(r.origin)) origins.push(r.origin);
  }
  return { status: 'OK', origins };
}
