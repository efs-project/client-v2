import { expect, it } from 'vitest';
import { checkEmbedded } from './licenses.ts';

const MARKER =
  'copyright:"© 2013–2025 Denis Pushkarev (zloirock.ru), 2025–2026 CoreJS Company (core-js.io). All rights reserved."';
const coreJs = (version: string, marker = MARKER) =>
  `r="__core-js_shared__";(s.versions||(s.versions=[])).push({version:"${version}",mode:"global",${marker}})`;
const LIB = 'assets/pdf.min-abc.mjs';
const WORKER = 'assets/pdf.worker.min-def.mjs';
const run = (files: Record<string, string>) =>
  checkEmbedded(Object.keys(files), (f) => files[f] ?? '');

it('accepts core-js where it is declared, at its version and copyright', () => {
  expect(run({ [LIB]: coreJs('3.51.0'), [WORKER]: coreJs('3.51.0'), 'assets/x.js': 'x' })).toEqual(
    [],
  );
});

it('fails core-js of another version or copyright, core-js anywhere else, or none shipped', () => {
  expect(run({ [LIB]: coreJs('3.52.0'), [WORKER]: coreJs('3.51.0') })).toHaveLength(1);
  expect(
    run({ [LIB]: coreJs('3.51.0', 'copyright:"someone else"'), [WORKER]: coreJs('3.51.0') }),
  ).not.toEqual([]);
  expect(run({ [LIB]: coreJs('3.51.0'), 'assets/index-x.js': coreJs('3.51.0') })).toEqual([
    'assets/index-x.js: carries core-js, which is not declared in EMBEDDED',
  ]);
  expect(run({ [LIB]: 'no polyfills', [WORKER]: 'none' })).toEqual([
    'core-js: declared in EMBEDDED but not shipped',
  ]);
});
