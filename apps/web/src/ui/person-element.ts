// <efs-person>: one account as a person, everywhere an address or a person shows (James
// 2026-12-12: "Name shown prominently with a small address underneath maybe. Their icon on the side
// with either their avatar (not built yet) or their address generated icon").
//
// - At the side, Web Awesome's avatar: the caller's `image` when there is one (none today: the seam
//   for real avatars), else the address's generated picture (ui/identicon.ts), drawn inline in the
//   avatar's icon slot, so nothing is fetched and the CSP needs nothing new.
// - The name the app resolved (the one lookup's name, a dev account's label, "You") prominent; the
//   short address small under it, in mono. No name: the short address is the prominent line.
// - A name is a local label, not proof (platform/account-names.ts: a built-in list, a chain's
//   own labels, later ENS and EFS names): two accounts with the same name are told apart by the
//   picture and the short address, so the element never hides both; `inline` hides the address
//   line only, keeping the picture.
// - The whole address: Web Awesome's tooltip on hover or focus of the person, and a
//   wa-copy-button (default and large sizes) that copies it.
// - Its text says both, once: "Hal Finney, address 0x7099…79C8" (the catalog's words between the
//   drawn name and address are visually hidden).
//
// Sizes, by attribute (never by CSS at a call site): `inline` for dense rows (picture and name on
// one line, the address in the tooltip), the default (two lines), `large` (the Selected item's
// "Asked by" and the like). `bare` for a person inside a control (a button, a link): no tooltip and
// no copy button, which would nest interactive content. Where an element can't go (a title, an
// aria string), personText() is the plain form.

import { EfsElement, html, nothing, svg } from './element.ts';
import type { Translator } from './i18n.ts';
import { identicon, SIZE } from './identicon.ts';
import { messageParts } from './message-parts.ts';
import { labelParts, labelText, visible } from './visible-text.ts';
import { tooltip } from './wa/tooltip.ts';

export type PersonSize = 'inline' | 'default' | 'large';

/** "0x7099…79C8": enough to tell accounts apart; the whole one in the tooltip. */
export function shortAddress(address: string): string {
  return address.length > 12 ? `${address.slice(0, 6)}…${address.slice(-4)}` : address;
}

/** The plain form, for a title or an aria string: "Hal Finney · 0x7099…79C8", or the address. */
export function personText(address: string, name: string | undefined): string {
  return name ? `${name} · ${shortAddress(address)}` : shortAddress(address);
}

/** An <efs-person> for a template: the one way call sites make one. */
export function person(o: {
  readonly address: string;
  readonly name?: string | undefined;
  readonly size?: PersonSize;
  readonly bare?: boolean;
  readonly translator: Translator;
}) {
  return html`<efs-person
    .address=${o.address}
    .name=${o.name}
    size=${o.size ?? 'default'}
    ?bare=${o.bare ?? false}
    .translator=${o.translator}
  ></efs-person>`;
}

let ids = 0;
function nextId(): string {
  ids += 1;
  return `efs-person-${ids}`;
}

export class EfsPerson extends EfsElement {
  static override properties = {
    address: {},
    name: {},
    image: {},
    size: { reflect: true },
    bare: { type: Boolean, reflect: true },
    translator: { attribute: false },
  };
  /** The account: an address, or (a contract's principal) its id. Shown in full only on demand. */
  declare address: string;
  /** The name the app resolved for it; none shows the short address in its place. */
  declare name: string | undefined;
  /** A real avatar, when one exists (none is passed today); else the generated picture. */
  declare image: string | undefined;
  declare size: PersonSize;
  declare bare: boolean;
  declare translator: Translator;

  readonly #id = nextId();

  constructor() {
    super();
    this.size = 'default';
    this.bare = false;
  }

  protected override createRenderRoot() {
    return this;
  }

  override render() {
    if (!this.address || !this.translator) return nothing;
    const t = this.translator.t.bind(this.translator);
    const short = shortAddress(this.address);
    const name = this.name?.trim() ? this.name : undefined;
    const lines = this.size === 'inline' ? 'one' : 'two';
    // The words are the catalog's ("{$name}, address {$address}"): the name and the address are
    // drawn where they belong, the words between them are for assistive technology only, so it
    // reads "Hal Finney, address 0x7099…79C8" once. The inline size draws no address line: there
    // it is said, not shown (the picture and the tooltip tell two same names apart).
    const nameLine = html`<span class="efs-person-name" translate="no" dir="auto"
      >${/* safe-text: a name shown by its rule, else a short address */ name ? visible(labelParts(name), t) : short}</span
    >`;
    const addressLine =
      name && lines === 'two'
        ? html`<span class="efs-person-address" translate="no" dir="ltr">${short}</span>`
        : html`<span class="wa-visually-hidden" translate="no" dir="ltr">${short}</span>`;
    const said = name
      ? messageParts(t, 'person.named', {}, { name: nameLine, address: addressLine })
      : messageParts(t, 'person.unnamed', {}, { address: nameLine });
    return html`<span class="efs-person-body wa-cluster wa-flex-nowrap wa-gap-xs" id=${this.#id} data-lines=${lines}
        >${personAvatar(this.address, this.image)}<span class="efs-person-text"
          >${said.map((part) =>
            typeof part === 'string' ? html`<span class="wa-visually-hidden">${part}</span>` : part,
          )}</span
        ></span
      >${
        this.bare
          ? nothing
          : html`${tooltip(
              this.#id,
              html`<span translate="no" dir="ltr" class="efs-person-full">${this.address}</span>`,
            )}${
              this.size === 'inline'
                ? nothing
                : html`<wa-copy-button
                      class="efs-person-copy"
                      value=${this.address}
                      copy-label=${t('person.copy', { who: name ? labelText(name) : short })}
                      success-label=${t('person.copied')}
                      error-label=${t('person.copyFailed')}
                      tooltip="none"
                    ></wa-copy-button>`
            }`
      }`;
  }
}

/**
 * The picture alone (decorative: the words beside it name the account): where a control already
 * says who (a dev account's button), the avatar takes the place of a generic icon.
 */
export function personAvatar(address: string, image?: string) {
  return html`<wa-avatar class="efs-person-avatar" shape="circle" aria-hidden="true" image=${image ?? nothing}
    >${image ? nothing : html`<span slot="icon">${picture(address)}</span>`}</wa-avatar
  >`;
}

/**
 * The generated picture, as SVG cells: one rect per filled cell, crisp edges. No whitespace
 * between its elements: it would be text in the person's textContent.
 */
function picture(address: string) {
  const p = identicon(address);
  const cells = [];
  for (let i = 0; i < p.cells.length; i++) {
    const c = p.cells[i];
    if (!c) continue;
    cells.push(
      svg`<rect x=${i % SIZE} y=${Math.floor(i / SIZE)} width="1" height="1" fill=${c === 1 ? p.color : p.spot}></rect>`,
    );
  }
  return html`<svg
    class="efs-person-picture"
    viewBox="0 0 ${SIZE} ${SIZE}"
    shape-rendering="crispEdges"
    aria-hidden="true"
    focusable="false"
  ><rect width=${SIZE} height=${SIZE} fill=${p.background}></rect>${cells}</svg>`;
}
