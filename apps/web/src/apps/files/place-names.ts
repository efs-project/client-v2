// A place's display name (its `label` property, read through properties.ts: the first property
// the client renders specially), one resolver for every navigation surface (the breadcrumb, the tree, a
// tag's page, its chips, "filed at", the tab title, the Overview's heading): each word of a shared path or
// tag as the SDK's topicName names it in the reader's own Lens (you first, then the default Lens;
// never a Lens a link brought) and languages: a label of that place, else the word's label, else
// the word itself. Labels are untrusted data: shown with labelParts (ui/visible-text.ts), in
// `translate="no"` + `dir="auto"` elements, with the words one click away (a title, a words line).
// Links keep words, never labels. A review, an approval or the saves banner, anything that says
// what a save writes, names a path by its words (navigation.ts pathShown): a label can say
// anything ("/docs/" on /malware/), so it is never the only name where the person consents.
//
// - Lazy: nothing is read until a surface asks for a place, and the SDK's tags code loads then.
// - Batched: every ask made in one turn (a render, a listing) is read together, after it. A path
//   names all of its prefixes (topicName reads every segment in one batch), so a path asked with a
//   longer one is never read on its own. The SDK names one topic a call: a listing of N different
//   paths is N calls, one after another, each cached for the tab.
// - Until a path is read, or when its read fails, its words are shown: nothing is invented.
// - A label save (tag edits) reads the names on screen again; the old names stay until then.
//   Another reader, session or language starts again from the words.
//
// The realm's root is not a subject the SDK's label reads take, so no property names it today:
// rootName shows the network's label from efs.config.json as the root's fallback text only (a
// client-side name, kept until the chain can label the root; then that label comes first).

import type { Efs, Lens } from '@efs/sdk';
import type { OwnerScope } from '../../platform/scope.ts';
import type { NetworkState } from '../../shell/network-state.ts';
import { type ReadonlySignal, state } from '../../state/signals.ts';
import type { Translator } from '../../ui/i18n.ts';
import {
  labelParts,
  plainVisible,
  type VisiblePart,
  type VisibleParts,
  wordParts,
} from '../../ui/visible-text.ts';
import { type PropertyRead, readPathLabels, readProperty } from './properties.ts';
import { shortId } from './who.ts';

/** One word of a place, as shown. */
export interface ShownWord {
  /** The word itself (what links hold). */
  readonly word: string;
  /** What to show: the label's text, or the word. */
  readonly name: string;
  /** Whether `name` is a label (shown as a label is), not the word. */
  readonly labelled: boolean;
  /** Who set the label (their principal): the Lens author whose statement it is. */
  readonly by?: string;
}

/** Who reads, and how: names are read under this and cached for it. */
export interface NameContext {
  readonly efs: Efs;
  /** The reader's own Lens (you first, then the default Lens). */
  readonly lens: Lens;
  /** The reader's languages, most preferred first. */
  readonly langs: readonly string[];
  /** The reader and languages, as one key: another key starts again from the words. */
  readonly key: string;
}

/**
 * The one read the resolver makes: each prefix's label property, root first (null: none, the word
 * is its name), or undefined when it couldn't be read. Injected so tests can answer it.
 */
export type PathLabelsRead = (
  efs: Efs,
  words: readonly string[],
  o: { readonly lens: Lens; readonly langs: readonly string[]; readonly signal: AbortSignal },
) => Promise<readonly PropertyRead[] | undefined>;

/** A home's label property (null: none), or undefined when it couldn't be read. */
export type HomeLabelRead = (
  efs: Efs,
  address: string,
  o: { readonly lens: Lens; readonly langs: readonly string[]; readonly signal: AbortSignal },
) => Promise<PropertyRead>;

export interface PlaceNames {
  /**
   * Each word of `words` as named, root first: the words themselves until read. Asks for the read
   * (batched with every other ask of this turn); a render that calls it renders again when names
   * arrive.
   */
  segments(words: readonly string[]): readonly ShownWord[];
  /**
   * A home as named: its label, else unlabelled (shown by its short address). `word` is the
   * address. Asks for the read as `segments` does.
   */
  home(address: string): ShownWord;
  /**
   * Reads these paths' names (one batch) and resolves when they're known, or couldn't be read,
   * or `signal` aborted: a pane that shows them waits within its own reading.
   */
  load(paths: readonly (readonly string[])[], signal?: AbortSignal): Promise<void>;
  /** True while names are being read (the location bar's `data-reading`). */
  readonly reading: ReadonlySignal<boolean>;
}

/** The label property along a path (properties.ts; the SDK's tags code loads on the first ask). */
export const sdkPathLabels: PathLabelsRead = (efs, words, o) =>
  readPathLabels(efs, words, { kind: 'label', langs: o.langs }, o);

/** A home's label property (properties.ts). */
export const sdkHomeLabel: HomeLabelRead = (efs, address, o) =>
  readProperty(efs, { kind: 'home', address }, { kind: 'label', langs: o.langs }, o);

const unlabelledHome = (address: string): ShownWord => ({
  word: address,
  name: address,
  labelled: false,
});

interface Cached {
  readonly efs: Efs;
  readonly key: string;
  /** The tag edits count when read: another count reads it again (keeping this until then). */
  readonly edits: number;
  /** Undefined: the read failed (the words are shown). */
  readonly segments: readonly ShownWord[] | undefined;
}

const pathKey = (words: readonly string[]): string => words.join('/');

/** Words as shown before (or without) a read. */
export const asWords = (words: readonly string[]): readonly ShownWord[] =>
  words.map((word) => ({ word, name: word, labelled: false }));

/** The paths to read: each one asked, but none that a longer one asked with it names too. */
export function leafPaths(paths: readonly (readonly string[])[]): (readonly string[])[] {
  const unique = new Map<string, readonly string[]>();
  for (const p of paths) if (p.length > 0) unique.set(pathKey(p), p);
  const all = [...unique.values()];
  return all.filter((p) => !all.some((q) => q.length > p.length && p.every((w, i) => w === q[i])));
}

export function createPlaceNames(options: {
  /** Who reads now; undefined while there's no verified session (words are shown). */
  readonly context: ReadonlySignal<NameContext | undefined>;
  /** Moves when a tag save (a label among them) settles. */
  readonly edits: ReadonlySignal<number>;
  readonly scope: OwnerScope;
  readonly read?: PathLabelsRead;
  readonly readHome?: HomeLabelRead;
}): PlaceNames {
  const { context, edits, scope } = options;
  const read = options.read ?? sdkPathLabels;
  const readHome = options.readHome ?? sdkHomeLabel;
  const cache = new Map<string, Cached>();
  /** Homes by lowercase address (segments: one, the home). */
  const homes = new Map<string, Cached>();
  const wantedHomes = new Map<string, string>();
  const version = state(0);
  const reading = state(false);
  const wanted = new Map<string, readonly string[]>();
  const waiters = new Set<() => void>();
  let scheduled = false;
  let running = false;

  const current = (c: Cached | undefined, ctx: NameContext): boolean =>
    c !== undefined && c.efs === ctx.efs && c.key === ctx.key;
  const fresh = (c: Cached | undefined, ctx: NameContext, count: number): boolean =>
    current(c, ctx) && c?.edits === count;

  const schedule = () => {
    if (scheduled || running) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      void flush();
    });
  };

  const ask = (words: readonly string[]) => {
    if (words.length === 0) return;
    wanted.set(pathKey(words), words);
    schedule();
  };

  const wake = () => {
    for (const w of [...waiters]) w();
  };

  async function flush(): Promise<void> {
    if (running) return;
    running = true;
    reading.set(true);
    try {
      while ((wanted.size > 0 || wantedHomes.size > 0) && !scope.signal.aborted) {
        const ctx = context.get();
        if (!ctx) {
          wanted.clear();
          wantedHomes.clear();
          break;
        }
        const count = edits.get();
        const batch = leafPaths([...wanted.values()]).filter(
          (p) => !fresh(cache.get(pathKey(p)), ctx, count),
        );
        wanted.clear();
        // A new reader or session: what was cached for another is gone.
        for (const [k, c] of cache) if (!current(c, ctx)) cache.delete(k);
        for (const words of batch) {
          if (scope.signal.aborted) return;
          const got = await read(ctx.efs, words, {
            lens: ctx.lens,
            langs: ctx.langs,
            signal: scope.signal,
          }).catch(() => undefined);
          const now = context.get();
          if (!now || now.efs !== ctx.efs || now.key !== ctx.key) break;
          const shown =
            got && got.length === words.length
              ? words.map((word, i): ShownWord => {
                  const label = got[i];
                  return label
                    ? { word, name: label.text, labelled: true, by: label.by }
                    : { word, name: word, labelled: false };
                })
              : undefined;
          if (shown) {
            // Every prefix of the path is named by the same read.
            for (let i = 1; i <= words.length; i++) {
              cache.set(pathKey(words.slice(0, i)), {
                efs: ctx.efs,
                key: ctx.key,
                edits: count,
                segments: shown.slice(0, i),
              });
            }
          } else {
            const before = cache.get(pathKey(words));
            cache.set(pathKey(words), {
              efs: ctx.efs,
              key: ctx.key,
              edits: count,
              // A failed re-read keeps the names already shown; a first one shows the words.
              segments: current(before, ctx) ? before?.segments : undefined,
            });
          }
          version.set(version.get() + 1);
          wake();
        }
        // Another reader came while paths were read: start again under theirs.
        const after = context.get();
        if (!after || after.efs !== ctx.efs || after.key !== ctx.key) continue;
        for (const [k, c] of homes) if (!current(c, ctx)) homes.delete(k);
        const homeBatch = [...wantedHomes.values()].filter(
          (a) => !fresh(homes.get(a.toLowerCase()), ctx, count),
        );
        wantedHomes.clear();
        for (const address of homeBatch) {
          if (scope.signal.aborted) return;
          const got = await readHome(ctx.efs, address, {
            lens: ctx.lens,
            langs: ctx.langs,
            signal: scope.signal,
          }).catch(() => undefined);
          const now = context.get();
          if (!now || now.efs !== ctx.efs || now.key !== ctx.key) break;
          const before = homes.get(address.toLowerCase());
          const shown: ShownWord | undefined =
            got === undefined
              ? current(before, ctx)
                ? before?.segments?.[0]
                : undefined
              : got === null
                ? unlabelledHome(address)
                : { word: address, name: got.text, labelled: true, by: got.by };
          homes.set(address.toLowerCase(), {
            efs: ctx.efs,
            key: ctx.key,
            edits: count,
            segments: shown ? [shown] : undefined,
          });
          version.set(version.get() + 1);
          wake();
        }
      }
    } finally {
      running = false;
      reading.set(false);
      // Asked while the last read ran: read those too (before anyone waiting is told).
      if ((wanted.size > 0 || wantedHomes.size > 0) && !scope.signal.aborted) schedule();
      wake();
    }
  }

  return {
    reading,
    segments(words) {
      version.get();
      const ctx = context.get();
      if (!ctx || words.length === 0) return asWords(words);
      const c = cache.get(pathKey(words));
      if (!fresh(c, ctx, edits.get())) ask(words);
      return (current(c, ctx) ? c?.segments : undefined) ?? asWords(words);
    },
    home(address) {
      version.get();
      const ctx = context.get();
      if (!ctx || !address) return unlabelledHome(address);
      const c = homes.get(address.toLowerCase());
      if (!fresh(c, ctx, edits.get())) {
        if (!wantedHomes.has(address.toLowerCase()))
          wantedHomes.set(address.toLowerCase(), address);
        schedule();
      }
      return (current(c, ctx) ? c?.segments?.[0] : undefined) ?? unlabelledHome(address);
    },
    load(paths, signal) {
      const ctx = context.get();
      if (!ctx) return Promise.resolve();
      const asked = paths.filter((p) => p.length > 0);
      const known = () => {
        const now = context.get();
        if (!now) return true;
        const count = edits.get();
        return asked.every((p) => fresh(cache.get(pathKey(p)), now, count));
      };
      if (known()) return Promise.resolve();
      for (const p of asked) ask(p);
      // Said at once (never from a render: load is called by a pane's own read), so nothing
      // waiting for the names to settle sees a gap before the batch starts.
      reading.set(true);
      return new Promise<void>((resolve) => {
        const done = () => {
          const busy = running || scheduled || wanted.size > 0;
          if (!known() && busy && !signal?.aborted && !scope.signal.aborted) return;
          waiters.delete(done);
          signal?.removeEventListener('abort', done);
          resolve();
        };
        waiters.add(done);
        signal?.addEventListener('abort', done);
        scope.signal.addEventListener('abort', done);
      });
    },
  };
}

/** One word as shown: a label as labels are (labelParts), a word as words are (wordParts). */
export function shownParts(w: ShownWord): VisibleParts {
  return w.labelled ? labelParts(w.name) : wordParts(w.word);
}

/** A path as shown, `/Cars/Tesla` (each word its name): pathParts with labels. */
export function shownPathParts(words: readonly ShownWord[]): VisibleParts {
  const parts: VisiblePart[] = [];
  for (const w of words) parts.push('/', ...shownParts(w));
  return parts.length > 0 ? parts : ['/'];
}

/** The plain form (hidden code points as "[U+XXXX]"): the tab title, a review's text. */
export const shownPathText = (words: readonly ShownWord[]): string =>
  plainVisible(shownPathParts(words));

/** Whether any word shows a label (then its words are offered beside it). */
export const anyLabelled = (words: readonly ShownWord[]): boolean => words.some((w) => w.labelled);

/**
 * The words as a title attribute beside a label (`/cars/tesla`), or undefined when nothing is
 * labelled (the words are already what's shown).
 */
export function wordsTitle(words: readonly ShownWord[]): string | undefined {
  if (!anyLabelled(words)) return undefined;
  return plainVisible(words.flatMap((w) => ['/', ...wordParts(w.word)]));
}

/** The network's label (efs.config.json), when the view is on one. */
export function networkLabel(network: NetworkState): string | undefined {
  return 'network' in network ? network.network.definition.label || undefined : undefined;
}

/**
 * The realm's root as named. Not a property: the SDK's label reads don't take the root as a
 * subject, so this is the root's fallback text, the network's label (efs.config.json), else "Root".
 */
export interface RootName {
  readonly text: string;
  /** The network's label: data, shown as a label is (translate="no", dir="auto"). */
  readonly data: boolean;
}

export function rootName(network: NetworkState, t: Translator['t']): RootName {
  const label = networkLabel(network);
  return label ? { text: label, data: true } : { text: t('files.location.root'), data: false };
}

/** The root's name as plain text (a review, an attribute). */
export const rootText = (root: RootName): string =>
  root.data ? plainVisible(labelParts(root.text)) : root.text;

/**
 * A shared path's last word by its name (plain): a place's own heading. Navigation only: anything
 * that says what a save writes (a review, an approval, the banner) names a path by its words
 * (navigation.ts pathShown), never by a label, which anyone in the Lens can set.
 */
export function lastName(names: PlaceNames | undefined, words: readonly string[]): string {
  const last = (names?.segments(words) ?? asWords(words)).at(-1);
  return last ? plainVisible(shownParts(last)) : '';
}

/**
 * A home as shown in navigation: its label (shown as labels are), else its short address. The
 * address stays reachable (homeTitle). A review or an approval names a home by its address.
 */
export function homeParts(home: ShownWord): VisibleParts {
  return home.labelled ? labelParts(home.name) : [shortId(home.word)];
}

/** The plain form of homeParts (a tab title, a heading). */
export const homeText = (home: ShownWord): string => plainVisible(homeParts(home));

/** The address beside a labelled home (a title attribute); undefined when the address is shown. */
export const homeTitle = (home: ShownWord): string | undefined =>
  home.labelled ? home.word : undefined;
