// Coming back to the page: the window focused again, or the tab shown again, after the person
// left it (the window blurred, or the tab hidden). Only a return after leaving counts: a focus
// event with no leave before it (browsers fire one as a page loads, some after a reload or a
// dialog, each engine at its own moment) is no return, and re-reading the chain on it made the
// reads a page makes depend on the engine's timing (comments.spec, Firefox and WebKit,
// 2026-12-12). Focus and visibilitychange often fire together on one return: `back` runs once.

/** Calls `back` once per return to the page, until `signal` aborts. */
export function onPageReturn(signal: AbortSignal, back: () => void): void {
  let away = false;
  const leave = () => {
    away = true;
  };
  const come = () => {
    if (!away || document.visibilityState !== 'visible') return;
    away = false;
    back();
  };
  window.addEventListener('blur', leave, { signal });
  window.addEventListener('focus', come, { signal });
  document.addEventListener(
    'visibilitychange',
    () => (document.visibilityState === 'visible' ? come() : leave()),
    { signal },
  );
}
