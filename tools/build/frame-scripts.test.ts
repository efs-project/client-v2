import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { checkFrameScripts, FRAME_SCRIPTS, packageDir, stringEvalErrors } from './frame-scripts.ts';

const LIB = 'assets/pdf.min-abc123.mjs';
const WORKER = 'assets/pdf.worker.min-def456.mjs';
const RENDERER = 'assets/pdf.renderer.min-ghi789.mjs';
// Each with core-js's one known global fallback, as the legacy files have it.
const CORE_JS = 'var g=globalThis||Function("return this")();';
const bytes: Record<string, Buffer> = {
  [LIB]: Buffer.from(`${CORE_JS}export const lib = 1;`),
  [WORKER]: Buffer.from(`${CORE_JS}export const worker = 2;`),
  [RENDERER]: Buffer.from(`${CORE_JS}export const renderer = 3;`),
};
const source = (_pkg: string, file: string) =>
  file.endsWith('worker.min.mjs')
    ? (bytes[WORKER] as Buffer)
    : file.endsWith('renderer.min.mjs')
      ? (bytes[RENDERER] as Buffer)
      : (bytes[LIB] as Buffer);
const check = (files: string[], read = (f: string) => bytes[f] ?? Buffer.from('')) =>
  checkFrameScripts(files, read, source);

it("accounts for pdf.js's three files, byte for byte against the package", () => {
  expect(check(['index.html', LIB, WORKER, RENDERER, 'assets/x.js'])).toEqual([]);
  // The renderer (issue 131) is declared like the others: missing, it fails.
  expect(check([LIB, WORKER])).toHaveLength(1);
});

it('fails an unknown .mjs, a missing or doubled file, changed bytes, or one more string-eval form', () => {
  expect(check([LIB, WORKER, RENDERER, 'assets/other.mjs'])).toHaveLength(1);
  expect(check([LIB, RENDERER])).toHaveLength(1);
  expect(check([LIB, WORKER, RENDERER, 'assets/pdf.min-zzz.mjs'])).not.toEqual([]);
  expect(
    check([LIB, WORKER, RENDERER], (f) =>
      f === RENDERER ? Buffer.from('changed') : (bytes[f] as Buffer),
    ),
  ).not.toEqual([]);
  expect(
    check([LIB, WORKER, RENDERER], (f) =>
      f === LIB ? Buffer.from('changed') : (bytes[f] as Buffer),
    ),
  ).not.toEqual([]);
  // The package itself grows one (the bytes still match it): the tripwire, not the byte check.
  const grown = (code: string) => (f: string) =>
    f === LIB ? Buffer.from(`${bytes[LIB]}${code}`) : (bytes[f] as Buffer);
  const sourceOf = (code: string) => (_p: string, file: string) =>
    file.endsWith('min.mjs') && file !== 'legacy/build/pdf.min.mjs'
      ? source(_p, file)
      : Buffer.from(`${bytes[LIB]}${code}`);
  for (const code of [
    'eval("1")',
    'x = new Function ("a")',
    'Function("return 2")()',
    'globalThis["eval"]("1")',
    "self['Function']('a')",
    '(()=>{}).constructor("return 1")',
    'Object.getPrototypeOf(async function(){}).AsyncFunction',
    'setTimeout("alert(1)", 0)',
    'execScript("1")',
  ]) {
    const errors = checkFrameScripts([LIB, WORKER, RENDERER], grown(code), sourceOf(code));
    expect(errors.length, code).toBeGreaterThan(0);
    for (const error of errors)
      expect(error, code).toMatch(/^assets\/pdf\.min-abc123\.mjs: \d+ of .+ \(string to code\)/);
  }
});

it('allows exactly the known count of each form: one more fails, one fewer fails', () => {
  const known = { 'Function(': 1 } as const;
  expect(stringEvalErrors('Function("return this")()', known)).toEqual([]);
  expect(stringEvalErrors('Function("return this")();Function("x")', known)).toEqual([
    '2 of Function( (string to code), where 1 are known',
  ]);
  expect(stringEvalErrors('nothing here', known)).toEqual([
    '0 of Function( (string to code), where 1 are known',
  ]);
  // Not string to code: a PDF's /Function key, a shading's name, typeof checks.
  expect(
    stringEvalErrors(
      'd.getRaw("Function");new FunctionBasedShading();typeof f=="function";evaluate(x)',
    ),
  ).toEqual([]);
});

it("the shipped pdf.js files (pdf.js's legacy build) hold exactly core-js's one known fallback each", () => {
  for (const script of FRAME_SCRIPTS) {
    expect(script.file).toMatch(/^legacy\/build\//);
    const text = readFileSync(`${packageDir(script.package)}${script.file}`, 'utf8');
    expect(stringEvalErrors(text, script.stringEval), script.file).toEqual([]);
    expect(text.match(/\bFunction\s*\(/g), script.file).toEqual(['Function(']);
    expect(text).toContain('Function("return this")()');
  }
});
