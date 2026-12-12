// A file's size, wherever one is shown (James 2026-12-12: "Yes" to Web Awesome's "1.2 kB" over raw
// bytes): <wa-format-bytes>, decimal steps of 1000 (kB, MB) and three significant digits, in the
// page's locale (Web Awesome's localize follows <html lang>). Under 1,000 bytes the unit is long
// ("320 bytes", "1 byte": Intl's plural), since the short byte unit reads wrong ("320 byte"); from
// 1 kB up it is short ("20 kB"). Where the size is checked against something (the Selected item's
// facts, a review of what will be written), the exact count follows a rounded one:
// "1.23 kB (1,234 bytes)"; under 1,000 the size is already exact. Display only.

import { html, nothing } from './element.ts';
import type { Translator } from './i18n.ts';

/** Below this the size is shown in bytes, exactly, with the long unit. */
const ONE_KB = 1000;

/** The size alone ("320 bytes", "1.23 kB"); a data value, so not translated. */
export function fileSize(size: bigint | number) {
  const n = Number(size);
  return html`<wa-format-bytes
    class="efs-size"
    translate="no"
    value=${n}
    display=${n < ONE_KB ? 'long' : 'short'}
  ></wa-format-bytes>`;
}

/** The size and, when it was rounded, the exact byte count after it: for facts and reviews. */
export function fileSizeExact(size: bigint | number, t: Translator['t']) {
  const n = Number(size);
  return html`${fileSize(n)}${
    n < ONE_KB
      ? nothing
      : html` <span class="efs-size-exact">${t('files.size.exact', { size: n })}</span>`
  }`;
}
