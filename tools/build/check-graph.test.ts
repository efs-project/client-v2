import { describe, expect, it } from 'vitest';
import { appPrivateErrors, runtimePreloadErrors } from './check-graph.ts';

describe('appPrivateErrors: no app-private module in a startup chunk (issue 124)', () => {
  const SRC = '/w/apps/web/src/';
  it("fails main's import at 5ad67028: the view control pulled apps/files/who.ts into startup", () => {
    // The startup chunk's app modules as that build's provenance listed them.
    const modules = [`${SRC}apps/files/who.ts`, `${SRC}apps/registry.ts`, `${SRC}shell/shell.ts`];
    expect(appPrivateErrors('assets/index-a.js', modules)).toEqual([
      `startup chunk assets/index-a.js contains app-private module ${SRC}apps/files/who.ts`,
    ]);
  });

  it('passes the registry and shared code; an entry or any app module in startup fails', () => {
    expect(
      appPrivateErrors('assets/index-a.js', [
        `${SRC}apps/registry.ts`,
        `${SRC}shell/principal-display.ts`,
        `${SRC}ui/person-element.ts`,
      ]),
    ).toEqual([]);
    expect(
      appPrivateErrors('assets/index-a.js', [
        `${SRC}apps/files/entry.ts`,
        `${SRC}apps/other/model/deep.ts`,
      ]),
    ).toHaveLength(2);
  });
});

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
