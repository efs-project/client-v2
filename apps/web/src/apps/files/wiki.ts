// The Wiki pane: the folder on screen's README.md, formatted (the EFS Markdown subset), as a git
// repository shows its README, in the folder's own area (efs-files-folder-view), where the theme
// its poll chose applies. Shown only while the folder has a README (James, 2026-12-10: dedicated
// panes for anything important; panes with nothing to show are not shown).
//
// - The README is the folder's own entry named README.md (else readme.md, any case), found in the
//   listing the Files pane already read (no second listing), read in the same place Lens.
// - Only VERIFIED text is formatted (preview-model.ts reads it, as the Preview does); anything
//   else says why.
// - It reads nothing until the person browses (the listing publishes nothing before that).
// - Links: https: opens apart; an EFS object or revision link (parsed by the SDK) opens in the
//   app; anything else (topic and home paths included, which plain words can be) is text.
// - The theme: the winner of the folder's poll, handed over by the Governance pane through the one
//   `winner` signal (governance.ts); this pane never reaches into the poll.

import type { Efs, Lens } from '@efs/sdk';
import type { FolderRow } from '@efs/sdk/files';
import { link } from '@efs/sdk/links';
import { formatRealmRoute } from '../../boot/route.ts';
import type { OwnerScope } from '../../platform/scope.ts';
import { type AppHost, PANE_REVEAL_EVENT } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { type ReadonlySignal, state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { MessageId } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import {
  type ListingState,
  lookLens,
  notFolder,
  placeLens,
  readmeRow,
  type ShownListing,
} from './folder-model.ts';
import type { PlaceWinner } from './governance.ts';
import { type Block, parseMarkdown } from './markdown.ts';
import { resolveMarkdownLink } from './markdown-links.ts';
import { type LinkResolver, renderMarkdown } from './markdown-view.ts';
import { type FolderNav, parentKey } from './navigation.ts';
import { readerNotice } from './notice.ts';
import { readerOf } from './object-kind.ts';
import { pollRow } from './poll-model.ts';
import { type PreviewReads, runPreview } from './preview-model.ts';
import { fileLink } from './target.ts';
import type { PlaceLink } from './topic.ts';
import { loadView } from './view-load.ts';
import type { PlainWhy } from './view-model.ts';

/** Each reason a chosen view is shown plain, said in a plain sentence before its code. */
const PLAIN_WHY: Readonly<Record<PlainWhy, MessageId>> = {
  'settings-unreadable': 'files.view.reason.settingsUnreadable',
  'settings-unknown': 'files.view.reason.settingsUnknown',
  'settings-invalid': 'files.view.reason.settingsInvalid',
  'no-theme': 'files.view.reason.noTheme',
  'theme-unreadable': 'files.view.reason.themeUnreadable',
  'theme-too-large': 'files.view.reason.themeTooLarge',
  'theme-not-text': 'files.view.reason.themeNotText',
};

const loadReads = async (): Promise<PreviewReads> => {
  const { openFile, readBytes } = await import('@efs/sdk/files');
  return { openFile, readBytes };
};

type Readme =
  | { readonly phase: 'none' }
  | { readonly phase: 'reading' }
  | { readonly phase: 'shown'; readonly blocks: readonly Block[]; readonly truncated: boolean }
  /** Found, but not shown: too large, not verified text, or not readable now. */
  | { readonly phase: 'not-shown'; readonly why: 'too-large' | 'not-text' | 'unavailable' };

/** The view the folder's poll chose: being read, applied, or plain with why. */
type FolderViewState =
  | { readonly phase: 'none' }
  | { readonly phase: 'loading'; readonly label: string }
  | {
      readonly phase: 'themed';
      readonly label: string;
      readonly sheet: CSSStyleSheet;
      readonly dropped: number;
    }
  | { readonly phase: 'plain'; readonly label: string; readonly why: PlainWhy };

type Page = Extract<ListingState, { phase: 'page' }>;

export class EfsFilesWiki extends EfsElement {
  static override properties = {
    host: { attribute: false },
    nav: { attribute: false },
    shown: { attribute: false },
    place: { attribute: false },
    winner: { attribute: false },
  };
  declare host: AppHost;
  declare nav: FolderNav;
  /** What the Files pane shows now (published by the listing). */
  declare shown: ReadonlySignal<ShownListing | undefined>;
  /** A tag or an address shown in Files instead of a folder: no folder's README then. */
  declare place: ReadonlySignal<PlaceLink | undefined> | undefined;
  /** What the folder's poll chose (the Governance pane's), for the place it chose it in. */
  declare winner: ReadonlySignal<PlaceWinner | undefined> | undefined;

  #readme = state<Readme>({ phase: 'none' });
  #loaded: string | undefined;
  #run: AbortController | undefined;
  /** Bumped when a save of the README lands, so it is read again. */
  #generation = state(0);
  #synced = new Set<string>();
  /** The chosen view, read for `key` (view-load.ts). */
  #view = state<FolderViewState>({ phase: 'none' });
  #viewKey: string | undefined;
  #viewRun: AbortController | undefined;
  /** The plain-view switch is being saved (a local setting). */
  #savingPlain = state(false);
  /** prefers-reduced-motion: reduce, followed live (a change reads the theme again). */
  #reduceMotion = state(false);

  protected override createRenderRoot() {
    return this;
  }

  /** The folder page on screen, when it is a folder (a shared path counts). */
  #page(): Page | undefined {
    const s = this.shown.get();
    return s?.phase === 'page' && !notFolder(this.place?.get()) ? s : undefined;
  }

  start(scope: OwnerScope): void {
    effect(scope, () => {
      const efs = verifiedEfs(this.host.reader.get());
      const s = this.#page();
      const reader = readerOf(this.host);
      const generation = this.#generation.get();
      const row = s ? readmeRow(s.rows) : undefined;
      const subject = row?.target?.kind === 'file' ? row.target.subject : undefined;
      const key =
        efs && s && subject
          ? `${parentKey(s.folder)}|${subject}|${reader ?? ''}|${generation}`
          : undefined;
      if (key === this.#loaded) return;
      this.#loaded = key;
      queueMicrotask(() =>
        this.#read(efs, subject, s && efs ? placeLens(efs, s.folder, reader) : undefined),
      );
    });
    // An edit of the README (or another version of it chosen), saved: read it again.
    effect(scope, () => {
      for (const p of this.host.saving.saves.get()) {
        if (p.state !== 'COMPLETE' || this.#synced.has(p.sequenceId)) continue;
        this.#synced.add(p.sequenceId);
        const e = p.effect as { kind?: string; file?: string } | undefined;
        const s = this.#page();
        const row = s ? readmeRow(s.rows) : undefined;
        const subject = row?.target?.kind === 'file' ? row.target.subject : undefined;
        if (
          (e?.kind === 'files.edit' || e?.kind === 'files.adopt') &&
          subject &&
          e.file?.toLowerCase() === subject.toLowerCase()
        ) {
          queueMicrotask(() => this.#generation.set(this.#generation.get() + 1));
        }
      }
    });
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.#reduceMotion.set(motion.matches);
    motion.addEventListener('change', () => this.#reduceMotion.set(motion.matches), {
      signal: scope.signal,
    });
    // The poll's winner, for the folder on screen: its settings, then its theme.
    effect(scope, () => {
      const reduceMotion = this.#reduceMotion.get();
      const efs = verifiedEfs(this.host.reader.get());
      const s = this.#page();
      const w = this.winner?.get();
      const here = s ? parentKey(s.folder) : undefined;
      const won = w && here && w.place === here && s && pollRow(s.rows) ? w.winner : undefined;
      const key = efs && won && here ? `${here}|${won.target}|${reduceMotion}` : undefined;
      if (key === this.#viewKey) return;
      this.#viewKey = key;
      this.#viewRun?.abort();
      if (!key || !efs || !won || !s) {
        queueMicrotask(() => this.#view.set({ phase: 'none' }));
        return;
      }
      const run = new AbortController();
      this.#viewRun = run;
      const folder = s.folder;
      const lens = lookLens(efs, s.folder, s.rows, readerOf(this.host));
      queueMicrotask(() => this.#view.set({ phase: 'loading', label: won.label }));
      loadView({
        efs,
        target: won.target,
        folder,
        lens,
        signal: run.signal,
        reducedMotion: reduceMotion,
      })
        .then((v) => {
          if (run.signal.aborted) return;
          this.#view.set(
            v.phase === 'themed'
              ? {
                  phase: 'themed',
                  label: won.label,
                  sheet: v.theme.sheet,
                  dropped: v.theme.dropped,
                }
              : { phase: 'plain', label: won.label, why: v.why },
          );
        })
        .catch((error: unknown) => {
          if (run.signal.aborted) return;
          console.error(error);
          this.#view.set({ phase: 'plain', label: won.label, why: 'theme-unreadable' });
        });
    });
    // Brought into sight because the look changed (after a vote): the folder's area, if it is off
    // screen in this pane, is scrolled into view.
    this.addEventListener(PANE_REVEAL_EVENT, () => this.#showArea(), { signal: scope.signal });
    scope.signal.addEventListener('abort', () => {
      this.#run?.abort();
      this.#viewRun?.abort();
    });
  }

  /**
   * Scrolls the folder's own area (where the theme applies) into view when less of it shows than
   * a third of its pane (or all of it, when it is shorter): the browser's own clipping says how
   * much shows (an IntersectionObserver, read once). No smooth scroll under prefers-reduced-motion.
   */
  #showArea(): void {
    const area = this.querySelector('efs-files-folder-view');
    if (!area) return;
    const io = new IntersectionObserver(([entry]) => {
      io.disconnect();
      if (!entry) return;
      const room = entry.rootBounds?.height ?? window.innerHeight;
      const shows = entry.isIntersecting ? entry.intersectionRect.height : 0;
      if (shows >= Math.min(entry.boundingClientRect.height, room / 3)) return;
      area.scrollIntoView({
        block: 'start',
        inline: 'nearest',
        behavior: this.#reduceMotion.get() ? 'auto' : 'smooth',
      });
    });
    io.observe(area);
  }

  #read(efs: Efs | undefined, subject: string | undefined, lens: Lens | undefined): void {
    this.#run?.abort();
    if (!efs || !subject) {
      this.#readme.set({ phase: 'none' });
      return;
    }
    const run = new AbortController();
    this.#run = run;
    this.#readme.set({ phase: 'reading' });
    loadReads()
      .then((reads) =>
        runPreview(
          reads,
          efs,
          { kind: 'file', subject: subject as never },
          run.signal,
          (p) => {
            if (run.signal.aborted) return;
            if (p.phase === 'too-large') this.#readme.set({ phase: 'not-shown', why: 'too-large' });
            else if (p.phase === 'not-present') {
              this.#readme.set({ phase: 'not-shown', why: 'unavailable' });
            } else if (p.phase === 'read') {
              const c = p.content;
              this.#readme.set(
                c?.kind === 'text'
                  ? { phase: 'shown', blocks: parseMarkdown(c.text), truncated: c.truncated }
                  : { phase: 'not-shown', why: c ? 'not-text' : 'unavailable' },
              );
            }
          },
          lens ? { lens } : {},
        ),
      )
      .catch((error: unknown) => {
        if (run.signal.aborted) return;
        console.error(error);
        this.#readme.set({ phase: 'not-shown', why: 'unavailable' });
      });
  }

  /** Which of the README's links may be links (markdown-links.ts). */
  #resolve: LinkResolver = (href) => resolveMarkdownLink(this.host, href);

  /** "Edit README": opens it as its row would, and asks the Preview to open its editor on it. */
  #editReadme(s: Page, row: FolderRow, readmeLink: string): void {
    if (row.target?.kind !== 'file') return;
    const efs = verifiedEfs(this.host.reader.get());
    if (efs)
      this.nav.rememberLens(row.target.subject, placeLens(efs, s.folder, readerOf(this.host)));
    this.nav.rememberName(row.target.subject, row.name);
    const here = this.host.location.get();
    this.nav.editOnOpen(row.target.subject, here.kind === 'realm' ? here.link : undefined);
    this.host.openLink(readmeLink);
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    const notice = readerNotice(this, this.host, t);
    if (notice) return html`<div class="wa-stack wa-gap-m efs-files-empty">${notice}</div>`;
    const s = this.#page();
    if (!s) return nothing;
    const view = this.#view.get();
    const plain = this.host.plainViews.get().has(parentKey(s.folder));
    const theme = view.phase === 'themed' && !plain ? view.sheet : undefined;
    // Chrome first (what the poll chose, Edit README; the plain-view switch is in the pane's
    // header, headerActions), then the folder's own area, where only the theme applies. Themed, a
    // chrome line marks where its look begins.
    const edge = theme
      ? html`<p class="efs-quiet efs-view-edge">${t('files.view.edge')}</p>`
      : nothing;
    return html`${this.#viewBar(s, view, plain)}${this.#editAction(s)}${edge}
      <efs-files-folder-view .content=${this.#content(s)} .theme=${theme}></efs-files-folder-view>`;
  }

  /**
   * The switch that views this folder plain, for the pane's header (ViewDescriptor
   * `headerActions`): chrome, never in the folder's own area. Shown whenever the view bar says
   * what the folder's poll chose.
   */
  headerActions() {
    const t = this.host.translator.t.bind(this.host.translator);
    const s = readerNotice(this, this.host, t) ? undefined : this.#page();
    if (!s || this.#view.get().phase === 'none' || !pollRow(s.rows)) return nothing;
    const folder = parentKey(s.folder);
    const plain = this.host.plainViews.get().has(folder);
    return html`<label class="efs-view-plain">
      <input
        type="checkbox"
        .checked=${plain}
        ?disabled=${this.#savingPlain.get()}
        @change=${async (event: Event) => {
          const box = event.target as HTMLInputElement;
          this.#savingPlain.set(true);
          const r = await this.host.setPlainView(folder, box.checked);
          this.#savingPlain.set(false);
          if (r !== 'SAVED') box.checked = !box.checked;
        }}
      />
      ${t('files.view.plain')}
    </label>`;
  }

  /** What the folder's poll chose (chrome; its plain-view switch is in the pane's header). */
  #viewBar(s: Page, view: FolderViewState, plain: boolean) {
    if (view.phase === 'none' || !pollRow(s.rows)) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    const line =
      view.phase === 'loading'
        ? html`<wa-spinner></wa-spinner> ${t('files.view.loading', { label: view.label })}`
        : plain
          ? t('files.view.plainOn', { label: view.label })
          : view.phase === 'themed'
            ? t('files.view.themed', { label: view.label })
            : t('files.view.notUsed', { label: view.label });
    return html`<div class="wa-stack wa-gap-2xs efs-view-bar" data-phase=${view.phase}>
      <p class="efs-view-caption" role="status">${line}</p>
      ${
        view.phase === 'plain' && !plain
          ? html`<p class="efs-quiet efs-view-why">
              ${t(PLAIN_WHY[view.why])} ${t('files.view.why')}
              <code translate="no" dir="ltr">${view.why}</code>
            </p>`
          : view.phase === 'themed' && view.dropped > 0 && !plain
            ? html`<p class="efs-quiet efs-view-dropped">
                ${t('files.view.dropped', { count: view.dropped })}
              </p>`
            : nothing
      }
    </div>`;
  }

  /** The README's link, as its Files row links it (readable at a shared path). */
  #readmeLink(s: Page, row: FolderRow | undefined): string | undefined {
    const location = this.host.location.get();
    return row?.target?.kind === 'file' && location.kind === 'realm'
      ? fileLink(s.folder, row.name, row.target.subject)
      : undefined;
  }

  /**
   * Edit README (docs/v1-parity.md, F5), in chrome above the folder's own area so no theme can
   * hide or restyle it (docs/design/themes.md). "Write a README" is the Overview's: this pane is
   * shown only where there is one.
   */
  #editAction(s: Page) {
    const t = this.host.translator.t.bind(this.host.translator);
    const readme = this.#readme.get();
    const row = readmeRow(s.rows);
    const readmeLink = this.#readmeLink(s, row);
    // Where this person can write: a folder or a shared path (a file named README.md there; an
    // address's README is its owner's business), never on a shared gateway.
    const writable =
      (s.folder.kind === 'folder' || s.folder.kind === 'path') &&
      this.host.location.get().kind === 'realm' &&
      !this.host.saving.hosting.shared;
    if (!writable || readme.phase !== 'shown' || row?.target?.kind !== 'file' || !readmeLink) {
      return nothing;
    }
    return html`<div class="wa-cluster wa-gap-xs">
      <wa-button
        size="s"
        class="efs-readme-edit"
        @click=${() => this.#editReadme(s, row, readmeLink)}
        ><span slot="start">${appIcon('pen-to-square')}</span>${t('files.overview.readmeEdit')}</wa-button
      >
    </div>`;
  }

  /** The folder's own area: its README, then its entries (the theme's surface). */
  #content(s: Page) {
    return html`${this.#readmeBody(s)}${this.#list(s)}`;
  }

  /**
   * The folder's entries as its view shows them (docs/design/themes.md, the theme surface):
   * opening one does what the Files pane does. Other and invalid rows stay in Files.
   */
  #list(s: Page) {
    const t = this.host.translator.t.bind(this.host.translator);
    const rows = s.rows.filter(
      (r) =>
        (r.kind === 'file' && r.target?.kind === 'file') ||
        (r.kind === 'folder' && r.target?.kind === 'folder'),
    );
    if (rows.length === 0) return nothing;
    const location = this.host.location.get();
    const efs = verifiedEfs(this.host.reader.get());
    const lens = efs ? placeLens(efs, s.folder, readerOf(this.host)) : undefined;
    const item = (row: FolderRow) => {
      const target = row.target;
      const name = html`<span class="efs-view-name-text" translate="no" dir="auto">${row.name}</span>`;
      let open: unknown = nothing;
      if (row.kind === 'folder' && target?.kind === 'folder') {
        open = html`<button
          type="button"
          class="efs-view-name"
          @click=${() => {
            this.nav.open({ folder: target, name: row.name });
            this.host.openLink(link({ kind: 'object', subject: target.directory as never }));
          }}
        >
          ${name}
        </button>`;
      } else if (target?.kind === 'file') {
        // As its Files row links it: readable at a shared path.
        const objectLink = fileLink(s.folder, row.name, target.subject);
        open = html`<a
          class="efs-view-name"
          href=${location.kind === 'realm' ? formatRealmRoute(location.realm, objectLink) : nothing}
          @click=${(event: MouseEvent) => {
            if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
            event.preventDefault();
            if (lens) this.nav.rememberLens(target.subject, lens);
            this.nav.rememberName(target.subject, row.name);
            this.host.openLink(objectLink);
          }}
          >${name}</a
        >`;
      }
      return html`<li class="efs-view-item" data-kind=${row.kind}>
        ${open}
        <span class="efs-view-kind">${t(row.kind === 'folder' ? 'files.kind.folder' : 'files.kind.file')}</span>
        ${
          row.size !== undefined
            ? html`<span class="efs-view-size">${t('files.list.size', { size: Number(row.size) })}</span>`
            : nothing
        }
      </li>`;
    };
    return html`<section class="wa-stack wa-gap-xs efs-view-list-section" aria-label=${t('files.view.list')}>
      <h3 class="efs-view-list-title">${t('files.view.list')}</h3>
      <ul class="efs-view-list">
        ${rows.map(item)}
      </ul>
    </section>`;
  }

  /** The README, formatted; or that it is being read, or why it isn't shown. */
  #readmeBody(s: Page) {
    const t = this.host.translator.t.bind(this.host.translator);
    const readme = this.#readme.get();
    const row = readmeRow(s.rows);
    if (!row) return nothing;
    const location = this.host.location.get();
    const readmeLink = this.#readmeLink(s, row);
    const caption = html`<p class="efs-quiet efs-readme-caption">
      ${
        readmeLink && location.kind === 'realm'
          ? html`<a
              href=${formatRealmRoute(location.realm, readmeLink)}
              translate="no"
              dir="auto"
              @click=${(event: MouseEvent) => {
                if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
                event.preventDefault();
                const efs = verifiedEfs(this.host.reader.get());
                if (efs && row.target?.kind === 'file') {
                  this.nav.rememberLens(
                    row.target.subject,
                    placeLens(efs, s.folder, readerOf(this.host)),
                  );
                }
                if (row.target?.kind === 'file')
                  this.nav.rememberName(row.target.subject, row.name);
                this.host.openLink(readmeLink);
              }}
              >${row.name}</a
            >`
          : html`<span translate="no" dir="auto">${row.name}</span>`
      }
    </p>`;
    if (readme.phase === 'shown') {
      return html`<section class="wa-stack wa-gap-s efs-readme" aria-label=${t('files.overview.readme')}>
        ${caption}
        <div class="efs-readme-body" translate="no" dir="auto">${renderMarkdown(readme.blocks, this.#resolve)}</div>
        ${readme.truncated ? html`<p class="efs-quiet">${t('files.preview.truncated')}</p>` : nothing}
      </section>`;
    }
    if (readme.phase === 'not-shown') {
      return html`<div class="wa-stack wa-gap-s">
        ${caption}
        <p class="efs-quiet efs-readme-not-shown">
          ${t(
            readme.why === 'too-large'
              ? 'files.overview.readmeTooLarge'
              : readme.why === 'not-text'
                ? 'files.overview.readmeNotText'
                : 'files.overview.readmeUnavailable',
          )}
        </p>
      </div>`;
    }
    return html`<p class="efs-quiet" role="status"><wa-spinner></wa-spinner> ${t('files.overview.readmeReading')}</p>`;
  }
}
