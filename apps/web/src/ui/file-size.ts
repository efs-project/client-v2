// A file's size, wherever one is shown (James 2026-12-12: "Yes" to Web Awesome's "1.2 kB" over raw
// bytes): <wa-format-bytes> with its defaults, short units in decimal steps of 1000 (kB, MB) and
// three significant digits, in the page's locale (Web Awesome's localize follows <html lang>).
// Where the size is checked against something (the Selected item's facts, a review of what will be
// written), the exact count follows it: "1.23 kB (1,234 bytes)". Display only.

import { html } from './element.ts';
import type { Translator } from './i18n.ts';

/** The short size alone ("1.23 kB"); a data value, so not translated. */
export function fileSize(size: bigint | number) {
  return html`<wa-format-bytes class="efs-size" translate="no" value=${Number(size)}></wa-format-bytes>`;
}

/** The short size and, after it, the exact byte count: for facts and reviews. */
export function fileSizeExact(size: bigint | number, t: Translator['t']) {
  return html`${fileSize(size)}
    <span class="efs-size-exact">${t('files.size.exact', { size: Number(size) })}</span>`;
}
