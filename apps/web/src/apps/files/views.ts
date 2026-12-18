// The File Browser's location bar (the path bar): at rest, a breadcrumb of the place on screen
// (each segment a link; the middle ones collapse into a "…" menu where the bar is narrow), Copy
// link and an edit button; editing, the place's link as text, with Go. Under it, whether the
// link's Lens is the sender's suggested view. A typed link is checked by the SDK's parser
// (path-bar.ts) before anything opens. The Entries pane is listing.ts, the navigation pane (the
// folder tree) tree.ts, the Overview overview.ts.

import { link } from '@efs/sdk/links';
import { formatRealmRoute, formatSharedRoute } from '../../boot/route.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import { help } from '../../ui/help.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { tRich } from '../../ui/rich.ts';
import { labelParts, visible } from '../../ui/visible-text.ts';
import { tooltip } from '../../ui/wa/tooltip.ts';
import { shortId } from './editor.ts';
import type { TrailName, TrailTop } from './folder-trail.ts';
import { type TrailState, walkFor } from './folder-trail-state.ts';
import type { FolderNav } from './navigation.ts';
import { type TypedLink, typedLink } from './path-bar.ts';
import {
  linkState,
  placeLink,
  type SuggestionLimit,
  suggestionLimits,
  withoutLens,
} from './target.ts';
import type { PlaceLink } from './topic.ts';
import { wordShown } from './topic-model.ts';
import { authorLabel } from './who.ts';

export type FilesViewKind = 'location';

/**
 * Breadcrumbs longer than this collapse their middle into a "…" menu (never drop a folder),
 * keeping the first and the last two; where the bar is narrow (NARROW_REM), all but the first
 * and the last.
 */
const BREADCRUMB_MAX = 4;
/** Narrower than this, the bar shows only the first and last crumbs, with "…" between. */
const NARROW_REM = 30;

/** The edit state: the text the input opened with, and what the last Go said about it. */
interface Editing {
  readonly text: string;
  readonly error?: Extract<TypedLink, { kind: 'invalid' }>['why'];
  /** Opened because Copy link failed: the link is selected here to copy by hand. */
  readonly copyFailed?: true;
}

const INVALID = {
  empty: 'files.location.empty',
  'not-link': 'files.location.invalid',
  'too-long': 'files.location.tooLong',
} as const;

/** Each limit of a link's suggested view (target.ts suggestionLimits): its line, and its help. */
const LIMIT_WORDS: Readonly<Record<SuggestionLimit, readonly [MessageId, MessageId]>> = {
  'everyone-alone': ['files.lens.everyoneAlone', 'files.lens.everyoneAloneHelp'],
  'everyone-left-out': ['files.lens.everyoneLeftOut', 'files.lens.everyoneLeftOutHelp'],
  'entries-yours': ['files.lens.entriesYours', 'files.lens.entriesYoursHelp'],
};

/** A plain click: one a modifier or another button doesn't send to a new tab or window. */
const plainClick = (e: MouseEvent): boolean =>
  e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;

interface WaInput extends HTMLElement {
  value: string;
  select(): void;
  setCustomValidity(message: string): void;
  readonly updateComplete: Promise<unknown>;
}

/** One crumb. Its place in the bar is its index. */
interface Crumb {
  /** Text, or a tag word with its hidden code points as pills (ui/visible-text.ts). */
  readonly name: unknown;
  /** A data value (a name, an id): shown as written, untranslated. */
  readonly data: boolean;
  readonly go: (() => void) | undefined;
  /** The link `go` opens (the SDK's), for the crumb's href: a real link, to open in a new tab. */
  readonly link?: string;
  /** Whose name it is, when it isn't the reader's own (a walked folder's name). */
  readonly by?: string;
  /** A walked name an older entry could still outrank: shown with "?", not as final. */
  readonly unsettled?: boolean;
  /** What's above the walked path, in words, for a crumb that stands for it. */
  readonly above?: { readonly hidden: string; readonly icon?: 'rotate-right' };
  /** The drive's root: named by its network, with the drive menu beside it. */
  readonly drive?: true;
}

export class EfsFilesView extends EfsElement {
  static override properties = {
    kind: { attribute: false },
    host: { attribute: false },
    nav: { attribute: false },
    place: { attribute: false },
    trail: { attribute: false },
    object: { attribute: false },
  };
  declare kind: FilesViewKind;
  declare host: AppHost;
  declare nav: FolderNav;
  /** A tag or an address shown in Entries: the bar names it instead of the folder trail. */
  declare place: { get(): PlaceLink | undefined } | undefined;
  /** The path above a folder opened by its link (folder-trail-state.ts). */
  declare trail: TrailState | undefined;
  /** What the route's link resolved to: whether an object link is a folder (its entries). */
  declare object: { readonly kind: { get(): { readonly status: string } } } | undefined;

  /** The edit state; undefined at rest. */
  #editing = state<Editing | undefined>(undefined);

  /** Whether the bar is narrower than NARROW_REM: then every middle crumb folds into "…". */
  #narrow = state(false);
  #observer: ResizeObserver | undefined;

  override connectedCallback(): void {
    super.connectedCallback();
    // The bar's own width, not the window's: the drawer button beside it and the page's gutters
    // take their share. Folding changes only the bar's height, so this never feeds back.
    this.#observer = new ResizeObserver(([entry]) => {
      const width = entry?.contentBoxSize[0]?.inlineSize ?? 0;
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      this.#narrow.set(width > 0 && width < NARROW_REM * rem);
    });
    this.#observer.observe(this);
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#observer?.disconnect();
    this.#observer = undefined;
  }

  protected override createRenderRoot() {
    return this;
  }

  /** The link of the root (0) or a folder on the trail. */
  #depthLink(depth: number): string {
    const folder = depth > 0 ? this.nav.path.get()[depth - 1]?.folder : undefined;
    return folder ? link({ kind: 'object', subject: folder.directory as never }) : '';
  }

  /** Back to the root (0) or a folder on the trail, by its link: the URL always says where. */
  #go(depth: number): void {
    const to = this.#depthLink(depth);
    this.nav.back(depth);
    this.host.openLink(to);
  }

  /** A tag's words (each opens its own tag), or an address. The first crumb says which it is. */
  #placeCrumbs(place: PlaceLink) {
    const t = this.host.translator.t.bind(this.host.translator);
    if (place.status === 'home') {
      return [
        { name: t('files.home.mark'), depth: 0, data: false, go: undefined },
        { name: shortId(place.address), depth: 1, data: true, go: undefined },
      ];
    }
    // A tag that is also a shared path (its folded words) is a place: its crumbs are the path's
    // words, each prefix opening its own path, never "Tag" (PM 2026-12-09).
    const mark = place.words
      ? []
      : [{ name: t('files.topic.mark'), depth: 0, data: false, go: undefined }];
    return [
      ...mark,
      ...place.segments.map((word, i) => ({
        name: visible(wordShown(word), t),
        depth: i + 1,
        data: true,
        link: placeLink(place.segments.slice(0, i + 1)),
        go: () => {
          // The place's words, already folded by the SDK's parse: its link, with the trailing `/`.
          const words = place.segments.slice(0, i + 1);
          try {
            this.host.openLink(placeLink(words));
          } catch (error) {
            console.error(error);
          }
        },
      })),
    ];
  }

  /** "named by …" for a walked name that isn't the reader's own. */
  #by(named: TrailName | undefined): string | undefined {
    if (!named?.by) return undefined;
    return authorLabel(
      verifiedEfs(this.host.reader.get()),
      named.by,
      undefined,
      this.host.names.get(),
    );
  }

  /** The crumb standing for what's above a walked path, when the walk didn't reach the root. */
  #aboveCrumb(top: TrailTop): Crumb | undefined {
    const t = this.host.translator.t.bind(this.host.translator);
    switch (top.kind) {
      case 'root':
      case 'home':
        return undefined;
      case 'unknown':
        return {
          name: '…',
          data: false,
          go: undefined,
          above: { hidden: t('files.location.above') },
        };
      case 'elsewhere':
        return {
          name: '…',
          data: false,
          go: undefined,
          above: { hidden: t('files.location.elsewhere') },
        };
      case 'loop':
        return {
          name: t('files.location.loop'),
          data: false,
          go: undefined,
          above: { hidden: t('files.location.loopHidden') },
        };
      case 'failed':
        return {
          name: '…',
          data: false,
          go: () => this.trail?.retry(),
          above: { hidden: t('files.location.failed'), icon: 'rotate-right' },
        };
    }
  }

  /** The bar's folder crumbs: the trail's start, a walked path above it, then the trail. */
  #folderCrumbs(): Crumb[] {
    const t = this.host.translator.t.bind(this.host.translator);
    const path = this.nav.path.get();
    const base = this.nav.base.get();
    // A folder opened by its link (no trail): the walk up from it, as far as it went.
    const walked = walkFor(this.nav, this.trail);
    const crumbs: Crumb[] = [];
    const top = walked?.top;
    if (base?.kind === 'path') {
      // A shared path: its words, each opening its own path (the SDK builds the link).
      base.words.forEach((_, i) => {
        const words = base.words.slice(0, i + 1);
        crumbs.push({
          name: visible(wordShown(words[i] ?? ''), t),
          data: true,
          link: placeLink(words),
          go: () => {
            this.nav.back(0);
            this.host.openLink(placeLink(words));
          },
        });
      });
    } else if (base) {
      crumbs.push({
        name: shortId(base.address),
        data: true,
        link: link({ kind: 'home', address: base.address, names: [] }),
        go: () => {
          this.nav.back(0);
          this.host.openLink(link({ kind: 'home', address: base.address, names: [] }));
        },
      });
    } else if (top?.kind === 'home') {
      // The walk ended at an address: the trail starts there (its link reads its owner).
      const address = top.address;
      crumbs.push({
        name: shortId(address),
        data: true,
        link: link({ kind: 'home', address: address as never, names: [] }),
        go: () => this.host.openLink(link({ kind: 'home', address: address as never, names: [] })),
      });
    } else {
      // The root: the drive in view, named by its network's label.
      const drive = this.host.drives.get().find((d) => d.inView);
      crumbs.push({
        name: drive ? visible(labelParts(drive.label), t) : t('files.location.root'),
        data: drive !== undefined,
        link: this.#depthLink(0),
        go: () => this.#go(0),
        drive: true,
      });
    }
    if (walked) {
      const above = top ? this.#aboveCrumb(top) : undefined;
      if (above) crumbs.push(above);
      // The walked folders above the one on screen: each opens by its link (and walks from there).
      for (const f of walked.folders.slice(0, -1)) {
        const directory = f.folder.directory;
        const by = this.#by(f.name);
        crumbs.push({
          name: f.name ? visible(labelParts(f.name.text), t) : shortId(directory),
          data: true,
          link: link({ kind: 'object', subject: directory as never }),
          go: () => this.host.openLink(link({ kind: 'object', subject: directory as never })),
          ...(by ? { by } : {}),
          ...(f.name && !f.name.settled ? { unsettled: true } : {}),
        });
      }
    }
    path.forEach((step, i) => {
      // The folder opened by its link: its walked name, else its short id (names belong to its parent).
      const named = i === 0 && walked ? walked.folders.at(-1)?.name : step.named;
      const by = this.#by(named);
      crumbs.push({
        name: visible(labelParts((step.name || named?.text) ?? shortId(step.folder.directory)), t),
        data: true,
        link: this.#depthLink(i + 1),
        go: () => this.#go(i + 1),
        ...(by ? { by } : {}),
        ...(named && !named.settled ? { unsettled: true } : {}),
      });
    });
    return crumbs;
  }

  #breadcrumb() {
    const t = this.host.translator.t.bind(this.host.translator);
    const place = this.place?.get();
    const crumbs: Crumb[] = place
      ? this.#placeCrumbs(place).map((c) => ({
          name: c.name,
          data: c.data,
          go: c.go,
          ...('link' in c ? { link: c.link } : {}),
        }))
      : this.#folderCrumbs();
    const last = crumbs.length - 1;
    const label = (c: Crumb, at: number) => {
      const marks = html`${
        c.unsettled
          ? html`<span class="efs-crumb-unsettled" aria-hidden="true">?</span
            ><span class="wa-visually-hidden">${t('files.location.unsettled')}</span>`
          : nothing
      }${
        c.by
          ? at === last
            ? html` <span class="efs-crumb-by">${tRich(t, 'files.location.namedBy', { author: labelParts(c.by) })}</span>`
            : html`<span class="wa-visually-hidden">${tRich(t, 'files.location.namedBy', { author: labelParts(c.by) })}</span>`
          : nothing
      }`;
      if (c.above) {
        // "…" is said in words; a word ("Loop") stays in the name, with the words after it.
        return html`${c.above.icon ? appIcon(c.above.icon) : nothing}<span
            aria-hidden=${c.name === '…' ? 'true' : nothing}
            >${c.name}</span
          ><span class="wa-visually-hidden"> ${c.above.hidden}</span>`;
      }
      return html`<span translate=${c.data ? 'no' : nothing} dir=${c.data ? 'auto' : nothing}
          >${/* safe-text: shown parts or our own words, set where the crumb is made */ c.name}</span
        >${marks}`;
    };
    // The last crumb is the place on screen (wa-breadcrumb marks it aria-current="page"). Each
    // crumb with a link is a link (its href the route, so it opens in a new tab too); a plain
    // click goes through the crumb's own `go`, which also moves the trail. The drive menu in the
    // root crumb's end slot is its own: its clicks are never the crumb's.
    const location = this.host.location.get();
    const href = (to: string | undefined) =>
      to !== undefined && location.kind === 'realm'
        ? formatRealmRoute(location.realm, to)
        : nothing;
    const fromMenu = (e: Event) =>
      e.composedPath().some((n) => n instanceof Element && n.localName === 'wa-dropdown');
    const item = (c: Crumb, at: number) => {
      if (at === last) {
        return html`<wa-breadcrumb-item
          href=${href(this.#shownLink())}
          @click=${(e: MouseEvent) => {
            // The place already on screen: nothing to open.
            if (!fromMenu(e) && plainClick(e)) e.preventDefault();
          }}
          >${label(c, at)}${this.#driveMenu(c)}</wa-breadcrumb-item
        >`;
      }
      if (c.go) {
        return html`<wa-breadcrumb-item
          class=${c.above ? 'efs-crumb-above efs-crumb-retry' : nothing}
          href=${href(c.link)}
          @click=${(e: MouseEvent) => {
            if (fromMenu(e) || !plainClick(e)) return;
            e.preventDefault();
            c.go?.();
          }}
          >${label(c, at)}${this.#driveMenu(c)}</wa-breadcrumb-item
        >`;
      }
      // Words, not a place to go ("…", "Loop"): a wa-breadcrumb-item renders its label as a
      // button, so the words go in its start slot and the empty button is hidden (app.css):
      // nothing announces a button that does nothing.
      return html`<wa-breadcrumb-item class="efs-crumb-above efs-crumb-text"
        ><span slot="start" class="efs-crumb-words">${label(c, at)}</span></wa-breadcrumb-item
      >`;
    };
    // What folds into "…" (never dropped: the menu lists them): where the bar is narrow, every
    // crumb between the first and the last; else, on a long path, all but the first and last two.
    const narrow = this.#narrow.get();
    const fold =
      narrow && crumbs.length > 2
        ? { from: 1, to: last }
        : crumbs.length > BREADCRUMB_MAX
          ? { from: 1, to: last - 1 }
          : undefined;
    if (!fold) {
      return html`<wa-breadcrumb label=${t('files.location.path')}>
        ${crumbs.map(item)}
      </wa-breadcrumb>`;
    }
    return html`<wa-breadcrumb label=${t('files.location.path')}>
      ${item(crumbs[0] as Crumb, 0)}${this.#more(crumbs, fold.from, fold.to)}
      ${crumbs.slice(fold.to).map((c, i) => item(c, fold.to + i))}
    </wa-breadcrumb>`;
  }

  /**
   * "…": the crumbs folded away, as a menu (Web Awesome's breadcrumb dropdown), each opening its
   * place. A menu option says it all in text: the name, "?" if not settled, and whose name it is.
   */
  #more(crumbs: readonly Crumb[], from: number, to: number) {
    const t = this.host.translator.t.bind(this.host.translator);
    const option = (c: Crumb) =>
      c.above
        ? c.above.hidden
        : html`${c.name}${c.unsettled ? '?' : ''}${
            c.by ? html` (${tRich(t, 'files.location.namedBy', { author: labelParts(c.by) })})` : ''
          }`;
    return html`<wa-breadcrumb-item class="efs-crumb-more">
      <wa-dropdown
        @wa-select=${(e: CustomEvent<{ item: Element }>) => {
          const at = Number((e.detail.item as HTMLElement & { value?: string }).value);
          if (Number.isInteger(at)) crumbs[at]?.go?.();
        }}
      >
        <wa-button
          slot="trigger"
          id="efs-crumb-more-button"
          size="s"
          appearance="plain"
          class="efs-crumb-more-button"
          >${appIcon('ellipsis', t('files.location.more'))}</wa-button
        >${tooltip('efs-crumb-more-button', t('files.location.more'), 'bottom')}
        ${crumbs.slice(from, to).map(
          (c, i) =>
            html`<wa-dropdown-item value=${String(from + i)} ?disabled=${!c.go}
              ><span translate=${c.above ? nothing : 'no'} dir="auto"
                >${/* safe-text: shown parts or our own words (option) */ option(c)}</span
              ></wa-dropdown-item
            >`,
        )}
      </wa-dropdown>
    </wa-breadcrumb-item>`;
  }

  /**
   * The drive menu, beside the root crumb when the site sets up more than one network: each drive
   * by its label, the open one marked; choosing one opens its root (the shell builds its route).
   */
  #driveMenu(c: Crumb) {
    const drives = this.host.drives.get();
    if (!c.drive || drives.length < 2) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    return html`<wa-dropdown
      slot="end"
      class="efs-drive-menu"
      @wa-select=${(e: CustomEvent<{ item: Element }>) => {
        const id = (e.detail.item as HTMLElement & { value?: string }).value;
        if (id) this.host.openDrive(id);
      }}
    >
      <wa-button slot="trigger" size="s" appearance="plain" with-caret class="efs-drive-menu-button"
        ><span class="wa-visually-hidden">${t('files.drives.menu')}</span></wa-button
      >
      ${drives.map(
        (d) =>
          html`<wa-dropdown-item value=${d.id} class="efs-drive-option"
            ><span slot="icon">${appIcon(d.inView ? 'circle-check' : 'hard-drive')}</span
            ><span translate="no" dir="auto">${visible(labelParts(d.label), t)}</span>${
              d.inView
                ? html`<span class="wa-visually-hidden"> ${t('files.drives.inView')}</span>`
                : nothing
            }</wa-dropdown-item
          >`,
      )}
    </wa-dropdown>`;
  }

  /**
   * A link that carries a Lens says so on every view: it is the sender's suggested view, read for
   * this link only (never stored), with the way back to the reader's own. Where some of it isn't
   * applied (at a shared path, the everyone token, a listing), the line under it says so, and its
   * help says where the limit is (issue 123). Where it applies as written, nothing more is said.
   */
  #suggested() {
    const location = this.host.location.get();
    // No network to read with (none set up, or one this site doesn't): nothing to suggest.
    if (location.kind !== 'realm' || !('network' in this.host.network.get())) return nothing;
    const mine = withoutLens(location.link);
    if (mine === undefined) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    // At a shared path a suggested view isn't applied yet (PM 2026-12-09): a name there is looked
    // up, opened and listed in the reader's own view, and the page says so, with no link carrying
    // the `@`. A place's tag lists still read in it, as before; its named entries don't.
    const l = linkState(location);
    if (l.status === 'named') {
      return html`<p class="wa-cluster wa-gap-2xs efs-quiet efs-suggested-not-applied">
        ${appIcon('circle-info')}<span>${t('files.lens.notAtPaths')}</span>
      </p>`;
    }
    const limits = suggestionLimits(l, this.object?.kind.get().status ?? 'none');
    // Everyone alone: nothing of the suggestion is read (this app's limit), so this is the
    // reader's own view, said in place of "The sender's suggested view".
    if (limits.includes('everyone-alone')) return this.#limit('everyone-alone', t);
    return html`<p class="wa-cluster wa-gap-2xs efs-quiet efs-suggested-view">
        ${appIcon('circle-info')}<span>${t('files.lens.suggested')}</span>
        <a href=${formatRealmRoute(location.realm, mine)}>${t('files.lens.useMine')}</a>
      </p>
      ${
        l.status === 'topic' && l.words
          ? html`<p class="wa-cluster wa-gap-2xs efs-quiet efs-suggested-not-applied">
              ${appIcon('circle-info')}<span>${t('files.lens.notAtPathEntries')}</span>
            </p>`
          : nothing
      }${limits.map((limit) => this.#limit(limit, t))}`;
  }

  /** One limit of a link's suggested view: what is read instead, and, behind help, why. */
  #limit(limit: SuggestionLimit, t: Translator['t']) {
    const [said, why] = LIMIT_WORDS[limit];
    return html`<p
      class="wa-cluster wa-gap-2xs efs-quiet efs-suggested-not-applied"
      data-limit=${limit}
    >
      ${appIcon('circle-info')}<span
        >${t(said)}
        ${help(t, `efs-help-lens-${limit}`, t('files.lens.limitAbout'), html`<p>${t(why)}</p>`)}</span
      >
    </p>`;
  }

  /**
   * The place's link as it is shared: the address of what is open, always with its chain head
   * (`#sep/…`, else the chain number), so it opens on the same chain for anyone, whatever their
   * default network. The address bar leaves the head out on the reader's own default; a copy never
   * does. Undefined with no network to read with (none set up, or one this site doesn't).
   */
  #sharedLink(): string | undefined {
    const location = this.host.location.get();
    const shown = this.#shownLink();
    if (location.kind !== 'realm' || shown === undefined) return undefined;
    if (!('network' in this.host.network.get())) return undefined;
    return new URL(formatSharedRoute(location.realm, shown), window.location.href).href;
  }

  /**
   * The link of what the reader sees (undefined outside a realm link): at a name link with `@`
   * the suggestion isn't applied (the page says so), so no link the bar writes carries it; a place
   * link keeps it, its tag lists read in it (PM ruling).
   */
  #shownLink(): string | undefined {
    const location = this.host.location.get();
    if (location.kind !== 'realm') return undefined;
    return linkState(location).status === 'named'
      ? (withoutLens(location.link) ?? location.link)
      : location.link;
  }

  /** The bar at rest: the breadcrumb, Copy link and the edit button. */
  #atRest() {
    const t = this.host.translator.t.bind(this.host.translator);
    const shared = this.#sharedLink();
    // A click on the bar's empty area (not a crumb or a menu) edits the link, as in a file manager.
    const onEmpty = (e: MouseEvent) => {
      const target = e.target as Element;
      if (target === e.currentTarget || target.localName === 'wa-breadcrumb') this.#edit();
    };
    return html`<div class="efs-pathbar-crumbs" @click=${onEmpty}>${this.#breadcrumb()}</div>
      ${
        // No built-in tooltip: it names the button by aria-labelledby, which left it unnamed in
        // Chromium (3.15). The icon turns to a check, and the outcome is announced.
        shared === undefined
          ? nothing
          : html`<wa-copy-button
              class="efs-copy-link"
              value=${shared}
              copy-label=${t('files.location.copyLink')}
              success-label=${t('files.location.linkCopied')}
              error-label=${t('files.location.linkCopyFailed')}
              tooltip="none"
              @wa-error=${() => this.#edit({ copyFailed: true })}
            ></wa-copy-button>`
      }
      <wa-button
        size="s"
        appearance="plain"
        id="efs-pathbar-edit"
        class="efs-pathbar-edit"
        @click=${() => this.#edit()}
        >${appIcon('pencil', t('files.location.edit'))}</wa-button
      >
      ${tooltip('efs-pathbar-edit', t('files.location.edit'), 'bottom')}`;
  }

  /** The bar editing: the link as text, Go (or Enter); Escape or leaving it goes back. */
  #editor(editing: Editing) {
    const t = this.host.translator.t.bind(this.host.translator);
    const hint = editing.error
      ? html`<span slot="hint" class="efs-pathbar-error" role="alert">${t(INVALID[editing.error])}</span>`
      : editing.copyFailed
        ? html`<span slot="hint">${t('files.location.copyFailedNote')}</span>`
        : nothing;
    return html`<form
      class="efs-pathbar-form"
      novalidate
      @submit=${(e: Event) => this.#submit(e)}
      @keydown=${(e: KeyboardEvent) => {
        if (e.key !== 'Escape' || e.isComposing) return;
        e.preventDefault();
        e.stopPropagation();
        this.#cancel(true);
      }}
      @focusout=${() => this.#leftEditor()}
    >
      <wa-input
        class="efs-pathbar-input"
        size="s"
        label=${t('files.location.editLabel')}
        .value=${editing.text}
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        enterkeyhint="go"
        inputmode="url"
        translate="no"
        dir="ltr"
        @input=${() => {
          if (!this.#editing.get()?.error) return;
          this.#input()?.setCustomValidity('');
          this.#editing.set({ text: this.#input()?.value ?? '' });
        }}
        >${hint}</wa-input
      >
      <wa-button
        type="submit"
        size="s"
        variant="brand"
        class="efs-pathbar-go"
        @pointerdown=${(e: PointerEvent) => {
          // Keeps the input focused (a press on Go is no blur: some browsers never focus a button).
          e.preventDefault();
        }}
        >${t('files.location.go')}<span slot="end">${appIcon('arrow-right')}</span></wa-button
      >
    </form>`;
  }

  #input(): WaInput | null {
    return this.querySelector<WaInput>('wa-input.efs-pathbar-input');
  }

  /** Edits the link: the place's own, selected (a Copy that failed leaves it there to copy). */
  #edit(o: { readonly copyFailed?: true } = {}): void {
    if (this.#editing.get()) return;
    this.#editing.set({ text: this.#sharedLink() ?? window.location.href, ...o });
    void this.#focusInput();
  }

  async #focusInput(): Promise<void> {
    await this.updateComplete;
    const input = this.#input();
    if (!input) return;
    await input.updateComplete;
    input.focus();
    input.select();
  }

  /** Back to the breadcrumb, opening nothing; Escape gives focus back to the edit button. */
  #cancel(refocus: boolean): void {
    if (!this.#editing.get()) return;
    this.#editing.set(undefined);
    if (refocus) void this.#focusEdit();
  }

  async #focusEdit(): Promise<void> {
    await this.updateComplete;
    this.querySelector<HTMLElement>('wa-button.efs-pathbar-edit')?.focus();
  }

  /**
   * Focus left the editor: back to the breadcrumb once it's gone for good (never while the
   * window itself is in the background: a person switching windows to copy something comes back).
   */
  #leftEditor(): void {
    setTimeout(() => {
      if (!this.#editing.get() || !document.hasFocus()) return;
      if (this.querySelector('form.efs-pathbar-form')?.matches(':focus-within')) return;
      this.#cancel(false);
    });
  }

  /** Go: the typed link, checked first; one that isn't a link says so and keeps the text. */
  #submit(e: Event): void {
    e.preventDefault();
    const input = this.#input();
    const text = input?.value ?? '';
    const location = this.host.location.get();
    const typed = typedLink(
      text,
      location.kind === 'realm' ? location.realm : undefined,
      window.location.href,
    );
    if (typed.kind === 'invalid') {
      const t = this.host.translator.t.bind(this.host.translator);
      input?.setCustomValidity(t(INVALID[typed.why]));
      this.#editing.set({ text, error: typed.why });
      return;
    }
    this.#editing.set(undefined);
    this.host.openRoute(typed.route);
    void this.#focusEdit();
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    const editing = this.#editing.get();
    return html`<nav class="efs-pathbar" aria-label=${t('files.location.label')}>
        ${editing ? this.#editor(editing) : this.#atRest()}
        <div class="efs-pathbar-end">${this.host.viewControl()}</div>
      </nav>
      ${this.#suggested()}`;
  }
}
