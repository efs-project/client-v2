// A sent transaction's hash, wherever a save's row or outcome names a sent part (the SDK's
// SequenceProgress.current.txHash, sdk-v2 3d1b08f) or a vote's result carries one (sdk-v2
// 9130aa8): for the person to look up or hand on. Display only: nothing here decides anything.
// The value is a data value (rule 6): untranslated, bidi-isolated (`dir`), shown short; Copy puts
// the whole hash on the clipboard, and the line's accessible text says it is shortened.

import { html } from './element.ts';
import type { Translator } from './i18n.ts';

/** "0x" and the first 8 hex digits, "…", the last 8: enough to match by eye. Short input as is. */
export function shortHash(hex: string): string {
  return hex.length > 22 ? `${hex.slice(0, 10)}…${hex.slice(-8)}` : hex;
}

/**
 * A refused copy (no clipboard here, or no permission) shows the whole hash in the line instead, to
 * select and copy by hand (feature-policy.md, async-clipboard). Attributes the template never
 * binds, so a later render keeps them.
 */
function showWhole(e: Event): void {
  const line = (e.target as Element).closest('.efs-tx');
  if (!line) return;
  for (const el of line.querySelectorAll<HTMLElement>('.efs-tx-short')) el.hidden = true;
  const whole = line.querySelector<HTMLElement>('.efs-tx-whole');
  if (whole) whole.hidden = false;
}

/** One quiet line: "Transaction", the short hash, Copy (Web Awesome's copy button). */
export function txHashLine(hash: string, t: Translator['t']) {
  const short = shortHash(hash);
  // No built-in tooltip: it names the button by aria-labelledby, which left it unnamed in
  // Chromium (3.15; views.ts's Copy link). The icon turns to a check, and the outcome is announced.
  return html`<p class="efs-quiet efs-tx" data-tx=${hash}>
    <span>${t('save.tx')}</span>
    <code translate="no" dir="ltr" class="efs-hash efs-tx-short" aria-hidden="true">${short}</code
    ><span class="wa-visually-hidden efs-tx-short"
      >${t('save.txShortened', { start: short.slice(0, 10), end: short.slice(-8) })}</span
    ><code translate="no" dir="ltr" class="efs-hash efs-tx-whole" hidden>${hash}</code>
    <wa-copy-button
      class="efs-tx-copy"
      value=${hash}
      copy-label=${t('save.txCopy')}
      success-label=${t('save.txCopied')}
      error-label=${t('save.txCopyFailed')}
      tooltip="none"
      @wa-error=${showWhole}
    ></wa-copy-button>
  </p>`;
}
