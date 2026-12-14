// What the person asked a folder to do, as plain data: the places it holds, how the SDK plans it,
// and the words for each refusal. Pure apart from the injected planners, so every rule is tested.

import type { Efs, Lens, NameRule, RecordId } from '@efs/sdk';
import type { EfsWriter } from '@efs/sdk/actions';
import type {
  EntryRef,
  ExternalContent,
  FileRef,
  FolderPlanResult,
  FolderRef,
  ParentRef,
  RevisionRef,
  RootRef,
} from '@efs/sdk/files';
import type {
  FolderAct,
  FolderPlanResult as FolderMarkPlanResult,
  TagPlace,
  TagPlanResult,
  TagTarget,
  TextTagPlanResult,
  TopicStatementPlanResult,
} from '@efs/sdk/tags';
import { plannerLens } from '../../session/lens-everyone.ts';
import type { Place } from '../../shell/save-hold.ts';
import type { MessageId } from '../../ui/i18n.ts';
import type { ThreadSource } from './thread-source.ts';

/** The planners the dialog needs, injected so tests can replay recorded results. */
export type FolderPlanners = Pick<
  typeof import('@efs/sdk/files'),
  | 'planCreateFile'
  | 'planCreateFolder'
  | 'planEditFile'
  | 'planMoveEntries'
  | 'planRemoveEntries'
  | 'planRestoreEntries'
  | 'planUnhideEntries'
  | 'planHideEntries'
  | 'planAddLocation'
  | 'planAdoptRevision'
> &
  Pick<
    typeof import('@efs/sdk/tags'),
    | 'planTag'
    | 'planDeny'
    | 'planUntag'
    | 'planLabel'
    | 'planSame'
    | 'planBroader'
    | 'planNewFolder'
    | 'planFolderMark'
  > &
  /** A comment (thread-source.ts): the SDK's planTextTag, through the thread source. */
  Pick<ThreadSource, 'planTextTag'>;

export type FolderRequest =
  | { readonly kind: 'createFolder'; readonly folder: ParentRef; readonly name: string }
  /**
   * New folder at a shared path or the root (the folder is the path): `path` is the new folder's
   * own words, root first, its last word the name typed. The SDK registers each missing level,
   * pins the folder with the writer's mark, and marks the levels above (planNewFolder).
   */
  | { readonly kind: 'newFolder'; readonly path: readonly string[] }
  /**
   * The writer's own mark of a path folder in its parent: "Stop showing it here" (unmark) or
   * "Hide it here" (notThis). A statement about the place: it holds no folder name.
   */
  | {
      readonly kind: 'folderMark';
      readonly path: readonly string[];
      readonly act: Extract<FolderAct, 'unmark' | 'notThis'>;
    }
  /** Upload: a new file from bytes, with the media type its bytes support ("" unknown). */
  | {
      readonly kind: 'createFile';
      readonly folder: ParentRef;
      readonly name: string;
      /** The bytes, or (a linked file) where they're stored, with their length and SHA-256. */
      readonly content: Uint8Array | ExternalContent;
      readonly mediaType: string;
    }
  /**
   * A new version of a file (v1 parity F1): its bytes, or where they're stored, after `base` (the
   * revision on screen), read in the Lens it was opened in. `name`: as it was listed (for words
   * only; a file's name is its folder entry's). Held by the file, as an edit is.
   */
  | {
      readonly kind: 'newVersion';
      readonly file: FileRef;
      readonly base: RevisionRef;
      readonly name: string;
      readonly content: Uint8Array | ExternalContent;
      readonly mediaType: string;
      readonly lens?: Lens;
    }
  /**
   * Make an existing revision of a file your version of it (gap 1): one bind of your HEAD, nothing
   * published. Someone else's revision ("Use this version"), or one of your own earlier ones ("Go
   * back to this version"). `lens`: the one the view showing the file uses (it decides only the
   * review's "will this view show it"). `name`: as it was listed (for words only). Held by the
   * file, as an edit is.
   */
  | {
      readonly kind: 'adopt';
      readonly file: FileRef;
      readonly revision: RecordId;
      readonly name: string;
      readonly lens?: Lens;
    }
  /**
   * Another location of the file shown's bytes (v1 parity F2): where else they are stored, with
   * their length and SHA-256 from the revision on screen. One files-external/1 record; it names no
   * folder entry and no file. `name`: as it was listed (for words only).
   */
  | {
      readonly kind: 'addLocation';
      readonly file: FileRef;
      readonly name: string;
      readonly content: ExternalContent;
      readonly mediaType: string;
    }
  | { readonly kind: 'rename'; readonly from: EntryRef; readonly to: string }
  /**
   * Entries into another folder, each under its own name: one plan for the whole selection. A
   * folder among them needs the path to `to` (`via`), which goes with the folders only.
   */
  | {
      readonly kind: 'move';
      readonly moves: readonly { readonly from: EntryRef; readonly isFolder: boolean }[];
      /** A folder, or the shared root. */
      readonly to: FolderRef | RootRef;
      readonly via?: ViewPath;
    }
  | {
      readonly kind: 'remove';
      readonly entries: readonly EntryRef[];
      /** Masks the name (only offered to the folder's owner); a release otherwise. */
      readonly hide: boolean;
    }
  | { readonly kind: 'restore'; readonly entries: readonly RestoreEntry[] }
  /**
   * Unblock: release the person's own blocks at these names (a lone block of someone else's
   * entry, NEVER_BOUND), so the Lens shows the next author's entry there again.
   */
  | { readonly kind: 'unhide'; readonly entries: readonly EntryRef[] }
  /**
   * Block others' entries here (a mask at the person's own position at each name): what the owner
   * of a place offers against spam. The entry's author still sees it, as does anyone who ranks
   * them first.
   */
  | { readonly kind: 'hide'; readonly entries: readonly EntryRef[] }
  /**
   * A tag (one author's statement about each target at one place: a tag's words, or an address).
   * `stance`: "tag" (it applies, number ≥ 0, default 0), "deny" ("Not this", below 0, default −1),
   * or "untag" (Remove my tag: back to saying nothing).
   */
  | {
      readonly kind: 'tag';
      /** As typed: the planner folds it, and keeps a spelling that differs (typed names). */
      readonly place: TagPlace;
      /** The path as it is saved (folded), for what is said after the save; else `place`. */
      readonly words?: readonly string[];
      readonly targets: readonly TagTarget[];
      readonly stance: 'tag' | 'deny' | 'untag';
      readonly number?: number;
    }
  /**
   * "Name this tag": the person's own name for a tag in one language (a label), or, with `remove`,
   * taking theirs back. A statement about the tag, so it holds no folder name.
   */
  | {
      readonly kind: 'label';
      readonly place: readonly string[];
      readonly lang: string;
      readonly text?: string;
      readonly remove?: boolean;
    }
  /**
   * "Same as…": this tag is the same as `other` (or, with `remove`, the person's own statement of
   * it goes; a listed one is named as it was said, `said` in the read).
   */
  | {
      readonly kind: 'same';
      readonly place: readonly string[];
      readonly other: readonly string[];
      readonly remove?: boolean;
    }
  /** "Under…": this tag is narrower than `broader` (or, with `remove`, that statement goes). */
  | {
      readonly kind: 'broader';
      readonly place: readonly string[];
      readonly broader: readonly string[];
      readonly remove?: boolean;
    }
  /**
   * A comment under a poll (thread-source.ts): a short text tagged at the poll's thread topic,
   * one save. A statement, like a tag: it holds no folder name.
   */
  | { readonly kind: 'comment'; readonly topic: readonly string[]; readonly text: string };

/**
 * The path to a folder from the start of the person's view (the realm's root, by names): what a
 * folder restore (the entry's folder) or move (the destination) needs, so the SDK can check the
 * folder never lands inside itself. The SDK resolves it again against the chain.
 */
export interface ViewPath {
  /** Where the path starts: the realm's root, or an address the person came in through. */
  readonly from: ParentRef;
  readonly segments: readonly string[];
}

/** One entry to restore; a folder needs the path to its folder (`via`). */
export type RestoreEntry = EntryRef & { readonly via?: ViewPath };

/**
 * A folder's (folder, name) key. A home parent (an address) has no key here yet: the client
 * doesn't place entries under an address until homes are wired, and its key is the SDK's padded
 * address, so a request naming one is held fail-closed (undefined) rather than keyed by guess.
 */
/**
 * The chain key of a place a save names (a folder's record, or an address's padded word), as the
 * SDK's effects name it; undefined when it isn't known here (an address before its key is read).
 */
export type ParentKeyOf = (parent: ParentRef) => string | undefined;

/** A folder's chain key (its record, lowercase); an address's needs the SDK's homeId. */
export const folderKey: ParentKeyOf = (p) =>
  p.kind === 'folder' ? p.directory.toLowerCase() : undefined;

const place = (parent: ParentRef, name: string, keyOf: ParentKeyOf): Place | undefined => {
  const key = keyOf(parent) ?? folderKey(parent);
  return key ? { folder: key.toLowerCase(), name } : undefined;
};

/** All the places, or undefined (fail-closed) when any of them can't be keyed. */
const known = (places: readonly (Place | undefined)[]): readonly Place[] | undefined =>
  places.every((p) => p !== undefined) ? (places as readonly Place[]) : undefined;

/**
 * Every (folder, name) the request touches: what a send of it holds, and what holds it. Undefined
 * when one can't be keyed: then it holds, and is held by, every unsettled save of the account.
 */
export function placesOf(
  r: FolderRequest,
  keyOf: ParentKeyOf = folderKey,
): readonly Place[] | undefined {
  const at = (parent: ParentRef, name: string) => place(parent, name, keyOf);
  switch (r.kind) {
    case 'createFolder':
    case 'createFile':
      return known([at(r.folder, r.name)]);
    case 'rename':
      return known([at(r.from.folder, r.from.name), at(r.from.folder, r.to)]);
    case 'move':
      return known(r.moves.flatMap((m) => [at(m.from.folder, m.from.name), at(r.to, m.from.name)]));
    case 'remove':
    case 'restore':
    case 'unhide':
    case 'hide':
      return known(r.entries.map((e) => at(e.folder, e.name)));
    case 'tag':
    case 'label':
    case 'same':
    case 'broader':
    case 'comment':
    case 'newFolder':
    case 'folderMark':
      // A tag (or a tag's name, or a link between tags) is a statement about a tag or an address, never a folder entry:
      // it holds no name.
      return [];
    case 'newVersion':
    case 'adopt':
      // A new version (or another one chosen) names no folder entry: it is held by its file (fileOf).
      return [];
    case 'addLocation':
      // Another location names no folder entry and no file: its record is its own (save-hold).
      return [];
  }
}

/**
 * How a request gets its Lens. `folder`: through that folder's own place Lens, never the one on
 * screen (the listing may already be reading another folder). `shown`: the request's own Lens, or
 * else the one the person sees the file through (a version of the file shown). `none`: no Lens
 * decides it (a tag, a label, another location: the writer's own statement).
 */
export function lensSource(
  r: FolderRequest,
): { readonly from: 'folder'; readonly folder: ParentRef } | { readonly from: 'shown' | 'none' } {
  switch (r.kind) {
    case 'createFolder':
    case 'createFile':
      return { from: 'folder', folder: r.folder };
    case 'rename':
      return { from: 'folder', folder: r.from.folder };
    case 'move': {
      const first = r.moves[0];
      return first ? { from: 'folder', folder: first.from.folder } : { from: 'none' };
    }
    case 'remove':
    case 'restore':
    case 'unhide':
    case 'hide': {
      const first = r.entries[0];
      return first ? { from: 'folder', folder: first.folder } : { from: 'none' };
    }
    case 'newVersion':
    case 'adopt':
      return { from: 'shown' };
    case 'addLocation':
    case 'tag':
    case 'label':
    case 'same':
    case 'broader':
    case 'comment':
    case 'newFolder':
    case 'folderMark':
      return { from: 'none' };
  }
}

/** The file a request saves a version of (held by the file, as an edit is); else undefined. */
export function fileOf(r: FolderRequest): string | undefined {
  return r.kind === 'newVersion' || r.kind === 'adopt' ? r.file.subject.toLowerCase() : undefined;
}

export type AnyFolderPlan =
  | TagPlanResult
  | TextTagPlanResult
  | TopicStatementPlanResult
  /** New folder at a path, and a path folder's own mark (folder marks, planNewFolder). */
  | FolderMarkPlanResult
  /** A linked file's plan may be LOCATION_UNVERIFIED: its address didn't read back (PM D1). */
  | import('@efs/sdk/files').CreateFilePlanResult
  /** A new version: also BASE_CHANGED (the file moved on since it was opened). */
  | import('@efs/sdk/files').EditPlanResult
  /** Another location: also LOCATION_UNVERIFIED (the address didn't read back as the bytes). */
  | import('@efs/sdk/files').AddLocationPlanResult
  /** Choosing a version: also UNCHANGED (you show it already) and NOT_A_REVISION. */
  | import('@efs/sdk/files').AdoptPlanResult
  | FolderPlanResult<
      | import('@efs/sdk/files').CreateFileReview
      | import('@efs/sdk/files').CreateFolderReview
      | import('@efs/sdk/files').MoveReview
      | import('@efs/sdk/files').RemoveReview
      | import('@efs/sdk/files').RestoreReview
      | import('@efs/sdk/files').UnhideReview
      | import('@efs/sdk/files').HideReview
    >;

/**
 * A linked web address is read back from its own site before the record (PM D1), which the
 * person's reading policy blocks unless they allowed publishers' sites: so the planner may read
 * that one origin, for this check only. The link step names it first ("reads it once through
 * …"). A private or local host is refused by the SDK (MISUSE), and never reaches a record.
 */
function linkedOrigin(content: Uint8Array | ExternalContent): { allowOrigins?: readonly string[] } {
  if (content instanceof Uint8Array || content.verify === false) return {};
  if (!content.locator.toLowerCase().startsWith('https://')) return {};
  try {
    return { allowOrigins: [new URL(content.locator).origin] };
  } catch {
    return {};
  }
}

/** Plans `r` through the SDK, in the Lens the person sees the folder through. */
export function planRequest(
  planners: FolderPlanners,
  efs: Efs,
  writer: EfsWriter,
  r: FolderRequest,
  viewLens: Lens,
  signal: AbortSignal,
): Promise<AnyFolderPlan> {
  const o = { signal };
  // Never the everyone token alone: the view's listed authors, else the writer (item 5).
  const lens = plannerLens(viewLens, writer.principal);
  switch (r.kind) {
    case 'createFolder':
      return planners.planCreateFolder(efs, writer, { folder: r.folder, name: r.name, lens }, o);
    case 'createFile':
      return planners.planCreateFile(
        efs,
        writer,
        { folder: r.folder, name: r.name, content: r.content, mediaType: r.mediaType, lens },
        { ...o, ...linkedOrigin(r.content) },
      );
    case 'newVersion':
      return planners.planEditFile(
        efs,
        writer,
        {
          file: r.file,
          base: r.base,
          content: r.content,
          mediaType: r.mediaType,
          lens: r.lens ?? lens,
        },
        { ...o, ...linkedOrigin(r.content) },
      );
    case 'adopt':
      return planners.planAdoptRevision(
        efs,
        writer,
        { file: r.file, revision: r.revision, lens: r.lens ?? lens },
        o,
      );
    case 'addLocation':
      return planners.planAddLocation(
        efs,
        writer,
        { content: r.content, mediaType: r.mediaType },
        { ...o, ...linkedOrigin(r.content) },
      );
    case 'rename':
      return planners.planMoveEntries(
        efs,
        writer,
        { moves: [{ from: r.from, to: { name: r.to } }], lens },
        o,
      );
    case 'move':
      return planners.planMoveEntries(
        efs,
        writer,
        {
          moves: r.moves.map((m) => ({
            from: m.from,
            to: { folder: r.to, ...(m.isFolder && r.via ? { via: r.via } : {}) },
          })),
          lens,
        },
        o,
      );
    case 'remove':
      return planners.planRemoveEntries(
        efs,
        writer,
        { entries: r.entries, ...(r.hide ? { hide: true } : {}), lens },
        o,
      );
    case 'restore':
      return planners.planRestoreEntries(efs, writer, { entries: r.entries, lens }, o);
    case 'unhide':
      return planners.planUnhideEntries(efs, writer, { entries: r.entries, lens }, o);
    case 'hide':
      return planners.planHideEntries(efs, writer, { entries: r.entries, lens }, o);
    case 'tag': {
      // A tag is the writer's own statement: no Lens decides it.
      const input = { topic: r.place, targets: r.targets };
      if (r.stance === 'untag') return planners.planUntag(efs, writer, input, o);
      const at = { ...input, ...(r.number !== undefined ? { number: r.number } : {}) };
      return r.stance === 'deny'
        ? planners.planDeny(efs, writer, at, o)
        : planners.planTag(efs, writer, at, o);
    }
    case 'label':
      // The writer's own name for the tag: no Lens decides it either.
      return planners.planLabel(
        efs,
        writer,
        r.remove
          ? { topic: r.place, lang: r.lang, remove: true }
          : { topic: r.place, lang: r.lang, text: r.text ?? '' },
        o,
      );
    case 'same':
      return planners.planSame(
        efs,
        writer,
        { topic: r.place, other: r.other, ...(r.remove ? { remove: true } : {}) },
        o,
      );
    case 'broader':
      return planners.planBroader(
        efs,
        writer,
        { topic: r.place, broader: r.broader, ...(r.remove ? { remove: true } : {}) },
        o,
      );
    case 'comment':
      // The writer's own statement too: no Lens decides it.
      return planners.planTextTag(efs, writer, { topic: r.topic, text: r.text }, o);
    case 'newFolder':
      // The writer's own marks: no Lens decides them.
      return planners.planNewFolder(efs, writer, { path: r.path }, o);
    case 'folderMark':
      return planners.planFolderMark(efs, writer, { path: r.path, act: r.act }, o);
  }
}

/**
 * The request without the items at `indices` (a refusal's input indices): "Leave these out and
 * review the rest". Undefined when nothing would be left, or the request isn't a selection.
 */
export function withoutIndices(
  r: FolderRequest,
  indices: readonly number[],
): FolderRequest | undefined {
  const drop = new Set(indices);
  const keep = <T>(items: readonly T[]) => items.filter((_, i) => !drop.has(i));
  switch (r.kind) {
    case 'move': {
      const moves = keep(r.moves);
      return moves.length > 0 ? { ...r, moves } : undefined;
    }
    case 'remove': {
      const entries = keep(r.entries);
      return entries.length > 0 ? { ...r, entries } : undefined;
    }
    case 'restore': {
      const entries = keep(r.entries);
      return entries.length > 0 ? { ...r, entries } : undefined;
    }
    case 'unhide':
    case 'hide': {
      const entries = keep(r.entries);
      return entries.length > 0 ? { ...r, entries } : undefined;
    }
    case 'tag': {
      const targets = keep(r.targets);
      return targets.length > 0 ? { ...r, targets } : undefined;
    }
    default:
      return undefined;
  }
}

const REFUSAL: Readonly<Record<string, MessageId>> = {
  NAME_TAKEN_MINE: 'files.name.takenMine',
  NOT_YOURS: 'files.notYours',
  FOLDER_ABSENT: 'files.refused.folderAbsent',
  ENTRY_ABSENT: 'files.refused.entryAbsent',
  NOT_REMOVED: 'files.refused.notRemoved',
  PATH_CHANGED: 'files.refused.pathChanged',
  NEVER_BOUND: 'files.refused.neverBound',
  HISTORY_UNKNOWN: 'files.refused.historyUnknown',
  NOT_HIDDEN: 'files.refused.notHidden',
  ALREADY_HIDDEN: 'files.refused.alreadyHidden',
  TARGET_ABSENT: 'files.refused.targetAbsent',
  UNCHANGED: 'files.refused.tagUnchanged',
  NOT_STATED: 'files.refused.notStated',
  // A tag's name (planLabel answers with these codes, named apart from a tag's own).
  LABEL_UNCHANGED: 'files.label.unchanged',
  LABEL_NOT_STATED: 'files.label.notStated',
  // "Same as…" and "Under…".
  JOIN_UNCHANGED: 'files.join.unchanged',
  JOIN_NOT_STATED: 'files.join.notStated',
  // A comment (planTextTag), refused before anything is signed.
  TEXT_EMPTY: 'files.thread.refused.empty',
  TEXT_TOO_LONG: 'files.thread.refused.tooLong',
  TEXT_NOT_ALLOWED: 'files.thread.refused.notAllowed',
  ALREADY_TAGGED: 'files.thread.refused.already',
  TOPIC_ABSENT: 'files.thread.refused.topicAbsent',
  // A path folder's marks (planNewFolder, planFolderMark), named apart from a tag's.
  FOLDER_UNCHANGED: 'files.pathFolder.refused.unchanged',
  FOLDER_NOT_STATED: 'files.pathFolder.refused.notStated',
};

/** The words for a refusal code; an unknown code is shown raw, never as success. */
export function refusalMessage(code: string): MessageId {
  return Object.hasOwn(REFUSAL, code) ? (REFUSAL[code] as MessageId) : 'files.refused.unknown';
}

/** The message for a name `checkName` refused, by its rule. */
// Keyed on the SDK's own NameRule (files-name/3, sdk-v2 59bb9fb), so a rule the SDK adds or renames fails to
// compile here instead of falling back to the wrong words.
const NAME_RULE: Readonly<Record<NameRule, MessageId>> = {
  empty: 'files.name.rule.empty',
  'too-long': 'files.name.rule.tooLong',
  'reserved-prefix': 'files.name.rule.reserved',
  'reserved-character': 'files.name.rule.reservedCharacter',
  'excluded-character': 'files.name.rule.character',
  'malformed-utf8': 'files.name.rule.character',
  // files-name/3 as the chain has it (sdk-v2 fcf5779): "." and ".." alone; a name may now end in a
  // dot and start or end with white space.
  'dot-segment': 'files.name.rule.dotSegment',
};

export function nameRuleMessage(rule: NameRule): MessageId {
  return Object.hasOwn(NAME_RULE, rule) ? NAME_RULE[rule] : 'files.name.rule.character';
}

/** Why a reviewed folder save can't be sent now, in the order it's checked. */
export type FolderHold =
  /** An earlier send touching these places (or naming nothing) may have gone out: paused. */
  | { readonly kind: 'paused' }
  /** No wallet ready on this network. */
  | { readonly kind: 'wallet' }
  /** The wallet now shows another account than the one this save was prepared (and signs) for. */
  | { readonly kind: 'account'; readonly signer: string; readonly connected: string }
  /** An unsettled save of the signer's touches one of these places. */
  | { readonly kind: 'held' };

export interface FolderHoldInput {
  readonly availability: import('../../shell/writer-state.ts').WriterAvailability;
  /** The account the plan was made for: the writer that will sign (never the one on screen). */
  readonly signer: string;
  readonly unconfirmed: readonly import('../../shell/saves-state.ts').Unconfirmed[];
  readonly saves: readonly import('@efs/sdk/actions').SequenceProgress[];
  /** Undefined: places that can't be keyed (fail-closed: any unconfirmed or unsettled save holds). */
  readonly places: readonly Place[] | undefined;
  /** A tag save: its statements (topic and thing, from its review), held by statement. */
  readonly statements?: readonly string[];
  /** A new version: its file (lowercase), held by the file, as an edit is. */
  readonly file?: string;
  /** The save this review continues: it never holds itself. */
  readonly except?: string | undefined;
}

/**
 * The send rule for folder saves, as the editor's: the unconfirmed pause first; then a READY
 * wallet on the same account the plan signs as; then the signer's unsettled saves at these
 * places (fail-closed for anything that names nothing). `lapsed`: an earlier save's deadline
 * passed without it landing, so it no longer holds (said as a warning).
 */
export function folderHold(
  input: FolderHoldInput,
  saveHold: typeof import('../../shell/save-hold.ts').saveHold,
): { readonly hold?: FolderHold; readonly lapsed: boolean } {
  const keys = new Set((input.places ?? []).map((p) => `${p.folder.toLowerCase()}\u0000${p.name}`));
  const paused = input.unconfirmed.some((u) =>
    input.places === undefined
      ? true
      : u.places
        ? u.places.some((p) => keys.has(`${p.folder.toLowerCase()}\u0000${p.name}`))
        : u.file === undefined || (input.file !== undefined && u.file.toLowerCase() === input.file),
  );
  if (paused) return { hold: { kind: 'paused' }, lapsed: false };
  const a = input.availability;
  if (a.status !== 'READY') return { hold: { kind: 'wallet' }, lapsed: false };
  if (a.account.toLowerCase() !== input.signer.toLowerCase()) {
    return {
      hold: { kind: 'account', signer: input.signer, connected: a.account },
      lapsed: false,
    };
  }
  const { hold, lapsed } = saveHold(input.saves, {
    account: input.signer,
    ...(input.file !== undefined
      ? { file: input.file }
      : input.statements
        ? { statements: input.statements }
        : input.places
          ? { places: input.places }
          : {}),
    except: input.except,
  });
  return hold ? { hold: { kind: 'held' }, lapsed } : { lapsed };
}

/**
 * Where the part of a name to rename ends, as file managers select it when a Rename opens: up to
 * its last dot (`notes` of `notes.old.txt`), else all of it, also when its only dot is first
 * (`.env`, a name that is all extension). In UTF-16 code units, as an input's selection counts.
 */
export function renameStemEnd(name: string): number {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? dot : name.length;
}
