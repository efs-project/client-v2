import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import { pinCss, pinOf } from './theme-file.ts';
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

  it('the pin CSS keeps the app value of every pinned token on :root and puts it back on trusted controls and dialogs', () => {
    const css = pinCss();
    const root = css.slice(css.indexOf(':root {'), css.indexOf('}'));
    const back = css.slice(css.indexOf(':where(.efs-area[data-efs-theme] .efs-trusted,'));
    for (const token of PINNED_TOKENS) {
      expect(root).toContain(`${pinOf(token)}: var(${token});`);
      expect(back).toContain(`${token}: var(${pinOf(token)});`);
    }
    // At zero specificity, so the app's own rules for a trusted element still win.
    expect(back).toMatch(
      /^:where\(\.efs-area\[data-efs-theme\] \.efs-trusted, \.efs-area\[data-efs-theme\] wa-dialog\) \{/,
    );
    // The trusted surface is opaque and the app's own: no theme's backdrop shows through.
    expect(css).toMatch(
      /\.efs-trusted\) \{\s*background-color: var\(--wa-color-surface-default\);\s*background-image: none;/,
    );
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
