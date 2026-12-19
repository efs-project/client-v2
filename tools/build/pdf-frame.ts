// The PDF page (apps/web/public/pdf.html) is shipped as written, so its shape is checked here, in
// unit tests and again on the built copy: its exact policy, set before anything else, with the
// hashes of its one inline script and one inline style; its self-check first; nothing it loads
// (docs/design/untrusted-previews.md, "PDF in the sealed viewer").

import { createHash } from 'node:crypto';
import { PDF_SANDBOX } from '../../apps/web/src/apps/files/pdf-model.ts';
import { PLAYER_GUARD } from './player.ts';

const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text).digest('base64')}'`;

const SCRIPT = /<script>([\s\S]*?)<\/script>/;
const STYLE = /<style>([\s\S]*?)<\/style>/;

/** The one Trusted Types policy pdf.html may make: it names its two workers' URLs, and nothing else. */
export const PDF_WORKER_POLICY = 'efs-pdf-worker';

/**
 * The PDF page's policy, for a page whose one inline script and one inline style are `script` and
 * `style`. Every other fetch directive falls back to default-src 'none': no connect, frame,
 * image, font or media source, so no network of any kind. worker-src blob: is pdf.js's parser and
 * its renderer, each started as a real worker from a blob: URL the page makes (issue 131); a worker
 * from a blob: URL keeps this policy, so it has no network either. worker-src
 * is named, not left to fall back to script-src, so the scripts' sources never decide workers.
 * Scripts: that one inline script by its hash, and modules from blob: URLs (pdf.js, handed in as
 * Blobs and imported from URLs this page makes; an opaque origin can't load the app's own module
 * files, they'd be cross-origin). No 'unsafe-eval': a string turned into code is refused here, in
 * the page and its worker (tests/e2e/pdf-policy.spec.ts); tools/build/frame-scripts.ts counts the
 * known forms in pdf.js (core-js's one fallback in each legacy file). No 'unsafe-inline', no
 * 'wasm-unsafe-eval'. Trusted Types
 * required, with exactly one policy allowed, PDF_WORKER_POLICY (no duplicates, no default): the
 * page makes it before either worker starts and before pdf.js runs, and it accepts only the two
 * blob: URLs the page made of its first script, each once. Nothing here writes HTML.
 */
export function pdfFramePolicy(script: string, style: string): string {
  return [
    "default-src 'none'",
    'worker-src blob:',
    `script-src ${sha256(script)} blob:`,
    `style-src ${sha256(style)}`,
    "base-uri 'none'",
    "form-action 'none'",
    "require-trusted-types-for 'script'",
    `trusted-types ${PDF_WORKER_POLICY}`,
  ].join('; ');
}

/** The policy `html` must carry: its own script's and style's hashes in pdfFramePolicy. */
export function expectedPdfFramePolicy(html: string): string {
  return pdfFramePolicy(html.match(SCRIPT)?.[1] ?? '', html.match(STYLE)?.[1] ?? '');
}

export function checkPdfFrame(html: string): string[] {
  const errors: string[] = [];
  const metas = [
    ...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/g),
  ];
  if (metas.length !== 1 || metas[0]?.[1] !== expectedPdfFramePolicy(html))
    errors.push(
      `pdf.html: its meta policy is not exactly pdfFramePolicy (expected: ${expectedPdfFramePolicy(html)})`,
    );
  const scripts = [...html.matchAll(/<script\b([^>]*)>/g)];
  if (scripts.length !== 1 || scripts[0]?.[1] !== '')
    errors.push('pdf.html: not exactly one inline <script> with no attributes');
  const styles = [...html.matchAll(/<style\b([^>]*)>/g)];
  if (styles.length !== 1 || styles[0]?.[1] !== '')
    errors.push('pdf.html: not exactly one inline <style> with no attributes');
  if ((metas[0]?.index ?? Number.POSITIVE_INFINITY) > (styles[0]?.index ?? 0))
    errors.push('pdf.html: the policy must come before the style and the script');
  // In markup (the script's own text aside): any attribute that loads or links, or styles inline.
  const markup = html.replace(/<script>[\s\S]*?<\/script>/g, '<script></script>');
  if (/<[^>]*\s(src|href|action|srcset|poster|data|background|style)\s*=/i.test(markup))
    errors.push('pdf.html: loads, links or styles something in markup (src, href, style…)');
  // It refuses to act unless sandboxed (an opaque origin) and framed: its first statement.
  const body = (html.match(SCRIPT)?.[1] ?? '')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!body.startsWith(`(() => { 'use strict'; ${PLAYER_GUARD}`))
    errors.push("pdf.html: the self-check (opaque origin, framed) isn't its first statement");
  // It frames nothing, opens nothing and evaluates nothing of its own.
  if (/createElement\(\s*['"](iframe|script|a|form|object|embed)['"]/.test(html))
    errors.push('pdf.html: makes a frame, script, link, form or object');
  if (/\beval\(|new Function\b|innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(html))
    errors.push('pdf.html: evaluates or writes HTML');
  if (/allow-same-origin|allow-top-navigation|allow-popups|allow-forms|allow-modals/.test(html))
    errors.push('pdf.html: names a sandbox permission it must never grant');
  // Its one Trusted Types policy: made once, by that name, before either worker starts, accepting
  // only the page's two BOOT URLs, each once (issue 131: the parser and the renderer), for the one
  // `new Worker(` in start().
  const script = html.match(SCRIPT)?.[1] ?? '';
  const made = script.indexOf('createPolicy(WORKER_POLICY,');
  if (
    (script.match(/createPolicy\(/g) ?? []).length !== 1 ||
    !script.includes(`const WORKER_POLICY = '${PDF_WORKER_POLICY}';`) ||
    made < 0 ||
    !script.includes('const boots = [boot(), boot()];') ||
    !script.includes(
      "const boot = () => URL.createObjectURL(new Blob([BOOT], { type: 'text/javascript' }));",
    ) ||
    !script.includes('const unused = new Set(boots);') ||
    !script.includes('if (!unused.delete(value)) throw new TypeError(') ||
    (script.match(/new Worker\(/g) ?? []).length !== 1 ||
    !script.includes('const worker = new Worker(policy ? policy.createScriptURL(url) : url);') ||
    (script.match(/\bstart\(boots\[[01]\], /g) ?? []).length !== 2 ||
    made > script.indexOf('start(boots[0], ')
  )
    errors.push(
      `pdf.html: not exactly one Trusted Types policy, ${PDF_WORKER_POLICY}, made before its two workers start, accepting only their two BOOT URLs, each once`,
    );
  // Neither worker ever falls back to this page's thread: no fake worker for the parser, and the
  // renderer handed to pdf.js as its one port (rendererPorts, the only GlobalWorkerOptions field
  // set), with no worker URL of pdf.js's own and worker rendering never turned off.
  if (
    /pdfjsWorker|workerSrc|workerPort|rendererSrc|disableWorkerRendering/.test(body) ||
    (body.match(/GlobalWorkerOptions/g) ?? []).length !== 1 ||
    !body.includes('pdfjs.GlobalWorkerOptions.rendererPorts = [renderer];')
  )
    errors.push(
      "pdf.html: sets up pdf.js's fake worker, a worker URL of pdf.js's own, or anything on GlobalWorkerOptions but rendererPorts = [renderer]",
    );
  // The guards (docs/design/pdf-worker-drawing.md): no operator of the file on this page's thread
  // (isWorkerRendering, at once and at every onContinue), every frame's bitmap checked, a draw
  // with no frame failing the whole file (never only its page), and a ready that says it draws in a worker (the app requires it).
  for (const [part, what] of [
    ['if (!task.isWorkerRendering) refuse();', 'checks isWorkerRendering at once'],
    [
      'task.onContinue = (go) => (task.isWorkerRendering && !failed ? go() : refuse());',
      'guards every onContinue',
    ],
    ['!(frame.bitmap instanceof ImageBitmap)', "checks each frame's bitmap"],
    ["renderer.addEventListener('error', fail);", "fails on the renderer's error"],
    ["renderer.addEventListener('messageerror', fail);", "fails on the renderer's messageerror"],
    ['if (draw.frames === 0) return fail();', 'fails the file for a draw with no frame'],
    ["say({ type: 'efs-pdf-ready', draws: 'worker' });", 'says it draws in a worker'],
  ] as const) {
    if (!body.includes(part)) errors.push(`pdf.html: no longer ${what}`);
  }
  if (PDF_SANDBOX !== 'allow-scripts') errors.push('PDF_SANDBOX is not exactly allow-scripts');
  return errors;
}
