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
  // pdf.js's parser, from a blob: URL the page makes; named, so script-src never decides workers.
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
      "say({ type: 'efs-pdf-ready' });\n})();",
      `${PLAYER_GUARD} say({ type: 'efs-pdf-ready' });\n})();`,
    ),
    // Its worker policy accepting any URL, a second policy, or pdf.js's fake worker back.
    PAGE.replace('if (made || value !== boot) throw', 'if (made) throw'),
    PAGE.replace(
      'const pages = document',
      "trustedTypes.createPolicy('x', {});\n  const pages = document",
    ),
    PAGE.replace('worker = await start(data.worker);', 'globalThis.pdfjsWorker = 1;'),
    PAGE.replace(
      'const pages = document',
      "document.body.innerHTML = '';\n  const pages = document",
    ),
  ];
  for (const page of broken) expect(checkPdfFrame(page)).not.toEqual([]);
});
