// The Wiki pane: the folder on screen's wiki page, formatted (the EFS Markdown subset), as a git
// repository shows its README, in the folder's own area (efs-files-folder-view). Always there at a
// place (James, 2026-12-10/12: dedicated panes for anything important).
//
// - The wiki page is the folder's own entry named wiki.md, else README.md (each exact, then in any
//   case; James, 2026-12-13: a folder written with a README keeps its page), found by
//   wiki-page.ts whatever the Files pane's filter or pages (from the listing's rows when they
//   answer), read in the same place Lens.
// - Only VERIFIED text is formatted (preview-model.ts reads it, as the Preview does); anything
//   else says why.
// - It reads nothing until the person browses (the listing publishes nothing before that).
// - Links: https: opens apart; an EFS object or revision link (parsed by the SDK) opens in the
//   app; anything else (topic and home paths included, which plain words can be) is text.
// - The theme: the winner of the folder's look poll, read by look.ts and applied by the shell to
//   the whole area around the panes; this pane only says what was chosen, and the reason when it
//   can't be used, in one line under its heading, with the Plain view switch in its header.
// - The front page: the winner of the folder's `wiki.poll.json` (`settings['front-page']`), a
//   revision of a Markdown file, shown in the wiki page's place through the wiki page's own read and
//   formatting, with one line above it in chrome saying it was chosen by vote (front-page.ts). A
//   front-page poll that can't be read shows the wiki page and says so; Plain view shows the wiki page.

import type { Efs, Lens } from '@efs/sdk';
import type { FolderRow } from '@efs/sdk/files';
import { formatRealmRoute } from '../../boot/route.ts';
import type { OwnerScope } from '../../platform/scope.ts';
import { type AppHost, PANE_REVEAL_EVENT, type PaneAction } from '../../shell/apps.ts';
import { verifiedEfs } from '../../shell/reader-state.ts';
import { effect } from '../../state/effect.ts';
import { type ReadonlySignal, state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { MessageId } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { labelParts, labelText, visible } from '../../ui/visible-text.ts';
import type { Composer } from './compose.ts';
import { type ListingState, notFolder, placeLens, type ShownListing } from './folder-model.ts';
import {
  type FrontPage,
  frontPage,
  holdLastPage,
  type PageRead,
  pageGone,
  pageToRead,
  placeUnread,
} from './front-page.ts';
import { type PlaceOutcome, pollIdentity } from './governance.ts';
import type { LastSeenWiki } from './last-seen.ts';
import { type LastSeen, rememberSoon } from './last-seen-service.ts';
import { type LookState, unconfirmedLook } from './look.ts';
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
import { fileLink, parentLink } from './target.ts';
import type { PlaceLink } from './topic.ts';
import type { PlainWhy } from './view-model.ts';
import { type WikiPage, type WikiPages, wikiOf } from './wiki-page.ts';
import { placeName, wikiWritable, writeWikiPage } from './wiki-write.ts';

/** Each reason a chosen theme is shown plain, said in a plain sentence before its code. */
const PLAIN_WHY: Readonly<Record<Exclude<PlainWhy, 'theme-contrast'>, MessageId>> = {
  'theme-unreadable': 'files.view.reason.themeUnreadable',
  'theme-too-large': 'files.view.reason.themeTooLarge',
  'theme-unknown': 'files.view.reason.themeUnknown',
  'theme-invalid': 'files.view.reason.themeInvalid',
};

const loadReads = async (): Promise<PreviewReads> => {
  const { openFile, readBytes } = await import('@efs/sdk/files');
  return { openFile, readBytes };
};

type Readme =
  | { readonly phase: 'none' }
  | { readonly phase: 'reading' }
  | {
      readonly phase: 'shown';
      readonly blocks: readonly Block[];
      readonly truncated: boolean;
      /** Its text, for "last seen" (last-seen.ts). */
      readonly text: string;
    }
  /** Found, but not shown: too large, not verified text, or not readable now. */
  | { readonly phase: 'not-shown'; readonly why: 'too-large' | 'not-text' | 'unavailable' };

/** The theme the folder's poll chose: being read, applied, or plain with why (look.ts). */
type FolderViewState = LookState;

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
  | 'unusable'
  /** The look's poll has no votes yet: the folder keeps the app's look (polls.ts setsNothingYet). */
  | 'unvoted'
  /** The look on screen is the one this browser last saw here: being checked, or the check failed. */
  | 'lastSeen'
  | 'lastSeenFailed';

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
    lastSeen: { attribute: false },
    wikiPages: { attribute: false },
  };
  declare host: AppHost;
  declare nav: FolderNav;
  /** What the Files pane shows now (published by the listing). */
  declare shown: ReadonlySignal<ShownListing | undefined>;
  /** A tag or an address shown in Files instead of a folder: no folder's wiki page then. */
  declare place: ReadonlySignal<PlaceLink | undefined> | undefined;
  /**
   * The settings of the place on screen (place-settings.ts): its look and its front page, asked by
   * `settingFor` only. Nothing here reads the listing or a DataType for a setting.
   */
  declare settings: PlaceSettings | undefined;
  /** The theme the folder's look poll chose (look.ts), for the folder on screen. */
  declare look: ReadonlySignal<LookState> | undefined;
  /**
   * Shows a setting's poll in the Governance pane: the place's own link, with that pane brought to
   * the front (entry.ts). Undefined: the link only.
   */
  declare showPoll: ((decides: PollDecides, placeLink: string) => void) | undefined;
  /** "New text file"'s composer: "Write the wiki page" starts wiki.md with it. */
  declare composer: Composer | undefined;
  /**
   * What this browser last saw here (last-seen-service.ts): the page last shown in the wiki page's
   * place, shown, labelled as last seen, until this visit's read replaces it.
   */
  declare lastSeen: LastSeen | undefined;
  /** The folder's wiki page, whatever Files lists (wiki-page.ts). */
  declare wikiPages: WikiPages | undefined;

  #readme = state<Readme>({ phase: 'none' });
  /** The page last handed to "last seen", so the same page isn't written again. */
  #remembered: string | undefined;
  /** "Write the front page" couldn't be started (a shared path's key couldn't be worked out). */
  #writeFailed = state(false);
  #loaded: string | undefined;
  #run: AbortController | undefined;
  /** Bumped when a save of the wiki page lands, so it is read again. */
  #generation = state(0);
  #synced = new Set<string>();
  /** The plain-view switch is being saved (a local setting). */
  #savingPlain = state(false);
  /** prefers-reduced-motion: reduce, followed live (no smooth scroll under it). */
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

  /** The folder's wiki page (wiki-page.ts): never from what the Files filter or pages leave out. */
  #wiki(s: Page): WikiPage {
    return wikiOf(this.wikiPages, s);
  }

  #wikiRow(s: Page): FolderRow | undefined {
    const w = this.#wiki(s);
    return w.status === 'found' ? w.row : undefined;
  }

  start(scope: OwnerScope): void {
    effect(scope, () => {
      const efs = verifiedEfs(this.host.reader.get());
      const s = this.#page();
      const reader = readerOf(this.host);
      const generation = this.#generation.get();
      const row = s ? this.#wikiRow(s) : undefined;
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
    // An edit of the wiki page (or another version of it chosen), saved: read it again.
    effect(scope, () => {
      for (const p of this.host.saving.saves.get()) {
        if (p.state !== 'COMPLETE' || this.#synced.has(p.sequenceId)) continue;
        this.#synced.add(p.sequenceId);
        const e = p.effect as { kind?: string; file?: string } | undefined;
        const s = this.#page();
        const row = s ? this.#wikiRow(s) : undefined;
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
    // Brought into sight because the look changed (after a vote): the folder's area, if it is off
    // screen in this pane, is scrolled into view.
    this.addEventListener(PANE_REVEAL_EVENT, () => this.#showArea(), { signal: scope.signal });
    // The front page the folder's poll chose: its revision, read as the wiki page is.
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
    // What the wiki page's place shows, once read here, handed to "last seen" for next time: the
    // voted front page (a fresh, not stale, winner), or the wiki page where no poll chooses one.
    effect(scope, () => {
      const efs = verifiedEfs(this.host.reader.get());
      const s = this.#page();
      if (!efs || !s || !this.lastSeen) return;
      const place = parentKey(s.folder);
      const part = this.#seenPage(place, s);
      const folder = s.folder;
      if (!part) {
        // The fresh answer is "no page here" now (no votes, a tie that changes nothing, the wiki
        // page masked, hidden or gone): the page remembered is not shown again.
        if (!this.#pageGone(place, s) || this.#remembered === `${place}|gone`) return;
        this.#remembered = `${place}|gone`;
        queueMicrotask(() => this.lastSeen?.disown('wiki'));
        rememberSoon(this.lastSeen, efs, folder, { kind: 'drop', part: 'wiki' });
        return;
      }
      const said = `${place}|${part.kind}|${part.target}|${part.text.length}`;
      if (said === this.#remembered) return;
      this.#remembered = said;
      rememberSoon(this.lastSeen, efs, folder, { kind: 'wiki', wiki: part });
    });
    scope.signal.addEventListener('abort', () => {
      this.#run?.abort();
      this.#pageRun?.abort();
    });
  }

  /** Whether this visit's reads say the place has no page to show (front-page.ts pageGone). */
  #pageGone(place: string, s: Page): boolean {
    const wiki = this.#wiki(s).status;
    return pageGone({
      plain: this.host.plainViews.get().has(place),
      front: this.#setting(place, 'front-page'),
      wikiListed: wiki === 'found' ? true : wiki === 'none' ? false : undefined,
    });
  }

  /** The page this visit has read for the wiki page's place, as "last seen" keeps it. */
  #seenPage(place: string, s: Page): LastSeenWiki | undefined {
    if (this.host.plainViews.get().has(place)) return undefined;
    const front = this.#setting(place, 'front-page');
    if (front?.status === 'poll') {
      const o = front.outcome;
      const read = this.#frontRead.get();
      if (o?.phase !== 'won' || o.stale || read?.phase !== 'shown' || read.text === undefined)
        return undefined;
      if (read.target.toLowerCase() !== o.winner.target.toLowerCase()) return undefined;
      return {
        kind: 'front',
        poll: pollIdentity(front.source.file.subject, front.source.author),
        target: read.target,
        text: read.text,
        truncated: read.truncated,
        seenAt: Date.now(),
      };
    }
    if (front?.status !== 'none') return undefined;
    const readme = this.#readme.get();
    const row = this.#wikiRow(s);
    if (readme.phase !== 'shown' || row?.target?.kind !== 'file') return undefined;
    return {
      kind: 'readme',
      target: row.target.subject,
      text: readme.text,
      truncated: readme.truncated,
      seenAt: Date.now(),
    };
  }

  /**
   * The page last seen in the wiki page's place, while this visit's read hasn't answered (or failed:
   * `failed`), when it is this place's and the same page source: the same front-page poll, or the
   * same wiki page file. `s` undefined: before the folder's page is read (the route's record).
   */
  #lastSeenPage(s: Page | undefined, want: 'front' | 'readme' | 'any'): LastSeenWiki | undefined {
    const r = this.lastSeen?.record.get();
    const w = r?.wiki;
    if (!r || !w || (want !== 'any' && w.kind !== want)) return undefined;
    // Before the folder's page is read: the route's record, never in Plain view for its place.
    if (!s) return this.host.plainViews.get().has(r.place) ? undefined : w;
    const place = parentKey(s.folder);
    if (r.place !== place || this.host.plainViews.get().has(place)) return undefined;
    if (w.kind === 'front') {
      const front = this.#setting(place, 'front-page');
      if (front?.status === 'reading') return w;
      return front?.status === 'poll' &&
        pollIdentity(front.source.file.subject, front.source.author) === w.poll
        ? w
        : undefined;
    }
    const wiki = this.#wiki(s);
    // Not known yet, or not now: the page last seen here stands (labelled), never dropped as gone.
    if (wiki.status === 'reading' || wiki.status === 'unknown') return w;
    const row = wiki.status === 'found' ? wiki.row : undefined;
    return row?.target?.kind === 'file' &&
      row.target.subject.toLowerCase() === w.target.toLowerCase()
      ? w
      : undefined;
  }

  /** When something was last seen, as the page's language writes a date and time. */
  #when(at: number): string {
    return new Intl.DateTimeFormat(document.documentElement.lang || undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(at);
  }

  /** A page last seen, through the wiki page's own Markdown path, labelled with when. */
  #lastSeenBody(w: LastSeenWiki, failed: boolean) {
    const t = this.host.translator.t.bind(this.host.translator);
    const when = this.#when(w.seenAt);
    return html`<section
      class="wa-stack wa-gap-s efs-readme efs-last-seen-page"
      data-last-seen=${failed ? 'failed' : 'checking'}
      aria-label=${t(w.kind === 'front' ? 'files.wiki.front.region' : 'files.overview.readme')}
    >
      <p class="efs-quiet efs-last-seen" role="status">
        ${failed ? nothing : html`<wa-spinner></wa-spinner>`}
        ${t(failed ? 'files.lastSeen.failed' : 'files.lastSeen.checking', { when })}
      </p>
      <div class="efs-readme-body" translate="no" dir="auto">${/* safe-text: the person's Markdown as its own blocks (markdown.ts); no app words inside */ renderMarkdown(parseMarkdown(w.text), this.#resolve)}</div>
      ${w.truncated ? html`<p class="efs-quiet">${t('files.preview.truncated')}</p>` : nothing}
    </section>`;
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

  /** The winning page's text, through the wiki page's read (VERIFIED text only, formatted). */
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
                text: c.text,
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

  /** What the wiki page's place shows now (front-page.ts). */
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
                  ? {
                      phase: 'shown',
                      blocks: parseMarkdown(c.text),
                      truncated: c.truncated,
                      text: c.text,
                    }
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

  /** Which of the wiki page's links may be links (markdown-links.ts). */
  #resolve: LinkResolver = (href) => resolveMarkdownLink(this.host, href);

  /** "Edit wiki page": opens it as its row would, and asks the Preview to open its editor on it. */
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
    // Still connecting (not a failure): the page last seen here stands in for "Connecting…".
    const connecting =
      this.host.reader.get().status === 'OPENING' || this.host.reader.get().status === 'PINNING';
    const early =
      notice && connecting && !notFolder(this.place?.get())
        ? this.#lastSeenPage(undefined, 'any')
        : undefined;
    if (early)
      return html`<efs-files-folder-view .content=${this.#lastSeenBody(early, false)}></efs-files-folder-view>`;
    if (notice) return html`<div class="wa-stack wa-gap-m efs-files-empty">${notice}</div>`;
    const s = this.#page();
    if (!s) {
      // Always there at a place (James, 2026-12-12): where its read failed, one quiet line says
      // why. While the place is still read: nothing yet (no line a moment before the page).
      const why = placeUnread(this.shown.get()) ? t('files.wiki.unread') : undefined;
      if (why) return html`<p class="efs-quiet efs-wiki-why" role="status">${why}</p>`;
      // The page last seen here, from the first paint, until the place is read.
      const seen = notFolder(this.place?.get()) ? undefined : this.#lastSeenPage(undefined, 'any');
      return seen
        ? html`<efs-files-folder-view .content=${this.#lastSeenBody(seen, false)}></efs-files-folder-view>`
        : nothing;
    }
    const wiki = this.#wiki(s).status;
    if (wiki !== 'found') {
      const front = this.#setting(parentKey(s.folder), 'front-page')?.status;
      // Not known yet: nothing (no "no front page" a moment before a voted one), or the front
      // page last seen here.
      if (front === 'reading' || front === undefined) {
        const seen = this.#lastSeenPage(s, 'front');
        return seen
          ? html`<efs-files-folder-view .content=${this.#lastSeenBody(seen, false)}></efs-files-folder-view>`
          : nothing;
      }
      // "No front page" only when every read says so: the wiki page is still being looked for (a
      // page not read yet, Files filtered), or couldn't be, so the page last seen here stays, said
      // so, or a quiet line; never the offer to write one (issue 119).
      if (front !== 'poll' && (wiki !== 'none' || front !== 'none')) {
        const failed = wiki === 'unknown' || front === 'unknown';
        const seen = this.#lastSeenPage(s, 'readme');
        if (seen)
          return html`<efs-files-folder-view .content=${this.#lastSeenBody(seen, failed)}></efs-files-folder-view>`;
        return failed
          ? html`<p class="efs-quiet efs-wiki-why" role="status">${t('files.wiki.unread')}</p>`
          : nothing;
      }
      if (front !== 'poll') return this.#noFront(s);
    }
    const view = this.#view();
    const plain = this.host.plainViews.get().has(parentKey(s.folder));
    // Chrome first (what the poll chose; the plain-view switch and Edit wiki page are in the pane's
    // header, headerActions), then the folder's own area.
    const front = this.#front();
    return html`${this.#viewBar(s, view, plain, front)}
      <efs-files-folder-view .content=${this.#content(s, front)}></efs-files-folder-view>`;
  }

  /** The look's state for the folder on screen; another folder's (just left) counts as none. */
  #view(): FolderViewState {
    const v = this.look?.get() ?? { phase: 'none' };
    const s = this.#page();
    return v.phase !== 'none' && s && v.place === parentKey(s.folder) ? v : { phase: 'none' };
  }

  /**
   * A folder with no front page (no wiki page, no poll choosing one): the Wiki is still there (James,
   * 2026-12-12: "Always show the community wiki"), at its floor width (entry.ts `quiet`), with one
   * quiet line and, for a connected person who can write here, "Write the front page": the Add
   * menu's "Write the wiki page" (readme-write.ts).
   */
  #noFront(s: Page) {
    const t = this.host.translator.t.bind(this.host.translator);
    const location = this.host.location.get();
    const writable =
      location.kind === 'realm' &&
      this.composer !== undefined &&
      readerOf(this.host) !== undefined &&
      !this.host.saving.hosting.shared &&
      // Every page read says there is none (wiki-page.ts): the Files listing's own pages needn't.
      wikiWritable({ folder: s.folder }, false);
    const write = async () => {
      if (location.kind !== 'realm') return;
      this.#writeFailed.set(false);
      const efs = verifiedEfs(this.host.reader.get());
      const name = placeName(this.nav, t('files.location.root'));
      if (!(await writeWikiPage(this.composer, efs, s, name, location.link))) {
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
    // A look last seen here counts whatever the settings say yet: Plain view must be reachable.
    const look =
      view.phase !== 'none' &&
      (this.#setting(parentKey(s.folder), 'theme')?.status === 'poll' ||
        (view.phase === 'themed' && view.lastSeen !== undefined));
    const frontPoll = front !== undefined && !(front.show === 'readme' && front.why === undefined);
    return look || frontPoll;
  }

  /**
   * The pane's header (ViewDescriptor `headerActions`), chrome never in the folder's own area:
   * Plain view, and Edit wiki page as a pencil at the inline end (James, 2026-12-11: "little edit
   * buttons next to the header text on columns").
   */
  headerActions(): readonly PaneAction[] {
    const t = this.host.translator.t.bind(this.host.translator);
    const s = readerNotice(this, this.host, t) ? undefined : this.#page();
    if (!s) {
      // Before the place is read, a look last seen here is on screen: Plain view is there for it.
      const l = this.look?.get();
      const r = this.lastSeen?.record.get();
      return l?.phase === 'themed' && l.lastSeen && r?.place === l.place
        ? [this.#plainFor(l.place)]
        : [];
    }
    const front = this.#front();
    const plain = this.#plainSwitch(s, front);
    // Edit wiki page only while the wiki page is what the area shows (not under a voted front page).
    const edit = front === undefined || front.show === 'readme' ? this.#editAction(s) : undefined;
    return [plain, edit].filter((a): a is PaneAction => a !== undefined);
  }

  /**
   * The switch that views this folder plain (no theme, and its wiki page in place of a front page
   * chosen by vote). Shown whenever the view bar says what the folder's setting polls chose.
   */
  #plainSwitch(s: Page, front: FrontPage | undefined): PaneAction | undefined {
    const t = this.host.translator.t.bind(this.host.translator);
    if (!this.#settingShown(s, this.#view(), front)) return undefined;
    return this.#plainFor(parentKey(s.folder));
  }

  /** Plain view for the place `folder` (navigation.ts parentKey). */
  #plainFor(folder: string): PaneAction {
    const t = this.host.translator.t.bind(this.host.translator);
    return {
      kind: 'switch',
      id: 'view-plain',
      label: t('files.view.plain'),
      checked: this.host.plainViews.get().has(folder),
      disabled: this.#savingPlain.get(),
      onChange: async (checked) => {
        this.#savingPlain.set(true);
        const r = await this.host.setPlainView(folder, checked);
        this.#savingPlain.set(false);
        return r === 'SAVED';
      },
    };
  }

  /** Whether the place's look poll is counted with no votes, so it sets nothing for now. */
  #lookUnvoted(place: string): boolean {
    const look = this.#setting(place, 'theme');
    return look?.status === 'none' && look.unvoted !== undefined;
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
    const folder = parentKey(s.folder);
    // A look poll with no votes sets nothing (no theme, no Plain view to switch), but the line
    // still says why the folder looks as it does, and links to the vote.
    if (!this.#settingShown(s, view, front) && !this.#lookUnvoted(folder)) return nothing;
    const t = this.host.translator.t.bind(this.host.translator);
    const said = this.#voteState(folder, view, plain, front);
    if (!said) return nothing;
    const { decides, state, stale, seenAt } = said;
    const words: Record<VoteState, MessageId> = {
      chosen: 'files.wiki.vote.chosen',
      default: 'files.wiki.vote.default',
      tie: 'files.wiki.vote.tie',
      stale: 'files.wiki.vote.stale',
      reading: 'files.wiki.vote.reading',
      failed: 'files.wiki.vote.failed',
      plain: 'files.wiki.vote.plain',
      unusable: 'files.wiki.vote.unusable',
      unvoted: 'files.wiki.vote.unvoted',
      lastSeen: 'files.lastSeen.checking',
      lastSeenFailed: 'files.lastSeen.failed',
    };
    const lookShown = decides === 'theme' || this.#setting(folder, 'theme')?.status === 'poll';
    // The look the vote chose, by its choice's label, for tests and tools (the line names no choice):
    // never for a look remembered or being replaced, which no vote has vouched for on this visit.
    const lookLabel =
      view.phase === 'none' || (view.phase === 'themed' && (view.lastSeen || view.holding))
        ? undefined
        : view.label;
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
        ${state === 'reading' || state === 'lastSeen' ? html`<wa-spinner></wa-spinner>` : nothing}
        ${seenAt === undefined ? t(words[state]) : t(words[state], { when: this.#when(seenAt) })}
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
          ? html`<wa-callout
              variant="warning"
              size="small"
              class="efs-view-why"
              data-why=${view.why}
              ><span slot="icon">${appIcon('triangle-exclamation')}</span>
              <p>
                ${this.#why(view)} ${t('files.view.why')}
                <code translate="no" dir="ltr">${view.why}</code>
              </p></wa-callout
            >`
          : lookShown && view.phase === 'themed' && view.dropped > 0 && !plain
            ? html`<wa-callout variant="neutral" size="small" class="efs-view-dropped"
                ><span slot="icon">${appIcon('circle-info')}</span>
                <p>${t('files.view.dropped', { count: view.dropped })}</p></wa-callout
              >`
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
    | {
        decides: PollDecides;
        state: VoteState;
        stale?: { readonly retry: () => void };
        seenAt?: number;
      }
    | undefined {
    const look = this.#setting(folder, 'theme');
    // A look on screen that this visit hasn't confirmed: the line says so first, in the Wiki's
    // words, whatever else is chosen here.
    const unconfirmed = unconfirmedLook(view, plain, look?.status);
    if (unconfirmed) return { decides: 'theme', ...unconfirmed };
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
    const decides = 'theme' as const;
    if (look?.status === 'none' && look.unvoted) return { decides, state: 'unvoted' };
    if (look?.status !== 'poll' || view.phase === 'none') return undefined;
    if (view.phase === 'loading') return { decides, state: 'reading' };
    if (plain) return { decides, state: 'plain' };
    if (view.phase === 'plain') return { decides, state: 'unusable' };
    const w = look.outcome;
    if (w?.phase === 'won' && w.stale) return { decides, state: 'stale', stale: w.stale };
    return { decides, state: w?.phase === 'won' ? byVotes(w.winner) : 'chosen' };
  }

  /** Why a chosen theme is shown plain, in a sentence: the floor's pair and ratio when it missed it. */
  #why(view: Extract<FolderViewState, { phase: 'plain' }>) {
    const t = this.host.translator.t.bind(this.host.translator);
    if (view.why === 'theme-contrast' && view.floor) {
      const f = view.floor;
      return t(
        f.scheme === 'light'
          ? 'files.view.reason.themeContrast.light'
          : 'files.view.reason.themeContrast.dark',
        { fg: f.fg, bg: f.bg, ratio: f.ratio, need: f.need },
      );
    }
    if (view.why === 'theme-contrast') return t('files.view.reason.themeUnreadable');
    return view.why === 'theme-invalid'
      ? t('files.view.reason.themeInvalid', { at: labelText(view.at ?? '$') })
      : t(PLAIN_WHY[view.why]);
  }

  /** A link to a setting's poll: the place's own link; pressed, the poll selected in Governance. */
  #pollLink(s: Page, decides: PollDecides, text: unknown, cls: string) {
    const location = this.host.location.get();
    if (location.kind !== 'realm') return text;
    const placeLink = parentLink(s.folder);
    // The shared root has no link of its own yet (parentLink): its words, unlinked.
    if (placeLink === undefined) return text;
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

  /** The wiki page's link, as its Files row links it (readable at a shared path). */
  #readmeLink(s: Page, row: FolderRow | undefined): string | undefined {
    const location = this.host.location.get();
    return row?.target?.kind === 'file' && location.kind === 'realm'
      ? fileLink(s.folder, row.name, row.target.subject)
      : undefined;
  }

  /**
   * Edit wiki page (docs/v1-parity.md, F5): a pencil in the pane's header, chrome, so no theme can
   * hide or restyle it (docs/design/themes.md). "Write the wiki page" is the Overview's: this pane is
   * shown only where there is one. Shown only where it can act (as before): nothing disabled.
   */
  #editAction(s: Page): PaneAction | undefined {
    const t = this.host.translator.t.bind(this.host.translator);
    const readme = this.#readme.get();
    const row = this.#wikiRow(s);
    const readmeLink = this.#readmeLink(s, row);
    // Where this person can write: a folder or a shared path (a file named wiki.md there; an
    // address's wiki page is its owner's business), never on a shared gateway.
    const writable =
      (s.folder.kind === 'folder' || s.folder.kind === 'path' || s.folder.kind === 'root') &&
      this.host.location.get().kind === 'realm' &&
      !this.host.saving.hosting.shared;
    if (!writable || readme.phase !== 'shown' || row?.target?.kind !== 'file' || !readmeLink) {
      return undefined;
    }
    return {
      kind: 'button',
      id: 'readme-edit',
      label: t('files.overview.readmeEdit'),
      icon: 'pencil',
      onActivate: () => this.#editReadme(s, row, readmeLink),
    };
  }

  /**
   * The folder's own area: its wiki page, or the front page its poll chose, in the wiki page's place and
   * through the wiki page's formatting. Its entries are the Data pane's alone (James, 2026-12-13:
   * the Wiki's "In this folder" list repeated them).
   */
  #content(s: Page, front: FrontPage | undefined) {
    return this.#frontBody(s, front);
  }

  /** The wiki page's place: the front page, a wait for it, or the wiki page itself. */
  #frontBody(s: Page, front: FrontPage | undefined) {
    const t = this.host.translator.t.bind(this.host.translator);
    // Whether a poll chooses the front page isn't known yet: the page last seen here, either kind.
    if (this.#setting(parentKey(s.folder), 'front-page')?.status === 'reading') {
      const seen = this.#lastSeenPage(s, 'any');
      if (seen) return this.#lastSeenBody(seen, false);
    }
    if (front?.show === 'waiting') {
      const seen = this.#lastSeenPage(s, 'front');
      if (seen) return this.#lastSeenBody(seen, false);
      return html`<p class="efs-quiet" role="status"><wa-spinner></wa-spinner> ${t('files.wiki.front.reading')}</p>`;
    }
    // The front-page poll couldn't be read just now: the page last seen here stays, said so.
    if (front?.show === 'readme' && front.why === 'poll-unreadable') {
      const seen = this.#lastSeenPage(s, 'front');
      if (seen) return this.#lastSeenBody(seen, true);
    }
    if (front?.show === 'page')
      return html`<section
        class="wa-stack wa-gap-s efs-readme efs-front-page"
        aria-label=${t('files.wiki.front.region')}
      >
        <div class="efs-readme-body" translate="no" dir="auto">${/* safe-text: the person's Markdown as its own blocks (markdown.ts); no app words inside */ renderMarkdown(front.blocks, this.#resolve)}</div>
        ${front.truncated ? html`<p class="efs-quiet">${t('files.preview.truncated')}</p>` : nothing}
      </section>`;
    return this.#readmeBody(s);
  }

  /** The wiki page, formatted; or that it is being read, or why it isn't shown. */
  #readmeBody(s: Page) {
    const t = this.host.translator.t.bind(this.host.translator);
    const readme = this.#readme.get();
    const row = this.#wikiRow(s);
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
              >${visible(labelParts(row.name), t)}</a
            >`
          : html`<span translate="no" dir="auto">${visible(labelParts(row.name), t)}</span>`
      }
    </p>`;
    if (readme.phase === 'shown') {
      return html`<section class="wa-stack wa-gap-s efs-readme" aria-label=${t('files.overview.readme')}>
        ${caption}
        <div class="efs-readme-body" translate="no" dir="auto">${/* safe-text: the person's Markdown as its own blocks (markdown.ts); no app words inside */ renderMarkdown(readme.blocks, this.#resolve)}</div>
        ${readme.truncated ? html`<p class="efs-quiet">${t('files.preview.truncated')}</p>` : nothing}
      </section>`;
    }
    // Not read yet on this visit, or unreadable just now: the wiki page last seen here, if any.
    if (readme.phase === 'reading' || readme.phase === 'none') {
      const seen = this.#lastSeenPage(s, 'readme');
      if (seen) return this.#lastSeenBody(seen, false);
    }
    if (readme.phase === 'not-shown' && readme.why === 'unavailable') {
      const seen = this.#lastSeenPage(s, 'readme');
      if (seen) return this.#lastSeenBody(seen, true);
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
