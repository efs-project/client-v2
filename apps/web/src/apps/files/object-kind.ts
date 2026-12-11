// What an object link (`~efs/o/<id>`) names: a folder or a file. Since sdk-v2 c8ed37a an id's kind
// is fixed by the id (a folder is a record only its creator can publish; a file is a subject).
//
// openObject decides, first and alone: the kind is a property of the id (a directory record is a
// folder, whatever else exists), never inferred from whether a HEAD happens to read PRESENT. For
// a file it also returns the file opened under the Lens (`open`), which the Preview reuses once;
// the kind and the HEAD are read in one batch, so a file link costs what opening the file does.
// A FILE whose `open` is UNKNOWN (its HEAD failed on every endpoint) shows in the file's pane with
// Try again, which opens it afresh. Until it answers, nothing reads the id as a missing file, so
// a folder's link never shows "Confirmed not present".
//
// A path link (`~efs/o/<folder>/<name>…`) is looked up with openPath, then opened by what its
// names lead to, the way clicking through them would: a folder by its own link with the trail of
// folders it came through, a file by its own link, read in the Lens its row was chosen in. The URL
// is replaced with that object link (rename-proof, as every link the app gives out). A path that
// leads nowhere says which name, and why.
//
// A file no one in the view's Lens has a version of is read in its own place (you, then its
// creator, then that Lens), as a folder is: a link to it never reads "not present" for that alone.
//
// The kind always answers for the link in the URL and the session now: while a new link (or the
// same link in a new session) resolves it is pending, or a folder already known in this tab,
// never an earlier answer. So nothing acting on it (the listing following the URL with its trail)
// can mistake the folder just left for the one arrived at, or "no reader yet" for an answer.

import type { Efs, HomeLink, Lens, PathLink, Reason, SubjectId } from '@efs/sdk';
import type { FolderRef, HomeRef, OpenResult, PathOpen, PathRef } from '@efs/sdk/files';
import { acceptSuggestedLens, link as linkOf } from '@efs/sdk/links';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { computed, type ReadonlySignal, state } from '../../state/signals.ts';
import { LENS_TOO_WIDE } from '../../ui/outcome.ts';
import { placeLens, rootFolder } from './folder-model.ts';
import { lookUpName } from './name-lookup.ts';
import type { FolderNav, NavStep } from './navigation.ts';
import { type LinkState, placeLink, sameLink } from './target.ts';

export type ObjectKind =
  /** Not an object link (a revision link, the realm root, an app route): nothing to resolve. */
  | { readonly status: 'none' }
  | { readonly status: 'pending' }
  | { readonly status: 'folder'; readonly folder: FolderRef }
  /**
   * A shared path (a topic's words): nobody owns it, and its named entries are listed like a
   * folder's. Known from the link alone: no read. `notNamed`: a name link found no entry of that
   * name in the reader's view, so the same words as a sub-path are shown below it, while the
   * address stays the name link (PM 2026-12-11: an absence is never written into the address).
   */
  | {
      readonly status: 'path';
      readonly path: PathRef;
      readonly notNamed?: NotNamed;
    }
  /** An address (a home): its owner as of the read, and the Lens to list it in (openHome's). */
  | { readonly status: 'home'; readonly home: HomeRef; readonly lens: Lens }
  /**
   * A file, opened under `lens` (its HEAD may still be absent under it). `named`: it was found by a
   * name link (`#/humanode/README.md`): its subject, and the shared path it is named at (none at
   * the realm's root).
   */
  | {
      readonly status: 'file';
      readonly open: OpenResult;
      readonly lens: Lens | undefined;
      readonly named?: { readonly subject: SubjectId; readonly at?: PathRef };
    }
  /** Nothing has this id (no folder record, no created subject), as of the read. */
  | { readonly status: 'absent' }
  | { readonly status: 'invalid'; readonly reason: Reason }
  | { readonly status: 'unknown'; readonly reason: Reason }
  /**
   * A path link whose names lead nowhere under its Lens, at `name`: nothing has that name there
   * (absent), an author in the Lens removed it with hide (masked), or it is a file, so the path
   * can't go below it (notFolder).
   */
  | {
      readonly status: 'noPath';
      readonly why: 'absent' | 'masked' | 'notFolder';
      readonly name: string;
    };

/**
 * A name link that found nothing named so in the reader's view: the name, and the parent path's
 * words it was looked up at (undefined at the realm's root).
 */
export interface NotNamed {
  readonly name: string;
  readonly parent: readonly string[] | undefined;
}

const loadFiles = async () => import('@efs/sdk/files');

export interface ObjectKindState {
  readonly kind: ReadonlySignal<ObjectKind>;
  /** Reads the id again (after UNKNOWN). */
  retry(): void;
}

/**
 * The Lens an object link is read in: the link's own when it carries one (the sharer's view);
 * otherwise "you first" (D10): the connected account, then the Lens it was listed in this tab (the
 * place's owner, then the default), else the default. Undefined is the SDK's default.
 */
export function readLens(
  efs: Efs,
  l: LinkState,
  nav: FolderNav | undefined,
  reader: string | undefined,
): Lens | undefined {
  if (l.status !== 'target') return undefined;
  if (l.lens) return l.lens;
  const listed = l.target.kind === 'file' ? nav?.lensFor(l.target.subject) : undefined;
  return reader ? efs.lens.mineFirst(reader as never, listed ?? efs.lens.default) : listed;
}

/**
 * A file's own place: you, then its creator, then that Lens (`efs.lens.place`). The SDK refuses a
 * Lens of more than 64 accounts (EfsFault LIMIT, sdk-v2 bdcbe6e), which a base of 63 or 64 can
 * reach: that is LENS_TOO_WIDE, said as an outcome, never a crash. Any other fault is thrown on.
 */
export function ownPlace(
  efs: Efs,
  o: { readonly reader?: string; readonly owner: string; readonly base: Lens },
): Lens | typeof LENS_TOO_WIDE {
  try {
    return efs.lens.place({
      ...(o.reader ? { reader: o.reader as never } : {}),
      owner: o.owner as never,
      base: o.base,
    });
  } catch (error) {
    // Duck-typed: this module is startup code and never imports an SDK value.
    const fault = error as { readonly name?: unknown; readonly code?: unknown } | null;
    if (fault?.name === 'EfsFault' && fault.code === 'LIMIT') return LENS_TOO_WIDE;
    throw error;
  }
}

/**
 * The Lens a name link's name is looked up in (the reader's own place Lens at its parent: a
 * suggested view isn't applied at a shared path yet), as its principals in order, lowercase: the
 * name lookup's key. A Lens the SDK refuses (too wide) keys as such; the lookup says so.
 */
export function nameLensKey(
  efs: Efs,
  l: Extract<LinkState, { status: 'named' }>,
  reader: string | undefined,
): string {
  try {
    return placeLens(efs, l.parent ?? rootFolder(efs), reader)
      .principals.map((p) => p.toLowerCase())
      .join(',');
  } catch {
    return 'refused';
  }
}

/** What a path that didn't lead to an entry shows. */
function pathKind(
  answer: Exclude<PathOpen, { status: 'PRESENT' }>,
  names: readonly string[],
): ObjectKind {
  if (answer.kind === 'efs.object') return { status: 'absent' };
  switch (answer.status) {
    case 'ABSENT_PROVEN':
    case 'MASKED':
    case 'NOT_A_FOLDER':
      return {
        status: 'noPath',
        why:
          answer.status === 'MASKED'
            ? 'masked'
            : answer.status === 'NOT_A_FOLDER'
              ? 'notFolder'
              : 'absent',
        name: names[answer.segment] ?? '',
      };
    case 'INVALID':
      return { status: 'invalid', reason: answer.reason };
    default:
      return { status: 'unknown', reason: answer.reason };
  }
}

/**
 * Who is reading: the connected account, whatever network the wallet is on (only a save needs the
 * files network; SavingHost.readingAccount). Undefined with no wallet, or on a shared gateway.
 */
export function readerOf(host: AppHost): string | undefined {
  return host.saving.readingAccount.get();
}

/**
 * Follows the route's link and resolves its kind. A folder answer is kept for the tab (it can't
 * change); a file is opened again each time (its HEAD can move); absent and unknown are read again.
 */
export function objectKindState(
  host: AppHost,
  link: ReadonlySignal<LinkState>,
  nav: FolderNav,
  scope: OwnerScope,
): ObjectKindState {
  /** Folders this tab has resolved, by id (a folder stays a folder), in session `foldersFor`. */
  const folders = new Map<string, FolderRef>();
  let foldersFor: Efs | undefined;
  /** The last answer, and the link, session and connected account (its Lens) it is for. */
  const answer = state<{
    readonly key: string;
    readonly efs: Efs | undefined;
    readonly kind: ObjectKind;
  }>({ key: 'none', efs: undefined, kind: { status: 'none' } });
  const readerFor = (l: LinkState) =>
    (l.status === 'target' && !l.lens) ||
    (l.status === 'path' && !l.link.suggested) ||
    (l.status === 'home' && !l.lens) ||
    l.status === 'named'
      ? readerOf(host)
      : undefined;
  // A name link's answer is keyed on the Lens its name is looked up in, by its principals (a
  // Connect, a wallet restore, a lens edit change them): "nothing is named that" is the answer for
  // one view only, and it is asked again in a new one.
  const keyOf = (l: LinkState, reader: string | undefined, efs: Efs | undefined) =>
    l.status === 'named'
      ? `${l.canonical}|${reader ?? ''}|${efs ? nameLensKey(efs, l, reader) : ''}`
      : l.status === 'target' || l.status === 'path' || l.status === 'home'
        ? `${l.canonical}|${reader ?? ''}`
        : l.status;
  const kind = computed<ObjectKind>(() => {
    const l = link.get();
    const efs = verifiedEfs(host.reader.get());
    const a = answer.get();
    if (l.status === 'path' || l.status === 'home' || l.status === 'named') {
      return a.key === keyOf(l, readerFor(l), efs) && a.efs === efs
        ? a.kind
        : { status: 'pending' };
    }
    if (l.status === 'topic')
      return l.words
        ? { status: 'path', path: { kind: 'path', words: l.words } }
        : { status: 'none' };
    if (l.status !== 'target' || l.target.kind !== 'file') return { status: 'none' };
    if (a.key === keyOf(l, readerFor(l), efs) && a.efs === efs) return a.kind;
    const folder =
      efs && efs === foldersFor ? folders.get(l.target.subject.toLowerCase()) : undefined;
    return folder ? { status: 'folder', folder } : { status: 'pending' };
  });
  let resolved: string | undefined;
  let resolvedEfs: Efs | undefined;
  let run: OwnerScope | undefined;
  let attempt = 0;
  const resolve = (efs: Efs | undefined, l: LinkState, reader: string | undefined) => {
    run?.dispose();
    run = undefined;
    const key = keyOf(l, reader, efs);
    const set = (k: ObjectKind) => answer.set({ key, efs, kind: k });
    if (efs && l.status === 'path') {
      followPath(efs, l.link, reader, set);
      return;
    }
    if (efs && l.status === 'named') {
      followName(efs, l, reader, set);
      return;
    }
    if (efs && l.status === 'home') {
      const homeLink: HomeLink = {
        kind: 'home',
        address: l.address,
        names: l.names,
        ...(l.suggested ? { suggested: l.suggested } : {}),
      };
      if (l.names.length > 0) followPath(efs, homeLink, reader, set);
      else openAddress(efs, l, reader, set);
      return;
    }
    if (!efs || l.status !== 'target' || l.target.kind !== 'file') {
      set({ status: 'none' });
      return;
    }
    const subject = l.target.subject;
    const id = subject.toLowerCase();
    const folder = folders.get(id);
    if (folder) {
      set({ status: 'folder', folder });
      return;
    }
    const mine = scope.child();
    run = mine;
    const lens = readLens(efs, l, nav, reader);
    const o = { signal: mine.signal, ...(lens ? { lens } : {}) };
    set({ status: 'pending' });
    void (async () => {
      try {
        const { openFile, openObject } = await loadFiles();
        const object = await openObject(efs, subject, o);
        if (mine.signal.aborted) return;
        if (object.status === 'FOLDER') folders.set(id, object.folder);
        // No author in the view's Lens has a version of this file: read it in its own place, as
        // a folder lists in its owner's (you, then its creator, then that Lens). A file opened
        // from a tag or a link is then never "not present" only because its creator isn't in the
        // reader's Lens. A link carrying its own Lens is read in that Lens alone.
        if (object.status === 'FILE' && object.open.status === 'ABSENT_PROVEN' && !l.lens) {
          const own = ownPlace(efs, {
            ...(reader ? { reader } : {}),
            owner: object.creator,
            base: lens ?? efs.lens.default,
          });
          if (own === LENS_TOO_WIDE) {
            set({ status: 'invalid', reason: { code: LENS_TOO_WIDE, retry: 'never' } as Reason });
            return;
          }
          const before = (lens ?? efs.lens.default).principals.map((p) => p.toLowerCase());
          const widened = own.principals.some((p) => !before.includes(p.toLowerCase()));
          if (widened) {
            const open = await openFile(
              efs,
              { kind: 'file', subject: subject as never },
              { signal: mine.signal, lens: own },
            );
            if (mine.signal.aborted) return;
            nav.rememberLens(subject, own);
            set({ status: 'file', open, lens: own });
            return;
          }
        }
        set(
          object.status === 'FOLDER'
            ? { status: 'folder', folder: object.folder }
            : object.status === 'FILE'
              ? { status: 'file', open: object.open, lens }
              : object.status === 'ABSENT_PROVEN'
                ? { status: 'absent' }
                : object.status === 'INVALID'
                  ? { status: 'invalid', reason: object.reason }
                  : { status: 'unknown', reason: object.reason },
        );
      } catch (error) {
        if (mine.signal.aborted) return;
        console.error(error);
        set({
          status: 'unknown',
          reason: { code: 'CLIENT_ERROR', retry: 'transient' } as Reason,
        });
      }
    })();
  };
  /**
   * An address (a home): its owner, as of the read, and the Lens to list it in (the link's own,
   * else you, then the address, then the default). Its entries list like a folder's.
   */
  const openAddress = (
    efs: Efs,
    l: Extract<LinkState, { status: 'home' }>,
    reader: string | undefined,
    set: (k: ObjectKind) => void,
  ) => {
    const mine = scope.child();
    run = mine;
    set({ status: 'pending' });
    const { signal } = mine;
    void (async () => {
      try {
        const { openHome } = await loadFiles();
        const home = await openHome(efs, l.address, {
          signal,
          ...(reader ? { reader: reader as never } : {}),
          base: efs.lens.default,
        });
        if (signal.aborted) return;
        set(
          home.status === 'PRESENT'
            ? { status: 'home', home: home.home, lens: l.lens ?? home.lens }
            : { status: 'unknown', reason: home.reason },
        );
      } catch (error) {
        if (signal.aborted) return;
        console.error(error);
        set({ status: 'unknown', reason: { code: 'CLIENT_ERROR', retry: 'transient' } as Reason });
      }
    })();
  };
  /** Looks a path link up, then opens what it leads to by its own link (or says why not). */
  const followPath = (
    efs: Efs,
    l: PathLink | HomeLink,
    reader: string | undefined,
    set: (k: ObjectKind) => void,
  ) => {
    const mine = scope.child();
    run = mine;
    set({ status: 'pending' });
    const { signal } = mine;
    const root = rootFolder(efs);
    void (async () => {
      try {
        const { openPath } = await loadFiles();
        if (signal.aborted) return;
        // A link's suggested Lens is the sender's view, read for this link (plan B): the SDK never
        // applies a suggestion itself, so it is passed as `lens`, alone (no reader, no base). With
        // none, openPath's own: you first, then the start folder's creator, then the default. The
        // Lens comes back with the answer, and the file opens in it.
        const answer = await openPath(
          efs,
          l,
          l.suggested
            ? { signal, lens: acceptSuggestedLens(l.suggested) }
            : { signal, ...(reader ? { reader: reader as never } : {}), base: efs.lens.default },
        );
        if (signal.aborted) return;
        if (answer.status === 'PRESENT') {
          arrive(l, answer, root);
          return;
        }
        set(pathKind(answer, l.names));
      } catch (error) {
        if (signal.aborted) return;
        console.error(error);
        set({ status: 'unknown', reason: { code: 'CLIENT_ERROR', retry: 'transient' } as Reason });
      }
    })();
  };
  /**
   * A name link (`#/humanode/README.md`, `#/notes`): the name is looked up first at its parent (a
   * shared path, else the realm's root), case kept, in that place's Lens. A file opens here and the
   * readable link stays in the address bar; a folder opens by its own link. Nothing named that (or
   * hidden there): the same words as a sub-path are shown, and the address stays the name link. A
   * read that can't answer says so (Try again), never falls through to the sub-path.
   */
  // A start link that is a name: where it landed is the start page too.
  const landed = (l: Extract<LinkState, { status: 'named' }>, to: string) => {
    const start = host.startLink?.get();
    if (start !== undefined && sameLink(l.canonical, start))
      nav.reachedStart({ from: start, link: to });
  };
  const followName = (
    efs: Efs,
    l: Extract<LinkState, { status: 'named' }>,
    reader: string | undefined,
    set: (k: ObjectKind) => void,
  ) => {
    const mine = scope.child();
    run = mine;
    set({ status: 'pending' });
    const { signal } = mine;
    const from = l.parent ?? rootFolder(efs);
    void (async () => {
      try {
        const reads = await loadFiles();
        if (signal.aborted) return;
        // The reader's own place Lens: a suggested view isn't applied at a shared path yet.
        const lens = placeLens(efs, from, reader);
        // Read, not taken: a run cut short (aborted) leaves it for the next (PM review 3).
        const saved = nav.savedAt(l.canonical);
        const answer = await lookUpName(
          reads,
          efs,
          {
            from,
            name: l.name,
            ...(l.sub ? { sub: l.sub } : {}),
            lens,
            ...(saved ? { known: { kind: 'file', subject: saved as never } } : {}),
          },
          signal,
        );
        if (!answer) return;
        if (saved) nav.answeredSaved(l.canonical);
        switch (answer.kind) {
          case 'file': {
            const subject = answer.file.subject;
            nav.rememberLens(subject, lens);
            nav.rememberName(subject, l.name);
            set({
              status: 'file',
              open: answer.open,
              lens,
              named: { subject, ...(l.parent ? { at: l.parent } : {}) },
            });
            return;
          }
          case 'folder': {
            // A folder by name: opened by its own link, its trail the place it was named at.
            const folder = answer.folder;
            const to = linkOf({ kind: 'object', subject: folder.directory as never });
            landed(l, to);
            folders.set(folder.directory.toLowerCase(), folder);
            const step = { folder, name: l.name };
            if (l.parent) nav.resetTo(step);
            else nav.goTo([step], undefined);
            // Found in the reader's view, so opened in it: without the link's `@`.
            host.openLink(to, { replace: true });
            return;
          }
          case 'sub': {
            // Nothing in this view is named that: the sub-path is shown below the name link, and
            // the address stays the name link as given, `@` included (PM 2026-12-11: an absence
            // is never written into the address). The answer holds only for this view, keyed on
            // its Lens: a Connect or a new view asks again, and a file named so then opens here.
            // The lookup's answer says nothing about the sub-path itself (resolvePath's
            // ABSENT_PROVEN is the name's segment only), so no link is replaced, even when the
            // sub-path is a registered place.
            landed(l, placeLink(answer.words, l.suggested));
            set({
              status: 'path',
              path: { kind: 'path', words: answer.words },
              notNamed: { name: l.name, parent: l.parent?.words },
            });
            return;
          }
          case 'none':
            set({ status: 'noPath', why: answer.why, name: l.name });
            return;
          case 'invalid':
            set({ status: 'invalid', reason: answer.reason });
            return;
          case 'unknown':
            set({ status: 'unknown', reason: answer.reason });
            return;
        }
      } catch (error) {
        if (signal.aborted) return;
        console.error(error);
        set({ status: 'unknown', reason: { code: 'CLIENT_ERROR', retry: 'transient' } as Reason });
      }
    })();
  };
  /**
   * Opens what a path led to by its own link, in place of the path in the URL. A folder: the trail
   * becomes the folders the names came through, each with its creator (a start other than the
   * realm's root comes first, by its id). A file: the trail stays as it is (as for any file link),
   * and the file is read in the Lens its row was chosen in (the link's own Lens travels in the new
   * link instead).
   */
  const arrive = (
    l: PathLink | HomeLink,
    answer: Extract<PathOpen, { status: 'PRESENT' }>,
    root: FolderRef,
  ) => {
    const target = answer.target;
    const own = l.suggested ? { suggested: l.suggested } : {};
    if (target.kind === 'file') {
      if (!l.suggested) nav.rememberLens(target.subject, answer.lens);
      host.openLink(linkOf({ kind: 'object', subject: target.subject, ...own }), { replace: true });
      return;
    }
    // Where the names start: an address (the trail starts there), or a folder by its id (the
    // realm's root, or a folder off it, first by its short id).
    const first = answer.chain[0]?.folder;
    const home: HomeRef | undefined =
      l.kind === 'home'
        ? first?.kind === 'home'
          ? first
          : { kind: 'home', address: l.address }
        : undefined;
    const start: FolderRef | undefined =
      l.kind === 'path'
        ? first?.kind === 'folder'
          ? first
          : { kind: 'folder', directory: l.folder }
        : undefined;
    const fromRoot = !start || start.directory.toLowerCase() === root.directory.toLowerCase();
    const trail: NavStep[] = fromRoot || !start ? [] : [{ folder: start, name: '' }];
    for (const step of answer.chain) {
      if (step.target.kind === 'folder') trail.push({ folder: step.target, name: step.name });
    }
    folders.set(target.directory.toLowerCase(), target);
    nav.goTo(trail, home);
    host.openLink(linkOf({ kind: 'object', subject: target.directory as never, ...own }), {
      replace: true,
    });
  };
  // A saved file's readable link not used before the person went elsewhere: dropped.
  effect(scope, () => {
    const where = host.location.get();
    nav.leftFor(where.kind === 'realm' ? where.link : undefined);
  });
  effect(scope, () => {
    const efs = verifiedEfs(host.reader.get());
    const l = link.get();
    // An identity change reorders the view ("you first"): a file is read again under it.
    const reader = readerFor(l);
    const key = `${keyOf(l, reader, efs)}|${attempt}`;
    if (key === resolved && efs === resolvedEfs) return;
    // Another session (network, deployment): what was a folder there is unknown here.
    if (efs !== foldersFor) {
      folders.clear();
      foldersFor = efs;
    }
    resolved = key;
    resolvedEfs = efs;
    queueMicrotask(() => resolve(efs, l, reader));
  });
  return {
    kind,
    retry() {
      attempt++;
      const l = link.get();
      resolve(verifiedEfs(host.reader.get()), l, readerFor(l));
    },
  };
}
