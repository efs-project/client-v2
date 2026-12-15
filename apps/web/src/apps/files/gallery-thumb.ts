// One tile's picture box (gallery-model.ts): the entry's type icon until its picture is
// read, the picture once it is, the icon again if it never is. The box has its size from the first
// frame (app.css), so nothing moves when a picture arrives.
//
// - Drawn only in the Media View (data-views.ts loadsPictures). Reads nothing until the tile
//   nears the viewport (IntersectionObserver), then once, through the listing's shared tile reads
//   (one read per revision, at most content.listingPictureReadsAtOnce at a time (Settings), and none starting
//   while a vote is being planned, reviewed or sent).
// - What it reads is the exact revision the listing selected (`request`): a new revision, another
//   reader or deployment (`efs`), or no request (the media gate, a size over the ceiling) starts
//   over, and a result that arrives for a request no longer current is dropped.
// - A picture is shown from a blob: URL revoked when the tile goes away or its request changes;
//   SVG from a data: URL in an <img>, never blob: and never inline (media.ts), as the Preview.
// - A miss says nothing: the icon stays. A read dropped before it started (the Media View stopped
//   showing: TILE_DROPPED) is not a miss: the tile goes back to waiting for the viewport.

import type { Efs } from '@efs/sdk';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import { appIcon } from '../../ui/icons.ts';
import type { AppIcon } from '../../ui/wa/icon-ids.ts';
import { type TilePicture, type TileReads, type TileRequest, tileKey } from './gallery-model.ts';
import { dataUrl } from './media.ts';

/**
 * How far outside the viewport a tile starts reading, where the page itself scrolls. Inside a
 * pane that scrolls on its own, the pane's edge clips first (the margin widens only the viewport),
 * so there a tile reads once it is on screen: never more reads than the person can see.
 */
const NEAR_VIEWPORT = '50% 0px';

type Picture =
  | { readonly phase: 'waiting' }
  | { readonly phase: 'reading' }
  | { readonly phase: 'shown'; readonly url: string; readonly svg: boolean }
  | { readonly phase: 'none' };

export class EfsFilesGalleryThumb extends EfsElement {
  static override properties = {
    efs: { attribute: false },
    request: { attribute: false },
    tiles: { attribute: false },
    name: { attribute: false },
    icon: { attribute: false },
    picture: { state: true },
  };
  declare efs: Efs | undefined;
  /** The exact version to show (gallery-model tileRequest); none: the icon only. */
  declare request: TileRequest | undefined;
  declare tiles: TileReads | undefined;
  /** The picture's alt text: the image file's name. */
  declare name: string;
  declare icon: AppIcon;
  declare picture: Picture;

  #observer: IntersectionObserver | undefined;
  #run: AbortController | undefined;
  #blob: string | undefined;
  /** What the current picture was read for: a change starts over. */
  #key = '';
  #efsAt: Efs | undefined;

  constructor() {
    super();
    this.picture = { phase: 'waiting' };
    this.name = '';
    this.icon = 'file';
  }

  protected override createRenderRoot() {
    return this;
  }

  override connectedCallback(): void {
    super.connectedCallback();
    this.#watch();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    this.#reset();
  }

  override willUpdate(): void {
    const key = this.request && this.efs ? tileKey(this.request) : '';
    if (key !== this.#key || this.efs !== this.#efsAt) {
      this.#reset();
      this.#key = key;
      this.#efsAt = this.efs;
      if (this.isConnected) this.#watch();
    }
  }

  /** Stops any read, forgets the picture (revoking its URL) and stops watching. */
  #reset(): void {
    this.#observer?.disconnect();
    this.#observer = undefined;
    this.#run?.abort();
    this.#run = undefined;
    if (this.#blob) URL.revokeObjectURL(this.#blob);
    this.#blob = undefined;
    this.picture = { phase: 'waiting' };
  }

  /** Watches for the tile nearing the viewport, if there is a picture to read. */
  #watch(): void {
    if (this.#observer || !this.request || !this.efs || this.picture.phase !== 'waiting') return;
    this.#observer = new IntersectionObserver(
      (seen) => {
        if (!seen.some((e) => e.isIntersecting)) return;
        this.#observer?.disconnect();
        this.#observer = undefined;
        this.#read();
      },
      { rootMargin: NEAR_VIEWPORT },
    );
    this.#observer.observe(this);
  }

  #read(): void {
    const { efs, request, tiles } = this;
    if (!efs || !request || !tiles) return;
    const run = new AbortController();
    this.#run = run;
    this.picture = { phase: 'reading' };
    let dropped = false;
    void tiles
      .read(efs, request, run.signal, () => {
        dropped = true;
      })
      .then((source) => this.#shown(run, source, dropped));
  }

  #shown(run: AbortController, source: TilePicture | undefined, dropped: boolean): void {
    {
      // Dropped if the tile moved on (another revision, reader or Lens's listing) meanwhile.
      if (run.signal.aborted || this.#run !== run) return;
      if (dropped) {
        // Never started (the Media View stopped showing): not a miss. Wait for the viewport
        // again; the observer fires once the tile is showing.
        this.#run = undefined;
        this.picture = { phase: 'waiting' };
        if (this.isConnected) this.#watch();
        return;
      }
      if (!source) {
        this.picture = { phase: 'none' };
        return;
      }
      let url: string;
      if (source.url === 'data') url = dataUrl(source.media.mime, source.bytes);
      else {
        url = URL.createObjectURL(
          new Blob([source.bytes as BlobPart], { type: source.media.mime }),
        );
        this.#blob = url;
      }
      this.picture = { phase: 'shown', url, svg: source.url === 'data' };
    }
  }

  override render() {
    const p = this.picture;
    if (p.phase === 'shown') {
      // <img> even for SVG: no script runs and nothing external loads there.
      return html`<img
        class="efs-gallery-image"
        src=${p.url}
        alt=${this.name}
        translate="no"
        decoding="async"
        @error=${() => {
          if (this.#blob) URL.revokeObjectURL(this.#blob);
          this.#blob = undefined;
          this.picture = { phase: 'none' };
        }}
        data-svg=${p.svg ? '' : nothing}
      />`;
    }
    return html`<span
      class="efs-gallery-icon"
      aria-busy=${p.phase === 'reading' ? 'true' : nothing}
      >${appIcon(this.icon)}</span
    >`;
  }
}
