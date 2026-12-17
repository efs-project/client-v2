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
      'build/pdf.min.mjs and build/pdf.worker.min.mjs, unchanged, as assets/*.mjs, run only in the sealed PDF page (tools/build/frame-scripts.ts)',
    from: 'web',
  },
] as const;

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
  writeFileSync(`${DIST}THIRD_PARTY_LICENSES.txt`, `${sections.join('\n')}\n`);
  return errors;
}
