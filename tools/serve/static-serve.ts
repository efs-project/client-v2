// Serves a built directory as plain static files under an optional path prefix.
// No SPA fallback, no proxy, no rewriting: if this works, a dumb static host works.
import { readFile, stat } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { parseArgs } from 'node:util';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.webmanifest': 'application/manifest+json',
};

export interface StaticServeOptions {
  readonly dir: string;
  readonly prefix: string;
  readonly port: number;
  readonly host: string;
  /**
   * Files served from memory in place of the directory's, by path below the prefix
   * ("efs.config.json"): an operator's config and deployment, without writing into the build.
   */
  readonly overlay?: ReadonlyMap<string, string>;
  /** Headers sent on every response, besides the server's own (GATEWAY_HEADERS). */
  readonly headers?: Readonly<Record<string, string>>;
}

/**
 * What the public site's gateway (eth.limo) sends on every response, read by the PM on
 * 2026-12-14: no page there can be framed from another name, so the e2e suite serves the build
 * under the same (docs/design/game-player.md, "Which origin the player is framed from").
 */
export const GATEWAY_HEADERS: Readonly<Record<string, string>> = {
  'x-frame-options': 'SAMEORIGIN',
  'content-security-policy': "frame-ancestors 'self';",
  'access-control-allow-origin': '*',
  'cross-origin-resource-policy': 'cross-origin',
  'x-content-type-options': 'nosniff',
};

/** Starts serving; resolves with the server and its URL once it listens. */
export function serveStatic(
  options: StaticServeOptions,
): Promise<{ readonly server: Server; readonly url: string }> {
  const root = resolve(options.dir);
  const prefix = options.prefix.endsWith('/') ? options.prefix : `${options.prefix}/`;
  const server = createServer(async (req, res) => {
    const send = (status: number, body = '') => {
      res.writeHead(status, {
        ...options.headers,
        'content-type': 'text/plain; charset=utf-8',
        'x-content-type-options': 'nosniff',
      });
      res.end(body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405);
    const url = new URL(req.url ?? '/', 'http://local');
    if (!url.pathname.startsWith(prefix)) return send(404, 'not found');
    let relative: string;
    try {
      relative = decodeURIComponent(url.pathname.slice(prefix.length));
    } catch {
      return send(400);
    }
    if (relative === '' || relative.endsWith('/')) relative += 'index.html';
    const overlaid = options.overlay?.get(relative);
    if (overlaid !== undefined) {
      const body = Buffer.from(overlaid);
      res.writeHead(200, {
        ...options.headers,
        'content-type': TYPES[extname(relative)] ?? 'application/octet-stream',
        'content-length': body.length,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      return res.end(req.method === 'HEAD' ? undefined : body);
    }
    const file = resolve(root, relative);
    if (file !== root && !file.startsWith(root + sep)) return send(404, 'not found');
    try {
      if (!(await stat(file)).isFile()) return send(404, 'not found');
      const body = await readFile(file);
      res.writeHead(200, {
        ...options.headers,
        'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
        'content-length': body.length,
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      send(404, 'not found');
    }
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(options.port, options.host, () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : options.port;
      done({ server, url: `http://${options.host}:${port}${prefix}` });
    });
  });
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      dir: { type: 'string', default: 'apps/web/dist' },
      prefix: { type: 'string', default: '/' },
      port: { type: 'string', default: '0' },
      host: { type: 'string', default: '127.0.0.1' },
      // Serve as the public gateway does: GATEWAY_HEADERS on every response.
      'gateway-headers': { type: 'boolean', default: false },
    },
  });
  const { server, url } = await serveStatic({
    dir: values.dir,
    prefix: values.prefix,
    host: values.host,
    port: Number(values.port),
    ...(values['gateway-headers'] ? { headers: GATEWAY_HEADERS } : {}),
  });
  console.log(JSON.stringify({ event: 'listening', url }));
  for (const signal of ['SIGINT', 'SIGTERM'] as const)
    process.on(signal, () => server.close(() => process.exit(0)));
}
