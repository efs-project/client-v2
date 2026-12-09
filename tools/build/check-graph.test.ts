import { describe, expect, it } from 'vitest';
import { runtimePreloadErrors } from './check-graph.ts';

// The helper as Vite 8.3.1 writes it (copied from a build, names shortened).
const helper = (list: string) =>
  `const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=[${list}])))=>i.map(i=>d[i]);`;
const call = 'const t=await _(()=>import("./files-x.js"),__vite__mapDeps([0,1]),import.meta.url);';
const STYLES = ['assets/index-a.css'];

describe('runtimePreloadErrors: no lazy chunk preloaded at run time (WebKit Try again)', () => {
  it('passes a list naming only a stylesheet index.html links, and a chunk with no helper', () => {
    expect(runtimePreloadErrors('entry.js', helper('"./index-a.css"') + call, STYLES)).toEqual([]);
    expect(runtimePreloadErrors('plain.js', 'export const a=1;', STYLES)).toEqual([]);
  });

  it('fails a script, or a stylesheet index.html does not link', () => {
    expect(
      runtimePreloadErrors('entry.js', helper('"./actions-b.js","./lazy-c.css"') + call, STYLES),
    ).toEqual([
      'runtime preload of assets/actions-b.js in entry.js',
      'runtime preload of assets/lazy-c.css in entry.js',
    ]);
  });

  it('tripwire: a __vite__mapDeps( call with no list it can parse fails, never passes by finding nothing', () => {
    // As if a Vite upgrade renamed the helper's list.
    const renamed = `const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.deps||(m.deps=["./actions-b.js"])))=>i.map(i=>d[i]);${call}`;
    expect(runtimePreloadErrors('entry.js', renamed, STYLES)).toEqual([
      "preload helper not recognised in entry.js: it calls __vite__mapDeps( but no m.f=[…] list was found, so what it preloads can't be checked",
    ]);
  });
});
