import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { PLAYER_SANDBOX } from '../../apps/web/src/apps/files/game-model.ts';
import { checkPlayer, PLAYER_CSP, PLAYER_GUARD } from './player.ts';

const PLAYER = readFileSync(new URL('../../apps/web/public/player.html', import.meta.url), 'utf8');

it('the game player page is exactly its checked shape', () => {
  expect(checkPlayer(PLAYER)).toEqual([]);
});

it('its policy names no network, frame or form source', () => {
  const directives = new Map(
    PLAYER_CSP.split(';').map((d) => {
      const [name = '', ...values] = d.trim().split(/\s+/);
      return [name, values.join(' ')] as const;
    }),
  );
  expect(directives.get('default-src')).toBe("'none'");
  for (const name of ['connect-src', 'frame-src', 'child-src', 'worker-src', 'object-src']) {
    expect(directives.has(name)).toBe(false);
  }
  expect(directives.get('form-action')).toBe("'none'");
  expect(directives.get('base-uri')).toBe("'none'");
  expect(PLAYER_CSP).not.toMatch(/https?:|'self'|\*/);
});

it('fails a page that loosens or loads anything', () => {
  const broken = [
    PLAYER.replace("form-action 'none'", "form-action 'self'"),
    PLAYER.replace('<script>', '<script src="x.js">'),
    PLAYER.replace('</body>', '<img src="https://example.net/x.png"></body>'),
    PLAYER.replace("'allow-scripts allow-pointer-lock'", "'allow-scripts allow-same-origin'"),
    PLAYER.replace('</body>', '<script>1</script></body>'),
    // Without its self-check, or with it after the listener.
    PLAYER.replace(PLAYER_GUARD, ''),
    PLAYER.replace(PLAYER_GUARD, '').replace(
      'parent.postMessage(',
      `${PLAYER_GUARD}parent.postMessage(`,
    ),
  ];
  for (const page of broken) expect(checkPlayer(page)).not.toEqual([]);
});

it("pins both frames' sandbox exactly: the app's player frame and the player's game frame", () => {
  // The app frames the player with PLAYER_SANDBOX (game-view.ts); the player frames the game with
  // the same string, written out in player.html. Never allow-same-origin in either.
  expect(PLAYER_SANDBOX).toBe('allow-scripts allow-pointer-lock');
  expect(PLAYER).toContain("frame.setAttribute('sandbox', 'allow-scripts allow-pointer-lock');");
  expect(PLAYER.match(/setAttribute\('sandbox'/g)).toHaveLength(1);
  const view = readFileSync(
    new URL('../../apps/web/src/apps/files/game-view.ts', import.meta.url),
    'utf8',
  );
  expect(view.match(/sandbox=\$\{PLAYER_SANDBOX\}/g)).toHaveLength(1);
  expect(view).not.toMatch(/allow-same-origin/);
});

it('refuses to act unless sandboxed and framed, before anything else', () => {
  const script = PLAYER.slice(PLAYER.indexOf('<script>'));
  expect(script.indexOf(PLAYER_GUARD)).toBeGreaterThan(0);
  for (const later of ['let taken', 'function environment', 'addEventListener(', 'postMessage(']) {
    expect(script.indexOf(PLAYER_GUARD), later).toBeLessThan(script.indexOf(later));
  }
});
