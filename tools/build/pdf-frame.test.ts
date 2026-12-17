import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { checkPdfFrame, expectedPdfFramePolicy } from './pdf-frame.ts';
import { PLAYER_GUARD } from './player.ts';

const PAGE = readFileSync(new URL('../../apps/web/public/pdf.html', import.meta.url), 'utf8');

it('the PDF page is exactly its checked shape', () => {
  expect(checkPdfFrame(PAGE)).toEqual([]);
});

it('its policy names no network, frame or form source, refuses workers, and no eval', () => {
  const policy = expectedPdfFramePolicy(PAGE);
  const directives = new Map(
    policy.split(';').map((d) => {
      const [name = '', ...values] = d.trim().split(/\s+/);
      return [name, values.join(' ')] as const;
    }),
  );
  expect(directives.get('default-src')).toBe("'none'");
  // Named: a worker falls back to script-src (and its blob:), not to default-src.
  expect(directives.get('worker-src')).toBe("'none'");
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
  expect(directives.get('trusted-types')).toBe("'none'");
  expect(policy).not.toMatch(/https?:|'self'|\*|unsafe/);
});

it('fails a page that loosens, loads or changes anything', () => {
  const broken = [
    PAGE.replace("form-action 'none'", "form-action 'self'"),
    PAGE.replace("default-src 'none'", "default-src 'none'; connect-src https:"),
    // Without worker-src 'none' (a blob: worker would fall back to script-src), or loosened.
    PAGE.replace("worker-src 'none'; ", ''),
    PAGE.replace("worker-src 'none'", 'worker-src blob:'),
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
    PAGE.replace(
      'const pages = document',
      "document.body.innerHTML = '';\n  const pages = document",
    ),
  ];
  for (const page of broken) expect(checkPdfFrame(page)).not.toEqual([]);
});
