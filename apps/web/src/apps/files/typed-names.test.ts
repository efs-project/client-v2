// Typed names (sdk-v2 2b1535d): a tag's shown name as topicName gives it, a word refused for one
// character, and what a save's review says about the spelling it keeps.

import type { SegmentName, TypedLabelReview } from '@efs/sdk/tags';
import { describe, expect, it } from 'vitest';
import { effectText, namedEffect } from '../../shell/effect-text.ts';
import en from '../../ui/messages/en.json' with { type: 'json' };
import { nameDiffers, pathKey, shownParts } from './names.ts';
import { charRefusalOf, refusedChar, reviewNamingLines } from './word-fold.ts';

/** Page content as text: a template's strings with its values, arrays joined, `nothing` empty. */
function text(x: unknown): string {
  if (x === null || x === undefined || typeof x === 'symbol') return '';
  if (typeof x === 'string' || typeof x === 'number') return String(x);
  if (Array.isArray(x)) return x.map(text).join('');
  const r = x as { strings?: readonly string[]; values?: readonly unknown[] };
  if (r.strings && r.values) {
    return r.strings
      .map((s, i) => s + (i < (r.values?.length ?? 0) ? text(r.values?.[i]) : ''))
      .join('');
  }
  return '';
}
/** A translator that says the message id and its plain values (rich ones come back as parts). */
const t = ((id: string, v?: Record<string, unknown>) =>
  v ? `[${id}${Object.values(v).join('|')}]` : `[${id}]`) as never;
const squash = (s: string) => s.replace(/\s+/g, ' ');

const seg = (word: string, source: SegmentName['source'], name = word): SegmentName =>
  ({ word, source, name, text: name, id: '0x01', passedOver: [] }) as unknown as SegmentName;
const kept = (o: Partial<TypedLabelReview> & { word: string; typed: string }): TypedLabelReview =>
  ({ page: '0x01', record: '0x02', write: true, ...o }) as TypedLabelReview;

describe("a tag's shown name: topicName's source is label, typed or word", () => {
  it('a typed form or label shows as a name (labelParts); a word as a word (wordParts)', () => {
    const named = [seg('music', 'typed', 'Music'), seg('jazz', 'word')];
    expect(shownParts(named, ['music', 'jazz'])).toEqual(['/', 'Music', '/', 'jazz']);
    expect(nameDiffers(named)).toBe(true);
    // A word whose name is itself (or a label the same as its word) says nothing beside it.
    expect(nameDiffers([seg('jazz', 'word'), seg('rock', 'label', 'rock')])).toBe(false);
    // Segments that don't match the words: the caller shows the words.
    expect(shownParts([seg('music', 'typed', 'Music')], ['music', 'jazz'])).toBeUndefined();
    expect(shownParts(null, ['music'])).toBeUndefined();
    // A label's hidden characters are pills, never applied.
    expect(shownParts([seg('x', 'label', 'a\u202Eb')], ['x'])).toEqual([
      '/',
      'a',
      { hidden: 0x202e },
      'b',
    ]);
    expect(pathKey(['cars', 'tesla'])).toBe('cars/tesla');
  });
});

describe('a word refused for one character names it (TypedWordRefusal)', () => {
  it('from the fold: the first refused word, its character and rule', () => {
    const fold = (w: string) =>
      w.includes('\u202E')
        ? { ok: false as const, rule: 'bidi-control', index: 1, codePoint: 0x202e }
        : { ok: true as const, word: w.toLowerCase() };
    expect(refusedChar(['Cars', 'a\u202Eb'], fold)).toEqual({
      word: 1,
      codePoint: 0x202e,
      rule: 'bidi-control',
    });
    expect(refusedChar(['Cars'], fold)).toBeUndefined();
  });

  it("from the SDK's MISUSE details, by shape, never the message", () => {
    const fault = Object.assign(new Error('words'), {
      name: 'EfsFault',
      code: 'MISUSE',
      details: {
        index: 1,
        rule: 'bidi-control',
        typed: 'a\u202Eb',
        char: { in: 'typed', index: 1, codePoint: 0x202e },
      },
    });
    expect(charRefusalOf(fault)).toEqual({ word: 1, codePoint: 0x202e, rule: 'bidi-control' });
    expect(charRefusalOf(new Error('MISUSE U+202E'))).toBeUndefined();
    expect(
      charRefusalOf(Object.assign(new Error('x'), { code: 'MISUSE', details: { index: 0 } })),
    ).toBeUndefined();
    expect(en['files.word.refusedHiddenChar']).toBe('Word {$n :integer}: {$char} is not allowed');
  });
});

describe("a save's review: saved as, shown as, kept as typed (one place, word-fold.ts)", () => {
  it('a spelling it keeps: "Keep “Music” as typed" and "Saved as music, shown as Music"', () => {
    const out = squash(
      text(reviewNamingLines(t, ['music'], ['Music'], [kept({ word: 'music', typed: 'Music' })])),
    );
    expect(out).toContain('[effect.tagsTyped');
    expect(out).toContain('Music');
    expect(out).toContain('[files.tag.shownAs');
    // Every folded word has its own line: no path line besides.
    expect(out).not.toContain('files.tag.savedAs');
    expect(en['effect.tagsTyped']).toBe('Keep “{$typed}” as typed');
  });

  it('a spelling already kept (write: false) says nothing; the fold still says "Saved as"', () => {
    const out = squash(
      text(
        reviewNamingLines(
          t,
          ['music'],
          ['Music'],
          [kept({ word: 'music', typed: 'Music', write: false })],
        ),
      ),
    );
    expect(out).not.toContain('effect.tagsTyped');
    expect(out).not.toContain('files.tag.shownAs');
    expect(out).toContain('[files.tag.savedAs');
  });

  it('a rewrite says so before saving, from what to what (or only to what, unread)', () => {
    const k = kept({ word: 'music', typed: 'Music', replaces: '0x03' });
    const known = squash(
      text(reviewNamingLines(t, ['music'], ['Music'], [k], new Map([['music', 'Musik']]))),
    );
    expect(known).toContain('[files.tag.typedReplaces');
    expect(known).toContain('Musik');
    const unread = squash(text(reviewNamingLines(t, ['music'], ['Music'], [k], new Map())));
    expect(unread).toContain('[files.tag.typedReplacesTo');
    expect(en['files.tag.typedReplaces']).toBe(
      'This changes how {$word} shows on all your tags, from “{$before}” to “{$typed}”',
    );
  });

  it('nothing typed differently: nothing said', () => {
    expect(squash(text(reviewNamingLines(t, ['music'], undefined, [])))).toBe('');
  });
});

describe('the effect-code table (shell/effect-text.ts)', () => {
  it('names tags.typed; an unknown code says nothing, never the raw code', () => {
    expect(namedEffect('tags.typed')).toBe(true);
    const typed = text(
      effectText(t, { code: 'tags.typed', args: { word: 'music' } }, (w) =>
        w === 'music' ? 'Music' : undefined,
      ),
    );
    expect(typed).toContain('[effect.tagsTyped');
    expect(typed).toContain('Music');
    // Resumed after a reload (no review at hand): the word.
    const word = text(effectText(t, { code: 'tags.typed', args: { word: 'music' } }));
    expect(word).toContain('[effect.tagsTypedWord');
    expect(effectText(t, { code: 'tags.someday', args: {} })).toBeUndefined();
    expect(effectText(t, { code: 'toString', args: {} })).toBeUndefined();
  });
});
