// The dev server's copy of the frame scripts (pdf.js's two files, tools/build/frame-scripts.ts):
// their exact package bytes, as the build ships them.
//
// Why: the app imports their URLs (`pdfjs-dist/legacy/build/pdf.min.mjs?url`, apps/files/pdf-sources.ts),
// and on `vite serve` such a URL is `/@fs/<absolute path>`, which Vite answers TRANSFORMED, as a
// module for the app's own page: 2,477,425 bytes for pdf.min.mjs's 474,284, starting with an import
// of `/@vite/client`. The sealed PDF page (apps/web/public/pdf.html) has no network, so that
// import fails and every PDF there fell back to "couldn't show or play this file" on the dev
// server only (measured 2026-12-15; the built site serves the files unchanged). This middleware
// answers exactly those two paths, with no query, with the package's bytes, before Vite's own (the
// app's `?url` import itself, the same path with a query, stays Vite's). Dev only
// (`apply: 'serve'`): nothing here reaches the build, whose copies frame-scripts.ts checks byte
// for byte.

import { readFileSync, realpathSync } from 'node:fs';
import type { Plugin } from 'vite';
import { FRAME_SCRIPTS, packageDir } from '../build/frame-scripts.ts';

/** Each frame script's real path on disk (the one Vite puts after `/@fs`). */
export function frameScriptPaths(): string[] {
  return FRAME_SCRIPTS.map((script) => realpathSync(`${packageDir(script.package)}${script.file}`));
}

/**
 * The frame script a dev request names, if any: exactly `/@fs<real path>` with no query. With one
 * it is Vite's own module request (the app's `?url` import answers `export default "<url>"`; an
 * `?import` is a module load), which stays Vite's.
 */
export function frameScriptFor(
  url: string | undefined,
  paths: readonly string[],
): string | undefined {
  if (!url) return undefined;
  let pathname: string;
  try {
    const parsed = new URL(url, 'http://dev.invalid');
    if (parsed.search !== '') return undefined;
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return undefined;
  }
  return paths.find((path) => pathname === `/@fs${path}`);
}

export function frameScriptsRaw(): Plugin {
  return {
    name: 'efs-frame-scripts-raw',
    apply: 'serve',
    configureServer(server) {
      const paths = frameScriptPaths();
      // Added directly (not in a returned hook), so it runs before Vite's transform middleware.
      server.middlewares.use((req, res, next) => {
        const path = frameScriptFor(req.url, paths);
        if (!path || (req.method !== 'GET' && req.method !== 'HEAD')) return next();
        const bytes = readFileSync(path);
        res.statusCode = 200;
        res.setHeader('Content-Type', 'text/javascript');
        res.setHeader('Content-Length', String(bytes.length));
        res.setHeader('Cache-Control', 'no-cache');
        res.end(req.method === 'HEAD' ? undefined : bytes);
      });
    },
  };
}
