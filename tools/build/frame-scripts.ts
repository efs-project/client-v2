// Scripts the build ships that never run in the app's page: pdf.js's two files, emitted unchanged
// by Vite as hashed `.mjs` assets (apps/web/src/apps/files/pdf-sources.ts imports their URLs) and
// fetched only to be handed, as Blobs, to the sealed PDF page (apps/web/public/pdf.html), which
// imports them there, in an opaque origin with no network (docs/design/untrusted-previews.md).
// They are not chunks, so module provenance can't account for them: each is accounted for here
// instead, byte for byte against the pinned package, and the build fails on any other `.mjs`.

import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { DIST, WEB } from './paths.ts';

/** Each shipped frame script: the package file it is, unchanged. */
export const FRAME_SCRIPTS = [
  { package: 'pdfjs-dist', file: 'build/pdf.min.mjs', shipped: /^assets\/pdf\.min-[\w-]+\.mjs$/ },
  {
    package: 'pdfjs-dist',
    file: 'build/pdf.worker.min.mjs',
    shipped: /^assets\/pdf\.worker\.min-[\w-]+\.mjs$/,
  },
] as const;

const fromWeb = createRequire(`${WEB}package.json`);

/** The installed directory of `name` (as apps/web resolves it). */
export function packageDir(name: string): string {
  return `${dirname(fromWeb.resolve(`${name}/package.json`))}/`;
}

function listFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? listFiles(`${dir}${entry.name}/`, `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`],
  );
}

/**
 * Every `.mjs` in `files` is exactly one declared frame script's package bytes, each declared one is
 * shipped once, and none has an eval path (pdf.html's policy has no 'unsafe-eval'; this is the
 * tripwire for a pdf.js that grows one).
 */
export function checkFrameScripts(
  files: readonly string[] = listFiles(DIST),
  read: (file: string) => Buffer = (file) => readFileSync(`${DIST}${file}`),
  source: (pkg: string, file: string) => Buffer = (pkg, file) =>
    readFileSync(`${packageDir(pkg)}${file}`),
): string[] {
  const errors: string[] = [];
  const modules = files.filter((f) => f.endsWith('.mjs'));
  for (const file of modules) {
    if (!FRAME_SCRIPTS.some((s) => s.shipped.test(file)))
      errors.push(`unaccounted script ${file} (not a declared frame script)`);
  }
  for (const script of FRAME_SCRIPTS) {
    const shipped = modules.filter((f) => script.shipped.test(f));
    if (shipped.length !== 1) {
      errors.push(`${script.package}/${script.file}: shipped ${shipped.length} times, not once`);
      continue;
    }
    const bytes = read(shipped[0] as string);
    if (!bytes.equals(source(script.package, script.file)))
      errors.push(`${shipped[0]}: not the bytes of ${script.package}/${script.file}`);
    const text = bytes.toString('utf8');
    if (/\beval\(|\bnew Function\s*\(/.test(text))
      errors.push(`${shipped[0]}: has an eval path (eval or new Function)`);
  }
  return errors;
}
