// The dev wallet's own prompt: which dev account (persona) to act as, on the local test chain.
// Called only by the dev wallet (itself loaded on Connect), on Connect or Switch persona. It renders
// a Web Awesome dialog into the page and resolves with the choice, or undefined when closed.
// Startup code on purpose (small, inert until called): see boot/main.ts.

import type { Efs } from '@efs/sdk';
import type { AccountNames } from '../platform/account-names.ts';
import type { DevAccount, DevAccountRole } from '../platform/settings/model.ts';
import { authorsOf } from '../session/lens-everyone.ts';
import { html, nothing, render } from '../ui/element.ts';
import { help } from '../ui/help.ts';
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

/** A role's tag beside the account (the local demo names each account's role in its config). */
const ROLE_TAG: Readonly<Partial<Record<DevAccountRole, MessageId>>> = {
  editor: 'devAccounts.role.editor',
};

/** One short tag beside a dev account's address: its class (tests find it by that) and message. */
export interface DevAccountNote {
  readonly kind: 'efs-dev-role' | 'efs-dev-curator';
  readonly id: MessageId;
}

/**
 * What the list says about an account, beside its address (James, 2026-12-14: no repeated row
 * text): its role when its config gives one worth a tag (an editor), else that it is a default
 * curator (what the reader derives). An outsider and the deployer get no tag: the absence says
 * it. A role replaces the curator tag, so an outsider is never also called a curator.
 */
export function devAccountNotes(
  a: DevAccount,
  curators: ReadonlySet<string>,
): readonly DevAccountNote[] {
  if (a.role) {
    const id = ROLE_TAG[a.role];
    return id ? [{ kind: 'efs-dev-role', id }] : [];
  }
  return curators.has(a.address.toLowerCase())
    ? [{ kind: 'efs-dev-curator', id: 'devAccounts.curator' }]
    : [];
}

/**
 * The local-chain-only marker (a trust indicator: these accounts sign for anyone on this
 * computer): one compact line, what it means behind the help button. `id` is the help's id.
 */
export function devOnlyMarker(t: Translator['t'], id: string) {
  return html`<p class="efs-dev-only efs-with-help">
    <span class="efs-dev-only-mark">${appIcon('triangle-exclamation')}${t('devAccounts.label')}</span
    >${help(t, id, t('devAccounts.label'), html`<p>${t('devAccounts.only')}</p>`)}
  </p>`;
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
        <span class="efs-entry-meta efs-quiet"
          ><span translate="no" dir="ltr">${shortAccount(a.address)}</span>${
            a.address === current ? html` · ${t('devAccounts.current')}` : nothing
          }${devAccountNotes(a, curators).map(
            (n) => html` · <span class=${n.kind}>${t(n.id)}</span>`,
          )}</span
        >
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
          ${devOnlyMarker(t, 'efs-help-dev-chooser')}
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
