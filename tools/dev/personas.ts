// The local dev chain's accounts, by persona name: the same twenty as v1's dev wallet, in the same
// order (contracts' packages/nextjs/utils/scaffold-eth/hardhatAccounts.ts). Anvil derives the same
// addresses from its default mnemonic. Names and addresses only: the chain signs for them (the
// first ten are unlocked; the rest are impersonated at start), so no key is ever handed out here.
// The names are the client's built-in list (apps/web/src/platform/account-names.ts), which names
// these addresses on any network; only the dev wallet, which sends as them, stays local.

import { BUILT_IN_NAMES } from '../../apps/web/src/platform/account-names.ts';

export interface Persona {
  readonly name: string;
  readonly address: string;
  /** Anvil #0: it deployed the test chain and wrote its sample files (the picker says so). */
  readonly deployer?: true;
  /**
   * A mode's role for it, said in the picker (DevAccount.role): an editor in the site's default
   * view, or someone outside it.
   */
  readonly role?: 'editor' | 'outside';
}

/** The twenty, in v1's order: the client's built-in list (lowercase addresses), the one copy. */
export const PERSONAS: readonly Persona[] = BUILT_IN_NAMES.map(({ name, address }) => ({
  name,
  address,
}));

/** 10,000 ETH, as anvil gives its own accounts. */
const BALANCE = `0x${(10_000n * 10n ** 18n).toString(16)}`;

/**
 * Makes every persona able to send on the dev chain: the ones anvil unlocks are checked against
 * their addresses (same mnemonic); the rest are impersonated and funded. Returns the personas as
 * the config lists them, lowercase.
 */
export async function readyPersonas(
  rpcUrl: string,
  unlocked: readonly string[],
): Promise<readonly Persona[]> {
  let id = 0;
  const rpc = async (method: string, params: readonly unknown[]) => {
    const response = await fetch(rpcUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }),
    });
    const body = (await response.json()) as { error?: { message: string } };
    if (body.error) throw new Error(`${method}: ${body.error.message}`);
  };
  const open = new Set(unlocked.map((a) => a.toLowerCase()));
  for (const [i, p] of PERSONAS.entries()) {
    const address = p.address.toLowerCase();
    if (i < unlocked.length && unlocked[i]?.toLowerCase() !== address) {
      throw new Error(`dev account #${i} is ${unlocked[i]}, not ${p.name}'s ${p.address}`);
    }
    if (open.has(address)) continue;
    await rpc('anvil_impersonateAccount', [address]);
    await rpc('anvil_setBalance', [address, BALANCE]);
  }
  return PERSONAS.map((p) => ({ name: p.name, address: p.address.toLowerCase() }));
}
