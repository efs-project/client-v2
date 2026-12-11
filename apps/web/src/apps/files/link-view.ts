// Which pane a link opens on (also on a phone, where one pane shows at a time). Pure, so the rule
// is tested on its own.

import type { TabDefault } from '../../shell/apps.ts';

export type OpeningView = 'overview' | 'wiki' | 'governance' | 'files' | 'preview';

/** What the folder on screen has a pane for: its poll, its README, neither, or not known yet. */
export type FolderParts = 'pending' | 'poll' | 'readme' | 'plain';

export interface Opening {
  /** A new file is being written here. */
  readonly composing: boolean;
  /** The link's own kind: a tag's or an address's list, a target, or none. */
  readonly link: 'none' | 'topic' | 'home' | 'target' | 'other';
  /** What openObject said a target is; 'pending' until it has. */
  readonly kind: string;
  /** The link is the operator's start link (efs.config.json `home`). */
  readonly atStart: boolean;
  /** What the folder listed has a pane for (its poll first): only the start link asks. */
  readonly parts: FolderParts;
}

/**
 * A link opens on what it names: a folder (an address, a tag) on its Files, a file on its
 * Preview. The operator's start link is the one exception: a folder there opens on its poll
 * (Governance) when it has one, else its README (the Wiki), else its Overview, so its README and
 * poll show first, as the root's do (PM, 2026-12-08: the Humanode start folder opened on its file
 * list, the poll a tab away). Undefined until openObject (and, at the start link, the listing)
 * has said which.
 */
export function openingView(o: Opening): OpeningView | undefined {
  if (o.composing) return 'preview';
  const list = o.link === 'topic' || o.link === 'home' || o.kind === 'folder';
  if (list && !o.atStart) return 'files';
  if (list) {
    if (o.parts === 'pending') return undefined;
    return o.parts === 'poll' ? 'governance' : o.parts === 'readme' ? 'wiki' : 'overview';
  }
  return o.kind === 'pending' ? undefined : 'preview';
}

/**
 * Which tab shows first at a folder (`place`, its key) where its panes share one as tabs, the
 * person having chosen none there (PM 2026-12-11): the Wiki before the Overview when it has a
 * README, also when it has a poll (the poll one tab away; PM 2026-12-10: at 1440 px the folder's
 * themed README sat behind the Overview's tab); else Governance before the Overview when it has a
 * poll; else the Overview, the first. The operator's start folder opens on its poll anyway
 * (openingView). A tab the person chooses there stands while they stay.
 */
export function folderTabs(place: string, readme: boolean, poll: boolean): TabDefault {
  if (readme) return { place, prefer: { view: 'wiki', over: 'overview' } };
  if (poll) return { place, prefer: { view: 'governance', over: 'overview' } };
  return { place };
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
