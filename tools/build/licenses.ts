// Writes THIRD_PARTY_LICENSES.txt for every package that contributed code to the build.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { DIST, EVIDENCE, packageDirOf, packageOf, ROOT, WEB } from './paths.ts';
import type { Provenance } from './provenance.ts';

const ALLOWED = new Set([
  'MIT',
  'ISC',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Apache-2.0',
  '0BSD',
  'OFL-1.1',
]);

/**
 * Packages whose files ship as build-time assets rather than code, so provenance can't see them.
 * Each license expression must be listed here explicitly with what we ship from it.
 */
const ASSET_PACKAGES = [
  {
    name: '@fortawesome/fontawesome-free',
    license: '(CC-BY-4.0 AND OFL-1.1 AND MIT)',
    ships:
      'icon SVGs in icons/efs-icons.svg (tools/build/icons.ts), under CC BY 4.0: solid icons, and brand icons (Discord, GitHub, X) used only to stand for those services, which own them as trademarks',
    from: 'tools',
  },
  {
    name: 'pdfjs-dist',
    license: 'Apache-2.0',
    ships:
      'legacy/build/pdf.min.mjs, legacy/build/pdf.worker.min.mjs and legacy/build/pdf.renderer.min.mjs, unchanged, as assets/*.mjs, run only in the sealed PDF page (tools/build/frame-scripts.ts); they embed core-js (below)',
    from: 'web',
  },
] as const;

/**
 * Code another package's shipped files carry inside them, not installed as a package of its own,
 * so neither provenance nor ASSET_PACKAGES finds its license: pdf.js's legacy build bundles the
 * core-js polyfills it uses. Each is found in the shipped files by `marker` (its own copyright
 * line, which core-js writes into its shared store) and `version`; the build fails if a shipped
 * file carries a core-js with another version or copyright, or if it is declared and not shipped.
 */
const EMBEDDED = [
  {
    name: 'core-js',
    version: '3.51.0',
    license: 'MIT',
    in: 'pdfjs-dist',
    files: /^assets\/pdf\.(?:worker\.|renderer\.)?min-[\w-]+\.mjs$/,
    marker:
      'copyright:"© 2013–2025 Denis Pushkarev (zloirock.ru), 2025–2026 CoreJS Company (core-js.io). All rights reserved."',
    // https://github.com/zloirock/core-js/blob/v3.51.0/LICENSE
    text: `Copyright (c) 2013–2025 Denis Pushkarev (zloirock.ru)
Copyright (c) 2025–2026 CoreJS Company (core-js.io)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.`,
  },
] as const;

/**
 * Each EMBEDDED package is in the shipped files it is declared for, at its declared version and
 * copyright, and no shipped file carries a core-js that isn't declared.
 */
export function checkEmbedded(files: readonly string[], read: (file: string) => string): string[] {
  const errors: string[] = [];
  for (const file of files) {
    const text = read(file);
    if (!text.includes('__core-js_shared__')) continue;
    const declared = EMBEDDED.find((e) => e.name === 'core-js' && e.files.test(file));
    const versions = [...text.matchAll(/version:"([^"]+)",mode:/g)].map((m) => m[1]);
    if (!declared) errors.push(`${file}: carries core-js, which is not declared in EMBEDDED`);
    else if (
      versions.length === 0 ||
      versions.some((v) => v !== declared.version) ||
      !text.includes(declared.marker)
    )
      errors.push(
        `${file}: carries core-js ${versions.join(', ') || '(no version)'}, not ${declared.version} with its declared copyright; review EMBEDDED`,
      );
  }
  for (const embedded of EMBEDDED) {
    if (!files.some((f) => embedded.files.test(f) && read(f).includes(embedded.marker)))
      errors.push(`${embedded.name}: declared in EMBEDDED but not shipped`);
  }
  return errors;
}

/**
 * EFS's own marks shipped as files: not third-party, but declared so every shipped image has a
 * recorded source. Byte copies carry the sha256 they were copied at and fail the build if they
 * drift. (The header logo is code, `apps/web/src/ui/logo.ts`, traced from v1's efs-logo.png.)
 */
const V1_PUBLIC = 'efs-project/contracts@d96869d packages/nextjs/public/';
const FIRST_PARTY_ASSETS = [
  {
    file: 'favicon.ico',
    source: `${V1_PUBLIC}favicon.ico (v1's favicon, copied unchanged)`,
    sha256: 'f5adff5009b12a4de7bdda3920f6959247050fe5a768cc8ce4fb6d5962f12c32',
  },
  {
    file: 'favicon-96x96.png',
    source: `${V1_PUBLIC}favicon-96x96.png (v1's favicon, copied unchanged)`,
    sha256: 'c8e602e01c1f40b68e8040ef4227612a75ee23d84a41ae132410ab69c83fe040',
  },
  {
    file: 'favicon.svg',
    source: `the diamond of ${V1_PUBLIC}efs-logo.png, traced as vector paths (EFS's own drawing)`,
  },
] as const;
/** Shipped images covered by ASSET_PACKAGES rather than FIRST_PARTY_ASSETS. */
const PACKAGE_IMAGES = ['icons/efs-icons.svg'];
const IMAGE = /\.(ico|png|svg|jpe?g|gif|webp|avif)$/i;

function shippedFiles(dir: string, prefix = ''): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? shippedFiles(`${dir}${e.name}/`, `${prefix}${e.name}/`)
      : [`${prefix}${e.name}`],
  );
}

/** Every shipped image is declared, and each byte copy is still the bytes it was copied as. */
function checkFirstPartyAssets(): string[] {
  const errors: string[] = [];
  const declared = new Set<string>([...PACKAGE_IMAGES, ...FIRST_PARTY_ASSETS.map((a) => a.file)]);
  for (const file of shippedFiles(DIST).filter((f) => IMAGE.test(f))) {
    if (!declared.has(file)) errors.push(`${file}: shipped image with no declared source`);
  }
  for (const asset of FIRST_PARTY_ASSETS) {
    if (!existsSync(`${DIST}${asset.file}`)) {
      errors.push(`${asset.file}: declared but not shipped`);
      continue;
    }
    if ('sha256' in asset) {
      const sha = createHash('sha256')
        .update(readFileSync(`${DIST}${asset.file}`))
        .digest('hex');
      if (sha !== asset.sha256) errors.push(`${asset.file}: bytes changed from the declared copy`);
    }
  }
  return errors;
}

const fromTools = createRequire(`${ROOT}tools/package.json`);
const fromWeb = createRequire(`${WEB}package.json`);

export function writeLicenses(): string[] {
  const errors: string[] = checkFirstPartyAssets();
  const provenance = JSON.parse(readFileSync(`${EVIDENCE}provenance.json`, 'utf8')) as Provenance;
  const packages = new Map<string, string>();
  for (const chunk of provenance.chunks) {
    for (const id of chunk.modules) {
      const name = packageOf(id);
      const dir = packageDirOf(id);
      if (name && dir) packages.set(name, dir);
    }
  }
  const sections = [
    'EFS web client',
    'Original EFS software is licensed under the MIT License below. This license covers the',
    'software only; it does not license content you read or publish through EFS. The',
    'third-party components that follow keep their own licenses.',
    '',
    readFileSync(`${ROOT}LICENSE`, 'utf8').trim(),
    '',
    "The EFS logo and favicons are the EFS project's own marks, not third-party assets:",
    ...FIRST_PARTY_ASSETS.map((a) => `  ${a.file}: from ${a.source}`),
  ];
  for (const [name, dir] of [...packages].sort(([a], [b]) => a.localeCompare(b))) {
    const meta = JSON.parse(readFileSync(`${dir}package.json`, 'utf8')) as {
      version: string;
      license?: string;
    };
    const license = meta.license ?? 'UNKNOWN';
    if (!ALLOWED.has(license)) errors.push(`${name}: license ${license} is not on the allowlist`);
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
    if (!file || !existsSync(`${dir}${file}`)) errors.push(`${name}: no license file in package`);
    const notice = readdirSync(dir).find((f) => /^notice(\.|$)/i.test(f));
    sections.push(
      '',
      '-'.repeat(72),
      `${name}@${meta.version} (${license})`,
      '',
      file ? readFileSync(`${dir}${file}`, 'utf8').trim() : '(license text missing)',
      ...(notice ? ['', 'NOTICE:', readFileSync(`${dir}${notice}`, 'utf8').trim()] : []),
    );
  }
  for (const asset of ASSET_PACKAGES) {
    const dir = `${dirname((asset.from === 'web' ? fromWeb : fromTools).resolve(`${asset.name}/package.json`))}/`;
    const meta = JSON.parse(readFileSync(`${dir}package.json`, 'utf8')) as {
      version: string;
      license?: string;
    };
    if (meta.license !== asset.license) {
      errors.push(`${asset.name}: license changed to ${meta.license}; review ASSET_PACKAGES`);
    }
    const file = readdirSync(dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
    if (!file) errors.push(`${asset.name}: no license file in package`);
    sections.push(
      '',
      '-'.repeat(72),
      `${asset.name}@${meta.version} (${meta.license}) - assets: ${asset.ships}`,
      '',
      file ? readFileSync(`${dir}${file}`, 'utf8').trim() : '(license text missing)',
    );
  }
  const scripts = shippedFiles(DIST).filter((f) => /\.m?js$/.test(f));
  errors.push(...checkEmbedded(scripts, (f) => readFileSync(`${DIST}${f}`, 'utf8')));
  for (const embedded of EMBEDDED) {
    if (!ALLOWED.has(embedded.license))
      errors.push(`${embedded.name}: license ${embedded.license} is not on the allowlist`);
    sections.push(
      '',
      '-'.repeat(72),
      `${embedded.name}@${embedded.version} (${embedded.license}) - bundled inside ${embedded.in}'s shipped files`,
      '',
      embedded.text,
    );
  }
  writeFileSync(`${DIST}THIRD_PARTY_LICENSES.txt`, `${sections.join('\n')}\n`);
  return errors;
}
