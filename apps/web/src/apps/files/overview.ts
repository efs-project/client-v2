// The Overview pane: a short, readable summary of the place on screen (its name, by whom, what it
// holds), and "Write the wiki page" where a folder has none. Always shown. It must not overwhelm
// (James, 2026-12-10): the folder's wiki page is the Wiki's (wiki.ts), its polls Governance's
// (governance.ts), each a pane of its own shown only when there is one. What a hidden pane would
// show is never hidden in how to make it: "Write the wiki page" stays here.
//
// It reads nothing of its own: the counts are the listing the Files pane already read. At the realm
// root it also says where the site's home is (home-line.ts), from the site's config, never counted.

import type { Efs } from '@efs/sdk';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { type ReadonlySignal, state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { tRich } from '../../ui/rich.ts';
import { labelParts, visible } from '../../ui/visible-text.ts';
import type { Composer } from './compose.ts';
import { shortId } from './editor.ts';
import { type ListingState, notFolder, rootFolder, type ShownListing } from './folder-model.ts';
import { type TrailState, walkFor } from './folder-trail-state.ts';
import { homeLine } from './home-line.ts';
import { type FolderNav, ownerOf, sameParent } from './navigation.ts';
import { readerNotice } from './notice.ts';
import { readerOf } from './object-kind.ts';
import { flagsAt, type OutOfTheWayRef } from './out-of-the-way.ts';
import { reasonState } from './out-of-the-way-view.ts';
import type { PlaceLink } from './topic.ts';
import { authorLabel } from './who.ts';
import { type WikiPages, wikiOf } from './wiki-page.ts';
import { wikiWritable, writeWikiPage } from './wiki-write.ts';

type Page = Extract<ListingState, { phase: 'page' }>;

export class EfsFilesOverview extends EfsElement {
  static override properties = {
    host: { attribute: false },
    nav: { attribute: false },
    shown: { attribute: false },
    place: { attribute: false },
    trail: { attribute: false },
    composer: { attribute: false },
    wikiPages: { attribute: false },
    slim: { attribute: false },
  };
  declare host: AppHost;
  /** "New text file"'s composer: "Write the wiki page" starts wiki.md with it, here. */
  declare composer: Composer | undefined;
  /** The folder's wiki page, whatever Files lists (wiki-page.ts). */
  declare wikiPages: WikiPages | undefined;
  declare nav: FolderNav;
  /** The path above a folder opened by its link (folder-trail-state.ts): its name, for the title. */
  declare trail: TrailState | undefined;
  /** What the Files pane shows now (published by the listing). */
  declare shown: ReadonlySignal<ShownListing | undefined>;
  /** A tag or an address shown in Files instead of a folder: said in a line, no summary. */
  declare place: ReadonlySignal<PlaceLink | undefined> | undefined;
  /**
   * Under the Data pane's View buttons (the Overview pane is gone): only the site's home at the
   * realm root ("Write the wiki page" is an item in Files' Add menu). No summary, no counts.
   */
  declare slim: boolean | undefined;

  /** Write the wiki page couldn't start: the path's key couldn't be worked out (said beside it). */
  #readmeFailed = state(false);

  protected override createRenderRoot() {
    return this;
  }

  /** Nothing to start: everything here follows what the Files pane read. */
  start(_scope: OwnerScope): void {}

  /**
   * The folder's name as shown: its row's, the root's; opened by its link, the name the walk up
   * found (folder-trail.ts), else its short id.
   */
  #folderName(s: Page): string {
    const t = this.host.translator.t.bind(this.host.translator);
    if (this.#isRoot(s)) return t('files.location.root');
    if (s.folder.kind === 'home') return shortId(s.folder.address);
    if (s.folder.kind === 'path') return s.folder.words.at(-1) ?? '';
    if (s.folder.kind === 'root') return t('files.location.root');
    const path = this.nav.path.get();
    const walked =
      path.length === 1 ? walkFor(this.nav, this.trail)?.folders.at(-1)?.name : undefined;
    return path.at(-1)?.name || walked?.text || shortId(s.folder.directory);
  }

  /** Whether the folder on screen is the realm's shared root (however it was opened). */
  #isRoot(s: Page): boolean {
    const efs = verifiedEfs(this.host.reader.get());
    return efs !== undefined && sameParent(rootFolder(efs), s.folder);
  }

  /**
   * The folder's own hidden and system flags, read-only, with who decided (out-of-the-way.ts): a
   * created directory by its record id, a shared folder by its child place id. One read for the
   * folder on screen, never per row.
   */
  #placeRefId: typeof import('@efs/sdk/tags').placeRefId | undefined;

  #outOfTheWay(s: Page, efs: Efs | undefined, t: Translator['t']) {
    let ref: OutOfTheWayRef | undefined;
    if (s.folder.kind === 'folder') ref = { kind: 'object', id: s.folder.directory };
    else if (s.folder.kind === 'path' && s.folder.words.length > 0 && efs) {
      // The tags module loads with the first shared folder shown (lazily, as the tree's does).
      const placeRefId = this.#placeRefId;
      if (!placeRefId) {
        void import('@efs/sdk/tags').then((m) => {
          this.#placeRefId = m.placeRefId;
          this.requestUpdate();
        });
        return nothing;
      }
      try {
        ref = { kind: 'place', id: placeRefId(efs, { kind: 'path', words: s.folder.words }) };
      } catch {
        ref = undefined;
      }
    }
    if (!ref) return nothing;
    // At the snapshot and Lens the place's listing was read at (its first page's).
    const page = flagsAt([ref], s.flagPages?.[0]?.scope);
    return reasonState(t, page.flagsOf(ref), page.simulated, (author) =>
      authorLabel(efs, author, undefined, this.host.names.get()),
    );
  }

  #summary(s: Page) {
    const t = this.host.translator.t.bind(this.host.translator);
    const root = this.#isRoot(s);
    const reader = readerOf(this.host);
    const efs = verifiedEfs(this.host.reader.get());
    const owner = ownerOf(s.folder);
    const mine =
      reader !== undefined &&
      owner !== undefined &&
      efs?.lens.principalOf(reader as never).toLowerCase() === owner.toLowerCase();
    const folders = s.rows.filter((r) => r.kind === 'folder').length;
    const files = s.rows.filter((r) => r.kind === 'file').length;
    const counts = t(
      s.coverage.state === 'COMPLETE' ? 'files.overview.counts' : 'files.overview.countsSoFar',
      {
        folders: t('files.overview.folders', { count: folders }),
        files: t('files.overview.files', { count: files }),
      },
    );
    return html`<div class="wa-stack wa-gap-xs efs-folder-summary">
      <h3 translate="no" dir="auto">${visible(labelParts(this.#folderName(s)), t)}</h3>
      ${
        // Hidden or system (out-of-the-way.ts): said here, read-only. Opened by its link, it
        // lists its own contents normally.
        this.#outOfTheWay(s, efs, t)
      }
      <p class="efs-quiet">
        ${
          root
            ? t('files.overview.root')
            : s.folder.kind === 'path'
              ? t(s.unregistered ? 'files.path.new' : 'files.overview.path')
              : mine
                ? t('files.overview.byYou')
                : owner
                  ? tRich(t, 'files.overview.by', {
                      author: labelParts(authorLabel(efs, owner, undefined, this.host.names.get())),
                    })
                  : nothing
        }
      </p>
      <p>${counts}</p>
    </div>`;
  }

  /**
   * At the realm root, where the site's home is (PM 2026-12-11, interim until root marks): its
   * path, a link to the configured home as is (the logo's), and who set it. Config only, no read.
   * Also where the root couldn't be read: the home is still a way on.
   */
  #homeLine(root: boolean) {
    if (!root) return nothing;
    // The shared root has no object link of its own (its link is the root route), so no start
    // link can name it by id.
    const line = homeLine(this.host.home?.get(), this.host.startLink?.get(), undefined);
    if (!line) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    return html`<div class="wa-stack wa-gap-3xs efs-overview-home">
      <p>
        ${tRich(
          t,
          'files.overview.home',
          { home: line.shown },
          {
            home: (shown) =>
              html`<a class="efs-overview-home-link" href=${line.href}
                ><bdi translate="no">${shown}</bdi></a
              >`,
          },
        )}
      </p>
      <p class="efs-quiet">${t('files.overview.homeBy')}</p>
    </div>`;
  }

  /** "Write the wiki page": wiki.md, in the Preview's editor (wiki-write.ts, the one writer). */
  async #writeWikiPage(s: Page, route: string): Promise<void> {
    this.#readmeFailed.set(false);
    const efs = verifiedEfs(this.host.reader.get());
    if (!(await writeWikiPage(this.composer, efs, s, this.#folderName(s), route)))
      this.#readmeFailed.set(true);
  }

  /**
   * "Write the wiki page" (docs/v1-parity.md, F5): where the folder has neither wiki.md nor
   * README.md on any page (all read: one on a later page isn't missed), and this person can write
   * (a folder or a shared path; an address's page is its owner's business), never on a shared
   * gateway.
   */
  #writeAction(s: Page) {
    const t = this.host.translator.t.bind(this.host.translator);
    const location = this.host.location.get();
    const writable =
      (s.folder.kind === 'folder' || s.folder.kind === 'path' || s.folder.kind === 'root') &&
      location.kind === 'realm' &&
      this.composer !== undefined &&
      !this.host.saving.hosting.shared;
    // Only where every page read says there is none (wiki-page.ts), whatever Files lists.
    const none = wikiOf(this.wikiPages, s).status === 'none';
    if (!writable || !wikiWritable({ folder: s.folder }, !none)) return nothing;
    return html`<div class="wa-cluster wa-gap-xs">
      <wa-button
        size="s"
        class="efs-readme-write"
        @click=${() => void this.#writeWikiPage(s, location.link)}
        ><span slot="start">${appIcon('file')}</span>${t('files.overview.readmeWrite')}</wa-button
      >
      ${
        this.#readmeFailed.get()
          ? html`<span class="efs-quiet" role="status">${t('files.overview.readmeWriteFailed')}</span>`
          : nothing
      }
    </div>`;
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    const notice = readerNotice(this, this.host, t);
    if (notice) return html`<div class="wa-stack wa-gap-m efs-files-empty">${notice}</div>`;
    const place = notFolder(this.place?.get());
    if (this.slim) {
      const s = this.shown.get();
      if (place || !s || s.phase === 'loading') return nothing;
      if (s.phase !== 'page') {
        const location = this.host.location.get();
        return this.#homeLine(location.kind === 'realm' && location.link === '');
      }
      return this.#homeLine(this.#isRoot(s));
    }
    if (place) {
      return html`<p class="efs-quiet efs-overview-place">
        ${t(place.status === 'topic' ? 'files.overview.tag' : 'files.overview.address')}
      </p>`;
    }
    const s = this.shown.get();
    if (!s) return html`<p class="efs-quiet">${t('files.overview.empty')}</p>`;
    // Never a blank pane: what the read said, in a line (Files has the details and Retry).
    if (s.phase === 'loading') return nothing;
    if (s.phase !== 'page') {
      // The root asked for by `#/` (a failed read names no folder to compare).
      const location = this.host.location.get();
      const root = location.kind === 'realm' && location.link === '';
      return html`<div class="wa-stack wa-gap-m">
        <p class="efs-quiet efs-overview-unread" data-phase=${s.phase}>
          ${t(
            s.phase === 'absent'
              ? 'files.overview.absent'
              : s.phase === 'invalid'
                ? 'files.overview.invalid'
                : 'files.overview.unread',
          )}
        </p>
        ${this.#homeLine(root)}
      </div>`;
    }
    return html`<div class="wa-stack wa-gap-m">
      ${this.#summary(s)}${this.#homeLine(this.#isRoot(s))}${this.#writeAction(s)}
    </div>`;
  }
}
