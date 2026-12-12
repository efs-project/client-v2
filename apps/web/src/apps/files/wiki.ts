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
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import {
  type ListingState,
  notFolder,
  placeLens,
  readmeRow,
  type ShownListing,
  settingLens,
} from './folder-model.ts';
import {
  type FrontPage,
  frontPage,
  holdLastPage,
  type PageRead,
  pageToRead,
  placeWinner,
} from './front-page.ts';
import type { SettingSinks } from './governance.ts';
import { type Block, parseMarkdown } from './markdown.ts';
import { resolveMarkdownLink } from './markdown-links.ts';
import { type LinkResolver, renderMarkdown } from './markdown-view.ts';
import { type FolderNav, parentKey } from './navigation.ts';
import { readerNotice } from './notice.ts';
import { readerOf } from './object-kind.ts';
import type { PollWinner } from './poll-model.ts';
import { type PollDecides, settingRow } from './polls.ts';
import { type PreviewReads, runPreview } from './preview-model.ts';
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
      /**
       * A new winner's label while its look is read: this sheet stays on until then, and the bar
       * says the new look is being read (never this label beside the poll's new "Shown now").
       */
      readonly next?: string;
    }
  | { readonly phase: 'plain'; readonly label: string; readonly why: PlainWhy };

type Page = Extract<ListingState, { phase: 'page' }>;

export class EfsFilesWiki extends EfsElement {
  static override properties = {
    host: { attribute: false },
    nav: { attribute: false },
    shown: { attribute: false },
    place: { attribute: false },
    settings: { attribute: false },
    showPoll: { attribute: false },
  };
  declare host: AppHost;
  declare nav: FolderNav;
  /** What the Files pane shows now (published by the listing). */
  declare shown: ReadonlySignal<ShownListing | undefined>;
  /** A tag or an address shown in Files instead of a folder: no folder's README then. */
  declare place: ReadonlySignal<PlaceLink | undefined> | undefined;
  /** What the folder's setting polls decided (the Governance pane's), each for its place. */
  declare settings: SettingSinks | undefined;
  /**
   * Shows a setting's poll in the Governance pane: the place's own link, with that pane brought to
   * the front (entry.ts). Undefined: the link only.
   */
  declare showPoll: ((decides: PollDecides, placeLink: string) => void) | undefined;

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
  /** The folder the view was read for: a new winner there keeps the theme while it is read. */
  #viewHere: string | undefined;
  /** The winner (its target) the view was read for: only another one is said as new. */
  #viewTarget: string | undefined;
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
      const w = this.settings?.look.get();
      const here = s ? parentKey(s.folder) : undefined;
      // A stale winner (its poll's last read failed for now) still applies: no flash (placeWinner).
      const won = here && s && settingRow(s.rows, 'look') ? placeWinner(w, here) : undefined;
      const key = efs && won && here ? `${here}|${won.target}|${reduceMotion}` : undefined;
      if (key === this.#viewKey) return;
      this.#viewKey = key;
      this.#viewRun?.abort();
      if (!key || !efs || !won || !s) {
        this.#viewHere = undefined;
        this.#viewTarget = undefined;
        queueMicrotask(() => this.#view.set({ phase: 'none' }));
        return;
      }
      const run = new AbortController();
      this.#viewRun = run;
      const folder = s.folder;
      const lens = settingLens(efs, s.folder, s.rows, readerOf(this.host), 'look');
      // A new winner for the same folder: its theme stays until the next one is read (no flash to
      // the default look between); another folder starts with the spinner.
      const hold = this.#viewHere === here && this.#view.get().phase === 'themed';
      const another = this.#viewTarget?.toLowerCase() !== won.target.toLowerCase();
      this.#viewHere = here;
      this.#viewTarget = won.target;
      // From the moment the winner changes the bar says its look is being read, in the same
      // update as the poll's new "Shown now": held (the last theme stays on meanwhile), or with
      // the spinner in its place.
      queueMicrotask(() => {
        if (run.signal.aborted) return;
        const was = this.#view.get();
        if (hold && was.phase === 'themed') {
          if (another) this.#view.set({ ...was, next: won.label });
        } else this.#view.set({ phase: 'loading', label: won.label });
      });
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
    return {
      place,
      poll: settingRow(s.rows, 'front-page') !== undefined,
      outcome: this.settings?.['front-page'].get(),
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
    if (!s) return nothing;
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
   * Whether the Wiki says what a setting poll chose (its look, its front page): then its view bar
   * shows, and the Plain view switch in the pane's header with it.
   */
  #settingShown(s: Page, view: FolderViewState, front: FrontPage | undefined): boolean {
    const look = view.phase !== 'none' && settingRow(s.rows, 'look') !== undefined;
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

  /**
   * What the folder's setting polls chose (its look, its front page), in chrome; its Plain view
   * switch is in the pane's header. Shown while either poll is there.
   */
  #viewBar(s: Page, view: FolderViewState, plain: boolean, front: FrontPage | undefined) {
    if (!this.#settingShown(s, view, front)) return nothing;
    const look = view.phase !== 'none' && settingRow(s.rows, 'look') !== undefined;
    const frontLine = this.#frontLine(s, front);
    const t = this.host.translator.t.bind(this.host.translator);
    const folder = parentKey(s.folder);
    // The look's poll kept its last winner through a read that failed for now: said, with Try again.
    const w = this.settings?.look.get();
    const lookStale =
      look && w?.place === folder && w.outcome.phase === 'won' ? w.outcome.stale : undefined;
    const line = !look
      ? undefined
      : view.phase === 'loading'
        ? html`<wa-spinner></wa-spinner> ${t('files.view.loading', { label: view.label })}`
        : view.phase === 'themed' && view.next !== undefined
          ? html`<wa-spinner></wa-spinner> ${t('files.view.loadingNext', { label: view.next })}`
          : plain
            ? t('files.view.plainOn', { label: view.label })
            : view.phase === 'themed'
              ? t('files.view.themed', { label: view.label })
              : t('files.view.notUsed', { label: view.label });
    const next = view.phase === 'themed' ? view.next : undefined;
    return html`<div
      class="wa-stack wa-gap-2xs efs-view-bar"
      data-phase=${view.phase}
      ?data-next=${next !== undefined}
    >
      ${line === undefined ? nothing : html`<p class="efs-view-caption" role="status">${line}</p>`}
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
      ${
        lookStale && !plain
          ? html`<p class="efs-view-stale" role="status">
              ${this.#staleNote(t('files.view.stale'), lookStale.retry, t)}
            </p>`
          : nothing
      }
      ${frontLine}
    </div>`;
  }

  /**
   * Said after a setting's line when its poll's last read failed for now (PM 2026-12-10): the
   * winner shown is what the chain last told us, with Try again (the poll's own full read).
   */
  #staleNote(text: string, retry: () => void, t: Translator['t']) {
    return html`<span class="efs-quiet efs-setting-stale"
      >${text}
      <wa-button size="s" appearance="plain" @click=${retry}>${t('files.poll.tryAgain')}</wa-button></span
    >`;
  }

  /** A link to a setting's poll: the place's own link, its Governance pane brought forward. */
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

  /**
   * The one chrome line about the front page (front-page.ts): chosen by vote (the question, linked
   * to the poll in Governance, and the page's own link), or why the README is shown instead.
   */
  #frontLine(s: Page, front: FrontPage | undefined) {
    if (!front || (front.show === 'readme' && front.why === undefined)) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    const location = this.host.location.get();
    const seePoll = this.#pollLink(
      s,
      'front-page',
      t('files.wiki.front.seePoll'),
      'efs-front-poll',
    );
    const state = front.show === 'readme' ? front.why : front.show;
    // Waiting: said once, in the README's place (#frontBody).
    if (front.show === 'waiting') return nothing;
    if (front.show === 'page') {
      const pageLink = link({ kind: 'revision', recordId: front.winner.target as never });
      const question = html`<span translate="no" dir="auto">${front.winner.question}</span>`;
      return html`<p class="efs-front-line" data-front=${state} role="status">
        ${t('files.wiki.front.chosen', { label: front.winner.label })}
        ${this.#pollLink(s, 'front-page', question, 'efs-front-poll')}
        <span aria-hidden="true">·</span>
        ${
          location.kind === 'realm'
            ? html`<a
                class="efs-front-page-link"
                href=${formatRealmRoute(location.realm, pageLink)}
                @click=${(event: MouseEvent) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0)
                    return;
                  event.preventDefault();
                  this.host.openLink(pageLink);
                }}
                >${t('files.wiki.front.open')}</a
              >`
            : nothing
        }
        ${front.stale ? this.#staleNote(t('files.wiki.front.stale'), front.stale.retry, t) : nothing}
      </p>`;
    }
    const why =
      front.why === 'plain'
        ? t('files.wiki.front.plain')
        : front.why === 'page-unreadable'
          ? t('files.wiki.front.pageUnreadable', { label: front.winner.label })
          : t('files.wiki.front.pollUnreadable');
    return html`<p class="efs-quiet efs-front-line" data-front=${state} role="status">
      ${why} ${front.why === 'plain' ? nothing : seePoll}
    </p>`;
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
