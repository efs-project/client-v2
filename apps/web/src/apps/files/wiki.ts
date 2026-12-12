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
// - The theme: the winner of the folder's view poll, handed over by the Governance pane through
//   its setting's sink (governance.ts `settings.look`); this pane never reaches into the poll.
// - The front page: the winner of the folder's `wiki.poll.json` (`settings['front-page']`), a
//   revision of a Markdown file, shown in the README's place through the README's own read and
//   formatting, with one line above it in chrome saying it was chosen by vote (front-page.ts). A
//   front-page poll that can't be read shows the README and says so; Plain view shows the README.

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
import { fileSize } from '../../ui/file-size.ts';
import type { MessageId } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import type { Composer } from './compose.ts';
import {
  type ListingState,
  notFolder,
  placeLens,
  readmeRow,
  type ShownListing,
} from './folder-model.ts';
import {
  type FrontPage,
  frontPage,
  holdLastPage,
  type PageRead,
  pageToRead,
  placeWinner,
} from './front-page.ts';
import { type PlaceOutcome, pollIdentity } from './governance.ts';
import { type Block, parseMarkdown } from './markdown.ts';
import { resolveMarkdownLink } from './markdown-links.ts';
import { type LinkResolver, renderMarkdown } from './markdown-view.ts';
import { type FolderNav, parentKey } from './navigation.ts';
import { readerNotice } from './notice.ts';
import { readerOf } from './object-kind.ts';
import type { PlaceSetting, PlaceSettings } from './place-settings.ts';
import type { PollWinner } from './poll-model.ts';
import type { PollDecides } from './polls.ts';
import { type PreviewReads, runPreview } from './preview-model.ts';
import { placeName, readmeWritable, writeReadme } from './readme-write.ts';
import { fileLink, parentLink } from './target.ts';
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

/** What the Wiki's one line under its heading says about the vote that chose its look or page. */
type VoteState =
  | 'chosen'
  | 'default'
  | 'tie'
  | 'stale'
  | 'reading'
  | 'failed'
  | 'plain'
  | 'unusable';

/** Chosen by votes, by a tie (the first tied choice), or the default (no votes yet). */
function byVotes(winner: PollWinner): VoteState {
  return winner.decidedBy === 'tie'
    ? 'tie'
    : winner.decidedBy === 'no-votes'
      ? 'default'
      : 'chosen';
}

/** A poll setting's outcome as the place's (front-page.ts reads it so), when there is one. */
function outcomeAt(
  setting: Extract<PlaceSetting, { status: 'poll' }>,
  place: string,
): PlaceOutcome | undefined {
  return setting.outcome
    ? {
        place,
        poll: pollIdentity(setting.source.file.subject, setting.source.author),
        outcome: setting.outcome,
        ...(setting.mine ? { mine: true as const } : {}),
      }
    : undefined;
}

export class EfsFilesWiki extends EfsElement {
  static override properties = {
    host: { attribute: false },
    nav: { attribute: false },
    shown: { attribute: false },
    place: { attribute: false },
    settings: { attribute: false },
    showPoll: { attribute: false },
    composer: { attribute: false },
  };
  declare host: AppHost;
  declare nav: FolderNav;
  /** What the Files pane shows now (published by the listing). */
  declare shown: ReadonlySignal<ShownListing | undefined>;
  /** A tag or an address shown in Files instead of a folder: no folder's README then. */
  declare place: ReadonlySignal<PlaceLink | undefined> | undefined;
  /**
   * The settings of the place on screen (place-settings.ts): its look and its front page, asked by
   * `settingFor` only. Nothing here reads the listing or a DataType for a setting.
   */
  declare settings: PlaceSettings | undefined;
  /**
   * Shows a setting's poll in the Governance pane: the place's own link, with that pane brought to
   * the front (entry.ts). Undefined: the link only.
   */
  declare showPoll: ((decides: PollDecides, placeLink: string) => void) | undefined;
  /** "New text file"'s composer: "Write the front page" starts README.md with it. */
  declare composer: Composer | undefined;

  #readme = state<Readme>({ phase: 'none' });
  /** "Write the front page" couldn't be started (a shared path's key couldn't be worked out). */
  #writeFailed = state(false);
  #loaded: string | undefined;
  #run: AbortController | undefined;
  /** Bumped when a save of the README lands, so it is read again. */
  #generation = state(0);
  #synced = new Set<string>();
  /** The chosen view, read for `key` (view-load.ts). */
  #view = state<FolderViewState>({ phase: 'none' });
  #viewKey: string | undefined;
  #viewRun: AbortController | undefined;
  /** The folder the view was read for: a new winner there keeps the theme while it is read. */
  #viewHere: string | undefined;
  /** The plain-view switch is being saved (a local setting). */
  #savingPlain = state(false);
  /** prefers-reduced-motion: reduce, followed live (a change reads the theme again). */
  #reduceMotion = state(false);
  /** The front page the folder's poll chose, read for `#pageKey` (front-page.ts). */
  #frontRead = state<PageRead | undefined>(undefined);
  #pageKey: string | undefined;
  #pageRun: AbortController | undefined;
  /** The last front page shown, and where: held while a new winner's page is read. */
  #frontLast: { readonly place: string; readonly front: FrontPage } | undefined;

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
      const here = s ? parentKey(s.folder) : undefined;
      const look = this.#setting(here, 'look');
      // A stale winner (its poll's last read failed for now) still applies: no flash (placeWinner).
      const won =
        here && look?.status === 'poll' ? placeWinner(outcomeAt(look, here), here) : undefined;
      const key = efs && won && here ? `${here}|${won.target}|${reduceMotion}` : undefined;
      if (key === this.#viewKey) return;
      this.#viewKey = key;
      this.#viewRun?.abort();
      if (!key || !efs || !won || !s) {
        this.#viewHere = undefined;
        queueMicrotask(() => this.#view.set({ phase: 'none' }));
        return;
      }
      const run = new AbortController();
      this.#viewRun = run;
      const folder = s.folder;
      const lens = look?.status === 'poll' ? look.source.lens : placeLens(efs, folder, undefined);
      // A new winner for the same folder: its theme stays until the next one is read (no flash to
      // the default look between); another folder starts with the spinner.
      const hold = this.#viewHere === here && this.#view.get().phase === 'themed';
      this.#viewHere = here;
      if (!hold) queueMicrotask(() => this.#view.set({ phase: 'loading', label: won.label }));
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
    // The front page the folder's poll chose: its revision, read as the README is.
    effect(scope, () => {
      const efs = verifiedEfs(this.host.reader.get());
      const input = this.#frontInput();
      const won = input ? pageToRead(input) : undefined;
      const key = efs && won ? won.target.toLowerCase() : undefined;
      if (key === this.#pageKey) return;
      this.#pageKey = key;
      this.#pageRun?.abort();
      if (!efs || !won) return;
      const run = new AbortController();
      this.#pageRun = run;
      queueMicrotask(() => this.#readPage(efs, won, run));
    });
    scope.signal.addEventListener('abort', () => {
      this.#run?.abort();
      this.#viewRun?.abort();
      this.#pageRun?.abort();
    });
  }

  /**
   * Focuses the line that says what the front page is (the Selected item's "The front page is now
   * …" brought the Wiki forward): scrolled into view, then focused, once it is drawn.
   */
  focusFront(): void {
    void this.updateComplete.then(() => {
      const line = this.querySelector<HTMLElement>('.efs-vote-line');
      if (!line) return;
      line.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      line.focus({ preventScroll: true });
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

  /** What front-page.ts decides from, for the folder on screen (no page read): none off a folder. */
  #frontInput(): Omit<Parameters<typeof frontPage>[0], 'page'> | undefined {
    const s = this.#page();
    if (!s) return undefined;
    const place = parentKey(s.folder);
    const front = this.#setting(place, 'front-page');
    return {
      place,
      poll: front?.status === 'poll',
      outcome: front?.status === 'poll' ? outcomeAt(front, place) : undefined,
      plain: this.host.plainViews.get().has(place),
    };
  }

  /** The winning page's text, through the README's read (VERIFIED text only, formatted). */
  #readPage(efs: Efs, won: PollWinner, run: AbortController): void {
    const target = won.target;
    this.#frontRead.set({ target, phase: 'reading' });
    const notShown = () => {
      if (!run.signal.aborted) this.#frontRead.set({ target, phase: 'not-shown' });
    };
    loadReads()
      .then((reads) =>
        runPreview(reads, efs, { kind: 'revision', recordId: target as never }, run.signal, (p) => {
          if (run.signal.aborted) return;
          if (p.phase === 'too-large' || p.phase === 'not-present') notShown();
          else if (p.phase === 'read') {
            const c = p.content;
            if (c?.kind === 'text')
              this.#frontRead.set({
                target,
                phase: 'shown',
                blocks: parseMarkdown(c.text),
                truncated: c.truncated,
              });
            else notShown();
          }
        }),
      )
      .catch((error: unknown) => {
        if (run.signal.aborted) return;
        console.error(error);
        notShown();
      });
  }

  /** What the README's place shows now (front-page.ts). */
  #front(): FrontPage | undefined {
    const input = this.#frontInput();
    if (!input) return undefined;
    const last = this.#frontLast?.place === input.place ? this.#frontLast.front : undefined;
    const front = holdLastPage(frontPage({ ...input, page: this.#frontRead.get() }), last);
    this.#frontLast = { place: input.place, front };
    return front;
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
    if (!s) {
      // Always there at a place (James, 2026-12-12): where its read failed, one quiet line says
      // why. While the place is still read: nothing yet (no line a moment before the page).
      const shown = this.shown.get();
      const why = shown && shown.phase !== 'page' ? t('files.wiki.unread') : undefined;
      return why ? html`<p class="efs-quiet efs-wiki-why" role="status">${why}</p>` : nothing;
    }
    if (!readmeRow(s.rows)) {
      const front = this.#setting(parentKey(s.folder), 'front-page')?.status;
      // Not known yet: nothing (no "no front page" a moment before a voted one).
      if (front === 'reading' || front === undefined) return nothing;
      if (front !== 'poll') return this.#noFront(s);
    }
    const view = this.#view.get();
    const plain = this.host.plainViews.get().has(parentKey(s.folder));
    const theme = view.phase === 'themed' && !plain ? view.sheet : undefined;
    // Chrome first (what the poll chose; the plain-view switch and Edit README are in the pane's
    // header, headerActions), then the folder's own area, where only the theme applies. The area
    // reads as the page (James, 2026-12-11: no frame, no caption): what confines the theme is its
    // containment and the sanitizer, not a visible edge.
    const front = this.#front();
    return html`${this.#viewBar(s, view, plain, front)}
      <efs-files-folder-view .content=${this.#content(s, front)} .theme=${theme}></efs-files-folder-view>`;
  }

  /**
   * A folder with no front page (no README, no poll choosing one): the Wiki is still there (James,
   * 2026-12-12: "Always show the community wiki"), at its floor width (entry.ts `quiet`), with one
   * quiet line and, for a connected person who can write here, "Write the front page": the Add
   * menu's "Write a README" (readme-write.ts).
   */
  #noFront(s: Page) {
    const t = this.host.translator.t.bind(this.host.translator);
    const location = this.host.location.get();
    const writable =
      location.kind === 'realm' &&
      this.composer !== undefined &&
      readerOf(this.host) !== undefined &&
      !this.host.saving.hosting.shared &&
      readmeWritable(s, false);
    const write = async () => {
      if (location.kind !== 'realm') return;
      this.#writeFailed.set(false);
      const efs = verifiedEfs(this.host.reader.get());
      const name = placeName(this.nav, t('files.location.root'));
      if (!(await writeReadme(this.composer, efs, s, name, location.link))) {
        this.#writeFailed.set(true);
      }
    };
    return html`<div class="wa-stack wa-gap-s efs-wiki-empty">
      <p class="efs-quiet">${t('files.wiki.noFront')}</p>
      ${
        writable
          ? html`<div class="wa-cluster wa-gap-xs">
              <wa-button size="s" class="efs-front-write" @click=${() => void write()}
                ><span slot="start">${appIcon('file')}</span>${t('files.wiki.writeFront')}</wa-button
              >
              ${
                this.#writeFailed.get()
                  ? html`<span class="efs-quiet" role="status">${t('files.overview.readmeWriteFailed')}</span>`
                  : nothing
              }
            </div>`
          : nothing
      }
    </div>`;
  }

  /**
   * Whether the Wiki says what a setting poll chose (its look, its front page): then its view bar
   * shows, and the Plain view switch in the pane's header with it.
   */
  #settingShown(s: Page, view: FolderViewState, front: FrontPage | undefined): boolean {
    const look =
      view.phase !== 'none' && this.#setting(parentKey(s.folder), 'look')?.status === 'poll';
    const frontPoll = front !== undefined && !(front.show === 'readme' && front.why === undefined);
    return look || frontPoll;
  }

  /**
   * The pane's header (ViewDescriptor `headerActions`), chrome never in the folder's own area:
   * Plain view, and Edit README as a pencil at the inline end (James, 2026-12-11: "little edit
   * buttons next to the header text on columns").
   */
  headerActions() {
    const t = this.host.translator.t.bind(this.host.translator);
    const s = readerNotice(this, this.host, t) ? undefined : this.#page();
    if (!s) return nothing;
    const front = this.#front();
    const plain = this.#plainSwitch(s, front);
    // Edit README only while the README is what the area shows (not under a voted front page).
    const edit = front === undefined || front.show === 'readme' ? this.#editAction(s) : nothing;
    if (plain === nothing && edit === nothing) return nothing;
    return html`${plain}${edit}`;
  }

  /**
   * The switch that views this folder plain (no theme, and its README in place of a front page
   * chosen by vote). Shown whenever the view bar says what the folder's setting polls chose.
   */
  #plainSwitch(s: Page, front: FrontPage | undefined) {
    const t = this.host.translator.t.bind(this.host.translator);
    if (!this.#settingShown(s, this.#view.get(), front)) return nothing;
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

  /** A setting of the place on screen (place-settings.ts), or undefined with none on screen. */
  #setting(place: string | undefined, key: PollDecides): PlaceSetting | undefined {
    return place === undefined ? undefined : this.settings?.settingFor(place, key);
  }

  /**
   * What the folder's setting polls chose, in chrome, as ONE small line under the Wiki's heading
   * (2026-12-12): "Chosen by vote · See the vote", or its other words for no votes yet, a tie, a
   * reading that couldn't be refreshed, Plain view, or a choice that can't be shown. It speaks for
   * the front page's poll where one decides it, else for the look's; "See the vote" opens that
   * poll, selected, in Governance. A theme that couldn't be used, or was trimmed, keeps its own
   * quiet reason after it. The Plain view switch is in the pane's header.
   */
  #viewBar(s: Page, view: FolderViewState, plain: boolean, front: FrontPage | undefined) {
    if (!this.#settingShown(s, view, front)) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    const folder = parentKey(s.folder);
    const said = this.#voteState(folder, view, plain, front);
    if (!said) return nothing;
    const { decides, state, stale } = said;
    const words: Record<VoteState, MessageId> = {
      chosen: 'files.wiki.vote.chosen',
      default: 'files.wiki.vote.default',
      tie: 'files.wiki.vote.tie',
      stale: 'files.wiki.vote.stale',
      reading: 'files.wiki.vote.reading',
      failed: 'files.wiki.vote.failed',
      plain: 'files.wiki.vote.plain',
      unusable: 'files.wiki.vote.unusable',
    };
    const lookShown = decides === 'look' || this.#setting(folder, 'look')?.status === 'poll';
    // The look the vote chose, by its choice's label, for tests and tools (the line names no choice).
    const lookLabel = view.phase === 'none' ? undefined : view.label;
    return html`<div
      class="wa-stack wa-gap-2xs efs-view-bar"
      data-phase=${view.phase}
      data-look=${lookLabel ?? nothing}
    >
      <p
        class="efs-quiet efs-vote-line"
        data-state=${state}
        data-decides=${decides}
        role="status"
        tabindex="-1"
      >
        ${state === 'reading' ? html`<wa-spinner></wa-spinner>` : nothing}
        ${t(words[state])}
        <span aria-hidden="true">·</span>
        ${this.#pollLink(s, decides, t('files.wiki.vote.see'), 'efs-vote-see')}
        ${
          stale
            ? html`<wa-button size="s" appearance="plain" class="efs-vote-retry" @click=${stale.retry}
                >${t('files.poll.tryAgain')}</wa-button
              >`
            : nothing
        }
      </p>
      ${
        lookShown && view.phase === 'plain' && !plain
          ? html`<p class="efs-quiet efs-view-why">
              ${t(PLAIN_WHY[view.why])} ${t('files.view.why')}
              <code translate="no" dir="ltr">${view.why}</code>
            </p>`
          : lookShown && view.phase === 'themed' && view.dropped > 0 && !plain
            ? html`<p class="efs-quiet efs-view-dropped">
                ${t('files.view.dropped', { count: view.dropped })}
              </p>`
            : nothing
      }
    </div>`;
  }

  /** What the one line says, and for which poll: the front page's where it decides, else the look's. */
  #voteState(
    folder: string,
    view: FolderViewState,
    plain: boolean,
    front: FrontPage | undefined,
  ):
    | { decides: PollDecides; state: VoteState; stale?: { readonly retry: () => void } }
    | undefined {
    if (front && !(front.show === 'readme' && front.why === undefined)) {
      const decides = 'front-page' as const;
      if (front.show === 'waiting') return { decides, state: 'reading' };
      if (front.show === 'page') {
        if (front.stale) return { decides, state: 'stale', stale: front.stale };
        return { decides, state: byVotes(front.winner) };
      }
      if (front.why === 'plain') return { decides, state: 'plain' };
      return { decides, state: front.why === 'page-unreadable' ? 'unusable' : 'failed' };
    }
    const look = this.#setting(folder, 'look');
    if (look?.status !== 'poll' || view.phase === 'none') return undefined;
    const decides = 'look' as const;
    if (view.phase === 'loading') return { decides, state: 'reading' };
    if (plain) return { decides, state: 'plain' };
    if (view.phase === 'plain') return { decides, state: 'unusable' };
    const w = look.outcome;
    if (w?.phase === 'won' && w.stale) return { decides, state: 'stale', stale: w.stale };
    return { decides, state: w?.phase === 'won' ? byVotes(w.winner) : 'chosen' };
  }

  /** A link to a setting's poll: the place's own link; pressed, the poll selected in Governance. */
  #pollLink(s: Page, decides: PollDecides, text: unknown, cls: string) {
    const location = this.host.location.get();
    if (location.kind !== 'realm') return text;
    const placeLink = parentLink(s.folder);
    return html`<a
      class=${cls}
      href=${formatRealmRoute(location.realm, placeLink)}
      @click=${(event: MouseEvent) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) return;
        if (!this.showPoll) return;
        event.preventDefault();
        this.showPoll(decides, placeLink);
      }}
      >${text}</a
    >`;
  }

  /** The README's link, as its Files row links it (readable at a shared path). */
  #readmeLink(s: Page, row: FolderRow | undefined): string | undefined {
    const location = this.host.location.get();
    return row?.target?.kind === 'file' && location.kind === 'realm'
      ? fileLink(s.folder, row.name, row.target.subject)
      : undefined;
  }

  /**
   * Edit README (docs/v1-parity.md, F5): a pencil in the pane's header, chrome, so no theme can
   * hide or restyle it (docs/design/themes.md). "Write a README" is the Overview's: this pane is
   * shown only where there is one. Shown only where it can act (as before): nothing disabled.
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
    return html`<wa-button
        size="s"
        appearance="plain"
        id="efs-readme-edit"
        class="efs-readme-edit"
        @click=${() => this.#editReadme(s, row, readmeLink)}
        >${appIcon('pencil', t('files.overview.readmeEdit'))}</wa-button
      ><wa-tooltip for="efs-readme-edit" placement="bottom"
        >${t('files.overview.readmeEdit')}</wa-tooltip
      >`;
  }

  /**
   * The folder's own area: its README (or the front page its poll chose, in the README's place and
   * through the README's formatting), then its entries (the theme's surface).
   */
  #content(s: Page, front: FrontPage | undefined) {
    return html`${this.#frontBody(s, front)}${this.#list(s)}`;
  }

  /** The README's place: the front page, a wait for it, or the README itself. */
  #frontBody(s: Page, front: FrontPage | undefined) {
    const t = this.host.translator.t.bind(this.host.translator);
    if (front?.show === 'waiting')
      return html`<p class="efs-quiet" role="status"><wa-spinner></wa-spinner> ${t('files.wiki.front.reading')}</p>`;
    if (front?.show === 'page')
      return html`<section
        class="wa-stack wa-gap-s efs-readme efs-front-page"
        aria-label=${t('files.wiki.front.region')}
      >
        <div class="efs-readme-body" translate="no" dir="auto">${renderMarkdown(front.blocks, this.#resolve)}</div>
        ${front.truncated ? html`<p class="efs-quiet">${t('files.preview.truncated')}</p>` : nothing}
      </section>`;
    return this.#readmeBody(s);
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
            ? html`<span class="efs-view-size">${fileSize(row.size)}</span>`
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
