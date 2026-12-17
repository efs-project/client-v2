// The header's community links: where to find EFS on Discord, X and GitHub. Fixed addresses in
// the app's own code (not configuration, not on chain). Opening one is the person's own navigation
// to that site, in a new tab, never a request the app makes: no referrer goes with it (the page's
// `no-referrer` policy, and `noreferrer` here), and the new tab gets no handle on this one
// (`noopener`).
//
// Two forms, both always in the header (app.css chooses by the header's width, so nothing here
// measures): where the header has room, an icon link each; narrower, one Community button whose
// menu lists the three, each with its icon and name.

import { html } from '../ui/element.ts';
import type { MessageId, Translator } from '../ui/i18n.ts';
import { appIcon } from '../ui/icons.ts';
import type { AppIcon } from '../ui/wa/icon-ids.ts';
import { tooltip } from '../ui/wa/tooltip.ts';

export interface CommunityLink {
  readonly id: 'discord' | 'x' | 'github';
  readonly href: string;
  readonly icon: AppIcon;
  /** The link's name ("EFS on Discord"): its accessible name, tooltip and menu item. */
  readonly name: MessageId;
}

/** In the order shown: Discord, X, GitHub. */
export const COMMUNITY_LINKS: readonly CommunityLink[] = [
  {
    id: 'discord',
    href: 'https://discord.gg/yREVdeC5U5',
    icon: 'discord',
    name: 'shell.community.discord',
  },
  { id: 'x', href: 'https://x.com/efs_project', icon: 'x-twitter', name: 'shell.community.x' },
  {
    id: 'github',
    href: 'https://github.com/efs-project',
    icon: 'github',
    name: 'shell.community.github',
  },
];

/** A new tab, with no referrer and no handle back on this page. */
export const COMMUNITY_TARGET = '_blank';
export const COMMUNITY_REL = 'noopener noreferrer';

const MENU_ID = 'efs-community-menu-button';

/** Both forms of the links, for the header's end cluster (app.css shows one). */
export function communityLinks(translator: Translator) {
  const t = translator.t.bind(translator);
  return html`<span class="wa-cluster wa-gap-3xs efs-community-links"
      >${COMMUNITY_LINKS.map((link) => {
        const id = `efs-community-${link.id}`;
        return html`<wa-button
            id=${id}
            appearance="plain"
            size="s"
            class="efs-community-link"
            data-community=${link.id}
            href=${link.href}
            target=${COMMUNITY_TARGET}
            rel=${COMMUNITY_REL}
            >${appIcon(link.icon, t(link.name))}</wa-button
          >${tooltip(id, t(link.name), 'bottom')}`;
      })}</span
    ><wa-dropdown class="efs-community-menu" placement="bottom-end"
      ><wa-button
        slot="trigger"
        id=${MENU_ID}
        appearance="plain"
        class="efs-community-menu-button"
        >${appIcon('users', t('shell.community.menu'))}</wa-button
      >${COMMUNITY_LINKS.map(
        (link) =>
          html`<wa-dropdown-item
            data-community=${link.id}
            href=${link.href}
            target=${COMMUNITY_TARGET}
            rel=${COMMUNITY_REL}
            ><span slot="icon">${appIcon(link.icon)}</span>${t(link.name)}</wa-dropdown-item
          >`,
      )}</wa-dropdown
    >${tooltip(MENU_ID, t('shell.community.menu'), 'bottom')}`;
}
