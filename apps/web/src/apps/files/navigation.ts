// Where the person is in the folder tree, in this tab's memory only.
//
// The URL says which folder is shown (its object link, routed through openObject); this keeps the
// trail of folders the person came through, for the breadcrumb. A folder opened by its link with
// no trail (a reload, a shared link) starts a new trail with just itself; the walk up from it
// (folder-trail-state.ts) may then give it the trail from the root, when the names lead back down.
//
// The trail starts at the realm's shared root, or at an address (a home: `base`) when the person
// came in through one: its entries are listed like a folder's, and folders opened below it keep it
// as their start.

import type { Lens, PrincipalId } from '@efs/sdk';
import type { FolderRef, HomeRef, ParentRef, PathRef } from '@efs/sdk/files';
import { type ReadonlySignal, state } from '../../state/signals.ts';
import type { EditAsk } from './edit-ask.ts';
import type { ViewPath } from './folder-requests.ts';
import type { TrailName } from './folder-trail.ts';

/** One folder opened from a row: the FolderRef the row pointed at, and the name it was shown as. */
export interface NavStep {
  readonly folder: FolderRef;
  readonly name: string;
  /**
   * How the walk up from a folder opened by its link named it (folder-trail.ts), when this step
   * came from that walk: whose name it is, and whether it's settled. Rows clicked through have none.
   */
  readonly named?: TrailName;
}

export interface FolderNav {
  /** The folders opened below the trail's start (the realm's root, or `base`), in order. */
  readonly path: ReadonlySignal<readonly NavStep[]>;
  /**
   * Where the trail starts when it isn't the realm's root: an address (a home), with its owner, or a
   * shared path (a topic's words), which nobody owns.
   */
  readonly base: ReadonlySignal<HomeRef | PathRef | undefined>;
  /** The URL arrived at an address: its entries are listed, and the trail starts there. */
  arriveHome(home: HomeRef): void;
  /** The URL arrived at a shared path: its named entries are listed, and the trail starts there. */
  arrivePath(path: PathRef): void;
  /**
   * Every address the person opened or came through in this tab, in that order (tab memory only):
   * the tree keeps each beside the root, so leaving one never loses the way back.
   */
  readonly homes: ReadonlySignal<readonly HomeRef[]>;
  /** Keeps an address in `homes` (once, whatever its case; with the owner a read saw, when one did). */
  rememberHome(home: HomeRef): void;
  /**
   * Every shared path the person opened in this tab, in that order (tab memory only): the tree
   * keeps each beside the root, nested under the opened paths above it. Their own navigation, not
   * a list a view chose (the raw sub-paths stay in Entries' own group).
   */
  readonly paths: ReadonlySignal<readonly PathRef[]>;
  /**
   * A link named something not at its parent, so its sub-path opened instead: Entries says so at
   * that sub-path (`words`), until the person goes elsewhere (PM 2026-12-09).
   */
  readonly notNamed: ReadonlySignal<NotNamed | undefined>;
  /**
   * A file this tab just saved, by the readable link it is opened with: that link opens the file
   * by its subject, with no name lookup (which may lag the save). Read without removing it
   * (`savedAt`), so a run cut short and run again still has it; removed once its answer is set
   * (`answeredSaved`), or at the next navigation to any other link (`leftFor`).
   */
  rememberSaved(readable: string, subject: string): void;
  savedAt(readable: string): string | undefined;
  answeredSaved(readable: string): void;
  leftFor(link: string | undefined): void;
  /**
   * Where the operator's start link landed when it is a name (`#/Guide` falls to `guide/`, or
   * names a folder): that place is the start page too, on its Overview (PM 2026-12-09). Kept with
   * the start link it came from (`from`): it counts only while that is still the start link, and
   * is forgotten with the realm (`reachedStart(undefined)`).
   */
  readonly startAt: ReadonlySignal<StartAt | undefined>;
  reachedStart(at: StartAt | undefined): void;
  notNamedAt(n: NotNamed | undefined): void;
  /**
   * Whether the person has been browsing folders in this tab (they opened the realm's root). Until
   * then a file link opened fresh lists nothing: no reads it doesn't need.
   */
  readonly browsing: ReadonlySignal<boolean>;
  /** Marks the tab as browsing (the realm's root is on screen). */
  startBrowsing(): void;
  /** Opens a folder from a row of the folder now shown. */
  open(step: NavStep): void;
  /** Back to the root (0), or to the folder at `depth` (1 is the first opened). */
  back(depth: number): void;
  /** A folder opened by its link (a reload, a shared link): it becomes the only folder opened. */
  resetTo(step: NavStep): void;
  /**
   * A folder chosen in the tree, or reached by a path: the trail becomes the names from its start
   * to it (the realm's root, or the address `base`).
   */
  goTo(steps: readonly NavStep[], base?: HomeRef): void;
  /**
   * The URL arrived at `folder` (undefined: the realm's root): back along the trail to it when it's
   * there (Back, the breadcrumb), else a trail of its own (resetTo). Nothing when it's the last.
   */
  arrive(folder: FolderRef | undefined): void;
  /**
   * Remembers the Lens a file row was shown in, before the file opens. The Preview reads that
   * file in it, so a file listed as "yours" isn't "not present" there. Tab memory only: links
   * stay clean object links, and a copied link never carries the person's trust list.
   */
  rememberLens(subject: string, lens: Lens): void;
  /** The Lens `subject` was last listed in, in this tab. */
  lensFor(subject: string): Lens | undefined;
  /**
   * Remembers the name a file row was shown under, before the file opens: the Preview's heading,
   * its "Save a copy" name and the tab title read it. Tab memory only, like the Lens: a file's
   * name belongs to the folder entry it was opened from, never to its link.
   */
  rememberName(subject: string, name: string): void;
  /** The name `subject` was last listed under, in this tab (a signal read: views follow it). */
  nameFor(subject: string): string | undefined;
  /**
   * A listing page arrived: a remembered file listed there once, under another name (renamed since
   * it was opened), is remembered under the name shown now. Files not already remembered aren't
   * added, and one listed twice in the page is left as it was opened.
   */
  relist(rows: readonly { readonly subject: string; readonly name: string }[]): void;
  /**
   * The Wiki's "Edit README": the Preview opens its editor on this file (its subject,
   * lowercase) once it shows it as verified text it can edit (edit-ask.ts). `from` is the route's
   * link the ask was made at. One at a time, this tab.
   */
  readonly editAsked: ReadonlySignal<EditAsk | undefined>;
  editOnOpen(subject: string, from: string | undefined): void;
  /**
   * The ask ends, edited or not: the file settled, or the person went elsewhere. Only `ask`
   * itself: a newer one stays.
   */
  endEditAsk(ask: EditAsk): void;
  /**
   * Counts the times the Preview asked to come to the front again on the same link: the shell
   * keys its fronting on this (AppMount.frontAgain), so "Edit README" on a file the Preview
   * already shows still brings the editor to the front on a phone.
   */
  readonly fronts: ReadonlySignal<number>;
  frontAgain(): void;
  /**
   * The media gate: `subject` (a file's subject, or a version's record id: preview-model.ts
   * gateKey) was opened from a tag's public tier (nobody the person trusts vouched for it), so the
   * Preview shows its Type, size and author before any content.
   */
  gate(subject: string): void;
  /** "Show preview": the person lifted the gate for `subject` (this tab). */
  ungate(subject: string): void;
  readonly gated: ReadonlySignal<ReadonlySet<string>>;
}

/**
 * The path from the realm's root to the folder now shown, by the names on the trail: what a folder
 * restore (or move) gives the SDK so it can check the folder never lands inside itself. Unknown
 * once the trail starts at a folder opened by its link (its name, and its parents, aren't known
 * here). The SDK checks the path against the chain, so a stale trail is refused, not trusted.
 */
export function viewPath(path: readonly NavStep[], root: ParentRef): ViewPath | undefined {
  if (path.some((step) => step.name === '')) return undefined;
  return { from: root, segments: path.map((step) => step.name) };
}

/**
 * The same place, whatever the case of its id: a folder by its record, a home by its address, a
 * shared path by its folded words.
 */
export function sameParent(a: ParentRef | undefined, b: ParentRef | undefined): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  return parentKey(a) === parentKey(b);
}

/**
 * A place's id for the client's own maps (never a chain key): a folder's record, "home:0x…",
 * "path:" and the shared path's folded words, or "root" for the shared root.
 */
export function parentKey(p: ParentRef): string {
  if (p.kind === 'root') return 'root';
  if (p.kind === 'folder') return p.directory.toLowerCase();
  if (p.kind === 'home') return `home:${p.address.toLowerCase()}`;
  return `path:${p.words.join('/')}`;
}

/**
 * A shared path as a reader says it, every word: `/fresh/place/` (never a folder's display name,
 * which is only the last word). Undefined for a folder or an address.
 */
export function pathShown(p: ParentRef): string | undefined {
  return p.kind === 'path' ? `/${p.words.join('/')}/` : undefined;
}

/**
 * Who a place belongs to, where a read saw it: a folder's creator, a home's author; nobody owns a
 * shared path or the shared root.
 */
export function ownerOf(p: ParentRef): PrincipalId | undefined {
  return p.kind === 'path' || p.kind === 'root' ? undefined : p.owner;
}

export interface NotNamed {
  /** The sub-path that opened instead, and its link (the redirect's). */
  readonly words: readonly string[];
  readonly link: string;
  /** Not yet arrived at: the redirect to `link` is the one navigation that keeps it. */
  readonly pending: boolean;
  readonly name: string;
  /** The parent path's words; undefined at the realm's root. */
  readonly parent: readonly string[] | undefined;
}

/** Where a start link that is a name landed (`link`), and that start link (`from`). */
export interface StartAt {
  readonly from: string;
  readonly link: string;
}

/** Whether `link` is where the start link `start` landed when it is a name. */
export function landedFromStart(
  at: StartAt | undefined,
  start: string | undefined,
  link: string,
): boolean {
  return at !== undefined && start !== undefined && at.from === start && at.link === link;
}

export function createFolderNav(): FolderNav {
  const path = state<readonly NavStep[]>([]);
  const base = state<HomeRef | PathRef | undefined>(undefined);
  const homes = state<readonly HomeRef[]>([]);
  const paths = state<readonly PathRef[]>([]);
  const notNamed = state<NotNamed | undefined>(undefined);
  const saved = new Map<string, string>();
  const startAt = state<StartAt | undefined>(undefined);
  const rememberHome = (home: HomeRef) => {
    const id = home.address.toLowerCase();
    const now = homes.get();
    const at = now.findIndex((h) => h.address.toLowerCase() === id);
    if (at < 0) {
      homes.set([...now, home]);
      return;
    }
    // The newest read's owner wins (it can change: a Safe deployed, a delegation set); a home
    // known only by its address never replaces one a read saw.
    if (!home.owner || now[at]?.owner === home.owner) return;
    homes.set(now.map((h, i) => (i === at ? home : h)));
  };
  const browsing = state(false);
  const lenses = new Map<string, Lens>();
  const names = state<ReadonlyMap<string, string>>(new Map());
  const editAsked = state<EditAsk | undefined>(undefined);
  const fronts = state(0);
  const gated = state<ReadonlySet<string>>(new Set());
  return {
    gated,
    gate(subject) {
      const id = subject.toLowerCase();
      if (gated.get().has(id)) return;
      gated.set(new Set([...gated.get(), id]));
    },
    ungate(subject) {
      const id = subject.toLowerCase();
      if (!gated.get().has(id)) return;
      const next = new Set(gated.get());
      next.delete(id);
      gated.set(next);
    },
    rememberLens(subject, lens) {
      lenses.set(subject.toLowerCase(), lens);
    },
    lensFor(subject) {
      return lenses.get(subject.toLowerCase());
    },
    rememberName(subject, name) {
      const id = subject.toLowerCase();
      if (names.get().get(id) === name) return;
      names.set(new Map(names.get()).set(id, name));
    },
    nameFor(subject) {
      return names.get().get(subject.toLowerCase());
    },
    relist(rows) {
      const now = names.get();
      const seen = new Map<string, string | null>();
      for (const { subject, name } of rows) {
        const id = subject.toLowerCase();
        if (!now.has(id)) continue;
        seen.set(id, seen.has(id) ? null : name);
      }
      let next: Map<string, string> | undefined;
      for (const [id, name] of seen) {
        if (name === null || now.get(id) === name) continue;
        next ??= new Map(now);
        next.set(id, name);
      }
      if (next) names.set(next);
    },
    editAsked,
    editOnOpen(subject, from) {
      editAsked.set({ subject: subject.toLowerCase(), from });
    },
    endEditAsk(ask) {
      if (editAsked.get() === ask) editAsked.set(undefined);
    },
    fronts,
    frontAgain() {
      fronts.set(fronts.get() + 1);
    },
    path,
    base,
    homes,
    rememberHome,
    paths,
    notNamed,
    startAt,
    reachedStart(at) {
      const now = startAt.get();
      if (now?.from !== at?.from || now?.link !== at?.link) startAt.set(at);
    },
    rememberSaved(readable, subject) {
      saved.set(readable, subject);
    },
    savedAt(readable) {
      return saved.get(readable);
    },
    answeredSaved(readable) {
      saved.delete(readable);
    },
    leftFor(link) {
      for (const readable of saved.keys()) if (readable !== link) saved.delete(readable);
    },
    notNamedAt(n) {
      if (notNamed.get() !== n) notNamed.set(n);
    },
    arriveHome(home) {
      browsing.set(true);
      rememberHome(home);
      const now = base.get();
      if (
        now?.kind !== 'home' ||
        now.address.toLowerCase() !== home.address.toLowerCase() ||
        now.owner !== home.owner
      ) {
        base.set(home);
      }
      if (path.get().length > 0) path.set([]);
    },
    arrivePath(at) {
      browsing.set(true);
      const key = parentKey(at);
      if (!paths.get().some((p) => parentKey(p) === key)) paths.set([...paths.get(), at]);
      const now = base.get();
      if (now?.kind !== 'path' || parentKey(now) !== parentKey(at)) base.set(at);
      if (path.get().length > 0) path.set([]);
    },
    browsing,
    startBrowsing() {
      if (!browsing.get()) browsing.set(true);
    },
    open(step) {
      browsing.set(true);
      path.set([...path.get(), step]);
    },
    resetTo(step) {
      // A folder opened by its own link: where it hangs isn't known, so the trail is just it.
      browsing.set(true);
      if (base.get()) base.set(undefined);
      path.set([step]);
    },
    goTo(steps, home) {
      browsing.set(true);
      if (home) rememberHome(home);
      if (base.get() !== home) base.set(home);
      path.set([...steps]);
    },
    back(depth) {
      const now = path.get();
      if (depth < now.length) path.set(now.slice(0, Math.max(0, depth)));
    },
    arrive(folder) {
      if (!folder) {
        // The realm's root: the trail starts there again.
        if (base.get()) base.set(undefined);
        this.back(0);
        return;
      }
      const now = path.get();
      const id = folder.directory.toLowerCase();
      const at = now.findIndex((step) => step.folder.directory.toLowerCase() === id);
      if (at >= 0 && at === now.length - 1) return;
      if (at >= 0) this.back(at + 1);
      else this.resetTo({ folder, name: '' });
    },
  };
}
