import { describe, expect, it } from 'vitest';
import { loadSeed } from '../seed/content.ts';
import { ARCADE_CONTENT, arcadePersonas, DEFAULT_NAMES, editorName } from './arcade.ts';
import { PERSONAS } from './personas.ts';

describe('the arcade rehearsal names only its editors as given', () => {
  it('renames the two editor accounts in the dev wallet, and nobody else', () => {
    const renamed = arcadePersonas(PERSONAS, DEFAULT_NAMES);
    expect(renamed[1]).toEqual({ ...PERSONAS[1], name: 'Editor A' });
    expect(renamed[3]).toEqual({ ...PERSONAS[3], name: 'Editor B' });
    expect(renamed.filter((p, i) => p !== PERSONAS[i])).toHaveLength(2);
  });

  it('puts no persona name in any card: only the names given', () => {
    const seed = loadSeed(ARCADE_CONTENT, { a: 'Arcade guild', b: 'Night shift' });
    const text = seed.steps.map((s) => ('text' in s ? s.text : '')).join('\n');
    expect(text).toContain('Card by Arcade guild.');
    expect(text).toContain('Card by Night shift.');
    for (const p of PERSONAS) expect(text).not.toContain(p.name);
    expect(text).not.toMatch(/Editor [AB]|\{\{/);
  });

  it('seeds the content folder that seed:network seeds, with its placeholder names by default', () => {
    const seed = loadSeed(ARCADE_CONTENT);
    expect(seed.names).toEqual({ a: DEFAULT_NAMES.a, b: DEFAULT_NAMES.b });
    expect(seed.steps.map((s) => s.do)).toEqual([
      'folder',
      'file',
      'file',
      'file',
      'folder',
      'file',
      'file',
      'link',
      'adopt',
      'tag',
      'tag',
      'edit',
      'adopt',
    ]);
  });

  it('takes a name of 1 to 40 characters on one line, and refuses others', () => {
    expect(editorName(undefined, '--editor-a')).toBeUndefined();
    expect(editorName('  Arcade guild ', '--editor-a')).toBe('Arcade guild');
    for (const bad of ['', '   ', 'x'.repeat(41), 'two\nlines', 'rlo\u202Ehere'])
      expect(() => editorName(bad, '--editor-a')).toThrow(/1 to 40 characters/);
  });
});
