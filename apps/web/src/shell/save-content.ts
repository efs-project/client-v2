// What a save sends, as one value: whether a save the SDK held back (ALREADY_ATTEMPTED) is the
// same save again or another save sharing a part with it (save-hold.ts `twinStanding`).
//
// The SDK holds a part back when an earlier attempt of the same publication is open: the same
// actions and bodies (sdk-v2 send.ts inFlightTwin). A part alone says nothing about the rest of
// the save: two edits of one big file that differ only at the end share their first content part,
// and so do two files with the same first 16 KiB. So two saves are the same save only when every
// part is the same publication, in order: compared here by each part's actions (the SDK's own
// `actionsHash`, as the ledger checks them) and bodies, never by the file or a plan id.

import type { ActionData } from '@efs/sdk/actions';

/** A save's content key (hex SHA-256 over its parts); equal keys, the same publications. */
export type SaveContent = string;

/** A part as the SDK records and sends it (SequencePart, SequencePartInput). */
export interface ContentPart {
  readonly actions: readonly ActionData[];
  readonly bodies: readonly string[];
}

/** The SDK's `actionsHash` (loaded lazily by the caller: the SDK's write code isn't startup). */
export type ActionsHash = (actions: readonly ActionData[]) => string;

export async function saveContent(
  parts: readonly ContentPart[],
  actionsHash: ActionsHash,
): Promise<SaveContent> {
  // One line per part: its actions' hash and its bodies (hex, compared case-insensitively, as the
  // SDK compares them). Bodies are hashed with the rest, so the key stays small for a big save.
  const text = parts
    .map(
      (p) =>
        `${actionsHash(p.actions).toLowerCase()} ${p.bodies.map((b) => b.toLowerCase()).join(',')}`,
    )
    .join('\n');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
