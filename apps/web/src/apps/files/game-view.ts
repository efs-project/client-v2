// The HTML game player in the Preview (docs/design/game-player.md): its chrome, its frame, and
// the few events that stop it. The rules are game-model.ts's; this renders and follows them.
//
// - A game starts when its Preview shows it (James, 2026-12-14), except under reduced motion, where
//   it waits for Play. Stop is always outside the frame, and the same control plays it again.
// - Stopped: by Stop, before any dialog or drawer opens (the wallet's and every review's among
//   them), when its frame is hidden (another pane tab in front), and by leaving the file.
// - The frame is the player page on the configured player origin, sandboxed; the app hands it the
//   verified HTML once, when the frame it made says it is ready, and takes nothing else from it.

import type { OwnerScope } from '../../platform/scope.ts';
import { state } from '../../state/signals.ts';
import { html, keyed, nothing, ref } from '../../ui/element.ts';
import { helpNamed } from '../../ui/help.ts';
import type { MessageId, Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { messageParts } from '../../ui/message-parts.ts';
import { modalShowing } from '../../ui/modal.ts';
import { labelParts, visible } from '../../ui/visible-text.ts';
import {
  choiceAfterReread,
  focusStays,
  GAME_MAX_BYTES,
  type GameChoice,
  type GameRead,
  gameMessage,
  gameRuns,
  isPlayerLooped,
  isPlayerReady,
  PLAYER_SANDBOX,
  type PlayerPlace,
  PlayFocus,
} from './game-model.ts';

/** What the Preview shows an HTML file for: its version, and its name and author when known. */
export interface GameSubject {
  /** Which file this is (its link and revision): a new one starts afresh. */
  readonly key: string;
  readonly game: GameRead;
  /** The name it was listed under in this tab; none when opened by its link. */
  readonly name?: string | undefined;
  /** Its author, rendered as the app shows a person (ui/person-element.ts); none when unknown. */
  readonly author?: unknown;
  /** The author is outside the reader's view (authorOutsideView): one caution line. */
  readonly outside?: boolean;
}

/** Ids for each help button and its popover (wa-popover anchors by id). */
let helpIds = 0;

export class GamePlayerView {
  /** Stopped (by the person, a dialog or a hidden frame) or played, for one game; else its default. */
  #choice = state<GameChoice | undefined>(undefined);
  /** The dialogs and drawers that said they were opening (wa-show) and haven't closed. */
  #overlays = new Set<Element>();
  /** Bumped when one closes: the view looks again (#overlayOpen). */
  #overlaysChanged = state(0);
  #reduceMotion = state(false);
  /** The file the player stopped for reloading itself over and over, until it is played again. */
  #looped = state<string | undefined>(undefined);
  /** The game each frame this view made is to be handed, by frame. */
  #payloads = new WeakMap<HTMLIFrameElement, { readonly html: string; readonly title: string }>();
  /** Player windows already handed their game: exactly one hand-off each. */
  #handed = new WeakSet<object>();
  /** The frames on screen now, with what watches their size. */
  #frames = new Map<HTMLIFrameElement, ResizeObserver>();
  /** The game running at the last render, if any. Not a signal: read only by event handlers. */
  #running: string | undefined;
  /** The person pressed Tab and focus hasn't moved since: focus entering a game is theirs. */
  #tabbing = false;
  /** The help button's id, one per player (wa-popover anchors by id). */
  readonly #helpId = `efs-game-help-${++helpIds}`;
  /** What had focus on the page before it last moved: where a taken focus goes back to. */
  #lastFocus: HTMLElement | undefined;
  /** The file the person just pressed Play for: its frame gets the keyboard once it loads. */
  #played: string | undefined;
  /** The frame a Play press hands focus to, once (game-model.ts PlayFocus). */
  #playFocus = new PlayFocus<HTMLIFrameElement>();

  /** Follows reduced motion, the player's messages and dialogs opening, until `scope` ends. */
  start(scope: OwnerScope): void {
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    this.#reduceMotion.set(motion.matches);
    motion.addEventListener('change', () => this.#reduceMotion.set(motion.matches), {
      signal: scope.signal,
    });
    addEventListener('message', (event) => this.#onMessage(event), { signal: scope.signal });
    // A game never takes focus by itself: only the person's Tab or click moves it in (see
    // #frameFocus). Chromium lets a cross-origin frame's own window.focus() take it.
    const keys = { capture: true, signal: scope.signal } as const;
    document.addEventListener(
      'keydown',
      (event) => {
        this.#tabbing = event.key === 'Tab';
        // Tabbing on before the frame loaded: the person moved on; Play's focus is not handed.
        if (event.key === 'Tab') this.#cancelPlayFocus();
      },
      keys,
    );
    document.addEventListener(
      'pointerdown',
      () => {
        this.#tabbing = false;
        this.#cancelPlayFocus();
      },
      keys,
    );
    // Focus moving into a frame blurs this window (no focus event reaches the frame's element in
    // every engine): then the frame is the page's active element. One entry fires both events:
    // it is judged once, by what the person did before the first.
    let judging = false;
    const entered = () => {
      if (judging) return;
      judging = true;
      const theirs = this.#tabbing;
      this.#tabbing = false;
      // Read once focus has landed: Firefox moves the active element after these events.
      setTimeout(() => {
        judging = false;
        const into = document.activeElement;
        if (into instanceof HTMLIFrameElement && this.#frames.has(into)) {
          this.#frameFocus(into, theirs);
        }
      });
    };
    addEventListener('blur', entered, { signal: scope.signal });
    document.addEventListener(
      'focusin',
      (event) => {
        if (event.target instanceof HTMLIFrameElement) entered();
      },
      keys,
    );
    document.addEventListener(
      'focusout',
      (event) => {
        const left = event.target;
        if (left instanceof HTMLElement && !(left instanceof HTMLIFrameElement)) {
          this.#lastFocus = left;
        }
      },
      keys,
    );
    // Before any dialog or drawer opens (its own wa-show, at capture, ahead of the dialog), and as
    // a backstop any rendered already open: nothing a game draws sits beside a dialog, and nothing
    // starts by itself until every one has closed (a re-read can land under one at any time: a
    // connect, or an account change in the wallet).
    const overlay = (event: Event) => {
      const at = event.composedPath()[0];
      return at instanceof Element && (at.localName === 'wa-dialog' || at.localName === 'wa-drawer')
        ? at
        : undefined;
    };
    const changed = () => this.#overlaysChanged.set(this.#overlaysChanged.get() + 1);
    document.addEventListener(
      'wa-show',
      (event) => {
        const one = overlay(event);
        if (!one) return;
        this.#overlays.add(one);
        this.#stopRunning(true);
        changed();
      },
      { capture: true, signal: scope.signal },
    );
    document.addEventListener(
      'wa-after-hide',
      (event) => {
        const one = overlay(event);
        if (!one) return;
        this.#overlays.delete(one);
        changed();
      },
      { capture: true, signal: scope.signal },
    );
    const opened = new MutationObserver(() => {
      if (this.#running === undefined) return;
      if (document.querySelector('wa-dialog[open], wa-drawer[open]')) this.#stopRunning(true);
    });
    opened.observe(document.body, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['open'],
    });
    scope.defer(() => {
      opened.disconnect();
      for (const watch of this.#frames.values()) watch.disconnect();
      this.#frames.clear();
    });
  }

  /**
   * Another file, or the same one read again: it starts by its own rule again, unless a dialog
   * stopped it (that holds until Play; game-model.ts choiceAfterReread).
   */
  reset(): void {
    this.#choice.set(choiceAfterReread(this.#choice.get()));
  }

  /**
   * Whether a dialog or drawer is open now: one that said it was opening and is still open and on
   * the page (a show another listener cancelled, or one removed, doesn't count), one rendered
   * open, or one the shell sees showing (modalShowing). The last is for one already open before
   * this view listened, in a shadow root: <wa-page>'s navigation drawer, opened on a phone while
   * the app loaded (Issue 214).
   */
  #overlayOpen(): boolean {
    this.#overlaysChanged.get();
    for (const one of this.#overlays) {
      if (!one.isConnected || !(one as Element & { open?: boolean }).open)
        this.#overlays.delete(one);
    }
    return (
      this.#overlays.size > 0 ||
      document.querySelector('wa-dialog[open], wa-drawer[open]') !== null ||
      modalShowing()
    );
  }

  #cancelPlayFocus(): void {
    this.#played = undefined;
    this.#playFocus.cancel();
  }

  #stopRunning(byDialog = false): void {
    const key = this.#running;
    if (key !== undefined) this.#choice.set({ key, run: false, byDialog });
  }

  /**
   * From a player this view framed, and nothing else: it is ready (hand it its file, once), or it
   * stopped a file that kept reloading itself (stop it here too, saying so).
   */
  #onMessage(event: MessageEvent): void {
    // A sandboxed player has an opaque origin; anything else is not ours.
    if (event.origin !== 'null' || !event.source) return;
    const looped = isPlayerLooped(event.data);
    if (!looped && !isPlayerReady(event.data)) return;
    for (const frame of this.#frames.keys()) {
      const win = frame.contentWindow;
      if (!win || win !== event.source) continue;
      if (looped) {
        this.#looped.set(this.#running);
        this.#stopRunning();
        return;
      }
      const payload = this.#payloads.get(frame);
      if (!payload || this.#handed.has(win)) return;
      // A dialog or drawer opened since this frame was made, before the view drew again: nothing
      // is handed over, and the file stops until Play, as when one opens while it runs.
      if (this.#overlayOpen()) {
        this.#stopRunning(true);
        return;
      }
      this.#handed.add(win);
      // An opaque origin can only be posted to with '*'; the window is the frame this view made.
      win.postMessage(gameMessage(payload.html, payload.title), '*');
      return;
    }
  }

  /** Called with the frame once rendered, and with undefined when it goes. */
  #frameRef(frame: Element | undefined, key: string, payload: { html: string; title: string }) {
    for (const [known, watch] of this.#frames) {
      if (known.isConnected) continue;
      watch.disconnect();
      this.#frames.delete(known);
    }
    if (!(frame instanceof HTMLIFrameElement) || this.#frames.has(frame)) return;
    this.#payloads.set(frame, payload);
    // The person pressed Play: once the player has loaded, the keyboard goes to the file (the
    // player passes focus on to it), as on any page they opened. Never for the start on open.
    if (this.#played === key) {
      // Taken by the first frame for this file that loads while the Play still stands: a frame
      // rendered and replaced before loading doesn't use it up.
      frame.addEventListener(
        'load',
        () => {
          if (this.#played !== key || !frame.isConnected) return;
          this.#played = undefined;
          this.#playFocus.allow(frame);
          frame.focus();
        },
        { once: true },
      );
    }
    // Hidden (another pane tab in front, the pane closed): stopped, never playing unseen.
    const watch = new ResizeObserver(([entry]) => {
      const box = entry?.contentRect;
      if (box && box.width === 0 && box.height === 0 && this.#running === key) {
        this.#choice.set({ key, run: false });
      }
    });
    watch.observe(frame);
    this.#frames.set(frame, watch);
  }

  /**
   * Focus entered a game's frame. The person's when they pressed Tab, when the pointer is over the
   * frame (a click or tap into it), or once after their own Play press; otherwise the game's own script took it, and it goes back
   * to where it was (or to the page), so the game never takes the keyboard by itself.
   */
  #frameFocus(frame: HTMLIFrameElement, tabbed: boolean): void {
    const played = this.#playFocus.take(frame);
    if (focusStays({ tabbed, hovered: frame.matches(':hover'), played })) return;
    // Back where it was; with nothing focused before, back to the page itself.
    if (this.#lastFocus?.isConnected) this.#lastFocus.focus({ preventScroll: true });
    else frame.blur();
  }

  /** The game's chrome and, while it runs, its frame. */
  /**
   * The player in two parts (James, 2026-12-14: one header row): `bar` is Play or Stop and the
   * help, drawn in the Preview's header row beside the file's name; `body` is what the player says
   * (only when the file isn't running: a running file's name is the row's own) and the frame.
   */
  view(subject: GameSubject, place: PlayerPlace, t: Translator['t'], part: 'bar' | 'body') {
    const { key, game } = subject;
    if (game.status === 'not-html') return nothing;
    if (part === 'bar' && (game.status === 'too-large' || place.status !== 'ready')) return nothing;
    if (game.status === 'too-large') {
      this.#running = undefined;
      return html`<p class="efs-game-refused">
        ${t('files.game.tooLarge', { size: game.size, max: GAME_MAX_BYTES })}
      </p>`;
    }
    if (place.status !== 'ready') {
      this.#running = undefined;
      return html`<p class="efs-game-refused">
        ${t(
          place.status === 'none'
            ? 'files.game.noPlayer'
            : place.status === 'own-origin'
              ? 'files.game.ownOrigin'
              : 'files.game.notAllowed',
        )}
      </p>`;
    }
    const choice = this.#choice.get();
    const reduce = this.#reduceMotion.get();
    const running = gameRuns({
      key,
      choice,
      reduceMotion: reduce,
      dialogOpen: this.#overlayOpen(),
    });
    this.#running = running ? key : undefined;
    const payload = { html: game.html, title: t('files.game.frameTitle') };
    // Someone else's text: the name in an isolate with its hidden code points shown, the author as
    // the app's person element.
    const parts: Record<string, unknown> = {};
    if (subject.name !== undefined) {
      parts.name = html`<bdi translate="no">${visible(labelParts(subject.name), t)}</bdi>`;
    }
    if (subject.author !== undefined) parts.author = subject.author;
    const named = subject.name !== undefined;
    const line: MessageId = running
      ? subject.author !== undefined
        ? named
          ? 'files.game.line'
          : 'files.game.lineUnnamed'
        : named
          ? 'files.game.lineAnon'
          : 'files.game.lineUnnamedAnon'
      : this.#looped.get() === key
        ? 'files.game.looped'
        : reduce && choice?.key !== key
          ? named
            ? 'files.game.waitsNamed'
            : 'files.game.waits'
          : named
            ? 'files.game.stoppedNamed'
            : 'files.game.stopped';
    if (part === 'bar') {
      return html`<div class="efs-game-bar" role="group" aria-label=${t('files.game.label')}>
        <wa-button
          size="s"
          class="efs-game-toggle"
          variant=${running ? 'neutral' : 'brand'}
          @click=${(event: Event) => {
            this.#looped.set(undefined);
            this.#choice.set({ key, run: !running });
            if (running) {
              // Stopped: the keyboard stays on this control (now Play).
              this.#cancelPlayFocus();
              (event.currentTarget as HTMLElement).focus();
            } else this.#played = key;
          }}
          ><span slot="start">${appIcon(running ? 'stop' : 'play')}</span>${t(
            running ? 'files.game.stop' : 'files.game.play',
          )}</wa-button
        >
        ${this.#help(t)}
      </div>`;
    }
    return html`<section class="efs-game wa-stack wa-gap-xs" aria-label=${t('files.game.label')}>
      ${running ? nothing : html`<p class="efs-game-line">${messageParts(t, line, {}, parts)}</p>`}
      ${
        running && subject.outside
          ? html`<p class="efs-game-outside">
              ${appIcon('triangle-exclamation')}<span>${t('files.game.outside')}</span>
            </p>`
          : nothing
      }
      ${
        running
          ? keyed(
              key,
              html`<iframe
                class="efs-game-frame"
                sandbox=${PLAYER_SANDBOX}
                src=${place.url}
                title=${payload.title}
                referrerpolicy="no-referrer"
                ${ref((el) => this.#frameRef(el, key, payload))}
              ></iframe>`,
            )
          : nothing
      }
    </section>`;
  }

  /**
   * What stays off the page, one press away and before the frame in tab order (it holds the
   * keyboard way out, WCAG 2.1.2): what EFS doesn't share with the file, what never to type into it, the network,
   * progress, the keys. wa-button drops aria-label, so its name is hidden text inside.
   */
  #help(t: Translator['t']) {
    // The app's one help (ui/help.ts), with an id kept for this player's life: a new id each
    // render would re-anchor the popover.
    return helpNamed(
      this.#helpId,
      t('files.game.help'),
      html`<ul class="efs-game-help-list">
        <li>${t('files.game.helpApart')}</li>
        <li>${t('files.game.helpTyping')}</li>
        <li>${t('files.game.helpNetwork')}</li>
        <li>${t('files.game.helpProgress')}</li>
        <li>${t('files.game.helpKeys')}</li>
      </ul>`,
      'bottom-end',
    );
  }
}
