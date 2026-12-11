// "Tags" in the Preview: the places a file is tagged at, as the view's Lens decides them
// (the SDK's lensTagsOf), read only when the person opens the section.
//
// - Everyone (the default view for tags, D11): the Lens's rows first ("tagged by …"), then the
//   public tier, labelled as in a tag's list. Places someone in the Lens said the file isn't in are
//   left out, and counted.
// - Under a link's Lens (its `@`), "the people you trust" are the reader's own view and nothing else
//   (PM 2026-12-11): the link's authors outside it get their own group, in the lens control's words
//   ("this link's view"), and the empty line and the left-out count say "this link's view", since
//   the link's Lens decided them.
// - Each row opens its tag. Only `finished` ends the list ("Keep looking" otherwise); UNKNOWN is
//   never "no tags". Page sizes are the SDK's own.
// - Closed by default, so a Preview reads nothing for it until asked.

import type { Efs, Lens, Reason } from '@efs/sdk';
import type { SegmentName, ThingTagRow, ThingTagsPage, TopicCursor } from '@efs/sdk/tags';
import { withEveryone } from '../../session/lens-everyone.ts';
import type { AppHost } from '../../shell/apps.ts';
import { CatchUpRetry } from '../../shell/catch-up.ts';
import { readFloorReset } from '../../shell/read-floor.ts';
import { type ReadonlySignal, state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { visible } from '../../ui/visible-text.ts';
import {
  nameDiffers,
  namesLens,
  pathKey,
  readerLangs,
  readShownNames,
  shownParts,
} from './names.ts';
import { readerOf } from './object-kind.ts';
import { readsAgain, unfinishedNext } from './read-again.ts';
import { placeLink } from './target.ts';
import { tagLens, whoLine } from './topic.ts';
import { ownView, pathParts, trusted } from './topic-model.ts';
import { shortId } from './who.ts';

const loadTags = async () => import('@efs/sdk/tags');

type TagsState =
  | { readonly phase: 'closed' }
  | { readonly phase: 'loading' }
  | {
      readonly phase: 'page';
      readonly rows: readonly ThingTagRow[];
      readonly finished: boolean;
      readonly next?: TopicCursor;
      readonly denied: number;
      readonly more: 'idle' | 'loading' | 'failed';
    }
  /** `reason`: the SDK's, when the read answered (BEHIND has its own copy); none when it threw. */
  | { readonly phase: 'unknown'; readonly reason?: Reason };

/**
 * The list after a page of lensTagsOf: the first, or `before` with the next added. Its rows are a
 * set (pack note item 2): one row per tag, whichever page or tier gave it first, never twice. An
 * everyone-tier page that ran out of its budget before a row (UNFINISHED, with `next`) is no
 * failure: "Keep looking" reads on from it.
 */
export function fromThingTags(
  page: ThingTagsPage,
  before?: Extract<TagsState, { phase: 'page' }>,
): TagsState {
  if (page.status !== 'PRESENT') {
    const onward = unfinishedNext<TopicCursor>(page.reason);
    if (onward !== undefined)
      return before
        ? { ...before, finished: false, next: onward, more: 'idle' }
        : { phase: 'page', rows: [], finished: false, next: onward, denied: 0, more: 'idle' };
    return before ? { ...before, more: 'failed' } : { phase: 'unknown', reason: page.reason };
  }
  const held = new Set(before?.rows.map((r) => r.topic.toLowerCase()));
  const added = page.rows.filter((r) => {
    const id = r.topic.toLowerCase();
    if (held.has(id)) return false;
    held.add(id);
    return true;
  });
  return {
    phase: 'page',
    rows: before ? [...before.rows, ...added] : added,
    finished: page.finished,
    ...(page.next && !page.finished ? { next: page.next } : {}),
    denied: (before?.denied ?? 0) + page.counts.deniedByLens,
    more: 'idle',
  };
}

export class EfsFileTags extends EfsElement {
  static override properties = {
    host: { attribute: false },
    efs: { attribute: false },
    subject: { attribute: false },
    lens: { attribute: false },
    lensFromLink: { attribute: false },
    edits: { attribute: false },
  };
  declare host: AppHost;
  declare efs: Efs | undefined;
  /** The file shown (its subject id). */
  declare subject: string | undefined;
  /** The Lens the Preview reads in (the link's, or "you first"): tags are decided in the same. */
  declare lens: Lens | undefined;
  /**
   * The Lens came from the link (its `@`), not from the reader: tags are still decided in it, but
   * their shown names are not read in it, as on a tag's or a word's page. A link's author chose that
   * Lens, so a label in it would let a link rename the tags the reader sees: the words show.
   */
  declare lensFromLink: boolean | undefined;
  /**
   * Moves each time a tag save from this tab settles: what this section read may be stale, so it
   * reads again now if open, or on its next opening (tag-edits.ts).
   */
  declare edits: ReadonlySignal<number> | undefined;
  #editsSeen: number | undefined;

  #state = state<TagsState>({ phase: 'closed' });
  #paths = state<ReadonlyMap<string, readonly string[] | null>>(new Map());
  /** Each tag's shown name (topicName), by its words (names.ts pathKey). */
  #names = state<ReadonlyMap<string, readonly SegmentName[] | null>>(new Map());
  #controller: AbortController | undefined;
  #shown: string | undefined;
  /** A BEHIND read re-reads itself once, on the SDK's catch-up signal (shell/catch-up.ts). */
  #catchUp = new CatchUpRetry();

  protected override createRenderRoot() {
    return this;
  }

  /**
   * A read cut off by leaving the page, to start again on return: the pane host moves a view
   * between arrangements (a pane shown or hidden, a resize), and the move disconnects it. Without
   * this a section opened just before a move stayed on Loading.
   */
  #resume = false;

  override connectedCallback(): void {
    super.connectedCallback();
    if (!this.#resume) return;
    this.#resume = false;
    queueMicrotask(() => void this.#load());
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#resume = this.#state.get().phase === 'loading';
    this.#controller?.abort();
    this.#catchUp.reset();
  }

  override updated(): void {
    // A tag save settled: read again if open, else forget what was read (the next opening reads).
    const edits = this.edits?.get();
    if (edits !== this.#editsSeen) {
      const first = this.#editsSeen === undefined;
      this.#editsSeen = edits;
      if (!first) this.#readAgain();
    }
    // Another file: what was read is someone else's; the section closes again.
    const key = this.subject?.toLowerCase();
    if (key === this.#shown) return;
    this.#shown = key;
    this.#controller?.abort();
    this.#catchUp.reset();
    queueMicrotask(() => {
      this.#state.set({ phase: 'closed' });
      this.#paths.set(new Map());
      this.#names.set(new Map());
      const details = this.querySelector('details');
      if (details) details.open = false;
    });
  }

  /** What was read may be stale: open, it reads again; closed, it reads when next opened. */
  #readAgain(): void {
    if (this.#state.get().phase === 'closed') return;
    const open = this.querySelector('details')?.open === true;
    queueMicrotask(() => {
      if (open) void this.#load();
      else this.#state.set({ phase: 'closed' });
    });
  }

  /**
   * Reads the first page (or the next) and each row's tag words, one after another. `quiet`: the
   * section's own re-read after a catch-up, which keeps what it shows until the answer is in.
   */
  async #load(more = false, quiet = false): Promise<void> {
    const { efs, subject } = this;
    if (!efs || !subject) return;
    const before = this.#state.get();
    if (!more) this.#catchUp.reading();
    if (!more) {
      this.#controller?.abort();
      this.#controller = new AbortController();
    }
    const signal = this.#controller?.signal;
    if (!signal) return;
    const cursor = more && before.phase === 'page' ? before.next : undefined;
    if (cursor && before.phase === 'page') this.#state.set({ ...before, more: 'loading' });
    else if (!quiet) this.#state.set({ phase: 'loading' });
    this.dataset.reading = '';
    try {
      const { lensTagsOf, topicPath } = await loadTags();
      const page = await lensTagsOf(efs, subject as never, {
        // S2: `view` is gone (MISUSE); the reader's Lens with EVERYONE last, always (not the Lens
        // picker's "everyone" choice): their authors' tags, then everyone else's.
        lens: withEveryone(this.lens ?? efs.lens.default),
        ...(cursor ? { cursor } : {}),
        signal,
      });
      if (signal.aborted) return;
      // A cursor refused or gone stale: read again from the start (a cursor is never stored).
      if (cursor && page.status !== 'PRESENT' && readsAgain(page.reason)) {
        queueMicrotask(() => void this.#load());
        return;
      }
      const next = fromThingTags(page, cursor && before.phase === 'page' ? before : undefined);
      this.#state.set(next);
      if (next.phase === 'unknown' && next.reason?.code === 'BEHIND') {
        this.#catchUp.behind(efs, () => void this.#load(false, true));
      }
      if (next.phase !== 'page') return;
      for (const row of next.rows) {
        const id = row.topic.toLowerCase();
        if (this.#paths.get().has(id)) continue;
        const path = await topicPath(efs, row.topic, { signal }).catch(() => undefined);
        if (signal.aborted) return;
        this.#paths.set(
          new Map([...this.#paths.get(), [id, path?.status === 'PRESENT' ? path.words : null]]),
        );
      }
      // Each tag's shown name (topicName, names.ts): after its words, one after another.
      const paths = next.rows.flatMap((row) => {
        const words = this.#paths.get().get(row.topic.toLowerCase());
        return words ? [words] : [];
      });
      const langs = readerLangs(this.host.translator.locale);
      const lens = this.lensFromLink ? undefined : namesLens(efs, this.lens);
      const shown = await readShownNames(efs, paths, this.#names.get(), lens, langs, signal);
      if (signal.aborted || shown.size === 0) return;
      this.#names.set(new Map([...this.#names.get(), ...shown]));
    } catch (error) {
      if (signal.aborted) return;
      console.error(error);
      this.#state.set(
        cursor && before.phase === 'page' ? { ...before, more: 'failed' } : { phase: 'unknown' },
      );
    } finally {
      if (!signal.aborted) delete this.dataset.reading;
    }
  }

  #row(row: ThingTagRow, t: Translator['t']) {
    const words = this.#paths.get().get(row.topic.toLowerCase());
    const me =
      this.efs && readerOf(this.host)
        ? this.efs.lens.principalOf(readerOf(this.host) as never)
        : undefined;
    // Its shown name (a label or the writer's typed spelling) where it differs from the words; the
    // words stay beside it, and the link holds them.
    const segments = words ? this.#names.get().get(pathKey(words)) : undefined;
    const named = words && nameDiffers(segments) ? shownParts(segments, words) : undefined;
    const label = words ? visible(named ?? pathParts(words), t) : shortId(row.topic);
    const open = () => {
      if (!words) return;
      try {
        this.host.openLink(placeLink(words));
      } catch (error) {
        console.error(error);
      }
    };
    return html`<li class="efs-entry efs-file-tag" data-decider=${row.decider.kind}>
      ${
        words
          ? html`<button type="button" class="efs-entry-open" @click=${open}>
              ${appIcon('tag')} <span class="efs-entry-name" translate="no" dir="auto">${label}</span>
              ${
                named && words
                  ? html`<span class="efs-quiet efs-tag-words" translate="no" dir="ltr">${visible(pathParts(words), t)}</span>`
                  : nothing
              }
            </button>`
          : html`<span class="efs-entry-open">
              ${appIcon('tag')} <span class="efs-entry-name" translate="no" dir="ltr">${label}</span>
            </span>`
      }
      <span class="efs-entry-meta efs-quiet">${whoLine(t, this.efs, row, me, undefined, undefined, this.host.names.get())}</span>
    </li>`;
  }

  #body(t: Translator['t']) {
    const s = this.#state.get();
    switch (s.phase) {
      case 'closed':
        return nothing;
      case 'loading':
        return html`<p class="wa-cluster wa-gap-xs" role="status">
          <wa-spinner></wa-spinner>${t('files.topic.reading')}
        </p>`;
      case 'unknown':
        return html`<efs-outcome
          .kind=${'read'}
          .code=${'UNKNOWN'}
          .reason=${s.reason?.code}
          .reset=${readFloorReset(this.host.network.get(), this.host.reader.get())}
          .translator=${this.host.translator}
          retryable
          @efs-retry=${() => void this.#load()}
        ></efs-outcome>`;
      case 'page': {
        // Under a link's Lens, who the reader trusts is their own view (topic-model.ts OwnView).
        const fromLink = this.lensFromLink === true;
        const own =
          fromLink && this.efs
            ? ownView(tagLens(this.efs, undefined, readerOf(this.host)))
            : fromLink
              ? new Set<string>()
              : undefined;
        const lens = s.rows.filter((r) => trusted(r, own));
        const link = s.rows.filter((r) => r.decider.kind === 'lens' && !trusted(r, own));
        const pub = s.rows.filter((r) => r.decider.kind !== 'lens');
        const group = (
          heading:
            | 'files.topic.lensSection'
            | 'files.topic.linkSection'
            | 'files.topic.publicSection'
            | 'files.topic.publicSectionLink',
          rows: readonly ThingTagRow[],
          kind: string,
        ) =>
          rows.length === 0
            ? nothing
            : html`<section class="wa-stack wa-gap-2xs" data-section=${kind}>
                <h4 class="efs-topic-heading">${t(heading)}</h4>
                <ul class="efs-entries" role="list">${rows.map((r) => this.#row(r, t))}</ul>
              </section>`;
        return html`${
          s.rows.length === 0
            ? html`<p class="efs-quiet efs-file-tags-empty" role="status">
                ${t(
                  !s.finished
                    ? 'files.topic.noneYet'
                    : fromLink
                      ? 'files.fileTags.noneLink'
                      : 'files.fileTags.none',
                )}
              </p>`
            : nothing
        }
          ${group('files.topic.lensSection', lens, 'lens')}
          ${group('files.topic.linkSection', link, 'link')}
          ${group(fromLink ? 'files.topic.publicSectionLink' : 'files.topic.publicSection', pub, 'public')}
          ${
            s.denied > 0
              ? html`<p class="efs-quiet efs-file-tags-denied">
                  ${t(fromLink ? 'files.fileTags.deniedLink' : 'files.fileTags.denied', {
                    count: s.denied,
                  })}
                </p>`
              : nothing
          }
          ${
            s.more === 'failed'
              ? html`<p class="efs-quiet">${t('files.topic.countUnknown')}</p>`
              : s.next
                ? html`<div>
                    <wa-button
                      size="s"
                      class="efs-file-tags-more"
                      ?loading=${s.more === 'loading'}
                      @click=${() => void this.#load(true)}
                      >${t('files.list.keepLooking')}</wa-button
                    >
                  </div>`
                : nothing
          }`;
      }
    }
  }

  override render() {
    const t = this.host.translator.t.bind(this.host.translator);
    // Read here so a settled tag save re-renders this section (updated() then reads again).
    this.edits?.get();
    if (!this.subject) return nothing;
    return html`<details
      class="efs-file-tags"
      @toggle=${(event: Event) => {
        const open = (event.target as HTMLDetailsElement).open;
        if (open && this.#state.get().phase === 'closed') void this.#load();
      }}
    >
      <summary>${t('files.fileTags.title')}</summary>
      <div class="wa-stack wa-gap-s efs-file-tags-body">${this.#body(t)}</div>
    </details>`;
  }
}
