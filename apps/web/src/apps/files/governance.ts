// The Governance pane: the folder's polls (today its one view poll, poll.ts), on their own (James,
// 2026-12-10: dedicated panes for anything important). Self-contained, so a separate Vote app
// later is a move, not a rewrite: it is handed which poll to show (`source`) and where to say what
// won (`winner`), and reaches into nothing else of the File Browser (its tree, listing or names).
// The poll reads and counts itself; the winner reaches the Wiki's theme only through `winner`.

import type { Efs, Lens } from '@efs/sdk';
import type { FileRef } from '@efs/sdk/files';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import type { ReadonlySignal, Signal } from '../../state/signals.ts';
import { EfsElement, html, nothing } from '../../ui/element.ts';
import type { PollWinner } from './poll.ts';

/** A poll to show: the session it is read through, its entry, and the Lens it is read in. */
export interface PollSource {
  readonly efs: Efs;
  /** The place the poll is for (a folder's key): its winner is said for this place only. */
  readonly place: string;
  readonly file: FileRef;
  readonly lens: Lens;
}

/** What a place's poll chose, for that place. */
export interface PlaceWinner {
  readonly place: string;
  readonly winner: PollWinner;
}

export class EfsFilesGovernance extends EfsElement {
  static override properties = {
    host: { attribute: false },
    source: { attribute: false },
    winner: { attribute: false },
  };
  declare host: AppHost;
  /** The poll to show, or undefined (nothing to show). */
  declare source: ReadonlySignal<PollSource | undefined>;
  /** Where the winner goes: the one way it leaves this pane. */
  declare winner: Signal.State<PlaceWinner | undefined> | undefined;

  protected override createRenderRoot() {
    return this;
  }

  /** Nothing to start: the poll reads itself once shown. Kept so every pane starts alike. */
  start(_scope: OwnerScope): void {}

  #onWinner(place: string, next: PollWinner | undefined): void {
    const sink = this.winner;
    if (!sink) return;
    const was = sink.get();
    if (next === undefined) {
      if (was?.place === place) sink.set(undefined);
      return;
    }
    if (was?.place === place && was.winner.target === next.target) return;
    sink.set({ place, winner: next });
  }

  override render() {
    const source = this.source?.get();
    if (!source) return nothing;
    return html`<efs-files-poll
      .host=${this.host}
      .efs=${source.efs}
      .file=${source.file}
      .lens=${source.lens}
      .onWinner=${(next: PollWinner | undefined) => this.#onWinner(source.place, next)}
    ></efs-files-poll>`;
  }
}
