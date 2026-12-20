// One dialog for every folder operation (New folder, Rename, Move, Remove, Restore): name it or
// pick where it goes if it needs that, plan it with the SDK, review, send, and hand the save to the
// banner. It keeps the edit
// path's rules (docs/design/writes.md):
// - no wallet before Review; Send only with the connected writer on the network in view;
// - the journal is re-read before Send, and a save holding the same (folder, name) waits;
// - only `mayHaveSent === false` proves nothing was sent (thrownOutcome); anything else pauses
//   these places until a check finds the save;
// - once the wallet has answered, the banner owns the save.

import type { Efs, Hex, Lens, NameCheck, RecordId } from '@efs/sdk';
import type { DiscardAdvisory, EfsWriter, SequenceOpts, SequenceProgress } from '@efs/sdk/actions';
import type {
  AddLocationReview,
  CreateFileReview,
  EditReview,
  EntryRef,
  ExternalContent,
  FileRef,
  FolderRef,
  ParentRef,
  RetrievalCheck,
  RevisionRef,
} from '@efs/sdk/files';
import type {
  FolderReview as PathFolderReview,
  TagPlace,
  TagReview,
  TagTarget,
  TextTagReview,
  TypedLabelReview,
} from '@efs/sdk/tags';
import { markEach } from '../../platform/marks.ts';
import { type Carrier, carrierOf, gatewaysOf } from '../../platform/settings/carriers.ts';
import {
  type EffectiveNetwork,
  isTrialUpload,
  onLocalChain,
  swarmNodeOf,
} from '../../platform/settings/model.ts';
import { hasGateway, publicGatewayNames } from '../../platform/settings/public-gateways.ts';
import { advisoryMemo, handBack, keepAdvisory, reviewShown } from '../../shell/advisory.ts';
import { hideAllowed, hideOffers, hideWarning } from '../../shell/advisory-hide.ts';
import { advisoryNote, focusAfterHide } from '../../shell/advisory-note.ts';
import type { AppHost } from '../../shell/apps.ts';
import {
  afterDiscard,
  DISCARD_IDLE,
  type DiscardShown,
  discardControl,
  discardHolder,
  reviewFeeLine,
} from '../../shell/discard.ts';
import { openSettings } from '../../shell/network-indicator.ts';
import { networkName } from '../../shell/network-state.ts';
import { readFloorReset } from '../../shell/read-floor.ts';
import type { SaveContent } from '../../shell/save-content.ts';
import {
  heldMessage,
  saveHold,
  statementKey,
  type TwinStanding,
  twinStanding,
} from '../../shell/save-hold.ts';
import {
  answerCopy,
  feeScheduleCopy,
  nonceShown,
  pressAnswer,
  pressOutcome,
  type SaveOutcome,
  saveMessage,
  saveOutcome,
  saveValues,
  type Twin,
  thrownOutcome,
} from '../../shell/save-outcome.ts';
import { shortAccount } from '../../shell/wallet-state.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, live, nothing } from '../../ui/element.ts';
import { fileSizeExact } from '../../ui/file-size.ts';
import { help } from '../../ui/help.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { pressedOnce } from '../../ui/press-once.ts';
import { tRich } from '../../ui/rich.ts';
import { txHashLine } from '../../ui/tx-hash.ts';
import {
  freeParts,
  labelParts,
  labelText,
  type VisibleParts,
  visible,
} from '../../ui/visible-text.ts';
import { approvalsLine } from './approvals.ts';
import { attachNotice } from './attach-notice.ts';
import { placeLens } from './folder-model.ts';
import type { PickerSelection } from './folder-picker.ts';
import {
  type AnyFolderPlan,
  type FolderPlanners,
  type FolderRequest,
  fileOf,
  folderHold,
  folderKey,
  lensSource,
  nameRuleMessage,
  type ParentKeyOf,
  placesOf,
  planRequest,
  refusalMessage,
  renameStemEnd,
  type ViewPath,
  withoutIndices,
} from './folder-requests.ts';
import { anyFlagged, checkGas, type GasCheck, gasLines, loadGasRules } from './gas-check.ts';
import { checkTwin, settleTwin } from './held.ts';
import {
  checkLocator,
  fingerprint,
  isHttps,
  isWeb3,
  LINK_MAX_BYTES,
  type LocatorCheck,
  type SdkLocatorRules,
} from './link-model.ts';
import { readMyLabel } from './names.ts';
import type { NavStep } from './navigation.ts';
import { ownerOf, pathShown } from './navigation.ts';
import { readerOf } from './object-kind.ts';
import { type OutOfTheWay, showOf } from './out-of-the-way.ts';
import { alreadyHereNote } from './out-of-the-way-view.ts';
import { placementLines } from './placement-review.ts';
import type { PollShown } from './poll-start-model.ts';
import {
  networkLine,
  type PublicWhat,
  reviewDetails,
  publicLine as sharedPublicLine,
} from './public-line.ts';
import { guardNote, guardReason, saveRefused } from './save-guard-note.ts';
import {
  batchId,
  checkBatch,
  FOUNDATION_UPLOAD,
  isLocalEndpoint,
  originOf,
  type Retention,
  retentionOf,
  sameServer,
  verifiedVia,
} from './swarm-upload-model.ts';
import type { TagPick } from './tag-picker.ts';
import { loadThreadSource, type ThreadSource } from './thread-source.ts';
import { pathParts } from './topic-model.ts';
import { walletAsk } from './wallet-ask.ts';
import { readPasted, WATCH_LINK_TYPE, watchLinkBytes } from './watch-link.ts';
import { authorLabel } from './who.ts';
import {
  type CharRefusal,
  charRefusalLine,
  charRefusalOf,
  reviewNamingLines,
} from './word-fold.ts';

export const FOLDER_SAVED_EVENT = 'efs-folder-saved';
/** The dialog closed and the control that opened it is gone: its pane should take focus. */
export const FOCUS_LOST_EVENT = 'efs-folder-focus-lost';
/** "New text file", named: the editor takes it from here (the listing starts the composer). */
export const COMPOSE_EVENT = 'efs-compose';
/** A new version was planned over an older one than the file's current version (BASE_CHANGED). */
export const BASE_CHANGED_EVENT = 'efs-folder-base-changed';
export interface ComposeDetail {
  readonly folder: ParentRef;
  /** The place's chain key, lowercase, as save holds name it (a folder's record, an address's word). */
  readonly key: string;
  readonly folderName: string;
  readonly name: string;
  /**
   * A shared path nobody has named anything at yet (the listing's `unregistered`): this write also
   * registers the path, for everyone and for good, and its review says so.
   */
  readonly newPath?: boolean;
}
/** The event's detail: the save the banner now owns, and what it was asked to do. */
export interface FolderSavedDetail {
  readonly sequenceId: string;
  readonly ask: FolderAsk | undefined;
  /** What was sent: a tag save's words and stance, for whoever shows or re-reads tags. */
  readonly request: FolderRequest;
}

/** checkName, loaded with the SDK when a name is first asked for (the app entry stays SDK-free). */
type CheckName = (input: string) => NameCheck;
const loadCheckName = async (): Promise<CheckName> => (await import('@efs/sdk')).checkName;

/** What a refused address says, by the rule it breaks (link-model.ts). */
const LOCATOR_RULE: Record<Exclude<LocatorCheck, 'ok' | 'empty' | 'pending'>, MessageId> = {
  scheme: 'files.link.schemeRule',
  chars: 'files.link.charsRule',
  shape: 'files.link.shapeRule',
  encrypted: 'files.link.encryptedRule',
  mutable: 'files.link.mutableRule',
  unpublishable: 'files.link.unpublishableRule',
  private: 'files.link.privateHost',
};

/** "You have no … gateway, so this can't be read back to check it", per carrier (carriers.ts). */
const NO_GATEWAY_TO_CHECK = {
  ipfs: 'files.verify.noGatewayIpfs',
  arweave: 'files.verify.noGatewayArweave',
  swarm: 'files.verify.noGatewaySwarm',
} as const satisfies Record<Carrier, MessageId>;

/** The address step, before any check: no gateway for this carrier, and what the review offers. */
const NO_GATEWAY_AHEAD = {
  ipfs: 'files.link.noGatewayIpfs',
  arweave: 'files.link.noGatewayArweave',
  swarm: 'files.link.noGatewaySwarm',
} as const satisfies Record<Carrier, MessageId>;

/** What a read-back that didn't verify says (the SDK's RetrievalCheck status). */
const UNVERIFIED = {
  MISMATCH: 'files.verify.mismatch',
  UNAVAILABLE: 'files.verify.unavailable',
  POLICY_BLOCKED: 'files.verify.blocked',
  UNSUPPORTED_LOCATOR: 'files.verify.unsupported',
  MUTABLE: 'files.verify.mutable',
} as const satisfies Record<Exclude<RetrievalCheck['status'], 'VERIFIED'>, MessageId>;

/**
 * A web3:// address read back through this network's RPC endpoints, not gateways (PM D13). The
 * SDK reads only this network's chain: another is UNSUPPORTED_LOCATOR, refused with no way past
 * it. Nothing answering is UNAVAILABLE.
 */
const UNVERIFIED_WEB3 = {
  UNSUPPORTED_LOCATOR: 'files.verify.web3OtherNetwork',
  UNAVAILABLE: 'files.verify.web3Unavailable',
} as const satisfies Partial<Record<RetrievalCheck['status'], MessageId>>;

/** The carrier of a locator's scheme, if it's one (ipfs://, ar://, bzz://). */
const carrierOfLocator = (locator: string): Carrier | undefined =>
  carrierOf(locator.slice(0, Math.max(0, locator.indexOf('://'))).toLowerCase());

/**
 * "Upload to Swarm" (docs/design/swarm.md): where it goes, then each step's outcome.
 * - `target`: the person's own Bee node (Settings → Swarm uploads, saved there before the first
 *   request) or the Swarm Foundation's trial service (chosen here each time, never with a batch).
 * - `editing` until Upload; `uploading`; `checking` reads it back through their Swarm gateways;
 *   `verified` only when that read matched the fingerprint made here; `unverified` otherwise.
 */
type SwarmTarget = 'own' | 'trial';
interface SwarmState {
  readonly target: SwarmTarget;
  /** The person's own node, as typed (prefilled from Settings → Swarm uploads). */
  readonly endpoint: string;
  readonly batch: string;
  /** The person left a field or pressed Upload: its rule shows from then on. */
  readonly touched?: boolean;
  readonly step: 'editing' | 'uploading' | 'checking' | 'unverified' | 'verified';
  /** How long it's kept: the person's own local Bee's estimate, asked when they press for it. */
  readonly retention?: Retention | 'asking';
  /** What the upload answered: the address to publish (the SDK's spelling), and the claim. */
  readonly uploaded?: {
    readonly locator: string;
    readonly length: bigint;
    readonly sha256: `0x${string}`;
    /** The origin it went to (the read-back's "same server"). */
    readonly endpoint: string;
  };
  /** The last read-back, and whether there was no Swarm gateway then (kept as it was). */
  readonly check?: RetrievalCheck;
  readonly noGateway?: boolean;
  /** The Swarm gateway origins that read went through (its offers are about these). */
  readonly readers?: readonly string[];
  /** The origin the verified bytes came from. */
  readonly via?: string;
  /** Re-reading after the person added a gateway (or pressed Check again): its button loads. */
  readonly rechecking?: boolean;
  readonly problem?:
    | { readonly kind: 'refused'; readonly httpStatus: number }
    | { readonly kind: 'unavailable' | 'bad-answer' | 'client-error' | 'gateway-failed' };
  /** Said once, under the step: saved to Settings, or a gateway not ready yet. */
  readonly note?: MessageId;
}

/** checkText (the chain's text grammar, for a tag's name), loaded when a name is first typed. */
type CheckText = (text: string) => { ok: true } | { ok: false; code: number; rule: string };
const loadCheckText = async (): Promise<CheckText> => (await import('@efs/sdk/tags')).checkText;

const loadPlanners = async (): Promise<Omit<FolderPlanners, 'planTextTag'>> => {
  const [files, tags] = await Promise.all([import('@efs/sdk/files'), import('@efs/sdk/tags')]);
  return {
    planTag: tags.planTag,
    planDeny: tags.planDeny,
    planUntag: tags.planUntag,
    planLabel: tags.planLabel,
    planSame: tags.planSame,
    planBroader: tags.planBroader,
    planNewFolder: tags.planNewFolder,
    planFolderMark: tags.planFolderMark,
    planCreateFile: files.planCreateFile,
    planCreateFolder: files.planCreateFolder,
    planEditFile: files.planEditFile,
    planMoveEntries: files.planMoveEntries,
    planRemoveEntries: files.planRemoveEntries,
    planRestoreEntries: files.planRestoreEntries,
    planUnhideEntries: files.planUnhideEntries,
    planHideEntries: files.planHideEntries,
    planAddLocation: files.planAddLocation,
    planAdoptRevision: files.planAdoptRevision,
  };
};

/** What the dialog is asked to do. Create and Rename are named in the dialog first. */
export type FolderAsk =
  | {
      readonly kind: 'createFolder';
      readonly folder: ParentRef;
      readonly folderName: string;
      /**
       * The place's own words when it is a shared path or the root ([]): the new folder IS the path
       * (its words plus the name typed), planned with planNewFolder. Always set where New folder is
       * offered (the app no longer makes owned folder objects).
       */
      readonly path?: readonly string[];
    }
  /**
   * A path folder's own mark, planned as soon as the dialog opens: "Stop showing it here"
   * (unmark) or "Hide it here" (notThis). `path`: the folder's words, root first.
   */
  | {
      readonly kind: 'folderMark';
      readonly path: readonly string[];
      readonly act: 'unmark' | 'notThis';
    }
  /**
   * Add a location (v1 parity F2): another place the file shown's bytes are stored. Its length and
   * SHA-256 are the revision on screen's, so nothing is read from this device; only the address is
   * asked for, and it is read back once before anything is saved (PM D1).
   */
  | {
      readonly kind: 'location';
      readonly target: FileRef;
      /** The file as it was listed (else its short id): for words only. */
      readonly listed: string;
      readonly length: bigint;
      readonly sha256: `0x${string}`;
      /** The revision's declared media type ("" none): part of the record. */
      readonly mediaType: string;
    }
  /**
   * Make an existing revision of the file shown your version (gap 1): "Use this version" on
   * someone else's, "Go back to this version" on an earlier one of your own. Nothing is asked: it
   * is planned as soon as the dialog opens, and the review says what it does.
   */
  | {
      readonly kind: 'adopt';
      readonly target: FileRef;
      readonly revision: RecordId;
      /** The Lens the file was read in: the review says whether that view will show it. */
      readonly lens?: Lens;
      /** The file as it was listed (else its short id): for words only. */
      readonly listed: string;
      /** True: an earlier revision of the person's own ("Go back"); else someone else's. */
      readonly back: boolean;
    }
  /** Named here, then written in the editor (no plan in this dialog). */
  | {
      readonly kind: 'createFile';
      readonly folder: ParentRef;
      readonly folderName: string;
      readonly newPath?: boolean;
    }
  /**
   * "Add a video link" (docs/design/video-links.md): a pasted YouTube address, cleaned here
   * (watch-link.ts readPasted), saved as one ordinary text/uri-list file under the name given here.
   */
  | {
      readonly kind: 'videoLink';
      readonly folder: ParentRef;
      readonly folderName: string;
      readonly newPath?: boolean;
    }
  /** Upload: a file's bytes, named here (its own name first), planned and sent from here. */
  | {
      readonly kind: 'upload';
      readonly folder: ParentRef;
      readonly folderName: string;
      /** The place is a shared path not yet registered: the upload registers it (said in review). */
      readonly newPath?: boolean;
      /** The file's own name, offered first. */
      readonly name: string;
      /** The file picked: fingerprinted here when it's linked instead of stored. */
      readonly file: Blob;
      /** Its bytes; absent for a file too large to read here, which can only be linked. */
      readonly bytes?: Uint8Array;
      /** From the bytes (upload-model.ts), or as the device reports it (`browser`); "" unknown. */
      readonly mediaType: string;
      readonly typeFrom: 'signature' | 'text' | 'unknown' | 'browser';
    }
  /**
   * A new version of the file on screen (v1 parity F1): a picked file's bytes (or, too large to
   * read here, a link to them), after the revision on screen. An upload without naming: the file
   * keeps its place and its name; only what it holds changes.
   */
  | {
      readonly kind: 'version';
      /** The file, the revision on screen (the new one's parent), and the Lens it was read in. */
      readonly target: FileRef;
      readonly base: RevisionRef;
      readonly lens?: Lens;
      /** The file as it was listed (else its short id): for words only. */
      readonly listed: string;
      /** Who wrote the revision on screen: whose file this is, for the review's words. */
      readonly author?: string | null;
      /** The picked file's own name. */
      readonly name: string;
      readonly file: Blob;
      readonly bytes?: Uint8Array;
      readonly mediaType: string;
      readonly typeFrom: 'signature' | 'text' | 'unknown' | 'browser';
    }
  | { readonly kind: 'rename'; readonly from: EntryRef }
  /**
   * Start a poll (start-a-poll.md): the poll file's bytes, made by the SDK (encodePoll) from the
   * form, under its name (`<name>.poll.json`). Planned as soon as the dialog opens; the review
   * shows the poll as the form put it (`shown`), beside the file, its place and the cost.
   */
  | {
      readonly kind: 'poll';
      readonly folder: ParentRef;
      readonly folderName: string;
      /** The place is a shared path not yet registered: the poll registers it (said in review). */
      readonly newPath?: boolean;
      readonly name: string;
      readonly bytes: Uint8Array;
      readonly shown: PollShown;
    }
  /** One entry, or a selection, all from the folder on screen. */
  | {
      readonly kind: 'move';
      readonly entries: readonly MoveItem[];
      /** Where the picker opens: the trail to the folder the entries are in. */
      readonly start: readonly NavStep[];
    }
  | {
      readonly kind: 'remove';
      readonly entries: readonly SelectedEntry[];
      readonly folderName: string;
      readonly hide: boolean;
    }
  | {
      readonly kind: 'restore';
      readonly entries: readonly RestoreItem[];
    }
  /** Unblock the person's own lone blocks (NEVER_BOUND rows in "Show removed"). */
  | { readonly kind: 'unhide'; readonly entries: readonly EntryRef[] }
  /** "Block this name here": others' entries, offered by the place's owner. */
  | { readonly kind: 'hide'; readonly entries: readonly EntryRef[]; readonly folderName: string }
  /**
   * Tag things (a file, a folder, an address), chosen where they're shown: the place is picked in
   * the dialog. `names`: each target as it was shown, for the review and any refusal.
   */
  | {
      readonly kind: 'tag';
      readonly targets: readonly TagTarget[];
      readonly names: readonly string[];
      /** "Remove my tag" from a list: the place is known, so it plans at once (no picker). */
      readonly place?: TagPlace;
      readonly stance?: 'untag';
    }
  /**
   * "Name this tag": the person's own name for the tag in their language. `current`: their name
   * there now, if any (offered for editing, and "Remove my name"). `tag` and `langName`: how the
   * tag and the language are shown.
   */
  | {
      readonly kind: 'label';
      readonly place: readonly string[];
      readonly lang: string;
      readonly langName: string;
      readonly tag: string;
      readonly current?: string;
    }
  /**
   * A comment under a poll (thread.ts): its text, already typed in the comment box, planned as
   * soon as the dialog opens. `topic`: the thread's words; `shown`: its whole place
   * ("humanode/talk/view").
   */
  | {
      readonly kind: 'comment';
      readonly topic: readonly string[];
      readonly shown: string;
      readonly text: string;
    }
  /**
   * "Same as…" or "Under…" another tag, picked in the dialog. A listed statement of the person's
   * own (`remove`: its two sides as it was said) plans its removal at once.
   */
  | {
      readonly kind: 'join';
      readonly how: 'same' | 'broader';
      readonly place: readonly string[];
      readonly tag: string;
      readonly remove?: { readonly subject: readonly string[]; readonly other: readonly string[] };
    };

/** An entry the person picked: what it is, and whether it's a folder. */
export interface SelectedEntry {
  readonly entry: EntryRef;
  readonly isFolder: boolean;
}
/** An entry to move; a folder carries itself (it can't go inside itself, and needs a path). */
export interface MoveItem {
  readonly entry: EntryRef;
  readonly moving?: FolderRef;
}
/** An entry to restore; a folder needs the path to its folder from the view's start (`via`). */
export interface RestoreItem {
  readonly entry: EntryRef;
  readonly via?: ViewPath;
  /** It was removed and blocked (a mask): restoring it unblocks the name. */
  readonly blocked?: boolean;
}

type Planned = Extract<AnyFolderPlan, { status: 'PLANNED' }>;

/** What a tag review does, from its own statements: a number below 0 is "Not this", none is untag. */
function tagStance(r: TagReview): 'tag' | 'deny' | 'untag' {
  const n = r.statements[0]?.number;
  return n === null || n === undefined ? 'untag' : n < 0 ? 'deny' : 'tag';
}

const TAG_SEND: Readonly<Record<'tag' | 'deny' | 'untag', MessageId>> = {
  tag: 'files.tag.sendTag',
  deny: 'files.tag.sendDeny',
  untag: 'files.tag.sendUntag',
};
type NotSent = {
  readonly outcome: SaveOutcome;
  readonly sequenceId?: `0x${string}`;
  /** The save as runSequence/resume returned it, when the review may hand it over (RESPLIT). */
  readonly progress?: SequenceProgress;
  /**
   * The discarded-attempt advisory the review now shows (client issue 188): the last the SDK gave
   * (an ADVISORY_CHANGED reason's, a progress's, or a read after Discard), kept through a BUSY or a
   * throw. Absent: the plan's.
   */
  readonly advisory?: DiscardAdvisory;
};

type Phase =
  | { readonly phase: 'closed' }
  | { readonly phase: 'naming'; readonly value: string }
  /**
   * An upload stored elsewhere and linked: its name, and the address typed so far. `reached`: a
   * Swarm upload stopped mid-way may already have reached that host (said, never assumed away).
   */
  | {
      readonly phase: 'linking';
      readonly name: string;
      readonly locator: string;
      readonly reached?: string;
    }
  | { readonly phase: 'picking' }
  | { readonly phase: 'planning'; readonly request: FolderRequest }
  | {
      readonly phase: 'refused';
      readonly request: FolderRequest;
      readonly refused: readonly {
        /** The item's index in the request (what "Leave these out" drops). */
        readonly index: number;
        readonly code: string;
        readonly name: string;
        readonly author?: string;
      }[];
    }
  | {
      readonly phase: 'plan-failed';
      readonly request: FolderRequest;
      readonly code: string;
      /** A word the planner refused for one character (MISUSE, TypedWordRefusal): it is named. */
      readonly char?: CharRefusal;
      /** UNSUPPORTED_PROFILE: the deployment's fee schedule and the chain's, said by name. */
      readonly feeSchedule?: { readonly document: string; readonly schedules: readonly string[] };
    }
  | {
      readonly phase: 'review' | 'sending';
      readonly request: FolderRequest;
      readonly plan: Planned;
      readonly writer: EfsWriter;
      readonly sent?: NotSent;
      /** Why the last Send stopped before sending (the journal couldn't be read). */
      readonly note?: MessageId;
      /**
       * The advisory the SDK listed after a hide pressed in this review before any Send (client
       * issue 188): newer than the plan's. After a Send, a hide updates `sent.advisory` instead.
       */
      readonly advisory?: DiscardAdvisory;
    }
  | { readonly phase: 'unconfirmed' }
  /**
   * A linked file's address didn't read back as its bytes (LOCATION_UNVERIFIED, PM D1): Check
   * again; for an address the person pasted, also "Link it without checking". Never for one just
   * uploaded to Swarm here, where a failed read-back means something's wrong (PM, 2026-12-01).
   */
  | {
      readonly phase: 'unverified';
      readonly request: Extract<
        FolderRequest,
        { kind: 'createFile' | 'newVersion' | 'addLocation' }
      >;
      readonly check: RetrievalCheck;
      readonly uploaded: boolean;
    }
  | { readonly phase: 'swarm'; readonly name: string; readonly swarm: SwarmState };

/** A picked file to store: an upload into a folder, or a new version of the file on screen. */
type UploadAsk = Extract<FolderAsk, { kind: 'upload' | 'version' }>;
type LocationAsk = Extract<FolderAsk, { kind: 'location' }>;
const isUpload = (ask: FolderAsk | undefined): ask is UploadAsk =>
  ask?.kind === 'upload' || ask?.kind === 'version';

/** An upload's bytes; a file too large to read here has none, and is only ever linked. */
function uploadBytes(ask: UploadAsk): Uint8Array {
  if (!ask.bytes) throw new Error('a file too large to read here can only be linked');
  return ask.bytes;
}

/**
 * The save a picked file makes, with its bytes or where they're stored: a new file named `name` in
 * the folder (upload), or a new version of the file on screen (version; `name` unused).
 */
function uploadRequest(
  ask: UploadAsk,
  name: string,
  content: Uint8Array | ExternalContent,
): Extract<FolderRequest, { kind: 'createFile' | 'newVersion' }> {
  return ask.kind === 'upload'
    ? { kind: 'createFile', folder: ask.folder, name, content, mediaType: ask.mediaType }
    : {
        kind: 'newVersion',
        file: ask.target,
        base: ask.base,
        name: ask.listed,
        content,
        mediaType: ask.mediaType,
        ...(ask.lens ? { lens: ask.lens } : {}),
      };
}

/** A linked file's fingerprint, made on this device. */
type Fingerprint =
  | { readonly status: 'reading' }
  | { readonly status: 'done'; readonly length: bigint; readonly sha256: `0x${string}` }
  | { readonly status: 'failed' }
  | { readonly status: 'tooBig' };

export class EfsFolderSave extends EfsElement {
  static override properties = {
    host: { attribute: false },
    efs: { attribute: false },
    lens: { attribute: false },
    keyOf: { attribute: false },
    threads: { attribute: false },
    outOfTheWayAt: { attribute: false },
    revealOutOfTheWay: { attribute: false },
  };
  /**
   * Whether an item already at a name is hidden or system (out-of-the-way.ts), from the listing's
   * whole selected page: said before a create or rename, with Reveal. A message only: the save
   * path is unchanged.
   */
  declare outOfTheWayAt: ((folder: ParentRef, name: string) => readonly OutOfTheWay[]) | undefined;
  declare revealOutOfTheWay: ((reasons: readonly OutOfTheWay[]) => void) | undefined;
  declare host: AppHost;
  /** Where a comment is planned (thread-source.ts); default: the SDK's (loadThreadSource). */
  declare threads: ThreadSource | undefined;
  declare efs: Efs | undefined;
  /**
   * The chain key of a parent the person writes in (an address's padded word, read lazily by the
   * listing): what holds key on. Without it, an address's places are held fail-closed.
   */
  declare keyOf: ParentKeyOf | undefined;
  /** The Lens the person sees the folder through (the place Lens). */
  declare lens: Lens | undefined;

  #ask = state<FolderAsk | undefined>(undefined);
  /** The folder the Move picker is on (where "Move here" puts the entry). */
  #pick = state<PickerSelection | undefined>(undefined);
  /** The tag being chosen in the tag picker: its words (once valid) and its stance. */
  #tagPick = state<TagPick | undefined>(undefined);
  /**
   * For a review whose save rewrites your typed spelling of a word (typedLabels `replaces`): your
   * spelling there now, by word (your "und" label, read for the review); null when it couldn't be
   * read. Cleared with each plan.
   */
  #typedBefore = state<ReadonlyMap<string, string | null>>(new Map());
  /** The destination's name as picked, for the move review. */
  #moveLabel = '';
  /** Plans made since this opening (shown as data-plans; see #plan). */
  #plans = 0;
  /** A held save's twin the saves don't list, as its attempt last read (#checkTwin). */
  #twinChecked = state<
    { readonly planId: string; readonly standing: 'settled' | 'waiting' } | undefined
  >(undefined);
  /** What a held plan sends (save-content.ts), to tell the same save from one sharing a part. */
  #heldContent = state<{ readonly plan: Planned; readonly content: SaveContent } | undefined>(
    undefined,
  );
  /**
   * The person pressed a key or a pointer inside the dialog since it opened: only then can a
   * focus elsewhere be theirs (never the browser's or Web Awesome's own focus on open).
   */
  #personInput = false;
  /**
   * "New text file", named: handed to the editor once the dialog has closed. The dialog gives
   * focus back to its trigger as it closes, so the editor opening any sooner would lose its
   * focus (and the first keystrokes) to the toolbar.
   */
  #composing: ComposeDetail | undefined;
  /** The SDK's checkName, once loaded: until then a name can't be reviewed. */
  #checkName = state<CheckName | undefined>(undefined);
  #checkText = state<CheckText | undefined>(undefined);
  /** "Add a video link": the address as pasted or typed, read as it changes (readPasted). */
  #videoAddress = state('');
  /** A Swarm upload's or read-back's own abort, under the opening's (Back, Close). */
  #swarmRun: AbortController | undefined;
  /** Each Swarm run (start, upload, Back): a result from an earlier one is dropped. */
  #swarmGen = 0;
  /** A pasted address's check is running again (after public gateways were added). */
  #rechecking = state(false);
  /** The dialog's own live region: each step's words, said once (#announce). */
  #said = state('');
  /** The current linked-file plan came from an upload here, verified through `via` (review). */
  #swarmVerified: { readonly via: string | undefined; readonly endpoint: string } | undefined;
  /** The SDK's address rules, loaded when an address is first asked for. */
  #locatorRules = state<SdkLocatorRules | undefined>(undefined);
  /** The fingerprint of the upload being linked (one ask at a time). */
  #fingerprint = state<{ readonly of: FolderAsk; readonly value: Fingerprint } | undefined>(
    undefined,
  );
  #phase = state<Phase>({ phase: 'closed' });
  /** Discard of a damaged earlier record holding this save's nonce (client issue 170). */
  #discard = state<DiscardShown>(DISCARD_IDLE);
  /** What the review says about the gas limit, for the plan it was read for (gas-check.ts). */
  #gasCheck = state<{ readonly plan: Planned; readonly check: GasCheck } | undefined>(undefined);
  /** The review's discarded-attempt line, memoized on the advisory's id (advisory.ts). */
  #advisoryLine = advisoryMemo();
  /** A hide pressed in the line's help is running (advisory-hide.ts). */
  #hiding = state(false);
  /** What the last hide met (busy, refused), for the plan under review and one attempt. */
  #hideSaid = state<
    { readonly plan: Planned; readonly planId: Hex; readonly id: MessageId } | undefined
  >(undefined);
  /** What the wallet or its node answered, while the save still checks the ledger. */
  #answered = state<ReturnType<typeof answerCopy> | undefined>(undefined);
  #controller: AbortController | undefined;

  /** Keep it was focused for this removal's review (once: the person may move focus on). */
  #keepFocused = false;

  protected override createRenderRoot() {
    return this;
  }

  /**
   * A removal's review opens on Keep it, so Enter or Escape keeps the entry. The review renders
   * after planning, past the dialog's own autofocus, so focus moves here once it's shown.
   */
  override updated(): void {
    const s = this.#phase.get();
    const review = s.phase === 'review' || s.phase === 'sending';
    if (!review) {
      this.#keepFocused = false;
      return;
    }
    if (this.#ask.get()?.kind !== 'remove' || this.#keepFocused) return;
    this.#keepFocused = true;
    void this.updateComplete.then(() => this.#focusKeep());
  }

  #onInput = (): void => {
    this.#personInput = true;
  };

  #focusKeep(): void {
    // A freshly rendered <wa-button> ignores focus() until its own first render is done (its inner
    // button isn't there yet): wait for it, not just for this dialog's update. Firefox showed it.
    const keep = this.querySelector<HTMLElement & { updateComplete?: Promise<unknown> }>(
      'wa-button.efs-folder-keep',
    );
    void Promise.resolve(keep?.updateComplete).then(() => keep?.focus());
  }

  /** Opens the dialog for `ask` (from a click). */
  open(ask: FolderAsk): void {
    this.#controller?.abort();
    this.#controller = new AbortController();
    this.#swarmGen++;
    this.#swarmRun?.abort();
    this.#swarmVerified = undefined;
    this.#rechecking.set(false);
    this.#said.set('');
    this.#plans = 0;
    this.dataset.plans = '0';
    this.#personInput = false;
    this.#ask.set(ask);
    const named =
      ask.kind === 'createFolder' ||
      ask.kind === 'createFile' ||
      ask.kind === 'videoLink' ||
      ask.kind === 'upload' ||
      ask.kind === 'rename';
    if (named && !this.#checkName.get()) {
      loadCheckName()
        .then((check) => this.#checkName.set(check))
        .catch((error: unknown) => console.error(error));
    }
    this.#videoAddress.set('');
    if (ask.kind === 'createFolder' || ask.kind === 'createFile' || ask.kind === 'videoLink') {
      this.#phase.set({ phase: 'naming', value: '' });
    } else if (ask.kind === 'upload') this.#phase.set({ phase: 'naming', value: ask.name });
    else if (ask.kind === 'version') this.#phase.set({ phase: 'naming', value: '' });
    else if (ask.kind === 'location') this.#startLinking(ask.listed);
    else if (ask.kind === 'adopt') void this.#plan(this.#request(ask, ''));
    else if (ask.kind === 'rename') this.#phase.set({ phase: 'naming', value: ask.from.name });
    else if (ask.kind === 'label') {
      if (!this.#checkText.get()) {
        loadCheckText()
          .then((check) => this.#checkText.set(check))
          .catch((error: unknown) => console.error(error));
      }
      this.#phase.set({ phase: 'naming', value: ask.current ?? '' });
    } else if (ask.kind === 'move') this.#pickAgain();
    else if (ask.kind === 'tag') {
      if (ask.place && ask.stance === 'untag') {
        void this.#plan({ kind: 'tag', place: ask.place, targets: ask.targets, stance: 'untag' });
      } else {
        this.#tagPick.set(undefined);
        this.#phase.set({ phase: 'picking' });
      }
    } else if (ask.kind === 'join') {
      const said = ask.remove;
      if (said) {
        void this.#plan(
          ask.how === 'same'
            ? { kind: 'same', place: said.subject, other: said.other, remove: true }
            : { kind: 'broader', place: said.subject, broader: said.other, remove: true },
        );
      } else {
        this.#tagPick.set(undefined);
        this.#phase.set({ phase: 'picking' });
      }
    } else void this.#plan(this.#request(ask, ''));
  }

  /**
   * "Remove and block this name instead": the same removal planned as a mask (`hide: true`).
   * Offered only to the place's owner (an app rule; the chain lets anyone mask their own
   * position), judged by the account that planned. A save prepared but never sent is dropped.
   */
  async #blockInstead(s: Extract<Phase, { phase: 'review' | 'sending' }>): Promise<void> {
    const ask = this.#ask.get();
    if (ask?.kind !== 'remove') return;
    if (s.sent?.sequenceId) await this.#drop(s.writer, s.sent.sequenceId);
    const blocked = { ...ask, hide: true };
    this.#ask.set(blocked);
    await this.#plan(this.#request(blocked, ''));
  }

  /** Whether the account that planned owns the folder these entries are in. */
  #ownsPlace(ask: FolderAsk, writer: EfsWriter): boolean {
    if (ask.kind !== 'remove') return false;
    const place = ask.entries[0]?.entry.folder;
    const owner = place && ownerOf(place);
    return owner !== undefined && owner.toLowerCase() === writer.principal.toLowerCase();
  }

  /** Back to the Move picker (it opens where the entry is). */
  #pickAgain(): void {
    this.#pick.set(undefined);
    this.#phase.set({ phase: 'picking' });
  }

  /**
   * "Leave these out": the ask drops the same items as the request, so the review (folders among
   * them, the count) and the notice after the save describe what's actually planned.
   */
  #dropRefused(indices: readonly number[]): void {
    const ask = this.#ask.get();
    if (
      ask?.kind !== 'move' &&
      ask?.kind !== 'remove' &&
      ask?.kind !== 'restore' &&
      ask?.kind !== 'unhide'
    )
      return;
    const drop = new Set(indices);
    const entries = ask.entries.filter((_, i) => !drop.has(i));
    this.#ask.set({ ...ask, entries } as FolderAsk);
  }

  /** "Move here": plans the move into the folder the picker is on. */
  #moveHere(ask: Extract<FolderAsk, { kind: 'move' }>): void {
    const pick = this.#pick.get();
    if (!pick || pick.why || this.host.saving.availability.get().status !== 'READY') return;
    this.#moveLabel = pick.label;
    const folders = ask.entries.some((e) => e.moving !== undefined);
    void this.#plan({
      kind: 'move',
      moves: ask.entries.map((e) => ({ from: e.entry, isFolder: e.moving !== undefined })),
      to: pick.folder,
      ...(folders ? { via: pick.via } : {}),
    });
  }

  /**
   * "Hide this warning", pressed in the review's line help for one discarded attempt (client issue
   * 188). Never sends. Done: the review shows the advisory the SDK lists next (never patched
   * here), Send hands that one back, and this tab's rows are listed again; other tabs see it at
   * their next listing. Busy or refused: said in the help, and the line stays. Offered only while
   * the review's account is the connected one on this network; never a wallet request or Connect
   * (Codex): if that drifted by the press, the help says so, and nothing is asked, hidden or sent.
   */
  async #hide(planId: Hex): Promise<void> {
    const s = this.#phase.get();
    if (s.phase !== 'review' || this.#hiding.get()) return;
    if (!hideAllowed(this.host.saving.availability.get(), s.writer.account)) {
      this.#hideSaid.set({ plan: s.plan, planId, id: 'save.hideDrifted' });
      return;
    }
    this.#hiding.set(true);
    this.#hideSaid.set(undefined);
    let said: MessageId | undefined;
    let next: DiscardAdvisory | undefined;
    try {
      const done = await hideWarning(s.writer, planId, true);
      said = done.said;
      next = done.advisory;
    } catch (error) {
      console.error(error);
      said = 'save.hideFailed';
    } finally {
      this.#hiding.set(false);
    }
    if (said !== undefined) {
      this.#hideSaid.set({ plan: s.plan, planId, id: said });
      return;
    }
    void this.host.saving.refresh({ settle: false });
    const now = this.#phase.get();
    if (next === undefined || now.phase !== 'review' || now.plan !== s.plan) return;
    this.#phase.set(
      now.sent ? { ...now, sent: { ...now.sent, advisory: next } } : { ...now, advisory: next },
    );
    await this.updateComplete;
    const dialog = this.querySelector<HTMLElement>('wa-dialog.efs-folder-save');
    focusAfterHide(
      dialog,
      dialog?.querySelector<HTMLElement>('wa-button[slot="footer"][variant="brand"]'),
    );
  }

  #close(): void {
    this.#controller?.abort();
    this.#swarmGen++;
    this.#swarmRun?.abort();
    const s = this.#phase.get();
    if (s.phase === 'sending') return;
    this.#swarmVerified = undefined;
    // A RESPLIT ask closed is "Not now": nothing is cancelled, the save stays (sdk-v2 a03ba84).
    const progress = s.phase === 'review' ? s.sent?.progress : undefined;
    if (s.phase === 'review' && s.sent?.outcome.kind === 'resplit' && progress) {
      this.host.saving.putOff(progress.sequenceId);
      this.#handOff(progress, s.request);
      return;
    }
    if (s.phase === 'review' && s.sent?.sequenceId) void this.#drop(s.writer, s.sent.sequenceId);
    this.#phase.set({ phase: 'closed' });
  }

  /**
   * The realm changed under an open dialog (another network or deployment): what it planned
   * belongs to the old one, so it closes. A save already sending keeps going (the banner has it).
   */
  dismiss(): void {
    if (this.#phase.get().phase !== 'closed') this.#close();
  }

  #request(ask: FolderAsk, name: string): FolderRequest {
    switch (ask.kind) {
      case 'createFolder':
        return ask.path
          ? { kind: 'newFolder', path: [...ask.path, name] }
          : { kind: 'createFolder', folder: ask.folder, name };
      case 'folderMark':
        return { kind: 'folderMark', path: ask.path, act: ask.act };
      case 'createFile':
        throw new Error('a new file is planned in the editor');
      case 'videoLink':
        throw new Error('a video link is planned from its address step (#videoLinking)');
      case 'upload':
      case 'version':
        return uploadRequest(ask, name, uploadBytes(ask));
      case 'rename':
        return { kind: 'rename', from: ask.from, to: name };
      case 'poll':
        return {
          kind: 'createFile',
          folder: ask.folder,
          name: ask.name,
          content: ask.bytes,
          mediaType: 'application/json',
        };
      case 'move':
        throw new Error('a move is planned from the picker (#moveHere)');
      case 'remove':
        return { kind: 'remove', entries: ask.entries.map((e) => e.entry), hide: ask.hide };
      case 'restore':
        return {
          kind: 'restore',
          entries: ask.entries.map((e) => ({ ...e.entry, ...(e.via ? { via: e.via } : {}) })),
        };
      case 'unhide':
        return { kind: 'unhide', entries: ask.entries };
      case 'hide':
        return { kind: 'hide', entries: ask.entries };
      case 'tag':
        throw new Error('a tag is planned from the tag picker');
      case 'label':
        return { kind: 'label', place: ask.place, lang: ask.lang, text: name };
      case 'join':
        throw new Error('a join is planned from its picker');
      case 'comment':
        return { kind: 'comment', topic: ask.topic, text: ask.text };
      case 'location':
        throw new Error('a location is planned from its address step');
      case 'adopt':
        return {
          kind: 'adopt',
          file: ask.target,
          revision: ask.revision,
          name: ask.listed,
          ...(ask.lens ? { lens: ask.lens } : {}),
        };
    }
  }

  async #plan(request: FolderRequest): Promise<void> {
    const efs = this.efs;
    const signal = this.#controller?.signal;
    if (!signal) return;
    // A request in a folder (a new entry, or entries of its own) is planned through that folder's
    // own Lens, made for this SDK instance: the one on screen may be for another folder already
    // (a move while the dialog is open) or a reader session being rebuilt (a gateway added from
    // inside the dialog), and a save must never land where it wasn't asked.
    const source = lensSource(request);
    const lens: Lens | undefined = !efs
      ? undefined
      : source.from === 'folder'
        ? placeLens(efs, source.folder, readerOf(this.host))
        : source.from === 'shown'
          ? ((request.kind === 'newVersion' || request.kind === 'adopt'
              ? request.lens
              : undefined) ?? this.lens)
          : efs.lens.default;
    if (!efs || !lens) {
      // Never nothing: the reads this needs aren't ready (the page is between folders, or the
      // network's session is being rebuilt), so nothing was planned, and the dialog says so.
      this.#phase.set({ phase: 'plan-failed', request, code: 'NOT_READY' });
      return;
    }
    // How many plans this opening made, on the element (data-plans): a second plan racing the
    // first could overwrite a review that's already being sent, so the tests count them.
    this.#plans++;
    this.dataset.plans = String(this.#plans);
    this.#phase.set({ phase: 'planning', request });
    try {
      const writer = await this.host.saving.writer();
      if (signal.aborted) return;
      if (!writer) {
        // No wallet on this network (anymore): back to where the person can connect.
        this.#phase.set({ phase: 'plan-failed', request, code: 'NO_WALLET' });
        return;
      }
      const planners: FolderPlanners = {
        ...(await loadPlanners()),
        planTextTag: (this.threads ?? (await loadThreadSource())).planTextTag,
      };
      const plan = await planRequest(planners, efs, writer, request, lens, signal);
      if (signal.aborted) return;
      if (plan.kind === 'efs.textTagPlan' && plan.status !== 'PLANNED') {
        // A comment: refused as a whole before anything is signed (its own codes), or not read.
        if (plan.status === 'REFUSED')
          this.#phase.set({
            phase: 'refused',
            request,
            refused: [{ index: 0, code: plan.code, name: '' }],
          });
        else this.#phase.set({ phase: 'plan-failed', request, code: plan.reason.code });
      } else if (plan.status === 'PLANNED') {
        void this.#checkGas(efs, plan, writer, signal);
        this.#typedBefore.set(new Map());
        this.#phase.set({ phase: 'review', request, plan, writer });
        void this.#readTypedBefore(efs, plan, signal);
      } else if (
        plan.status === 'LOCATION_UNVERIFIED' &&
        (request.kind === 'createFile' ||
          request.kind === 'newVersion' ||
          request.kind === 'addLocation')
      ) {
        this.#phase.set({
          phase: 'unverified',
          request,
          check: plan.check,
          uploaded: this.#swarmVerified !== undefined,
        });
        // The reason takes focus (and is read out), whatever had it in the step before.
        void this.#focusSoon('.efs-link-unverified-message');
      } else if (plan.status === 'LOCATION_UNVERIFIED')
        this.#phase.set({ phase: 'plan-failed', request, code: 'CLIENT_ERROR' });
      // A new version: the file has a newer version than the one on screen (someone saved after
      // it was opened). Nothing is planned; the person looks at it as it is now first.
      else if (plan.status === 'BASE_CHANGED') {
        this.#phase.set({ phase: 'plan-failed', request, code: 'BASE_CHANGED' });
        // Its host shows the file as it is now (the Preview reloads behind the dialog), so the
        // words "look at the file as it is now, then upload yours again" hold.
        this.dispatchEvent(new CustomEvent(BASE_CHANGED_EVENT, { bubbles: true }));
      } else if (plan.status === 'UNCHANGED')
        // A new version with the same bytes as the version shown (sdk-v2 1ee625b), or a version
        // chosen that you show already: nothing to save.
        this.#phase.set({ phase: 'plan-failed', request, code: 'UNCHANGED' });
      else if (plan.status === 'NOT_A_REVISION')
        // Not a version of this file (or none this app can open): said as that, never as a code.
        this.#phase.set({ phase: 'plan-failed', request, code: 'NOT_A_REVISION' });
      else if (plan.status === 'REFUSED' && plan.kind === 'efs.folderPlan' && 'code' in plan)
        // A path folder's mark: refused as a whole (already so, or nothing of yours to take back).
        this.#phase.set({
          phase: 'refused',
          request,
          refused: [{ index: 0, code: `FOLDER_${plan.code}`, name: '' }],
        });
      else if (plan.status === 'REFUSED' && plan.kind === 'efs.topicStatementPlan')
        // A tag's name: one statement, refused as a whole (its own codes, named apart).
        this.#phase.set({
          phase: 'refused',
          request,
          refused: [
            {
              index: 0,
              code: `${request.kind === 'label' ? 'LABEL' : 'JOIN'}_${plan.code}`,
              name: '',
            },
          ],
        });
      else if (plan.status === 'REFUSED')
        this.#phase.set({
          phase: 'refused',
          request,
          refused: plan.refused.map((r) =>
            'entry' in r
              ? {
                  index: r.index,
                  code: r.code,
                  name: r.entry.name,
                  ...(r.author ? { author: r.author } : {}),
                }
              : { index: r.index, code: r.code, name: this.#targetName(r.index) },
          ),
        });
      else {
        const fee = plan.status === 'TOO_LARGE' ? undefined : plan.reason.feeSchedule;
        this.#phase.set({
          phase: 'plan-failed',
          request,
          code: plan.status === 'TOO_LARGE' ? 'TOO_LARGE' : plan.reason.code,
          ...(fee ? { feeSchedule: { document: fee.document, schedules: fee.schedules } } : {}),
        });
      }
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      // INTO_ITSELF can be reached through Restore (a folder put back inside itself): said in
      // words. Any other MISUSE is a client bug (names are checked before Review): reported as one.
      const code = (error as { details?: { code?: unknown } }).details?.code;
      // A linked file the SDK refuses (its address, as the chain would store it): said as that.
      // A web address on a private or local network is refused at the address step (isPrivateHost);
      // should the planner's allowOrigins rule still refuse one, it is said the same way.
      const linked =
        request.kind === 'addLocation' ||
        ((request.kind === 'createFile' || request.kind === 'newVersion') &&
          !(request.content instanceof Uint8Array));
      const privateHost =
        linked &&
        (request.kind === 'createFile' ||
          request.kind === 'newVersion' ||
          request.kind === 'addLocation') &&
        !(request.content instanceof Uint8Array) &&
        request.content.verify !== false &&
        isHttps(request.content.locator) &&
        (error as { code?: unknown }).code === 'MISUSE';
      // A word refused for a character (the SDK's TypedWordRefusal): named, never a code.
      const char = charRefusalOf(error);
      this.#phase.set({
        phase: 'plan-failed',
        request,
        ...(char ? { char } : {}),
        code:
          code === 'INTO_ITSELF'
            ? 'INTO_ITSELF'
            : privateHost
              ? 'PRIVATE_HOST'
              : linked
                ? 'BAD_LOCATOR'
                : 'CLIENT_ERROR',
      });
    }
  }

  /** Why this reviewed save can't be sent now, if it can't: checked on the signer, never the screen. */
  /**
   * The statements a tag save makes (its review's topic and things): a tag save is held by them,
   * never by a folder name, since a tag doesn't place anything. Undefined for a folder save.
   */
  #statementsOf(plan: Planned): string[] | undefined {
    const review = plan.review;
    return review.kind === 'efs.tagReview'
      ? review.statements.map((x) => statementKey(review.place.id, x.thing))
      : review.kind === 'efs.textTagReview'
        ? // A comment is a tag of its text record at the thread's topic (effect "tags.tag").
          [statementKey(review.place.id, review.record)]
        : review.kind === 'efs.folderReview'
          ? // A path folder's marks: one statement per (parent, child) level it writes.
            review.marks.map((m) => statementKey(m.parent.id, `mark:${m.child.id}`))
          : review.kind === 'efs.topicStatementReview'
            ? review.purpose === 'label'
              ? [statementKey(review.subject.id, `label:${review.lang ?? ''}`)]
              : // The tags.same / tags.broader effect's own key (shell/save-hold.ts).
                [
                  statementKey(
                    review.subject.id,
                    `tags.${review.purpose}:${review.other?.id ?? ''}`,
                  ),
                ]
            : undefined;
  }

  /**
   * A save the SDK held back: the same save again (all of it the same as the earlier save, by
   * content), or another save sharing a part with it.
   */
  #twinStanding(plan: Planned, twin: Twin | undefined): TwinStanding {
    const held = this.#heldContent.get();
    const contents = this.host.saving.contents.get();
    const standing = twinStanding(twin, this.host.saving.saves.get(), {
      mine: held?.plan === plan ? held.content : undefined,
      of: (id) => contents.get(id.toLowerCase()),
    });
    if (standing !== 'unlisted') return standing;
    // Not listed is unknown, never settled: the twin's own attempt decides (#checkTwin).
    const checked = this.#twinChecked.get();
    return checked && twin && checked.planId === twin.planId ? checked.standing : 'unlisted';
  }

  /** What a held plan sends; not known on a failure (the review then waits for the twin). */
  async #readHeldContent(plan: Planned): Promise<void> {
    try {
      this.#heldContent.set({ plan, content: await this.host.saving.contentOf(plan.parts) });
    } catch (error) {
      console.warn("couldn't read what this save sends", error);
    }
  }

  /** A twin the saves don't list, checked by its attempt (the review then decides from that). */
  async #checkTwin(writer: EfsWriter, twin: Twin | undefined): Promise<void> {
    if (!twin) return;
    const standing = await checkTwin(writer, twin);
    this.#twinChecked.set({ planId: twin.planId, standing });
  }

  /** "Check again" while a held save waits: the saves, and an unlisted twin's attempt. */
  #checkAgain(writer: EfsWriter, twin: Twin | undefined, t: Translator['t']) {
    return html`<wa-button
      size="s"
      appearance="outlined"
      class="efs-held-check"
      @click=${() => {
        void this.host.saving.refresh();
        void this.#checkTwin(writer, twin);
      }}
      >${t('files.edit.checkAgain')}</wa-button
    >`;
  }

  /** The network in view's name, for the review (where the save is sent). */
  #networkLabel(): string | undefined {
    const n = this.host.network.get();
    return 'network' in n ? n.network.definition.label : undefined;
  }

  /** This computer's test chain (every enabled RPC local): waits there are said in minutes. */
  #onLocalChain(): boolean {
    const n = this.host.network.get();
    return 'network' in n && onLocalChain(n.network);
  }

  #hold(request: FolderRequest, writer: EfsWriter, plan: Planned, except?: string) {
    const statements = this.#statementsOf(plan);
    const file = fileOf(request);
    return folderHold(
      {
        availability: this.host.saving.availability.get(),
        signer: writer.account,
        unconfirmed: this.host.saving.unconfirmed.get(),
        saves: this.host.saving.saves.get(),
        places: placesOf(request, this.keyOf),
        ...(statements ? { statements } : {}),
        ...(file !== undefined ? { file } : {}),
        except,
      },
      saveHold,
    );
  }

  /**
   * Claims this review for its one send, and starts it; false when the review is no longer the
   * current one. The button's handler sees the phase as it was rendered, so a second activation
   * before the page re-renders (WebKit delivered one) must find this exact review gone: two sends
   * of one plan would be two saves of it.
   */
  /**
   * Whether this plan's gas limit is worth a line in the review, read once per plan and only for
   * the parts the SDK flags (never on prague or osaka). Says nothing on any failure: the send
   * estimates again and refuses for itself. Stops with the dialog's own signal.
   */
  /**
   * A review that rewrites your typed spelling of a word says from what: your "und" label on the
   * word's page now (labelOf in a Lens of just you), one word after another.
   */
  async #readTypedBefore(efs: Efs, plan: Planned, signal: AbortSignal): Promise<void> {
    const review = plan.review as { readonly typedLabels?: readonly TypedLabelReview[] };
    const words = (review.typedLabels ?? [])
      .filter((k) => k.write && k.replaces)
      .map((k) => k.word);
    const reader = readerOf(this.host);
    if (words.length === 0 || !reader) return;
    const found = new Map<string, string | null>();
    for (const word of words) {
      // The language a typed form is kept under (the SDK's TYPED_LANG, BCP 47 "undetermined").
      const text = await readMyLabel(efs, [word], reader, 'und', signal);
      if (signal.aborted) return;
      found.set(word, typeof text === 'string' ? text : null);
    }
    this.#typedBefore.set(found);
  }

  async #checkGas(efs: Efs, plan: Planned, writer: EfsWriter, signal: AbortSignal): Promise<void> {
    this.#gasCheck.set(undefined);
    try {
      const rules = await loadGasRules();
      if (!anyFlagged(rules, efs.deployment, plan.parts)) return;
      const check = await checkGas(rules, efs.deployment, writer, plan.parts, signal);
      if (!signal.aborted) this.#gasCheck.set({ plan, check });
    } catch (error) {
      if (!signal.aborted) console.error(error);
    }
  }

  /**
   * `shown`: the advisory the review's line was drawn from, handed back as seen (client issue 188).
   * `passHold`: Send anyway, past an earlier request the wallet never answered (NONCE_IN_FLIGHT).
   */
  #send(
    s: Extract<Phase, { phase: 'review' | 'sending' }>,
    shown: DiscardAdvisory | undefined,
    passHold?: `0x${string}`,
  ): boolean {
    if (this.#phase.get() !== s || s.phase !== 'review') return false;
    this.#discard.set(DISCARD_IDLE);
    this.#phase.set({ ...s, phase: 'sending' });
    // This tab is advancing the save from here (a new one once the SDK names it): the saves
    // session's check leaves it alone, and the send waits for a check of it already under way.
    void this.host.saving.advance(s.sent?.sequenceId, (known) =>
      this.#sendClaimed(s, known, shown, passHold),
    );
    return true;
  }

  /**
   * Sends the reviewed plan; a save that wasn't sent before is continued (`again`), never started
   * again. An ADVISORY_CHANGED answer brings the review back with the current advisory, and the
   * person's next press resumes this same save with it.
   */
  async #sendClaimed(
    s: Extract<Phase, { phase: 'review' | 'sending' }>,
    known: (id: `0x${string}`) => void,
    shown: DiscardAdvisory | undefined,
    passHold?: `0x${string}`,
  ): Promise<void> {
    markEach('efs:send');
    const { request, plan, writer } = s;
    const again = s.sent?.sequenceId;
    const places = placesOf(request, this.keyOf);
    // Back to the review, keeping what the last attempt said unless something new replaces it.
    // The advisory shown goes with it: the answer's when it carries one, else the one shown (a
    // BUSY and a throw carry none, and a missing advisory never means NONE).
    const back = (next: { sent?: NotSent; note?: MessageId } = {}) => {
      const said = next.sent ?? s.sent;
      const advisory = next.sent ? keepAdvisory(shown, next.sent.progress) : shown;
      const sent = said && advisory ? { ...said, advisory } : said;
      this.#phase.set({
        phase: 'review',
        request,
        plan,
        writer,
        ...(sent ? { sent } : {}),
        ...(next.note ? { note: next.note } : {}),
      });
    };
    // Re-read the journal first: a save may have opened here or in another tab since planning.
    const read = await this.host.saving.refresh({ settle: false });
    if (read !== 'read') {
      back({ note: read === 'no-journal' ? 'save.noJournal' : 'files.save.checkFailed' });
      return;
    }
    // Checked again here, on the signer: the screen may show another account by now.
    if (this.#hold(request, writer, plan, again).hold) {
      back();
      return;
    }
    let progress: SequenceProgress;
    /** This call asked the wallet (a wallet-request event): a BUSY after it may have sent. */
    let asked = false;
    try {
      // A wallet's answer (a funds refusal, a lost connection) is said at once, before the SDK's
      // settle wait (up to 60 s) ends.
      this.#answered.set(undefined);
      const opts: SequenceOpts = handBack(
        {
          batch: this.host.saving.batch(),
          ...(passHold ? { passHold } : {}),
          onProgress: (now, event) => {
            // A new save's id, as soon as the SDK has it (SavingHost.advance).
            known(now.sequenceId);
            if (event.kind === 'wallet-request') asked = true;
            if (event.kind === 'wallet-answer') this.#answered.set(answerCopy(event.reason));
          },
        },
        shown,
      );
      progress = again
        ? await writer.resume(again, opts)
        : await writer.runSequence(plan.parts, opts);
      known(progress.sequenceId);
    } catch (error) {
      console.error(error);
      const thrown = thrownOutcome(error);
      if (thrown.kind === 'again') {
        back({
          sent: thrown.sequenceId
            ? { outcome: thrown.outcome, sequenceId: thrown.sequenceId }
            : { outcome: thrown.outcome },
        });
        return;
      }
      // It may have been sent: these places pause until a check finds the save.
      // Places that can't be keyed (undefined) pause everything: an unconfirmed naming none.
      const file = fileOf(request);
      this.host.saving.markUnconfirmed({
        ...(file !== undefined ? { file } : places ? { places } : {}),
        ...(thrown.sequenceId ? { sequenceId: thrown.sequenceId } : {}),
      });
      void this.host.saving.refresh();
      this.#phase.set({ phase: 'unconfirmed' });
      return;
    }
    // BUSY (sdk-v2 issues 81, 82): another call owns this save, or this account's journal. Checked
    // again on the normal timer, never at once.
    const answer = pressAnswer(progress, asked);
    if (answer !== 'progress') this.host.saving.checkLater(progress.sequenceId);
    if (answer === 'sent-checking') {
      // What this call sent is journaled; a check settles it. Shown as sent and being checked
      // (these places pause until a check finds it), never sent again.
      const file = fileOf(request);
      this.host.saving.markUnconfirmed({
        ...(file !== undefined ? { file } : places ? { places } : {}),
        sequenceId: progress.sequenceId,
      });
      this.#phase.set({ phase: 'unconfirmed' });
      return;
    }
    if (answer === 'busy') {
      // Nothing was asked or changed: the review stays, its Send offered again.
      back({
        sent: {
          outcome: pressOutcome(progress, again !== undefined, plan.parts),
          sequenceId: progress.sequenceId,
          progress,
        },
      });
      return;
    }
    if (progress.state === 'NOT_STARTED') {
      const outcome = saveOutcome(progress, plan.parts);
      if (outcome.kind === 'changed') {
        // Something at these names moved (E_CAS) and nothing was sent: drop this plan and plan
        // again, which shows what's there now (or a refusal).
        await this.#drop(writer, progress.sequenceId);
        await this.#plan(request);
        return;
      }
      if (outcome.kind === 'held') {
        // This call sent nothing, and its new record would linger as "not sent": stop it. Then
        // read the twin again, so the review can say which case this is (Send again, once it
        // may, starts a new save).
        await this.#drop(writer, progress.sequenceId);
        await this.#readHeldContent(plan);
        const read = await settleTwin(this.host.saving, writer, outcome.twin);
        if (this.#twinStanding(plan, outcome.twin) === 'unlisted') {
          await this.#checkTwin(writer, outcome.twin);
        }
        back(
          read === 'read'
            ? { sent: { outcome } }
            : { sent: { outcome }, note: 'files.save.checkFailed' },
        );
        return;
      }
      back({ sent: { outcome, sequenceId: progress.sequenceId, progress } });
      return;
    }
    this.#handOff(progress, request);
  }

  /**
   * Discard, pressed after the SDK's words: the damaged earlier record holding this save's nonce
   * (client issue 170). Never sends; BUSY keeps Discard. The SDK's answer decides what follows
   * (afterDiscard): Send again, abandon-only (this save's own part), or the ordinary hold (refused).
   */
  async #discardHolder(s: Extract<Phase, { phase: 'review' | 'sending' }>): Promise<void> {
    const o = s.sent?.outcome;
    if (o?.kind !== 'nonce-held' || this.#discard.get().working) return;
    this.#discard.set({ asking: true, working: true, busy: false });
    let answer: Awaited<ReturnType<typeof discardHolder>>;
    try {
      // Through the record, as the banner's Discard and every send: the save whose lock the
      // discard takes (the holder's, when the refusal named one), and this one, so this tab's own
      // check can't answer the press BUSY.
      answer = await this.host.saving.advance(
        o.holder.sequenceId ?? s.sent?.sequenceId,
        (known) => {
          if (s.sent?.sequenceId) known(s.sent.sequenceId);
          return discardHolder(s.writer, o.holder.planId);
        },
      );
    } catch (error) {
      console.error(error);
      this.#discard.set(DISCARD_IDLE);
      return;
    }
    if (answer.status === 'busy') {
      this.#discard.set({ asking: false, working: false, busy: true });
      this.host.saving.checkLater();
      return;
    }
    // The advisory now has the discarded attempt (client issue 188): read once, shown at once, and
    // what the next press hands back. A failed read keeps the one shown (the SDK then asks again).
    const advisory =
      answer.status === 'discarded'
        ? await s.writer.discardAdvisory().catch(() => undefined)
        : undefined;
    this.#discard.set(DISCARD_IDLE);
    const now = this.#phase.get();
    if (now === s && s.sent)
      this.#phase.set({
        ...s,
        sent: {
          ...s.sent,
          outcome: afterDiscard(o, s.sent, answer),
          ...(advisory ? { advisory } : {}),
        },
      });
  }

  /** The wallet answered (or the person said "Not now" to a RESPLIT ask): the banner owns it. */
  #handOff(progress: SequenceProgress, request: FolderRequest): void {
    this.host.saving.track(progress);
    this.dispatchEvent(
      new CustomEvent(FOLDER_SAVED_EVENT, {
        detail: {
          sequenceId: progress.sequenceId,
          ask: this.#ask.get(),
          request,
        } satisfies FolderSavedDetail,
        bubbles: true,
        composed: true,
      }),
    );
    this.#phase.set({ phase: 'closed' });
  }

  /** "Prepare again": a fresh plan with the wallet as it is now (a stale plan, another account). */
  async #prepareAgain(s: Extract<Phase, { phase: 'review' | 'sending' }>): Promise<void> {
    if (s.sent?.sequenceId) await this.#drop(s.writer, s.sent.sequenceId);
    await this.#plan(s.request);
  }

  #drop(writer: EfsWriter, sequenceId: `0x${string}`): Promise<void> {
    return this.host.saving.advance(sequenceId, async () => {
      try {
        this.host.saving.track(await writer.abandon(sequenceId));
      } catch (error) {
        console.warn('could not drop an unsent save', sequenceId, error);
        void this.host.saving.refresh();
      }
    });
  }

  /**
   * "Same as…" / "Under…": the other tag, picked as a tag's place is (suggestions from its last
   * word), with no stance. Review plans the statement; "Remove mine" plans taking yours back.
   */
  #joinPicking(ask: Extract<FolderAsk, { kind: 'join' }>) {
    const t = this.host.translator.t.bind(this.host.translator);
    const reader = this.host.saving.availability.get().status === 'READY';
    const words = this.#tagPick.get()?.words;
    const self =
      words !== undefined &&
      words.length === ask.place.length &&
      words.every((w, i) => w === ask.place[i]);
    const ready = reader && words !== undefined && !self;
    const plan = (remove: boolean) => {
      if (!words || self) return;
      // The other tag as typed: the planner folds it, and keeps a spelling that differs.
      const other = this.#tagPick.get()?.typed ?? words;
      void this.#plan(
        ask.how === 'same'
          ? { kind: 'same', place: ask.place, other, ...(remove ? { remove } : {}) }
          : { kind: 'broader', place: ask.place, broader: other, ...(remove ? { remove } : {}) },
      );
    };
    return html`<efs-files-tag-picker
        .efs=${this.efs}
        .translator=${this.host.translator}
        .stances=${false}
        .pathLabel=${t(ask.how === 'same' ? 'files.join.samePath' : 'files.join.underPath', {
          tag: labelText(ask.tag),
        })}
        @efs-tag-change=${(event: Event) =>
          this.#tagPick.set((event as CustomEvent<TagPick>).detail)}
      ></efs-files-tag-picker>
      ${self ? html`<p class="efs-folder-name-error" role="alert">${t('files.join.self')}</p>` : nothing}
      ${
        reader
          ? nothing
          : html`<wa-callout variant="neutral" size="small">
              <span slot="icon">${appIcon('wallet')}</span>
              <p>${walletAsk(this.host, t).message}</p>
            </wa-callout>`
      }
      <wa-button slot="footer" appearance="outlined" @click=${() => this.#close()}
        >${t('review.cancel')}</wa-button
      >
      ${
        reader
          ? html`<wa-button
                slot="footer"
                appearance="outlined"
                variant="danger"
                class="efs-join-remove"
                ?disabled=${!ready}
                @click=${() => plan(true)}
                >${t('files.join.removeMine')}</wa-button
              >
              <wa-button
                slot="footer"
                variant="brand"
                class="efs-join-review"
                ?disabled=${!ready}
                @click=${() => plan(false)}
                >${t('files.save.review')}</wa-button
              >`
          : html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-folder-connect"
              @click=${() => walletAsk(this.host, t).act()}
              >${walletAsk(this.host, t).label}</wa-button
            >`
      }`;
  }

  /** The tag picker: where the tag goes, and whether it applies; Review plans it. */
  #tagPicking(ask: Extract<FolderAsk, { kind: 'tag' }>) {
    const t = this.host.translator.t.bind(this.host.translator);
    const reader = this.host.saving.availability.get().status === 'READY';
    const pick = this.#tagPick.get();
    return html`<efs-files-tag-picker
        .efs=${this.efs}
        .translator=${this.host.translator}
        @efs-tag-change=${(event: Event) =>
          this.#tagPick.set((event as CustomEvent<TagPick>).detail)}
      ></efs-files-tag-picker>
      ${
        reader
          ? nothing
          : html`<wa-callout variant="neutral" size="small">
              <span slot="icon">${appIcon('wallet')}</span>
              <p>${walletAsk(this.host, t).message}</p>
            </wa-callout>`
      }
      <wa-button slot="footer" appearance="outlined" @click=${() => this.#close()}
        >${t('review.cancel')}</wa-button
      >
      ${
        reader
          ? html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-tag-review"
              ?disabled=${!pick?.words}
              @click=${() => {
                const pick = this.#tagPick.get();
                if (!pick?.words) return;
                // As typed: the planner folds, and keeps a spelling that differs (typed names).
                void this.#plan({
                  kind: 'tag',
                  place: pick.typed ?? pick.words,
                  words: pick.words,
                  targets: ask.targets,
                  stance: pick.stance,
                });
              }}
              >${t('files.save.review')}</wa-button
            >`
          : html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-folder-connect"
              @click=${() => walletAsk(this.host, t).act()}
              >${walletAsk(this.host, t).label}</wa-button
            >`
      }`;
  }

  /** A tag's review: what it says, the tags it creates, that it's public, and "Not this"'s reach. */
  #tagReview(ask: Extract<FolderAsk, { kind: 'tag' }>, r: TagReview) {
    const t = this.host.translator.t.bind(this.host.translator);
    const name = ask.names.flatMap((x, n) => [...(n > 0 ? [', '] : []), ...labelParts(x)]);
    // The words as shown (pills for hidden code points); an address as its short form.
    const path: VisibleParts =
      r.place.kind === 'topic' ? pathParts(r.place.words) : [shortAccount(r.place.address)];
    const stance = tagStance(r);
    const parent =
      r.place.kind === 'topic' && r.place.words.length > 1
        ? pathParts(r.place.words.slice(0, -1))
        : undefined;
    const line =
      stance === 'tag'
        ? 'files.tag.reviewTag'
        : stance === 'deny'
          ? 'files.tag.reviewDeny'
          : 'files.tag.reviewUntag';
    return html`<p class="efs-tag-says">${tRich(t, line, { name, path })}</p>
      ${
        r.place.kind === 'topic'
          ? reviewNamingLines(
              t,
              r.place.words,
              r.place.typed,
              r.typedLabels,
              this.#typedBefore.get(),
            )
          : nothing
      }
      ${
        r.newTopics.length > 0
          ? html`<p class="efs-tag-creates">
              ${tRich(t, 'files.tag.creates', {
                count: r.newTopics.length,
                paths: r.newTopics.flatMap((x, n) => [
                  ...(n > 0 ? [', '] : []),
                  ...pathParts(x.words),
                ]),
              })}
            </p>`
          : nothing
      }
      ${
        stance === 'deny'
          ? html`<p class="efs-tag-reach">
              ${
                parent
                  ? tRich(t, 'files.tag.denyReach', { name, path, parent })
                  : tRich(t, 'files.tag.denyReachRoot', { name, path })
              }
            </p>`
          : nothing
      }
      ${
        stance === 'untag'
          ? html`<p class="efs-tag-untag">${tRich(t, 'files.tag.untagNote', { name, path })}</p>`
          : html`<p class="efs-tag-public">
              ${tRich(t, stance === 'deny' ? 'files.tag.publicDeny' : 'files.tag.public', { name, path })}
            </p>`
      }`;
  }

  /**
   * A comment's review: its text as plain text (never markup), where it goes, what it registers,
   * and that it is public and permanent, with the author's address.
   */
  #commentReview(ask: FolderAsk, r: TextTagReview) {
    const t = this.host.translator.t.bind(this.host.translator);
    const shown =
      ask.kind === 'comment' ? ask.shown : r.place.kind === 'topic' ? r.place.words.join('/') : '';
    const network = networkName(this.host.network.get()) ?? '';
    const thread = labelParts(shown);
    return html`<p class="efs-comment-review-where">${tRich(t, 'files.thread.reviewWhere', { thread })}</p>
      <blockquote class="efs-comment-review-text">
        <p translate="no" dir="auto">${visible(freeParts(r.text), t)}</p>
      </blockquote>
      <p class="efs-comment-review-publishes">
        ${t(r.publishes ? 'files.thread.reviewPublishes' : 'files.thread.reviewTagsOnly', { bytes: r.bytes })}
      </p>
      ${
        r.newTopics.length > 0
          ? html`<p class="efs-comment-review-creates">
              ${tRich(t, 'files.thread.reviewCreates', { thread })}
            </p>`
          : nothing
      }
      <p class="efs-comment-review-public">
        ${tRich(t, 'files.thread.publicAs', {
          network: labelParts(network),
          account: shortAccount(this.#addressOf(r.author)),
        })}
      </p>`;
  }

  /** A principal as its address, when it is an account's (else the id as it is). */
  #addressOf(principal: string): string {
    const d = this.efs?.lens.displayOf(principal as never);
    return d?.kind === 'address' ? d.address : principal;
  }

  /**
   * Creating at someone else's address: who sees the entry, said in the review before anything is
   * signed. Its owner's own entry with the same name comes first for people viewing the address.
   */
  #attachNotice(request: FolderRequest, writer: EfsWriter) {
    if (request.kind !== 'createFolder' && request.kind !== 'createFile') return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    return attachNotice(t, request.folder, writer.principal);
  }

  /** A tagged thing as the dialog names it: the name it was shown by, else its short id. */
  #targetName(index: number): string {
    const ask = this.#ask.get();
    return ask?.kind === 'tag' ? (ask.names[index] ?? '') : '';
  }

  /** Another author, as the review names them: "0x1234…cdef" (in full in the title). */
  #who(author: string): string {
    return authorLabel(this.efs, author, undefined, this.host.names.get());
  }

  #picking(ask: Extract<FolderAsk, { kind: 'move' }>) {
    const t = this.host.translator.t.bind(this.host.translator);
    const reader = readerOf(this.host);
    const pick = this.#pick.get();
    return html`<efs-files-folder-picker
        .efs=${this.efs}
        .reader=${reader}
        .translator=${this.host.translator}
        .reset=${readFloorReset(this.host.network.get(), this.host.reader.get())}
        .names=${this.host.names.get()}
        .start=${ask.start}
        .source=${ask.entries[0]?.entry.folder}
        .moving=${ask.entries.flatMap((e) => (e.moving ? [e.moving] : []))}
        .movingNames=${ask.entries.map((e) => e.entry.name)}
        .show=${showOf(this.host.folderView.get())}
        @efs-picker-change=${(event: Event) =>
          this.#pick.set((event as CustomEvent<PickerSelection>).detail)}
      ></efs-files-folder-picker>
      ${pick?.why ? html`<p class="efs-quiet efs-move-why">${t(pick.why)}</p>` : nothing}
      ${
        reader
          ? nothing
          : html`<wa-callout variant="neutral" size="small">
              <span slot="icon">${appIcon('wallet')}</span>
              <p>${walletAsk(this.host, t).message}</p>
            </wa-callout>`
      }
      <wa-button slot="footer" appearance="outlined" @click=${() => this.#close()}
        >${t('review.cancel')}</wa-button
      >
      ${
        reader
          ? html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-move-here"
              ?disabled=${!pick || pick.why !== undefined}
              @click=${() => this.#moveHere(ask)}
              >${t('files.move.here')}</wa-button
            >`
          : html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-folder-connect"
              @click=${() => walletAsk(this.host, t).act()}
              >${walletAsk(this.host, t).label}</wa-button
            >`
      }`;
  }

  /**
   * "Store it elsewhere and link it": to the address step, fingerprinting the picked file on this
   * device meanwhile (once per ask). Nothing is uploaded or fetched.
   */
  #startLinking(name: string, locator = '', reached?: string): void {
    const ask = this.#ask.get();
    if (!isUpload(ask) && ask?.kind !== 'location') return;
    this.#swarmVerified = undefined;
    this.#phase.set({ phase: 'linking', name, locator, ...(reached ? { reached } : {}) });
    if (!this.#locatorRules.get()) {
      import('@efs/sdk')
        .then((sdk) =>
          this.#locatorRules.set({
            checkLocator: sdk.checkLocator,
            isPrivateHost: sdk.isPrivateHost,
          }),
        )
        .catch((error: unknown) => console.error(error));
    }
    // A location's fingerprint is the revision on screen's: nothing to read here.
    if (!isUpload(ask)) return;
    if (this.#fingerprint.get()?.of === ask) return;
    const set = (value: Fingerprint) => {
      if (this.#ask.get() === ask) this.#fingerprint.set({ of: ask, value });
    };
    if (ask.file.size > LINK_MAX_BYTES) {
      set({ status: 'tooBig' });
      return;
    }
    set({ status: 'reading' });
    void (async () => {
      try {
        const bytes = ask.bytes ?? new Uint8Array(await ask.file.arrayBuffer());
        const made = await fingerprint(bytes);
        set({ status: 'done', ...made });
      } catch (error) {
        console.error(error);
        set({ status: 'failed' });
      }
    })();
  }

  /** The address step: the fingerprint made here, and where the person stored the file. */
  #linking(ask: UploadAsk | LocationAsk, name: string, locator: string, reached?: string) {
    const t = this.host.translator.t.bind(this.host.translator);
    const fp = this.#fingerprint.get();
    const print: Fingerprint =
      ask.kind === 'location'
        ? { status: 'done', length: ask.length, sha256: ask.sha256 }
        : fp?.of === ask
          ? fp.value
          : { status: 'reading' };
    const check = checkLocator(locator, this.#locatorRules.get());
    const ready = this.host.saving.availability.get().status === 'READY';
    const can = ready && print.status === 'done' && check === 'ok';
    const review = () => {
      if (!can || print.status !== 'done') return;
      this.#swarmVerified = undefined;
      const content = {
        kind: 'external',
        length: print.length,
        sha256: print.sha256,
        locator,
      } as const;
      void this.#plan(
        ask.kind === 'location'
          ? {
              kind: 'addLocation',
              file: ask.target,
              name: ask.listed,
              content,
              mediaType: ask.mediaType,
            }
          : uploadRequest(ask, name, content),
      );
    };
    // Where the review reads it once to check it: the carrier's gateways (named), or for a web
    // address, that site itself (PM D1: reading it tells that server which address is checked).
    const carrier = check === 'ok' ? carrierOfLocator(locator) : undefined;
    const network = this.#network();
    const readers =
      carrier && network
        ? gatewaysOf(network, carrier).map((e) => e.label ?? new URL(e.url).host)
        : check === 'ok' && isHttps(locator)
          ? [new URL(locator).host]
          : [];
    return html`<div class="wa-stack wa-gap-s efs-link">
        <p>
          ${tRich(t, ask.kind === 'location' ? 'files.location.intro' : 'files.link.intro', {
            name: labelParts(name),
          })}
        </p>
        ${
          reached
            ? html`<p class="efs-quiet efs-swarm-reached">
                ${t('files.swarm.stoppedMayHave', { host: reached })}
              </p>`
            : nothing
        }
        ${
          print.status === 'reading'
            ? html`<p class="wa-cluster wa-gap-xs efs-quiet" role="status">
                <wa-spinner></wa-spinner>${t('files.link.fingerprinting')}
              </p>`
            : print.status === 'done'
              ? html`<dl class="efs-facts efs-link-fingerprint">
                  <dt>${t('files.link.fingerprint')}</dt>
                  <dd><code translate="no" dir="ltr" class="efs-hash">${print.sha256}</code></dd>
                  <dt>${t('review.size')}</dt>
                  <dd>${fileSizeExact(print.length, t)}</dd>
                </dl>`
              : html`<p class="efs-folder-name-error" role="alert">
                  ${
                    print.status === 'tooBig'
                      ? t('files.link.fingerprintTooBig', { limit: LINK_MAX_BYTES / 1024 ** 3 })
                      : t('files.link.fingerprintFailed')
                  }
                </p>`
        }
        <wa-input
          class="efs-link-locator"
          label=${t('files.link.locator')}
          hint=${t('files.link.locatorHint')}
          autocomplete="off"
          spellcheck="false"
          .value=${locator}
          autofocus
          @input=${(event: Event) =>
            this.#phase.set({
              phase: 'linking',
              name,
              locator: (event.target as HTMLInputElement).value.trim(),
              ...(reached ? { reached } : {}),
            })}
          @keydown=${(event: KeyboardEvent) => {
            if (event.key === 'Enter') review();
          }}
        ></wa-input>
        ${
          check === 'ok' || check === 'empty' || check === 'pending'
            ? nothing
            : html`<p class="efs-folder-name-error efs-link-rule" role="alert">
                ${t(
                  // A name in a web3:// address stands for a contract: the fix is its 0x address.
                  check === 'mutable' && isWeb3(locator)
                    ? 'files.link.mutableWeb3Rule'
                    : LOCATOR_RULE[check],
                )}
              </p>`
        }
        ${
          check === 'ok' && isHttps(locator)
            ? html`<p class="efs-quiet efs-link-https">${t('files.link.httpsNote')}</p>`
            : check === 'ok' && isWeb3(locator)
              ? html`<p class="efs-quiet efs-link-web3">${t('files.link.web3Note')}</p>`
              : nothing
        }
        ${
          check !== 'ok'
            ? nothing
            : readers.length > 0
              ? html`<p class="efs-quiet efs-link-readers">
                  ${t('files.link.readOnce', { hosts: readers.join(', ') })}
                </p>`
              : carrier
                ? html`<p class="efs-quiet efs-link-readers">${t(NO_GATEWAY_AHEAD[carrier])}</p>`
                : nothing
        }
        ${
          isUpload(ask)
            ? html`<div class="wa-stack wa-gap-2xs efs-swarm-offer">
          <p class="efs-quiet">${t('files.swarm.offerHint')}</p>
          <div>
            <wa-button
              size="s"
              appearance="outlined"
              class="efs-swarm-start"
              ?disabled=${print.status !== 'done' || this.#swarmTooBig(ask) || saveRefused(this.host)}
              @click=${() => this.#startSwarm(name)}
              >${t('files.swarm.offer')}${guardReason(saveRefused(this.host), t)}</wa-button
            >
          </div>
          ${guardNote(saveRefused(this.host), t, 'swarm-offer')}
          ${
            this.#swarmTooBig(ask)
              ? html`<p class="efs-quiet">
                  ${t('files.swarm.tooBig', { limit: Number(this.#swarmLimit() / 1024n / 1024n) })}
                </p>`
              : nothing
          }
        </div>`
            : nothing
        }
        ${
          ready
            ? nothing
            : html`<wa-callout variant="neutral" size="small">
                <span slot="icon">${appIcon('wallet')}</span>
                <p>${walletAsk(this.host, t).message}</p>
              </wa-callout>`
        }
      </div>
      <wa-button slot="footer" appearance="outlined" @click=${() => this.#close()}
        >${t('review.cancel')}</wa-button
      >
      ${
        ready
          ? html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-link-review"
              ?disabled=${!can}
              @click=${review}
              >${t('files.save.review')}</wa-button
            >`
          : html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-folder-connect"
              @click=${() => walletAsk(this.host, t).act()}
              >${walletAsk(this.host, t).label}</wa-button
            >`
      }`;
  }

  /** The network in effect (its gateway lists), when there is one. */
  #network(): EffectiveNetwork | undefined {
    const now = this.host.network.get();
    return 'network' in now ? now.network : undefined;
  }

  /** The most this app reads back to check (the SDK's gateway cap): the most it uploads. */
  #swarmLimit(): bigint {
    return this.efs?.gateways.maxBytes ?? 50n * 1024n * 1024n;
  }

  #swarmTooBig(ask: UploadAsk): boolean {
    return BigInt(ask.file.size) > this.#swarmLimit();
  }

  /** The endpoint an upload goes to: the person's own node as typed, or the trial service. */
  #swarmEndpoint(swarm: SwarmState): string {
    return swarm.target === 'trial' ? FOUNDATION_UPLOAD : swarm.endpoint;
  }

  /** A host as said in the copy. */
  #hostOf(url: string): string {
    try {
      return new URL(url).host;
    } catch {
      return url;
    }
  }

  /**
   * Says `words` once through the dialog's own live region (it stays mounted while the step's
   * views change, so a new view's words are never lost), and moves focus to `focus` once shown.
   */
  #announce(words: string, focus?: string): void {
    this.#said.set('');
    queueMicrotask(() => this.#said.set(words));
    if (focus) void this.#focusSoon(focus);
  }

  /** Focus `selector` once it's rendered (a fresh wa-button needs its own first update too). */
  async #focusSoon(selector: string): Promise<void> {
    await this.updateComplete;
    const target = this.querySelector<HTMLElement & { updateComplete?: Promise<unknown> }>(
      selector,
    );
    await target?.updateComplete;
    target?.focus();
  }

  /** Sets the Swarm step's state, when the dialog is still on it and on this run. */
  #swarmSet(gen: number, patch: Partial<SwarmState>): boolean {
    const now = this.#phase.get();
    if (gen !== this.#swarmGen || now.phase !== 'swarm') return false;
    this.#phase.set({ ...now, swarm: { ...now.swarm, ...patch } });
    return true;
  }

  /** "Upload it to Swarm instead": the person's own node from Settings, or none (never the trial). */
  #startSwarm(name: string): void {
    this.#swarmGen++;
    this.#swarmRun?.abort();
    const saved = this.#network()?.swarmUpload;
    this.#phase.set({
      phase: 'swarm',
      name,
      swarm: {
        target: 'own',
        endpoint: saved?.endpoint ?? '',
        batch: saved?.batch ?? '',
        step: 'editing',
      },
    });
    this.#announce(this.host.translator.t('files.swarm.heading'), '.efs-swarm-heading');
    // The writer (and so its journal, which says whether a save can go here) is made now, as a
    // review would: an upload whose record would be refused is never started (save-guard.ts).
    void this.host.saving.writer().catch((error: unknown) => console.error(error));
  }

  /** A field or the target changed: back to editing, nothing asked of any server. */
  #swarmEdit(patch: Partial<Pick<SwarmState, 'target' | 'endpoint' | 'batch' | 'touched'>>): void {
    const s = this.#phase.get();
    if (s.phase !== 'swarm' || s.swarm.step !== 'editing') return;
    const { target, endpoint, batch, touched } = { ...s.swarm, ...patch };
    // The last answer about the batch stands while the node, batch and target are unchanged.
    const same =
      target === s.swarm.target && endpoint === s.swarm.endpoint && batch === s.swarm.batch;
    const retention = same ? s.swarm.retention : undefined;
    this.#phase.set({
      ...s,
      swarm: {
        target,
        endpoint,
        batch,
        ...(touched ? { touched } : {}),
        ...(retention && retention !== 'asking' ? { retention } : {}),
        ...(same && s.swarm.problem ? { problem: s.swarm.problem } : {}),
        ...(s.swarm.note ? { note: s.swarm.note } : {}),
        step: 'editing',
      },
    });
  }

  /** What's wrong with the own-node fields, if anything (shown once touched). */
  #swarmFieldError(swarm: SwarmState): { endpoint?: MessageId; batch?: MessageId } {
    if (swarm.target === 'trial') return {};
    const endpoint =
      swarm.endpoint === ''
        ? 'files.swarm.endpointNeeded'
        : !swarmNodeOf(swarm.endpoint)
          ? 'files.swarm.endpointRule'
          : isTrialUpload(swarm.endpoint)
            ? 'files.swarm.endpointTrial'
            : undefined;
    const batch = checkBatch(swarm.batch) === 'bad' ? 'files.swarm.batchRule' : undefined;
    return { ...(endpoint ? { endpoint } : {}), ...(batch ? { batch } : {}) };
  }

  /**
   * "Check how long it's kept": asked of the person's own Bee node on this computer only, with
   * their batch (swarmStamp), and only when they press it. Any other server could claim any
   * lifetime, so its retention stays unknown.
   */
  async #askStamp(): Promise<void> {
    const s = this.#phase.get();
    if (s.phase !== 'swarm' || s.swarm.step !== 'editing' || s.swarm.target !== 'own') return;
    const { endpoint, batch } = s.swarm;
    if (!isLocalEndpoint(endpoint) || checkBatch(batch) !== 'ok') return;
    const gen = this.#swarmGen;
    const signal = this.#controller?.signal;
    this.#phase.set({ ...s, swarm: { ...s.swarm, retention: 'asking' } });
    let retention: Retention = { kind: 'unknown' };
    try {
      const { swarmStamp } = await import('@efs/sdk/swarm');
      retention = retentionOf(
        await swarmStamp({ endpoint, batchId: batchId(batch), ...(signal ? { signal } : {}) }),
      );
    } catch (error) {
      console.error(error);
    }
    const now = this.#phase.get();
    if (gen !== this.#swarmGen || now.phase !== 'swarm') return;
    if (now.swarm.endpoint !== endpoint || now.swarm.batch !== batch) return;
    this.#phase.set({ ...now, swarm: { ...now.swarm, retention } });
    this.#announce(this.#keptWords(now.swarm, retention));
  }

  /** How long it's kept, in words. */
  #keptWords(swarm: SwarmState, retention = swarm.retention): string {
    const t = this.host.translator.t.bind(this.host.translator);
    if (swarm.target === 'trial') return t('files.swarm.keptTrial');
    if (retention === 'asking') return t('files.swarm.keptAsking');
    if (retention?.kind === 'estimate')
      return retention.days < 1
        ? t('files.swarm.keptUnderDay')
        : t('files.swarm.keptEstimate', { days: retention.days });
    if (retention?.kind === 'unusable') return t('files.swarm.keptUnusable');
    return t(isLocalEndpoint(swarm.endpoint) ? 'files.swarm.keptAsk' : 'files.swarm.keptUnknown');
  }

  /**
   * Upload: the person's own node is saved to Settings → Swarm uploads first (every request goes
   * to an endpoint Settings shows), then the bytes go, then they're read back. Never "stored"
   * before that read; never with a batch to the trial service.
   */
  async #swarmUpload(ask: UploadAsk): Promise<void> {
    const t = this.host.translator.t.bind(this.host.translator);
    const s = this.#phase.get();
    const fp = this.#fingerprint.get();
    const print = fp?.of === ask ? fp.value : undefined;
    if (s.phase !== 'swarm' || s.swarm.step !== 'editing' || print?.status !== 'done') return;
    // No silent upload: an upload whose ledger record would be refused here never starts. The
    // writer's journal says so (made at "Upload it to Swarm instead", or here).
    await this.host.saving.writer().catch(() => undefined);
    if (saveRefused(this.host) || this.#phase.get() !== s) return;
    const errors = this.#swarmFieldError(s.swarm);
    if (errors.endpoint || errors.batch) {
      this.#phase.set({ ...s, swarm: { ...s.swarm, touched: true } });
      this.#announce(
        t(errors.endpoint ?? errors.batch ?? 'files.swarm.endpointRule'),
        errors.endpoint ? 'wa-input.efs-swarm-endpoint' : 'wa-input.efs-swarm-batch',
      );
      return;
    }
    // The person's own Bee said this batch can't stamp now: said again, and nothing goes out.
    if (typeof s.swarm.retention === 'object' && s.swarm.retention.kind === 'unusable') {
      this.#announce(t('files.swarm.keptUnusable'), '.efs-swarm-kept');
      return;
    }
    const gen = ++this.#swarmGen;
    this.#swarmRun?.abort();
    const run = new AbortController();
    this.#swarmRun = run;
    this.#controller?.signal.addEventListener('abort', () => run.abort(), { once: true });
    const own = s.swarm.target === 'own';
    const endpoint = own ? swarmNodeOf(s.swarm.endpoint) : FOUNDATION_UPLOAD;
    if (!endpoint) return;
    const batch = own && checkBatch(s.swarm.batch) === 'ok' ? batchId(s.swarm.batch) : undefined;
    const host = this.#hostOf(endpoint);
    // A new try says only its own outcome: the last one's problem and note go.
    const { problem: _problem, note: _note, ...fields } = s.swarm;
    this.#phase.set({ ...s, swarm: { ...fields, step: 'uploading', touched: true } });
    // Saved to Settings before the first request to it (PM, 2026-12-01).
    let note: MessageId | undefined;
    if (own) {
      const saved = this.#network()?.swarmUpload;
      if (saved?.endpoint !== endpoint || (saved.batch ?? undefined) !== batch) {
        const result = await this.host.saveSwarmUpload({ endpoint, ...(batch ? { batch } : {}) });
        if (result !== 'SAVED') {
          this.#swarmSet(gen, { step: 'editing', problem: { kind: 'client-error' } });
          this.#announce(t('files.swarm.failed'), '.efs-swarm-problem');
          return;
        }
        note = 'files.swarm.savedToSettings';
      }
    }
    if (!this.#swarmSet(gen, note ? { note } : {})) return;
    this.#announce(t('files.swarm.uploading', { host }));
    try {
      const { uploadToSwarm } = await import('@efs/sdk/swarm');
      const bytes = ask.bytes ?? new Uint8Array(await ask.file.arrayBuffer());
      if (run.signal.aborted) return;
      const result = await uploadToSwarm({
        endpoint,
        bytes,
        name: s.name,
        ...(ask.mediaType ? { contentType: ask.mediaType } : {}),
        ...(batch ? { postageBatchId: batch } : {}),
        signal: run.signal,
      });
      if (run.signal.aborted || gen !== this.#swarmGen) return;
      switch (result.status) {
        case 'UPLOADED':
          // The SDK hashed the bytes it sent; they're the ones fingerprinted here, or it's a bug.
          if (result.sha256 !== print.sha256 || result.length !== print.length) {
            this.#swarmSet(gen, { step: 'editing', problem: { kind: 'client-error' } });
            this.#announce(t('files.swarm.failed'), '.efs-swarm-problem');
            return;
          }
          this.#swarmSet(gen, {
            uploaded: {
              locator: result.locator,
              length: result.length,
              sha256: result.sha256,
              endpoint,
            },
          });
          await this.#swarmCheck(gen);
          return;
        case 'REFUSED':
          this.#swarmSet(gen, {
            step: 'editing',
            problem: { kind: 'refused', httpStatus: result.httpStatus },
          });
          break;
        case 'UNAVAILABLE':
          this.#swarmSet(gen, { step: 'editing', problem: { kind: 'unavailable' } });
          break;
        case 'BAD_ANSWER':
          this.#swarmSet(gen, { step: 'editing', problem: { kind: 'bad-answer' } });
          break;
        default: {
          const unknown: never = result;
          void unknown;
          this.#swarmSet(gen, { step: 'editing', problem: { kind: 'client-error' } });
        }
      }
      const now = this.#phase.get();
      if (now.phase === 'swarm')
        this.#announce(this.#problemWords(now.swarm), '.efs-swarm-problem');
    } catch (error) {
      if (run.signal.aborted || gen !== this.#swarmGen) return;
      console.error(error);
      this.#swarmSet(gen, { step: 'editing', problem: { kind: 'client-error' } });
      this.#announce(t('files.swarm.failed'), '.efs-swarm-problem');
    }
  }

  /** A failed upload's words (the step's problem). */
  #problemWords(swarm: SwarmState): string {
    const t = this.host.translator.t.bind(this.host.translator);
    const host = this.#hostOf(this.#swarmEndpoint(swarm));
    const problem = swarm.problem;
    if (!problem) return '';
    switch (problem.kind) {
      case 'refused':
        return problem.httpStatus === 401 || problem.httpStatus === 403
          ? t('files.swarm.refusedNotAllowed', { host, status: problem.httpStatus })
          : problem.httpStatus === 413
            ? t('files.swarm.refusedTooBig', { host, status: problem.httpStatus })
            : t('files.swarm.refused', { host, status: problem.httpStatus });
      case 'unavailable':
        return t(
          isLocalEndpoint(this.#swarmEndpoint(swarm))
            ? 'files.swarm.unavailableLocal'
            : 'files.swarm.unavailable',
          { host },
        );
      case 'bad-answer':
        return t('files.swarm.badAnswer', { host });
      case 'gateway-failed':
        return t('files.gateway.failed');
      case 'client-error':
        return t('files.swarm.failed');
    }
  }

  /** Read it back through the person's Swarm gateways; verified only when it matches. */
  async #swarmCheck(gen: number): Promise<void> {
    const t = this.host.translator.t.bind(this.host.translator);
    const s = this.#phase.get();
    if (gen !== this.#swarmGen || s.phase !== 'swarm' || !s.swarm.uploaded) return;
    const run = this.#swarmRun ?? new AbortController();
    this.#swarmRun = run;
    this.#swarmSet(gen, { step: 'checking' });
    // The reader session may be opening again (a gateway just added): wait for it, never return
    // with the step stuck on "checking".
    const efs = this.efs ?? ((await this.#newReader(gen, run.signal)) ? this.efs : undefined);
    if (run.signal.aborted || gen !== this.#swarmGen) return;
    const { locator, length, sha256 } = s.swarm.uploaded;
    const network = this.#network();
    const listed = network ? gatewaysOf(network, 'swarm').filter((e) => e.enabled) : [];
    // The gateways at the time of this read: what the result's offers are about (kept with it,
    // so a gateway added meanwhile never swaps the words or the buttons under the person).
    const readers = listed.flatMap((e) => originOf(e.url) ?? []);
    const noGateway = readers.length === 0;
    const hosts = listed.map((e) => this.#hostOf(e.url));
    if (hosts.length > 0) this.#announce(t('files.swarm.checking', { hosts: hosts.join(', ') }));
    let check: RetrievalCheck | undefined;
    try {
      if (efs) {
        const { checkRetrieval } = await import('@efs/sdk/files');
        check = await checkRetrieval(efs, { locator, length, sha256 }, { signal: run.signal });
      }
    } catch (error) {
      if (run.signal.aborted || gen !== this.#swarmGen) return;
      console.error(error);
    }
    if (run.signal.aborted || gen !== this.#swarmGen) return;
    if (check?.status === 'VERIFIED') {
      const via = verifiedVia(check);
      const set: Partial<SwarmState> = {
        step: 'verified',
        check,
        noGateway,
        readers,
        rechecking: false,
      };
      if (!this.#swarmSet(gen, via ? { ...set, via } : set)) return;
      this.#announce(t('files.swarm.verified'), '.efs-swarm-message');
      return;
    }
    const now = this.#phase.get();
    if (now.phase !== 'swarm' || gen !== this.#swarmGen) return;
    // A failed read drops any earlier result's server and problem: only this one is said.
    const { via: _via, problem: _problem, check: _check, ...rest } = now.swarm;
    this.#phase.set({
      ...now,
      swarm: {
        ...rest,
        step: 'unverified',
        noGateway,
        readers,
        rechecking: false,
        ...(check ? { check } : { problem: { kind: 'client-error' } }),
      },
    });
    const after = this.#phase.get();
    if (after.phase === 'swarm')
      this.#announce(this.#unverifiedWords(after.swarm), '.efs-swarm-message');
  }

  /** Why the read-back after an upload didn't verify, in words. */
  #unverifiedWords(swarm: SwarmState): string {
    const t = this.host.translator.t.bind(this.host.translator);
    const host = this.#hostOf(swarm.uploaded?.endpoint ?? this.#swarmEndpoint(swarm));
    const check = swarm.check;
    if (swarm.noGateway) return t('files.swarm.noGateway', { host });
    if (!check || check.status === 'VERIFIED') return t('files.swarm.failed');
    if (check.status === 'MISMATCH') return t('files.swarm.mismatch', { host });
    if (check.status === 'UNAVAILABLE') return t('files.swarm.notYetRead');
    return t(UNVERIFIED[check.status]);
  }

  /** Back to the Swarm step's fields from a result (the same file, upload again or elsewhere). */
  #swarmBack(): void {
    const s = this.#phase.get();
    if (s.phase !== 'swarm') return;
    this.#swarmGen++;
    this.#swarmRun?.abort();
    const { target, endpoint, batch } = s.swarm;
    this.#phase.set({ ...s, swarm: { target, endpoint, batch, step: 'editing' } });
    void this.#focusSoon('.efs-swarm-heading');
  }

  /** Back to the address step; an upload stopped mid-way may already have reached its host. */
  #swarmToLinking(): void {
    const s = this.#phase.get();
    if (s.phase !== 'swarm') return;
    const reached =
      s.swarm.step === 'uploading' ? this.#hostOf(this.#swarmEndpoint(s.swarm)) : undefined;
    this.#swarmGen++;
    this.#swarmRun?.abort();
    this.#startLinking(s.name, '', reached);
    void this.#focusSoon('wa-button.efs-swarm-start');
  }

  /** Verified: the EFS record is planned with the SDK's address, read back once more (D1). */
  #swarmReview(ask: UploadAsk): void {
    const s = this.#phase.get();
    if (s.phase !== 'swarm' || s.swarm.step !== 'verified' || !s.swarm.uploaded) return;
    const { locator, length, sha256, endpoint } = s.swarm.uploaded;
    this.#swarmVerified = { via: s.swarm.via, endpoint };
    void this.#plan(
      uploadRequest(ask, s.name, { kind: 'external', length, sha256, locator, verify: true }),
    );
  }

  /**
   * Waits for the reader session to have the person's new gateway list (a new SDK instance),
   * for this opening only. False when it didn't come in time or the dialog moved on.
   */
  async #newReader(gen: number, signal: AbortSignal | undefined): Promise<boolean> {
    const before = this.efs;
    for (let i = 0; i < 100; i++) {
      if (signal?.aborted || gen !== this.#swarmGen) return false;
      if (this.efs && this.efs !== before) return true;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return false;
  }

  /**
   * "Add {host} to your Swarm gateways" (said: it will see the person's IP and which Swarm files
   * they read), or public gateways for Swarm: saved to Settings, then read back again.
   */
  async #swarmAddGateway(kind: 'endpoint' | 'public'): Promise<void> {
    const t = this.host.translator.t.bind(this.host.translator);
    const s = this.#phase.get();
    if (s.phase !== 'swarm' || !s.swarm.uploaded) return;
    const gen = this.#swarmGen;
    const signal = this.#controller?.signal;
    const endpoint = s.swarm.uploaded.endpoint;
    this.#swarmSet(gen, { rechecking: true });
    this.#announce(t('files.swarm.adding'));
    const result =
      kind === 'endpoint'
        ? await this.host.addGateway('swarm', originOf(endpoint) ?? endpoint)
        : await this.host.usePublicGateways('swarm');
    if (result !== 'SAVED') {
      this.#swarmSet(gen, { rechecking: false, problem: { kind: 'gateway-failed' } });
      this.#announce(t('files.gateway.failed'));
      return;
    }
    if (!(await this.#newReader(gen, signal))) {
      this.#swarmSet(gen, { rechecking: false, note: 'files.swarm.notReadyYet' });
      this.#announce(t('files.swarm.notReadyYet'));
      return;
    }
    await this.#swarmCheck(gen);
  }

  /** Check again after an upload: the same read, the result said where focus already is. */
  async #swarmCheckAgain(): Promise<void> {
    const s = this.#phase.get();
    if (s.phase !== 'swarm' || !s.swarm.uploaded) return;
    this.#swarmSet(this.#swarmGen, { rechecking: true });
    await this.#swarmCheck(this.#swarmGen);
  }

  /** A pasted address's check, again, after the person set a gateway (public, or their own). */
  async #unverifiedUsePublic(carrier: Carrier): Promise<void> {
    const t = this.host.translator.t.bind(this.host.translator);
    const s = this.#phase.get();
    if (s.phase !== 'unverified') return;
    const gen = this.#swarmGen;
    const signal = this.#controller?.signal;
    this.#rechecking.set(true);
    this.#announce(t('files.swarm.adding'));
    if ((await this.host.usePublicGateways(carrier)) !== 'SAVED') {
      this.#rechecking.set(false);
      this.#announce(t('files.gateway.failed'));
      return;
    }
    const ready = await this.#newReader(gen, signal);
    this.#rechecking.set(false);
    const now = this.#phase.get();
    if (!ready || now.phase !== 'unverified') {
      if (!ready) this.#announce(t('files.swarm.notReadyYet'));
      return;
    }
    void this.#plan(now.request);
  }

  /** The Swarm step: where it goes and what it means; then the upload and its read-back. */
  #swarmStep(ask: UploadAsk, name: string, swarm: SwarmState) {
    const t = this.host.translator.t.bind(this.host.translator);
    const fp = this.#fingerprint.get();
    const print = fp?.of === ask ? fp.value : undefined;
    const { step } = swarm;
    const ready = this.host.saving.availability.get().status === 'READY';
    const endpoint = this.#swarmEndpoint(swarm);
    const host = this.#hostOf(swarm.uploaded?.endpoint ?? endpoint);
    const network = this.#network();
    const hosts = network ? gatewaysOf(network, 'swarm').map((e) => this.#hostOf(e.url)) : [];
    const closeUnlinked = html`<wa-button
      slot="footer"
      appearance="outlined"
      class="efs-swarm-close"
      @click=${() => this.#close()}
      >${t('files.swarm.closeUnlinked')}</wa-button
    >`;
    const region = (content: unknown, cls: string) =>
      html`<div
        class="wa-stack wa-gap-s efs-swarm efs-review-body ${cls}"
        role="region"
        aria-label=${t('files.swarm.heading')}
        tabindex="0"
      >
        ${content}
      </div>`;
    if (step === 'verified' && swarm.uploaded) {
      const same = sameServer(swarm.via, swarm.uploaded.endpoint);
      return html`${region(
        html`<h3 class="efs-swarm-heading" tabindex="-1">${t('files.swarm.heading')}</h3>
          <wa-callout variant="success" size="small">
            <span slot="icon">${appIcon('circle-check')}</span>
            <p class="efs-swarm-message" tabindex="-1">${t('files.swarm.verified')}</p>
          </wa-callout>
          <p class="efs-quiet">
            ${
              same
                ? t('files.swarm.sameServer')
                : swarm.via
                  ? t('files.swarm.readBackVia', { host: this.#hostOf(swarm.via) })
                  : t('files.swarm.readBack')
            }
          </p>
          <p>${t('files.swarm.keepBoth')}</p>
          <div class="wa-stack wa-gap-2xs efs-swarm-keep">
            <label class="efs-copy">
              <span>${t('files.swarm.address')}</span>
              <textarea readonly rows="2" class="efs-copy-value" translate="no" dir="ltr" spellcheck="false">${swarm.uploaded.locator}</textarea>
            </label>
            <label class="efs-copy">
              <span>${t('files.link.fingerprint')}</span>
              <textarea readonly rows="2" class="efs-copy-value" translate="no" dir="ltr" spellcheck="false">${swarm.uploaded.sha256}</textarea>
            </label>
          </div>
          <p class="efs-quiet">${t('files.swarm.staysUp', { host })}</p>`,
        'efs-swarm-verified',
      )}
        ${closeUnlinked}
        ${
          ready
            ? html`<wa-button
                slot="footer"
                variant="brand"
                class="efs-swarm-review"
                @click=${() => this.#swarmReview(ask)}
                >${t('files.save.review')}</wa-button
              >`
            : html`<wa-button
                slot="footer"
                variant="brand"
                class="efs-folder-connect"
                @click=${() => walletAsk(this.host, t).act()}
                >${walletAsk(this.host, t).label}</wa-button
              >`
        }`;
    }
    if (step === 'unverified' || (step === 'checking' && swarm.rechecking)) {
      const check = swarm.check;
      const mismatch = check?.status === 'MISMATCH';
      const busy = step === 'checking' || swarm.rechecking === true;
      // Offered from the gateways this read went through (kept with it), never the live list: a
      // gateway added meanwhile doesn't make the focused button vanish before the read is back.
      const endpointOrigin = swarm.uploaded ? originOf(swarm.uploaded.endpoint) : undefined;
      const isGateway =
        endpointOrigin !== undefined && (swarm.readers ?? []).includes(endpointOrigin);
      const offerEndpoint =
        endpointOrigin !== undefined &&
        !mismatch &&
        !isGateway &&
        (swarm.noGateway === true || check?.status === 'UNAVAILABLE');
      return html`${region(
        html`<h3 class="efs-swarm-heading" tabindex="-1">${t('files.swarm.heading')}</h3>
          <wa-callout variant="warning" size="small">
            <span slot="icon">${appIcon('triangle-exclamation')}</span>
            <p class="efs-swarm-message" tabindex="-1">${this.#unverifiedWords(swarm)}</p>
          </wa-callout>
          ${
            offerEndpoint
              ? html`<div class="wa-stack wa-gap-2xs">
                  <div>
                    <wa-button
                      size="s"
                      class="efs-swarm-read-endpoint"
                      ?loading=${busy}
                      @click=${() => void this.#swarmAddGateway('endpoint')}
                      >${t('files.swarm.addEndpoint', { host })}</wa-button
                    >
                  </div>
                  <p class="efs-quiet">${t('files.swarm.addEndpointNote', { host })}</p>
                </div>`
              : nothing
          }
          ${
            swarm.noGateway && !mismatch
              ? html`<div class="wa-stack wa-gap-2xs">
                  <div>
                    <wa-button
                      size="s"
                      appearance="outlined"
                      class="efs-gateway-public"
                      ?loading=${busy}
                      @click=${() => void this.#swarmAddGateway('public')}
                      >${t('files.gateway.usePublic')}</wa-button
                    >
                  </div>
                  <p class="efs-quiet">
                    ${t('files.gateway.publicNote', { hosts: publicGatewayNames('swarm').join(', ') })}
                  </p>
                </div>`
              : nothing
          }
          ${swarm.note ? html`<p class="efs-quiet">${t(swarm.note)}</p>` : nothing}
          ${
            swarm.problem
              ? html`<p class="efs-field-error efs-swarm-problem" tabindex="-1">
                  ${this.#problemWords(swarm)}
                </p>`
              : nothing
          }
          <p class="efs-quiet">${t('files.swarm.staysUp', { host })}</p>`,
        'efs-swarm-unverified',
      )}
        ${closeUnlinked}
        <wa-button
          slot="footer"
          variant=${mismatch ? 'brand' : 'neutral'}
          appearance=${mismatch ? 'accent' : 'outlined'}
          class="efs-swarm-back"
          @click=${() => this.#swarmBack()}
          >${t('files.swarm.uploadAgain')}</wa-button
        >
        ${
          mismatch
            ? nothing
            : html`<wa-button
                slot="footer"
                variant="brand"
                class="efs-swarm-check-again"
                ?loading=${busy}
                @click=${() => void this.#swarmCheckAgain()}
                >${t('files.verify.checkAgain')}</wa-button
              >`
        }`;
    }
    // Editing (and uploading, and the first read-back): where it goes, and what it means.
    const busy = step === 'uploading' || step === 'checking';
    const trial = swarm.target === 'trial';
    const errors = swarm.touched ? this.#swarmFieldError(swarm) : {};
    const local = !trial && isLocalEndpoint(swarm.endpoint);
    const canAskStamp = local && checkBatch(swarm.batch) === 'ok' && !busy;
    return html`${region(
      html`<h3 class="efs-swarm-heading" tabindex="-1">${t('files.swarm.heading')}</h3>
        <p>${tRich(t, 'files.swarm.intro', { name: labelParts(name) })}</p>
        <wa-callout variant="warning" size="small" class="efs-swarm-public">
          <span slot="icon">${appIcon('triangle-exclamation')}</span>
          <p>${t('files.swarm.public')}</p>
        </wa-callout>
        <wa-radio-group
          class="efs-swarm-target"
          label=${t('files.swarm.where')}
          .value=${live(swarm.target)}
          ?disabled=${busy}
          @change=${(event: Event) =>
            this.#swarmEdit({
              target: (event.target as HTMLInputElement).value === 'trial' ? 'trial' : 'own',
            })}
        >
          <wa-radio value="own" class="efs-swarm-own">${t('files.swarm.targetOwn')}</wa-radio>
          <wa-radio value="trial" class="efs-swarm-trial">${t('files.swarm.targetTrial')}</wa-radio>
        </wa-radio-group>
        ${
          trial
            ? html`<p class="efs-quiet efs-swarm-trial-note">
                ${t('files.swarm.trialNote', { host: this.#hostOf(FOUNDATION_UPLOAD) })}
              </p>`
            : html`<wa-input
                class="efs-swarm-endpoint"
                label=${t('files.swarm.endpoint')}
                hint=${errors.endpoint ? t(errors.endpoint) : t('files.swarm.endpointHint')}
                autocomplete="off"
                spellcheck="false"
                inputmode="url"
                required
                ?disabled=${busy}
                .value=${live(swarm.endpoint)}
                @input=${(event: Event) =>
                  this.#swarmEdit({ endpoint: (event.target as HTMLInputElement).value.trim() })}
                @change=${() => this.#swarmEdit({ touched: true })}
              ></wa-input>
              <wa-input
                class="efs-swarm-batch"
                label=${t('files.swarm.batch')}
                hint=${errors.batch ? t(errors.batch) : t('files.swarm.batchHint')}
                autocomplete="off"
                spellcheck="false"
                ?disabled=${busy}
                .value=${live(swarm.batch)}
                @input=${(event: Event) =>
                  this.#swarmEdit({ batch: (event.target as HTMLInputElement).value.trim() })}
                @change=${() => this.#swarmEdit({ touched: true })}
              ></wa-input>`
        }
        <dl class="efs-facts">
          <dt>${t('files.link.fingerprint')}</dt>
          <dd>
            ${
              print?.status === 'done'
                ? html`<code translate="no" dir="ltr" class="efs-hash">${print.sha256}</code>`
                : t('files.link.fingerprinting')
            }
          </dd>
          <dt>${t('files.swarm.kept')}</dt>
          <dd class="efs-swarm-kept">${this.#keptWords(swarm)}</dd>
        </dl>
        ${guardNote(saveRefused(this.host), t, 'swarm-upload')}
        ${
          canAskStamp
            ? html`<div>
                <wa-button
                  size="s"
                  appearance="outlined"
                  class="efs-swarm-ask-kept"
                  ?loading=${swarm.retention === 'asking'}
                  @click=${() => void this.#askStamp()}
                  >${t('files.swarm.askKept')}</wa-button
                >
              </div>`
            : nothing
        }
        <p class="efs-quiet efs-swarm-readers">
          ${
            hosts.length > 0
              ? t('files.swarm.readOnce', { hosts: hosts.join(', ') })
              : t('files.swarm.readOnceNone')
          }
        </p>
        ${
          busy
            ? html`<p class="wa-cluster wa-gap-xs">
                <wa-spinner aria-hidden="true"></wa-spinner>${
                  step === 'uploading'
                    ? t('files.swarm.uploading', { host })
                    : t('files.swarm.checking', { hosts: hosts.join(', ') || host })
                }
              </p>`
            : nothing
        }
        ${swarm.note ? html`<p class="efs-quiet efs-swarm-note">${t(swarm.note)}</p>` : nothing}
        ${
          swarm.problem
            ? html`<p class="efs-field-error efs-swarm-problem" tabindex="-1">
                ${this.#problemWords(swarm)}
              </p>`
            : nothing
        }
        ${
          ready
            ? nothing
            : html`<wa-callout variant="neutral" size="small">
                <span slot="icon">${appIcon('wallet')}</span>
                <p>${t('files.swarm.connectFirst')}</p>
              </wa-callout>`
        }`,
      'efs-swarm-editing',
    )}
      <wa-button
        slot="footer"
        appearance="outlined"
        class="efs-swarm-to-link"
        @click=${() => this.#swarmToLinking()}
        >${t('files.swarm.back')}</wa-button
      >
      ${
        ready
          ? html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-swarm-upload"
              ?disabled=${print?.status !== 'done' || saveRefused(this.host)}
              ?loading=${busy}
              @click=${() => void this.#swarmUpload(ask)}
              >${t('files.swarm.upload')}${guardReason(saveRefused(this.host), t)}</wa-button
            >`
          : html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-folder-connect"
              @click=${() => walletAsk(this.host, t).act()}
              >${walletAsk(this.host, t).label}</wa-button
            >`
      }`;
  }

  /** A pasted address didn't read back as its bytes: why, then what can be done. */
  #unverified(s: Extract<Phase, { phase: 'unverified' }>) {
    const t = this.host.translator.t.bind(this.host.translator);
    const { check, request, uploaded } = s;
    const locator = request.content instanceof Uint8Array ? '' : request.content.locator;
    const carrier = carrierOfLocator(locator);
    const network = this.#network();
    const noGateway =
      check.status === 'POLICY_BLOCKED' &&
      carrier !== undefined &&
      network !== undefined &&
      !hasGateway(gatewaysOf(network, carrier));
    // Past the check only where it couldn't run (no gateway) or a gateway didn't answer yet; never
    // past one that proved something wrong, nor for a file just uploaded here (PM, 2026-12-01).
    // Never for web3://: everyone reads it from the same contract on this chain, so what this app
    // can't read, readers can't either (PM, 2026-12-04).
    const bypass = !uploaded && (noGateway || (check.status === 'UNAVAILABLE' && !isWeb3(locator)));
    // Checking again can't change these: other bytes, an address this app can't read (another
    // network's web3://, PM D13), or one that can be repointed. Only another address helps.
    const final =
      check.status === 'MISMATCH' ||
      check.status === 'UNSUPPORTED_LOCATOR' ||
      check.status === 'MUTABLE';
    const busy = this.#rechecking.get();
    const unchecked = () => {
      if (request.content instanceof Uint8Array) return;
      this.#swarmVerified = undefined;
      void this.#plan({ ...request, content: { ...request.content, verify: false } });
    };
    const words =
      noGateway && carrier
        ? t(NO_GATEWAY_TO_CHECK[carrier])
        : check.status === 'VERIFIED'
          ? t('files.swarm.failed')
          : isWeb3(locator) &&
              (check.status === 'UNSUPPORTED_LOCATOR' || check.status === 'UNAVAILABLE')
            ? t(UNVERIFIED_WEB3[check.status])
            : t(UNVERIFIED[check.status]);
    return html`<div
        class="wa-stack wa-gap-s efs-link-unverified efs-review-body"
        role="region"
        aria-label=${t('files.verify.heading')}
        tabindex="0"
      >
        <wa-callout variant="warning" size="small">
          <span slot="icon">${appIcon('triangle-exclamation')}</span>
          <p class="efs-link-unverified-message" tabindex="-1">${words}</p>
        </wa-callout>
        <p><code translate="no" dir="ltr" class="efs-hash">${check.locator}</code></p>
        ${
          noGateway && carrier
            ? html`<div class="wa-cluster wa-gap-xs">
                <wa-button
                  size="s"
                  class="efs-gateway-public"
                  ?loading=${busy}
                  @click=${() => void this.#unverifiedUsePublic(carrier)}
                  >${t('files.gateway.usePublic')}</wa-button
                >
                <wa-button
                  size="s"
                  appearance="outlined"
                  class="efs-gateway-own"
                  @click=${() => openSettings(this, 'network')}
                  ><span slot="start">${appIcon('gear')}</span>${t('files.gateway.addOwn')}</wa-button
                >
              </div>
              <p class="efs-quiet">
                ${t('files.gateway.publicNote', { hosts: publicGatewayNames(carrier).join(', ') })}
              </p>`
            : nothing
        }
        ${
          bypass
            ? html`<p class="efs-quiet">${t('files.verify.bypassHint')}</p>
                <div>
                  <wa-button
                    size="s"
                    appearance="plain"
                    class="efs-link-unchecked"
                    @click=${unchecked}
                    >${t('files.verify.linkUnchecked')}</wa-button
                  >
                </div>`
            : nothing
        }
      </div>
      <wa-button
        slot="footer"
        variant=${final ? 'brand' : 'neutral'}
        appearance=${final ? 'accent' : 'outlined'}
        class="efs-link-change"
        @click=${() => {
          if (uploaded || request.content instanceof Uint8Array) {
            this.#close();
            return;
          }
          this.#startLinking(request.name, request.content.locator);
        }}
        >${t(uploaded ? 'files.swarm.closeUnlinked' : 'files.link.fix')}</wa-button
      >
      ${
        final
          ? nothing
          : html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-link-check-again"
              ?loading=${busy}
              @click=${() => void this.#plan(request)}
              >${t('files.verify.checkAgain')}</wa-button
            >`
      }`;
  }

  /** The name typed so far (the naming phase's value), else `fallback`. */
  #nameNow(fallback: string): string {
    const s = this.#phase.get();
    return s.phase === 'naming' ? s.value : fallback;
  }

  /**
   * A new version's first step (F1): what becomes what, then on chain (Review) or stored elsewhere
   * and linked, as an upload's naming step, without a name to type.
   */
  #versionStart(ask: Extract<FolderAsk, { kind: 'version' }>) {
    const t = this.host.translator.t.bind(this.host.translator);
    const ready = this.host.saving.availability.get().status === 'READY';
    const linkOnly = !ask.bytes;
    const review = () => {
      if (this.host.saving.availability.get().status !== 'READY') return;
      void this.#plan(this.#request(ask, ask.listed));
    };
    return html`<div class="wa-stack wa-gap-s">
        <p class="efs-version-intro">
          ${tRich(t, 'files.version.intro', {
            picked: labelParts(ask.name),
            name: labelParts(ask.listed),
          })}
        </p>
        ${
          linkOnly
            ? html`<wa-callout variant="neutral" size="small" class="efs-link-only">
                <span slot="icon">${appIcon('circle-info')}</span>
                <p>${t('files.link.tooBigHere')}</p>
              </wa-callout>`
            : nothing
        }
        ${
          ready
            ? nothing
            : html`<wa-callout variant="neutral" size="small">
                <span slot="icon">${appIcon('wallet')}</span>
                <p>${walletAsk(this.host, t).message}</p>
              </wa-callout>`
        }
      </div>
      <wa-button slot="footer" appearance="outlined" @click=${() => this.#close()}
        >${t('review.cancel')}</wa-button
      >
      <wa-button
        slot="footer"
        appearance=${linkOnly ? 'accent' : 'outlined'}
        variant=${linkOnly ? 'brand' : 'neutral'}
        class="efs-link-offer"
        @click=${() => this.#startLinking(ask.name)}
        >${t('files.link.offer')}</wa-button
      >
      ${
        linkOnly
          ? nothing
          : ready
            ? html`<wa-button
                slot="footer"
                variant="brand"
                class="efs-folder-review"
                autofocus
                @click=${review}
                >${t('files.save.review')}</wa-button
              >`
            : html`<wa-button
                slot="footer"
                variant="brand"
                class="efs-folder-connect"
                @click=${() => walletAsk(this.host, t).act()}
                >${walletAsk(this.host, t).label}</wa-button
              >`
      }`;
  }

  /** "A system item called themes is already here", with Reveal (out-of-the-way.ts). */
  #alreadyHere(ask: FolderAsk, name: string | undefined) {
    if (!name || !this.outOfTheWayAt) return nothing;
    const folder =
      ask.kind === 'createFolder' ||
      ask.kind === 'createFile' ||
      ask.kind === 'videoLink' ||
      ask.kind === 'upload'
        ? ask.folder
        : ask.kind === 'rename' && name !== ask.from.name
          ? ask.from.folder
          : undefined;
    if (!folder) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    const reasons = this.outOfTheWayAt(folder, name);
    // Reveal only while one of its switches is off: once shown, the note just says what it is.
    const show = showOf(this.host.folderView.get());
    const hidden = reasons.some((r) => !show[r]);
    const reveal = this.revealOutOfTheWay;
    return alreadyHereNote(
      t,
      name,
      reasons,
      hidden && reveal
        ? (open) => {
            reveal(open);
            // Reveal goes once the item is shown: focus back to the name, never to the page.
            void this.updateComplete.then(() =>
              this.querySelector<HTMLElement>('.efs-folder-name')?.focus(),
            );
          }
        : undefined,
    );
  }

  #naming(ask: FolderAsk, value: string) {
    if (ask.kind === 'label') return this.#labelling(ask, value);
    if (ask.kind === 'version') return this.#versionStart(ask);
    if (ask.kind === 'videoLink') return this.#videoLinking(ask, value);
    const t = this.host.translator.t.bind(this.host.translator);
    const checkName = this.#checkName.get();
    const check: NameCheck | undefined = checkName ? checkName(value) : undefined;
    const ready = this.host.saving.availability.get().status === 'READY';
    const unchanged = ask.kind === 'rename' && value === ask.from.name;
    const error =
      value === '' || !check
        ? undefined
        : check.status === 'VALID'
          ? undefined
          : t(
              check.status === 'INVALID'
                ? nameRuleMessage(check.rule)
                : 'files.name.rule.character',
            );
    const writes = ask.kind === 'createFile';
    // An upload can be stored elsewhere and linked instead; one too large to read here only can.
    const linkable = ask.kind === 'upload';
    const linkOnly = ask.kind === 'upload' && !ask.bytes;
    // Enter can come before checkName has loaded (it loads with the SDK when the dialog opens):
    // it waits for it, then checks the name as it is now, so a fast typist's Enter is never lost.
    const review = async () => {
      const check = (this.#checkName.get() ?? (await loadCheckName()))(this.#nameNow(value));
      if (this.#ask.get() !== ask || this.#phase.get().phase !== 'naming') return;
      if (check.status !== 'VALID' || (ask.kind === 'rename' && check.text === ask.from.name))
        return;
      if (writes) {
        // Named: the editor writes it (no wallet needed to type), once this dialog has closed.
        const key = (this.keyOf ?? folderKey)(ask.folder);
        if (!key) return;
        this.#composing = {
          folder: ask.folder,
          key,
          folderName: ask.folderName,
          name: check.text,
          ...(ask.newPath ? { newPath: true } : {}),
        };
        this.#phase.set({ phase: 'closed' });
        return;
      }
      if (this.host.saving.availability.get().status !== 'READY') return;
      void this.#plan(this.#request(ask, check.text));
    };
    return html`<div class="wa-stack wa-gap-s">
        <wa-input
          class="efs-folder-name"
          label=${t('files.name.label')}
          .value=${value}
          autofocus
          @input=${(event: Event) =>
            this.#phase.set({ phase: 'naming', value: (event.target as HTMLInputElement).value })}
          @keydown=${(event: KeyboardEvent) => {
            if (event.key === 'Enter') void review();
          }}
        ></wa-input>
        ${error ? html`<p class="efs-folder-name-error" role="alert">${error}</p>` : nothing}
        ${this.#alreadyHere(ask, check?.status === 'VALID' ? check.text : undefined)}
        ${
          check?.status === 'VALID' && !check.nfc
            ? html`<p class="efs-quiet">${t('files.name.notNfc')}</p>`
            : nothing
        }
        ${
          linkOnly
            ? html`<wa-callout variant="neutral" size="small" class="efs-link-only">
                <span slot="icon">${appIcon('circle-info')}</span>
                <p>${t('files.link.tooBigHere')}</p>
              </wa-callout>`
            : nothing
        }
        ${
          ready || writes
            ? nothing
            : html`<wa-callout variant="neutral" size="small">
              <span slot="icon">${appIcon('wallet')}</span>
              <p>${walletAsk(this.host, t).message}</p>
            </wa-callout>`
        }
      </div>
      <wa-button slot="footer" appearance="outlined" @click=${() => this.#close()}
        >${t('review.cancel')}</wa-button
      >
      ${
        linkable
          ? html`<wa-button
              slot="footer"
              appearance=${linkOnly ? 'accent' : 'outlined'}
              variant=${linkOnly ? 'brand' : 'neutral'}
              class="efs-link-offer"
              ?disabled=${check?.status !== 'VALID'}
              @click=${() => {
                if (check?.status === 'VALID') this.#startLinking(check.text);
              }}
              >${t('files.link.offer')}</wa-button
            >`
          : nothing
      }
      ${
        linkOnly
          ? nothing
          : writes
            ? html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-folder-write"
              ?disabled=${check?.status !== 'VALID'}
              @click=${review}
              >${t('files.new.continue')}</wa-button
            >`
            : ready
              ? html`<wa-button
            slot="footer"
            variant="brand"
            class="efs-folder-review"
            ?disabled=${check?.status !== 'VALID' || unchanged}
            @click=${review}
            >${t('files.save.review')}</wa-button
          >`
              : html`<wa-button
            slot="footer"
            variant="brand"
            class="efs-folder-connect"
            @click=${() => walletAsk(this.host, t).act()}
            >${walletAsk(this.host, t).label}</wa-button
          >`
      }`;
  }

  /**
   * "Add a video link": the address first, read here as it is typed or pasted (watch-link.ts
   * readPasted, nothing fetched), shown as the address that will be saved, with one line for what
   * was left out of it, or why it can't be; then the file's name. Review plans one ordinary file
   * create: the canonical address and CRLF, as text/uri-list.
   */
  #videoLinking(ask: Extract<FolderAsk, { kind: 'videoLink' }>, value: string) {
    const t = this.host.translator.t.bind(this.host.translator);
    const address = this.#videoAddress.get();
    const pasted = readPasted(address);
    const checkName = this.#checkName.get();
    const check: NameCheck | undefined = checkName && value !== '' ? checkName(value) : undefined;
    const ready = this.host.saving.availability.get().status === 'READY';
    const nameError =
      !check || check.status === 'VALID'
        ? undefined
        : t(check.status === 'INVALID' ? nameRuleMessage(check.rule) : 'files.name.rule.character');
    const review = async () => {
      const link = readPasted(this.#videoAddress.get());
      if (link.status !== 'ok') return;
      const check = (this.#checkName.get() ?? (await loadCheckName()))(this.#nameNow(value));
      if (this.#ask.get() !== ask || this.#phase.get().phase !== 'naming') return;
      if (check.status !== 'VALID') return;
      if (this.host.saving.availability.get().status !== 'READY') return;
      void this.#plan({
        kind: 'createFile',
        folder: ask.folder,
        name: check.text,
        content: watchLinkBytes(link.id),
        mediaType: WATCH_LINK_TYPE,
      });
    };
    const has = (kind: string) =>
      pasted.status === 'ok' && pasted.dropped.some((d) => d === kind) ? 'yes' : 'no';
    const dropped =
      pasted.status === 'ok' && pasted.dropped.length > 0
        ? t('files.videoLink.dropped', {
            time: has('time'),
            list: has('playlist'),
            rest: pasted.dropped.some((d) => d === 'share' || d === 'other') ? 'yes' : 'no',
          })
        : undefined;
    const enter = (event: KeyboardEvent) => {
      if (event.key === 'Enter') void review();
    };
    return html`<div class="wa-stack wa-gap-s">
        <wa-input
          class="efs-video-address"
          type="url"
          inputmode="url"
          autocomplete="off"
          spellcheck="false"
          label=${t('files.videoLink.address')}
          .value=${live(address)}
          autofocus
          @input=${(event: Event) =>
            this.#videoAddress.set((event.target as HTMLInputElement).value)}
          @keydown=${enter}
        ></wa-input>
        <div class="efs-video-read" aria-live="polite">
          ${
            pasted.status === 'ok'
              ? html`<p class="efs-video-canonical">
                    ${tRich(t, 'files.videoLink.saves', { url: labelParts(pasted.url) })}
                  </p>
                  ${dropped ? html`<p class="efs-quiet efs-video-dropped">${dropped}</p>` : nothing}`
              : pasted.reason === 'empty'
                ? nothing
                : html`<p class="efs-folder-name-error efs-video-refused">
                    ${t(
                      pasted.reason === 'twoIds'
                        ? 'files.videoLink.twoIds'
                        : pasted.reason === 'id'
                          ? 'files.videoLink.noId'
                          : 'files.videoLink.unsupported',
                    )}
                  </p>`
          }
        </div>
        <wa-input
          class="efs-folder-name"
          label=${t('files.name.label')}
          .value=${value}
          @input=${(event: Event) =>
            this.#phase.set({ phase: 'naming', value: (event.target as HTMLInputElement).value })}
          @keydown=${enter}
        ></wa-input>
        ${nameError ? html`<p class="efs-folder-name-error" role="alert">${nameError}</p>` : nothing}
        ${this.#alreadyHere(ask, check?.status === 'VALID' ? check.text : undefined)}
        ${
          check?.status === 'VALID' && !check.nfc
            ? html`<p class="efs-quiet">${t('files.name.notNfc')}</p>`
            : nothing
        }
        ${
          ready
            ? nothing
            : html`<wa-callout variant="neutral" size="small">
                <span slot="icon">${appIcon('wallet')}</span>
                <p>${walletAsk(this.host, t).message}</p>
              </wa-callout>`
        }
      </div>
      <wa-button slot="footer" appearance="outlined" @click=${() => this.#close()}
        >${t('review.cancel')}</wa-button
      >
      ${
        ready
          ? html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-folder-review"
              ?disabled=${pasted.status !== 'ok' || check?.status !== 'VALID'}
              @click=${review}
              >${t('files.save.review')}</wa-button
            >`
          : html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-folder-connect"
              @click=${() => walletAsk(this.host, t).act()}
              >${walletAsk(this.host, t).label}</wa-button
            >`
      }`;
  }

  /** A video link's review: its name and folder, the address it holds, its size, the cost. */
  #videoLinkReview(
    r: CreateFileReview,
    ask: Extract<FolderAsk, { kind: 'videoLink' }>,
    instead: unknown,
  ) {
    const t = this.host.translator.t.bind(this.host.translator);
    // The address step is behind this review, unchanged: what it read is what was planned.
    const read = readPasted(this.#videoAddress.get());
    const url = read.status === 'ok' ? read.url : '';
    return html`<div class="efs-with-help efs-review-line">
        <p>
          ${tRich(t, 'files.videoLink.review', {
            name: labelParts(r.name),
            folder: labelParts(ask.folderName),
          })}
        </p>
        ${
          ask.newPath
            ? help(
                t,
                'efs-help-video-path',
                t('files.pathFolder.registersAbout'),
                html`<p class="efs-review-new-path">
                  ${tRich(t, 'files.path.registers', {
                    path: labelParts(pathShown(ask.folder) ?? ask.folderName),
                  })}
                </p>`,
              )
            : nothing
        }
      </div>
      <p class="efs-video-canonical">
        ${tRich(t, 'files.videoLink.holds', { url: labelParts(url) })}
      </p>
      <p>${fileSizeExact(r.size, t)}</p>
      ${instead}`;
  }

  /**
   * "Name this tag": the person's name for it in their language, checked as typed with the chain's
   * text grammar (checkText). Review plans it; "Remove my name" (when they have one) plans taking
   * it back. Unchanged, Review stays off.
   */
  #labelling(ask: Extract<FolderAsk, { kind: 'label' }>, value: string) {
    const t = this.host.translator.t.bind(this.host.translator);
    const checkText = this.#checkText.get();
    const check = checkText && value !== '' ? checkText(value) : undefined;
    const ready = this.host.saving.availability.get().status === 'READY';
    const unchanged = value === (ask.current ?? '');
    const review = async () => {
      const now = this.#nameNow(value);
      const ok = (this.#checkText.get() ?? (await loadCheckText()))(now).ok;
      if (this.#ask.get() !== ask || this.#phase.get().phase !== 'naming') return;
      if (!ok || now === (ask.current ?? '') || !ready) return;
      void this.#plan({ kind: 'label', place: ask.place, lang: ask.lang, text: now });
    };
    return html`<div class="wa-stack wa-gap-s">
        <wa-input
          class="efs-label-text"
          label=${t('files.label.field', { tag: labelText(ask.tag), lang: ask.langName })}
          .value=${value}
          autofocus
          @input=${(event: Event) =>
            this.#phase.set({ phase: 'naming', value: (event.target as HTMLInputElement).value })}
          @keydown=${(event: KeyboardEvent) => {
            if (event.key === 'Enter') void review();
          }}
        ></wa-input>
        ${
          check && !check.ok
            ? html`<p class="efs-folder-name-error" role="alert">${t('files.label.rule')}</p>`
            : nothing
        }
        <p class="efs-quiet efs-label-hint">${t('files.label.hint')}</p>
        ${
          ready
            ? nothing
            : html`<wa-callout variant="neutral" size="small">
                <span slot="icon">${appIcon('wallet')}</span>
                <p>${walletAsk(this.host, t).message}</p>
              </wa-callout>`
        }
      </div>
      <wa-button slot="footer" appearance="outlined" @click=${() => this.#close()}
        >${t('review.cancel')}</wa-button
      >
      ${
        ready && ask.current !== undefined
          ? html`<wa-button
              slot="footer"
              appearance="outlined"
              variant="danger"
              class="efs-label-remove"
              @click=${() =>
                void this.#plan({ kind: 'label', place: ask.place, lang: ask.lang, remove: true })}
              >${t('files.label.remove')}</wa-button
            >`
          : nothing
      }
      ${
        ready
          ? html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-label-review"
              ?disabled=${!check?.ok || unchanged}
              @click=${review}
              >${t('files.save.review')}</wa-button
            >`
          : html`<wa-button
              slot="footer"
              variant="brand"
              class="efs-folder-connect"
              @click=${() => walletAsk(this.host, t).act()}
              >${walletAsk(this.host, t).label}</wa-button
            >`
      }`;
  }

  /** A linked file's review: where its bytes are, and what the chain keeps (only their fingerprint). */
  /** Where a linked address was read back from to check it: that site, or the carrier's gateways. */
  #readBackLine(locator: string): string {
    const t = this.host.translator.t.bind(this.host.translator);
    const carrier = carrierOfLocator(locator);
    const network = this.#network();
    const hosts = isHttps(locator)
      ? [this.#hostOf(locator)]
      : carrier && network
        ? gatewaysOf(network, carrier).map((e) => e.label ?? this.#hostOf(e.url))
        : [];
    return hosts.length > 0
      ? t('files.verify.readBack', { hosts: hosts.join(', ') })
      : t('files.verify.readBackAny');
  }

  #linkReview(r: CreateFileReview | EditReview, ask: FolderAsk) {
    const t = this.host.translator.t.bind(this.host.translator);
    const s = this.#phase.get();
    const request = s.phase === 'review' || s.phase === 'sending' ? s.request : undefined;
    const content =
      (request?.kind === 'createFile' || request?.kind === 'newVersion') &&
      !(request.content instanceof Uint8Array)
        ? request.content
        : undefined;
    // As it will be published (the SDK's spelling), else as typed.
    const locator = r.locator ?? content?.locator ?? '';
    const checked = content?.verify !== false;
    const swarm = this.#swarmVerified;
    return html`<p class="efs-link-says">
        ${
          r.kind === 'efs.editReview'
            ? tRich(t, 'files.version.linkReview', {
                name: labelParts(ask.kind === 'version' ? ask.listed : ''),
              })
            : tRich(t, 'files.link.review', {
                name: labelParts(r.name),
                folder: labelParts(ask.kind === 'upload' ? ask.folderName : ''),
              })
        }
      </p>
      <p><code translate="no" dir="ltr" class="efs-hash efs-link-where">${locator}</code></p>
      ${
        !checked
          ? html`<wa-callout variant="warning" size="small" class="efs-link-unchecked-note">
              <span slot="icon">${appIcon('triangle-exclamation')}</span>
              <p>${t('files.verify.notReadBack')}</p>
            </wa-callout>`
          : swarm && sameServer(swarm.via, swarm.endpoint)
            ? html`<p class="efs-quiet efs-link-checked">${t('files.swarm.sameServer')}</p>`
            : html`<p class="efs-quiet efs-link-checked">${this.#readBackLine(locator)}</p>`
      }
      <wa-callout variant="neutral" size="small" class="efs-link-promise">
        <span slot="icon">${appIcon('circle-info')}</span>
        <p>${t('files.link.promise')}</p>
      </wa-callout>
      ${isHttps(locator) ? html`<p class="efs-quiet efs-link-https">${t('files.link.httpsNote')}</p>` : nothing}
      <dl class="efs-facts">
        <dt>${t('files.link.fingerprint')}</dt>
        <dd><code translate="no" dir="ltr" class="efs-hash">${r.sha256}</code></dd>
        <dt>${t('review.size')}</dt>
        <dd>${fileSizeExact(r.size, t)}</dd>
      </dl>
      <p class="efs-upload-type">
        ${
          r.mediaType
            ? tRich(
                t,
                isUpload(ask) && ask.typeFrom === 'signature'
                  ? 'files.upload.typeSignature'
                  : isUpload(ask) && ask.typeFrom === 'browser'
                    ? 'files.upload.typeBrowser'
                    : 'files.upload.typeText',
                { type: labelParts(r.mediaType) },
              )
            : t('files.upload.typeUnknown')
        }
      </p>`;
  }

  /**
   * Another location's review (F2): where, whether it was read back, who tries it, and a notice
   * when the person added it before and took it back (WITHDRAWN_BEFORE). The SDK's notice text is
   * never shown: its code is said in this app's words.
   */
  #locationReview(r: AddLocationReview, ask: FolderAsk) {
    const t = this.host.translator.t.bind(this.host.translator);
    const s = this.#phase.get();
    const request = s.phase === 'review' || s.phase === 'sending' ? s.request : undefined;
    const checked = request?.kind !== 'addLocation' || request.content.verify !== false;
    return html`<p class="efs-location-says">
        ${tRich(t, 'files.location.review', {
          name: labelParts(ask.kind === 'location' ? ask.listed : ''),
        })}
      </p>
      <p><code translate="no" dir="ltr" class="efs-hash efs-link-where">${r.locator}</code></p>
      ${
        !checked
          ? html`<wa-callout variant="warning" size="small" class="efs-link-unchecked-note">
              <span slot="icon">${appIcon('triangle-exclamation')}</span>
              <p>${t('files.location.notReadBack')}</p>
            </wa-callout>`
          : html`<p class="efs-quiet efs-link-checked">${this.#readBackLine(r.locator)}</p>`
      }
      ${
        r.notice?.code === 'WITHDRAWN_BEFORE'
          ? html`<wa-callout variant="warning" size="small" class="efs-location-withdrawn-before">
              <span slot="icon">${appIcon('triangle-exclamation')}</span>
              <p>${t('files.location.withdrawnBefore')}</p>
            </wa-callout>`
          : nothing
      }
      <p class="efs-location-who">${t('files.location.who')}</p>
      <dl class="efs-facts">
        <dt>${t('files.link.fingerprint')}</dt>
        <dd><code translate="no" dir="ltr" class="efs-hash">${r.sha256}</code></dd>
        <dt>${t('review.size')}</dt>
        <dd>${fileSizeExact(r.size, t)}</dd>
      </dl>`;
  }

  /**
   * A poll's review (start-a-poll.md): the file and its place, then the poll as written (its
   * question, each choice with the file it stands for, who can vote and where it is counted), then
   * where it will show. The cost is the review's own, below, as for any save.
   */
  #pollReview(r: CreateFileReview, ask: Extract<FolderAsk, { kind: 'poll' }>, instead: unknown) {
    const t = this.host.translator.t.bind(this.host.translator);
    const p = ask.shown;
    return html`<div class="wa-stack wa-gap-s efs-poll-start-review">
      <p>
        ${tRich(t, 'files.pollStart.review.saves', {
          name: labelParts(r.name),
          folder: labelParts(ask.folderName),
        })}
      </p>
      ${
        ask.newPath
          ? html`<p class="efs-review-new-path">
              ${tRich(t, 'files.path.registers', {
                path: labelParts(pathShown(ask.folder) ?? ask.folderName),
              })}
            </p>`
          : nothing
      }
      <dl class="efs-facts efs-poll-start-facts">
        ${
          p.decides === 'front-page'
            ? html`<dt>${t('files.pollStart.decides.legend')}</dt>
                <dd class="efs-poll-start-decides">${t('files.pollStart.decides.front')}</dd>`
            : nothing
        }
        <dt>${t('files.pollStart.review.question')}</dt>
        <dd class="efs-poll-start-question" translate="no" dir="auto">
          ${visible(freeParts(p.question), t)}
        </dd>
        <dt>${t('files.pollStart.review.choices')}</dt>
        <dd>
          <ol class="efs-poll-start-choices">
            ${p.choices.map(
              (c) =>
                html`<li>
                  ${
                    c.file === undefined
                      ? html`<span translate="no" dir="auto">${visible(freeParts(c.label), t)}</span>`
                      : tRich(t, 'files.pollStart.review.choice', {
                          label: freeParts(c.label),
                          file: labelParts(c.file),
                        })
                  }
                </li>`,
            )}
          </ol>
        </dd>
        <dt>${t('files.pollStart.review.who')}</dt>
        <dd class="efs-poll-start-who">
          ${tRich(
            t,
            p.who.id,
            Object.fromEntries(Object.entries(p.who.values).map(([k, v]) => [k, labelParts(v)])),
          )}
          ${
            p.countedOn
              ? html` ${tRich(t, 'files.pollStart.gate.countedOn', {
                  network: labelParts(p.countedOn),
                })}`
              : nothing
          }
        </dd>
      </dl>
      <p>${fileSizeExact(r.size, t)}</p>
      ${instead}
      <p class="efs-quiet">
        ${t(p.decides === 'front-page' ? 'files.pollStart.review.afterFront' : 'files.pollStart.review.after')}
      </p>
    </div>`;
  }

  /**
   * What this save makes public, first in the review so it shows before Send at any width: a
   * file (on chain, or kept on Swarm or IPFS, or linked elsewhere), a new folder, or a rename or
   * move. Saves that publish nothing new, and those whose review already says it (tags, names,
   * comments, removals), get nothing here.
   */
  #publicLine(plan: Planned, request: FolderRequest, more?: unknown) {
    const t = this.host.translator.t.bind(this.host.translator);
    const r = plan.review;
    const n = this.host.network.get();
    const testnet = 'network' in n && n.network.definition.testnet === true;
    const publicLine = (t: Translator['t'], what: PublicWhat, testnet: boolean) =>
      sharedPublicLine(t, what, testnet, 'efs-help-folder-public', more);
    const linked = (locator: string): PublicWhat => {
      const carrier = carrierOfLocator(locator);
      return carrier === 'swarm' || carrier === 'ipfs' ? carrier : 'link';
    };
    switch (r.kind) {
      case 'efs.createFileReview':
      case 'efs.editReview': {
        if (r.layout !== 'external') return publicLine(t, 'file', testnet);
        const content =
          (request.kind === 'createFile' || request.kind === 'newVersion') &&
          !(request.content instanceof Uint8Array)
            ? request.content
            : undefined;
        return publicLine(t, linked(r.locator ?? content?.locator ?? ''), testnet);
      }
      case 'efs.addLocationReview':
        return publicLine(t, linked(r.locator), testnet);
      case 'efs.createFolderReview':
        return publicLine(t, 'folder', testnet);
      // A new path folder: the same line as any new folder. A mark change says its own (below).
      case 'efs.folderReview':
        return r.act === 'newFolder' ? publicLine(t, 'folder', testnet) : (more ?? nothing);
      case 'efs.moveReview':
        return publicLine(t, 'change', testnet);
      // No public line: the review says it in its own words; any notes stay on the page.
      default:
        return more ?? nothing;
    }
  }

  /**
   * What a path folder's save writes at each level (the folder's own mark, then the marks above it
   * the plan reports): facts few people need, in the review's closed Details.
   */
  #pathFolderWrites(review: unknown) {
    const r = review as PathFolderReview;
    if (r.kind !== 'efs.folderReview' || r.marks.length === 0) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    const level = (m: PathFolderReview['marks'][number]) =>
      tRich(
        t,
        m.after === null
          ? 'files.pathFolder.mark.release'
          : m.after < 0
            ? 'files.pathFolder.mark.hide'
            : 'files.pathFolder.mark.show',
        { folder: pathParts(m.child.words), parent: pathParts(m.parent.words) },
      );
    return reviewDetails(
      t,
      html`<p>${t('files.pathFolder.writes', { count: r.marks.length })}</p>
        <ul class="efs-folder-items efs-path-folder-marks">
          ${r.marks.map((m) => html`<li>${level(m)}</li>`)}
        </ul>`,
    );
  }

  /**
   * A path folder's save in plain words: what the folder is, what the save writes at each level
   * (the folder's own mark, then the marks above it the plan reports), and what it leaves alone.
   */
  #pathFolderReview(r: PathFolderReview) {
    const t = this.host.translator.t.bind(this.host.translator);
    const folder = pathParts(r.folder.words);
    const parent = pathParts(r.parent.words);
    let says: unknown;
    if (r.act === 'newFolder') {
      const id: MessageId =
        r.outcome === 'NEW_FOLDER'
          ? 'files.pathFolder.review.new'
          : r.outcome === 'SHOWN_AGAIN'
            ? 'files.pathFolder.review.shownAgain'
            : r.outcome === 'ALREADY_PINNED'
              ? 'files.pathFolder.review.alreadyPinned'
              : 'files.pathFolder.review.pinned';
      says = tRich(t, id, { folder, parent });
    } else if (r.act === 'unmark') {
      const id: MessageId =
        r.unpin === 'KEPT_DATA_INSIDE' || r.unpin === 'KEPT_DATA_UNKNOWN'
          ? 'files.pathFolder.review.unmarkKeptData'
          : r.unpin === 'KEPT_OTHER_BITS'
            ? 'files.pathFolder.review.unmarkKeptOther'
            : 'files.pathFolder.review.unmark';
      says = tRich(t, id, { folder, parent });
    } else if (r.act === 'notThis') {
      says = tRich(t, 'files.pathFolder.review.hide', { folder, parent });
    } else {
      says = tRich(t, 'files.pathFolder.review.unhide', { folder, parent });
    }
    // What the save says it does stays on the page; why a new path is everyone's, for good, is
    // behind its help; what it writes at each level is in Details (James, 2026-12-14).
    const registers =
      r.newTopics.length > 0
        ? html`<p class="efs-path-folder-registers">
            ${tRich(t, 'files.pathFolder.registers', {
              count: r.newTopics.length,
              paths: pathParts(r.newTopics.at(-1)?.words ?? r.folder.words),
            })}
          </p>`
        : undefined;
    return html`${
      registers
        ? html`<div class="efs-with-help efs-review-line">
            <p class="efs-path-folder-says">${says}</p>
            ${help(t, 'efs-help-path-folder', t('files.pathFolder.registersAbout'), registers)}
          </div>`
        : html`<p class="efs-path-folder-says">${says}</p>`
    }

      ${
        r.hiddenAbove.length > 0
          ? html`<p class="efs-path-folder-hidden-above">
              ${tRich(t, 'files.pathFolder.hiddenAbove', {
                paths: pathParts(r.hiddenAbove[0]?.words ?? []),
              })}
            </p>`
          : nothing
      }
      ${
        r.cascade === 'not run'
          ? html`<p class="efs-path-folder-cascade">${t('files.pathFolder.cascadeNotRun')}</p>`
          : nothing
      }
      ${reviewNamingLines(t, r.folder.words, r.folder.typed, r.typedLabels, this.#typedBefore.get())}
      ${
        r.act === 'newFolder'
          ? nothing
          : html`<p class="efs-quiet efs-path-folder-public">${t('files.pathFolder.public')}</p>`
      }`;
  }

  #reviewLines(ask: FolderAsk, plan: Planned) {
    const t = this.host.translator.t.bind(this.host.translator);
    const r = plan.review;
    // Names (an entry's, a folder's, an author's) go into these sentences as shown parts: their
    // hidden code points are pills, never applied to the review's own words (safe text).
    const who = (author: string) => labelParts(this.#who(author));
    const instead = (
      v: { shownInstead: { author: string } | null; hiddenBy?: string },
      name: string,
    ) =>
      v.shownInstead
        ? html`<wa-callout variant="warning" size="small" class="efs-folder-instead">
            <span slot="icon">${appIcon('triangle-exclamation')}</span>
            <p>
              ${tRich(t, 'files.name.takenLens', {
                author: who(v.shownInstead.author),
                name: labelParts(name),
              })}
            </p>
          </wa-callout>`
        : v.hiddenBy
          ? html`<p>
              ${tRich(t, 'files.save.hiddenBy', { author: who(v.hiddenBy), name: labelParts(name) })}
            </p>`
          : nothing;
    const after = (shown: { author: string } | null, name: string) =>
      html`<p class="efs-folder-after">
        ${
          shown
            ? tRich(t, 'files.shownAfter.author', {
                author: who(shown.author),
                name: labelParts(name),
              })
            : tRich(t, 'files.shownAfter.none', { name: labelParts(name) })
        }
      </p>`;
    const entryName = (name: string) =>
      html`<span translate="no" dir="auto">${visible(labelParts(name), t)}</span>`;
    switch (r.kind) {
      case 'efs.editReview': {
        // A new version (F1): what it replaces in this view, and the picked file's facts. Saved
        // where this view shows another version first, it says so, linked or on chain alike.
        const notVisible = r.visibleInLens
          ? nothing
          : html`<wa-callout variant="warning" size="small" class="efs-review-not-visible">
              <span slot="icon">${appIcon('triangle-exclamation')}</span>
              <p>${t('files.version.notVisible')}</p>
            </wa-callout>`;
        // Whose file it is and who sees the new version (v1-eyes F1): another person's file keeps
        // their version; the new one is the writer's own.
        const owner = ask.kind === 'version' ? ask.author : undefined;
        const others = owner != null && owner.toLowerCase() !== r.author.toLowerCase();
        // Someone else's file: the click makes the writer's own version, so that stays a fact on
        // the page; the why is behind the help (client lead, 2026-12-14).
        const ownFact = others
          ? html`<p class="efs-version-own">${t('files.version.ownFact')}</p>`
          : nothing;
        const audience =
          others && owner
            ? html`<p class="efs-version-audience">
                ${tRich(t, 'files.version.othersFile', {
                  author: labelParts(
                    authorLabel(this.efs, owner, undefined, this.host.names.get()),
                  ),
                })}
              </p>`
            : html`<p class="efs-version-audience">${t('review.appears')}</p>`;
        if (r.layout === 'external')
          return html`${this.#linkReview(r, ask)}${ownFact}${audience}${notVisible}`;
        return html`<div class="efs-with-help efs-review-line">
            <p class="efs-version-review">
              ${tRich(t, 'files.version.review', {
                name: labelParts(ask.kind === 'version' ? ask.listed : ''),
              })}
            </p>
            ${help(t, 'efs-help-version-audience', t('files.version.audienceAbout'), audience)}
          </div>
          ${ownFact}
          ${notVisible}
          <p class="efs-upload-type">
            ${
              r.mediaType
                ? tRich(
                    t,
                    isUpload(ask) && ask.typeFrom === 'signature'
                      ? 'files.upload.typeSignature'
                      : 'files.upload.typeText',
                    { type: labelParts(r.mediaType) },
                  )
                : t('files.upload.typeUnknown')
            }
          </p>
          <p>${fileSizeExact(r.size, t)}</p>`;
      }
      case 'efs.addLocationReview':
        return this.#locationReview(r, ask);
      case 'efs.adoptReview': {
        // Choosing a version (gap 1): one bind of the person's HEAD, nothing published. Whose
        // version it is, who will see it, and that it stays put when its writer edits again.
        const name = labelParts(ask.kind === 'adopt' ? ask.listed : '');
        const back = r.revisionPublisher.toLowerCase() === r.author.toLowerCase();
        return html`<p class="efs-adopt-review">
            ${
              back
                ? tRich(t, 'files.adopt.reviewBack', { name })
                : tRich(t, 'files.adopt.review', { author: who(r.revisionPublisher), name })
            }
          </p>
          ${
            r.visibleInLens
              ? nothing
              : html`<wa-callout variant="warning" size="small" class="efs-review-not-visible">
                  <span slot="icon">${appIcon('triangle-exclamation')}</span>
                  <p>${t('files.adopt.notVisible')}</p>
                </wa-callout>`
          }`;
      }
      case 'efs.createFileReview':
        if (ask.kind === 'poll') return this.#pollReview(r, ask, instead(r, r.name));
        if (ask.kind === 'videoLink') return this.#videoLinkReview(r, ask, instead(r, r.name));
        if (r.layout === 'external') return this.#linkReview(r, ask);
        return html`<div class="efs-with-help efs-review-line">
            <p>
              ${tRich(t, 'files.upload.review', {
                name: labelParts(r.name),
                folder: labelParts(ask.kind === 'upload' ? ask.folderName : ''),
              })}
            </p>
            ${
              ask.kind === 'upload' && ask.newPath
                ? help(
                    t,
                    'efs-help-upload-path',
                    t('files.pathFolder.registersAbout'),
                    html`<p class="efs-review-new-path">
                      ${tRich(t, 'files.path.registers', {
                        path: labelParts(pathShown(ask.folder) ?? ask.folderName),
                      })}
                    </p>`,
                  )
                : nothing
            }
          </div>
          <p class="efs-upload-type">
            ${
              r.mediaType
                ? tRich(
                    t,
                    ask.kind === 'upload' && ask.typeFrom === 'signature'
                      ? 'files.upload.typeSignature'
                      : 'files.upload.typeText',
                    { type: labelParts(r.mediaType) },
                  )
                : t('files.upload.typeUnknown')
            }
          </p>
          <p>${fileSizeExact(r.size, t)}</p>
          ${instead(r, r.name)}`;
      case 'efs.createFolderReview':
        return html`<p>
            ${tRich(t, 'files.save.createsFolder', {
              name: labelParts(r.name),
              folder: labelParts(ask.kind === 'createFolder' ? ask.folderName : ''),
            })}
          </p>
          ${instead(r, r.name)}`;
      case 'efs.moveReview': {
        const m = r.moves[0];
        if (!m) return nothing;
        if (ask.kind === 'move') {
          const folders = ask.entries.some((e) => e.moving !== undefined);
          const many = r.moves.length > 1;
          const folder = labelParts(this.#moveLabel);
          return html`${
            many
              ? html`<p>${tRich(t, 'files.move.reviewMany', { count: r.moves.length, folder })}</p>
                  <ul class="efs-folder-items">
                    ${r.moves.map(
                      (x) => html`<li>
                        ${entryName(x.from.name)}
                        ${instead(x, x.to.name)} ${after(x.shownAfter, x.from.name)}
                      </li>`,
                    )}
                  </ul>`
              : html`<p>
                    ${tRich(t, 'files.move.reviewLine', { name: labelParts(m.from.name), folder })}
                  </p>
                  ${instead(m, m.to.name)} ${after(m.shownAfter, m.from.name)}`
          }
            ${help(
              t,
              'efs-help-move',
              t('files.move.about'),
              html`<p>${tRich(t, 'files.move.review', { folder })}</p>
                ${folders ? html`<p>${t('files.move.checkedUnderLens')}</p>` : nothing}`,
            )}`;
        }
        return html`<p>
            ${tRich(t, 'files.rename.review', {
              from: labelParts(m.from.name),
              to: labelParts(m.to.name),
            })}
          </p>
          ${instead(m, m.to.name)} ${after(m.shownAfter, m.from.name)}`;
      }
      case 'efs.removeReview': {
        const e = r.entries[0];
        if (!e || ask.kind !== 'remove') return nothing;
        const folders = ask.entries.some((x) => x.isFolder);
        const items =
          r.entries.length > 1
            ? html`<li>
                ${t('files.remove.hereMany', { count: r.entries.length })}
                <ul class="efs-folder-items">
                  ${r.entries.map(
                    (x) => html`<li>
                      ${entryName(x.entry.name)}
                      ${after(x.shownAfter, x.entry.name)}
                    </li>`,
                  )}
                </ul>
              </li>`
            : html`<li>
                  ${tRich(t, ask.hide ? 'files.remove.blockHere' : 'files.remove.here', {
                    name: labelParts(e.entry.name),
                  })}
                </li>
                <li>${after(e.shownAfter, e.entry.name)}</li>`;
        const many = r.entries.length > 1;
        return html`<ul class="efs-folder-clauses">
            ${items}
            ${
              ask.hide
                ? html`<li class="efs-folder-block-detail">
                    ${
                      many
                        ? t('files.remove.blockDetailMany')
                        : tRich(t, 'files.remove.blockDetail', { name: labelParts(e.entry.name) })
                    }
                  </li>`
                : nothing
            }
          </ul>
          <div class="efs-with-help efs-review-line">
            <p>${t(ask.hide ? 'files.remove.publicBlocked' : 'files.remove.public')}</p>
            ${help(
              t,
              'efs-help-remove',
              t('files.remove.about'),
              html`<p>${t('files.remove.stays')}</p>
                ${folders ? html`<p>${t('files.remove.folder')}</p>` : nothing}
                ${ask.hide ? html`<p class="efs-folder-block-rule">${t('files.remove.blockAppRule')}</p>` : nothing}`,
            )}
          </div>`;
      }
      case 'efs.restoreReview': {
        // alsoPlaced: live placements of this target now, by anyone. Null when the index can't
        // vouch: then nothing is said (never "0").
        const one = (e: (typeof r.entries)[number]) => html`${
          e.alsoPlaced !== null && e.alsoPlaced > 0
            ? html`<p class="efs-folder-also">
                ${t('files.restore.alsoPlaced', { count: e.alsoPlaced })}
              </p>`
            : nothing
        }
          ${instead(e, e.entry.name)}`;
        const e = r.entries[0];
        if (!e) return nothing;
        const unblocks =
          ask.kind === 'restore' && ask.entries.some((x) => x.blocked)
            ? html`<p class="efs-folder-unblock">${t('files.restore.unblocks')}</p>`
            : nothing;
        if (r.entries.length === 1) {
          return html`<p>
              ${tRich(t, 'files.restore.review', { name: labelParts(e.entry.name) })}
            </p>
            ${unblocks} ${one(e)}`;
        }
        return html`<p>${t('files.restore.reviewMany', { count: r.entries.length })}</p>
          ${unblocks}
          <ul class="efs-folder-items">
            ${r.entries.map((x) => html`<li>${entryName(x.entry.name)} ${one(x)}</li>`)}
          </ul>`;
      }
      case 'efs.tagReview':
        return ask.kind === 'tag' ? this.#tagReview(ask, r) : nothing;
      case 'efs.folderReview':
        return this.#pathFolderReview(r);
      case 'efs.hideReview': {
        // Whose entry the block covers, for whom it stops showing, and who still sees it.
        return html`<ul class="efs-folder-items">
          ${r.entries.map(
            (x) => html`<li class="efs-hide-item">
              <p>
                ${tRich(t, 'files.hide.review', {
                  name: labelParts(x.entry.name),
                  author: who(x.shownNow.author),
                })}
              </p>
              ${after(x.shownAfter, x.entry.name)}
            </li>`,
          )}
        </ul>
        ${help(
          t,
          'efs-help-hide',
          t('files.hide.title'),
          html`<p class="efs-hide-reach">${t('files.hide.reach')}</p>`,
        )}`;
      }
      case 'efs.topicStatementReview': {
        if (ask.kind === 'join') {
          // A link between tags: what it says (or that yours goes), and that others decide.
          const same = r.purpose === 'same';
          const args = {
            tag: pathParts(r.subject.kind === 'topic' ? r.subject.words : []),
            other: pathParts(r.other?.words ?? []),
          };
          return html`<p class="efs-label-says">
              ${tRich(
                t,
                r.remove
                  ? same
                    ? 'files.join.sameRemoveReview'
                    : 'files.join.underRemoveReview'
                  : same
                    ? 'files.join.sameReview'
                    : 'files.join.underReview',
                args,
              )}
            </p>
            ${reviewNamingLines(t, r.other?.words ?? [], r.other?.typed, r.typedLabels, this.#typedBefore.get())}
            <p class="efs-quiet efs-label-public">
              ${t(same ? 'files.join.samePublic' : 'files.join.underPublic')}
            </p>`;
        }
        // A tag's name: what it says (or that it goes), and that names are public.
        if (ask.kind !== 'label') return nothing;
        const args = { tag: pathParts(ask.place), lang: ask.langName };
        return html`<p class="efs-label-says">
            ${
              r.text === undefined
                ? tRich(t, 'files.label.reviewRemove', args)
                : tRich(t, 'files.label.review', { ...args, name: labelParts(r.text) })
            }
          </p>
          <p class="efs-quiet efs-label-public">${t('files.label.public')}</p>`;
      }
      case 'efs.textTagReview':
        return this.#commentReview(ask, r);
      case 'efs.unhideReview': {
        // Your block goes; what shows at the name afterwards is the next author's, or nothing.
        const e = r.entries[0];
        if (!e) return nothing;
        if (r.entries.length === 1) {
          return html`<p>
              ${tRich(t, 'files.unhide.review', { name: labelParts(e.entry.name) })}
            </p>
            ${after(e.shownAfter, e.entry.name)}`;
        }
        return html`<p>${t('files.unhide.reviewMany', { count: r.entries.length })}</p>
          <ul class="efs-folder-items">
            ${r.entries.map(
              (x) => html`<li>
                ${entryName(x.entry.name)}
                ${after(x.shownAfter, x.entry.name)}
              </li>`,
            )}
          </ul>`;
      }
    }
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    const s = this.#phase.get();
    const ask = this.#ask.get();
    const open = s.phase !== 'closed' && ask !== undefined;
    const title: MessageId =
      ask?.kind === 'createFolder'
        ? 'files.new.folder'
        : ask?.kind === 'createFile'
          ? 'files.new.textFile'
          : ask?.kind === 'videoLink'
            ? 'files.videoLink.title'
            : ask?.kind === 'upload'
              ? 'files.upload.title'
              : ask?.kind === 'version'
                ? 'files.version.title'
                : ask?.kind === 'location'
                  ? 'files.location.title'
                  : ask?.kind === 'adopt'
                    ? ask.back
                      ? 'files.adopt.backTitle'
                      : 'files.adopt.title'
                    : ask?.kind === 'poll'
                      ? 'files.pollStart.title'
                      : ask?.kind === 'rename'
                        ? 'files.rename.title'
                        : ask?.kind === 'move'
                          ? 'files.move.title'
                          : ask?.kind === 'restore'
                            ? 'files.restore'
                            : ask?.kind === 'unhide'
                              ? 'files.unhide.title'
                              : ask?.kind === 'hide'
                                ? 'files.hide.title'
                                : ask?.kind === 'tag'
                                  ? 'files.tag.title'
                                  : ask?.kind === 'comment'
                                    ? 'files.thread.reviewTitle'
                                    : ask?.kind === 'label'
                                      ? 'files.label.title'
                                      : ask?.kind === 'join'
                                        ? ask.how === 'same'
                                          ? 'files.join.sameTitle'
                                          : 'files.join.underTitle'
                                        : ask?.kind === 'folderMark'
                                          ? ask.act === 'unmark'
                                            ? 'files.pathFolder.unmarkTitle'
                                            : 'files.pathFolder.hideTitle'
                                          : 'files.remove.title';
    const many = (ask?.kind === 'remove' || ask?.kind === 'move') && ask.entries.length > 1;
    const first =
      ask?.kind === 'remove' || ask?.kind === 'move' ? ask.entries[0]?.entry : undefined;
    const label =
      ask?.kind === 'remove'
        ? many
          ? t(ask.hide ? 'files.remove.blockTitleMany' : 'files.remove.titleMany', {
              count: ask.entries.length,
              folder: labelText(ask.folderName),
            })
          : t(ask.hide ? 'files.remove.blockTitle' : title, {
              name: labelText(first?.name ?? ''),
              folder: labelText(ask.folderName),
            })
        : ask?.kind === 'move'
          ? many
            ? t('files.move.titleMany', { count: ask.entries.length })
            : t(title, { name: labelText(first?.name ?? '') })
          : ask?.kind === 'tag'
            ? t(title, { name: ask.names.map(labelText).join(', ') })
            : ask
              ? t(title)
              : // Closed with nothing asked: no title, rather than one missing its arguments.
                '';
    let body: unknown = nothing;
    if (open && ask) {
      switch (s.phase) {
        case 'naming':
          body = this.#naming(ask, s.value);
          break;
        case 'linking':
          if (isUpload(ask) || ask.kind === 'location')
            body = this.#linking(ask, s.name, s.locator, s.reached);
          break;
        case 'swarm':
          if (isUpload(ask)) body = this.#swarmStep(ask, s.name, s.swarm);
          break;
        case 'unverified':
          body = this.#unverified(s);
          break;
        case 'picking':
          if (ask.kind === 'move') body = this.#picking(ask);
          else if (ask.kind === 'tag') body = this.#tagPicking(ask);
          else if (ask.kind === 'join') body = this.#joinPicking(ask);
          break;
        case 'planning':
          body = html`<p class="wa-cluster wa-gap-xs" role="status">
            <wa-spinner></wa-spinner>${t('files.save.planning')}
          </p>`;
          break;
        case 'refused': {
          // A selection plans all or nothing: what's left without the refused items is offered,
          // never sent as part of the selection silently.
          const rest = withoutIndices(
            s.request,
            s.refused.map((r) => r.index),
          );
          body = html`<div class="wa-stack wa-gap-xs efs-folder-refused" role="alert">
              ${s.refused.map(
                (r) =>
                  html`<p>
                    ${tRich(t, refusalMessage(r.code), {
                      code: r.code,
                      name: labelParts(r.name),
                      author: r.author ? labelParts(this.#who(r.author)) : '—',
                    })}
                  </p>`,
              )}
            </div>
            ${
              rest
                ? html`<wa-button
                    slot="footer"
                    appearance="outlined"
                    class="efs-folder-leave-out"
                    @click=${() => {
                      this.#dropRefused(s.refused.map((r) => r.index));
                      void this.#plan(rest);
                    }}
                    >${t('files.refused.leaveOut')}</wa-button
                  >`
                : nothing
            }
            ${
              ask.kind === 'move'
                ? html`<wa-button
                    slot="footer"
                    appearance="outlined"
                    class="efs-move-again"
                    @click=${() => this.#pickAgain()}
                    >${t('files.move.again')}</wa-button
                  >`
                : nothing
            }
            <wa-button slot="footer" variant="brand" @click=${() => this.#close()}
              >${t('files.save.close')}</wa-button
            >`;
          break;
        }
        case 'plan-failed': {
          const noWallet = s.code === 'NO_WALLET';
          const intoItself = s.code === 'INTO_ITSELF';
          const tooLarge = s.code === 'TOO_LARGE';
          const baseChanged = s.code === 'BASE_CHANGED';
          const unchanged = s.code === 'UNCHANGED';
          const privateHost = s.code === 'PRIVATE_HOST';
          const badLocator = s.code === 'BAD_LOCATOR' || privateHost;
          const message = noWallet
            ? walletAsk(this.host, t).message
            : s.code === 'NOT_READY'
              ? t('files.save.notReady')
              : intoItself
                ? t('files.move.intoSelf')
                : baseChanged
                  ? t('files.version.baseChanged')
                  : unchanged
                    ? t(
                        s.request.kind === 'adopt'
                          ? 'files.adopt.unchanged'
                          : 'files.version.unchanged',
                      )
                    : s.code === 'NOT_A_REVISION'
                      ? t('files.adopt.notARevision')
                      : tooLarge
                        ? t('files.upload.tooLarge')
                        : privateHost
                          ? t('files.link.privateHost')
                          : badLocator
                            ? t('files.link.invalid')
                            : s.feeSchedule
                              ? t(
                                  feeScheduleCopy(s.feeSchedule, this.host.translator.locale).id,
                                  feeScheduleCopy(s.feeSchedule, this.host.translator.locale)
                                    .values,
                                )
                              : t('files.save.planFailed', { code: s.code });
          // Too large for the chain, or an address the SDK refused: link it instead, or fix it.
          const relink =
            isUpload(ask) &&
            (s.request.kind === 'createFile' || s.request.kind === 'newVersion') &&
            (tooLarge || badLocator)
              ? {
                  name: s.request.name,
                  locator: s.request.content instanceof Uint8Array ? '' : s.request.content.locator,
                }
              : // Another location (F2) the SDK refused: back to its address, as typed.
                ask.kind === 'location' && s.request.kind === 'addLocation' && badLocator
                ? { name: s.request.name, locator: s.request.content.locator }
                : undefined;
          body = html`<wa-callout variant=${noWallet || unchanged ? 'neutral' : 'danger'} size="small">
              <span slot="icon"
                >${appIcon(noWallet ? 'wallet' : unchanged ? 'circle-info' : 'circle-exclamation')}</span
              >
              ${s.char ? charRefusalLine(t, s.char) : html`<p>${message}</p>`}
            </wa-callout>
            <wa-button slot="footer" appearance="outlined" @click=${() => this.#close()}
              >${t('review.cancel')}</wa-button
            >
            ${
              noWallet && this.host.saving.availability.get().status !== 'READY'
                ? html`<wa-button
                    slot="footer"
                    variant="brand"
                    @click=${() => walletAsk(this.host, t).act()}
                    >${walletAsk(this.host, t).label}</wa-button
                  >`
                : relink
                  ? html`<wa-button
                      slot="footer"
                      variant="brand"
                      class="efs-link-offer"
                      @click=${() => this.#startLinking(relink.name, relink.locator)}
                      >${t(badLocator ? 'files.link.fix' : 'files.link.offer')}</wa-button
                    >`
                  : intoItself ||
                      tooLarge ||
                      baseChanged ||
                      s.code === 'NOT_A_REVISION' ||
                      (unchanged && s.request.kind === 'adopt')
                    ? nothing
                    : html`<wa-button
                      slot="footer"
                      variant="brand"
                      @click=${() => void this.#plan(s.request)}
                      >${t(noWallet ? 'files.save.review' : 'outcome.retry')}</wa-button
                    >`
            }`;
          break;
        }
        case 'unconfirmed':
          body = html`<p role="status">${t('save.unconfirmed')}</p>
            <wa-button slot="footer" variant="brand" @click=${() => this.#close()}
              >${t('files.save.close')}</wa-button
            >`;
          break;
        case 'review':
        case 'sending': {
          const sending = s.phase === 'sending';
          const answered = sending ? this.#answered.get() : undefined;
          const sent = s.sent;
          const { hold, lapsed } = this.#hold(s.request, s.writer, s.plan, sent?.sequenceId);
          // Choosing a version is one bind, so one approval: its review counts no prompts.
          const prompts =
            'prompts' in s.plan.review
              ? s.plan.review.prompts
              : { sequential: s.plan.parts.length, atomicBatch: s.plan.parts.length };
          const isRemove = ask.kind === 'remove';
          // Held back: which case it is, from the saves listed (and Send again once it may).
          const held =
            sent?.outcome.kind === 'held'
              ? this.#twinStanding(s.plan, sent.outcome.twin)
              : undefined;
          // Sent again (continued) only when the SDK says this same save can go as planned.
          const canSendAgain =
            !sent ||
            held === 'settled' ||
            sent.outcome.kind === 'refused' ||
            sent.outcome.kind === 'busy' ||
            sent.outcome.kind === 'wallet-mismatch' ||
            sent.outcome.kind === 'nothing-new' ||
            sent.outcome.kind === 'resplit' ||
            // Waits for an earlier save's ledger nonce: sent again by the person's press, or
            // Send anyway past an unanswered request. A damaged holder's record goes first, by
            // Discard (client issue 170).
            (sent.outcome.kind === 'nonce-held' && !(sent.outcome.lost && !sent.outcome.cleared)) ||
            (sent.outcome.kind === 'not-sent' && sent.outcome.canRetry) ||
            // Nothing was sent for this step (ADVISORY_CHANGED): the review is back with the current
            // line, and the person's press continues the same save, handing that advisory back.
            sent.outcome.kind === 'advisory-changed';
          const nonce = nonceShown(sent?.outcome, this.host.saving.saves.get());
          // No Web Locks: the SDK's journal can't coordinate saves across tabs, so nothing is sent.
          const refused = saveRefused(this.host);
          // RESPLIT: the save now needs more approvals; Continue resumes it, "Not now" leaves it.
          const resplit = sent?.outcome.kind === 'resplit';
          const prepareAgain =
            sent?.outcome.kind === 'stale' ||
            sent?.outcome.kind === 'discarded' ||
            // Another deployment's record holds this plan's id (PLAN_ID_TAKEN): a different plan.
            sent?.outcome.kind === 'plan-id-taken' ||
            hold?.kind === 'account';
          // The advisory the review shows, its line above Send (never above Prepare again or
          // Connect, which send nothing), and what Send hands back (client issue 188).
          const advisory = reviewShown(s.plan, sent, s.advisory);
          const hideSaid = this.#hideSaid.get();
          const warn =
            s.phase === 'review' && !prepareAgain && hold?.kind !== 'wallet'
              ? this.#advisoryLine(advisory)
              : undefined;
          const shownGas = this.#gasCheck.get();
          const gas = shownGas?.plan === s.plan ? shownGas.check : undefined;
          const tooLarge = gas?.kind === 'too-large';
          const holdLine =
            hold?.kind === 'paused'
              ? t('files.save.paused')
              : hold?.kind === 'held'
                ? t('files.save.held')
                : hold?.kind === 'wallet'
                  ? walletAsk(this.host, t).message
                  : hold?.kind === 'account'
                    ? t('files.save.accountChanged', {
                        connected: shortAccount(hold.connected),
                        signer: shortAccount(hold.signer),
                      })
                    : undefined;
          // A long review (many entries, long names, a narrow screen, large text) scrolls the
          // dialog's body: its words are a named region with a tab stop, so a keyboard can reach
          // and scroll them (WCAG 2.1.1; PM, 2026-11-27). Initial focus is unchanged: Web
          // Awesome's dialog focuses [autofocus] (Keep it, for a removal) or itself.
          body = html`<div
              class="wa-stack wa-gap-s efs-review-body"
              role="region"
              aria-label=${t('review.details')}
              tabindex="0"
            >
              ${this.#reviewLines(ask, s.plan)}
              ${this.#publicLine(
                s.plan,
                s.request,
                html`${placementLines(t, s.plan.review)}${this.#attachNotice(s.request, s.writer)}`,
              )}
              ${networkLine(t, this.#networkLabel())}
              <p class="efs-review-prompts">
                ${approvalsLine(t, prompts)}
              </p>
              ${gasLines(gas, t)}
              ${this.#pathFolderWrites(s.plan.review)}
              ${
                sending
                  ? html`<p class="wa-cluster wa-gap-xs" role="status">
                    <wa-spinner></wa-spinner>${
                      answered ? t(answered.id, answered.values) : t('review.sending')
                    }
                  </p>`
                  : nothing
              }
              ${guardNote(refused, t, 'folder-review')}
              ${
                sent
                  ? html`<wa-callout variant="warning" size="small" class="efs-review-not-sent">
                    <span slot="icon">${appIcon('circle-exclamation')}</span>
                    <p role="alert">${t(
                      sent.outcome.kind === 'changed'
                        ? 'files.save.changed'
                        : held
                          ? heldMessage(held, this.#onLocalChain())
                          : saveMessage(sent.outcome, { warned: warn !== undefined }),
                      saveValues(sent.outcome, shortAccount, () => '', this.host.translator.locale),
                    )}</p>
                    ${nonce.listed ? html`<p class="efs-nonce-listed">${t('save.nonceListed')}</p>` : nothing}
                    ${
                      sent.progress?.current?.txHash
                        ? txHashLine(sent.progress.current.txHash, t)
                        : nothing
                    }
                    ${
                      sent.outcome.kind === 'nonce-held' &&
                      sent.outcome.lost &&
                      !sent.outcome.cleared &&
                      s.phase === 'review'
                        ? discardControl(t, this.#discard.get(), {
                            ask: () => this.#discard.set({ ...DISCARD_IDLE, asking: true }),
                            keep: () => this.#discard.set(DISCARD_IDLE),
                            discard: () => void this.#discardHolder(s),
                          })
                        : nothing
                    }
                    ${
                      // Every wait offers a way forward: Check again, and Send once the earlier
                      // save is final or stopped (the same save again included).
                      held !== undefined &&
                      held !== 'settled' &&
                      sent.outcome.kind === 'held' &&
                      !sending
                        ? this.#checkAgain(s.writer, sent.outcome.twin, t)
                        : nothing
                    }
                  </wa-callout>`
                  : nothing
              }
              ${s.note && !sending ? html`<p role="alert" class="efs-folder-note">${t(s.note)}</p>` : nothing}
              ${holdLine && !sending ? html`<p role="status" class="efs-folder-hold">${holdLine}</p>` : nothing}
              ${lapsed && !hold ? html`<p class="efs-quiet">${t('files.save.lapsed')}</p>` : nothing}
            </div>
            ${
              // The fee line before the paying press (reviewFeeLine), in the footer above its
              // buttons, so the body's scroll never hides it.
              hold?.kind !== 'wallet' && reviewFeeLine(sent?.outcome) && s.phase === 'review'
                ? html`<p slot="footer" class="efs-save-second-fee efs-review-fee">
                    ${t(reviewFeeLine(sent?.outcome) ?? 'save.secondFee')}
                  </p>`
                : advisoryNote(t, warn, 'folder-review', true, {
                    offers: hideOffers(advisory),
                    allowed:
                      s.phase === 'review' &&
                      hideAllowed(this.host.saving.availability.get(), s.writer.account),
                    working: this.#hiding.get(),
                    said: hideSaid?.plan === s.plan ? hideSaid : undefined,
                    locale: this.host.translator.locale,
                    hide: (planId) => void this.#hide(planId),
                  })
            }
            <wa-button
              slot="footer"
              appearance="outlined"
              class=${resplit ? 'efs-folder-not-now' : 'efs-folder-keep'}
              ?autofocus=${isRemove && !resplit}
              ?disabled=${sending}
              @click=${() => this.#close()}
              >${t(
                resplit
                  ? 'save.notNow'
                  : sent?.outcome.kind === 'damaged'
                    ? 'saves.discard'
                    : isRemove
                      ? 'files.remove.keep'
                      : 'review.cancel',
              )}</wa-button
            >
            ${
              hold?.kind === 'wallet' && !sending
                ? html`<wa-button
                    slot="footer"
                    variant="brand"
                    class="efs-folder-connect"
                    @click=${() => walletAsk(this.host, t).act()}
                    >${walletAsk(this.host, t).label}</wa-button
                  >`
                : prepareAgain && s.phase === 'review'
                  ? html`<wa-button
                      slot="footer"
                      variant="brand"
                      class="efs-folder-prepare"
                      @click=${() => void this.#prepareAgain(s)}
                      >${t('review.prepareAgain')}</wa-button
                    >`
                  : html`${
                      isRemove &&
                      ask.kind === 'remove' &&
                      !ask.hide &&
                      !sending &&
                      this.#ownsPlace(ask, s.writer)
                        ? html`<wa-button
                            slot="footer"
                            appearance="outlined"
                            class="efs-folder-block"
                            @click=${() => void this.#blockInstead(s)}
                            >${t('files.remove.block')}</wa-button
                          >`
                        : nothing
                    }
                    <wa-button
                      slot="footer"
                      variant=${isRemove ? 'danger' : 'brand'}
                      class="efs-folder-send"
                      ?loading=${sending}
                      .disabled=${live(
                        sending || refused || !canSendAgain || tooLarge || hold !== undefined,
                      )}
                      @click=${(e: Event) => {
                        if (s.phase === 'review' && this.#send(s, advisory, nonce.passHold))
                          pressedOnce(e);
                      }}
                      >${t(
                        resplit
                          ? 'saves.resplitContinue'
                          : nonce.passHold
                            ? 'saves.sendAnyway'
                            : sent
                              ? 'saves.sendAgain'
                              : isRemove
                                ? ask.kind === 'remove' && ask.hide
                                  ? 'files.remove.blockYes'
                                  : 'files.remove.yes'
                                : ask.kind === 'unhide'
                                  ? 'files.unhide.yes'
                                  : ask.kind === 'hide'
                                    ? 'files.hide.yes'
                                    : ask.kind === 'label'
                                      ? s.request.kind === 'label' && s.request.remove
                                        ? 'files.label.remove'
                                        : 'files.label.yes'
                                      : ask.kind === 'join'
                                        ? (s.request.kind === 'same' ||
                                            s.request.kind === 'broader') &&
                                          s.request.remove
                                          ? 'files.join.removeMine'
                                          : ask.how === 'same'
                                            ? 'files.join.sameYes'
                                            : 'files.join.underYes'
                                        : s.plan.review.kind === 'efs.tagReview'
                                          ? TAG_SEND[tagStance(s.plan.review)]
                                          : ask.kind === 'comment'
                                            ? 'files.thread.post'
                                            : ask.kind === 'adopt'
                                              ? ask.back
                                                ? 'files.adopt.backYes'
                                                : 'files.adopt.yes'
                                              : 'review.send',
                      )}${guardReason(refused, t)}</wa-button
                    >`
            }`;
          break;
        }
      }
    }
    return html`<wa-dialog
      class="efs-folder-save"
      label=${label}
      ?open=${open}
      @wa-after-show=${(event: Event) => {
        // The dialog's own show focus runs last: a removal's review still opens on Keep it. But
        // never over a choice the person already made: if they moved to another control in the
        // review while it was still showing (by key or pointer), focus stays where they put it.
        if (event.target !== event.currentTarget) return;
        const phase = this.#phase.get().phase;
        // A Rename opens with its name selected up to the last dot, as file managers do (PM
        // 2026-12-11: the caret sat at the end, nothing selected), unless the person already
        // typed or clicked in it while the dialog was showing.
        if (this.#ask.get()?.kind === 'rename' && phase === 'naming' && !this.#personInput) {
          const input = this.querySelector<HTMLElement & HTMLInputElement>(
            'wa-input.efs-folder-name',
          );
          input?.setSelectionRange(0, renameStemEnd(input.value));
          return;
        }
        if (this.#ask.get()?.kind !== 'remove' || phase !== 'review') return;
        // Theirs only after their own key or pointer inside the dialog: a focus the browser or
        // Web Awesome placed on open (even on Remove) is never a choice, and Keep it takes it.
        const active = document.activeElement;
        const chose =
          this.#personInput &&
          active !== null &&
          active !== event.currentTarget &&
          this.contains(active) &&
          !active.matches('wa-button.efs-folder-keep');
        if (!chose) this.#focusKeep();
      }}
      @keydown=${this.#onInput}
      @pointerdown=${this.#onInput}
      @wa-hide=${(event: Event) => {
        if (event.target !== event.currentTarget) return;
        if (this.#phase.get().phase === 'sending') event.preventDefault();
        else this.#close();
      }}
      @wa-after-hide=${(event: Event) => {
        if (event.target !== event.currentTarget) return;
        const dialog = event.currentTarget as HTMLElement;
        const detail = this.#composing;
        this.#composing = undefined;
        if (!detail) {
          // The dialog gives focus back to what opened it; when that's gone (a removed or moved
          // row, a notice that closed), focus would drop to the page: the Entries pane takes it.
          setTimeout(() => {
            const active = document.activeElement;
            if (active && active !== document.body && !dialog.contains(active)) return;
            this.dispatchEvent(
              new CustomEvent(FOCUS_LOST_EVENT, { bubbles: true, composed: true }),
            );
          });
          return;
        }
        // After the dialog's own focus return (queued just before this event), so the editor's
        // focus on its text is the last word.
        setTimeout(() =>
          this.dispatchEvent(
            new CustomEvent<ComposeDetail>(COMPOSE_EVENT, {
              detail,
              bubbles: true,
              composed: true,
            }),
          ),
        );
      }}
    >
      <p class="wa-visually-hidden efs-folder-said" role="status">${this.#said.get()}</p>
      ${body}
    </wa-dialog>`;
  }
}
