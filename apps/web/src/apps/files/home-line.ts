// The site's home, said at the realm root's Overview (PM 2026-12-11, interim): "This site's home is
// /humanode/.", the path a link to the operator's configured home (efs.config.json `home`, the
// logo's href, passed through unchanged), with "Set by this site, not by the folder." under it.
// Nothing on chain links a shared path to the root yet; root marks (child-mark/1) come with the
// places release (docs/design/shell.md). It reads config only, never the chain, and is never
// counted in the folder's totals. Pure, so when it shows is tested on its own.

import {
  labelParts,
  type VisiblePart,
  type VisibleParts,
  wordParts,
} from '../../ui/visible-text.ts';
import { linkState } from './target.ts';
import { pathParts } from './topic-model.ts';
import { shortId } from './who.ts';

export interface HomeLine {
  /** The configured home, as is: the line's href (the logo's). */
  readonly href: string;
  /** The home as the app shows a place: a shared path's words (`/humanode/`), else its short id. */
  readonly shown: VisibleParts;
}

/**
 * The line, or undefined: no home configured, a home that isn't a realm link (`start` undefined),
 * one the SDK can't read, or the root itself (`#/`, or the root folder's own link; `root` is its
 * record id when the session knows it).
 */
export function homeLine(
  home: string | undefined,
  start: string | undefined,
  root: string | undefined,
): HomeLine | undefined {
  if (!home || start === undefined || start === '') return undefined;
  const l = linkState({ kind: 'realm', realm: { head: '', isDefault: true }, link: start });
  const id = (text: string): VisibleParts => [shortId(text)];
  let shown: VisibleParts | undefined;
  switch (l.status) {
    case 'topic':
      // A place is written with its trailing `/`, as pathShown says a shared path.
      shown = [...pathParts(l.words ?? l.segments), '/'];
      break;
    case 'named': {
      // A name at a path or at the root (`#/Guide`): its parent's words, then the name as written.
      const parts: VisiblePart[] = [];
      for (const word of l.parent?.words ?? []) parts.push('/', ...wordParts(word));
      parts.push('/', ...labelParts(l.name));
      shown = parts;
      break;
    }
    case 'home':
      shown = id(l.address);
      break;
    case 'path':
      shown = [
        shortId(l.link.folder),
        ...l.link.names.flatMap((name) => ['/', ...labelParts(name)]),
      ];
      break;
    case 'target': {
      const subject =
        l.target.kind === 'revision' ? l.target.recordId : (l.target.subject as string);
      if (root !== undefined && subject.toLowerCase() === root.toLowerCase()) return undefined;
      shown = id(subject);
      break;
    }
    default:
      return undefined;
  }
  return { href: home, shown };
}
