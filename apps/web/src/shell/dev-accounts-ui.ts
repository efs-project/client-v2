// The dev wallet's own prompt: which dev account (persona) to act as, on the local test chain.
// Called only by the dev wallet (itself loaded on Connect), on Connect or Switch persona. It renders
// a Web Awesome dialog into the page and resolves with the choice, or undefined when closed.
// Startup code on purpose (small, inert until called): see boot/main.ts.

import type { Efs } from '@efs/sdk';
import type { AccountNames } from '../platform/account-names.ts';
import type { DevAccount, DevAccountRole } from '../platform/settings/model.ts';
import { authorsOf } from '../session/lens-everyone.ts';
import { html, nothing, render } from '../ui/element.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import { appIcon } from '../ui/icons.ts';
import { personAvatar } from '../ui/person-element.ts';
import { shortAccount } from './wallet-state.ts';

/**
 * The accounts in this deployment's default Lens, lowercase (`defaultLensPrincipals`, never a
 * position in the persona list): what they name, join or hide, everyone sees.
 */
export function defaultCurators(efs: Efs | undefined): ReadonlySet<string> {
  const out = new Set<string>();
  if (!efs) return out;
  for (const p of authorsOf(efs.lens.default)) {
    const d = efs.lens.displayOf(p);
    if (d.kind !== 'principal') out.add(d.address.toLowerCase());
  }
  return out;
}

/** A role's line under the account (the local demo names each account's role in its config). */
const ROLE_LINE = {
  editor: 'devAccounts.role.editor',
  outside: 'devAccounts.role.outside',
} as const satisfies Record<DevAccountRole, MessageId>;

/** One line under a dev account's name: its class (tests find it by that) and its message. */
export interface DevAccountNote {
  readonly kind: 'efs-dev-deployer' | 'efs-dev-role' | 'efs-dev-curator';
  readonly id: MessageId;
}

/**
 * What the list says under an account, in order: that it deployed the chain (its mark), then its
 * role when its config gives one, else that it is a default curator (what the reader derives).
 * A role replaces the curator line: an editor's role says it already, and an outsider's would
 * contradict it.
 */
export function devAccountNotes(
  a: DevAccount,
  curators: ReadonlySet<string>,
): readonly DevAccountNote[] {
  const notes: DevAccountNote[] = [];
  if (a.deployer) notes.push({ kind: 'efs-dev-deployer', id: 'devAccounts.deployer' });
  if (a.role) notes.push({ kind: 'efs-dev-role', id: ROLE_LINE[a.role] });
  else if (curators.has(a.address.toLowerCase()))
    notes.push({ kind: 'efs-dev-curator', id: 'devAccounts.curator' });
  return notes;
}

/** A dev account's name in the list: the one name lookup's, else the config's own. */
export function devAccountName(a: DevAccount, names: AccountNames): string {
  return names.of(a.address).name ?? a.name;
}

/**
 * The dev accounts as a list of buttons: the Connect dialog's dev section and the Switch persona
 * dialog share it. `current` is marked "in use". An account's role, when its config gives one,
 * says where it stands; otherwise the default curators say what that means. Names come from the
 * one lookup (platform/account-names.ts), as everywhere else.
 */
export function devAccountList(
  t: Translator['t'],
  accounts: readonly DevAccount[],
  current: string | undefined,
  curators: ReadonlySet<string>,
  names: AccountNames,
  pick: (account: DevAccount) => void,
) {
  return html`<ul class="efs-entries efs-dev-account-list" role="list">
    ${accounts.map(
      // The whole card picks the account (James, 2026-12-10): its click handler is the card's, so
      // the address and notes are part of the target. The button inside stays the one control
      // (named by the account alone) for the keyboard and screen readers; its click bubbles here.
      (a) => html`<li class="efs-entry efs-dev-account" @click=${() => pick(a)}>
        <button
          type="button"
          class="efs-entry-open"
          aria-current=${a.address === current ? 'true' : 'false'}
        >
          ${personAvatar(a.address)}
          <span class="efs-entry-name" translate="no">${devAccountName(a, names)}</span>
        </button>
        <span class="efs-entry-meta efs-quiet" translate="no" dir="ltr"
          >${shortAccount(a.address)}${a.address === current ? html` · ${t('devAccounts.current')}` : nothing}</span
        >
        ${devAccountNotes(a, curators).map(
          (n) => html`<p class="efs-quiet ${n.kind}">${t(n.id)}</p>`,
        )}
      </li>`,
    )}
  </ul>`;
}

export function chooseDevAccount(
  translator: Translator,
  accounts: readonly DevAccount[],
  current: string | undefined,
  curators: ReadonlySet<string>,
  names: AccountNames,
): Promise<DevAccount | undefined> {
  const t = translator.t.bind(translator);
  const host = document.createElement('div');
  document.body.append(host);
  return new Promise((resolve) => {
    let chosen: DevAccount | undefined;
    const close = () => {
      const dialog = host.querySelector('wa-dialog') as (HTMLElement & { open: boolean }) | null;
      if (dialog) dialog.open = false;
    };
    render(
      html`<wa-dialog
        class="efs-dev-accounts"
        label=${t('devAccounts.title')}
        open
        @wa-after-hide=${(event: Event) => {
          if (event.target !== event.currentTarget) return;
          render(nothing, host);
          host.remove();
          resolve(chosen);
        }}
      >
        <div class="wa-stack wa-gap-s">
          <wa-callout variant="warning" size="small" class="efs-dev-accounts-only">
            <span slot="icon">${appIcon('triangle-exclamation')}</span>
            <p>${t('devAccounts.only')}</p>
          </wa-callout>
          ${devAccountList(t, accounts, current, curators, names, (a) => {
            chosen = a;
            close();
          })}
        </div>
        <wa-button slot="footer" appearance="outlined" @click=${close}
          >${t('review.cancel')}</wa-button
        >
      </wa-dialog>`,
      host,
    );
  });
}
