// How a principal (an author, a curator, an account in a view) is named anywhere in the app: through
// the SDK's displayOf, which knows a key principal is a padded address (and a contract's isn't). An
// address shows as its EIP-55 short form ("0xf39F…2266"); anything else as its principal's short
// id. Pure, no reads. Shared by the shell's view control and every app (issue 124: startup code, so
// it lives here, never in an app); Files' own wording (curators, "chosen by") stays in
// apps/files/who.ts.

import type { Address, Efs } from '@efs/sdk';
import { type AccountNames, NO_NETWORK_NAMES } from '../platform/account-names.ts';
import { shortAccount } from './wallet-state.ts';

/** "0x0000…2266": enough to tell ids apart, in full in the title. */
export const shortId = (id: string): string =>
  id.length > 12 ? `${id.slice(0, 6)}…${id.slice(-4)}` : id;

/**
 * `principal` as the app shows it. `contracts`: addresses that may act here as contracts (an
 * address view passes its own), so a contract's principal reads as its address too. `names`: the
 * one name lookup (platform/account-names.ts: ENS, EFS name, built-in list, else none), its name
 * shown beside the short address ("Satoshi Nakamoto · 0xf39F…2266"). Without one, the lookup
 * that knows no network.
 */
export function authorLabel(
  efs: Efs | undefined,
  principal: string,
  contracts?: readonly string[],
  names: AccountNames = NO_NETWORK_NAMES,
): string {
  if (!efs) return shortId(principal);
  const d = efs.lens.displayOf(
    principal as never,
    contracts ? { contracts: contracts as readonly Address[] } : undefined,
  );
  if (d.kind === 'principal') return shortId(d.id);
  const { name } = names.of(d.address);
  return name ? `${name} · ${shortAccount(d.address)}` : shortAccount(d.address);
}

/**
 * `principal` as a person (ui/person-element.ts): the address (or a contract principal's id) and
 * the one lookup's name for it, resolved as authorLabel does.
 */
export function authorWho(
  efs: Efs | undefined,
  principal: string,
  contracts?: readonly string[],
  names: AccountNames = NO_NETWORK_NAMES,
): { readonly address: string; readonly name?: string } {
  if (!efs) return { address: principal };
  const d = efs.lens.displayOf(
    principal as never,
    contracts ? { contracts: contracts as readonly Address[] } : undefined,
  );
  if (d.kind === 'principal') return { address: d.id };
  const { name } = names.of(d.address);
  return name ? { address: d.address, name } : { address: d.address };
}
