// Data drawn into a dir="auto" element goes through one of the shown-text helpers (safe text,
// PM 2026-12-13; ui/visible-text.ts): visible(labelParts(…)) for a name, visible(freeParts(…)) for
// free text, tRich(…) for a sentence holding either. Drawn raw, a lone PDI then an RLO in the data
// escapes the element's isolation and reorders the page's own words after it (measured in
// Chromium, Firefox and WebKit: tests/e2e/safe-text.spec.ts). An expression that is already shown
// parts, or only the app's own words, says so on its line with a `safe-text:` comment and the reason.
//
// This catches the element pattern only. A name passed as a plain argument to t() is not caught
// here: those were found by listing every t(id, {…}) call (docs/design/tags.md, "Safe text").
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../build/paths.ts';

/** A dir="auto" (or dir=${…}) element whose first child is an expression, and that expression. */
const DRAWN = /dir=(?:"auto"|\$\{[^}]*\})[^<>]*?>\s*\$\{([^\n]*(?:\n[^\n]*)?)/g;
const SHOWN = /^\s*(?:visible\(|tRich\()/;

/** Each raw expression drawn into a dir="auto" element, as `file:line: text`. */
export function rawDrawn(file: string, text: string): string[] {
  const found: string[] = [];
  for (const m of text.matchAll(DRAWN)) {
    // The expression's first two lines (a formatter can put a marker comment on the second).
    const expression = m[1] ?? '';
    if (SHOWN.test(expression) || expression.includes('safe-text:')) continue;
    const line = text.slice(0, (m.index ?? 0) + m[0].length - expression.length).split('\n').length;
    found.push(`${file}:${line}: \${${expression.trim().split('\n')[0]}`);
  }
  return found;
}

function sources(): string[] {
  return execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', 'apps/web/src'],
    { cwd: ROOT },
  )
    .toString()
    .split('\0')
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
}

describe('safe text: data in a dir="auto" element is shown, never applied', () => {
  it('every expression drawn into a dir="auto" element goes through visible( or tRich(', () => {
    const found = sources().flatMap((file) => {
      try {
        return rawDrawn(file, readFileSync(`${ROOT}${file}`, 'utf8'));
      } catch {
        return [];
      }
    });
    expect(found).toEqual([]);
  });

  it('would catch a raw name, and lets shown parts and marked lines through', () => {
    expect(rawDrawn('a.ts', '<span translate="no" dir="auto">${row.name}</span>')).toHaveLength(1);
    expect(rawDrawn('a.ts', '<span dir="auto"\n  >${row.name}</span>')).toHaveLength(1);
    expect(rawDrawn('a.ts', '<span dir=${dir}>${label}</span>')).toHaveLength(1);
    expect(rawDrawn('a.ts', '<p dir="auto">${visible(freeParts(x), t)}</p>')).toEqual([]);
    expect(rawDrawn('a.ts', '<p dir="auto">${tRich(t, id, {})}</p>')).toEqual([]);
    expect(
      rawDrawn('a.ts', '<h4 dir="auto">${/* safe-text: shown parts, above */ heading}</h4>'),
    ).toEqual([]);
  });
});
