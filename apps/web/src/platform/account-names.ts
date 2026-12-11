// How the app names an account, everywhere one shows (file rows, versions, polls, tag pages, the
// Connect list): ONE lookup, four tiers in this order (James, 2026-12-11: "It still works with our
// hierarchy of ENS > EFS > Hardcoded list > raw address"):
//
//   1. ENS      its ENS name. Not wired yet: ensName answers nothing.
//   2. EFS      its EFS name. Not wired yet: efsName answers nothing.
//   3. list     the built-in list: v1's twenty persona names, keyed by address ("Names for the
//               cypherpunk accounts can be built into the client"), where BUILT_IN_NAMES_SCOPE
//               says. A local test chain's own config may relabel its dev accounts here (the
//               arcade rehearsal's fictional editors), over the built-in name.
//   4. address  none: the caller shows the short address, as before.
//
// Naming is not signing. Who can SEND as these accounts is the dev wallet's business, and it stays
// local-only (settings/model.ts devAccountsOf): their keys are public. Pure: no reads, no I/O.

import { devAccountsOf, type EffectiveNetwork, onLocalChain } from './settings/model.ts';

export type NameTier = 'ens' | 'efs' | 'list' | 'address';

/** An account's name and the tier it came from; no name at the address tier. */
export type AccountName =
  | { readonly tier: 'ens' | 'efs' | 'list'; readonly name: string }
  | { readonly tier: 'address'; readonly name?: undefined };

/** The lookup every name goes through. */
export interface AccountNames {
  /** The name for `address` (any case) by the four tiers. */
  of(address: string): AccountName;
}

/**
 * Where the built-in list names accounts: on `any` network, or only on a `local` test chain (every
 * RPC on this computer). The one place to narrow it. `any` by James's ruling (2026-12-11): "They
 * are kind of like global community owned fun accounts."
 */
export const BUILT_IN_NAMES_SCOPE: 'any' | 'local' = 'any';

/**
 * v1's twenty dev-wallet persona names (contracts' hardhatAccounts.ts), keyed by lowercase
 * address: anvil's and Hardhat's default accounts #0 to #19. tools/dev/personas.ts reads them from
 * here.
 */
export const BUILT_IN_NAMES: readonly { readonly name: string; readonly address: string }[] = [
  { name: 'Satoshi Nakamoto', address: '0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266' },
  { name: 'Hal Finney', address: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8' },
  { name: 'Joseph Lubin', address: '0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc' },
  { name: 'Wei Dai', address: '0x90f79bf6eb2c4f870365e785982e1f101e93b906' },
  { name: 'David Chaum', address: '0x15d34aaf54267db7d7c367839aaf71a00a2c6a65' },
  { name: 'Phil Zimmermann', address: '0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc' },
  { name: 'Adam Back', address: '0x976ea74026e726554db657fa54763abd0c3a0aa9' },
  { name: 'Tim May', address: '0x14dc79964da2c08b23698b3d3cc7ca32193d9955' },
  { name: 'Eric Hughes', address: '0x23618e81e3f5cdf7f54c3d65f7fbc0abf5b21e8f' },
  { name: 'Julian Assange', address: '0xa0ee7a142d267c1f36714e4a8f75612f20a79720' },
  { name: 'Vitalik Buterin', address: '0xbcd4042de499d14e55001ccbb24a551f3b954096' },
  { name: 'Austin Griffith', address: '0x71be63f3384f5fb98995898a86b02fb2426c5788' },
  { name: 'Anthony Sassano', address: '0xfabb0ac9d68b0b445fb7357272ff202c5651694a' },
  { name: 'Danny Ryan', address: '0x1cbd3b2770909d4e10f157cabc84c7264073c9ec' },
  { name: 'Evan Van Ness', address: '0xdf3e18d64bc6a983f673ab319ccae4f1a57c7097' },
  { name: 'Edward Snowden', address: '0xcd3b766ccdd6ae721141f452c550ca635964ce71' },
  { name: 'Tim Beiko', address: '0x2546bcd3c84621e976d8185a91a922ae77ecec30' },
  { name: 'Dankrad Feist', address: '0xbda5747bfd65f08deb54cb465eb87d40e51b197e' },
  { name: 'Justin Drake', address: '0xdd2fd4581271e230360230f9337d5c0430bf44c0' },
  { name: 'James Carnley', address: '0x8626f6940e2eb28930efb4cef49b2d1f2c9c1199' },
];

const BUILT_IN = new Map(BUILT_IN_NAMES.map((p) => [p.address, p.name]));

/** Tier 1, not wired yet: an account's ENS name. Its sources join the lookup's, not its callers. */
export function ensName(_address: string): string | undefined {
  return undefined;
}

/** Tier 2, not wired yet: an account's EFS name. */
export function efsName(_address: string): string | undefined {
  return undefined;
}

export interface NameSources {
  /** Whether the network in view is a local test chain (every RPC on this computer). */
  readonly onLocalChain: boolean;
  /** That local chain's own labels for its dev accounts, by lowercase address (its config's). */
  readonly local?: ReadonlyMap<string, string>;
}

/** The lookup over these sources. */
export function accountNames(sources: NameSources): AccountNames {
  const listed = BUILT_IN_NAMES_SCOPE === 'any' || sources.onLocalChain;
  return {
    of(address) {
      const key = address.toLowerCase();
      const ens = ensName(key);
      if (ens) return { tier: 'ens', name: ens };
      const efs = efsName(key);
      if (efs) return { tier: 'efs', name: efs };
      const own = sources.onLocalChain ? sources.local?.get(key) : undefined;
      if (own) return { tier: 'list', name: own };
      const built = listed ? BUILT_IN.get(key) : undefined;
      if (built) return { tier: 'list', name: built };
      return { tier: 'address' };
    },
  };
}

/** The lookup for a network (or none in view): its dev accounts' labels only while it is local. */
export function accountNamesOf(network: EffectiveNetwork | undefined): AccountNames {
  const local = network !== undefined && onLocalChain(network);
  const dev = network ? devAccountsOf(network) : undefined;
  return accountNames({
    onLocalChain: local,
    ...(dev ? { local: new Map(dev.accounts.map((a) => [a.address, a.name])) } : {}),
  });
}

/** The lookup where no network is known (a unit, a test): the built-in list if its scope is any. */
export const NO_NETWORK_NAMES: AccountNames = accountNames({ onLocalChain: false });
