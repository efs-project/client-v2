// Whether a new save of a file must wait for an earlier one, from the saves the banner shows.
// Pure, so the release rule is tested on the SDK's own facts (sdk-v2 #34).
//
// A save that isn't settled holds new saves of what it touches, read from its `effect`: an edit
// holds its file; a folder operation (create, createFolder, move, remove, restore) holds each
// (folder, name) it names, a move both the place it leaves and the place it goes to. An edit and a
// folder operation don't hold each other. A missing, unknown or malformed effect says nothing
// about what it touches, so it holds every save of the account (fail-closed). PARTIAL and NOT_STARTED wait for the
// person (finish or stop). IN_FLIGHT waits for the ledger, and is released once a successful
// ledger read finds the latest block past the part's deadline with the part not committed
// (`pastDeadline`, fail-closed): short of a reorg it can't land then, and a late landing would
// only make the new save be refused as changed. That release is never "proven not saved".

import type { SequenceEffect, SequenceProgress } from '@efs/sdk/actions';
import type { MessageId } from '../ui/i18n.ts';
import type { SaveContent } from './save-content.ts';
import { unsettled } from './saves-state.ts';

export type SaveHold =
  | { readonly kind: 'unsettled' }
  /** At most `minutes` until the deadline, as of chain `block`; unknown before a ledger read. */
  | { readonly kind: 'waiting'; readonly minutes?: number; readonly block?: bigint };

/** One name in one folder: the folder's files-directory/1 record id, and the exact name. */
export interface Place {
  readonly folder: string;
  readonly name: string;
}

export interface SaveHoldInput {
  readonly account: string;
  /** An edit: the file about to be saved (its SubjectId). */
  readonly file?: string;
  /** A folder operation: every (folder, name) it touches (a move: both ends). */
  readonly places?: readonly Place[];
  /** A tag save: every (topic, thing) statement it makes (statementKey), from its review. */
  readonly statements?: readonly string[];
  /** The save a review is continuing: it never holds itself. */
  readonly except?: string | undefined;
}

export type Touches =
  | { readonly kind: 'file'; readonly file: string }
  | { readonly kind: 'places'; readonly keys: ReadonlySet<string> }
  /** Tag statements (and labels and links between tags): one key per (subject, what). */
  | { readonly kind: 'statements'; readonly keys: ReadonlySet<string> }
  | { readonly kind: 'unknown' };

/** One statement's key: a topic (or a home) and what it says about (a thing, or a label). */
export const statementKey = (topic: string, thing: string): string =>
  `${topic.toLowerCase()}\u0000${thing.toLowerCase()}`;

/** A save's statements, or unknown when the effect doesn't name them cleanly. */
function statementsOf(topic: unknown, things: unknown): Touches {
  if (typeof topic !== 'string' || !Array.isArray(things)) return { kind: 'unknown' };
  const keys = new Set<string>();
  for (const thing of things) {
    if (typeof thing !== 'string') return { kind: 'unknown' };
    keys.add(statementKey(topic, thing));
  }
  return { kind: 'statements', keys };
}

/** Folder ids compare case-insensitively (hex); names are exact (files-name/3 is byte-exact). */
export const placeKey = (folder: unknown, name: unknown): string | undefined =>
  typeof folder === 'string' && typeof name === 'string'
    ? `${folder.toLowerCase()}\u0000${name}`
    : undefined;

function keysOf(pairs: readonly (readonly [unknown, unknown])[]): Touches {
  const keys = new Set<string>();
  for (const [folder, name] of pairs) {
    const key = placeKey(folder, name);
    if (key === undefined) return { kind: 'unknown' };
    keys.add(key);
  }
  return keys.size > 0 ? { kind: 'places', keys } : { kind: 'unknown' };
}

/** What an unsettled save touches, from its effect; anything unrecognized is 'unknown'. */
export function touchesOf(effect: SequenceProgress['effect']): Touches {
  const e = (effect ?? {}) as Record<string, unknown>;
  // Every kind the SDK names is placed (a kind it adds fails to compile until it is); a kind from
  // a newer journal than this client knows is unknown at run time, so it never seems disjoint.
  const kind = effect?.kind as SequenceEffect['kind'] | undefined;
  switch (kind) {
    case 'files.edit':
    // Adopting a revision (planAdoptRevision, sdk-v2 b2d7482): one HEAD bind on that file, so it
    // holds new saves of the file as an edit does.
    case 'files.adopt':
      return typeof e.file === 'string'
        ? { kind: 'file', file: e.file.toLowerCase() }
        : { kind: 'unknown' };
    case 'files.create':
    case 'files.createFolder':
      return keysOf([[e.folder, e.name]]);
    case 'files.move':
      return Array.isArray(e.moves)
        ? keysOf(
            (e.moves as Record<string, unknown>[]).flatMap(
              (m) =>
                [
                  [m.folder, m.name],
                  [m.toFolder, m.toName],
                ] as const,
            ),
          )
        : { kind: 'unknown' };
    case 'files.remove':
    case 'files.restore':
    case 'files.unhide':
    case 'files.hide':
    // Hardlinks (planLinkEntries, sdk-v2 1ee625b): one more entry at each (folder, name).
    case 'files.link':
      return Array.isArray(e.entries)
        ? keysOf((e.entries as Record<string, unknown>[]).map((x) => [x.folder, x.name] as const))
        : { kind: 'unknown' };
    // Tag saves (sdk-v2 983d70b): the statements they make, at one topic (or home) each.
    case 'tags.tag':
    case 'tags.deny':
    case 'tags.untag':
      return statementsOf(e.topic, e.targets);
    // Registration only: it makes no statement, so it holds no statement.
    case 'tags.register':
      return { kind: 'statements', keys: new Set() };
    case 'tags.label':
      return typeof e.lang === 'string'
        ? statementsOf(e.subject, [`label:${e.lang}`])
        : { kind: 'unknown' };
    case 'tags.same':
    case 'tags.broader':
      return typeof e.other === 'string'
        ? statementsOf(e.subject, [`${e.kind}:${e.other}`])
        : { kind: 'unknown' };
    // A setting or view at a place (planSetting, sdk-v2 4ba6358): one statement per (place, key),
    // whichever action (publish, release, block). It can't share a key with a label: planSetting
    // refuses names starting `label:`.
    case 'settings.setting':
      return typeof e.place === 'string' && typeof e.key === 'string'
        ? statementsOf(e.place, [`setting:${e.key.toLowerCase()}`])
        : { kind: 'unknown' };
    // Another location for some bytes (planAddLocation): one files-external/1 record. It places
    // no name and moves no HEAD, so it holds only a save publishing that same record.
    case 'files.addLocation':
    // A location withdrawn (planWithdrawLocation, sdk-v2 1ee625b): the same record, so it holds
    // (and is held by) a save adding or withdrawing that record.
    case 'files.withdrawLocation':
      return typeof e.descriptor === 'string'
        ? { kind: 'statements', keys: new Set([`location:${e.descriptor.toLowerCase()}`]) }
        : { kind: 'unknown' };
    // A property statement (SDK 3b5b6e4): keyed on the role id, never on its display name.
    case 'tags.property':
      return typeof e.key === 'string' && typeof e.subject === 'string'
        ? {
            kind: 'statements',
            keys: new Set([`property:${e.subject.toLowerCase()}:${e.key.toLowerCase()}`]),
          }
        : { kind: 'unknown' };
    case undefined:
      return { kind: 'unknown' };
    default: {
      const unplaced: never = kind;
      void unplaced;
      return { kind: 'unknown' };
    }
  }
}

/** Whether two saves certainly touch nothing in common. Anything unknown is not disjoint. */
function disjoint(a: Touches, b: Touches): boolean {
  if (a.kind === 'unknown' || b.kind === 'unknown') return false;
  if (a.kind === 'file' && b.kind === 'file') return a.file !== b.file;
  if (
    (a.kind === 'places' && b.kind === 'places') ||
    (a.kind === 'statements' && b.kind === 'statements')
  ) {
    for (const key of a.keys) if (b.keys.has(key)) return false;
    return true;
  }
  // An edit changes a file's contents; a folder operation changes placements.
  return true;
}

/** What a save about to be sent touches, from its review (unknown when it names nothing). */
function touchesOfInput({ file, places, statements }: SaveHoldInput): Touches {
  return file !== undefined
    ? { kind: 'file', file: file.toLowerCase() }
    : statements !== undefined
      ? { kind: 'statements', keys: new Set(statements.map((k) => k.toLowerCase())) }
      : places !== undefined
        ? keysOf(places.map((x) => [x.folder, x.name] as const))
        : { kind: 'unknown' };
}

export function saveHold(
  saves: readonly SequenceProgress[],
  input: SaveHoldInput,
): { readonly hold?: SaveHold; readonly lapsed: boolean } {
  const { account, except } = input;
  const me = account.toLowerCase();
  const mine = touchesOfInput(input);
  let waiting: { minutes: number; block: bigint } | undefined;
  let waitingUnknown = false;
  let lapsed = false;
  for (const p of saves) {
    if (p.sequenceId === except || !unsettled(p)) continue;
    if (p.account.toLowerCase() !== me) continue;
    if (disjoint(touchesOf(p.effect), mine)) continue;
    if (p.state !== 'IN_FLIGHT') return { hold: { kind: 'unsettled' }, lapsed: false };
    const current = p.current;
    if (current?.pastDeadline === true) {
      lapsed = true;
      continue;
    }
    const deadline = current?.deadline;
    const checked = current?.checkedAt;
    if (deadline === undefined || checked === undefined) {
      waitingUnknown = true;
      continue;
    }
    const minutes = Math.max(1, Math.ceil(Number(deadline - checked.timestamp) / 60));
    if (!waiting || minutes > waiting.minutes) waiting = { minutes, block: checked.blockNumber };
  }
  if (waitingUnknown) return { hold: { kind: 'waiting' }, lapsed: false };
  if (waiting) return { hold: { kind: 'waiting', ...waiting }, lapsed: false };
  return { lapsed };
}

/**
 * Where a held-back save stands against its twin (the earlier attempt the SDK found for one of its
 * parts: the same actions and bodies), from the saves listed (`saves`; undefined while they can't
 * be read) and what each save sends (`content`, save-content.ts):
 * - 'same': the same save again: every part the same publication as the twin's save (both
 *   contents known and equal), or no twin named (the SDK held this very plan, already attempted):
 *   "already being saved";
 * - 'waiting': another save sharing a part with the twin's save (an edit of one big file that
 *   differs only at the end; two files with the same first 16 KiB; one image saved into two
 *   folders), or one whose content isn't known: Send waits until the twin's save is final, or
 *   stopped;
 * - 'settled': the twin's save is final or stopped: this one may be sent again (the same save
 *   again included: what already landed, the chain refuses as changed);
 * - 'unlisted': the twin's save isn't listed (another tab's, one that dropped off, or an attempt
 *   with no save named): unknown, never settled. The caller checks the twin's attempt
 *   (`twinFromReconcile`) and waits meanwhile.
 * Never 'same' because both saves touch one file or place: a different save would then say
 * "already being saved", with no Send even once the earlier one was final.
 */
export type TwinStanding = 'same' | 'waiting' | 'settled' | 'unlisted';

/** What the held save sends, and what each listed save sends (undefined: not known). */
export interface TwinContent {
  readonly mine: SaveContent | undefined;
  of(sequenceId: string): SaveContent | undefined;
}

export function twinStanding(
  twin: { readonly sequenceId?: string; readonly planId?: string } | undefined,
  saves: readonly SequenceProgress[] | undefined,
  content: TwinContent,
): TwinStanding {
  if (twin === undefined) return 'same';
  const id = twin.sequenceId?.toLowerCase();
  if (id === undefined) return 'unlisted';
  if (saves === undefined) return 'waiting';
  const earlier = saves.find((p) => p.sequenceId.toLowerCase() === id);
  if (!earlier) return 'unlisted';
  const settled =
    earlier.state === 'COMPLETE'
      ? earlier.final
      : earlier.state === 'ABANDONED' || earlier.state === 'NOT_STARTED';
  if (settled) return 'settled';
  const theirs = content.of(earlier.sequenceId);
  return content.mine !== undefined && theirs !== undefined && theirs === content.mine
    ? 'same'
    : 'waiting';
}

/** What a held-back save says, by its standing (`localChain`: this computer's test chain). */
export function heldMessage(standing: TwinStanding, localChain: boolean): MessageId {
  switch (standing) {
    case 'same':
      return 'save.held';
    case 'waiting':
    case 'unlisted':
      return localChain ? 'save.heldSameBytesLocal' : 'save.heldSameBytes';
    case 'settled':
      return 'save.heldSettled';
  }
}

/**
 * An unlisted twin, decided by its attempt (`writer.reconcile(planId)`): final or proven not
 * committed lets this save go; anything else (committed but not final, unknown) waits.
 */
export function twinFromReconcile(r: {
  readonly outcome: 'COMMITTED' | 'NOT_COMMITTED_PROVEN' | 'UNKNOWN';
  readonly final?: boolean;
}): 'settled' | 'waiting' {
  return r.outcome === 'NOT_COMMITTED_PROVEN' || (r.outcome === 'COMMITTED' && r.final === true)
    ? 'settled'
    : 'waiting';
}
