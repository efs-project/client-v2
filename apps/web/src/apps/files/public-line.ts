// What a save makes public, said in one short line inside its review, before the wallet is asked:
// "Public and permanent." The full sentence for this kind of save (who can see what, copies kept
// after a removal or a testnet reset, keep your own copy) is behind its help button, with any
// other explanation the review moves there (James, 2026-12-14: no paragraphs about a transaction).
// Shared by the folder dialog and the editor's review. Never promises deletion or privacy.

import { html, nothing } from '../../ui/element.ts';
import { help } from '../../ui/help.ts';
import type { Translator } from '../../ui/i18n.ts';

/**
 * What the save publishes: a file's bytes on chain, bytes kept on Swarm or IPFS (public there
 * too, and they can leave it: keep a copy), a link to bytes kept elsewhere, a new folder, or a
 * change to an entry (rename, move).
 */
export type PublicWhat = 'file' | 'swarm' | 'ipfs' | 'link' | 'folder' | 'change';

/**
 * `testnet`: the network is marked as one (efs.config.json), so a reset is said too. `id` is the
 * help's id (unique per dialog); `more` is further explanation for the same popover.
 */
export function publicLine(
  t: Translator['t'],
  what: PublicWhat,
  testnet: boolean,
  id: string,
  more?: unknown,
) {
  const text = t('review.public', { what, testnet: testnet ? 'yes' : 'no' });
  return html`<div class="efs-review-public-line efs-with-help">
    <span class="efs-review-public-short">${t('review.publicShort')}</span>${help(
      t,
      id,
      t('review.publicAbout'),
      html`<p class="efs-review-public">${text}</p>
        ${more ?? nothing}`,
    )}
  </div>`;
}

/** The network a save is sent on, one fact line (a wallet action's network stays visible). */
export function networkLine(t: Translator['t'], network: string | undefined) {
  return network === undefined
    ? nothing
    : html`<dl class="efs-facts">
        <dt>${t('review.network')}</dt>
        <dd translate="no" class="efs-review-network">${network}</dd>
      </dl>`;
}

/** Facts a person rarely needs to decide (hashes, parts, what each step writes): closed by default. */
export function reviewDetails(t: Translator['t'], content: unknown) {
  return html`<wa-details class="efs-review-more" summary=${t('review.more')}
    ><div class="wa-stack wa-gap-xs">${content}</div></wa-details
  >`;
}
