// "Add to my view" / "Remove from my view" beside an account the File Browser names (a file row's
// author, a poll's "Who asked", a Versions row): one small button, the shell's view doing the rest
// (AppHost.lens; docs/design/lens-editor.md). None for the person's own account: connected, they
// come first everywhere already.

import type { Efs } from '@efs/sdk';
import type { AppHost } from '../../shell/apps.ts';
import { html, nothing } from '../../ui/element.ts';
import { appIcon } from '../../ui/icons.ts';
import { authorLabel } from './who.ts';

export function lensToggle(host: AppHost, efs: Efs | undefined, principal: string) {
  const list = host.lens.list.get();
  if (!efs || !list) return nothing;
  const p = principal.toLowerCase();
  const a = host.saving.availability.get();
  if (a.status === 'READY' && efs.lens.principalOf(a.account as never).toLowerCase() === p)
    return nothing;
  const inView = list.includes(p);
  const t = host.translator.t.bind(host.translator);
  const name = authorLabel(efs, principal, undefined, host.names.get());
  return html`<wa-button
    size="s"
    appearance="plain"
    class="efs-lens-toggle"
    data-in-view=${inView ? 'yes' : 'no'}
    @click=${() => void (inView ? host.lens.remove(p) : host.lens.add(p))}
    >${appIcon(inView ? 'user-minus' : 'user-plus', t(inView ? 'lens.remove' : 'lens.add', { name }))}</wa-button
  >`;
}
