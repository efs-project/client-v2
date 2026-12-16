// The dev server hands the app pdf.js's exact package bytes (frame-scripts-dev.ts). This starts a
// real Vite dev server with the app's own config (apps/web/vite.config.ts), resolves the same two
// `?url` imports apps/files/pdf-sources.ts makes, fetches what the dev server answers at those
// URLs, and compares it byte for byte with the package files; and it checks the `?url` import
// itself still reaches Vite (a module naming that URL). Without the middleware the plain URL's
// answer is Vite's transformed module (it imports /@vite/client), which the sealed PDF page can't
// load; a middleware that also took the `?url` request broke the import in the app's page. It covers the dev server's URL and bytes, not a browser drawing the PDF (pdf-frame.spec.ts
// and pdf-preview.spec.ts do that against the build).

import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { createServer, type ViteDevServer } from 'vite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FRAME_SCRIPTS, packageDir } from '../build/frame-scripts.ts';
import { WEB } from '../build/paths.ts';
import { frameScriptFor, frameScriptPaths } from './frame-scripts-dev.ts';

describe('frameScriptFor', () => {
  const paths = ['/x/node_modules/pdfjs-dist/build/pdf.min.mjs'];
  it('names a frame script by its /@fs path', () => {
    expect(frameScriptFor('/@fs/x/node_modules/pdfjs-dist/build/pdf.min.mjs', paths)).toBe(
      paths[0],
    );
  });
  it("leaves Vite's own module requests (a query) to Vite", () => {
    for (const query of ['?url', '?import', '?t=1']) {
      expect(
        frameScriptFor(`/@fs/x/node_modules/pdfjs-dist/build/pdf.min.mjs${query}`, paths),
      ).toBeUndefined();
    }
  });
  it('after the URL is normalized', () => {
    expect(frameScriptFor('/@fs/x/../x/node_modules/pdfjs-dist/build/pdf.min.mjs', paths)).toBe(
      paths[0],
    );
  });
  it('names nothing else', () => {
    expect(frameScriptFor('/x/node_modules/pdfjs-dist/build/pdf.min.mjs', paths)).toBeUndefined();
    expect(frameScriptFor('/@fs/x/node_modules/pdfjs-dist/build/pdf.mjs', paths)).toBeUndefined();
    expect(frameScriptFor(undefined, paths)).toBeUndefined();
  });
});

describe('the dev server', () => {
  let server: ViteDevServer;
  let origin: string;
  beforeAll(async () => {
    server = await createServer({
      configFile: `${WEB}vite.config.ts`,
      root: WEB,
      logLevel: 'silent',
      server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
    });
    await server.listen();
    const address = server.httpServer?.address() as AddressInfo;
    origin = `http://127.0.0.1:${address.port}`;
  }, 60_000);
  afterAll(async () => {
    await server?.close();
  });

  it('answers the URLs the app imports with the package bytes of pdf.js, unchanged', async () => {
    expect(frameScriptPaths()).toHaveLength(FRAME_SCRIPTS.length);
    for (const script of FRAME_SCRIPTS) {
      const module = (await server.ssrLoadModule(`${script.package}/${script.file}?url`)) as {
        default: string;
      };
      const url = module.default;
      expect(url).toMatch(/^\/@fs\//);
      // The app's own `?url` import, in the browser: Vite's module naming that same URL.
      const named = await (await fetch(new URL(`${url}?url`, origin))).text();
      expect(named).toContain(`export default ${JSON.stringify(url)}`);
      const response = await fetch(new URL(url, origin));
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('text/javascript');
      const served = Buffer.from(await response.arrayBuffer());
      const pinned = readFileSync(`${packageDir(script.package)}${script.file}`);
      expect(served.includes('/@vite/client')).toBe(false);
      expect(served.length).toBe(pinned.length);
      expect(served.equals(pinned)).toBe(true);
    }
  }, 60_000);
});
