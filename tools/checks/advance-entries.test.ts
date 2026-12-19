// Every press that moves a save on goes through the saves session's record of the saves this tab
// is advancing (SavesSession.advance, client issue 181): while it runs, the background check
// reconciles nothing of that save, and the press waits for a check of it already under way. A
// writer call that moves a save (runSequence, resume, abandon, reconcileSequence, and Discard's
// discardDamagedAttempt through discardHolder) outside it
// could race the check's reconcile and lose a sent part from the save's record.
//
// The rule is read from the source: each such call must sit inside an `advance(` call's
// arguments, or in a method every call of which does; the banner's calls go through `#act`, whose
// `call(` is checked the same way.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { WEB } from '../build/paths.ts';

const SRC = `${WEB}src/`;
const MOVES = /\bwriter\.(runSequence|resume|abandon|reconcileSequence)\(/g;
/** Discard of a damaged nonce holder (client issue 170): a press that changes a save's record. */
const DISCARDS = /(?<![#\w])(?:discardHolder|\w+\.discardDamagedAttempt)\(/g;

/** The code with comments and string text blanked (template `${}` code kept), same offsets. */
export function blank(src: string): string {
  const out = src.split('');
  const wipe = (from: number, to: number) => {
    for (let k = from; k < to && k < out.length; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  const stack: ('tpl' | 'brace')[] = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (stack.at(-1) === 'tpl') {
      if (c === '\\') {
        wipe(i, i + 2);
        i += 2;
      } else if (c === '`') {
        stack.pop();
        i++;
      } else if (c === '$' && n === '{') {
        stack.push('brace');
        i += 2;
      } else {
        wipe(i, i + 1);
        i++;
      }
      continue;
    }
    if (c === '/' && n === '/') {
      const end = src.indexOf('\n', i);
      const to = end < 0 ? src.length : end;
      wipe(i, to);
      i = to;
    } else if (c === '/' && n === '*') {
      const to = src.indexOf('*/', i + 2) + 2;
      wipe(i, to);
      i = to;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== c) j += src[j] === '\\' ? 2 : 1;
      wipe(i + 1, j);
      i = j + 1;
    } else if (c === '`') {
      stack.push('tpl');
      i++;
    } else if (c === '{') {
      if (stack.length > 0) stack.push('brace');
      i++;
    } else if (c === '}') {
      if (stack.at(-1) === 'brace') stack.pop();
      i++;
    } else i++;
  }
  if (stack.length > 0) throw new Error('unbalanced template literal');
  return out.join('');
}

/** The index of the bracket closing the one at `open` (code already blanked). */
function closing(code: string, open: number): number {
  const pair = { '(': ')', '{': '}' } as const;
  const o = code[open] as keyof typeof pair;
  let depth = 0;
  for (let i = open; i < code.length; i++) {
    if (code[i] === o) depth++;
    else if (code[i] === pair[o] && --depth === 0) return i;
  }
  throw new Error(`no closing ${pair[o]} for offset ${open}`);
}

/** Argument spans of every call matching `callee` (a regex source ending just before `(`). */
function spans(code: string, callee: string): [number, number][] {
  return [...code.matchAll(new RegExp(`${callee}\\(`, 'g'))].map((m) => {
    const open = (m.index as number) + m[0].length - 1;
    return [open, closing(code, open)];
  });
}

/** Class methods (`#name`), with their bodies' spans. */
function methods(code: string): { name: string; body: [number, number] }[] {
  return [...code.matchAll(/^ {2}(?:async )?(#\w+)\(/gm)].map((m) => {
    const name = m[1] as string;
    const params = closing(code, (m.index as number) + m[0].length - 1);
    const open = code.indexOf('{', params);
    return { name, body: [open, closing(code, open)] };
  });
}

const within = (at: number, s: readonly [number, number][]) => s.some(([a, b]) => at > a && at < b);

/**
 * Offsets in `code` (blanked) matching `pattern` that don't go through `advance(`: neither inside
 * its arguments nor in a method whose every call does (transitively).
 */
export function outsideAdvance(code: string, pattern: RegExp): number[] {
  const advance = spans(code, '\\.advance');
  const all = methods(code);
  const covered = (at: number, seen: ReadonlySet<string>): boolean => {
    if (within(at, advance)) return true;
    const m = all.find((x) => at > x.body[0] && at < x.body[1]);
    if (!m || seen.has(m.name)) return false;
    const calls = [...code.matchAll(new RegExp(`this\\.${m.name}\\(`, 'g'))].map(
      (c) => c.index as number,
    );
    return calls.length > 0 && calls.every((c) => covered(c, new Set([...seen, m.name])));
  };
  return [...code.matchAll(pattern)]
    .map((m) => m.index as number)
    .filter((at) => !covered(at, new Set()));
}

const read = (path: string) => blank(readFileSync(`${SRC}${path}`, 'utf8'));
const count = (code: string, re: RegExp) => [...code.matchAll(re)].length;

describe('every press that moves a save on goes through the record (issue 181)', () => {
  it('finds a call outside it, and passes one inside', () => {
    const code = blank(`class A {
  async #go(writer) {
    // writer.resume( in a comment is not a call
    const s = 'writer.abandon(';
    await writer.resume(id);
  }
  #ok(writer) {
    return this.saves.advance(id, () => writer.abandon(id));
  }
  #send(writer) {
    void this.saves.advance(id, () => this.#claimed(writer));
  }
  async #claimed(writer) {
    await writer.runSequence(parts, { onProgress: () => html\`\${() => { x(); }}\` });
  }
}`);
    const outside = outsideAdvance(code, MOVES);
    expect(outside).toHaveLength(1);
    const at = outside[0] ?? -1;
    expect(code.slice(at, at + 14)).toBe('writer.resume(');
  });

  it("the editor's send, send again and drop", () => {
    const code = read('apps/files/editor.ts');
    expect(count(code, MOVES)).toBeGreaterThanOrEqual(3);
    expect(outsideAdvance(code, MOVES)).toEqual([]);
  });

  it("folder-save's send, send again and drop", () => {
    const code = read('apps/files/folder-save.ts');
    expect(count(code, MOVES)).toBeGreaterThanOrEqual(3);
    expect(outsideAdvance(code, MOVES)).toEqual([]);
  });

  it("the banner's Continue, Stop (and its settle) and Review changes, through #act", () => {
    const code = read('shell/saves-banner.ts');
    // Each writer call is a press's `call`, handed to #act...
    const act = spans(code, 'this\\.#act');
    const moves = [...code.matchAll(MOVES)].map((m) => m.index as number);
    expect(moves.length).toBeGreaterThanOrEqual(4);
    expect(moves.filter((at) => !within(at, act))).toEqual([]);
    // ...which runs it only inside the record.
    const body = methods(code).find((m) => m.name === '#act')?.body;
    expect(body).toBeDefined();
    const [a, b] = body as [number, number];
    const calls = [...code.slice(a, b).matchAll(/\bcall\(/g)].map((m) => a + (m.index as number));
    expect(calls).toHaveLength(1);
    expect(calls.filter((at) => !within(at, spans(code, '\\.advance')))).toEqual([]);
  });

  it('every Discard (the banner, the editor and the folder review) goes through the record', () => {
    for (const path of [
      'shell/saves-banner.ts',
      'apps/files/editor.ts',
      'apps/files/folder-save.ts',
    ]) {
      const code = read(path);
      expect(count(code, DISCARDS), path).toBe(1);
      expect(outsideAdvance(code, DISCARDS), path).toEqual([]);
    }
    // The one writer call behind it.
    const helper = read('shell/discard.ts');
    expect(count(helper, /\bwriter\.discardDamagedAttempt\(/g)).toBe(1);
  });
});
