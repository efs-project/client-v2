// The File Browser's location bar: a breadcrumb of the folders opened in this tab, Copy link, and
// whether the link's Lens is the sender's suggested view. The Entries pane is listing.ts, the navigation pane (the folder tree) tree.ts, the Overview overview.ts.

import { link } from '@efs/sdk/links';
import { formatRealmRoute, formatSharedRoute } from '../../boot/route.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import { appIcon } from '../../ui/icons.ts';
import { visible } from '../../ui/visible-text.ts';
import { shortId } from './editor.ts';
import type { CopyState } from './fingerprint.ts';
import type { TrailName, TrailTop } from './folder-trail.ts';
import { type TrailState, walkFor } from './folder-trail-state.ts';
import type { FolderNav } from './navigation.ts';
import { linkState, placeLink, withoutLens } from './target.ts';
import type { PlaceLink } from './topic.ts';
import { wordShown } from './topic-model.ts';
import { authorLabel } from './who.ts';

export type FilesViewKind = 'location';

/** Breadcrumbs longer than this collapse their middle into a "…" item (never drop a folder). */
const BREADCRUMB_MAX = 4;

/** One crumb. Its place in the bar is its index. */
interface Crumb {
  /** Text, or a tag word with its hidden code points as pills (ui/visible-text.ts). */
  readonly name: unknown;
  /** A data value (a name, an id): shown as written, untranslated. */
  readonly data: boolean;
  readonly go: (() => void) | undefined;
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
  };
  declare kind: FilesViewKind;
  declare host: AppHost;
  declare nav: FolderNav;
  /** A tag or an address shown in Entries: the bar names it instead of the folder trail. */
  declare place: { get(): PlaceLink | undefined } | undefined;
  /** The path above a folder opened by its link (folder-trail-state.ts). */
  declare trail: TrailState | undefined;

  /** The last Copy link: which address, and whether the clipboard took it. */
  #copied = state<{ readonly url: string; readonly state: CopyState } | undefined>(undefined);

  protected override createRenderRoot() {
    return this;
  }

  /** Back to the root (0) or a folder on the trail, by its link: the URL always says where. */
  #go(depth: number): void {
    const folder = depth > 0 ? this.nav.path.get()[depth - 1]?.folder : undefined;
    this.nav.back(depth);
    this.host.openLink(folder ? link({ kind: 'object', subject: folder.directory as never }) : '');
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
        go: () => this.host.openLink(link({ kind: 'home', address: address as never, names: [] })),
      });
    } else {
      // The root: the drive in view, named by its network's label.
      const drive = this.host.drives.get().find((d) => d.inView);
      crumbs.push({
        name: drive?.label ?? t('files.location.root'),
        data: drive !== undefined,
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
          name: f.name?.text ?? shortId(directory),
          data: true,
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
        name: (step.name || named?.text) ?? shortId(step.folder.directory),
        data: true,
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
      ? this.#placeCrumbs(place).map(({ name, data, go }) => ({ name, data, go }))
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
            ? html` <span class="efs-crumb-by">${t('files.location.namedBy', { author: c.by })}</span>`
            : html`<span class="wa-visually-hidden">${t('files.location.namedBy', { author: c.by })}</span>`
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
          >${c.name}</span
        >${marks}`;
    };
    // The last crumb is the place on screen (wa-breadcrumb marks it aria-current="page").
    // The drive menu sits in the root crumb's end slot: its clicks are its own, never the crumb's.
    const fromMenu = (e: Event) =>
      e.composedPath().some((n) => n instanceof Element && n.localName === 'wa-dropdown');
    const item = (c: Crumb, at: number) =>
      at === last
        ? html`<wa-breadcrumb-item>${label(c, at)}${this.#driveMenu(c)}</wa-breadcrumb-item>`
        : c.go
          ? html`<wa-breadcrumb-item
              class=${c.above ? 'efs-crumb-above efs-crumb-retry' : nothing}
              @click=${(e: Event) => {
                if (!fromMenu(e)) c.go?.();
              }}
              >${label(c, at)}${this.#driveMenu(c)}</wa-breadcrumb-item
            >`
          : // Words, not a place to go ("…", "Loop"): a wa-breadcrumb-item renders its label as a
            // button, so the words go in its start slot and the empty button is hidden (app.css):
            // nothing announces a button that does nothing.
            html`<wa-breadcrumb-item class="efs-crumb-above efs-crumb-text"
              ><span slot="start" class="efs-crumb-words">${label(c, at)}</span></wa-breadcrumb-item
            >`;
    if (crumbs.length <= BREADCRUMB_MAX) {
      return html`<wa-breadcrumb label=${t('files.location.label')}>
        ${crumbs.map(item)}
      </wa-breadcrumb>`;
    }
    // First, "…" (every folder in between, as a menu), then the last two: nothing is dropped.
    const middle = crumbs.slice(1, -2);
    // A menu option says it all in text: the name, "?" if not settled, and whose name it is.
    const option = (c: Crumb) =>
      c.above
        ? c.above.hidden
        : html`${c.name}${c.unsettled ? '?' : ''}${
            c.by ? ` (${t('files.location.namedBy', { author: c.by })})` : ''
          }`;
    return html`<wa-breadcrumb label=${t('files.location.label')}>
      ${item(crumbs[0] as Crumb, 0)}
      <wa-breadcrumb-item>
        <wa-select
          size="s"
          class="efs-breadcrumb-more"
          label=${t('files.location.more')}
          placeholder="…"
          @change=${(event: Event) => {
            const at = Number((event.target as HTMLSelectElement).value);
            if (Number.isInteger(at)) crumbs[at]?.go?.();
          }}
        >
          ${middle.map(
            (c, i) =>
              html`<wa-option value=${String(i + 1)} ?disabled=${!c.go}
                ><span translate=${c.above ? nothing : 'no'} dir="auto">${option(c)}</span></wa-option
              >`,
          )}
        </wa-select>
      </wa-breadcrumb-item>
      ${crumbs.slice(-2).map((c, i) => item(c, crumbs.length - 2 + i))}
    </wa-breadcrumb>`;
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
            ><span translate="no" dir="auto">${d.label}</span>${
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
   * this link only (never stored), with the way back to the reader's own.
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
      }`;
  }

  /**
   * Copy link: the address of what is open, always with its chain head (`#sep/…`, else the chain
   * number), so it opens on the same chain for anyone, whatever their default network. The
   * address bar leaves the head out on the reader's own default; a copy never does.
   */
  #copyLink() {
    const location = this.host.location.get();
    if (location.kind !== 'realm' || !('network' in this.host.network.get())) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    // What the reader sees: at a name link with `@` the suggestion isn't applied (the page says
    // so), so the copy leaves it out; a place link keeps it, its tag lists read in it (PM ruling).
    const shown =
      linkState(location).status === 'named'
        ? (withoutLens(location.link) ?? location.link)
        : location.link;
    const url = new URL(formatSharedRoute(location.realm, shown), window.location.href).href;
    const last = this.#copied.get();
    const copy = last?.url === url ? last.state : 'idle';
    const onCopy = () => {
      const done = (state: CopyState) => this.#copied.set({ url, state });
      // The clipboard needs a secure context and the person's click; anything else says so.
      if (!navigator.clipboard) {
        done('failed');
        return;
      }
      navigator.clipboard.writeText(url).then(
        () => done('copied'),
        () => done('failed'),
      );
    };
    return html`<wa-button size="s" appearance="plain" class="efs-copy-link" @click=${onCopy}
        ><span slot="start">${appIcon('copy')}</span>${t('files.location.copyLink')}</wa-button
      >${
        copy === 'idle'
          ? html`<span role="status" class="efs-copy-link-status"></span>`
          : copy === 'copied'
            ? html`<span role="status" class="efs-quiet efs-copy-link-status"
                >${t('files.location.linkCopied')}</span
              >`
            : html`<span role="status" class="efs-quiet efs-copy-link-status"
                >${t('files.location.linkCopyFailed')}
                <code translate="no" dir="ltr" class="efs-copy-link-url">${url}</code></span
              >`
      }`;
  }

  override render() {
    return html`${this.#breadcrumb()}${this.#copyLink()}${this.#suggested()}`;
  }
}
