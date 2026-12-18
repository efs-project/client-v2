// The File Browser's own words about authors: whose curation applies, "A's version, chosen by B",
// and messages naming people. Naming one principal (shortId, authorLabel, authorWho) is the
// shell's, shared with the view control (shell/principal-display.ts); re-exported here for Files.
// Pure, no reads.

import type { Address, Efs, Lens } from '@efs/sdk';
import { type AccountNames, NO_NETWORK_NAMES } from '../../platform/account-names.ts';
import { authorsOf } from '../../session/lens-everyone.ts';
import { authorLabel, authorWho, shortId } from '../../shell/principal-display.ts';
import { shortAccount } from '../../shell/wallet-state.ts';
import type { MessageId, MessageValues, Translator } from '../../ui/i18n.ts';
import { messageParts } from '../../ui/message-parts.ts';
import { type PersonSize, person } from '../../ui/person-element.ts';

export { authorLabel, authorWho, shortId };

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
