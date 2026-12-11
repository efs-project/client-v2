// The Governance pane: the folder's polls (polls.ts's pollsAt decides which; each is a poll.ts), on
// their own (James, 2026-12-10: dedicated panes for anything important). Self-contained, so a
// separate Vote app later is a move, not a rewrite: it is handed which polls to show (`sources`)
// and where to say what the view poll won (`winner`), and reaches into nothing else of the File
// Browser (its tree or listing). Each poll reads and counts itself; only the view poll's winner
// leaves the pane, and it reaches the Wiki's theme only through `winner`.
//
// With each poll, in chrome (outside the folder's themed look): who asked, who can
// vote, what it decides, and that it is a standing poll (the leading choice applies now; a vote
// can be changed at any time). No poll has an end time, so nothing here implies one.

import type { Efs, Lens } from '@efs/sdk';
import type { OwnerScope } from '../../platform/scope.ts';
import type { AppHost } from '../../shell/apps.ts';
import type { ReadonlySignal, Signal } from '../../state/signals.ts';
import { EfsElement, html, nothing, repeat } from '../../ui/element.ts';
import type { PollWinner } from './poll.ts';
import type { PlacePoll } from './polls.ts';
import { authorLabel } from './who.ts';

/** A poll to show: the session it is read through, which poll (pollsAt's), and its Lens. */
export interface PollSource {
  readonly efs: Efs;
  /** The place the poll is for (a folder's key): its winner is said for this place only. */
  readonly place: string;
  readonly poll: PlacePoll;
  readonly lens: Lens;
}

/**
 * A poll's people as the app names an address (who asked: the poll's publisher; and whose entry
 * shows it here, when that is someone else) (a dev account's name beside its
 * short address, else the short address). One call, so a better name source later is one change.
 */
export function askerName(
  efs: Efs,
  author: string,
  names: ReadonlyMap<string, string> | undefined,
): string {
  return authorLabel(efs, author, undefined, names);
}

/** What a place's poll chose, for that place. */
export interface PlaceWinner {
  readonly place: string;
  readonly winner: PollWinner;
}

export class EfsFilesGovernance extends EfsElement {
  static override properties = {
    host: { attribute: false },
    sources: { attribute: false },
    winner: { attribute: false },
  };
  declare host: AppHost;
  /** The polls to show, in order (pollsAt's); empty: nothing to show. */
  declare sources: ReadonlySignal<readonly PollSource[]>;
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
    const sources = this.sources?.get() ?? [];
    if (sources.length === 0) return nothing;
    const names = this.host.names.get();
    // Keyed by the poll file, so a poll keeps its own element (its read, its vote in progress)
    // while others come and go around it.
    return html`<div class="wa-stack wa-gap-2xl efs-polls">
      ${repeat(
        sources,
        (s) => `${s.place}|${s.poll.file.subject}`,
        (s) => html`<efs-files-poll
          .host=${this.host}
          .efs=${s.efs}
          .file=${s.poll.file}
          .lens=${s.lens}
          .name=${s.poll.name}
          .nameOf=${(principal: string) => askerName(s.efs, principal, names)}
          .shownBy=${s.poll.author}
          .decides=${s.poll.decides}
          .onWinner=${
            s.poll.decides === 'look'
              ? (next: PollWinner | undefined) => this.#onWinner(s.place, next)
              : undefined
          }
        ></efs-files-poll>`,
      )}
    </div>`;
  }
}
