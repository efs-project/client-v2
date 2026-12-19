// A replayed case's transcript is checked in one place, testChain in tests/e2e/chain.ts
// (requireRecorded, issue 163): in replay, anywhere, a missing one fails the test, naming the
// file; nothing skips. A spec that checks for its own transcript and skips (`existsSync` of
// tests/e2e/transcripts/<case>.json) turns one deleted or renamed by mistake into a silent skip
// with CI green, so none may.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../build/paths.ts';

const CHAIN = 'tests/e2e/chain.ts';

/** A file-system probe whose argument names the transcripts folder (across lines too). */
const PROBE = /\b(?:existsSync|statSync|lstatSync|accessSync)\(\s*[^)]*transcripts/g;

/** Every probe in `text`, as `line: text`. */
function probes(text: string): string[] {
  return [...text.matchAll(PROBE)].map((m) => {
    const line = text.slice(0, m.index).split('\n').length;
    return `${line}: ${(text.split('\n')[line - 1] ?? '').trim()}`;
  });
}

function e2eSources(): string[] {
  return execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', 'tests/e2e'],
    { cwd: ROOT },
  )
    .toString()
    .split('\0')
    .filter((f) => f.endsWith('.ts') && f !== CHAIN);
}

describe('a missing transcript is checked only in chain.ts', () => {
  it('no e2e source but chain.ts probes tests/e2e/transcripts for a file', () => {
    const found: string[] = [];
    for (const file of e2eSources()) {
      let text: string;
      try {
        text = readFileSync(`${ROOT}${file}`, 'utf8');
      } catch {
        continue;
      }
      for (const p of probes(text)) found.push(`${file}:${p}`);
    }
    expect(found).toEqual([]);
  });

  it('the rule would catch each form specs used', () => {
    for (const form of [
      "test.skip(CHAIN_MODE === 'replay' && !existsSync(`tests/e2e/transcripts/${CASE}.json`), 'x');",
      'const recorded = (name: string) => existsSync(`tests/e2e/transcripts/${name}.json`);',
      "    CHAIN_MODE === 'replay' &&\n      !existsSync(\n        'tests/e2e/transcripts/client-x.json'),",
      'CASES.every((c) => existsSync(`tests/e2e/transcripts/${c}.json`))',
    ]) {
      expect(probes(form), form).toHaveLength(1);
    }
    expect(probes("existsSync(join(c.state, 'progress.json'))")).toEqual([]);
  });

  it('testChain checks before replay reads the transcript', () => {
    const code = readFileSync(`${ROOT}${CHAIN}`, 'utf8');
    const check = code.indexOf('requireRecorded(name);');
    const read = code.indexOf('readFileSync(`${TRANSCRIPTS}${name}.json`');
    expect(check).toBeGreaterThan(0);
    expect(read).toBeGreaterThan(check);
    const body = code.slice(
      code.indexOf('function requireRecorded'),
      code.indexOf('/** The fake RPC origin'),
    );
    // Fails closed everywhere: no skip, and nothing ambient (CI or any other variable) decides.
    expect(body).toMatch(/throw new Error\(/);
    expect(body).not.toMatch(/test\.skip|process\.env/);
  });
});
