// The folder's look (docs/design/themes.md): the theme its look poll chose, for the folder on
// screen, read once per winner and handed to two places:
// - `state`: what the Wiki's one line says (being read, applied, or plain and why);
// - `area`: the stylesheet the shell adopts for the area around the three panes, while the theme
//   applies and the person hasn't turned on Plain view for this folder.
// The theme setting (`theme`) is read through `settingFor` only: nearest first, so a folder under
// one whose poll chose a theme takes it (place-settings.ts). The theme's code (parser, floor and
// CSS) loads only when a theme is chosen (theme-load.ts, imported on first use).

import type { Lens } from '@efs/sdk';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppArea, AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, state } from '../../state/signals.ts';
import type { ListingState } from './folder-model.ts';
import { parentKey } from './navigation.ts';
import type { PlaceSettings } from './place-settings.ts';
import type { FloorMissed } from './theme-load.ts';
import type { PlainWhy } from './view-model.ts';

/** The theme chosen for the folder on screen. */
export type LookState =
  | { readonly phase: 'none' }
  | { readonly phase: 'loading'; readonly place: string; readonly label: string }
  | {
      readonly phase: 'themed';
      readonly place: string;
      /** Where the poll that chose it is (the place, or the nearest folder above with one). */
      readonly at: string;
      readonly label: string;
      readonly area: AppArea;
      /** Images left out of the backdrop. */
      readonly dropped: number;
    }
  | {
      readonly phase: 'plain';
      readonly place: string;
      readonly label: string;
      readonly why: PlainWhy;
      readonly at?: string;
      readonly floor?: FloorMissed;
    };

export interface Look {
  readonly state: ReadonlySignal<LookState>;
  /** What the shell puts on the area around the panes: undefined for the app's own look. */
  readonly area: ReadonlySignal<AppArea | undefined>;
}

let areas = 0;

/**
 * Which theme read a look is: the deployment, the poll's place and the Lens it is read in (the
 * source author's own, whose images a relative URL names), the winner (the theme file the poll
 * selected) and reduced motion. Two Lenses, or two deployments, never share a read: B taking over
 * the same theme revision from A reads B's images, never A's (Codex, 2026-12-13).
 */
export function lookKey(o: {
  readonly deployment: {
    readonly chainId: number;
    readonly realmId: string;
    readonly ledger: string;
    readonly genesisBlockHash?: string | undefined;
  };
  readonly at: string;
  readonly lens: Lens;
  readonly target: string;
  readonly reduce: boolean;
}): string {
  const d = o.deployment;
  const deployment = [d.chainId, d.realmId, d.ledger, d.genesisBlockHash ?? '']
    .join(':')
    .toLowerCase();
  const lens = JSON.stringify(o.lens.principals).toLowerCase();
  return JSON.stringify([deployment, o.at, lens, o.target.toLowerCase(), o.reduce]);
}

export function createLook(o: {
  readonly host: AppHost;
  readonly scope: OwnerScope;
  readonly settings: PlaceSettings;
  readonly folderPage: ReadonlySignal<Extract<ListingState, { phase: 'page' }> | undefined>;
}): Look {
  const look = state<LookState>({ phase: 'none' });
  const reduceMotion = state(false);
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  reduceMotion.set(motion.matches);
  motion.addEventListener('change', () => reduceMotion.set(motion.matches), {
    signal: o.scope.signal,
  });
  let key: string | undefined;
  let run: AbortController | undefined;
  effect(o.scope, () => {
    const reduce = reduceMotion.get();
    const efs = verifiedEfs(o.host.reader.get());
    const s = o.folderPage.get();
    const here = s ? parentKey(s.folder) : undefined;
    const setting = here ? o.settings.settingFor(here, 'theme') : undefined;
    const outcome = setting?.status === 'poll' ? setting.outcome : undefined;
    // Still finding out (the folder's page, its setting or its poll's count being read): what is
    // on screen stays, and nothing is read again if the answer is the theme already read.
    if (!s || setting?.status === 'reading' || (setting?.status === 'poll' && !outcome)) return;
    // A stale winner (its poll's last read failed for now) still applies: no flash.
    const won = outcome?.phase === 'won' ? outcome.winner : undefined;
    // One read per theme: a folder under the one whose poll chose it (nearest first) takes the
    // theme already read, with no read again.
    const next =
      efs && won && here && setting?.status === 'poll'
        ? lookKey({
            deployment: efs.deployment,
            at: setting.source.at,
            lens: setting.source.lens,
            target: won.target,
            reduce,
          })
        : undefined;
    const was = look.get();
    if (next === key) {
      if (next && here && was.phase !== 'none' && was.place !== here)
        queueMicrotask(() => {
          const now = look.get();
          if (now.phase !== 'none') look.set({ ...now, place: here });
        });
      return;
    }
    key = next;
    run?.abort();
    if (!next || !efs || !won || !here || setting?.status !== 'poll') {
      queueMicrotask(() => look.set({ phase: 'none' }));
      return;
    }
    const mine = new AbortController();
    run = mine;
    const source = setting.source;
    // A new winner for the same folder: its theme stays until the next one is read (no flash to
    // the app's look between); another folder starts plain while it is read.
    const hold = was.phase === 'themed' && was.place === here;
    if (!hold) queueMicrotask(() => look.set({ phase: 'loading', place: here, label: won.label }));
    areas += 1;
    const id = `t${areas}`;
    import('./theme-load.ts')
      .then(({ loadTheme }) =>
        loadTheme({
          efs,
          target: won.target,
          folder: source.folder,
          lens: source.lens,
          signal: mine.signal,
          reducedMotion: reduce,
          id,
        }),
      )
      .then((t) => {
        if (mine.signal.aborted) return;
        if (t.phase === 'plain') {
          look.set({
            phase: 'plain',
            place: here,
            label: won.label,
            why: t.why,
            ...(t.at ? { at: t.at } : {}),
            ...(t.floor ? { floor: t.floor } : {}),
          });
          return;
        }
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(t.css);
        look.set({
          phase: 'themed',
          place: here,
          at: source.at,
          label: won.label,
          area: { id, sheet },
          dropped: t.dropped,
        });
      })
      .catch((error: unknown) => {
        if (mine.signal.aborted) return;
        console.error(error);
        look.set({ phase: 'plain', place: here, label: won.label, why: 'theme-unreadable' });
      });
  });
  o.scope.signal.addEventListener('abort', () => run?.abort());

  const area = computed<AppArea | undefined>(
    () => {
      const l = look.get();
      if (l.phase !== 'themed') return undefined;
      const s = o.folderPage.get();
      if (!s) return undefined;
      // Only where the same poll decides the theme (this folder's, or the one above it reads),
      // and never in Plain view for the folder on screen.
      const here = parentKey(s.folder);
      if (o.host.plainViews.get().has(here)) return undefined;
      const setting = o.settings.settingFor(here, 'theme');
      // Still being looked up on entering a folder: the theme on screen stays (no flash to the
      // app's look and back when the folder below takes the same one).
      if (setting.status === 'reading') return l.area;
      if (setting.status !== 'poll' || setting.source.at !== l.at) return undefined;
      return l.area;
    },
    { equals: (a, b) => a?.id === b?.id },
  );
  return { state: look, area };
}
