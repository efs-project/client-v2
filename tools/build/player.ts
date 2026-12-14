// The game player page (apps/web/public/player.html) is shipped as written, so its shape is checked
// here, in unit tests and again on the built copy: its exact policy, set before anything else, one
// inline script of its own, and nothing it loads (docs/design/game-player.md).

import { PLAYER_SANDBOX } from '../../apps/web/src/apps/files/game-model.ts';

/**
 * The player's policy, which the game's srcdoc frame inherits. Every fetch directive falls back to
 * default-src 'none' (connect, frames, workers, objects, manifests); inline script and style run;
 * pictures, media and fonts only from data: and blob:. 'unsafe-eval': some packed games (Tiny
 * Yurts) start with eval, and in an opaque, network-less document that already runs inline script
 * it grants nothing more (PM, 2026-12-14). Never in the app's own policy.
 */
export const PLAYER_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline' 'unsafe-eval'",
  "style-src 'unsafe-inline'",
  'img-src data: blob:',
  'media-src data: blob:',
  'font-src data: blob:',
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/**
 * The player's first act: nothing at all unless its origin is opaque (it was framed sandboxed, with
 * no same-origin permission) and it has a parent. A meta policy can carry neither frame-ancestors
 * nor sandbox, so the page checks for itself; any site could otherwise frame it unsandboxed from
 * the player's address and run its own HTML as that address.
 */
export const PLAYER_GUARD = "if (self.origin !== 'null' || window.parent === window) return;";

export function checkPlayer(html: string): string[] {
  const errors: string[] = [];
  const metas = [
    ...html.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)">/g),
  ];
  if (metas.length !== 1 || metas[0]?.[1] !== PLAYER_CSP)
    errors.push('player.html: its meta policy is not exactly PLAYER_CSP');
  const scripts = [...html.matchAll(/<script\b([^>]*)>/g)];
  if (scripts.length !== 1 || scripts[0]?.[1] !== '')
    errors.push('player.html: not exactly one inline <script> with no attributes');
  if ((metas[0]?.index ?? Number.POSITIVE_INFINITY) > (scripts[0]?.index ?? 0))
    errors.push('player.html: the policy must come before the script');
  // In markup (the script's own text aside): any attribute that loads or links.
  const markup = html.replace(/<script>[\s\S]*?<\/script>/g, '<script></script>');
  if (/<[^>]*\s(src|href|action|srcset|poster|data|background)\s*=/i.test(markup))
    errors.push('player.html: loads or links something (src, href, action…)');
  // It refuses to act unless sandboxed (an opaque origin) and framed, before it listens or speaks.
  // Its first statement: before any declaration, listener or message, comments aside.
  const body = (html.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? '')
    .replace(/\/\/[^\n]*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!body.startsWith(`(() => { 'use strict'; ${PLAYER_GUARD}`))
    errors.push("player.html: the self-check (opaque origin, framed) isn't its first statement");
  if (!html.includes(`frame.setAttribute('sandbox', '${PLAYER_SANDBOX}')`))
    errors.push("player.html: the game frame's sandbox is not PLAYER_SANDBOX");
  if (/allow-same-origin|allow-top-navigation|allow-popups|allow-forms|allow-modals/.test(html))
    errors.push('player.html: names a sandbox permission it must never grant');
  return errors;
}
