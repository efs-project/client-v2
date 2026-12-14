// The folder's look (docs/design/themes.md): the theme its look poll chose, for the folder on
// screen, read once per winner and handed to two places:
// - `state`: what the Wiki's one line says (being read, applied, or plain and why);
// - `area`: the stylesheet the shell adopts for the area around the three panes, while the theme
//   applies and the person hasn't turned on Plain view for this folder.
// The theme setting (`theme`) is read through `settingFor` only: nearest first, so a folder under
// one whose poll chose a theme takes it (place-settings.ts). The theme's code (parser, floor and
// CSS) loads only when a theme is chosen (theme-load.ts, imported on first use).
//
// Last seen (last-seen-service.ts): the theme this browser last saw winning at the place shows from
// the first paint, made from its remembered bytes by the same themeFromBytes a fresh read uses,
// until the fresh read replaces it. The fresh answer always wins, on screen and in the store; a
// fresh read that failed keeps it, labelled as last seen (wiki.ts says so in the vote line).

import type { Lens } from '@efs/sdk';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppArea, AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, state } from '../../state/signals.ts';
import type { ListingState } from './folder-model.ts';
import { pollIdentity } from './governance.ts';
import type { LastSeen } from './last-seen-service.ts';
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
      /**
       * Not read yet on this visit: the theme last seen winning here (last-seen.ts), and when.
       * `failed`: this visit's read failed (the theme, its poll or the place's settings), so it
       * stays, still labelled as last seen.
       */
      readonly lastSeen?: { readonly seenAt: number; readonly failed?: true };
      /** A new winner is being read; this theme stays until it lands (no flash), not vouched for. */
      readonly holding?: true;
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

/** A fresh area id (`data-efs-theme`), for a fresh theme or a remembered one alike. */
export function areaId(): string {
  areas += 1;
  return `t${areas}`;
}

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

/**
 * What the Wiki's vote line says while the look on screen is not confirmed by this visit (wiki.ts):
 * one last seen here ("As this browser last saw it…", in the Wiki's own words, `failed` once a
 * read failed or the place's settings couldn't be read), or one being replaced by a new winner
 * ("reading"). Undefined for a confirmed look, or in Plain view (which says so itself).
 */
export function unconfirmedLook(
  view: LookState,
  plain: boolean,
  setting: 'none' | 'unknown' | 'poll' | 'reading' | undefined,
):
  | { readonly state: 'reading' }
  | { readonly state: 'lastSeen' | 'lastSeenFailed'; readonly seenAt: number }
  | undefined {
  if (view.phase !== 'themed' || plain) return undefined;
  if (view.lastSeen) {
    const failed = view.lastSeen.failed || setting === 'unknown';
    return { state: failed ? 'lastSeenFailed' : 'lastSeen', seenAt: view.lastSeen.seenAt };
  }
  return view.holding ? { state: 'reading' } : undefined;
}

/** A look still waiting for this visit's read (a failed one is done waiting). */
const waitingLastSeen = (l: LookState): boolean =>
  l.phase === 'themed' && l.lastSeen !== undefined && !l.lastSeen.failed;

export function createLook(o: {
  readonly host: AppHost;
  readonly scope: OwnerScope;
  readonly settings: PlaceSettings;
  readonly folderPage: ReadonlySignal<Extract<ListingState, { phase: 'page' }> | undefined>;
  readonly lastSeen?: LastSeen;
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
  /** The place the read in flight is for: leaving it aborts the read. */
  let runPlace: string | undefined;
  /** The place this visit's reads last decided a look for: last seen never overrides it there. */
  let decided: string | undefined;

  // Last seen: shown while nothing fresh is decided for its place; taken away when the record is
  // disowned (a fresh read disagreed, or the person forgot it in Settings).
  effect(o.scope, () => {
    const p = o.lastSeen?.primed.get();
    const now = look.get();
    if (p && decided !== p.place) {
      if (now.phase === 'themed' && now.lastSeen && now.area.id === p.area.id) return;
      queueMicrotask(() =>
        look.set({
          phase: 'themed',
          place: p.place,
          at: p.look.at,
          label: p.look.label,
          area: p.area,
          dropped: p.dropped,
          lastSeen: { seenAt: p.look.seenAt },
        }),
      );
      return;
    }
    if (!p && now.phase === 'themed' && now.lastSeen)
      queueMicrotask(() => {
        if (look.get().phase === 'themed' && (look.get() as { lastSeen?: unknown }).lastSeen)
          look.set({ phase: 'none' });
      });
  });

  effect(o.scope, () => {
    const reduce = reduceMotion.get();
    const efs = verifiedEfs(o.host.reader.get());
    const s = o.folderPage.get();
    const here = s ? parentKey(s.folder) : undefined;
    // Left the place a theme is still being read for: that read stops, so it can never land (or be
    // remembered) here, and the next place reads its own.
    if (run && runPlace !== here) {
      run.abort();
      run = undefined;
      key = undefined;
    }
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
    const lastSeenHere = waitingLastSeen(was) && was.phase === 'themed' && was.place === here;
    // The place's settings or its poll couldn't be read just now: a look last seen here stays,
    // labelled as such (the read failed, so it is no longer "checking").
    if (lastSeenHere && (setting?.status === 'unknown' || outcome?.phase === 'failed')) {
      queueMicrotask(() => {
        const now = look.get();
        if (now.phase === 'themed' && now.lastSeen && now.place === here)
          look.set({ ...now, lastSeen: { seenAt: now.lastSeen.seenAt, failed: true } });
      });
      return;
    }
    if (next === key && !lastSeenHere) {
      // Another place's last seen is never relabelled as this place's.
      const other = was.phase === 'themed' && was.lastSeen !== undefined;
      if (next && here && was.phase !== 'none' && !other && was.place !== here)
        queueMicrotask(() => {
          const now = look.get();
          if (now.phase !== 'none') look.set({ ...now, place: here });
        });
      return;
    }
    key = next;
    run?.abort();
    run = undefined;
    if (!next || !efs || !won || !here || setting?.status !== 'poll') {
      decided = here;
      queueMicrotask(() => look.set({ phase: 'none' }));
      // Nothing chooses a look here now (no poll, no votes, a tie that changes nothing): not
      // remembered any more.
      const unchosen =
        setting?.status === 'none' ||
        outcome?.phase === 'no-change' ||
        outcome?.phase === 'unvoted';
      if (efs && unchosen) forget(efs, s.folder, o.lastSeen?.keyFor(s.folder));
      return;
    }
    decided = here;
    const mine = new AbortController();
    run = mine;
    runPlace = here;
    // Where this read's answer is remembered: taken now, never when it lands (keyFor).
    const seenKey = o.lastSeen?.keyFor(s.folder);
    const source = setting.source;
    const folder = s.folder;
    // A new winner for the same folder: its theme stays until the next one is read (no flash to
    // the app's look between); another folder starts plain while it is read.
    const hold = was.phase === 'themed' && was.place === here;
    // Replacing a theme last seen: the fresh sheet takes its place under the same id, rewritten in
    // place (no frame where the area's id and its sheet disagree).
    const replacing = lastSeenHere && was.phase === 'themed' ? was : undefined;
    if (!hold) queueMicrotask(() => look.set({ phase: 'loading', place: here, label: won.label }));
    // The theme on screen is the one being replaced: said to be (wiki.ts), never vouched for.
    else if (!replacing)
      queueMicrotask(() => {
        const now = look.get();
        if (now.phase === 'themed' && now.place === here) look.set({ ...now, holding: true });
      });
    const id = replacing ? replacing.area.id : areaId();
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
        run = undefined;
        if (t.phase === 'plain') {
          // The same theme as last seen, unreadable just now: it stays, and the Wiki says so.
          if (
            t.why === 'theme-unreadable' &&
            replacing &&
            o.lastSeen?.primed.get()?.look.target.toLowerCase() === won.target.toLowerCase()
          ) {
            look.set({
              ...replacing,
              lastSeen: { seenAt: replacing.lastSeen?.seenAt ?? 0, failed: true },
            });
            return;
          }
          // The winner can't be shown (unreadable, invalid, under the floor): what was remembered
          // is not shown again either.
          forget(efs, folder, seenKey);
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
        let area: AppArea;
        if (replacing) {
          replacing.area.sheet.replaceSync(t.css);
          area = replacing.area;
        } else {
          const sheet = new CSSStyleSheet();
          sheet.replaceSync(t.css);
          area = { id, sheet };
        }
        look.set({
          phase: 'themed',
          place: here,
          at: source.at,
          label: won.label,
          area,
          dropped: t.dropped,
        });
        if (t.bytes)
          o.lastSeen?.remember(
            efs,
            folder,
            {
              kind: 'look',
              look: {
                poll: pollIdentity(source.file.subject, source.author),
                at: source.at,
                target: won.target,
                label: won.label,
                theme: t.bytes.theme,
                images: [...t.bytes.images].map(([names, bytes]) => ({ names, bytes })),
                seenAt: Date.now(),
              },
            },
            seenKey,
          );
      })
      .catch((error: unknown) => {
        if (mine.signal.aborted) return;
        run = undefined;
        console.error(error);
        look.set({ phase: 'plain', place: here, label: won.label, why: 'theme-unreadable' });
      });
  });
  o.scope.signal.addEventListener('abort', () => run?.abort());

  /** The fresh answer is "no theme to show": taken off screen and out of the store. */
  function forget(
    efs: Parameters<LastSeen['remember']>[0],
    folder: Parameters<LastSeen['remember']>[1],
    key: string | undefined,
  ) {
    o.lastSeen?.disown('look');
    o.lastSeen?.remember(efs, folder, { kind: 'drop', part: 'look' }, key);
  }

  const area = computed<AppArea | undefined>(
    () => {
      const l = look.get();
      if (l.phase !== 'themed') return undefined;
      const s = o.folderPage.get();
      // Last seen, before the folder's page is read: only the route's own record (last-seen-service
      // keys it by the route) and never where the person turned on Plain view for the route's place.
      if (!s) {
        const route = o.lastSeen?.record.get()?.place;
        return l.lastSeen && route === l.place && !o.host.plainViews.get().has(route)
          ? l.area
          : undefined;
      }
      // Only where the same poll decides the theme (this folder's, or the one above it reads),
      // and never in Plain view for the folder on screen.
      const here = parentKey(s.folder);
      if (o.host.plainViews.get().has(here)) return undefined;
      if (l.lastSeen && l.place !== here) return undefined;
      const setting = o.settings.settingFor(here, 'theme');
      // Still being looked up on entering a folder: the theme on screen stays (no flash to the
      // app's look and back when the folder below takes the same one).
      if (setting.status === 'reading') return l.area;
      // A lookup that failed for now keeps a theme last seen here.
      if (setting.status === 'unknown' && l.lastSeen) return l.area;
      if (setting.status !== 'poll' || setting.source.at !== l.at) return undefined;
      return l.area;
    },
    { equals: (a, b) => a?.id === b?.id },
  );
  return { state: look, area };
}
