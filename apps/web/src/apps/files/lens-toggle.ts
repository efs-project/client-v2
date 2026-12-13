// "Add to my view" / "Remove from my view" beside an account the File Browser names (a file row's
// author, a poll's "Who asked", a Versions row): one small button, the shell's view doing the rest
// (AppHost.lens; docs/design/lens-editor.md). None for the person's own account: connected, they
// come first everywhere already.

import type { Efs } from '@efs/sdk';
import type { AppHost } from '../../shell/apps.ts';
import { html, nothing } from '../../ui/element.ts';
import { appIcon } from '../../ui/icons.ts';
import { tRich } from '../../ui/rich.ts';
import { labelParts, labelText } from '../../ui/visible-text.ts';
import { tooltip, tooltipId } from '../../ui/wa/tooltip.ts';
import { authorLabel } from './who.ts';

/**
 * The toggle, with a visible tooltip naming the person (James, 2026-12-13: "these icons don't have
 * hover text so I have no idea what they do"). `where` tells this toggle from others by the same
 * author on the page (a row's name, a version's id). A press says what it did, with Undo, in the
 * notifications (AppHost.lens): it changes what the whole page lists.
 */
export function lensToggle(host: AppHost, efs: Efs | undefined, principal: string, where: string) {
  const list = host.lens.list.get();
  if (!efs || !list) return nothing;
  const p = principal.toLowerCase();
  const you = host.saving.readingAccount.get();
  if (you && efs.lens.principalOf(you as never).toLowerCase() === p) return nothing;
  const inView = list.includes(p);
  const t = host.translator.t.bind(host.translator);
  const name = authorLabel(efs, principal, undefined, host.names.get());
  const message = inView ? 'lens.remove' : 'lens.add';
  const label = t(message, { name: labelText(name) });
  const id = tooltipId('lens', where, p);
  return html`<wa-button
      id=${id}
      size="s"
      appearance="plain"
      class="efs-lens-toggle"
      data-in-view=${inView ? 'yes' : 'no'}
      @click=${() => void (inView ? host.lens.remove(p, name) : host.lens.add(p, name))}
      >${appIcon(inView ? 'user-minus' : 'user-plus', label)}</wa-button
    >${tooltip(id, tRich(t, message, { name: labelParts(name) }))}`;
}
