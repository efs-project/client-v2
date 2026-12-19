// Choosing where a tag goes, in the folder dialog's picking step: a path of words, typed or picked
// from the places that already use its last word, and whether it applies or is "Not this".
//
// - Suggestions are the SDK's word page for the word typed last: every place that uses it, each
//   with its "about N" (exact plus below). Exact words only: the chain answers no partial word, and
//   no index service is set up. Lens counts wait for the SDK (only the global figure is shown).
// - A path no suggestion matches is said to be new ("Nobody has used /cars/teslaa yet"), so a
//   typo is visible before it becomes permanent; the review then names every tag it creates.
// - Words are folded as the SDK folds them (efs/fold/1, loaded on demand): "Notes" saves as
//   notes, and the picker says so ("Saved as /notes"), never changing a word silently. A word the
//   fold refuses for one character names it ("Word 2: U+202E is not allowed"); one the chain's
//   grammar refuses is named with its rule; either way Review stays off.
// - Each suggestion shows its shown name (topicName: a label or a typed spelling) with its words
//   beside it when they differ; choosing one picks its words.
// - Reads are debounced and one at a time; a newer word cancels an older read.

import type { Efs } from '@efs/sdk';
import { checkStableWord } from '@efs/sdk/links';
import { state } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { tRich } from '../../ui/rich.ts';
import { type VisibleParts, visible } from '../../ui/visible-text.ts';
import {
  nameDiffers,
  namesLens,
  pathKey,
  readerLangs,
  readShownNames,
  shownParts,
} from './names.ts';
import { aboutCount, badWord, pathParts, type TopicView, wordShown } from './topic-model.ts';
import {
  type CharRefusal,
  charRefusalLine,
  foldTyped,
  foldUnavailableLine,
  isFoldNotLoaded,
  refusedChar,
  savedAs,
  savedAsLine,
  wordFoldReady,
} from './word-fold.ts';

const loadTags = async () => import('@efs/sdk/tags');

export const TAG_PICK_EVENT = 'efs-tag-change';

/** How many places a suggestion list shows (and reads): the dialog's choice, not a read bound. */
const SUGGESTIONS = 8;

/** What the person has chosen so far: the words (when they are a valid path) and the stance. */
export interface TagPick {
  readonly words: readonly string[] | undefined;
  /**
   * The words as typed, when `words` is set: what the planner is given (it folds them itself, and
   * keeps a spelling that differs, typed names). Choosing a suggestion types its words.
   */
  readonly typed?: readonly string[];
  readonly stance: 'tag' | 'deny';
}

interface Suggestion {
  readonly words: readonly string[];
  readonly about: bigint;
  /** Its shown name (topicName: a label or a typed spelling), when it differs from the words. */
  readonly shown?: VisibleParts;
}

type Suggestions =
  | { readonly phase: 'idle' }
  | { readonly phase: 'reading'; readonly word: string }
  | { readonly phase: 'shown'; readonly word: string; readonly rows: readonly Suggestion[] }
  /** Nobody has used the word yet: every path ending in it is new. */
  | { readonly phase: 'unused'; readonly word: string }
  | { readonly phase: 'unavailable'; readonly word: string };

/** The words of a typed path: split on "/", empty segments dropped (a trailing "/" is fine). */
export function typedWords(text: string): string[] {
  return text
    .split('/')
    .map((w) => w)
    .filter((w) => w.length > 0);
}

/** Whether `words` is one of the suggested places (then it isn't new). */
export function isSuggested(words: readonly string[], rows: readonly Suggestion[]): boolean {
  return rows.some(
    (r) => r.words.length === words.length && r.words.every((w, i) => w === words[i]),
  );
}

export class EfsTagPicker extends EfsElement {
  static override properties = {
    efs: { attribute: false },
    translator: { attribute: false },
    view: { attribute: false },
    stances: { attribute: false },
    pathLabel: { attribute: false },
  };
  declare efs: Efs | undefined;
  declare translator: Translator;
  /** Unused today: suggestions show the global figure only (Lens counts wait for the SDK). */
  declare view: TopicView | undefined;
  /**
   * Whether to offer "Applies" / "Not this" (a tag); off when picking another tag for "Same as…"
   * or "Under…", where the stance is the action itself. Default on.
   */
  declare stances: boolean;
  /** The path field's label in place of "Tag path" (a message already translated). */
  declare pathLabel: string | undefined;

  constructor() {
    super();
    this.stances = true;
  }

  #text = state('');
  #stance = state<'tag' | 'deny'>('tag');
  #suggestions = state<Suggestions>({ phase: 'idle' });
  #refused = state<{ word: string; code: number; rule: string } | undefined>(undefined);
  /** A word the fold refuses for one character (a bidi control, a tag character): it is named. */
  #charRefused = state<CharRefusal | undefined>(undefined);
  /** A word that can't be written until the tag text rule is chosen (checkStableWord). */
  #unstable = state<string | undefined>(undefined);
  /** The path as it will be saved, when folding changed what was typed. */
  #folded = state<readonly string[] | undefined>(undefined);
  /** The word fold's data: loading for a non-ASCII word (on demand), or failed (FOLD_UNAVAILABLE). */
  #fold = state<'ready' | 'loading' | 'failed'>('ready');
  #timer: ReturnType<typeof setTimeout> | undefined;
  #controller: AbortController | undefined;
  #checkWord: ((w: string) => { ok: true } | { ok: false; code: number; rule: string }) | undefined;

  protected override createRenderRoot() {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    // Reading (data-reading) until the word rules arrive: a word typed meanwhile is not checked
    // yet, so Review stays off, and a wait for the picker to settle must not pass before it is.
    if (this.#checkWord === undefined) this.toggleAttribute('data-reading', true);
    void loadTags().then(
      (tags) => {
        this.#checkWord = tags.checkWord;
        this.toggleAttribute('data-reading', false);
        this.#changed();
      },
      (error: unknown) => {
        this.toggleAttribute('data-reading', false);
        console.error(error);
      },
    );
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#cancelLookUp();
  }

  /** The person's choice changed: say so, and look the last word up (debounced). */
  #changed(): void {
    const typed = typedWords(this.#text.get());
    // As the SDK will save them: folded (a word it can't fold stays as typed, for the grammar).
    // A non-ASCII word needs the fold's data (its own chunk, loaded on demand): until it is
    // loaded nothing can be saved, and once it is, this runs again on what is typed then.
    let words: string[];
    try {
      words = foldTyped(typed);
    } catch (error) {
      if (!isFoldNotLoaded(error)) throw error;
      this.#notFolded();
      return;
    }
    this.#fold.set('ready');
    // A character the fold refuses is named first (word N, the character); else the grammar's.
    const char = refusedChar(typed);
    this.#charRefused.set(char);
    const refused =
      !char && this.#checkWord && words.length > 0 ? badWord(words, this.#checkWord) : undefined;
    this.#refused.set(
      refused ? { word: refused.word, code: refused.code, rule: refused.rule } : undefined,
    );
    const unstable = refused || char ? undefined : words.find((w) => !checkStableWord(w).ok);
    this.#unstable.set(unstable);
    const valid =
      words.length > 0 &&
      this.#checkWord !== undefined &&
      !char &&
      !refused &&
      unstable === undefined;
    this.#folded.set(valid ? savedAs(typed, words) : undefined);
    this.dispatchEvent(
      new CustomEvent<TagPick>(TAG_PICK_EVENT, {
        detail: {
          words: valid ? words : undefined,
          ...(valid ? { typed } : {}),
          stance: this.#stance.get(),
        },
        bubbles: true,
        composed: true,
      }),
    );
    const last = valid ? words.at(-1) : undefined;
    const now = this.#suggestions.get();
    if (last === undefined) {
      // Nothing to look up now: a lookup still waiting for the last word would only be stale.
      this.#cancelLookUp();
      this.#suggestions.set({ phase: 'idle' });
      // Still reading while the word rules load (connectedCallback checks again once they do).
      if (this.#checkWord === undefined && this.isConnected)
        this.toggleAttribute('data-reading', true);
      return;
    }
    if (now.phase !== 'idle' && now.word === last) return;
    if (this.#timer) clearTimeout(this.#timer);
    // Looking up (data-reading) from now until the read is done: tests wait for it, as they do
    // for a tag list or a word page.
    this.toggleAttribute('data-reading', true);
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      void this.#lookUp(last);
    }, 300);
  }

  /** Typed words the fold can't fold yet: nothing to save; load the fold, then check again. */
  #notFolded(): void {
    this.#refused.set(undefined);
    this.#charRefused.set(undefined);
    this.#unstable.set(undefined);
    this.#folded.set(undefined);
    this.#cancelLookUp();
    this.#suggestions.set({ phase: 'idle' });
    this.dispatchEvent(
      new CustomEvent<TagPick>(TAG_PICK_EVENT, {
        detail: { words: undefined, stance: this.#stance.get() },
        bubbles: true,
        composed: true,
      }),
    );
    if (this.#fold.get() !== 'ready') return;
    this.#fold.set('loading');
    void wordFoldReady().then((failed) => {
      this.#fold.set(failed ? 'failed' : 'ready');
      if (!failed) this.#changed();
    });
  }

  /** Drops a lookup still waiting or reading: its word is no longer the one typed. */
  #cancelLookUp(): void {
    if (this.#timer) clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#controller?.abort();
    this.toggleAttribute('data-reading', false);
  }

  async #lookUp(word: string): Promise<void> {
    const efs = this.efs;
    if (!efs) {
      this.toggleAttribute('data-reading', false);
      return;
    }
    this.#controller?.abort();
    const controller = new AbortController();
    this.#controller = controller;
    this.#suggestions.set({ phase: 'reading', word });
    try {
      const { topicPath, wordPage } = await loadTags();
      // Only the suggestions shown are read (and their paths resolved): never a whole page.
      const page = await wordPage(efs, word, { limit: SUGGESTIONS, signal: controller.signal });
      if (controller.signal.aborted) return;
      if (page.status !== 'PRESENT') {
        // A word nobody has used reads as proven absent; anything else couldn't be read.
        this.#suggestions.set(
          page.status === 'ABSENT_PROVEN'
            ? { phase: 'unused', word }
            : { phase: 'unavailable', word },
        );
        return;
      }
      const rows: Suggestion[] = [];
      for (const row of page.rows.slice(0, SUGGESTIONS)) {
        const path = await topicPath(efs, row.topic, { signal: controller.signal }).catch(
          () => undefined,
        );
        if (controller.signal.aborted) return;
        if (path?.status === 'PRESENT') rows.push({ words: path.words, about: aboutCount(row) });
      }
      this.#suggestions.set({ phase: 'shown', word, rows });
      // Then each place's shown name (names.ts), in the client's default Lens without everyone:
      // the words stay beside it, and choosing one picks its words.
      const names = await readShownNames(
        efs,
        rows.map((r) => r.words),
        new Map(),
        namesLens(efs, undefined),
        readerLangs(this.translator.locale),
        controller.signal,
      );
      if (controller.signal.aborted || names.size === 0) return;
      this.#suggestions.set({
        phase: 'shown',
        word,
        rows: rows.map((r) => {
          const segments = names.get(pathKey(r.words));
          const shown = nameDiffers(segments) ? shownParts(segments, r.words) : undefined;
          return shown ? { ...r, shown } : r;
        }),
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      console.error(error);
      this.#suggestions.set({ phase: 'unavailable', word });
    } finally {
      // Done, unless a newer word is already waiting or being read.
      if (this.#controller === controller && this.#timer === undefined) {
        this.toggleAttribute('data-reading', false);
      }
    }
  }

  #choose(words: readonly string[]): void {
    this.#text.set(words.join('/'));
    this.#changed();
  }

  override render() {
    const t = this.translator.t.bind(this.translator);
    const s = this.#suggestions.get();
    const refused = this.#refused.get();
    const char = this.#charRefused.get();
    const unstable = this.#unstable.get();
    const folded = this.#folded.get();
    // The words as they'll be saved (folded), which the suggestions were looked up by.
    const words = folded ?? typedWords(this.#text.get());
    const isNew =
      words.length > 0 &&
      !refused &&
      !char &&
      unstable === undefined &&
      ((s.phase === 'shown' && s.word === words.at(-1) && !isSuggested(words, s.rows)) ||
        (s.phase === 'unused' && s.word === words.at(-1)));
    return html`<div class="wa-stack wa-gap-s efs-tag-picker">
      <wa-input
        class="efs-tag-path"
        label=${this.pathLabel ?? t('files.tag.pathLabel')}
        hint=${t('files.tag.pathHint')}
        autocomplete="off"
        spellcheck="false"
        .value=${this.#text.get()}
        @input=${(event: Event) => {
          this.#text.set((event.target as HTMLInputElement).value);
          this.#changed();
        }}
      ></wa-input>
      ${char ? charRefusalLine(t, char) : nothing}
      ${
        refused
          ? html`<p class="efs-tag-refused" role="alert">
              ${tRich(t, 'files.topic.badWord', { word: wordShown(refused.word), code: refused.code })}
              <span class="efs-quiet" translate="no">${refused.rule}</span>
            </p>`
          : nothing
      }
      ${
        unstable !== undefined
          ? html`<p class="efs-tag-unstable" role="alert">
              ${tRich(t, 'files.tag.unstable', { word: wordShown(unstable) })}
            </p>`
          : nothing
      }
      ${folded ? savedAsLine(t, folded) : nothing}
      ${this.#fold.get() === 'failed' ? foldUnavailableLine(t) : nothing}
      ${
        isNew
          ? html`<p class="efs-tag-new" role="status">${tRich(t, 'files.tag.new', { path: pathParts(words) })}</p>`
          : nothing
      }
      ${
        s.phase === 'reading'
          ? html`<p class="wa-cluster wa-gap-xs efs-quiet" role="status">
              <wa-spinner></wa-spinner>${tRich(t, 'files.tag.looking', { word: wordShown(s.word) })}
            </p>`
          : s.phase === 'shown' && s.rows.length > 0
            ? html`<div class="wa-stack wa-gap-2xs efs-tag-suggestions">
                <p class="efs-quiet">${tRich(t, 'files.tag.placesUsing', { word: wordShown(s.word) })}</p>
                <ul class="efs-entries" role="list">
                  ${s.rows.map(
                    (r) => html`<li class="efs-entry efs-tag-suggestion">
                      <button type="button" class="efs-entry-open" @click=${() => this.#choose(r.words)}>
                        ${appIcon('tag')}
                        <span class="efs-entry-name" translate="no" dir="auto">${visible(r.shown ?? pathParts(r.words), t)}</span>
                        ${
                          r.shown
                            ? html`<span class="efs-quiet efs-tag-words" translate="no" dir="ltr">${visible(pathParts(r.words), t)}</span>`
                            : nothing
                        }
                      </button>
                      <span class="efs-entry-meta efs-quiet">
                        ${t('files.tag.aboutEveryone', { count: Number(r.about) })}
                      </span>
                    </li>`,
                  )}
                </ul>
              </div>`
            : s.phase === 'unavailable'
              ? html`<p class="efs-quiet">${t('files.tag.suggestionsUnavailable')}</p>`
              : nothing
      }
      ${this.stances ? this.#stanceGroup(t) : nothing}
    </div>`;
  }

  #stanceGroup(t: Translator['t']) {
    return html`<wa-radio-group
        class="efs-tag-stance"
        label=${t('files.tag.stanceLabel')}
        orientation="horizontal"
        size="s"
        .value=${this.#stance.get()}
        @change=${(event: Event) => {
          const value = (event.target as HTMLElement & { value: string }).value;
          this.#stance.set(value === 'deny' ? 'deny' : 'tag');
          this.#changed();
        }}
      >
        <wa-radio value="tag">${t('files.tag.applies')}</wa-radio>
        <wa-radio value="deny">${t('files.tag.notThis')}</wa-radio>
      </wa-radio-group>`;
  }
}
