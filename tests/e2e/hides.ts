// Counts a wa-dialog's requests to close, for a test that a dialog stays open (Issue 236).
//
// WA 3.16's wa-dialog keeps its `open` property and attribute set through its hide animation:
// requestClose awaits the animation before `open = false`, and a caller's `open = false` is set
// back to true until then. So `toHaveAttribute('open')` passes on a dialog that is closing. Every
// close goes through requestClose, which sends wa-hide first, at once. A test counts wa-hide from
// before the action and expects none.
//
// Only the dialog's own wa-hide counts: the event bubbles out of shadow roots, and a tooltip
// inside the dialog sends one too. The listener is on the document, so it also sees a dialog
// that opens after it is set up. It does not see a dialog removed from the page without closing,
// so keep the `open` check beside the count.

import type { Page } from '@playwright/test';

let next = 0;

/** Starts counting wa-hide from dialogs matching `selector`; the returned read gives the count. */
export async function watchHides(page: Page, selector: string): Promise<() => Promise<number>> {
  const key = `efsHides${next++}`;
  await page.evaluate(
    ([k, s]) => {
      const counts = window as unknown as Record<string, number>;
      counts[k] = 0;
      document.addEventListener(
        'wa-hide',
        (event) => {
          const target = event.composedPath()[0];
          if (target instanceof Element && target.matches(s)) counts[k] = (counts[k] ?? 0) + 1;
        },
        { capture: true },
      );
    },
    [key, selector] as const,
  );
  return () => page.evaluate((k) => (window as unknown as Record<string, number>)[k] ?? -1, key);
}
