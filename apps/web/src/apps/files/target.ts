// What the route's link asks the File Browser to show. The link grammar is the SDK's
// (parseLink; object `~efs/o/<id>`, path `~efs/o/<folder>/<name>…`, revision `~efs/v/…`);
// nothing here parses it by hand.
//
// Shared paths (PM 2026-12-09): links are read with the SDK's shared-path grammar
// (`parseLink(…, { paths: true })`, its default fold). A place is written with its trailing `/`
// (`#/humanode/`); a link without one names something at its parent first (`#/humanode/README.md`,
// case kept) and, when nothing is named that in the reader's view, shows the sub-path below it,
// the address kept (PM 2026-12-11). Address links (`#/0x…/…`) keep the
// home grammar (names under an address, case kept): the client has no reader for an address's
// paths of words yet.

import type {
  Address,
  Lens,
  LinkParse,
  LinkRule,
  LinkTarget,
  PathLink,
  PlaceLinkParse,
  SuggestedLens,
  WordDetail,
} from '@efs/sdk';
import type { ParentRef, PathRef } from '@efs/sdk/files';
import { acceptSuggestedLens, link, parseLink } from '@efs/sdk/links';
import type { AppLocation } from '../../shell/apps.ts';
import type { ShownListing } from './folder-model.ts';
import type { ObjectKind } from './object-kind.ts';
import type { PreviewTarget } from './preview-model.ts';

export type LinkState =
  /** No link (an app route, or a realm's root). */
  | { readonly status: 'none' }
  | {
      readonly status: 'target';
      readonly target: PreviewTarget;
      /** The sharer's Lens, when the link carries one; reads use it instead of the default. */
      readonly lens?: Lens;
      /** The canonical link; the app replaces the URL with it when it differs. */
      readonly canonical: string;
      /**
       * A file opened by its readable link at a path (`#/humanode/README.md`): that link, which
       * the address bar keeps. `canonical` stays the file's object link (drafts and reads key on it).
       */
      readonly readable?: string;
    }
  /**
   * A name at a shared path, or at the realm's root (`parent` undefined): a link without a trailing
   * `/`. Looked up first, case kept (object-kind.ts); when nothing is named that in the reader's
   * view, `sub` (the same words as a sub-path, when they fold to one) is shown below it, and the
   * address stays this link (shownLink).
   */
  | {
      readonly status: 'named';
      readonly parent: PathRef | undefined;
      readonly name: string;
      readonly sub?: readonly string[];
      /**
       * The link's suggested view, as written. Not applied at a shared path yet (PM 2026-12-09):
       * the name is looked up and opened in the reader's own place Lens, and the page says so.
       * Kept for the sub-path shown when nothing is named that: its tag lists read in it.
       */
      readonly suggested?: SuggestedLens;
      readonly canonical: string;
    }
  /**
   * A path from a folder by its id: the names below it, looked up with openPath (the id may not be
   * a folder at all; only the read says). The app opens what the names lead to by its own link.
   */
  | { readonly status: 'path'; readonly link: PathLink; readonly canonical: string }
  /**
   * A tag word the grammar refuses: `word` is that segment as the link spelled it (decoded, not
   * folded: it may hold the characters that broke the rule, so show it with visibleText) and
   * `detail` the reason (the SDK's closed WordDetail, sdk-v2 f27c190).
   */
  | {
      readonly status: 'invalid';
      readonly rule: 'bad-word';
      readonly word: string;
      readonly detail: WordDetail;
    }
  /** Not a link: `rule` says why. */
  | { readonly status: 'invalid'; readonly rule: Exclude<LinkRule, 'bad-word'> }
  /**
   * A tag (a topic: a path of words, `cars/tesla`), folded by the SDK's interim fold (sdk-v2
   * e229ea3: an all-ASCII word is trimmed, spaces become `_`, A–Z become a–z; any other word stays
   * as typed), each word checked against the chain's grammar when it's read.
   */
  | {
      readonly status: 'topic';
      readonly segments: readonly string[];
      /**
       * The folded words (the SDK's fold), when the fold gave them: the topic is then also a shared
       * path, `{ kind: 'path', words }`, whose named entries the Files listing shows above its tags.
       */
      readonly words?: readonly string[];
      readonly lens?: Lens;
      readonly canonical: string;
      /**
       * Shown for a name link that found nothing named so in the reader's view (shownLink): that
       * name link, which stays the address (PM 2026-12-11: an absence is never written into it).
       * `canonical` is the sub-path's own place link, what the page shows and Copy link copies.
       */
      readonly fellFrom?: string;
    }
  /** An address (a home), and names below it (readable once homes are folders' parents). */
  | {
      readonly status: 'home';
      readonly address: Address;
      readonly names: readonly string[];
      readonly lens?: Lens;
      /** The link's suggestion as the SDK parsed it (`lens` is it accepted), for a path below it. */
      readonly suggested?: SuggestedLens;
      readonly canonical: string;
    };

/**
 * Whether two links name the same thing: their canonical forms as the SDK parses them (`humanode/`
 * and `humanode` are one place), else the text itself.
 */
export function sameLink(a: string, b: string): boolean {
  if (a === b) return true;
  const pa = parse(a);
  const pb = parse(b);
  if (pa.status === 'INVALID' || pb.status === 'INVALID') return false;
  if (pa.canonical === pb.canonical) return true;
  // `humanode` (a name first) and `humanode/` (the place) are one start link: a name link counts
  // as its place only when the name as written is the place's last word (`docs/Guide` is not
  // `docs/guide/`, `humanode/README.md` is not `humanode/readme.md/`). A suggested view counts
  // too: `@L/guide` is `@L/guide/`, and neither is `guide/` (PM 2026-12-09).
  const placeOf = (p: typeof pa) => {
    if (p.target.kind !== 'place' || p.target.place?.kind !== 'path') return undefined;
    const words = p.target.place.words;
    if (p.target.name && p.target.name.name !== words.at(-1)) return undefined;
    const suggested = p.target.suggested ? JSON.stringify(p.target.suggested.lens) : '';
    return `${suggested}|${words.join('/')}`;
  };
  const wa = placeOf(pa);
  return wa !== undefined && wa === placeOf(pb);
}

/**
 * The link a file listed at `place` is opened by, in every pane (Entries rows, the Overview's
 * cards, its README): its readable link at a shared path, else (or for a name the SDK can't write
 * as one) its object link (PM 2026-12-09).
 */
export function fileLink(place: ParentRef | undefined, name: string, subject: string): string {
  return (
    (place?.kind === 'path' ? readableLink(place, name) : undefined) ??
    link({ kind: 'object', subject: subject as never })
  );
}

/**
 * A place's own link, as the app already writes each kind: a folder's object link, an address's
 * home link, a shared path's place link (never a suggested Lens: the reader's own view).
 */
export function parentLink(place: ParentRef): string {
  if (place.kind === 'path') return placeLink(place.words);
  if (place.kind === 'home') return link({ kind: 'home', address: place.address, names: [] });
  return link({ kind: 'object', subject: place.directory as never });
}

/**
 * A shared path's link: its words with the trailing `/` (the SDK writes it), and the sender's
 * suggested view when the link it came from carried one.
 */
export function placeLink(words: readonly string[], suggested?: SuggestedLens): string {
  return link({
    kind: 'place',
    place: { kind: 'path', words },
    ...(suggested ? { suggested } : {}),
  });
}

/**
 * A file's readable link at a shared path (`humanode/README.md`), or undefined when its name can't
 * be written as one (the SDK refuses it): the caller uses the file's object link then.
 */
export function readableLink(parent: PathRef, name: string): string | undefined {
  try {
    return link({ kind: 'place', name: { parent: { kind: 'path', words: parent.words }, name } });
  } catch {
    return undefined;
  }
}

/**
 * Where the address goes when the person's own save renamed or moved the file open by its name link
 * `l` (`#/humanode/pm-pass.md`): the old name would open nothing (or someone else's file) there, so
 * a copied address would be a dead link. Renamed in place (`stays`): the same name link with the
 * new name, its parent and any `@` kept as written (the SDK writes it). Moved elsewhere (a folder,
 * whose files link by their object links, `fileLink`), or a name the SDK can't write as a link:
 * the file's object link. Undefined when the address doesn't name the file by its old name (it
 * moved on, or it is an object link, which a rename never breaks).
 */
export function followMove(
  l: LinkState,
  subject: string,
  move: { readonly name: string; readonly toFolder: string; readonly toName: string },
  stays: boolean,
): string | undefined {
  if (l.status !== 'named' || l.name !== move.name) return undefined;
  const object = link({ kind: 'object', subject: subject as never });
  if (!stays)
    return fileLink({ kind: 'folder', directory: move.toFolder as never }, move.toName, subject);
  try {
    return link({
      kind: 'place',
      name: {
        parent: l.parent ? { kind: 'path', words: l.parent.words } : null,
        name: move.toName,
      },
      ...(l.suggested ? { suggested: l.suggested } : {}),
    });
  } catch {
    return object;
  }
}

/**
 * The SDK's shared-path reading of a link, except an address link (`0x…/…`): that keeps the home
 * grammar, its names case kept (`Notes (old)`, `Q&A`: names, not words), until there is a reader
 * for an address's paths of words. Which it is, the home grammar decides first.
 */
function parse(text: string): LinkParse | PlaceLinkParse {
  const home = parseLink(text);
  if (home.status === 'OK' && home.target.kind === 'home') return home;
  const paths = parseLink(text, { paths: true });
  // An address the home grammar refused (`0x…/%20Notes/a.txt`) is never read as words, nor ever
  // a lookup at the top level: the home grammar's refusal stands (PM 2026-12-09).
  if (paths.status === 'OK' && paths.target.kind === 'place') {
    const t = paths.target;
    if (t.place?.kind === 'address' || t.name?.parent?.kind === 'address') return home;
  }
  return paths;
}

/**
 * What the Preview and the panes show for the route's link: a name at a path that turned out to be
 * a file is that file (its object link inside, its readable link in the address bar); a name that
 * nothing has in the reader's view is the sub-path below it (its place link inside, the name link
 * in the address bar), with the link's suggested view for its tag lists, as a place link has.
 */
export function shownLink(l: LinkState, kind: ObjectKind): LinkState {
  if (l.status !== 'named') return l;
  if (kind.status === 'path' && kind.notNamed) {
    const words = kind.path.words;
    return {
      status: 'topic',
      segments: words,
      words,
      ...(l.suggested ? { lens: acceptSuggestedLens(l.suggested) } : {}),
      canonical: placeLink(words, l.suggested),
      fellFrom: l.canonical,
    };
  }
  if (kind.status !== 'file' || !kind.named) return l;
  return {
    status: 'target',
    target: { kind: 'file', subject: kind.named.subject },
    canonical: link({ kind: 'object', subject: kind.named.subject }),
    readable: l.canonical,
  };
}

/**
 * The link of the place on screen, for the location bar's last crumb (undefined: none). At a name
 * link with `@` the suggestion isn't applied (the page says so), so the crumb doesn't carry it; a
 * place link keeps it, its tag lists read in it (PM ruling). At a name nothing has in the reader's
 * view, the place on screen is the sub-path below it: its place link, with its slash, in every
 * case (a step in the path, PM 2026-12-11).
 */
export function crumbLink(here: string, l: LinkState, shown: LinkState | undefined): string {
  if (l.status !== 'named') return here;
  if (shown?.status === 'topic' && shown.fellFrom !== undefined) return shown.canonical;
  return withoutLens(here) ?? here;
}

/**
 * The link Copy link passes on (PM 2026-12-11), decided only from what the page has proved, with no
 * read of its own. At a name nothing has in the reader's view, the sub-path's place link (with its
 * slash) only once the listing's own read of that sub-path proved it a registered place; while
 * that read proves it absent (nobody registered it), hasn't answered, or can't answer, the name
 * link as in the address (without a suggested view, as at any name link). Elsewhere the crumb's.
 */
export function copyLink(
  here: string,
  l: LinkState,
  shown: LinkState | undefined,
  listed: ShownListing | undefined,
): string {
  if (l.status !== 'named' || shown?.status !== 'topic' || shown.fellFrom === undefined)
    return crumbLink(here, l, shown);
  const words = shown.words ?? [];
  const proved =
    listed?.phase === 'page' &&
    !listed.unregistered &&
    listed.folder.kind === 'path' &&
    listed.folder.words.join('/') === words.join('/');
  return proved ? shown.canonical : (withoutLens(here) ?? here);
}

/**
 * Whether the panes wait for a name link's answer before reading anything for it: what it opens
 * (a file beside its path, a folder, or the path below) decides what is listed, so a read of the
 * place left behind would be thrown away (PM 2026-12-09).
 */
/**
 * What Entries says under an address link with names below it (`#/0x…/Docs/a.txt`), which lists
 * no place: `looking` while the names are looked up (the loading line: a link that leads to a
 * folder opens it by its own link once the read answers), `nowhere` once the lookup has answered
 * that they lead nowhere or the link is invalid, `unread` when the read couldn't answer (the
 * Preview has Try again). Undefined for any other link (PM 2026-12-09).
 */
export function addressLinkLine(
  l: LinkState,
  kind: ObjectKind,
): 'looking' | 'nowhere' | 'unread' | undefined {
  if (l.status !== 'home' || l.names.length === 0) return undefined;
  switch (kind.status) {
    case 'noPath':
    case 'absent':
    case 'invalid':
      return 'nowhere';
    case 'unknown':
      return 'unread';
    default:
      return 'looking';
  }
}

export function waitsForName(l: LinkState, kind: ObjectKind): boolean {
  return l.status === 'named' && kind.status === 'pending';
}

export function linkState(location: AppLocation): LinkState {
  if (location.kind !== 'realm' || location.link === '') return { status: 'none' };
  const parsed = parse(location.link);
  if (parsed.status === 'INVALID') {
    return parsed.rule === 'bad-word'
      ? { status: 'invalid', rule: 'bad-word', word: parsed.word, detail: parsed.detail }
      : { status: 'invalid', rule: parsed.rule };
  }
  const { target, canonical } = parsed;
  if (target.kind === 'place') {
    const lens = target.suggested ? { lens: acceptSuggestedLens(target.suggested) } : {};
    const suggested = target.suggested ? { suggested: target.suggested } : {};
    const sub = target.place?.kind === 'path' ? target.place.words : undefined;
    if (target.name) {
      const parent = target.name.parent;
      return {
        status: 'named',
        parent: parent?.kind === 'path' ? { kind: 'path', words: parent.words } : undefined,
        name: target.name.name,
        ...(sub ? { sub } : {}),
        ...suggested,
        canonical,
      };
    }
    // A place (its trailing `/`): a tag that is also a shared path, as before. Its Lens is the tag
    // lists' (as on main); the path's own entries never read in it (PM 2026-12-09).
    return {
      status: 'topic',
      segments: sub ?? [],
      ...(sub ? { words: sub } : {}),
      ...lens,
      canonical,
    };
  }
  if (target.kind === 'topic') {
    return {
      status: 'topic',
      segments: target.segments,
      ...(target.words ? { words: target.words } : {}),
      ...(target.suggested ? { lens: acceptSuggestedLens(target.suggested) } : {}),
      canonical,
    };
  }
  if (target.kind === 'home') {
    return {
      status: 'home',
      address: target.address,
      names: target.names,
      ...(target.suggested
        ? { lens: acceptSuggestedLens(target.suggested), suggested: target.suggested }
        : {}),
      canonical,
    };
  }
  if (target.kind === 'path') return { status: 'path', link: target, canonical };
  if (target.kind === 'revision') {
    return { status: 'target', target: { kind: 'revision', recordId: target.recordId }, canonical };
  }
  return {
    status: 'target',
    target: { kind: 'file', subject: target.subject },
    ...(target.suggested ? { lens: acceptSuggestedLens(target.suggested) } : {}),
    canonical,
  };
}

/**
 * The same link without the Lens it carries (`@…/`, or the older `?lenses=`): the place in the reader's own view. A
 * link's Lens is the sender's suggested view, read for this link only and never stored; undefined
 * when the link carries none (or isn't a link).
 */
export function withoutLens(text: string): string | undefined {
  const parsed = parse(text);
  if (parsed.status === 'INVALID' || !('suggested' in parsed.target) || !parsed.target.suggested)
    return undefined;
  const { suggested: _sender, ...mine } = parsed.target;
  const { app, view, params } = parsed;
  return link(mine as LinkTarget, {
    ...(app ? { app } : {}),
    ...(view ? { view } : {}),
    ...(params?.length ? { params } : {}),
  });
}
