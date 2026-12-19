// pdf.js's three files (its library, its parser and its renderer, issue 131), fetched from this
// build's own address only when a PDF is drawn by pdf.js (pdf-view.ts imports this module lazily,
// so nothing here is in the startup set and a browser with its own PDF viewer never fetches them). Shipped unchanged from the pinned pdfjs-dist as
// hashed assets (tools/build/frame-scripts.ts checks every byte against the package); they never
// run here: pdf.html, sealed and opaque, imports them from Blobs it is handed
// (docs/design/untrusted-previews.md). pdf.js's legacy build (Babel and core-js polyfills), not its
// standard one, which runs only from Chrome 145, Firefox 144 and Safari 26.2 (issue 164).

import libUrl from 'pdfjs-dist/legacy/build/pdf.min.mjs?url';
import rendererUrl from 'pdfjs-dist/legacy/build/pdf.renderer.min.mjs?url';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import type { PdfjsSources } from './pdf-model.ts';

let loading: Promise<PdfjsSources> | undefined;

const script = async (url: string): Promise<Blob> => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`pdf.js not loaded (${response.status})`);
  // Typed as a script by us, whatever the host said: pdf.html imports it as a module.
  return new Blob([await response.arrayBuffer()], { type: 'text/javascript' });
};

/** pdf.js as Blobs, fetched once per page; a failure is forgotten so the next PDF tries again. */
export function pdfjsSources(): Promise<PdfjsSources> {
  loading ??= Promise.all([script(libUrl), script(workerUrl), script(rendererUrl)]).then(
    ([lib, worker, renderer]) => ({ lib, worker, renderer }),
    (error: unknown) => {
      loading = undefined;
      throw error;
    },
  );
  return loading;
}
