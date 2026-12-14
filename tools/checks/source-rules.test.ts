// Module-purity and import-direction rules for apps/web/src (plan §1.4). Biome covers
// package bans in the editor; this test covers what Biome can't express.
import { readdirSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { WEB } from '../build/paths.ts';

const SRC = `${WEB}src/`;
/** Entry modules: the only importers of registration (define.ts) modules. */
const isEntry = (path: string) =>
  path === 'boot/main.ts' ||
  /^apps\/[^/]+\/entry\.ts$/.test(path) ||
  /^features\/[^/]+\/write\/entry\.ts$/.test(path);
/**
 * Not evaluated here: boot/main.ts boots on evaluation, and ui/wa/define.ts defines Web
 * Awesome's own wa-* elements. Both are checked in the browser (tests/e2e/boot.spec.ts lists
 * every registered element).
 */
const NOT_EVALUATED = new Set(['boot/main.ts', 'ui/wa/define.ts']);
/**
 * Third-party runtime packages, loaded before the traps go in: they are allowed to probe the
 * environment when they load (Lit reads `document`); the rules below are about our code.
 */
const THIRD_PARTY = [
  'lit',
  '@lit-labs/signals',
  'signal-polyfill',
  'messageformat',
  '@efs/sdk',
  '@efs/sdk/files',
];

function sources(dir = SRC): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? sources(`${dir}${e.name}/`)
      : e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')
        ? [`${dir}${e.name}`]
        : [],
  );
}
const rel = (path: string) => relative(SRC, path);
const isRegistration = (path: string) => path.endsWith('/define.ts');

function specifiers(code: string): string[] {
  const found: string[] = [];
  const re =
    /\b(?:import|export)\s[^'"`;]*?from\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]|\bimport\(\s*['"]([^'"]+)['"]\s*\)/g;
  for (const m of code.matchAll(re)) found.push((m[1] ?? m[2] ?? m[3]) as string);
  return found;
}

describe('import rules', () => {
  for (const file of sources()) {
    const code = readFileSync(file, 'utf8');
    it(`${rel(file)}: relative imports stay inside src, literal dynamic imports only`, () => {
      expect(code).not.toMatch(/\bimport\(\s*[^'"\s)]/);
      for (const spec of specifiers(code).filter((s) => s.startsWith('.'))) {
        const target = resolve(dirname(file), spec);
        expect(target.startsWith(SRC), `${spec} escapes apps/web/src`).toBe(true);
        if (isRegistration(target)) {
          expect(isEntry(rel(file)), `${rel(file)} imports a registration module`).toBe(true);
        }
      }
    });
  }
});

/**
 * "Last seen" (apps/files/last-seen.ts) is display only: what this browser last saw at a place,
 * shown until read again. Nothing on a vote's or a save's path (poll-model.ts mayStillVote and
 * pinnedCount, place-settings.ts placeStillSelects, the claim store, every plan) may reach it.
 * The simplest rule that holds: outside comments, the name itself (lastSeen, LastSeen, last-seen,
 * LAST_SEEN) appears only in the files that show it. entry.ts, which also wires votes and saves,
 * only makes it and passes it through: it may call prepare, start and present, and nothing else.
 * Settings may only forget it.
 */
const LAST_SEEN_SHOWN = new Set([
  'apps/files/look.ts',
  'apps/files/wiki.ts',
  'apps/files/last-seen.ts',
  'apps/files/last-seen-db.ts',
  'apps/files/last-seen-service.ts',
  'platform/last-seen-forget.ts',
]);
const LAST_SEEN_NAME = /last[-_]?seen/gi;
/** Code without its comments (a crude strip: enough for names, never for strings with slashes). */
const uncommented = (code: string) =>
  code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
/** What entry.ts may do with it: make it, hand it on, and the three calls. */
function entryUses(code: string): string[] {
  const left = code
    .replace("import { createLastSeen, type LastSeen } from './last-seen-service.ts';", '')
    .replace(/\breadonly lastSeen: LastSeen;/, '')
    .replace(/\belement\.lastSeen = shared\.lastSeen;/g, '')
    .replace(/new WeakMap<AppHost, LastSeen>\(\)/, '')
    .replace(/\bcreateLastSeen\(shellHost\)/g, '')
    .replace(/\bconst lastSeen = (?=\s*(prepared\.get\(shellHost\) \?\? )?;)/g, '')
    .replace(/\bprepared\.set\(shellHost, lastSeen\)/, '')
    .replace(/\b(await )?(shared\.)?lastSeen\.(prepare|start)\(/g, '')
    .replace(/\bshared\.lastSeen\.present\.get\(\)/g, '')
    .replace(/^\s*lastSeen,$/m, '')
    .replace(/\bfolderPage, lastSeen \}\)/, '');
  return [...left.matchAll(LAST_SEEN_NAME)].map((m) => {
    const at = m.index ?? 0;
    return left.slice(Math.max(0, at - 40), at + 40).replace(/\s+/g, ' ');
  });
}

describe('last seen is display only', () => {
  for (const file of sources()) {
    const path = rel(file);
    if (LAST_SEEN_SHOWN.has(path)) continue;
    const code = uncommented(readFileSync(file, 'utf8'));
    it(`${path}: names last seen only to show it`, () => {
      if (path === 'apps/files/entry.ts') {
        expect(entryUses(code), 'entry.ts uses last seen beyond passing it on').toEqual([]);
        return;
      }
      if (path === 'shell/settings-panel.ts') {
        const left = code
          .replace("import { forgetLastSeen } from '../platform/last-seen-forget.ts';", '')
          .replace(/\bforgetLastSeen\(globalThis\.indexedDB\)/g, '');
        expect(left.match(LAST_SEEN_NAME), 'settings may only forget it').toBeNull();
        return;
      }
      expect(code.match(LAST_SEEN_NAME), `${path} names last seen`).toBeNull();
    });
  }

  it('finds an alias, a member read and a re-export', () => {
    expect(entryUses('const x = shared.lastSeen; x.record.get();')).toHaveLength(1);
    expect(entryUses('if (shared.lastSeen.record.get()) send();')).toHaveLength(1);
    expect(entryUses('const { record } = lastSeen;')).toHaveLength(1);
    expect(entryUses('await lastSeen.prepare(signal);')).toEqual([]);
    expect(
      'export { areaId as lastSeenLook } from "./look.ts"'.match(LAST_SEEN_NAME),
    ).not.toBeNull();
    expect(uncommented('// last-seen.ts\nconst a = 1;').match(LAST_SEEN_NAME)).toBeNull();
  });
});

/**
 * SDK writers the client must not call yet (sdk-v2 3b5b6e4 pack note): planPublishRecords publishes
 * records of any Type, permanently, with no typed journal effect; the raw mark actions bypass the
 * planners' walk and review. Lift a name only when its slice lands. planNewFolder and planFolderMark
 * were lifted by the folder-is-path slice (PM order 2026-12-13): the vendored contracts know
 * CHILD_MARK (24b1c72), and the client calls only those two planners, each with its review.
 */
const HELD_SDK_WRITERS = ['markAction', 'notThisAction', 'unmarkAction', 'planPublishRecords'];

describe('held SDK writers', () => {
  for (const file of sources()) {
    const code = readFileSync(file, 'utf8');
    if (!/['"]@efs\/sdk/.test(code)) continue;
    it(`${rel(file)}: imports none of the held SDK writers`, () => {
      for (const name of HELD_SDK_WRITERS) {
        expect(code, `${rel(file)} names ${name}`).not.toMatch(new RegExp(`\\b${name}\\b`));
      }
    });
  }
});

/**
 * Every wa-tooltip is guarded (ui/wa/tooltip.ts): drawn only by `tooltip()` there, and the guard
 * installed by the entry. An unguarded tooltip opened by a layout shift under a still pointer takes
 * the next Escape, and the dialog or drawer it was meant for stays open.
 */
describe('wa-tooltip only through the guarded helper', () => {
  const TOOLTIP = 'ui/wa/tooltip.ts';
  for (const file of sources()) {
    if (rel(file) === TOOLTIP) continue;
    it(`${rel(file)}: draws no wa-tooltip itself and doesn't create one`, () => {
      const code = readFileSync(file, 'utf8');
      expect(code, `${rel(file)}: use tooltip() from ${TOOLTIP}`).not.toMatch(/<wa-tooltip\b/);
      expect(code).not.toMatch(/createElement\(\s*['"]wa-tooltip['"]/);
    });
  }
  it('boot/main.ts installs the guard on the document', () => {
    const code = readFileSync(`${SRC}boot/main.ts`, 'utf8');
    expect(code).toMatch(/\bguardTooltips\(\s*document\s*,/);
  });
});

/**
 * The icon-only buttons in a template: a `<wa-button …>${appIcon(name, label)}</wa-button>`, the
 * label its only words (hidden). Each with whether it has an id and a `tooltip()` right after it.
 */
export function iconOnlyButtons(
  code: string,
): { readonly at: number; readonly id: boolean; readonly tooltip: boolean }[] {
  // `at`: the line of its </wa-button.
  const found: { at: number; id: boolean; tooltip: boolean }[] = [];
  const close = /<\/wa-button\s*>/g;
  for (let m = close.exec(code); m; m = close.exec(code)) {
    const before = code.slice(0, m.index);
    const open = before.lastIndexOf('<wa-button');
    if (open < 0) continue;
    // The content: from the opening tag's last `>` (outside `${…}`) to the close.
    const tag = before.slice(open);
    let depth = 0;
    let end = -1;
    for (let i = 0; i < tag.length; i += 1) {
      if (tag.startsWith('${', i)) depth += 1;
      else if (tag[i] === '}' && depth > 0) depth -= 1;
      else if (tag[i] === '>' && depth === 0) {
        end = i;
        break;
      }
    }
    if (end < 0) continue;
    const content = tag.slice(end + 1).trim();
    const call = /^\$\{appIcon\(([\s\S]*)\)\}$/.exec(content);
    if (!call) continue;
    // A second argument at the top level of the call: the label (an icon alone is decoration).
    let level = 0;
    let labelled = false;
    for (const ch of call[1] ?? '') {
      if (ch === '(' || ch === '{' || ch === '[') level += 1;
      else if (ch === ')' || ch === '}' || ch === ']') level -= 1;
      else if (ch === ',' && level === 0) labelled = true;
    }
    if (!labelled) continue;
    const after = code.slice(m.index + m[0].length);
    found.push({
      at: before.split('\n').length,
      id: /\bid=/.test(tag.slice(0, end)),
      tooltip: /^\s*\$\{tooltip\(/.test(after),
    });
  }
  return found;
}

/**
 * Every icon-only button in the File Browser shows its name on hover and focus (James, 2026-12-13:
 * "these icons don't have hover text so I have no idea what they do"): an id, and `tooltip()`
 * right after it with the same words as its hidden label.
 */
describe('icon-only buttons in the File Browser have a tooltip', () => {
  it('finds one without, and passes one with', () => {
    const bare = "<wa-button\n  class=\"x\"\n  >${appIcon('tag', t('a', { n }))}</wa-button\n>";
    expect(iconOnlyButtons(bare)).toEqual([{ at: 3, id: false, tooltip: false }]);
    const tipped =
      "<wa-button id=${id} @click=${() => go()}>${appIcon('tag', label)}</wa-button>${tooltip(id, label)}";
    expect(iconOnlyButtons(tipped)).toEqual([{ at: 1, id: true, tooltip: true }]);
    expect(iconOnlyButtons("<wa-button>${appIcon('tag')} Tag</wa-button>")).toEqual([]);
  });
  for (const file of sources(`${SRC}apps/files/`)) {
    if (file.endsWith('.test.ts')) continue;
    it(`${rel(file)}: each icon-only wa-button has an id and a tooltip()`, () => {
      const missing = iconOnlyButtons(readFileSync(file, 'utf8')).filter(
        (b) => !b.id || !b.tooltip,
      );
      expect(missing.map((b) => `line ${b.at}`)).toEqual([]);
    });
  }
});

// Globals whose use during module evaluation is forbidden.
const TRAPPED = [
  'fetch',
  'indexedDB',
  'localStorage',
  'sessionStorage',
  'ethereum',
  'document',
  'XMLHttpRequest',
  'WebSocket',
  'BroadcastChannel',
  'matchMedia',
  'location',
  'history',
];
const saved = new Map<string, PropertyDescriptor | undefined>();
const violations: string[] = [];
const defined: string[] = [];

function trap(name: string) {
  return new Proxy(() => {}, {
    get: (_t, prop) => {
      violations.push(`${name}.${String(prop)}`);
      throw new Error(`module evaluation touched ${name}`);
    },
    apply: () => {
      violations.push(`${name}()`);
      throw new Error(`module evaluation called ${name}`);
    },
  });
}

function install(allowDefine: boolean) {
  const replacements: Record<string, unknown> = {
    HTMLElement: class {},
    navigator: {
      get serviceWorker() {
        violations.push('navigator.serviceWorker');
        throw new Error('serviceWorker');
      },
      get locks() {
        violations.push('navigator.locks');
        throw new Error('locks');
      },
      languages: ['en'],
    },
    customElements: {
      define(name: string) {
        if (!allowDefine || !name.startsWith('efs-'))
          violations.push(`customElements.define(${name})`);
        defined.push(name);
      },
    },
  };
  for (const name of TRAPPED) replacements[name] = trap(name);
  for (const [name, value] of Object.entries(replacements)) {
    saved.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
  }
}

afterEach(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete (globalThis as Record<string, unknown>)[name];
  }
  saved.clear();
});

describe('module evaluation does no I/O', () => {
  beforeAll(async () => {
    // Resolved from the app's own manifest, so these are the instances its modules will get.
    const fromApp = createRequire(`${WEB}package.json`);
    for (const pkg of THIRD_PARTY) await import(pathToFileURL(fromApp.resolve(pkg)).href);
  });
  for (const file of sources().filter((f) => !NOT_EVALUATED.has(rel(f)))) {
    it(rel(file), async () => {
      violations.length = 0;
      defined.length = 0;
      install(isRegistration(file));
      await import(file);
      expect(violations).toEqual([]);
      if (isRegistration(file)) expect(defined.every((n) => n.startsWith('efs-'))).toBe(true);
    });
  }
});
