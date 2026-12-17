// Which pane a link opens on (also on a phone, where one pane shows at a time). Pure, so the rule
// is tested on its own.

import type { TabDefault } from '../../shell/apps.ts';

export type OpeningView = 'wiki' | 'files' | 'preview';

/** What the folder on screen has a Wiki for (a README, or a front page chosen by a poll), or not yet known. */
export type FolderParts = 'pending' | 'readme' | 'plain';

export interface Opening {
  /** A new file is being written here. */
  readonly composing: boolean;
  /** The link's own kind: a tag's or an address's list, a target, or none. */
  readonly link: 'none' | 'topic' | 'home' | 'target' | 'other';
  /** What openObject said a target is; 'pending' until it has. */
  readonly kind: string;
  /** The link is the operator's start link (efs.config.json `home`). */
  readonly atStart: boolean;
  /** Whether the folder listed has a Wiki: only the start link asks. */
  readonly parts: FolderParts;
  /**
   * The address is one for Data (view-slot.ts `inData`): it names a Data View (`;governance`), or
   * the person chose that View in Data. The start folder then opens on Data too (issue 146).
   */
  readonly inData?: boolean;
}

/**
 * A link opens on what it names: a folder (an address, a tag) on its Data pane, a file on its
 * Selected item. The operator's start link is the one exception: a folder there opens on its Wiki
 * (its README, or the front page its poll chose) when it has one (PM, 2026-12-08: the start folder
 * opened on its file list), unless the address is one for Data (`inData`). Undefined until
 * openObject (and, at the start link, the listing) has said which.
 */
export function openingView(o: Opening): OpeningView | undefined {
  if (o.composing) return 'preview';
  const list = o.link === 'topic' || o.link === 'home' || o.kind === 'folder';
  if (list && (!o.atStart || o.inData)) return 'files';
  if (list) {
    if (o.parts === 'pending') return undefined;
    return o.parts === 'readme' ? 'wiki' : 'files';
  }
  return o.kind === 'pending' ? undefined : 'preview';
}

/**
 * Which tab shows first at a folder (`place`, its key) where its panes share one as tabs: the
 * first (the Wiki) where it has a front page; with none, Data, the Wiki then being one quiet line
 * (James, 2026-12-12: the Wiki is always there). The person's choice there stands while they stay.
 */
export function folderTabs(place: string, front: boolean): TabDefault {
  return front ? { place } : { place, prefer: { view: 'files', over: 'wiki' } };
}

/**
 * Whether the folder's look changed: its poll chose another winner for the same place (after a
 * vote, or a re-read that found others'). The first winner read at a place is no change.
 */
export function lookChanged(
  was: { readonly place: string; readonly target: string } | undefined,
  now: { readonly place: string; readonly target: string },
): boolean {
  return was !== undefined && was.place === now.place && was.target !== now.target;
}
