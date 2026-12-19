// Scripts the build ships that never run in the app's page: pdf.js's three files (its library, its
// parser and its renderer, issue 131), emitted unchanged
// by Vite as hashed `.mjs` assets (apps/web/src/apps/files/pdf-sources.ts imports their URLs) and
// fetched only to be handed, as Blobs, to the sealed PDF page (apps/web/public/pdf.html), which
// imports them there, in an opaque origin with no network (docs/design/untrusted-previews.md).
// They are not chunks, so module provenance can't account for them: each is accounted for here
// instead, byte for byte against the pinned package, and the build fails on any other `.mjs`.
// They are pdf.js's legacy build (issue 164): its standard build runs only from Chrome 145, Firefox
// 144 and Safari 26.2; the legacy one carries Babel's output and core-js's polyfills.

import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { DIST, WEB } from './paths.ts';

/**
 * Every way a script can turn a string into code that this tripwire looks for. pdf.html's policy
 * (no 'unsafe-eval', kept by its blob: worker) is what refuses them at run time
 * (tests/e2e/pdf-policy.spec.ts, in the page and in its worker); this only makes a new one in
 * pdf.js fail the build, so someone reads it.
 */
export const STRING_EVAL = [
  { form: 'eval', re: /\beval\b/g },
  // `new Function(` and a bare `Function(` call alike.
  { form: 'Function(', re: /\bFunction\s*\(/g },
  { form: "['eval'] or ['Function']", re: /\[\s*(['"`])(?:eval|Function)\1\s*\]/g },
  { form: 'a constructor called with a string', re: /\.constructor\s*\(\s*['"`]/g },
  {
    form: 'GeneratorFunction or AsyncFunction',
    re: /\b(?:GeneratorFunction|AsyncFunction|AsyncGeneratorFunction)\b/g,
  },
  { form: 'a string timer', re: /\bset(?:Timeout|Interval|Immediate)\s*\(\s*['"`]/g },
  { form: 'execScript', re: /\bexecScript\b/g },
] as const;

type EvalForm = (typeof STRING_EVAL)[number]['form'];

/**
 * core-js's fallback for finding the global object, `Function("return this")()`, once in each
 * legacy file: reached only where `globalThis`, `window`, `self` and `this` all fail (no browser
 * we serve), and refused there by the policy if it were.
 */
const CORE_JS_GLOBAL = { 'Function(': 1 } as const;

/** Each shipped frame script: the package file it is, unchanged, and its known string-eval forms. */
export const FRAME_SCRIPTS: readonly {
  readonly package: string;
  readonly file: string;
  readonly shipped: RegExp;
  readonly stringEval: Partial<Record<EvalForm, number>>;
}[] = [
  {
    package: 'pdfjs-dist',
    file: 'legacy/build/pdf.min.mjs',
    shipped: /^assets\/pdf\.min-[\w-]+\.mjs$/,
    stringEval: CORE_JS_GLOBAL,
  },
  {
    package: 'pdfjs-dist',
    file: 'legacy/build/pdf.worker.min.mjs',
    shipped: /^assets\/pdf\.worker\.min-[\w-]+\.mjs$/,
    stringEval: CORE_JS_GLOBAL,
  },
  {
    package: 'pdfjs-dist',
    file: 'legacy/build/pdf.renderer.min.mjs',
    shipped: /^assets\/pdf\.renderer\.min-[\w-]+\.mjs$/,
    stringEval: CORE_JS_GLOBAL,
  },
];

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
 * Each string-eval form in `text` whose count is not `known`'s (none, unless listed): the
 * tripwire for a pdf.js, or a core-js inside it, that grows one more.
 */
export function stringEvalErrors(
  text: string,
  known: Partial<Record<EvalForm, number>> = {},
): string[] {
  return STRING_EVAL.flatMap(({ form, re }) => {
    const count = text.match(re)?.length ?? 0;
    const allowed = known[form] ?? 0;
    return count === allowed
      ? []
      : [`${count} of ${form} (string to code), where ${allowed} are known`];
  });
}

/**
 * Every `.mjs` in `files` is exactly one declared frame script's package bytes, each declared one is
 * shipped once, and none has a string-eval form beyond its known count (pdf.html's policy has no
 * 'unsafe-eval'; this is the tripwire for a pdf.js that grows one).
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
    for (const error of stringEvalErrors(bytes.toString('utf8'), script.stringEval))
      errors.push(`${shipped[0]}: ${error}`);
  }
  return errors;
}
