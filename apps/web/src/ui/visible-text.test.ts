import { describe, expect, it } from 'vitest';
import { tRich } from './rich.ts';
import {
  freeParts,
  freeText,
  LABEL_MAX_BYTES,
  labelParts,
  labelText,
  pairedControls,
  plainVisible,
  visibleText,
  wordParts,
} from './visible-text.ts';

const hidden = (cp: number) => ({ hidden: cp });

describe('wordParts (a tag word)', () => {
  it('shows a bidi override and a zero-width joiner as hidden code points, never applied', () => {
    expect(wordParts('a\u202Eb\u200Dc')).toEqual(['a', hidden(0x202e), 'b', hidden(0x200d), 'c']);
    expect(visibleText('a\u202Eb\u200Dc')).toBe('a[U+202E]b[U+200D]c');
  });

  it('keeps "[" as written: a literal "[U+202E]" is text, never a hidden code point', () => {
    expect(wordParts('[U+202E]')).toEqual(['[U+202E]']);
    expect(wordParts('a\u202Eb')).not.toEqual(wordParts('a[U+202E]b'));
  });

  it('keeps a plain space; shows every other space, controls, the BOM and separators', () => {
    expect(wordParts('a b')).toEqual(['a b']);
    expect(plainVisible(wordParts('a\u00A0b\u3000c\u0000d\uFEFF\u2028'))).toBe(
      'a[U+00A0]b[U+3000]c[U+0000]d[U+FEFF][U+2028]',
    );
    expect(wordParts('Straße/École日本語🚗')).toEqual(['Straße/École日本語🚗']);
  });

  it('shows combining marks past the second in a row; caps by characters', () => {
    expect(plainVisible(wordParts('e\u0301\u0301\u0301\u0301f'))).toBe(
      'e\u0301\u0301[U+0301][U+0301]f',
    );
    expect(plainVisible(wordParts('🚗'.repeat(70)))).toBe(`${'🚗'.repeat(64)}…`);
  });
});

describe('labelParts (a tag label: its display name)', () => {
  it('leaves a label as written: Persian ZWNJ, French NBSP, a ZWJ family, "[", marks', () => {
    for (const label of [
      'عکس\u200Cهای غروب',
      'Photos\u00A0: coucher de soleil',
      'Family 👨\u200D👩\u200D👧',
      'Photos [2024]',
      '[WIP] Draft',
      'e\u0301\u0301\u0301\u0301',
    ]) {
      expect(labelParts(label)).toEqual([label]);
    }
  });

  it('keeps a well-formed emoji tag sequence (🏴 England) whole; shows a stray tag character', () => {
    const england = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
    expect(labelParts(`Go ${england}!`)).toEqual([`Go ${england}!`]);
    expect(labelParts('a\u{E0041}b')).toEqual(['a', hidden(0xe0041), 'b']);
  });

  it('shows RLO, C1 controls, ZWSP, the soft hyphen, noncharacters and a 5th mark in a row', () => {
    expect(labelText('a\u202Eb')).toBe('a[U+202E]b');
    expect(labelText('a\u0085b\u200Bc\u00ADd￾e')).toBe('a[U+0085]b[U+200B]c[U+00AD]d[U+FFFE]e');
    expect(labelText('e\u0301\u0301\u0301\u0301\u0301')).toBe('e\u0301\u0301\u0301\u0301[U+0301]');
  });

  it("is capped at the chain's 255 bytes, never splitting a character or a flag", () => {
    expect(labelText('a'.repeat(300))).toBe(`${'a'.repeat(LABEL_MAX_BYTES)}…`);
    expect(labelText('日'.repeat(86))).toBe(`${'日'.repeat(85)}…`);
    expect(labelText('日'.repeat(85))).toBe('日'.repeat(85));
  });
});

describe('tRich (a message with shown arguments)', () => {
  // A stand-in translator: {$name} replaced, as MF2 would (without its isolates).
  const t = ((id: string, values: Record<string, string | number> = {}) =>
    id.replace(/\{\$(\w+)\}/g, (_, k: string) => String(values[k] ?? ''))) as never;

  it('puts each parts argument back, rendered, between the message text', () => {
    const out = tRich(t, 'Tagged {$path}.' as never, { path: ['/a', hidden(0x202e), 'b'] });
    expect(out[0]).toBe('Tagged ');
    expect(Array.isArray(out[1])).toBe(true);
    expect((out[1] as unknown[])[0]).toBe('/a');
    expect(out[2]).toBe('.');
  });

  it('never lets a plain argument forge a placeholder', () => {
    const out = tRich(t, '{$name} and {$path}' as never, {
      name: 'x\uE000y',
      path: ['/p'],
    });
    expect(out[0]).toBe('x�y and ');
    expect((out[1] as unknown[])[0]).toBe('/p');
  });
});

describe('freeParts (free text: a comment, a question, a choice)', () => {
  // Names for the bidi controls, so each case reads as written.
  const LRE = '\u202A';
  const RLE = '\u202B';
  const PDF = '\u202C';
  const LRO = '\u202D';
  const RLO = '\u202E';
  const LRI = '\u2066';
  const RLI = '\u2067';
  const FSI = '\u2068';
  const PDI = '\u2069';
  const cps = (s: string) => [...s].map((c) => c.codePointAt(0) ?? 0);
  const pairs = (s: string) => [...pairedControls(cps(s))].sort((a, b) => a - b);

  it('keeps real Arabic and Hebrew text as written, with its marks', () => {
    for (const text of [
      'שלום עולם',
      'مرحبا بالعالم',
      `price ${RLI}٣٠٠ ر.س${PDI} today`,
      `${RLE}עברית${PDF} and English`,
      'a\u200Eb\u200Fc\u061Cd',
      '\u200F',
      'عکس\u200Cهای',
      'Family 👨\u200D👩\u200D👧',
      'line one\u000Aline two\u0009tabbed',
    ]) {
      expect(freeParts(text)).toEqual([text]);
    }
  });

  it('shows a lone PDI, then the RLO after it: the escape', () => {
    expect(freeParts(`x${PDI}${RLO}y`)).toEqual(['x', hidden(0x2069), hidden(0x202e), 'y']);
    expect(freeText(`x${PDI}${RLO}y`)).toBe('x[U+2069][U+202E]y');
  });

  it('shows overrides always, even inside a balanced isolate, and the PDF they leave alone', () => {
    expect(freeParts(`${LRI}a${RLO}b${PDI}`)).toEqual([`${LRI}a`, hidden(0x202e), `b${PDI}`]);
    expect(freeParts(`a${LRO}b${PDF}c`)).toEqual(['a', hidden(0x202d), 'b', hidden(0x202c), 'c']);
  });

  it('keeps nested pairs; a PDI closes its isolate and the embeddings left open inside it', () => {
    const nested = `${LRI}a${RLE}b${FSI}c${PDI}d${PDF}e${PDI}`;
    expect(freeParts(nested)).toEqual([nested]);
    expect(pairs(nested)).toEqual([0, 2, 4, 6, 8, 10]);
    // RLE never closed: the PDI closes the LRI around it; the RLE is shown.
    expect(freeParts(`${LRI}a${RLE}b${PDI}c`)).toEqual([`${LRI}a`, hidden(0x202b), `b${PDI}c`]);
  });

  it('shows an opener never closed, and a closer with nothing to close', () => {
    expect(freeParts(`a${RLI}b`)).toEqual(['a', hidden(0x2067), 'b']);
    expect(freeParts(`a${RLE}b`)).toEqual(['a', hidden(0x202b), 'b']);
    expect(freeParts(`a${PDI}b`)).toEqual(['a', hidden(0x2069), 'b']);
    expect(freeParts(`a${PDF}b`)).toEqual(['a', hidden(0x202c), 'b']);
    // Two openers, one closer: the inner pair kept, the outer opener shown.
    expect(freeParts(`${FSI}${RLI}a${PDI}`)).toEqual([hidden(0x2068), `${RLI}a${PDI}`]);
  });

  it('never lets a PDF close across an isolate, nor pair across a paragraph', () => {
    // The PDF's embedding is outside the open isolate: it pairs with nothing; the PDI closes the RLI.
    expect(freeParts(`${RLE}a${RLI}b${PDF}c${PDI}`)).toEqual([
      hidden(0x202b),
      `a${RLI}b`,
      hidden(0x202c),
      `c${PDI}`,
    ]);
    expect(freeParts(`${RLI}a\u000Ab${PDI}`)).toEqual([hidden(0x2067), 'a\u000Ab', hidden(0x2069)]);
    expect(freeParts(`${RLI}a\u2029b${PDI}`)).toEqual([
      hidden(0x2067),
      'a',
      hidden(0x2029),
      'b',
      hidden(0x2069),
    ]);
  });

  it('caps nesting: openers past 64 deep are shown, the text stays balanced', () => {
    const deep = `${LRI.repeat(70)}x${PDI.repeat(70)}`;
    const shown = freeParts(deep);
    const kept = shown.filter((p) => typeof p === 'string').join('');
    const opens = [...kept].filter((c) => c === LRI).length;
    const closes = [...kept].filter((c) => c === PDI).length;
    expect(opens).toBe(64);
    expect(closes).toBe(64);
    expect(shown.filter((p) => typeof p !== 'string')).toHaveLength(12);
  });

  it('empty, only marks, astral text, and a flag', () => {
    expect(freeParts('')).toEqual([]);
    expect(freeParts('\u200E\u200F\u061C')).toEqual(['\u200E\u200F\u061C']);
    expect(freeParts(`${RLI}𝔘𝔫𝔦😀${PDI}`)).toEqual([`${RLI}𝔘𝔫𝔦😀${PDI}`]);
    const england = '\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}';
    expect(freeParts(`Go ${england}!`)).toEqual([`Go ${england}!`]);
  });

  it('shows what a label shows: other format characters, controls, private use, mark floods', () => {
    expect(freeText('a\u200Bb\u0000c\uE000d\uFEFF')).toBe('a[U+200B]b[U+0000]c[U+E000]d[U+FEFF]');
    expect(freeText('e\u0301\u0301\u0301\u0301\u0301f')).toBe('e\u0301\u0301\u0301\u0301[U+0301]f');
  });

  it('has no length cap of its own', () => {
    expect(freeText('a'.repeat(1000))).toBe('a'.repeat(1000));
  });

  it('whatever it keeps is balanced: every kept opener has its closer (fuzzed)', () => {
    const alphabet = [LRE, RLE, PDF, LRO, RLO, LRI, RLI, FSI, PDI, 'a', 'ש', '\u000A'];
    let seed = 7;
    const next = () => {
      seed = (seed * 48271) % 2147483647;
      return seed;
    };
    for (let round = 0; round < 500; round++) {
      const text = Array.from({ length: 1 + (next() % 16) }, () => alphabet[next() % 12]).join('');
      const kept = freeParts(text)
        .filter((p): p is string => typeof p === 'string')
        .join('');
      // Replay the kept text: every closer must close, nothing left open at a paragraph's end.
      const open: string[] = [];
      for (const c of kept) {
        if (c === '\u000A') expect(open).toEqual([]);
        else if (c === LRO || c === RLO)
          throw new Error(`override kept in ${JSON.stringify(text)}`);
        else if ([LRI, RLI, FSI].includes(c)) open.push('i');
        else if ([LRE, RLE].includes(c)) open.push('e');
        else if (c === PDI) expect(open.pop()).toBe('i');
        else if (c === PDF) expect(open.pop()).toBe('e');
      }
      expect(open, JSON.stringify(text)).toEqual([]);
    }
  });
});
