// Every e2e click goes through press() (tests/e2e/press.ts, PM 2026-11-26): Playwright counts a
// disabled or loading wa-button as enabled and clicks it, and the button drops the click, so a
// raw click can pass a test for the wrong reason. A test that must press a disabled button on
// purpose (a person's second press) clicks raw on a line marked `press-raw:` with the reason.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../build/paths.ts';

const RAW_CLICK =
  /\.(click|dblclick|tap)\(|\bmouse\.(click|dblclick)\(|dispatchEvent\(\s*['"`]click/;

/**
 * A wa-select opened by press() instead of choose(): pressed again during its hide animation,
 * it stays open with no listbox, so the next pick never shows (the WebKit sort flake, PM
 * 2026-12-04). choose() picks, then waits for the list to close.
 */
const RAW_SELECT = /\bpress\([^\n]*wa-select/;

/** Each line of every e2e source but press.ts, as `file:line: text`, that `match` finds. */
function linesMatching(match: (line: string) => boolean): string[] {
  const files = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', 'tests/e2e'],
    { cwd: ROOT },
  )
    .toString()
    .split('\0')
    .filter((f) => f.endsWith('.ts') && f !== 'tests/e2e/press.ts');
  const found: string[] = [];
  for (const file of files) {
    let text: string;
    try {
      text = readFileSync(`${ROOT}${file}`, 'utf8');
    } catch {
      continue;
    }
    for (const [i, line] of text.split('\n').entries()) {
      if (match(line)) found.push(`${file}:${i + 1}: ${line.trim()}`);
    }
  }
  return found;
}

describe('e2e clicks go through press()', () => {
  it('no raw click in tests/e2e outside press.ts, unless marked press-raw:', () => {
    expect(linesMatching((line) => RAW_CLICK.test(line) && !line.includes('press-raw:'))).toEqual(
      [],
    );
  });

  it('a wa-select pick goes through choose(), never press() on the select', () => {
    expect(linesMatching((line) => RAW_SELECT.test(line))).toEqual([]);
  });

  it('the select rule would catch a raw pick', () => {
    expect(RAW_SELECT.test('await press(page.locator(\'wa-select[label="Theme"]\'));')).toBe(true);
    expect(RAW_SELECT.test('await choose(sort, page.locator(\'wa-option[value="name"]\'));')).toBe(
      false,
    );
  });
});
