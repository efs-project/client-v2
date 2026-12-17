// A watch link in the Preview (docs/design/video-links.md): a card that loads nothing until the
// person asks, then one frame of the site's opted-in player. The rules are watch-link.ts's.
//
// - Nothing goes to the video's host before "Watch on YouTube": the card is drawn from what the app
//   already has (the file's name, a local icon), never a poster or thumbnail from there.
// - The frame's address is built from the checked id alone, on the configured player's origin; its
//   sandbox, permissions and referrer policy are fixed (watch-link.ts). One frame at a time.
// - The external link stays outside the frame, always, playing or not, opted in or not: the
//   canonical watch address in a new tab, with no referrer and no opener.

import { state } from '../../state/signals.ts';
import { html, keyed, nothing, ref } from '../../ui/element.ts';
import type { Translator } from '../../ui/i18n.ts';
import { appIcon } from '../../ui/icons.ts';
import { labelParts, visible } from '../../ui/visible-text.ts';
import {
  VIDEO_FRAME_ALLOW,
  VIDEO_FRAME_REFERRER,
  VIDEO_FRAME_SANDBOX,
  type VideoPlace,
  videoFrameSrc,
  type WatchLink,
} from './watch-link.ts';

/** What the Preview shows a watch link for. */
export interface VideoSubject {
  /** Which file this is (its link and revision): a new one starts as a card again. */
  readonly key: string;
  readonly link: WatchLink;
  /** The name it was listed under in this tab; none when opened by its link. */
  readonly name?: string | undefined;
}

/**
 * Focus for an element a render has just made: Lit hands it over before its part is on the page,
 * so the move waits for the next frame, and is dropped if it was taken away meanwhile.
 */
function focusOnceDrawn(el: HTMLElement): void {
  requestAnimationFrame(() => {
    if (el.isConnected) el.focus();
  });
}

export class VideoLinkView {
  /** The file whose frame the person asked for, until they stop it or leave it. */
  #playing = state<string | undefined>(undefined);
  /** Where the keyboard goes once the next render lands: into the frame, or back to Watch. */
  #focus: 'frame' | 'watch' | undefined;

  /** Another file, or the same one read again: the card again, nothing loaded. */
  reset(): void {
    this.#playing.set(undefined);
    this.#focus = undefined;
  }

  view(subject: VideoSubject, place: VideoPlace, t: Translator['t']) {
    const { key, link } = subject;
    const ready = place.status === 'ready' ? place : undefined;
    const playing = ready !== undefined && this.#playing.get() === key;
    const name =
      subject.name === undefined
        ? nothing
        : html`<p class="efs-video-title">
            <bdi translate="no">${visible(labelParts(subject.name), t)}</bdi>
          </p>`;
    const stage = playing
      ? keyed(
          key,
          html`<iframe
            class="efs-video-frame"
            src=${videoFrameSrc(ready.frame, link.id)}
            sandbox=${VIDEO_FRAME_SANDBOX}
            allow=${VIDEO_FRAME_ALLOW}
            referrerpolicy=${VIDEO_FRAME_REFERRER}
            title=${t('files.video.frameTitle')}
            ${ref((frame) => {
              // The person's own press: the keyboard goes to the player (Space pauses, F fills).
              if (frame instanceof HTMLIFrameElement && this.#focus === 'frame') {
                this.#focus = undefined;
                focusOnceDrawn(frame);
              }
            })}
          ></iframe>`,
        )
      : html`<div class="efs-video-card wa-stack wa-align-items-center wa-gap-s">
          <span class="efs-video-mark">${appIcon('film')}</span>
          ${name}
          ${
            ready
              ? html`<wa-button
                  variant="brand"
                  class="efs-video-watch"
                  @click=${() => {
                    this.#focus = 'frame';
                    this.#playing.set(key);
                  }}
                  ${ref((button) => {
                    if (button instanceof HTMLElement && this.#focus === 'watch') {
                      this.#focus = undefined;
                      focusOnceDrawn(button);
                    }
                  })}
                  ><span slot="start">${appIcon('play')}</span>${t('files.video.watch')}</wa-button
                >`
              : nothing
          }
        </div>`;
    return html`<section class="efs-video wa-stack wa-gap-s" aria-label=${t('files.video.label')}>
      ${stage}
      ${
        ready && !playing
          ? html`<p class="efs-quiet efs-video-loads">${t('files.video.loads')}</p>`
          : nothing
      }
      <div class="wa-cluster wa-gap-s">
        ${
          playing
            ? html`<wa-button
                size="s"
                class="efs-video-stop"
                @click=${() => {
                  this.#focus = 'watch';
                  this.#playing.set(undefined);
                }}
                ><span slot="start">${appIcon('stop')}</span>${t('files.video.stop')}</wa-button
              >`
            : nothing
        }
        <a class="efs-video-open" href=${link.url} target="_blank" rel="noopener noreferrer"
          >${t('files.video.open')} ${appIcon('arrow-up-right-from-square')}<span
            class="wa-visually-hidden"
            >${t('files.video.newTab')}</span
          ></a
        >
      </div>
    </section>`;
  }
}
