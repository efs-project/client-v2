import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { checkPdfFrame, expectedPdfFramePolicy, PDF_WORKER_POLICY } from './pdf-frame.ts';
import { PLAYER_GUARD } from './player.ts';

const PAGE = readFileSync(new URL('../../apps/web/public/pdf.html', import.meta.url), 'utf8');

it('the PDF page is exactly its checked shape', () => {
  expect(checkPdfFrame(PAGE)).toEqual([]);
});

it('its policy names no network, frame or form source, workers only from blob:, one Trusted Types policy, and no eval', () => {
  const policy = expectedPdfFramePolicy(PAGE);
  const directives = new Map(
    policy.split(';').map((d) => {
      const [name = '', ...values] = d.trim().split(/\s+/);
      return [name, values.join(' ')] as const;
    }),
  );
  expect(directives.get('default-src')).toBe("'none'");
  // pdf.js's parser and renderer, from blob: URLs the page makes; named, so script-src never
  // decides workers.
  expect(directives.get('worker-src')).toBe('blob:');
  for (const name of [
    'connect-src',
    'frame-src',
    'child-src',
    'object-src',
    'img-src',
    'font-src',
    'media-src',
  ]) {
    expect(directives.has(name)).toBe(false);
  }
  expect(directives.get('script-src')).toMatch(/^'sha256-[A-Za-z0-9+/]+=' blob:$/);
  expect(directives.get('style-src')).toMatch(/^'sha256-[A-Za-z0-9+/]+='$/);
  expect(directives.get('require-trusted-types-for')).toBe("'script'");
  // Exactly one policy by name: no 'allow-duplicates', no default policy, no wildcard.
  expect(directives.get('trusted-types')).toBe(PDF_WORKER_POLICY);
  expect(PDF_WORKER_POLICY).toBe('efs-pdf-worker');
  expect(policy).not.toMatch(
    /https?:|data:|'self'|\*|unsafe|wasm|allow-duplicates|\bdefault\b(?!-src)/,
  );
});

it('fails a page that loosens, loads or changes anything', () => {
  const broken = [
    PAGE.replace("form-action 'none'", "form-action 'self'"),
    PAGE.replace("default-src 'none'", "default-src 'none'; connect-src https:"),
    // Without worker-src (left to script-src), or loosened.
    PAGE.replace('worker-src blob:; ', ''),
    PAGE.replace('worker-src blob:', 'worker-src blob: data:'),
    PAGE.replace('worker-src blob:', "worker-src 'self' blob:"),
    // Trusted Types loosened: duplicates, any name, or not required.
    PAGE.replace(
      `trusted-types ${PDF_WORKER_POLICY}`,
      `trusted-types ${PDF_WORKER_POLICY} 'allow-duplicates'`,
    ),
    PAGE.replace(`trusted-types ${PDF_WORKER_POLICY}`, 'trusted-types *'),
    PAGE.replace("require-trusted-types-for 'script'; ", ''),
    PAGE.replace('<script>', '<script src="x.js">'),
    PAGE.replace('</body>', '<img src="https://example.net/x.png"></body>'),
    PAGE.replace('</body>', '<script>1</script></body>'),
    PAGE.replace('<main id="pages"', '<main style="color:red" id="pages"'),
    // The script changed without its hash.
    PAGE.replace('const STEP = 4;', 'const STEP = 5;'),
    // The style changed without its hash.
    PAGE.replace('#525659', '#000000'),
    // Without its self-check, or with it after the listener.
    PAGE.replace(PLAYER_GUARD, ''),
    PAGE.replace(PLAYER_GUARD, '').replace(
      "say({ type: 'efs-pdf-ready', draws: 'worker' });\n})();",
      `${PLAYER_GUARD} say({ type: 'efs-pdf-ready', draws: 'worker' });\n})();`,
    ),
    PAGE.replace(
      'const pages = document',
      "document.body.innerHTML = '';\n  const pages = document",
    ),
  ];
  for (const page of broken) {
    expect(page).not.toBe(PAGE);
    expect(checkPdfFrame(page)).not.toEqual([]);
  }
});

// The page with its policy's hash made to match its script again: so each change below fails on
// its own rule, not on the hash alone.
const rehashed = (page: string) =>
  page.replace(
    /(http-equiv="Content-Security-Policy" content=")[^"]*/,
    `$1${expectedPdfFramePolicy(page)}`,
  );

it('fails a page that loosens its workers or drops a guard, even with its hash made to match (issue 131)', () => {
  const broken = [
    // Its worker policy accepting any URL, a URL more than once, a third BOOT, or a second policy.
    PAGE.replace('if (!unused.delete(value)) throw', 'if (!unused.has(value)) throw'),
    PAGE.replace('const boots = [boot(), boot()];', 'const boots = [boot(), boot(), boot()];'),
    PAGE.replace(
      'const pages = document',
      "trustedTypes.createPolicy('x', {});\n  const pages = document",
    ),
    // The policy made after a worker starts.
    PAGE.replace(
      'const unused = new Set(boots);',
      'const unused = new Set(boots); start(boots[0], data.lib);',
    ),
    // pdf.js's fake worker, a worker URL of its own, or worker rendering turned off.
    PAGE.replace(
      'const pdfjs = await load(data.lib);',
      'globalThis.pdfjsWorker = 1; const pdfjs = await load(data.lib);',
    ),
    PAGE.replace(
      'pdfjs.GlobalWorkerOptions.rendererPorts = [renderer];',
      "pdfjs.GlobalWorkerOptions.rendererSrc = 'x';",
    ),
    PAGE.replace(
      'pdfjs.GlobalWorkerOptions.rendererPorts = [renderer];',
      'pdfjs.GlobalWorkerOptions.rendererPorts = [renderer]; pdfjs.GlobalWorkerOptions.workerPort = parser;',
    ),
    PAGE.replace('enableXfa: false,', 'enableXfa: false, disableWorkerRendering: true,'),
    // A guard gone: the fallback let through, a frame's bitmap unchecked, a draw with no frame
    // taken as drawn or as its page's failure alone, the renderer's errors ignored, or a ready that no longer says it.
    PAGE.replace('if (!task.isWorkerRendering) refuse();', ''),
    PAGE.replace(
      'task.onContinue = (go) => (task.isWorkerRendering && !failed ? go() : refuse());',
      'task.onContinue = (go) => go();',
    ),
    PAGE.replace('!(frame.bitmap instanceof ImageBitmap)', 'false'),
    PAGE.replace('if (draw.frames === 0) return fail();', ''),
    PAGE.replace(
      'if (draw.frames === 0) return fail();',
      'if (draw.frames === 0) return broken(canvas);',
    ),
    PAGE.replace("renderer.addEventListener('error', fail);", ''),
    PAGE.replace("renderer.addEventListener('messageerror', fail);", ''),
    PAGE.replace(
      "say({ type: 'efs-pdf-ready', draws: 'worker' });",
      "say({ type: 'efs-pdf-ready' });",
    ),
  ];
  for (const page of broken) {
    expect(page).not.toBe(PAGE);
    expect(checkPdfFrame(rehashed(page))).not.toEqual([]);
  }
  // And the page itself, rehashed, still passes: the rehash changes nothing else.
  expect(checkPdfFrame(rehashed(PAGE))).toEqual([]);
});
