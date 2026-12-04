// "Store it elsewhere and link it": a file whose bytes live where the person put them (a carrier:
// IPFS, Arweave or Swarm, carriers.ts; a web3:// address on this network's chain; or a web
// address), saved on the chain as its fingerprint and that address alone (planCreateFile's
// external content). Pure, so each rule is tested.
//
// - The fingerprint (SHA-256) and length are made on this device from the file picked. The review
//   then reads the address once, through the person's gateways, to check it serves those bytes
//   (the SDK's verify step, PM D1); readers check the stored copy against the fingerprint too.
// - The address is checked as typed: this feature's schemes (each carrier's, web3 and https) and plain
//   characters here, then the SDK's checkLocator for whether it could ever be read and published
//   (a well-formed id, no path escape, no credentials, no encrypted Swarm reference, no name that
//   can be repointed). The planner refuses such a one again (MISUSE) before signing.

import type { LocatorRule } from '@efs/sdk';
import { CARRIER_SCHEME, CARRIERS } from '../../platform/settings/carriers.ts';

/** The largest file fingerprinted here: it is read whole into memory to hash. */
export const LINK_MAX_BYTES = 1024 * 1024 * 1024;

/**
 * Where a linked file may say its bytes are: read through readers' gateways (a carrier's), read
 * from the chain through their RPC endpoints (web3://, PM D13: this network's chain only; another
 * is refused at the read-back, with the SDK's reason), or a web address.
 */
const SCHEMES: readonly string[] = [
  ...CARRIERS.map((c) => `${CARRIER_SCHEME[c]}://`),
  'web3://',
  'https://',
];

/**
 * What's wrong with an address as typed, if anything (`empty` before anything is typed; `pending`
 * while the SDK's check is still loading). From the SDK's own rules: `encrypted`, an encrypted
 * Swarm reference (it carries its decryption key: never in a public, permanent record); `mutable`,
 * a name that can be pointed at other content (ENS, IPNS); `unpublishable`, a fragment, a web3://
 * with no chain id, or too long; `shape`, anything else malformed; `private`, a web address on a
 * private or local network (the SDK's isPrivateHost), which nothing would read: refused here, before
 * Review, rather than by the planner.
 */
export type LocatorCheck =
  | 'ok'
  | 'empty'
  | 'pending'
  | 'scheme'
  | 'chars'
  | 'shape'
  | 'encrypted'
  | 'mutable'
  | 'unpublishable'
  | 'private';

/** The SDK's address rules, as far as the dialog needs them (loaded with the SDK). */
export interface SdkLocatorRules {
  /** checkLocator's verdict (its rule, for the words). */
  readonly checkLocator: (locator: string) => {
    readonly ok: boolean;
    readonly rule?: LocatorRule;
  };
  /** Whether a hostname, as `new URL(x).hostname` gives it, is private or local. */
  readonly isPrivateHost: (hostname: string) => boolean;
}

/** The SDK's rule as this dialog words it: a rule the SDK adds fails to compile until worded. */
const SDK_RULE: Readonly<Record<LocatorRule, LocatorCheck>> = {
  'encrypted-reference': 'encrypted',
  'mutable-name': 'mutable',
  'not-publishable': 'unpublishable',
  'bad-id': 'shape',
  'bad-path': 'shape',
};

export function checkLocator(text: string, sdk: SdkLocatorRules | undefined): LocatorCheck {
  if (text === '') return 'empty';
  // Printable ASCII, no spaces: what a files-external/1 locator holds.
  if (!/^[\x21-\x7e]+$/.test(text)) return 'chars';
  const lower = text.toLowerCase();
  const scheme = SCHEMES.find((s) => lower.startsWith(s));
  if (!scheme || text.length === scheme.length) return 'scheme';
  // Whether it could ever be read is the SDK's to say (protocol semantics stay there).
  if (!sdk) return 'pending';
  const check = sdk.checkLocator(text);
  if (!check.ok) return check.rule ? SDK_RULE[check.rule] : 'shape';
  // The host as fetch would use it (the parser's canonical form: `127.1` is loopback only once parsed).
  if (scheme === 'https://' && sdk.isPrivateHost(new URL(text).hostname)) return 'private';
  return 'ok';
}

/** A web address: readers fetch it only once they allow that site (not by default). */
export const isHttps = (locator: string): boolean => locator.toLowerCase().startsWith('https://');

/** A web3:// address: read from the chain through the reader's own RPC endpoints, like any read. */
export const isWeb3 = (locator: string): boolean => locator.toLowerCase().startsWith('web3://');

/** 0x-prefixed lowercase hex of `bytes`. */
export function hex(bytes: Uint8Array): `0x${string}` {
  let out = '0x';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out as `0x${string}`;
}

/** The file's length and SHA-256, made on this device (WebCrypto). */
export async function fingerprint(
  bytes: Uint8Array,
): Promise<{ readonly length: bigint; readonly sha256: `0x${string}` }> {
  const digest = await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>);
  return { length: BigInt(bytes.byteLength), sha256: hex(new Uint8Array(digest)) };
}
