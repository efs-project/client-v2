// The theme test page's script (themes.spec.ts): the client's own theme code (theme-load.ts, then
// theme-file.ts), unchanged, with the SDK's file reads replaced by an in-memory folder
// (sdk-files-stub.ts). It applies a theme the way the shell does (shell.ts): the sheet adopted on
// the document, the area marked with the theme's id and the reader's scheme. Built for the test
// only; never shipped.

// The panes are Web Awesome cards, as the pane host draws them (shell/pane-card.ts).
import '../../../apps/web/node_modules/@awesome.me/webawesome/dist/components/card/card.js';
import { loadTheme, type ThemeLoad } from '../../../apps/web/src/apps/files/theme-load.ts';
import { setFiles } from './sdk-files-stub.ts';

let adopted: CSSStyleSheet | undefined;
let runs = 0;

/** The area as the shell marks it: the theme's id while one applies, and the scheme. */
function mark(id: string | undefined): void {
  const area = document.querySelector('.efs-area') as HTMLElement;
  const scheme = document.documentElement.classList.contains('wa-dark') ? 'dark' : 'light';
  area.className = id ? `efs-area wa-${scheme}` : 'efs-area';
  if (id) area.dataset.efsTheme = id;
  else delete area.dataset.efsTheme;
}

/** Plain view: the sheet taken away, the area the app's again. */
function plain(): void {
  if (adopted)
    document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== adopted);
  adopted = undefined;
  mark(undefined);
}

/**
 * Reads the theme file `theme` (its text, as the poll's winner) and the images in `files` (paths
 * from the poll's folder), as the client does, and applies it when it holds.
 */
async function apply(
  theme: string,
  files: Record<string, string | number[]> = {},
  o: { reducedMotion?: boolean } = {},
): Promise<ThemeLoad> {
  plain();
  setFiles({ 'rev:0x7e': theme, ...files });
  const id = `t${++runs}`;
  const load = await loadTheme({
    efs: {} as never,
    target: '0x7e',
    folder: { kind: 'folder', directory: '0xd', owner: '0x0' } as never,
    lens: undefined,
    signal: new AbortController().signal,
    reducedMotion: o.reducedMotion ?? matchMedia('(prefers-reduced-motion: reduce)').matches,
    id,
  });
  if (load.phase !== 'themed') return load;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(load.css);
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  adopted = sheet;
  mark(id);
  return load;
}

/** The reader's scheme, as the shell sets it (on <html>, and on the area while themed). */
function scheme(s: 'light' | 'dark'): void {
  const root = document.documentElement.classList;
  root.remove('wa-light', 'wa-dark');
  root.add(`wa-${s}`);
  mark(document.querySelector<HTMLElement>('.efs-area')?.dataset.efsTheme);
}

declare global {
  interface Window {
    efsTheme: { apply: typeof apply; plain: typeof plain; scheme: typeof scheme };
  }
}

window.efsTheme = { apply, plain, scheme };
// Ready once the cards have drawn themselves (their surface is in their own shadow styles).
await Promise.all(
  [...document.querySelectorAll('wa-card')].map(
    (card) => (card as HTMLElement & { updateComplete: Promise<unknown> }).updateComplete,
  ),
);
document.documentElement.dataset.harness = 'ready';
