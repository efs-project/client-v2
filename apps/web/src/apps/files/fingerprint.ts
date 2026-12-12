// The file's fingerprint, shown short under the Preview's verified badge (PM, 2026-12-06), so two
// readers can match the bytes they see: the SDK's SHA-256 of the verified bytes, the one the badge
// says they were "verified against". Display only: nothing is computed here. Copy puts the whole
// value on the clipboard; the line's accessible text says that it is shortened.

import { html } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';

/** "0x" and the first 8 hex digits, "…", the last 8: enough to match by eye. Short input as is. */
export function shortFingerprint(hex: string): string {
  return hex.length > 22 ? `${hex.slice(0, 10)}…${hex.slice(-8)}` : hex;
}

export type CopyState = 'idle' | 'copied' | 'failed';

/**
 * The line: label, the short value (its whole value hidden for no one: copy gives it), Copy (Web
 * Awesome's copy button, which writes the whole value; its outcome is announced here too). No
 * built-in tooltip: it names the button by aria-labelledby, which left it unnamed in Chromium
 * (3.15, as ui/tx-hash.ts).
 */
export function fingerprintLine(
  sha256: string,
  copy: CopyState,
  onCopy: (outcome: Exclude<CopyState, 'idle'>) => void,
  t: Translator['t'],
) {
  const short = shortFingerprint(sha256);
  return html`<p class="wa-cluster wa-gap-2xs efs-fingerprint">
    <span>${t('files.preview.fingerprint')}</span>
    <code translate="no" dir="ltr" class="efs-hash" aria-hidden="true">${short}</code
    ><span class="wa-visually-hidden"
      >${t('files.preview.fingerprintShortened', { start: short.slice(0, 10), end: short.slice(-8) })}</span
    >
    <wa-copy-button
      class="efs-fingerprint-copy"
      value=${sha256}
      copy-label=${t('files.preview.fingerprintCopy')}
      success-label=${t('files.preview.fingerprintCopied')}
      error-label=${t('files.preview.fingerprintCopyFailedShort')}
      tooltip="none"
      @wa-copy=${() => onCopy('copied')}
      @wa-error=${() => onCopy('failed')}
    ></wa-copy-button>
    ${
      copy === 'idle'
        ? html`<span role="status"></span>`
        : html`<span role="status" class="efs-quiet"
            >${t(copy === 'copied' ? 'files.preview.fingerprintCopied' : 'files.preview.fingerprintCopyFailed')}</span
          >`
    }
  </p>`;
}
