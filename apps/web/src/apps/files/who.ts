// How an author is named in the File Browser: through the SDK's displayOf, which knows a key
// principal is a padded address (and a contract's isn't). An address shows as its EIP-55 short
// form ("0xf39F…2266"); anything else as its principal's short id. Pure, no reads.

import type { Address, Efs, Lens } from '@efs/sdk';
import { type AccountNames, NO_NETWORK_NAMES } from '../../platform/account-names.ts';
import { authorsOf } from '../../session/lens-everyone.ts';
import { shortAccount } from '../../shell/wallet-state.ts';
import type { MessageId, MessageValues, Translator } from '../../ui/i18n.ts';
import { messageParts } from '../../ui/message-parts.ts';
import { type PersonSize, person } from '../../ui/person-element.ts';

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

/**
 * Who a Lens's curation comes from, in its order: `you` for the reader, an address's name (the
 * one lookup), else its short address, else a short id. On tag and word pages
 * these are whose names, synonyms and hidden tags apply (PM D16): the Lens actually read with,
 * never a name written into the page.
 */
export function curatorsOf(
  efs: Efs,
  lens: Lens,
  reader: string | undefined,
  names: AccountNames | undefined,
  you: string,
): string[] {
  const me = reader ? efs.lens.principalOf(reader as Address).toLowerCase() : undefined;
  return authorsOf(lens).map((p) => {
    if (p.toLowerCase() === me) return you;
    const d = efs.lens.displayOf(p);
    if (d.kind === 'principal') return shortId(d.id);
    return (names ?? NO_NETWORK_NAMES).of(d.address).name ?? shortAccount(d.address);
  });
}

/**
 * "A's version, chosen by B" (gap 1): B's HEAD names a revision A published (B adopted it, nothing
 * republished). Undefined when they are the same principal: an ordinary edit, or going back to
 * one's own revision, which says nothing new. "chosen by you" when B is the reader.
 */
export function chosenWords(
  efs: Efs | undefined,
  publisher: string,
  author: string | null,
  reader: string | undefined,
  names?: AccountNames,
):
  | {
      readonly id: 'files.adopt.chosenBy' | 'files.adopt.chosenByYou';
      readonly values: { readonly publisher: string; readonly author?: string };
    }
  | undefined {
  if (!author || author.toLowerCase() === publisher.toLowerCase()) return undefined;
  const who = authorLabel(efs, publisher, undefined, names);
  const me = efs && reader ? efs.lens.principalOf(reader as Address).toLowerCase() : undefined;
  return me === author.toLowerCase()
    ? { id: 'files.adopt.chosenByYou', values: { publisher: who } }
    : {
        id: 'files.adopt.chosenBy',
        values: { publisher: who, author: authorLabel(efs, author, undefined, names) },
      };
}

/** A list as the locale writes one ("you, Satoshi Nakamoto"). */
export function listText(locale: string, items: readonly string[]): string {
  return new Intl.ListFormat(locale, { type: 'unit', style: 'short' }).format(items);
}

/**
 * A message whose named arguments are accounts, each shown as a person (ui/person-element.ts,
 * `inline` by default: prose keeps its line) where the argument was: "Showing <person>'s version
 * first." `people` maps an argument to its principal; `values` holds the others.
 */
export function whoMessage(
  translator: Translator,
  id: MessageId,
  people: Readonly<Record<string, string>>,
  efs: Efs | undefined,
  names: AccountNames,
  values: MessageValues = {},
  size: PersonSize = 'inline',
) {
  const parts: Record<string, unknown> = {};
  for (const [key, principal] of Object.entries(people)) {
    parts[key] = person({ ...authorWho(efs, principal, undefined, names), size, translator });
  }
  return messageParts(translator.t.bind(translator), id, values, parts);
}
