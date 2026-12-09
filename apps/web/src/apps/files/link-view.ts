// Which pane a link opens on (also on a phone, where one pane shows at a time). Pure, so the rule
// is tested on its own.

export type OpeningView = 'overview' | 'entries' | 'preview';

export interface Opening {
  /** A new file is being written here. */
  readonly composing: boolean;
  /** The link's own kind: a tag's or an address's list, a target, or none. */
  readonly link: 'none' | 'topic' | 'home' | 'target' | 'other';
  /** What openObject said a target is; 'pending' until it has. */
  readonly kind: string;
  /** The link is the operator's start link (efs.config.json `home`). */
  readonly atStart: boolean;
}

/**
 * A link opens on what it names: a folder (an address, a tag) on its Entries, a file on its
 * Preview. The operator's start link is the one exception: a folder there opens on its Overview,
 * so its README and poll show first, as the root's do (PM, 2026-12-08: the Humanode start folder
 * opened on its file list, the poll a tab away). Undefined until openObject has said which.
 */
export function openingView(o: Opening): OpeningView | undefined {
  if (o.composing) return 'preview';
  const list = o.link === 'topic' || o.link === 'home' || o.kind === 'folder';
  if (list) return o.atStart ? 'overview' : 'entries';
  return o.kind === 'pending' ? undefined : 'preview';
}
