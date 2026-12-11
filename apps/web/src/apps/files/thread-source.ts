// The comment thread under a poll, as the UI depends on it: the SDK's text tags (@efs/sdk/tags,
// sdk-v2 b3f9792). "Comment" is this app's word and lives in this file and the UI only; the SDK
// names what it is: a short text tagged at a topic.
//
// - A poll's thread is a topic: the place's own words, then `talk`, then the poll's name without
//   `.poll.json`, folded by the SDK's foldWord and checked by its checkWord (our convention, not a
//   protocol rule). A name the chain's word grammar refuses has no thread, and its rule is shown.
// - A comment is one save (planTextTag: the text/1 record, published if new, and the author's TAG
//   of it at the topic, effect "tags.tag"), reviewed and approved like every other save.
// - A thread is read through the Everyone view (textsAt), in the poll's Lens, newest first, in pages.
//   A text whose authors weren't all read reads on with textAuthorsAt (its row's authorsNext).
//
// The source is injected (ThreadSource) so the model is unit-tested on a fake with the SDK's own
// types; production loads the SDK's functions lazily (the SDK stays out of the startup set).

import type { Efs } from '@efs/sdk';
import type { ParentRef } from '@efs/sdk/files';
import type {
  LookupPage,
  planTextTag,
  TextAuthorsOpts,
  TextRow,
  TextsOpts,
  TextsPage,
  TopicPlace,
} from '@efs/sdk/tags';
import { withFold } from './word-fold.ts';

/** The reason a thread read says UNKNOWN with (the SDK's Reason fits it; the client's own too). */
export interface ThreadReason {
  readonly code: string;
  readonly retry?: string;
  readonly detail?: string;
}

/** The SDK's text-tag surface the thread uses, injected (production: loadThreadSource). */
export interface ThreadSource {
  readonly planTextTag: typeof planTextTag;
  textsAt(efs: Efs, topic: TopicPlace, o: TextsOpts): Promise<TextsPage>;
  /** A text's authors at the topic, read on from a row's authorsNext (the SDK's textAuthorsAt). */
  textAuthorsAt(
    efs: Efs,
    topic: TopicPlace,
    id: TextRow['id'],
    o: TextAuthorsOpts,
  ): Promise<LookupPage<NonNullable<TextRow['author']>>>;
  /** The text Type's byte limit (the SDK's TEXT_MAX_BYTES). */
  readonly TEXT_MAX_BYTES: number;
  /** A text's size as the chain counts it (the SDK's textBytes). */
  textBytes(text: string): number;
}

/** Loads the source a thread reads and plans through. */
export type ThreadSourceLoader = () => Promise<ThreadSource>;

/** The production source: the SDK's own functions, loaded on first use. */
export const loadThreadSource: ThreadSourceLoader = async () => {
  const tags = await import('@efs/sdk/tags');
  return {
    planTextTag: tags.planTextTag,
    textsAt: tags.textsAt,
    textAuthorsAt: tags.textAuthorsAt,
    TEXT_MAX_BYTES: tags.TEXT_MAX_BYTES,
    textBytes: (text) => tags.textBytes(text),
  };
};

/** A thread row (the SDK's): one per (text, author who says yes); see thread-model.ts. */
export type { TextRow };

// ---- A poll's thread ------------------------------------------------------------------------

/** What names a thread: the SDK's foldWord and checkWord (loaded with the SDK). */
export interface ThreadNaming {
  foldWord(segment: string): { ok: true; word: string } | { ok: false; rule: string };
  checkWord(word: string): { ok: true } | { ok: false; code: number; rule: string };
}

export const loadThreadNaming = async (): Promise<ThreadNaming> => {
  const [{ foldWord }, { checkWord }] = await Promise.all([
    import('@efs/sdk'),
    import('@efs/sdk/tags'),
  ]);
  return { foldWord, checkWord };
};

/** The word between the place and the poll's own word. */
export const TALK = 'talk';
const POLL_SUFFIX = '.poll.json';

export type CommentThread =
  /** `words`: the topic (a TopicPlace); `shown`: its whole place ("humanode/talk/view"). */
  | { readonly status: 'ok'; readonly words: readonly string[]; readonly shown: string }
  /** The poll's name isn't a word the chain accepts: no thread, and the rule says why. */
  | { readonly status: 'refused'; readonly rule: string }
  /**
   * Not at a shared place: a home or a created folder. A topic's parent can only be another topic
   * or a word page (the contracts' rule), so <place>/talk/<word> can't exist under one.
   */
  | { readonly status: 'personal' }
  /** The poll's name has a non-ASCII character and the word fold's data couldn't be loaded. */
  | { readonly status: 'foldUnavailable' };

/**
 * A poll's thread, with the word fold's data loaded first when its name needs it (on demand:
 * foldWord can't fold a non-ASCII word before): see commentThread.
 */
export async function commentThreadOf(
  naming: ThreadNaming,
  place: ParentRef,
  pollFileName: string,
  load?: () => Promise<void>,
): Promise<CommentThread> {
  const r = await withFold(() => commentThread(naming, place, pollFileName), load);
  return r.ok ? r.value : { status: 'foldUnavailable' };
}

/**
 * A poll's thread: `<place words>/talk/<folded poll stem>`. Only a shared place (a topic path) can
 * have one; the client never folds (foldWord does) and never judges the word (checkWord does).
 * Throws FOLD_NOT_LOADED as foldWord does: call it through commentThreadOf.
 */
export function commentThread(
  naming: ThreadNaming,
  place: ParentRef,
  pollFileName: string,
): CommentThread {
  if (place.kind !== 'path') return { status: 'personal' };
  const stem = pollFileName.endsWith(POLL_SUFFIX)
    ? pollFileName.slice(0, -POLL_SUFFIX.length)
    : pollFileName;
  const folded = naming.foldWord(stem);
  if (!folded.ok) return { status: 'refused', rule: folded.rule };
  const checked = naming.checkWord(folded.word);
  if (!checked.ok) return { status: 'refused', rule: checked.rule };
  const words = [...place.words, TALK, folded.word];
  return { status: 'ok', words, shown: words.join('/') };
}
