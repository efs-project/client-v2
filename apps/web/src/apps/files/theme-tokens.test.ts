import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { pinCss, pinOf, TRUSTED_THEMED } from './theme-file.ts';
import {
  FONT_STACKS,
  PINNED_TOKENS,
  REQUIRED_TOKENS,
  SCALE_BOUNDS,
  THEME_TOKENS,
} from './theme-tokens.ts';

/** Every custom property Web Awesome's installed default theme declares. */
function installedThemeTokens(): string[] {
  const require = createRequire(import.meta.url);
  const css = readFileSync(
    require.resolve('@awesome.me/webawesome/dist/styles/themes/default.css'),
    'utf8',
  );
  return [...new Set([...css.matchAll(/(--wa-[a-z0-9-]+)\s*:/g)].map((m) => m[1] as string))];
}

describe('the theme allowlist and the pin read one list', () => {
  it('the pin puts back every token a theme may set', () => {
    for (const token of THEME_TOKENS.keys()) expect(PINNED_TOKENS).toContain(token);
  });

  it("the pin puts back every token Web Awesome's theme declares (so every token the area re-derives)", () => {
    const installed = installedThemeTokens();
    expect(installed.length).toBeGreaterThan(100);
    for (const token of installed) expect(PINNED_TOKENS).toContain(token);
  });

  it('the pin keeps every app value on :root, puts all of them back on dialogs, and on a trusted block all but its colours, font families and corners', () => {
    const css = pinCss();
    const block = (head: string) => {
      const at = css.indexOf(head);
      expect(at, head).toBeGreaterThanOrEqual(0);
      return css.slice(at, css.indexOf('}', at));
    };
    const root = block(':root {');
    const dialog = block(':where(.efs-area[data-efs-theme] wa-dialog) {');
    const trusted = block(':where(.efs-area[data-efs-theme] .efs-trusted) {');
    for (const token of PINNED_TOKENS) {
      expect(root).toContain(`${pinOf(token)}: var(${token});`);
      // Dialogs: exactly the app's, as before.
      expect(dialog).toContain(`${token}: var(${pinOf(token)});`);
      const backOnTrusted = trusted.includes(`${token}: var(${pinOf(token)});`);
      expect(backOnTrusted, token).toBe(!TRUSTED_THEMED(token));
    }
    // The scales that size a trusted block and draw its edges are always the app's: the floor is
    // computed on colours, and a theme's 0 border width or `none` style would erase an outline.
    for (const token of [
      '--wa-font-size-scale',
      '--wa-font-size-s',
      '--wa-space-scale',
      '--wa-border-width-scale',
      '--wa-border-width-s',
      '--wa-border-style',
      '--wa-form-control-border-style',
      '--wa-font-weight-body',
      '--wa-line-height-normal',
    ])
      expect(TRUSTED_THEMED(token), token).toBe(false);
    for (const token of [
      '--wa-color-surface-default',
      '--wa-color-text-normal',
      '--wa-font-family-body',
      '--wa-border-radius-s',
    ])
      expect(TRUSTED_THEMED(token), token).toBe(true);
    // The trusted surface is opaque, the theme's own surface colour: never an image.
    expect(trusted).toMatch(
      /background-color: var\(--wa-color-surface-default\);\s*background-image: none;/,
    );
  });

  it("the gate's marks never take a role colour in a themed area: Test and verified humans differ by their words", () => {
    const css = pinCss();
    const mark = css.slice(css.indexOf('.efs-area[data-efs-theme] .efs-poll-mark {'));
    expect(mark).toMatch(
      /^\.efs-area\[data-efs-theme\] \.efs-poll-mark \{\s*color: inherit;\s*border-color: currentColor;/,
    );
    expect(mark).not.toMatch(/warning|success|danger/);
    // Their words are the client's (a theme can't write text: no content token), and differ.
    const en = JSON.parse(
      readFileSync(new URL('../../ui/messages/en.json', import.meta.url), 'utf8'),
    ) as Record<string, string>;
    const words = [
      'files.poll.mark.test',
      'files.poll.mark.verified',
      'files.poll.mark.custom',
    ].map((id) => en[id]);
    expect(new Set(words).size).toBe(3);
    for (const w of words) expect(w).toBeTruthy();
  });

  it('every token a theme may set is a Web Awesome theming token', () => {
    for (const token of THEME_TOKENS.keys()) expect(token).toMatch(/^--wa-[a-z0-9-]+$/);
    for (const token of REQUIRED_TOKENS) expect(THEME_TOKENS.get(token)).toBe('color');
    for (const token of Object.keys(SCALE_BOUNDS)) expect(THEME_TOKENS.get(token)).toBe('scale');
  });

  it('names no token that writes text or reaches outside (content, url, required marks)', () => {
    for (const token of THEME_TOKENS.keys()) {
      expect(token).not.toMatch(/image|url|icon|required|decoration|transform/);
      expect(token.endsWith('-content')).toBe(false);
    }
    // Overlays sit behind dialogs, which keep the app's look: not a theme's.
    expect(THEME_TOKENS.has('--wa-color-overlay-modal')).toBe(false);
  });

  it('font stacks are system fonts only', () => {
    for (const stack of Object.values(FONT_STACKS)) expect(stack).not.toMatch(/url|\(|;|\{/);
  });
});
