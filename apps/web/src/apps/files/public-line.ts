// What a save makes public, said in one line inside its review, before the wallet is asked.
// Shared by the folder dialog and the editor's review: one message, one line, no callout (it
// mustn't push the review taller than it needs to be). Never promises deletion or privacy.

import { html } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';

/**
 * What the save publishes: a file's bytes on chain, bytes kept on Swarm or IPFS (public there
 * too, and they can leave it: keep a copy), a link to bytes kept elsewhere, a new folder, or a
 * change to an entry (rename, move).
 */
export type PublicWhat = 'file' | 'swarm' | 'ipfs' | 'link' | 'folder' | 'change';

/** `testnet`: the network is marked as one (efs.config.json), so a reset is said too. */
export function publicLine(t: Translator['t'], what: PublicWhat, testnet: boolean) {
  const text = t('review.public', { what, testnet: testnet ? 'yes' : 'no' });
  return html`<p class="efs-review-public">${text}</p>`;
}
