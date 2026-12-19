// Whether a modal dialog or drawer shows, for the shell's announcements (shell.ts) and for a
// request that must not open over one (a PDF's link, pdf-view.ts).

/**
 * Whether a modal dialog or drawer shows (the page outside it is inert). Views render in light
 * DOM, so their dialogs are the document's; <wa-page>'s navigation drawer is in its shadow root.
 * Web Awesome opens both with showModal(), and closes the <dialog> after the hide animation.
 */
export function modalShowing(): boolean {
  const roots: ParentNode[] = [document];
  const page = document.querySelector('wa-page')?.shadowRoot;
  if (page) roots.push(page);
  return roots.some((root) =>
    [...root.querySelectorAll('wa-dialog, wa-drawer')].some(
      (el) => el.shadowRoot?.querySelector('dialog')?.open === true,
    ),
  );
}
