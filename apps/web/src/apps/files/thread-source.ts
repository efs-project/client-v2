// The comment thread under a poll, as the UI depends on it: the SDK's text-tag surface (agreed
// with the SDK dev, 2026-12-10), declared here until it is vendored. "Comment" is this app's word
// and lives in this file and the UI only; the SDK names what it is: a short text tagged at a topic.
//
// - A poll's thread is a topic: the place's own words, then `talk`, then the poll's name without
//   `.poll.json`, folded by the SDK's foldWord and checked by its checkWord (our convention, not a
//   protocol rule). A name the chain's word grammar refuses has no thread, and its rule is shown.
// - A comment is one save (planTextTag: the text/1 record, published if new, and the author's TAG
//   of it at the topic), reviewed and approved like every other save.
// - A thread is read through the Everyone view (textsAt), newest first, in pages.
//
// THE TYPES BELOW ARE THE SDK'S, COPIED BY HAND: replace them with `@efs/sdk/tags`' own at the
// re-vendor (and `productionThreadSource` with a thin adapter over planTextTag and textsAt). Until
// then the production source reads nothing and plans nothing: UNKNOWN, NOT_IN_THIS_VERSION.

import type { Efs, Lens, PrincipalId } from '@efs/sdk';
import type { EfsWriter, SequencePartInput } from '@efs/sdk/actions';
import type { ParentRef } from '@efs/sdk/files';
import type { TopicPlace } from '@efs/sdk/tags';

/** The reason shape a thread read or plan says UNKNOWN with (an SDK Reason fits it). */
export interface ThreadReason {
  readonly code: string;
  readonly retry?: string;
  readonly detail?: string;
}

/** The production source's own code until the re-vendor: said as "not in this version yet". */
export const NOT_IN_THIS_VERSION = 'NOT_IN_THIS_VERSION';

// ---- SDK shapes (to be replaced by @efs/sdk/tags' at the re-vendor) ---------------------------

/** planTextTag's input: the topic, and the text (the text Type's rule: 1–255 bytes, no controls). */
export interface TextTagInput {
  readonly topic: TopicPlace;
  readonly text: string;
}

/** What planTextTag's review shows: where, what, what it registers, and what it asks. */
export interface TextTagReview {
  readonly kind: 'efs.textTagReview';
  readonly author: PrincipalId;
  readonly topic: { readonly words: readonly string[]; readonly id: `0x${string}` };
  /** Topic words or paths this save registers (each missing prefix, root first). */
  readonly newTopics: readonly { readonly words: readonly string[]; readonly id: `0x${string}` }[];
  readonly text: string;
  readonly bytes: number;
  /** The text/1 record (the thing tagged): published by this save unless it exists already. */
  readonly record: `0x${string}`;
  readonly newRecord: boolean;
  readonly prompts: { readonly sequential: number; readonly atomicBatch: number };
  readonly gas: { readonly perPart: readonly number[]; readonly schedule: string };
}

/**
 * Refused before anything is signed. ALREADY_TAGGED: the author already said yes to this text at
 * this topic (any yes). TOPIC_ABSENT: the topic named doesn't exist (the client passes plain words,
 * which the plan registers, so it shouldn't happen here).
 */
export type TextTagRefusalCode =
  | 'TEXT_EMPTY'
  | 'TEXT_TOO_LONG'
  | 'TEXT_NOT_ALLOWED'
  | 'ALREADY_TAGGED'
  | 'TOPIC_ABSENT';

export type TextTagPlanResult =
  | {
      readonly kind: 'efs.textTagPlan';
      readonly status: 'PLANNED';
      /** The usual journaled save: its effect is "tags.tag". */
      readonly parts: SequencePartInput[];
      readonly review: TextTagReview;
    }
  | {
      readonly kind: 'efs.textTagPlan';
      readonly status: 'REFUSED';
      readonly code: TextTagRefusalCode;
      readonly bytes: number;
      readonly max: number;
    }
  | { readonly kind: 'efs.textTagPlan'; readonly status: 'UNKNOWN'; readonly reason: ThreadReason };

/**
 * One row per (text, author who says yes to it there). Two authors of the same text give two rows
 * with the SAME id and entry: key rows by (id, author), never by id alone, and never drop one.
 */
export interface TextRow {
  /** The text/1 record (shared by every author of the same text). */
  readonly id: `0x${string}`;
  /**
   * Who says yes to this text here. Undefined ONLY with `authors: 'PARTIAL'`: the text's author
   * list couldn't be read far enough to find a yes (the text still shows, "Author unknown").
   */
  readonly author: PrincipalId | undefined;
  /** The text's binding ordinal at the topic: the chain's admission order (newest first). */
  readonly entry: bigint;
  readonly text?: string;
  /** The record couldn't be read: shown as such, never dropped. */
  readonly unreadable?: true;
  /** The text's authors weren't all read: it may have more rows than shown (the count is unconfirmed). */
  readonly authors?: 'PARTIAL';
}

/** Continues a read: plain data, valid for the same topic, Lens and view. */
export interface TextsCursor {
  readonly v: 1;
  readonly [field: string]: unknown;
}

export type TextsPage =
  | {
      readonly status: 'PRESENT';
      readonly rows: readonly TextRow[];
      /** True only when the chain said the listing ended. A short or empty page is not the end. */
      readonly finished: boolean;
      /** Absent only when the listing ended: a short or empty page with `next` reads on. */
      readonly next?: TextsCursor;
      /**
       * De-duplication of texts across pages. COMPLETE: no text repeats one already returned.
       * BOUNDED: past the cursor's memory (256 texts by default; the client passes no
       * dedupMemory), a text may be listed again, all its rows.
       */
      readonly dedup: { readonly state: 'COMPLETE' | 'BOUNDED'; readonly dropped: number };
      /**
       * COMPLETE only for a whole list read from its start that the index vouches for. A text with
       * more than 64 authors makes the page PARTIAL (not all of its rows are listed).
       */
      readonly coverage: 'COMPLETE' | 'PARTIAL';
      /** Items at the topic that aren't texts: not comments. */
      readonly other?: number;
    }
  | { readonly status: 'UNKNOWN'; readonly reason: ThreadReason };

export interface TextsAtOpts {
  readonly lens: Lens;
  readonly view: 'everyone';
  readonly cursor?: TextsCursor;
  /**
   * TEXTS a page, not rows (the SDK's default: 20; capped by its list cap). A page holds every
   * row of each text it lists, so it can hold more rows than the limit.
   */
  readonly limit?: number;
  readonly signal?: AbortSignal;
}

// ---- The source the UI is handed ------------------------------------------------------------

/** The SDK's text-tag surface, injected (production: productionThreadSource; tests: a fake). */
export interface ThreadSource {
  /** False until the SDK is vendored: the thread says so, and no comment box is offered. */
  readonly available: boolean;
  planTextTag(
    efs: Efs,
    writer: Pick<EfsWriter, 'principal' | 'guard'>,
    input: TextTagInput,
    o?: { readonly signal?: AbortSignal },
  ): Promise<TextTagPlanResult>;
  textsAt(efs: Efs, topic: TopicPlace, o: TextsAtOpts): Promise<TextsPage>;
  /** The text Type's byte limit (the SDK's TEXT_MAX_BYTES). */
  readonly TEXT_MAX_BYTES: number;
  /** A text's length as the rule counts it (the SDK's textBytes). */
  textBytes(text: string): number;
}

const unknown = <T>(status: T) => ({
  status,
  reason: { code: NOT_IN_THIS_VERSION, retry: 'never' } satisfies ThreadReason,
});

/**
 * Until the re-vendor: nothing is read or planned, so the thread says comments aren't available
 * in this version yet. TEXT_MAX_BYTES and textBytes stand in for the SDK's (UTF-8 bytes).
 */
export const productionThreadSource: ThreadSource = {
  available: false,
  planTextTag: async () => ({ kind: 'efs.textTagPlan', ...unknown('UNKNOWN' as const) }),
  textsAt: async () => unknown('UNKNOWN' as const),
  TEXT_MAX_BYTES: 255,
  textBytes: (text) => new TextEncoder().encode(text).length,
};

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
  /** `words`: the topic (a TopicPlace); `shown`: its name under the place ("talk/view"). */
  | { readonly status: 'ok'; readonly words: readonly string[]; readonly shown: string }
  /** The poll's name isn't a word the chain accepts: no thread, and the rule says why. */
  | { readonly status: 'refused'; readonly rule: string }
  /**
   * Not at a shared place: a home or a created folder. A topic's parent can only be another topic
   * or a word page (the contracts' rule), so <place>/talk/<word> can't exist under one.
   */
  | { readonly status: 'personal' };

/**
 * A poll's thread: `<place words>/talk/<folded poll stem>`. Only a shared place (a topic path) can
 * have one; the client never folds (foldWord does) and never judges the word (checkWord does).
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
  return {
    status: 'ok',
    words: [...place.words, TALK, folded.word],
    shown: `${TALK}/${folded.word}`,
  };
}
