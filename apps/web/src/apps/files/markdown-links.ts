// Which links in a markdown file may be links (markdown-view.ts), shared by the Wiki's README
// and the Preview: https: opens apart; an EFS object or revision link the SDK parses opens in the
// app, in this realm; anything else stays text.

import { parseLink } from '@efs/sdk/links';
import { formatRealmRoute } from '../../boot/route.ts';
import type { AppHost } from '../../shell/apps.ts';
import type { MarkdownLink } from './markdown-view.ts';

export function resolveMarkdownLink(host: AppHost, href: string): MarkdownLink | undefined {
  if (/^https:\/\//i.test(href)) return { kind: 'external', href };
  const location = host.location.get();
  if (location.kind !== 'realm') return undefined;
  // Only explicit object and revision links: other forms the grammar accepts (topic and home
  // paths, which plain words can be) stay text here.
  // No fold: a word is never an object or revision link, so none is needed (and the fold's data
  // isn't loaded for a markdown link).
  const parsed = parseLink(href, { fold: null });
  if (parsed.status !== 'OK') return undefined;
  if (parsed.target.kind !== 'object' && parsed.target.kind !== 'revision') return undefined;
  return {
    kind: 'efs',
    href: formatRealmRoute(location.realm, parsed.canonical),
    open: () => host.openLink(parsed.canonical),
  };
}
