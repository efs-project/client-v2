// The library's front pages renamed README.md to wiki.md (owner, 2026-12-15): the cleanup pack,
// then two move steps, each by the curator who wrote the page. The local launcher's
// --library-cleanup runs this pack, so a local chain gets the same steps as the public one.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LIBRARY_CLEANUP, LIBRARY_WIKI } from '../dev/humanode.ts';
import { loadSeed, type Step } from './content.ts';

const dir = (name: string) => resolve(import.meta.dirname, 'content', name);

describe('the library wiki pack (owner, 2026-12-15)', () => {
  const library = loadSeed(dir('humanode-library'));
  const cleanup = loadSeed(dir(LIBRARY_CLEANUP));
  const wiki = loadSeed(dir(LIBRARY_WIKI));
  const own = wiki.steps.slice(cleanup.steps.length);
  const byId = new Map(library.steps.map((s) => [s.id, s]));

  it('is the whole cleanup (the library, then its seventeen steps), unchanged, then two moves', () => {
    const doc = JSON.parse(readFileSync(resolve(dir(LIBRARY_WIKI), 'seed.json'), 'utf8')) as {
      extends: string;
    };
    expect(doc.extends).toBe(LIBRARY_CLEANUP);
    expect(wiki.names).toEqual(cleanup.names);
    expect(JSON.stringify(wiki.steps.slice(0, cleanup.steps.length))).toBe(
      JSON.stringify(cleanup.steps),
    );
    expect(own.map((s) => s.do)).toEqual(['move', 'move']);
  });

  it("renames Editor A's /humanode/README.md and Editor B's /humanode/getting-started/README.md to wiki.md, in place", () => {
    const moves = own as Extract<Step, { do: 'move' }>[];
    const seen = moves.map((m) => {
      const file = byId.get(m.file);
      const at = file?.do === 'file' ? byId.get(file.in) : undefined;
      return {
        file: m.file,
        by: m.by,
        writtenBy: file?.by,
        from: file?.do === 'file' ? file.name : undefined,
        folder: at?.do === 'path' ? `/${at.words.join('/')}/` : undefined,
        to: m.name,
        moved: m.to,
      };
    });
    expect(seen).toEqual([
      {
        file: 'projects-readme',
        by: 'a',
        writtenBy: 'a',
        from: 'README.md',
        folder: '/humanode/',
        to: 'wiki.md',
        moved: undefined,
      },
      {
        file: 'start-readme',
        by: 'b',
        writtenBy: 'b',
        from: 'README.md',
        folder: '/humanode/getting-started/',
        to: 'wiki.md',
        moved: undefined,
      },
    ]);
  });

  it('changes nothing the library, the cleanup or their gas references were measured on', () => {
    for (const pack of ['humanode-library', 'humanode-library-rehearsal']) {
      const ref = JSON.parse(readFileSync(resolve(dir(pack), 'gas-reference.json'), 'utf8')) as {
        content: string;
      };
      expect(loadSeed(dir(pack)).digest, pack).toBe(ref.content);
    }
  });
});

describe('a pack may extend a pack that extends another (the wiki pack: library, cleanup, wiki)', () => {
  const packs = (docs: Record<string, Record<string, unknown>>) => {
    const root = mkdtempSync(join(tmpdir(), 'efs-seed-chain-'));
    for (const [name, doc] of Object.entries(docs)) {
      mkdirSync(join(root, name));
      writeFileSync(
        join(root, name, 'seed.json'),
        JSON.stringify({ schema: 'efs-seed/1', ...doc }),
      );
      writeFileSync(join(root, name, 'own.md'), `the ${name} pack's own text`);
    }
    return (name: string) => join(root, name);
  };
  const file = (id: string, name: string) => ({
    id,
    by: 'a',
    do: 'file',
    in: 'p',
    name,
    text: 'own.md',
  });

  it("runs the farthest base's steps first, each reading its text from its own folder", () => {
    const at = packs({
      base: {
        curators: { a: { name: 'One' }, b: { name: 'Two' } },
        steps: [{ id: 'p', by: 'a', do: 'path', words: ['x'] }, file('f1', 'one.md')],
      },
      middle: { extends: 'base', steps: [file('f2', 'two.md')] },
      top: {
        extends: 'middle',
        steps: [{ id: 'm', by: 'a', do: 'move', file: 'f1', name: 'wiki.md' }],
      },
    });
    const seed = loadSeed(at('top'));
    expect(seed.steps.map((s) => s.id)).toEqual(['p', 'f1', 'f2', 'm']);
    expect(seed.names).toEqual({ a: 'One', b: 'Two' });
    const text = (id: string) => {
      const s = seed.steps.find((x) => x.id === id);
      return s?.do === 'file' ? s.text : undefined;
    };
    expect(text('f1')).toBe("the base pack's own text");
    expect(text('f2')).toBe("the middle pack's own text");
  });

  it('refuses a cycle', () => {
    const at = packs({
      one: { extends: 'two', steps: [] },
      two: { extends: 'one', steps: [] },
    });
    expect(() => loadSeed(at('one'))).toThrow(
      /extends: one is already in this pack's chain: a cycle/,
    );
  });
});
