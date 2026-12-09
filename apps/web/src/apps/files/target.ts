// What the route's link asks the File Browser to show. The link grammar is the SDK's
// (parseLink; object `~efs/o/<id>`, path `~efs/o/<folder>/<name>…`, revision `~efs/v/…`);
// nothing here parses it by hand.

import type {
  Address,
  Lens,
  LinkRule,
  LinkTarget,
  PathLink,
  SuggestedLens,
  WordDetail,
} from '@efs/sdk';
import { acceptSuggestedLens, link, parseLink } from '@efs/sdk/links';
import type { AppLocation } from '../../shell/apps.ts';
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
  const pa = parseLink(a);
  const pb = parseLink(b);
  return pa.status !== 'INVALID' && pb.status !== 'INVALID' && pa.canonical === pb.canonical;
}

export function linkState(location: AppLocation): LinkState {
  if (location.kind !== 'realm' || location.link === '') return { status: 'none' };
  const parsed = parseLink(location.link);
  if (parsed.status === 'INVALID') {
    return parsed.rule === 'bad-word'
      ? { status: 'invalid', rule: 'bad-word', word: parsed.word, detail: parsed.detail }
      : { status: 'invalid', rule: parsed.rule };
  }
  const { target, canonical } = parsed;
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
  const parsed = parseLink(text);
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
