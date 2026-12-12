// The Overview pane: a short, readable summary of the place on screen (its name, by whom, what it
// holds), and "Write a README" where a folder has none. Always shown. It must not overwhelm
// (James, 2026-12-10): the folder's README is the Wiki's (wiki.ts), its polls Governance's
// (governance.ts), each a pane of its own shown only when there is one. What a hidden pane would
// show is never hidden in how to make it: "Write a README" stays here.
//
// It reads nothing of its own: the counts are the listing the Files pane already read. At the realm
// root it also says where the site's home is (home-line.ts), from the site's config, never counted.

import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { type ReadonlySignal, state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import { appIcon } from '../../ui/icons.ts';
import { tRich } from '../../ui/rich.ts';
import type { Composer } from './compose.ts';
import { shortId } from './editor.ts';
import {
  type ListingState,
  notFolder,
  readmeRow,
  rootFolder,
  type ShownListing,
} from './folder-model.ts';
import { type TrailState, walkFor } from './folder-trail-state.ts';
import { homeLine } from './home-line.ts';
import { type FolderNav, ownerOf, sameParent } from './navigation.ts';
import { readerNotice } from './notice.ts';
import { readerOf } from './object-kind.ts';
import type { PlaceLink } from './topic.ts';
import { authorLabel } from './who.ts';

type Page = Extract<ListingState, { phase: 'page' }>;

export class EfsFilesOverview extends EfsElement {
  static override properties = {
    host: { attribute: false },
    nav: { attribute: false },
    shown: { attribute: false },
    place: { attribute: false },
    trail: { attribute: false },
    composer: { attribute: false },
    slim: { attribute: false },
  };
  declare host: AppHost;
  /** "New text file"'s composer: "Write a README" starts README.md with it, here. */
  declare composer: Composer | undefined;
  declare nav: FolderNav;
  /** The path above a folder opened by its link (folder-trail-state.ts): its name, for the title. */
  declare trail: TrailState | undefined;
  /** What the Files pane shows now (published by the listing). */
  declare shown: ReadonlySignal<ShownListing | undefined>;
  /** A tag or an address shown in Files instead of a folder: said in a line, no summary. */
  declare place: ReadonlySignal<PlaceLink | undefined> | undefined;
  /**
   * Under the Data pane's heading (the Overview pane is gone): only the site's home at the root
   * and "Write a README" where the folder has none. No summary, no counts.
   */
  declare slim: boolean | undefined;

  /** Write a README couldn't start: the path's key couldn't be worked out (said beside it). */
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
      <h3 translate="no" dir="auto">${this.#folderName(s)}</h3>
      <p class="efs-quiet">
        ${
          root
            ? t('files.overview.root')
            : s.folder.kind === 'path'
              ? t(s.unregistered ? 'files.path.new' : 'files.overview.path')
              : mine
                ? t('files.overview.byYou')
                : owner
                  ? t('files.overview.by', {
                      author: authorLabel(efs, owner, undefined, this.host.names.get()),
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
    const efs = verifiedEfs(this.host.reader.get());
    const line = homeLine(
      this.host.home?.get(),
      this.host.startLink?.get(),
      efs ? rootFolder(efs).directory : undefined,
    );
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

  /** "Write a README": README.md, written in the Preview's editor, as "New text file" names it. */
  async #writeReadme(s: Page, route: string): Promise<void> {
    const folder = s.folder;
    if (folder.kind === 'folder') {
      this.composer?.start({
        folder,
        key: folder.directory.toLowerCase(),
        folderName: this.#folderName(s),
        name: 'README.md',
        route,
      });
      return;
    }
    if (folder.kind !== 'path') return;
    this.#readmeFailed.set(false);
    // A shared path's key is its topic id (what saves' effects name), from the SDK's tags code.
    const efs = verifiedEfs(this.host.reader.get());
    if (!efs) return;
    try {
      const { placeRefId } = await import('@efs/sdk/tags');
      this.composer?.start({
        folder,
        key: placeRefId(efs, folder).toLowerCase(),
        folderName: this.#folderName(s),
        name: 'README.md',
        route,
        ...(s.unregistered ? { newPath: true } : {}),
      });
    } catch (error) {
      console.error(error);
      this.#readmeFailed.set(true);
    }
  }

  /**
   * "Write a README" (docs/v1-parity.md, F5): where the folder has none on any page (all read: one
   * on a later page isn't missed), and this person can write (a folder or a shared path; an
   * address's README is its owner's business), never on a shared gateway.
   */
  #writeAction(s: Page) {
    const t = this.host.translator.t.bind(this.host.translator);
    const location = this.host.location.get();
    const writable =
      (s.folder.kind === 'folder' || s.folder.kind === 'path') &&
      location.kind === 'realm' &&
      this.composer !== undefined &&
      !this.host.saving.hosting.shared;
    if (!writable || readmeRow(s.rows) || s.next !== undefined) return nothing;
    return html`<div class="wa-cluster wa-gap-xs">
      <wa-button
        size="s"
        class="efs-readme-write"
        @click=${() => void this.#writeReadme(s, location.link)}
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
      return html`${this.#homeLine(this.#isRoot(s))}${this.#writeAction(s)}`;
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
