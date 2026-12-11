// The Overview pane: the folder on screen's README.md, formatted (the EFS Markdown subset), or,
// without one, the folder's summary. The first column of James's v1 layout ("a README.md markdown
// view pane first, then the file list, then the selected file").
//
// - The README is the folder's own entry named README.md (else readme.md, any case), found in the
//   listing the Entries pane already read (no second listing), read in the same place Lens.
// - Only VERIFIED text is formatted (preview-model.ts reads it, as the Preview does); anything
//   else says why and shows the summary instead.
// - It reads nothing until the person browses (the listing publishes nothing before that).
// - Links: https: opens apart; an EFS object or revision link (parsed by the SDK) opens in the
//   app; anything else (topic and home paths included, which plain words can be) is text.

import type { Efs, Lens } from '@efs/sdk';
import type { FolderRow } from '@efs/sdk/files';
import { link } from '@efs/sdk/links';
import { formatRealmRoute } from '../../boot/route.ts';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { type ReadonlySignal, type Signal, state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { MessageId } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import type { Composer } from './compose.ts';
import { shortId } from './editor.ts';
import { type ListingState, placeLens, rootFolder, type ShownListing } from './folder-model.ts';
import { type TrailState, walkFor } from './folder-trail-state.ts';
import { type Block, parseMarkdown } from './markdown.ts';
import { resolveMarkdownLink } from './markdown-links.ts';
import { type LinkResolver, renderMarkdown } from './markdown-view.ts';
import { type FolderNav, ownerOf, parentKey, pathShown, sameParent } from './navigation.ts';
import { readerNotice } from './notice.ts';
import { readerOf } from './object-kind.ts';
import { homeText, lastName, type PlaceNames, rootName, rootText } from './place-names.ts';
import type { PollWinner } from './poll.ts';
import { pollRow } from './poll-model.ts';
import { type PreviewReads, runPreview } from './preview-model.ts';
import { fileLink } from './target.ts';
import type { PlaceLink } from './topic.ts';
import { loadView } from './view-load.ts';
import type { PlainWhy } from './view-model.ts';
import { authorLabel } from './who.ts';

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

/** The folder's README: README.md first, else a readme.md in any case. Files only. */
export function readmeRow(rows: readonly FolderRow[]): FolderRow | undefined {
  const files = rows.filter((r) => r.kind === 'file' && r.target?.kind === 'file');
  return (
    files.find((r) => r.name === 'README.md') ??
    files.find((r) => r.name.toLowerCase() === 'readme.md')
  );
}

export class EfsFilesOverview extends EfsElement {
  static override properties = {
    host: { attribute: false },
    nav: { attribute: false },
    shown: { attribute: false },
    place: { attribute: false },
    trail: { attribute: false },
    composer: { attribute: false },
    placeNames: { attribute: false },
  };
  declare host: AppHost;
  /** "New text file"'s composer: "Write a README" starts README.md with it, here. */
  declare composer: Composer | undefined;
  declare nav: FolderNav;
  /** The path above a folder opened by its link (folder-trail-state.ts): its name, for the title. */
  declare trail: TrailState | undefined;
  /** What the Entries pane shows now (published by the listing). */
  declare shown: ReadonlySignal<ShownListing | undefined>;
  /** A tag or an address shown in Entries instead of a folder: no folder's README then. */
  declare place: ReadonlySignal<PlaceLink | undefined> | undefined;
  /** Set while the folder on screen shows its theme (the app widens the Overview then). */
  declare themed: Signal.State<boolean> | undefined;
  /** Places' display names (place-names.ts): a shared path's and the root's. */
  declare placeNames: PlaceNames | undefined;

  #readme = state<Readme>({ phase: 'none' });
  /** Write a README couldn't start: the path's key couldn't be worked out (said beside it). */
  #readmeFailed = state(false);
  #loaded: string | undefined;
  #run: AbortController | undefined;
  /** Bumped when a save of the README lands, so it is read again. */
  #generation = state(0);
  #synced = new Set<string>();
  /** What the folder's poll chose (poll.ts), for the folder it was read in; undefined without. */
  #winner = state<{ readonly folder: string; readonly winner: PollWinner } | undefined>(undefined);
  /** The chosen view, read for `key` (view-load.ts). */
  #view = state<FolderViewState>({ phase: 'none' });
  #viewKey: string | undefined;
  #viewRun: AbortController | undefined;
  /** The plain-view switch is being saved (a local setting). */
  #savingPlain = state(false);
  /** prefers-reduced-motion: reduce, followed live (a change reads the theme again). */
  #reduceMotion = state(false);
  /** Whether the last render applied a theme, published to `themed` after the update. */
  #themedNow = false;

  protected override createRenderRoot() {
    return this;
  }

  start(scope: OwnerScope): void {
    effect(scope, () => {
      const efs = verifiedEfs(this.host.reader.get());
      const s = this.shown.get();
      const reader = readerOf(this.host);
      const generation = this.#generation.get();
      const row = s?.phase === 'page' ? readmeRow(s.rows) : undefined;
      const subject = row?.target?.kind === 'file' ? row.target.subject : undefined;
      const key =
        efs && s?.phase === 'page' && subject
          ? `${parentKey(s.folder)}|${subject}|${reader ?? ''}|${generation}`
          : undefined;
      if (key === this.#loaded) return;
      this.#loaded = key;
      queueMicrotask(() =>
        this.#read(
          efs,
          subject,
          s?.phase === 'page' ? placeLens(efs as Efs, s.folder, reader) : undefined,
        ),
      );
    });
    // An edit of the README (or another version of it chosen), saved: read it again.
    effect(scope, () => {
      for (const p of this.host.saving.saves.get()) {
        if (p.state !== 'COMPLETE' || this.#synced.has(p.sequenceId)) continue;
        this.#synced.add(p.sequenceId);
        const e = p.effect as { kind?: string; file?: string } | undefined;
        const s = this.shown.get();
        const row = s?.phase === 'page' ? readmeRow(s.rows) : undefined;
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
    // The poll's winner, read for the folder on screen: its settings, then its theme.
    effect(scope, () => {
      const reduceMotion = this.#reduceMotion.get();
      const efs = verifiedEfs(this.host.reader.get());
      const s = this.shown.get();
      const w = this.#winner.get();
      const here = s?.phase === 'page' && !this.#notFolder() ? parentKey(s.folder) : undefined;
      const won =
        w && here && w.folder === here && pollRow(s?.phase === 'page' ? s.rows : [])
          ? w.winner
          : undefined;
      const key = efs && won && here ? `${here}|${won.target}|${reduceMotion}` : undefined;
      if (key === this.#viewKey) return;
      this.#viewKey = key;
      this.#viewRun?.abort();
      if (!key || !efs || !won || s?.phase !== 'page') {
        queueMicrotask(() => this.#view.set({ phase: 'none' }));
        return;
      }
      const run = new AbortController();
      this.#viewRun = run;
      const folder = s.folder;
      const lens = this.#lookLens(efs, s);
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
    scope.signal.addEventListener('abort', () => {
      this.#run?.abort();
      this.#viewRun?.abort();
    });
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

  /**
   * The folder's name as shown: its row's, the root's; opened by its link, the name the walk up
   * found (folder-trail.ts), else its short id.
   */
  #folderName(s: Extract<ListingState, { phase: 'page' }>): string {
    const t = this.host.translator.t.bind(this.host.translator);
    if (this.#isRoot(s)) return rootText(rootName(this.host.network.get(), t));
    if (s.folder.kind === 'home')
      return this.placeNames
        ? homeText(this.placeNames.home(s.folder.address))
        : shortId(s.folder.address);
    if (s.folder.kind === 'path') return lastName(this.placeNames, s.folder.words);
    const path = this.nav.path.get();
    const walked =
      path.length === 1 ? walkFor(this.nav, this.trail)?.folders.at(-1)?.name : undefined;
    return path.at(-1)?.name || walked?.text || shortId(s.folder.directory);
  }

  /** Whether the folder on screen is the realm's shared root (however it was opened). */
  #isRoot(s: Extract<ListingState, { phase: 'page' }>): boolean {
    const efs = verifiedEfs(this.host.reader.get());
    return efs !== undefined && sameParent(rootFolder(efs), s.folder);
  }

  #summary(s: Extract<ListingState, { phase: 'page' }>) {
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
                      author: authorLabel(
                        verifiedEfs(this.host.reader.get()),
                        owner,
                        undefined,
                        this.host.names.get(),
                      ),
                    })
                  : nothing
        }
      </p>
      <p>${counts}</p>
    </div>`;
  }

  /** "Write a README": README.md, written in the Preview's editor, as "New text file" names it. */
  async #writeReadme(s: Extract<ListingState, { phase: 'page' }>, route: string): Promise<void> {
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
        // Every word, never a label: the review says which shared path it writes to.
        folderName: pathShown(folder) ?? '',
        name: 'README.md',
        route,
        ...(s.unregistered ? { newPath: true } : {}),
      });
    } catch (error) {
      console.error(error);
      this.#readmeFailed.set(true);
    }
  }

  /** "Edit README": opens it as its row would, and asks the Preview to open its editor on it. */
  #editReadme(
    s: Extract<ListingState, { phase: 'page' }>,
    row: FolderRow,
    readmeLink: string,
  ): void {
    if (row.target?.kind !== 'file') return;
    const efs = verifiedEfs(this.host.reader.get());
    if (efs)
      this.nav.rememberLens(row.target.subject, placeLens(efs, s.folder, readerOf(this.host)));
    this.nav.rememberName(row.target.subject, row.name);
    const here = this.host.location.get();
    this.nav.editOnOpen(row.target.subject, here.kind === 'realm' ? here.link : undefined);
    this.host.openLink(readmeLink);
  }

  /**
   * The tag or address shown in Entries when it isn't shown as a folder: a tag that is also a shared
   * path (its words) is a folder here, with its README, poll and look (PM 2026-12-09).
   */
  #notFolder(): PlaceLink | undefined {
    const place = this.place?.get();
    return place?.status === 'topic' && place.words ? undefined : place;
  }

  /**
   * The Lens the look is read in: the poll file itself, its choices and the theme they name. At a
   * shared path anyone may name a `view.poll.json` or a `themes/paper.css`, so all of it is read
   * from the one author whose poll entry the view shows (PM 2026-12-09): the poll's content and
   * what it names can never come from two authors. In a folder or a home, the place's Lens.
   */
  #lookLens(efs: Efs, s: Extract<ListingState, { phase: 'page' }>): Lens {
    const author = pollRow(s.rows)?.author;
    return s.folder.kind === 'path' && author
      ? efs.lens.from([author])
      : placeLens(efs, s.folder, readerOf(this.host));
  }

  /** The folder's poll, in the chrome above its own area: it chooses the folder's view. */
  #poll(s: Extract<ListingState, { phase: 'page' }>) {
    const row = pollRow(s.rows);
    const efs = verifiedEfs(this.host.reader.get());
    if (row?.target?.kind !== 'file' || !efs) return nothing;
    return html`<efs-files-poll
      .host=${this.host}
      .efs=${efs}
      .file=${row.target}
      .lens=${this.#lookLens(efs, s)}
      .onWinner=${(winner: PollWinner | undefined) => {
        const folder = parentKey(s.folder);
        const was = this.#winner.get();
        if (was?.folder === folder && was.winner.target === winner?.target) return;
        this.#winner.set(winner ? { folder, winner } : undefined);
      }}
    ></efs-files-poll>`;
  }

  /** Publishes whether a theme applies, after the signal-tracked update (no writes inside it). */
  override updated(): void {
    const themed = this.themed;
    const now = this.#themedNow;
    if (themed) queueMicrotask(() => themed.get() !== now && themed.set(now));
  }

  override render() {
    const s = this.shown.get();
    const t = this.host.translator.t.bind(this.host.translator);
    const page = s?.phase === 'page' && !this.#notFolder() && !readerNotice(this, this.host, t);
    const poll = page && s?.phase === 'page' ? this.#poll(s) : nothing;
    const view = this.#view.get();
    const plain = s?.phase === 'page' && this.host.plainViews.get().has(parentKey(s.folder));
    // Only the folder itself is ever themed: a reader notice (its Retry and Settings buttons) or a
    // place shows in a plain box, so a theme's ::part() never reaches a control.
    const theme = page && view.phase === 'themed' && !plain ? view.sheet : undefined;
    this.#themedNow = theme !== undefined;
    // Chrome first (what the poll chose, the plain-view switch, the poll itself), then the
    // folder's own area, where only the theme applies.
    const actions = page && s?.phase === 'page' ? this.#readmeActions(s) : nothing;
    // Themed, a chrome line marks where the folder's own look begins.
    const edge = theme
      ? html`<p class="efs-quiet efs-view-edge">${t('files.view.edge')}</p>`
      : nothing;
    return html`${page && s?.phase === 'page' ? this.#viewBar(s, view, plain) : nothing}${poll}${actions}${edge}
      <efs-files-folder-view .content=${this.#content()} .theme=${theme}></efs-files-folder-view>`;
  }

  /** What the folder's poll chose, and the switch that views this folder plain (chrome). */
  #viewBar(s: Extract<ListingState, { phase: 'page' }>, view: FolderViewState, plain: boolean) {
    if (view.phase === 'none' || !pollRow(s.rows)) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    const folder = parentKey(s.folder);
    const line =
      view.phase === 'loading'
        ? html`<wa-spinner></wa-spinner> ${t('files.view.loading', { label: view.label })}`
        : plain
          ? t('files.view.plainOn', { label: view.label })
          : view.phase === 'themed'
            ? t('files.view.themed', { label: view.label })
            : t('files.view.notUsed', { label: view.label });
    return html`<div class="wa-stack wa-gap-2xs efs-view-bar" data-phase=${view.phase}>
      <div class="wa-cluster wa-gap-s efs-view-bar-row">
        <p class="efs-view-caption" role="status">${line}</p>
        <label class="efs-view-plain">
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
        </label>
      </div>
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

  /**
   * The README's Edit or Write button (docs/v1-parity.md, F5), in chrome above the folder's own
   * area so no theme can hide or restyle it (docs/design/themes.md).
   */
  #readmeActions(s: Extract<ListingState, { phase: 'page' }>) {
    const t = this.host.translator.t.bind(this.host.translator);
    const readme = this.#readme.get();
    const row = readmeRow(s.rows);
    const location = this.host.location.get();
    const readmeLink =
      row?.target?.kind === 'file' && location.kind === 'realm'
        ? fileLink(s.folder, row.name, row.target.subject)
        : undefined;
    // Where this person can write: a folder or a shared path (a file named README.md there; an
    // address's README is its owner's business), never on a shared gateway.
    const writable =
      (s.folder.kind === 'folder' || s.folder.kind === 'path') &&
      location.kind === 'realm' &&
      this.composer !== undefined &&
      !this.host.saving.hosting.shared;
    // Edit: the README shown (verified text) opens in the Preview's editor.
    const edit =
      writable && readme.phase === 'shown' && row?.target?.kind === 'file' && readmeLink
        ? html`<div class="wa-cluster wa-gap-xs">
            <wa-button
              size="s"
              class="efs-readme-edit"
              @click=${() => this.#editReadme(s, row, readmeLink)}
              ><span slot="start">${appIcon('pen-to-square')}</span>${t('files.overview.readmeEdit')}</wa-button
            >
          </div>`
        : nothing;
    // Write: none on any page of the folder (all read: one on a later page isn't missed).
    const write =
      writable && !row && s.next === undefined && location.kind === 'realm'
        ? html`<div class="wa-cluster wa-gap-xs">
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
          </div>`
        : nothing;
    return html`${edit}${write}`;
  }

  /** The folder's own area: its README or summary, then its entries (the theme's surface). */
  #content() {
    const body = this.#contentBody();
    const s = this.shown.get();
    const t = this.host.translator.t.bind(this.host.translator);
    if (s?.phase !== 'page' || this.#notFolder() || readerNotice(this, this.host, t)) return body;
    return html`${body}${this.#list(s)}`;
  }

  /**
   * The folder's entries as its view shows them (docs/design/themes.md, the theme surface):
   * opening one does what the Entries pane does. Other and invalid rows stay in Entries.
   */
  #list(s: Extract<ListingState, { phase: 'page' }>) {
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
        // As its Entries row links it: readable at a shared path.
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

  #contentBody() {
    const t = this.host.translator.t.bind(this.host.translator);
    const notice = readerNotice(this, this.host, t);
    if (notice) return html`<div class="wa-stack wa-gap-m efs-files-empty">${notice}</div>`;
    const place = this.#notFolder();
    if (place) {
      return html`<p class="efs-quiet efs-overview-place">
        ${t(place.status === 'topic' ? 'files.overview.tag' : 'files.overview.address')}
      </p>`;
    }
    const s = this.shown.get();
    if (!s) return html`<p class="efs-quiet">${t('files.overview.empty')}</p>`;
    // Never a blank pane: what the read said, in a line (Entries has the details and Retry).
    if (s.phase === 'loading') return nothing;
    if (s.phase !== 'page')
      return html`<p class="efs-quiet efs-overview-unread" data-phase=${s.phase}>
        ${t(
          s.phase === 'absent'
            ? 'files.overview.absent'
            : s.phase === 'invalid'
              ? 'files.overview.invalid'
              : 'files.overview.unread',
        )}
      </p>`;
    const readme = this.#readme.get();
    const row = readmeRow(s.rows);
    const location = this.host.location.get();
    const readmeLink =
      row?.target?.kind === 'file' && location.kind === 'realm'
        ? fileLink(s.phase === 'page' ? s.folder : undefined, row.name, row.target.subject)
        : undefined;
    const caption = row
      ? html`<p class="efs-quiet efs-readme-caption">
          ${
            readmeLink && location.kind === 'realm'
              ? html`<a
                  href=${formatRealmRoute(location.realm, readmeLink)}
                  translate="no"
                  dir="auto"
                  @click=${(event: MouseEvent) => {
                    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
                      return;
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
        </p>`
      : nothing;
    if (readme.phase === 'shown') {
      return html`<section class="wa-stack wa-gap-s efs-readme" aria-label=${t('files.overview.readme')}>
        ${caption}
        <div class="efs-readme-body" translate="no" dir="auto">${renderMarkdown(readme.blocks, this.#resolve)}</div>
        ${readme.truncated ? html`<p class="efs-quiet">${t('files.preview.truncated')}</p>` : nothing}
      </section>`;
    }
    return html`<div class="wa-stack wa-gap-m">
      ${this.#summary(s)}
      ${
        readme.phase === 'reading'
          ? html`<p class="efs-quiet" role="status"><wa-spinner></wa-spinner> ${t('files.overview.readmeReading')}</p>`
          : readme.phase === 'not-shown'
            ? html`${caption}<p class="efs-quiet efs-readme-not-shown">
                ${t(
                  readme.why === 'too-large'
                    ? 'files.overview.readmeTooLarge'
                    : readme.why === 'not-text'
                      ? 'files.overview.readmeNotText'
                      : 'files.overview.readmeUnavailable',
                )}
              </p>`
            : nothing
      }
    </div>`;
  }
}
